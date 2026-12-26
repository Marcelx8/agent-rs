//! Carrying a long conversation on in a fresh session.
//!
//! Every step a session takes sends its whole conversation again, so a chat
//! that goes on for days gets dearer with each step. Claude Code's own
//! compaction waits until the window is nearly full, and doesn't look at the
//! clock when it's run without its terminal, the way this app runs it. So
//! the app does it: when a conversation is long, or has gone quiet, the next
//! message starts a fresh session with short notes and the latest messages.
//! For the user it stays one chat.
//!
//! Nothing is ever cut off: no switch while a turn, a question, a background
//! job or a planned wake-up is open. The old session stays on disk, and
//! `go_back` returns to it.

use crate::chat::{message_text, ChatRun};
use crate::kept::{self, Notes};
use crate::{chat, teach, Core, CoreState};
use agent_cc::{Agent, Backend, ChatSession, Incoming, Mode, TurnResult};
use agent_store::{Earlier, Task};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, State};

const MINUTE: u64 = 60_000;
/// Long enough to be sure the turn is over: a queued message or a finished
/// job starts the next one within a second or two.
const SETTLE: u64 = 8_000;
/// How long the notes may take before the old session just goes on.
const PATIENCE: u64 = 120;
/// The latest messages that go along word for word, in characters (about
/// 3,500 tokens).
const LATEST: usize = 14_000;
/// How far back the notes and the searchable copy look, in log lines.
const LOOK_BACK: usize = 20_000;
/// How much a session may grow before it carries on: from what its first step
/// sent, and again after going back or a failed try. Many tools or a long
/// CLAUDE.md can make a new session start near the size the user set, and
/// then it would switch after every turn and save nothing.
const REST: u64 = 40_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Why {
    /// It reached the size the user set.
    Size,
    /// Nobody said anything for so long that the next message would pay for
    /// the whole conversation again.
    Quiet,
    /// The user pressed the button.
    Asked,
}

impl Why {
    fn word(self) -> &'static str {
        match self {
            Why::Size => "size",
            Why::Quiet => "quiet",
            Why::Asked => "asked",
        }
    }
}

/// A turn the user doesn't see.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hidden {
    /// The old session writes its notes.
    Notes(Why),
    /// The fresh one reads them, ahead of a slash command.
    Seed,
}

/// What the app knows about a running session for deciding all this.
#[derive(Default)]
pub struct Track {
    pub hidden: Option<Hidden>,
    /// Sent by the user during a hidden turn, to go out right after it.
    held: Vec<(String, Vec<Value>)>,
    /// A turn is under way.
    busy: bool,
    /// Background work still running in the session's process.
    jobs: Vec<String>,
    /// The CLI says exactly what runs, so single starts needn't be counted.
    exact: bool,
    /// Sent while a turn ran, so another one may start right after it.
    queued: bool,
    /// It planned to wake itself up, which only works while it lives.
    wakes: bool,
    /// What the hidden turn answered.
    said: String,
    /// Its next step is the first one of a conversation, or since `/compact`.
    first: bool,
    /// Tokens the last step sent, and how long they stay in the cache.
    pub tokens: u64,
    life: u64,
    last: u64,
    /// It was told what it carries on from.
    told: bool,
    /// Which hidden turn this is, so a late timeout is ignored.
    turn: u64,
}

impl Track {
    /// `first`: nothing was said in this conversation yet.
    pub fn new(first: bool) -> Self {
        Track { first, last: agent_store::now_ms(), life: 60 * MINUTE, ..Default::default() }
    }

