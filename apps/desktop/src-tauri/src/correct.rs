//! Correcting a screen task by voice while it runs.
//!
//! The user's voice key going down (or a wake word) holds the task back:
//! nothing new runs until they've been heard. What they say goes into the
//! same task and the newest words win. If nothing was said, it carries on.
//! Lines not yet run are dropped, and so is a card that was waiting: a yes to
//! the old step is never a yes to what comes after the correction.

use std::sync::Mutex;
use std::time::{Duration, Instant};

/// How long the task waits with the key held down, if the key never comes up.
pub const KEY_HOLD: Duration = Duration::from_secs(60);
/// How long it waits for the words once the key is up, or after a wake word.
pub const WORDS_HOLD: Duration = Duration::from_secs(20);

/// What's going on between the user's voice and the task that's running.
#[derive(Default)]
struct State {
    running: bool,
    /// The current or last hold, in milliseconds: from, until.
    hold: Option<(u64, u64)>,
    /// Holds before that one, in all.
    held_ms: u64,
    said: Vec<String>,
}

impl State {
    /// Close the hold at `now`, or where it ran out.
    fn settle(&mut self, now: u64) {
        if let Some((from, until)) = self.hold.take() {
            self.held_ms += until.min(now).saturating_sub(from);
        }
    }
}

pub struct Talk {
    state: Mutex<State>,
    /// Woken when something was said, or the task was stopped by voice.
    pub news: tokio::sync::Notify,
}

impl Talk {
    const fn new() -> Self {
        Talk {
            state: Mutex::new(State {
                running: false,
                hold: None,
                held_ms: 0,
                said: Vec::new(),
            }),
            news: tokio::sync::Notify::const_new(),
        }
    }

    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn begin(&self) {
        *self.state() = State {
            running: true,
            ..State::default()
        };
    }

    fn end(&self) {
        *self.state() = State::default();
    }

    fn running(&self) -> bool {
        self.state().running
    }

    /// Hold the task back. A hold already on is renewed. False: no task runs.
    fn hold(&self, now: u64, ms: u64) -> bool {
        let mut s = self.state();
        if !s.running {
            return false;
        }
        let from = match s.hold {
            Some((from, until)) if now < until => from,
            _ => {
                s.settle(now);
                now
            }
        };
        s.hold = Some((from, now + ms));
        true
    }

    fn held(&self, now: u64) -> bool {
        self.state().hold.is_some_and(|(_, until)| now < until)
    }

    /// Nothing was said after all: carry on.
    fn release(&self, now: u64) {
        self.state().settle(now);
    }

    /// Time the task has been held back, in all.
    fn held_ms(&self, now: u64) -> u64 {
        let s = self.state();
        let on = s
            .hold
            .map_or(0, |(from, until)| until.min(now).saturating_sub(from));
        s.held_ms + on
    }

    /// New words for the task. False: no task runs.
    fn say(&self, now: u64, words: &str) -> bool {
        let mut s = self.state();
        if !s.running {
            return false;
        }
        s.said.push(words.trim().to_string());
        s.settle(now);
        true
    }

    fn waiting(&self) -> bool {
        !self.state().said.is_empty()
    }

    fn take(&self) -> Vec<String> {
        std::mem::take(&mut self.state().said)
    }
}

static TALK: Talk = Talk::new();

fn now_ms() -> u64 {
    static EPOCH: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
    EPOCH.get_or_init(Instant::now).elapsed().as_millis() as u64
}

/// A screen task that can be corrected, until this is dropped.
pub struct Running;

pub fn begin() -> Running {
    TALK.begin();
    Running
}

impl Drop for Running {
    fn drop(&mut self) {
        TALK.end();
    }
}

pub fn hold(how_long: Duration) -> bool {
    TALK.hold(now_ms(), how_long.as_millis() as u64)
}

pub fn held() -> bool {
    TALK.held(now_ms())
}

pub fn release() {
    TALK.release(now_ms());
}

pub fn held_ms() -> u64 {
    TALK.held_ms(now_ms())
}

/// The user said something the task hasn't been told yet.
pub fn waiting() -> bool {
    TALK.waiting()
}

pub fn take() -> Vec<String> {
    TALK.take()
}

/// Wait until something was said, or the task was stopped by voice.
pub async fn news() {
    TALK.news.notified().await;
}

/// Wait while the user is talking. For blocking threads.
pub fn wait_quiet() {
    while held() && !crate::hands::stopped() {
        std::thread::sleep(Duration::from_millis(30));
    }
}

/// The same, for the planner's own loop.
pub async fn quiet() {
    while held() && !crate::hands::stopped() {
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
}

// --- What was said ------------------------------------------------------------

/// What words said during a task mean for it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Meaning {
    /// Stop here; Go on can pick it up again.
    Stop,
    /// No to the card that's up.
    No,
    /// A yes to the card that's up: only a press counts.
    PressYes,
    /// Nothing changes.
    CarryOn,
    /// About agent-rs's own voice or the computer's sound, not the task.
    Voice,
    /// A correction, for the task.
    Change,
}

