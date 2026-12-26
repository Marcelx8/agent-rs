//! Notices work you keep asking for, so it can become a skill. When a turn
//! ends well, the request behind it is compared with the earlier ones by the
//! words they share. No model is involved and nothing leaves the computer.
//!
//! Worth a skill means all of these:
//! - three requests or more that are alike, on two days or more;
//! - each one led to real work (tools were used), not just an answer;
//! - no skill or command covers it yet;
//! - you haven't said no to it before.
//!
//! One offer is open at a time, and a new one comes once a day at most.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::{Core, CoreState};

const DAY: u64 = 24 * 60 * 60 * 1000;
/// Older requests no longer say what you do now.
const KEEP: u64 = 90 * DAY;
const MOST: usize = 500;
const TIMES: usize = 3;
/// Shared words out of all words in both.
const ALIKE: f32 = 0.45;
const FEWEST_WORDS: usize = 4;
/// A long brief is about one thing once, and shares words with everything.
const MOST_WORDS: usize = 60;
const TOOLS: usize = 2;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ask {
    pub task: String,
    /// The session's name then, since sessions get deleted.
    pub session: String,
    pub at: u64,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    pub id: String,
    /// The session it was noticed in.
    pub task: String,
    pub at: u64,
    pub days: usize,
    /// Newest first.
    pub asks: Vec<Ask>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Habits {
    /// Whether the sessions from before this existed were read.
    looked_back: bool,
    asks: Vec<Ask>,
    /// Requests that were turned down, or made into a skill.
    settled: Vec<String>,
    offer: Option<Offer>,
    last_offer: u64,
}

static GATE: Mutex<()> = Mutex::new(());

fn file(dir: &Path) -> PathBuf {
    dir.join("habits.json")
}

fn read(dir: &Path) -> Habits {
    std::fs::read(file(dir))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn write(dir: &Path, h: &Habits) -> Result<(), String> {
    let text = serde_json::to_vec(h).map_err(|e| e.to_string())?;
    agent_store::write_private(&file(dir), &text).map_err(|e| e.to_string())
}

/// Words that say how you ask, not what for.
const FILLER: &[&str] = &[
    "a", "an", "the", "and", "or", "but", "so", "to", "of", "in", "on", "at", "for", "from", "with",
    "by", "as", "is", "are", "was", "were", "be", "been", "it", "its", "this", "that", "these",
    "those", "there", "here", "i", "me", "my", "we", "our", "you", "your", "they", "them", "he",
    "she", "can", "could", "would", "should", "will", "please", "want", "need", "like", "let",
    "lets", "just", "also", "then", "now", "again", "some", "any", "all", "do", "does", "did",
    "don", "t", "s", "ll", "ve", "re", "m", "not", "no", "yes", "if", "when", "what", "which",
    "how", "about", "into", "out", "up", "down", "more", "very", "really", "thing", "things",
    "make", "get", "give", "new", "same", "hey", "ok", "okay", "thanks", "claude",
];

/// "commits" and "commit" are one word here, and so are "summarise" and
/// "summarising". Rough on purpose: it only has to be the same both times.
fn stem(w: &str) -> &str {
    for end in ["ings", "ing", "ies", "es", "ed", "s", "e", "y"] {
        if let Some(s) = w.strip_suffix(end) {
            if s.chars().count() >= 3 {
                return s;
            }
        }
    }
    w
}

pub fn words(text: &str) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let mut code = false;
    for line in text.lines() {
        if line.trim_start().starts_with("```") {
            code = !code;
            continue;
        }
        if code {
            continue;
        }
        for piece in line.split_whitespace() {
            // Paths and addresses change each time; the job doesn't.
            if piece.contains("://") || piece.contains('\\') || piece.matches('/').count() > 1 {
                continue;
            }
            for w in piece.to_lowercase().split(|c: char| !c.is_alphanumeric()) {
                if w.chars().count() < 2
                    || w.chars().any(|c| c.is_ascii_digit())
                    || FILLER.contains(&w)
                {
                    continue;
                }
                out.insert(stem(w).to_string());
            }
        }
    }
    out
}

fn alike(a: &BTreeSet<String>, b: &BTreeSet<String>) -> bool {
    let shared = a.intersection(b).count();
    let all = a.len() + b.len() - shared;
    shared >= 3 && shared as f32 / all as f32 >= ALIKE
}

/// Whether a skill's own words already say most of what you asked.
fn covered(ask: &BTreeSet<String>, known: &[String]) -> bool {
    known.iter().any(|k| {
        let k = words(k);
        let shared = ask.intersection(&k).count();
        shared >= 3 && shared * 10 >= ask.len() * 6
    })
}

fn worth_counting(text: &str) -> bool {
    let n = words(text).len();
    !text.trim_start().starts_with('/') && (FEWEST_WORDS..=MOST_WORDS).contains(&n)
}

/// The request this turn answered, when it led to work.
fn request(events: &[Value]) -> Option<(u64, String)> {
    let at = events.iter().rposition(|e| e["kind"] == "prompt")?;
    let e = &events[at];
    // A brief from the main session or a method isn't yours.
    if e["from"].is_string() {
        return None;
    }
    let tools: usize = events[at..]
        .iter()
        .filter(|e| e["kind"] == "assistant" && !e["parent"].is_string())
        .filter_map(|e| e["message"]["content"].as_array())
        .flatten()
        .filter(|b| b["type"] == "tool_use")
        .count();
    let text = e["text"].as_str()?.trim();
    (tools >= TOOLS && worth_counting(text))
        .then(|| (e["ts"].as_u64().unwrap_or_default(), clip(text)))
}

fn clip(text: &str) -> String {
    text.chars().take(1200).collect()
}

/// How many days these moments cover. A night is a gap of ten hours, so a late
/// evening isn't two days, and no time zone is needed.
fn days(mut at: Vec<u64>) -> usize {
    at.sort_unstable();
    1 + at.windows(2).filter(|w| w[1] - w[0] > 10 * DAY / 24).count()
}

/// Adds a request and says whether it's now worth a skill.
fn add(h: &mut Habits, ask: Ask, known: impl FnOnce() -> Vec<String>) -> Option<Offer> {
    let now = ask.at;
    h.asks.retain(|a| now.saturating_sub(a.at) < KEEP);
    let mine = words(&ask.text);
    // Asking again in the same session a little later is the same request.
    let again = h.asks.iter().position(|a| {
        a.task == ask.task && now.saturating_sub(a.at) < DAY / 12 && alike(&words(&a.text), &mine)
    });
    if let Some(i) = again {
        h.asks.remove(i);
    }
    h.asks.push(ask.clone());
    if h.asks.len() > MOST {
        h.asks.remove(0);
    }
    if h.offer.is_some() || now.saturating_sub(h.last_offer) < DAY {
        return None;
    }
    let mut same: Vec<Ask> = h
        .asks
        .iter()
        .filter(|a| alike(&words(&a.text), &mine))
        .cloned()
        .collect();
    let days = days(same.iter().map(|a| a.at).collect());
    if same.len() < TIMES
        || days < 2
        || h.settled.iter().any(|s| alike(&words(s), &mine))
        || covered(&mine, &known())
    {
        return None;
    }
    same.reverse();
    let offer = Offer {
        id: format!("h{now}"),
        task: ask.task,
        at: now,
        days,
        asks: same.into_iter().take(8).collect(),
    };
    h.last_offer = now;
    h.offer = Some(offer.clone());
    Some(offer)
}

/// A turn ended well. Off the session's own thread: it reads files.
pub fn finished(app: &AppHandle, core: &Arc<Core>, task_id: &str) {
    if !core.settings().notices {
        return;
    }
    let (app, core, id) = (app.clone(), core.clone(), task_id.to_string());
    std::thread::spawn(move || {
        let Ok(task) = core.task(&id) else { return };
        if task.role.as_deref() == Some("quick") {
            return;
        }
        let (dir, events) = {
            let s = core.store.lock().unwrap();
            (
                s.dir().to_path_buf(),
                s.read_events(&id, 400).unwrap_or_default(),
            )
        };
        let Some((at, text)) = request(&events) else {
            return;
        };
        let _one = GATE.lock().unwrap();
        let mut h = read(&dir);
        if !h.looked_back {
            look_back(&core, &dir, &mut h, at);
        }
        let ask = Ask {
            task: id.clone(),
            session: task.name.clone(),
            at,
            text,
        };
        let offer = add(&mut h, ask, || crate::skills::known(&task.cwd));
        let _ = write(&dir, &h);
        if offer.is_some() {
            let _ = app.emit("habit", offer);
        }
    });
}

/// Once: the requests from before the app started counting.
fn look_back(core: &Core, dir: &Path, h: &mut Habits, before: u64) {
    h.looked_back = true;
    let tasks = core.store.lock().unwrap().tasks();
    for t in tasks.into_iter().take(80) {
        let Ok(text) = std::fs::read_to_string(dir.join("logs").join(format!("{}.jsonl", t.id)))
        else {
            continue;
        };
        // Only the lines that count are read; tool results are most of a log.
        let events: Vec<Value> = text
            .lines()
            .filter(|l| l.contains("\"kind\":\"prompt\"") || l.contains("\"tool_use\""))
            .filter_map(|l| serde_json::from_str(l).ok())
            .collect();
        let starts: Vec<usize> = events
            .iter()
            .enumerate()
            .filter(|(_, e)| e["kind"] == "prompt")
            .map(|(i, _)| i)
            .collect();
        for (n, s) in starts.iter().enumerate() {
            let end = starts.get(n + 1).copied().unwrap_or(events.len());
            if let Some((at, text)) = request(&events[*s..end]) {
                if at < before && before - at < KEEP {
                    h.asks.push(Ask {
                        task: t.id.clone(),
                        session: t.name.clone(),
                        at,
                        text,
                    });
                }
            }
        }
    }
    h.asks.sort_by_key(|a| a.at);
    let extra = h.asks.len().saturating_sub(MOST);
    h.asks.drain(..extra);
}

fn dir_of(core: &Core) -> PathBuf {
    core.store.lock().unwrap().dir().to_path_buf()
}

/// The offer that's open, if any.
#[tauri::command]
pub async fn habit_now(core: CoreState<'_>) -> Result<Option<Offer>, String> {
    let _one = GATE.lock().unwrap();
    Ok(read(&dir_of(&core)).offer)
}

/// Answered either way: it isn't offered again.
#[tauri::command]
pub async fn habit_settle(app: AppHandle, core: CoreState<'_>, id: String) -> Result<(), String> {
    let dir = dir_of(&core);
    let _one = GATE.lock().unwrap();
    let mut h = read(&dir);
    if let Some(o) = h.offer.take_if(|o| o.id == id) {
        h.settled.extend(o.asks.into_iter().next().map(|a| a.text));
        let extra = h.settled.len().saturating_sub(100);
        h.settled.drain(..extra);
        write(&dir, &h)?;
        let _ = app.emit("habit", json!(null));
    }
    Ok(())
}

/// Forget every request it remembers.
#[tauri::command]
pub async fn habits_forget(app: AppHandle, core: CoreState<'_>) -> Result<(), String> {
    let _one = GATE.lock().unwrap();
    // Not the old sessions either: forgetting means starting from now.
    let fresh = Habits {
        looked_back: true,
        ..Default::default()
    };
    write(&dir_of(&core), &fresh)?;
    let _ = app.emit("habit", json!(null));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(task: &str, day: u64, hour: u64, text: &str) -> Ask {
        Ask {
            task: task.into(),
            session: task.into(),
            at: (1000 + day) * DAY + hour * DAY / 24,
            text: text.into(),
        }
    }
    fn go(h: &mut Habits, a: Ask) -> Option<Offer> {
        add(h, a, Vec::new)
    }
    const ONE: &str = "Write the release notes from the commits since the last tag";
    const TWO: &str = "can you write release notes for the commits since last tag, for finance app";
    const THREE: &str = "please write me the release notes, from commits since the last tag";

    #[test]
    fn the_third_time_on_another_day_is_worth_a_skill() {
        let mut h = Habits::default();
        assert!(go(&mut h, ask("a", 0, 9, ONE)).is_none());
        assert!(go(&mut h, ask("b", 0, 15, TWO)).is_none());
        let o = go(&mut h, ask("c", 3, 9, THREE)).expect("three times, two days");
        assert_eq!((o.asks.len(), o.days, o.task.as_str()), (3, 2, "c"));
        assert_eq!(o.asks[0].text, THREE, "newest first");
        // It waits for your answer, and nothing else is offered meanwhile.
        assert!(go(&mut h, ask("d", 9, 9, ONE)).is_none());
    }

    #[test]
    fn one_day_or_one_long_try_is_not_a_habit() {
        let mut h = Habits::default();
        for hour in [8, 12, 16, 20] {
            assert!(go(&mut h, ask(&format!("s{hour}"), 0, hour, ONE)).is_none());
        }
        let mut h = Habits::default();
        go(&mut h, ask("a", 0, 9, ONE));
        go(&mut h, ask("a", 0, 10, TWO));
        assert_eq!(h.asks.len(), 1, "asked again in the same session");
        assert!(go(&mut h, ask("b", 1, 9, THREE)).is_none());
    }

    #[test]
    fn a_no_is_final_and_a_skill_that_covers_it_counts() {
        let mut h = Habits {
            settled: vec![TWO.into()],
            ..Default::default()
        };
        for d in 0..5 {
            assert!(go(&mut h, ask(&format!("s{d}"), d, 9, ONE)).is_none());
        }
        let known = || {
            vec![
                "release-notes Writes release notes from the commits since the last tag".to_string(),
            ]
        };
        let mut h = Habits::default();
        for d in 0..5 {
            let a = ask(&format!("s{d}"), d, 9, ONE);
            assert!(add(&mut h, a, known).is_none());
        }
    }

    #[test]
    fn different_work_is_not_alike() {
        let same = |a: &str, b: &str| alike(&words(a), &words(b));
        assert!(same(ONE, TWO) && same(ONE, THREE) && same(TWO, THREE));
        assert!(!same(
            "Fix the bug where the cart total is wrong after a refund",
            "Fix the bug where the login page flashes after a refresh"
        ));
        assert!(!same(ONE, "Write the unit tests for the checkout page"));
        assert!(!worth_counting("fix the failing tests"), "too little to go on");
        assert!(!worth_counting("/review the open pull request changes today"));
    }

    #[test]
    fn only_your_own_requests_that_led_to_work_count() {
        let tool = json!({ "kind": "assistant", "message": { "content": [{ "type": "tool_use" }] } });
        let said = json!({ "kind": "prompt", "ts": 5, "text": ONE });
        let brief = json!({ "kind": "prompt", "ts": 5, "text": ONE, "from": "main" });
        assert_eq!(
            request(&[said.clone(), tool.clone(), tool.clone()]),
            Some((5, ONE.to_string()))
        );
        assert_eq!(request(&[said, tool.clone()]), None, "an answer, not work");
        assert_eq!(request(&[brief, tool.clone(), tool]), None);
    }

    #[test]
    fn comparing_five_hundred_requests_is_quick() {
        let mut h = Habits::default();
        for i in 0..500u64 {
            h.asks.push(ask(&format!("s{i}"), i / 10, i % 24, &format!("{ONE} for customer{i} and the {i}th board")));
        }
        let t = std::time::Instant::now();
        go(&mut h, ask("x", 51, 1, TWO));
        assert!(t.elapsed().as_millis() < 500, "{:?}", t.elapsed());
    }
}