    /// Why this session can't be set aside right now.
    fn blocked(&self) -> Option<&'static str> {
        if self.hidden.is_some() {
            Some("It's already carrying on. That takes a moment.")
        } else if self.busy {
            Some("Wait for the turn to finish first.")
        } else if !self.jobs.is_empty() {
            Some("Something still runs in the background there. It would stop, so wait for it first.")
        } else if self.wakes {
            Some("This session planned to wake itself up later, which only works while it stays open. End the session if you don't need that any more.")
        } else {
            None
        }
    }

    /// Follow what runs in the background, from the CLI's own reports.
    fn system(&mut self, v: &Value) {
        let id = || v["task_id"].as_str().unwrap_or("?").to_string();
        match v["subtype"].as_str() {
            Some("compact_boundary") => self.first = true,
            Some("background_tasks_changed") => {
                self.exact = true;
                self.jobs = v["tasks"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|t| t["ambient"] != true)
                    .map(|t| t["task_id"].as_str().unwrap_or("?").to_string())
                    .collect();
            }
            Some("task_started") if !self.exact && v["is_backgrounded"] != false => {
                self.jobs.push(id());
            }
            Some("task_notification") if !self.exact => {
                let id = id();
                self.jobs.retain(|j| *j != id);
            }
            _ => {}
        }
    }

    /// Follow a step. Returns the size to stay in this session for when it
    /// was the first one, so there's always room above where it starts.
    fn assistant(&mut self, message: &Value) -> Option<u64> {
        let mut room = None;
        if let Some((tokens, life)) = usage(message) {
            self.tokens = tokens;
            self.life = life.unwrap_or(self.life);
            room = std::mem::take(&mut self.first).then_some(tokens + REST);
        }
        let blocks = message["content"].as_array().into_iter().flatten();
        for b in blocks.filter(|b| b["type"] == "tool_use") {
            let name = b["name"].as_str().unwrap_or("");
            self.wakes |= matches!(name, "CronCreate" | "ScheduleWakeup" | "Monitor");
        }
        room
    }
}

/// What a step sent, in tokens, and how long the cache holds it if it says.
fn usage(message: &Value) -> Option<(u64, Option<u64>)> {
    let u = message["usage"].as_object()?;
    let n = |k: &str| u.get(k).and_then(Value::as_u64).unwrap_or(0);
    let tokens = n("input_tokens") + n("cache_creation_input_tokens") + n("cache_read_input_tokens");
    let made = |k: &str| u.get("cache_creation").and_then(|c| c[k].as_u64()).unwrap_or(0) > 0;
    let life = if made("ephemeral_1h_input_tokens") {
        Some(60 * MINUTE)
    } else if made("ephemeral_5m_input_tokens") {
        Some(5 * MINUTE)
    } else {
        None
    };
    (tokens > 0).then_some((tokens, life))
}

/// The same from the log, for a session that isn't running: how many tokens
/// its next step would send, how long the cache lasts and when it last spoke.
fn from_log(events: &[Value]) -> (u64, u64, u64) {
    let mut found = (0, 0);
    let mut life = None;
    for e in events.iter().rev() {
        let clean = e["kind"] == "carry"
            || (e["kind"] == "notice" && e["reset"] == true)
            || (e["kind"] == "system" && e["subtype"] == "compact_boundary");
        if clean {
            break;
        }
        if e["kind"] != "assistant" || !e["parent"].is_null() {
            continue;
        }
        if let Some((tokens, l)) = usage(&e["message"]) {
            if found.0 == 0 {
                found = (tokens, e["ts"].as_u64().unwrap_or(0));
            }
            life = life.or(l);
            if life.is_some() {
                break;
            }
        }
    }
    (found.0, life.unwrap_or(60 * MINUTE), found.1)
}

/// Carry on now, while the old session is still in the cache and can write
/// its own notes cheaply?
pub fn due(limit: u64, tokens: u64, quiet: u64, life: u64) -> Option<Why> {
    if quiet < SETTLE || quiet >= life {
        // Gone cold: asking would cost what it's meant to save. See `cold`.
        None
    } else if tokens >= limit {
        Some(Why::Size)
    } else if life >= 30 * MINUTE && quiet >= life - 10 * MINUTE && tokens >= limit / 4 * 3 {
        Some(Why::Quiet)
    } else {
        None
    }
}