pub fn meaning(text: &str, card: bool) -> Meaning {
    let said = crate::router::normalize(text);
    match said.as_str() {
        "stop" | "stop it" | "stop that" | "stop there" | "stop now" | "stop the task"
        | "stop this task" | "stop working" | "cancel" | "cancel it" | "cancel that"
        | "cancel the task" | "cancel this task" | "abort" | "abort the task" | "never mind"
        | "nevermind" | "forget it" | "forget that" | "leave it" | "enough" | "that's enough"
        | "pause" | "pause it" | "pause that" | "wait" | "hold on" => Meaning::Stop,
        "no" | "nope" | "no thanks" | "no thank you" | "don't" if card => Meaning::No,
        "no" | "nope" | "don't" => Meaning::Stop,
        "" => Meaning::CarryOn,
        "yes" | "yeah" | "yep" | "yup" | "sure" | "go ahead" | "do it" | "carry on" | "go on"
        | "continue" | "keep going" | "resume" | "that's right" | "that's fine" => {
            if card {
                Meaning::PressYes
            } else {
                Meaning::CarryOn
            }
        }
        s if crate::router::goes_on(s) => {
            if card {
                Meaning::PressYes
            } else {
                Meaning::CarryOn
            }
        }
        "mute" | "quiet" | "be quiet" | "shut up" | "stop talking" | "stop reading" | "silence"
        | "hush" => Meaning::Voice,
        s if crate::instant::parse(s).is_some_and(|i| i.is_sound()) => Meaning::Voice,
        _ => Meaning::Change,
    }
}

/// Which way the user wants a switch turned: the newest correction that says
/// a direction decides, then the task itself. None: they didn't say, or said
/// it about something else, so the old wish no longer stands guard.
pub fn wanted_after(goal: &str, fixes: &[String], name: &str) -> Option<bool> {
    for f in fixes.iter().rev() {
        let said = crate::router::normalize(f);
        let mut words: Vec<&str> = said.split_whitespace().collect();
        const LEAD: &[&str] = &[
            "no", "nope", "actually", "wait", "sorry", "i", "meant", "mean", "rather", "instead",
            "and", "then", "now", "just",
        ];
        while words.first().is_some_and(|w| LEAD.contains(w)) {
            words.remove(0);
        }
        let has = |w: &str| words.contains(&w);
        let says = match words.first() {
            Some(&"enable") => Some(true),
            Some(&"disable") => Some(false),
            Some(&("turn" | "switch" | "leave" | "keep")) if has("on") != has("off") => {
                Some(has("on"))
            }
            _ => None,
        };
        if let Some(way) = says {
            return crate::hands::names(&words.join(" "), name).then_some(way);
        }
    }
    crate::hands::wanted(goal, name)
}

// --- The voice key ------------------------------------------------------------

/// The key the user holds to talk, as Windows key codes.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Chord {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub win: bool,
    pub key: u16,
}

/// A key from the settings, such as "Ctrl+Alt+V".
pub fn chord(text: &str) -> Option<Chord> {
    let mut c = Chord {
        ctrl: false,
        alt: false,
        shift: false,
        win: false,
        key: 0,
    };
    for part in text.split('+').map(str::trim) {
        match part.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => c.ctrl = true,
            "alt" => c.alt = true,
            "shift" => c.shift = true,
            "super" => c.win = true,
            k => c.key = key_code(k)?,
        }
    }
    (c.key != 0).then_some(c)
}

fn key_code(k: &str) -> Option<u16> {
    let b = k.as_bytes();
    if let [c] = b {
        return c
            .is_ascii_alphanumeric()
            .then(|| c.to_ascii_uppercase() as u16);
    }
    if let Some(n) = k.strip_prefix('f').and_then(|n| n.parse::<u16>().ok()) {
        return (1..=24).contains(&n).then_some(0x6F + n);
    }
    Some(match k {
        "space" => 0x20,
        "backquote" => 0xC0,
        "pause" => 0x13,
        "scrolllock" => 0x91,
        "insert" => 0x2D,
        "home" => 0x24,
        "end" => 0x23,
        "pageup" => 0x21,
        "pagedown" => 0x22,
        _ => return None,
    })
}

impl Chord {
    #[cfg_attr(not(windows), allow(dead_code))]
    /// Whether a key going down is the user reaching for the voice key, not
    /// taking over. `all_down`: the chord's own Ctrl, Alt and so on are down.
    pub fn is_voice(&self, vk: u16, all_down: bool, held: bool) -> bool {
        match vk {
            0x11 | 0xA2 | 0xA3 => self.ctrl,
            0x12 | 0xA4 | 0xA5 => self.alt,
            0x10 | 0xA0 | 0xA1 => self.shift,
            0x5B | 0x5C => self.win,
            _ => vk == self.key && (all_down || held),
        }
    }
}

static KEY: Mutex<Option<Chord>> = Mutex::new(None);

/// The voice key in use now; None when there isn't one.
pub fn set_key(c: Option<Chord>) {
    *KEY.lock().unwrap_or_else(|e| e.into_inner()) = c;
}

/// The voice key, while there's a task it could correct.
#[cfg(windows)]
pub fn voice_key() -> Option<Chord> {
    TALK.running()
        .then(|| *KEY.lock().unwrap_or_else(|e| e.into_inner()))
        .flatten()
}

// --- From the page ------------------------------------------------------------

/// What became of words said while a screen task may be running.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Heard {
    /// No task takes them: treat them like any other command.
    None,
    Corrected,
    Stopped,
    CarryOn,
    /// They said yes to a card, which only a press answers.
    PressYes,
    /// They said no to a card.
    No,
}

/// Words the user said while a screen task may be running.
#[tauri::command]
pub fn screen_correct(text: String) -> Heard {
    if !TALK.running() || crate::hands::stopped() {
        return Heard::None;
    }
    let what = meaning(&text, crate::hands::asking());
    let heard = match what {
        Meaning::Change => {
            if !TALK.say(now_ms(), &crate::hands::clean(text.trim(), 300)) {
                return Heard::None;
            }
            // The card was for the old plan.
            crate::hands::answer_pending(false);
            Heard::Corrected
        }
        Meaning::Stop => {
            crate::hands::stop_for(crate::hands::STOP_VOICE);
            Heard::Stopped
        }
        Meaning::No => {
            crate::hands::answer_pending(false);
            Heard::No
        }
        Meaning::PressYes => Heard::PressYes,
        Meaning::CarryOn => Heard::CarryOn,
        Meaning::Voice => Heard::None,
    };
    release();
    if matches!(heard, Heard::Corrected | Heard::Stopped) {
        TALK.news.notify_one();
    }
    heard
}