/// The next message would pay for the whole conversation once more, and it's
/// big enough that a fresh session is cheaper even with some reading again.
pub fn cold(limit: u64, tokens: u64, quiet: u64, life: u64) -> bool {
    quiet >= life && tokens >= limit / 4 * 3
}

fn limit(core: &Core) -> u64 {
    u64::from(core.settings().carry_at) * 1_000
}

fn automatic(core: &Core) -> bool {
    core.settings().carry == "auto"
}

/// Only Claude's chat sessions, and not one that works for a method: its
/// stages start fresh sessions themselves.
fn takes_part(t: &Task) -> bool {
    t.agent == Agent::Claude
        && t.mode == Mode::Chat
        && !t.archived
        && t.run.is_none()
        && t.role.as_deref() != Some("quick")
}

fn state_of(core: &Core, id: &str) -> String {
    let live = core.live.lock().unwrap();
    live.get(id).map(|l| l.state.clone()).unwrap_or_default()
}

/// Claude Code compacts by itself near the end of the window. A single long
/// turn can still run up there, so that happens sooner, unless the user
/// chose a size themselves.
pub fn env(core: &Core, task: &Task) -> Option<(String, String)> {
    const NAME: &str = "CLAUDE_CODE_AUTO_COMPACT_WINDOW";
    if !automatic(core) || !takes_part(task) || std::env::var_os(NAME).is_some() {
        return None;
    }
    let own = std::fs::read(crate::home_dir().join(".claude").join("settings.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .is_some_and(|s| !s["autoCompactWindow"].is_null() || !s["env"][NAME].is_null());
    (!own).then(|| (NAME.into(), (limit(core) * 2).max(200_000).to_string()))
}

/// Every message of a session passes here first. `true`: it belonged to a
/// turn the user doesn't see, and is dealt with.
pub fn seen(app: &AppHandle, core: &Arc<Core>, id: &str, generation: u64, m: &Incoming) -> bool {
    let mut chats = core.chats.lock().unwrap();
    let Some(run) = chats.get_mut(id).filter(|r| r.generation == generation) else {
        return false;
    };
    let c = &mut run.carry;
    c.last = agent_store::now_ms();
    let hidden = c.hidden.is_some();
    match m {
        Incoming::Other(v) => {
            let working = !c.jobs.is_empty();
            c.system(v);
            let free = working && c.jobs.is_empty() && !c.busy;
            drop(chats);
            if free {
                later(app, core, id);
            }
            false
        }
        Incoming::Assistant { message, parent_tool_use_id, error } => {
            let mut room = None;
            if parent_tool_use_id.is_none() {
                if error.is_none() {
                    room = c.assistant(message);
                }
                c.queued &= c.busy;
                c.busy = true;
            }
            if hidden && parent_tool_use_id.is_none() && error.is_none() {
                c.said.push_str(&message_text(message));
            }
            drop(chats);
            if let Some(room) = room {
                core.update_task(app, id, false, |t| t.carry_after = room);
            }
            hidden
        }
        Incoming::TextDelta { parent_tool_use_id, .. } => {
            if parent_tool_use_id.is_none() {
                c.queued &= c.busy;
                c.busy = true;
            }
            hidden
        }
        Incoming::User { .. } => hidden,
        Incoming::PermissionRequest(r) if hidden => {
            // It was asked to use no tools.
            let _ = run.session.deny(&r.request_id, "Use no tools for this.", false);
            true
        }
        Incoming::Result(r) => {
            c.busy = false;
            let told = std::mem::take(&mut c.told);
            let what = c.hidden;
            drop(chats);
            if told {
                core.update_task(app, id, false, |t| t.tell = None);
            }
            match what {
                Some(Hidden::Notes(why)) => {
                    chat::count_cost(app, core, id, r);
                    notes_came(app, core, id, r, why);
                }
                Some(Hidden::Seed) => {
                    chat::count_cost(app, core, id, r);
                    go_on(app, core, id);
                }
                None => later(app, core, id),
            }
            what.is_some()
        }
        _ => false,
    }
}

/// Look once more when the turn has settled.
fn later(app: &AppHandle, core: &Arc<Core>, id: &str) {
    if !automatic(core) {
        return;
    }
    let (app, core, id) = (app.clone(), core.clone(), id.to_string());
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(SETTLE + 500)).await;
        consider(&app, &core, &id);
    });
}

/// Once a minute: has a session gone quiet, or is one free now that had a
/// job running before?
pub fn watch(app: AppHandle, core: Arc<Core>) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(MINUTE)).await;
            if !automatic(&core) {
                continue;
            }
            let ids: Vec<String> = core.chats.lock().unwrap().keys().cloned().collect();
            for id in ids {
                consider(&app, &core, &id);
            }
        }
    });
}

fn consider(app: &AppHandle, core: &Arc<Core>, id: &str) {
    let Ok(task) = core.task(id) else { return };
    if !takes_part(&task) || !automatic(core) || state_of(core, id) != "idle" {
        return;
    }
    let limit = limit(core);
    ask_for_notes(app, core, id, |c| {
        let quiet = agent_store::now_ms().saturating_sub(c.last);
        if c.queued && quiet < MINUTE {
            return None;
        }
        due(limit, c.tokens, quiet, c.life).filter(|_| c.tokens >= task.carry_after)
    });
}

/// Ask the session for its notes, if `when` still says so with the session
/// held still. Returns whether it was asked.
fn ask_for_notes(
    app: &AppHandle,
    core: &Arc<Core>,
    id: &str,
    when: impl FnOnce(&Track) -> Option<Why>,
) -> bool {
    let (session, turn) = {
        let mut chats = core.chats.lock().unwrap();
        let Some(run) = chats.get_mut(id) else { return false };
        if !run.pending.is_empty() || run.carry.blocked().is_some() {
            return false;
        }
        let Some(why) = when(&run.carry) else { return false };
        let turn = begin(run, Hidden::Notes(why));
        (run.session.clone(), turn)
    };
    core.set_live(app, id, |l| l.noting = true);
    if session.send_prompt(kept::ASK).is_err() {
        stay(app, core, id);
        return false;
    }
    let (core, id) = (core.clone(), id.to_string());
    tauri::async_runtime::spawn(async move {
        let still = || {
            let chats = core.chats.lock().unwrap();
            chats.get(&id).is_some_and(|r| r.carry.hidden.is_some() && r.carry.turn == turn)
        };
        tokio::time::sleep(Duration::from_secs(PATIENCE)).await;
        if !still() {
            return;
        }
        // Stopping the turn ends it with an error, and the session goes on.
        let _ = session.interrupt();
        tokio::time::sleep(Duration::from_secs(15)).await;
        if still() {
            session.kill().await;
        }
    });
    true
}

fn begin(run: &mut ChatRun, what: Hidden) -> u64 {
    let c = &mut run.carry;
    c.hidden = Some(what);
    c.busy = true;
    c.said.clear();
    c.turn += 1;
    c.turn
}

/// The hidden turn ended.
fn notes_came(app: &AppHandle, core: &Arc<Core>, id: &str, r: &TurnResult, why: Why) {
    let said = {
        let mut chats = core.chats.lock().unwrap();
        let Some(run) = chats.get_mut(id) else { return };
        std::mem::take(&mut run.carry.said)
    };
    if r.is_error {
        return stay(app, core, id);
    }
    match kept::from_reply(&said) {
        Some(notes) => switch(app, core, id, why, Some(notes)),
        None => {
            // Not the notes it was asked for. Whatever it is, it's shown.
            if !said.trim().is_empty() {
                let message = json!({ "role": "assistant", "content": [{ "type": "text", "text": said }] });
                core.record(app, id, json!({ "kind": "assistant", "message": message }));
            }
            stay(app, core, id);
        }
    }
}