/// The user is about to say something, or turned out not to.
#[tauri::command]
pub fn screen_hold(on: bool) {
    if on {
        hold(WORDS_HOLD);
    } else {
        release();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(ms: u64) -> u64 {
        ms
    }

    #[test]
    fn nothing_is_held_or_heard_without_a_task() {
        let t = Talk::new();
        assert!(!t.hold(at(0), 1000));
        assert!(!t.held(at(1)));
        assert!(!t.say(at(1), "the other one"));
        assert!(t.take().is_empty());
    }

    #[test]
    fn a_hold_ends_by_itself_and_its_time_is_counted() {
        let t = Talk::new();
        t.begin();
        assert!(t.hold(100, 1000));
        assert!(t.held(1099));
        assert_eq!(t.held_ms(600), 500);
        // Nobody released it: it runs out, and the task carries on.
        assert!(!t.held(1100));
        assert_eq!(t.held_ms(9000), 1000);
        // The key up again renews the wait instead of adding a second one.
        assert!(t.hold(10_000, 60_000));
        assert!(t.hold(12_000, 20_000));
        assert!(!t.held(32_000));
        assert_eq!(t.held_ms(40_000), 1000 + 22_000);
    }

    #[test]
    fn nothing_said_carries_on() {
        let t = Talk::new();
        t.begin();
        t.hold(0, 20_000);
        t.release(3000);
        assert!(!t.held(3001));
        assert!(!t.waiting());
        assert_eq!(t.held_ms(5000), 3000);
    }

    #[test]
    fn words_end_the_hold_and_wait_to_be_taken_once() {
        let t = Talk::new();
        t.begin();
        t.hold(0, 20_000);
        assert!(t.say(2000, " no, the other one "));
        assert!(!t.held(2001));
        assert!(t.waiting());
        assert!(t.say(2100, "the one below"));
        assert_eq!(t.take(), ["no, the other one", "the one below"]);
        assert!(!t.waiting());
    }

    #[test]
    fn a_new_task_starts_with_nothing_said() {
        let t = Talk::new();
        t.begin();
        t.hold(0, 20_000);
        t.say(10, "the other one");
        t.end();
        assert!(!t.waiting() && !t.held(11));
        t.begin();
        assert!(!t.waiting() && !t.held(12));
        assert_eq!(t.held_ms(13), 0);
    }

    #[test]
    fn what_was_said_is_told_apart() {
        let m = |s: &str| meaning(s, false);
        for s in [
            "Stop.",
            "cancel that",
            "Never mind",
            "okay, stop it",
            "forget it",
            "wait",
            "No.",
        ] {
            assert_eq!(m(s), Meaning::Stop, "{s}");
        }
        for s in [
            "",
            "carry on",
            "Go on.",
            "keep going",
            "resume",
            "yes",
            "Okay",
            "carry on with the list",
        ] {
            assert_eq!(m(s), Meaning::CarryOn, "{s}");
        }
        for s in ["mute", "be quiet", "stop talking"] {
            assert_eq!(m(s), Meaning::Voice, "{s}");
        }
        // The sound isn't what the task is about, so it goes on undisturbed.
        for s in ["volume down", "Pause the music.", "next song"] {
            assert_eq!(m(s), Meaning::Voice, "{s}");
        }
        // In the window, it is.
        for s in ["next tab", "scroll down", "go back"] {
            assert_eq!(m(s), Meaning::Change, "{s}");
        }
        for s in [
            "no, the other one",
            "stop, use the second file",
            "cancel the dentist one instead",
            "yes but in the other window",
        ] {
            assert_eq!(m(s), Meaning::Change, "{s}");
        }
    }

    #[test]
    fn a_spoken_yes_never_answers_a_card() {
        for s in [
            "yes",
            "Yes, please",
            "go ahead",
            "do it",
            "carry on",
            "sure",
        ] {
            assert_eq!(meaning(s, true), Meaning::PressYes, "{s}");
        }
        assert_eq!(meaning("no", true), Meaning::No);
        assert_eq!(meaning("no thanks", true), Meaning::No);
        assert_eq!(meaning("stop", true), Meaning::Stop);
        assert_eq!(meaning("no, the other one", true), Meaning::Change);
        assert_eq!(meaning("", true), Meaning::CarryOn);
    }

    #[test]
    fn the_newest_words_decide_which_way_a_switch_goes() {
        let w = |goal: &str, fixes: &[&str], name: &str| {
            let f: Vec<String> = fixes.iter().map(|s| s.to_string()).collect();
            wanted_after(goal, &f, name)
        };
        let goal = "turn on bluetooth";
        assert_eq!(w(goal, &[], "Bluetooth"), Some(true));
        // Said nothing about a direction: the task still counts.
        assert_eq!(
            w(goal, &["the one in quick settings"], "Bluetooth"),
            Some(true)
        );
        assert_eq!(
            w(goal, &["no, turn off bluetooth"], "Bluetooth"),
            Some(false)
        );
        assert_eq!(
            w(goal, &["actually leave bluetooth off"], "Bluetooth"),
            Some(false)
        );
        // A direction for something they didn't name: the old guard would
        // block what they just asked for, so there is none.
        assert_eq!(w(goal, &["no, turn it off"], "Bluetooth"), None);
        assert_eq!(
            w(goal, &["sorry, i meant turn on wi-fi"], "Wi-Fi"),
            Some(true)
        );
        assert_eq!(
            w(goal, &["sorry, i meant turn on wi-fi"], "Bluetooth"),
            None
        );
        // The newest direction wins.
        assert_eq!(
            w(
                goal,
                &["turn off bluetooth", "no wait, turn on bluetooth"],
                "Bluetooth"
            ),
            Some(true)
        );
    }

    #[test]
    fn the_voice_key_is_not_taking_over() {
        let c = chord("Ctrl+Alt+V").unwrap();
        // Ctrl or Alt alone, either side.
        for vk in [0x11, 0xA2, 0xA3, 0x12, 0xA4, 0xA5] {
            assert!(c.is_voice(vk, false, false), "{vk:x}");
        }
        // V with both held, and V repeating while the key is held.
        assert!(c.is_voice(0x56, true, false));
        assert!(c.is_voice(0x56, false, true));
        // Plain V, another letter with Ctrl and Alt, Shift: taking over.
        assert!(!c.is_voice(0x56, false, false));
        assert!(!c.is_voice(0x43, true, false));
        assert!(!c.is_voice(0x43, true, true));
        assert!(!c.is_voice(0xA0, false, false));
        let f9 = chord("F9").unwrap();
        assert!(f9.is_voice(0x78, true, false));
        assert!(!f9.is_voice(0xA2, false, false));
    }

    #[test]
    fn every_key_the_settings_offer_is_known() {
        for (k, vk) in [
            ("Ctrl+Shift+1", 0x31),
            ("Super+Space", 0x20),
            ("Ctrl+Backquote", 0xC0),
            ("Pause", 0x13),
            ("ScrollLock", 0x91),
            ("Insert", 0x2D),
            ("Alt+Home", 0x24),
            ("Alt+End", 0x23),
            ("Alt+PageUp", 0x21),
            ("Alt+PageDown", 0x22),
            ("F24", 0x87),
        ] {
            assert_eq!(chord(k).map(|c| c.key), Some(vk), "{k}");
        }
        assert_eq!(chord(""), None);
        assert_eq!(chord("Ctrl+Nonsense"), None);
    }
}