/// No notes this time: the old session goes on as it was, and it's left
/// alone until it has grown some more.
fn stay(app: &AppHandle, core: &Arc<Core>, id: &str) {
    let tokens = {
        let chats = core.chats.lock().unwrap();
        chats.get(id).map_or(0, |r| r.carry.tokens)
    };
    core.update_task(app, id, false, |t| t.carry_after = tokens + REST);
    go_on(app, core, id);
}

/// Back to normal, with what the user sent in the meantime.
fn go_on(app: &AppHandle, core: &Arc<Core>, id: &str) {
    let held = {
        let mut chats = core.chats.lock().unwrap();
        let Some(run) = chats.get_mut(id) else { return };
        run.carry.hidden = None;
        run.carry.busy = false;
        std::mem::take(&mut run.carry.held)
    };
    let waiting = !held.is_empty();
    core.set_live(app, id, |l| {
        l.noting = false;
        l.state = if waiting { "running" } else { "idle" }.into();
    });
    deliver(app, core, id, held);
}

fn deliver(app: &AppHandle, core: &Arc<Core>, id: &str, held: Vec<(String, Vec<Value>)>) {
    let mut left = held.len();
    for (text, images) in held {
        if let Err(e) = chat::pass_on(app, core, id, &text, &images, left) {
            core.record(app, id, json!({ "kind": "notice", "text": format!("Your message didn't reach the session: {e} Send it again.") }));
            core.set_live(app, id, |l| l.state = "error".into());
            return;
        }
        left -= 1;
    }
}

/// Set the session aside. The next message starts the fresh one.
fn switch(app: &AppHandle, core: &Arc<Core>, id: &str, why: Why, notes: Option<String>) {
    let Ok(task) = core.task(id) else { return };
    let run = core.chats.lock().unwrap().remove(id);
    let (held, live_tokens) = match run {
        Some(mut run) => {
            let session = run.session.clone();
            tauri::async_runtime::spawn(async move { session.kill().await });
            (std::mem::take(&mut run.carry.held), run.carry.tokens)
        }
        None => (Vec::new(), 0),
    };
    let (dir, events) = log(core, id, LOOK_BACK);
    let tokens = if live_tokens > 0 { live_tokens } else { from_log(&events).0 };
    let by = if notes.is_some() { "claude" } else { "log" };
    let before = kept::load(&dir, id);
    let text = notes.map_or_else(
        || kept::from_log(&before, &events),
        |n| kept::checked(&n, &events),
    );
    let next = Notes { yours: before.yours, kept: text, at: agent_store::now_ms(), by: by.into() };
    let next = kept::save(&dir, id, &next).unwrap_or(next);
    if let Err(e) = kept::write_history(&dir, id, &events) {
        eprintln!("the searchable copy of {id} wasn't written: {e}");
    }
    core.update_task(app, id, false, |t| {
        if let Some(session) = t.session_id.take() {
            t.earlier.push(Earlier { session, at: next.at, tokens });
            let over = t.earlier.len().saturating_sub(10);
            t.earlier.drain(..over);
        }
        t.tell = Some("fresh".into());
        t.carry_after = 0;
        t.cost_seen = 0.0;
    });
    core.record(
        app,
        id,
        json!({ "kind": "carry", "reason": why.word(), "tokens": tokens, "by": by, "text": next.kept, "session": task.session_id }),
    );
    let waiting = !held.is_empty();
    core.set_live(app, id, |l| {
        l.noting = false;
        l.error = None;
        l.state = if waiting { "running" } else { "idle" }.into();
    });
    deliver(app, core, id, held);
}

fn log(core: &Core, id: &str, lines: usize) -> (std::path::PathBuf, Vec<Value>) {
    let store = core.store.lock().unwrap();
    (store.dir().to_path_buf(), store.read_events(id, lines).unwrap_or_default())
}

/// What the user wrote last that had no answer when the process ended, such
/// as a message that waited for the notes when the app closed. `open`: the
/// session runs, so without a new start since, it has them.
fn unseen(events: &[Value], open: bool) -> &[Value] {
    let mut from = events.len();
    let mut again = !open;
    for (i, e) in events.iter().enumerate().rev() {
        match e["kind"].as_str() {
            Some("prompt") if again && e["from"].is_null() => from = i,
            Some("session_start") => again = true,
            Some("session_end" | "stderr") => {}
            _ => break,
        }
    }
    &events[from..]
}

/// Before a message goes out: has the conversation gone cold? Then it carries
/// on in a fresh session, with notes made here from the log.
pub fn before_send(app: &AppHandle, core: &Arc<Core>, id: &str) {
    let Ok(task) = core.task(id) else { return };
    if !takes_part(&task) || task.session_id.is_none() || task.tell.is_some() {
        return;
    }
    let open = core.chats.lock().unwrap().contains_key(id);
    let (_, events) = log(core, id, 300);
    if !unseen(&events, open).is_empty() {
        core.update_task(app, id, false, |t| t.tell = Some("unseen".into()));
        return;
    }
    if !automatic(core) {
        return;
    }
    {
        let chats = core.chats.lock().unwrap();
        if chats.get(id).is_some_and(|r| !r.pending.is_empty() || r.carry.blocked().is_some()) {
            return;
        }
    }
    if matches!(state_of(core, id).as_str(), "running" | "waiting" | "starting") {
        return;
    }
    let (tokens, life, last) = from_log(&events);
    let quiet = agent_store::now_ms().saturating_sub(last);
    if tokens >= task.carry_after && cold(limit(core), tokens, quiet, life) {
        switch(app, core, id, Why::Quiet, None);
    }
}

/// A message is about to go to the session. `true`: a hidden turn is on, so
/// it waits for that. Otherwise the session counts as busy from here, and
/// can't be set aside any more.
pub fn hold(core: &Core, id: &str, text: &str, images: &[Value]) -> bool {
    let mut chats = core.chats.lock().unwrap();
    let Some(run) = chats.get_mut(id) else { return false };
    let c = &mut run.carry;
    c.last = agent_store::now_ms();
    if c.hidden.is_some() {
        c.held.push((text.to_string(), images.to_vec()));
        return true;
    }
    c.queued |= c.busy;
    c.busy = true;
    false
}

/// What goes ahead of a message, once, after a switch or a change to the
/// notes. `unsent`: how many of the user's messages in the log are only now
/// going out.
pub fn ahead(core: &Core, id: &str, unsent: usize) -> Option<String> {
    let task = core.task(id).ok()?;
    let tell = task.tell.as_deref()?;
    {
        let mut chats = core.chats.lock().unwrap();
        let c = &mut chats.get_mut(id)?.carry;
        if std::mem::replace(&mut c.told, true) {
            return None;
        }
    }
    let (dir, events) = log(core, id, 2_000);
    let notes = kept::load(&dir, id);
    match tell {
        "fresh" => {
            let path = kept::history_path(&dir, id);
            let path = path.is_file().then(|| path.display().to_string());
            let path = match task.backend {
                Backend::Native => path,
                Backend::Wsl { .. } => path.and_then(|p| teach::from_wsl(&p)),
            };
            let last = events
                .iter()
                .rev()
                .find(|e| e["kind"] == "assistant")
                .and_then(|e| e["ts"].as_u64());
            let ago = last.map_or(0, |t| agent_store::now_ms().saturating_sub(t));
            let main = task.role.as_deref() == Some("main");
            let latest = kept::latest(&events, unsent, LATEST);
            Some(kept::seed(&notes, &latest, path.as_deref(), main, ago))
        }
        "back" => {
            // From the switch it came back over, up to the going back.
            let at = |back: bool| {
                move |e: &Value| e["kind"] == "carry" && (e["back"] == true) == back
            };
            let to = events.iter().rposition(at(true)).unwrap_or(events.len());
            let from = events[..to].iter().rposition(at(false)).map_or(to, |i| i + 1);
            kept::back(&kept::latest(&events[from..to], 0, LATEST))
        }
        "unseen" => {
            let mut to = events.len();
            for _ in 0..unsent {
                to = events[..to].iter().rposition(|e| e["kind"] == "prompt").unwrap_or(0);
            }
            kept::unseen(&kept::latest(unseen(&events[..to], false), 0, LATEST))
        }
        _ => Some(kept::changed(&notes)),
    }
}

/// A slash command has to stand at the start of a message, so what goes
/// ahead of it goes as a turn of its own.
pub fn seed_first(
    core: &Core,
    id: &str,
    session: &ChatSession,
    seed: &str,
    command: &str,
    images: &[Value],
) -> Result<(), String> {
    {
        let mut chats = core.chats.lock().unwrap();
        let run = chats.get_mut(id).ok_or("The session just ended.")?;
        begin(run, Hidden::Seed);
        run.carry.held.push((command.to_string(), images.to_vec()));
    }
    let text = format!("{seed}(A command follows. Use no tools and reply with only: ready)");
    session.send_prompt(&text).map_err(|e| e.to_string())
}

/// The process ended. `true`: it was only writing its notes, so there's
/// nothing to report as a crash, and the old session goes on.
pub fn died(app: &AppHandle, core: &Arc<Core>, id: &str, carry: Track, stopped: bool) -> bool {
    let Some(what) = carry.hidden else { return false };
    core.set_live(app, id, |l| l.noting = false);
    if stopped {
        if !carry.held.is_empty() {
            core.record(app, id, json!({ "kind": "notice", "text": UNSEEN }));
        }
        return false;
    }
    if what == Hidden::Seed {
        return false;
    }
    let after = carry.tokens + REST;
    core.update_task(app, id, false, |t| t.carry_after = after);
    let waiting = !carry.held.is_empty();
    core.set_live(app, id, |l| l.state = if waiting { "running" } else { "stopped" }.into());
    deliver(app, core, id, carry.held);
    true
}

const UNSEEN: &str =
    "Stopped before Claude saw your message. Send it again if you still want it.";

/// The user stopped the session during a hidden turn: what they had just
/// sent doesn't go out after all.
pub fn interrupted(app: &AppHandle, core: &Core, id: &str) -> bool {
    let dropped = {
        let mut chats = core.chats.lock().unwrap();
        let Some(run) = chats.get_mut(id) else { return false };
        run.carry.hidden.is_some() && !std::mem::take(&mut run.carry.held).is_empty()
    };
    if dropped {
        core.record(app, id, json!({ "kind": "notice", "text": UNSEEN }));
    }
    dropped
}

/// Claude couldn't open the saved conversation any more. What the app has in
/// its own log goes to the new one.
pub fn lost(app: &AppHandle, core: &Core, id: &str) {
    if core.settings().carry == "off" || !core.task(id).is_ok_and(|t| takes_part(&t)) {
        return;
    }
    let (dir, events) = log(core, id, LOOK_BACK);
    let before = kept::load(&dir, id);
    let next = Notes {
        kept: kept::from_log(&before, &events),
        at: agent_store::now_ms(),
        by: "log".into(),
        yours: before.yours,
    };
    let _ = kept::save(&dir, id, &next);
    let _ = kept::write_history(&dir, id, &events);
    core.update_task(app, id, false, |t| t.tell = Some("fresh".into()));
}

/// Is it free to be set aside, and if not, why?
fn free(core: &Core, t: &Task) -> Result<(), String> {
    if !takes_part(t) {
        return Err("Only Claude's chat sessions carry on this way.".into());
    }
    if matches!(state_of(core, &t.id).as_str(), "running" | "waiting" | "starting") {
        return Err("Wait for the turn to finish, or answer what it's waiting on, first.".into());
    }
    let chats = core.chats.lock().unwrap();
    match chats.get(&t.id).and_then(|r| r.carry.blocked()) {
        Some(why) => Err(why.into()),
        None => Ok(()),
    }
}

/// Carry on in a fresh session now, because the user asked.
#[tauri::command]
pub async fn carry_on(app: AppHandle, core: State<'_, Arc<Core>>, task_id: String) -> Result<(), String> {
    let core = core.inner().clone();
    let task = core.task(&task_id)?;
    free(&core, &task)?;
    if task.session_id.is_none() {
        return Err("This conversation starts fresh already.".into());
    }
    let now = agent_store::now_ms();
    let warm = |c: &Track| {
        (c.tokens > 0 && now.saturating_sub(c.last) < c.life).then_some(Why::Asked)
    };
    if !ask_for_notes(&app, &core, &task_id, warm) {
        switch(&app, &core, &task_id, Why::Asked, None);
    }
    Ok(())
}

/// Return to the session before the last switch.
#[tauri::command]
pub async fn go_back(app: AppHandle, core: State<'_, Arc<Core>>, task_id: String) -> Result<(), String> {
    let core = core.inner().clone();
    let task = core.task(&task_id)?;
    free(&core, &task)?;
    let to = task.earlier.last().cloned().ok_or("There's no earlier session to go back to.")?;
    let run = core.chats.lock().unwrap().remove(&task_id);
    if let Some(run) = run {
        run.session.kill().await;
    }
    core.update_task(&app, &task_id, false, |t| {
        t.earlier.pop();
        t.session_id = Some(to.session.clone());
        t.tell = Some("back".into());
        t.carry_after = to.tokens + REST;
        t.cost_seen = 0.0;
    });
    core.record(&app, &task_id, json!({ "kind": "carry", "back": true, "tokens": to.tokens }));
    core.set_live(&app, &task_id, |l| {
        l.state = "idle".into();
        l.error = None;
    });
    Ok(())
}

#[tauri::command]
pub fn kept_notes(core: CoreState<'_>, task_id: String) -> Notes {
    let dir = core.store.lock().unwrap().dir().to_path_buf();
    kept::load(&dir, &task_id)
}

/// The user changed the notes. A running conversation hears about it with
/// their next message.
#[tauri::command]
pub fn save_kept_notes(
    app: AppHandle,
    core: CoreState<'_>,
    task_id: String,
    yours: String,
    kept: String,
) -> Result<Notes, String> {
    let task = core.task(&task_id)?;
    let dir = core.store.lock().unwrap().dir().to_path_buf();
    let before = kept::load(&dir, &task_id);
    let next = Notes {
        by: if kept.trim() == before.kept.trim() { before.by.clone() } else { "you".into() },
        yours,
        kept,
        at: before.at,
    };
    let next = kept::save(&dir, &task_id, &next).map_err(|e| e.to_string())?;
    // Told already, but the turn isn't over: then it hears the new ones next.
    let told = {
        let mut chats = core.chats.lock().unwrap();
        chats.get_mut(&task_id).is_some_and(|r| std::mem::take(&mut r.carry.told))
    };
    if next != before && (told || task.tell.is_none()) && task.agent == Agent::Claude {
        core.update_task(&app, &task_id, false, |t| t.tell = Some("notes".into()));
    }
    Ok(next)
}

/// A cleared conversation keeps only what the user wrote to be kept always.
pub fn cleared(app: &AppHandle, core: &Core, id: &str) {
    let dir = core.store.lock().unwrap().dir().to_path_buf();
    let yours = kept::load(&dir, id).yours;
    kept::remove(&dir, id);
    let keep = !yours.trim().is_empty();
    if keep {
        let _ = kept::save(&dir, id, &Notes { yours, by: "you".into(), ..Default::default() });
    }
    core.update_task(app, id, false, |t| {
        t.tell = keep.then(|| "notes".into());
        t.earlier.clear();
        t.carry_after = 0;
    });
}

#[cfg(test)]
#[path = "carry_tests.rs"]
mod tests;
