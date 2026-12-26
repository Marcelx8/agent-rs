//! What a spoken command means, worked out on this computer before anything
//! goes to Claude.
//!
//! Three tiers, cheapest first, each one only when the one before it isn't
//! sure:
//! 1. **Grammar:** fixed phrasings ("stop", "switch to the API task",
//!    "capture Slack", "open WhatsApp"), with the names filled in from what's
//!    open right now (your sessions, the windows on screen and the Start
//!    menu's apps). "Open <app>" never goes to Claude: an app that sounds
//!    close is opened, and anything else is answered here.
//! 2. **Close match:** short commands said a little differently ("please stop
//!    reading", "say it again"), matched word by word against known phrasings.
//! 3. **Local model:** when llama-server is running, a short utterance goes to
//!    it for a one-line JSON answer, under a tight time limit. Its answer is
//!    checked against what's open, like the grammar's.
//!
//! Anything else is a prompt for Claude. Cancelling a task comes only from
//! the grammar tier, from an explicit "cancel": noise and near-misses never
//! cancel work.

use crate::apps::{sounds_alike, sounds_near, StartApp};
use crate::capture::WindowInfo;
use crate::Core;
use agent_store::Task;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;
use tauri::State;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Intent {
    /// Stop reading aloud. Never stops work.
    StopVoice,
    PauseVoice,
    ResumeVoice,
    /// Read the last reply again.
    Repeat,
    #[serde(rename_all = "camelCase")]
    CancelTask {
        task_id: String,
        name: String,
    },
    NewSession {
        name: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SwitchTo {
        task_id: String,
        name: String,
    },
    #[serde(rename_all = "camelCase")]
    Capture {
        window_id: i64,
        title: String,
        app: String,
    },
    /// Open an app on this computer, or bring its open window to the front.
    #[serde(rename_all = "camelCase")]
    OpenApp {
        name: String,
        app_id: Option<String>,
        window_id: Option<i64>,
        /// What was heard, when it only sounded like the name.
        heard_as: Option<String>,
        /// Only a guess: ask "Open WhatsApp?" first, and open on a yes.
        confirm: bool,
    },
    /// A name that could be more than one app ("water": Weather or
    /// WhatsApp): ask which, best first, and open none until told.
    #[serde(rename_all = "camelCase")]
    ChooseApp {
        heard_as: String,
        options: Vec<AppOption>,
    },
    /// "Open" with nothing after it: ask "Open what?" and listen for the name.
    OpenWhat,
    /// A short question for the quick (Haiku) session.
    Quick {
        text: String,
    },
    /// Send to the session in view.
    Prompt {
        text: String,
    },
    /// Read the window behind agent-rs as a list of its controls (read only).
    Look,
    /// Words the user taught for remembered screen steps: run them again
    /// here, asking once, with no model call.
    Replay {
        said: String,
    },
    /// A task on the screen in several steps ("turn on Bluetooth", "reply
    /// thanks to Mom on WhatsApp"), for the hands planner.
    Plan {
        text: String,
    },
    /// "Carry on with the list": the screen task that stopped part way.
    GoOn {
        goal: String,
    },
    /// "Show me the methods": one of the app's own pages.
    OpenPage {
        page: String,
    },
    /// "Approve the stage", or "pick B" when a method waits for a choice.
    ApproveStage {
        pick: Option<usize>,
    },
    /// One key or one switch, done here straight away ("next tab").
    Instant {
        what: crate::instant::Instant,
    },
    /// A command that named something that isn't open.
    Unclear {
        reason: String,
    },
}

/// One of the apps a "Which one?" question offers.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppOption {
    pub name: String,
    pub app_id: Option<String>,
    pub window_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Routed {
    pub intent: Intent,
    /// "grammar", "match", "local" or "claude".
    pub tier: &'static str,
    pub confidence: f32,
}

#[tauri::command]
pub async fn route_command(
    text: String,
    current: Option<String>,
    companion: Option<bool>,
    core: State<'_, Arc<Core>>,
) -> Result<Routed, String> {
    let companion = companion.unwrap_or(false);
    let (tasks, heard, routines): (Vec<Task>, BTreeMap<String, String>, Vec<String>) = {
        let store = core.store.lock().unwrap();
        (
            store.tasks().into_iter().filter(|t| !t.archived).collect(),
            store.heard_names().clone(),
            store.routines().iter().map(|r| r.said.clone()).collect(),
        )
    };
    let s = core.settings();
    let replays = s.screen_reading && s.screen_actions && s.screen_routines;
    let plans = s.screen_reading && s.screen_actions && s.screen_planner && !s.local_only;
    let said = normalize(&text);
    // Words taught for remembered steps come before the built-in ones.
    let taught = replays && replay_match(&said, &routines).is_some();
    let instant = (!taught)
        .then(|| {
            crate::instant::choose(
                &said,
                &crate::instant::Now {
                    acting: s.screen_reading && s.screen_actions,
                    own_front: !companion && crate::hands::own_front(),
                    last: crate::instant::last(),
                },
            )
        })
        .flatten();
    crate::instant::said(instant);
    if let Some(what) = instant {
        return Ok(routed(Intent::Instant { what }, "grammar", 0.95));
    }
    if plans && !taught && goes_on(&said) {
        if let Some(goal) = crate::hands::paused_goal() {
            return Ok(routed(Intent::GoOn { goal }, "grammar", 0.95));
        }
        // The companion's quick questions couldn't help with it.
        if companion {
            let reason = "There's no list waiting to go on.".to_string();
            return Ok(routed(Intent::Unclear { reason }, "grammar", 0.9));
        }
    }
    if plans && !taught && crate::instant::several(&text) {
        return Ok(routed(
            Intent::Plan {
                text: text.trim().to_string(),
            },
            "match",
            0.8,
        ));
    }
    // Windows and apps are listed only when a command needs them.
    let opening = opens_app(&said).is_some() || (companion && open_lead(&said).is_some());
    let windows = if needs_windows(&said) || opening {
        crate::capture::list_windows().await.unwrap_or_default()
    } else {
        Vec::new()
    };
    let apps = if opening {
        crate::apps::start_apps().await
    } else {
        Vec::new()
    };
    let recent = crate::apps::recently_opened();
    {
        let live = Live {
            tasks: &tasks,
            windows: &windows,
            apps: &apps,
            heard: &heard,
            recent: &recent,
            current: current.as_deref(),
        };
        if let Some(r) = grammar(&text, &live) {
            return Ok(r);
        }
        // The companion's quick questions have no tools, so an "open ..." that
        // found nothing is answered here rather than sent on to be refused.
        if companion {
            if let Some(r) = app_miss(&said, &live) {
                return Ok(r);
            }
        }
    }
    if replays {
        if let Some(r) = replay_match(&said, &routines) {
            return Ok(r);
        }
    }
    if let Some(r) = close_match(&said) {
        return Ok(r);
    }
    if plans && screen_task(&said) {
        return Ok(routed(
            Intent::Plan {
                text: text.trim().to_string(),
            },
            "match",
            0.8,
        ));
    }
    let url = crate::local::base_url(&core);
    if !url.is_empty() && word_count(&said) <= 12 {
        let windows = if windows.is_empty() {
            crate::capture::list_windows().await.unwrap_or_default()
        } else {
            windows
        };
        let live = Live {
            tasks: &tasks,
            windows: &windows,
            apps: &apps,
            heard: &heard,
            recent: &recent,
            current: current.as_deref(),
        };
        if let Some(r) = local_model(&url, &text, &live).await {
            return Ok(r);
        }
    }
    Ok(Routed {
        intent: Intent::Prompt {
            text: text.trim().to_string(),
        },
        tier: "claude",
        confidence: 1.0,
    })
}

/// The user said yes to "Open WhatsApp?" after Whisper heard "water":
/// next time "open water" opens WhatsApp straight away.
#[tauri::command]
pub fn remember_heard_app(
    heard: String,
    app: String,
    core: State<'_, Arc<Core>>,
) -> Result<(), String> {
    core.store
        .lock()
        .unwrap()
        .remember_heard(&heard, &app)
        .map_err(|e| e.to_string())
}

/// The names learnt so far: what Whisper heard, and the app it was.
#[tauri::command]
pub fn heard_apps(core: State<'_, Arc<Core>>) -> BTreeMap<String, String> {
    core.store.lock().unwrap().heard_names().clone()
}

/// Forget one learnt name.
#[tauri::command]
pub fn forget_heard_app(heard: String, core: State<'_, Arc<Core>>) -> Result<(), String> {
    core.store
        .lock()
        .unwrap()
        .forget_heard_one(&heard)
        .map_err(|e| e.to_string())
}

/// Forget every name learnt that way.
#[tauri::command]
pub fn forget_heard_apps(core: State<'_, Arc<Core>>) -> Result<(), String> {
    core.store
        .lock()
        .unwrap()
        .forget_heard()
        .map_err(|e| e.to_string())
}

struct Live<'a> {
    tasks: &'a [Task],
    windows: &'a [WindowInfo],
    apps: &'a [StartApp],
    /// Names Whisper heard for apps before, and the app each one was.
    heard: &'a BTreeMap<String, String>,
    /// Apps opened by voice lately, oldest first, once per opening.
    recent: &'a [String],
    current: Option<&'a str>,
}

/// The user's own words for remembered screen steps, said again exactly
/// (after the usual clean-up: case, "please", wake words).
fn replay_match(said: &str, routines: &[String]) -> Option<Routed> {
    if said.is_empty() {
        return None;
    }
    routines
        .iter()
        .find(|r| normalize(r) == said)
        .map(|r| routed(Intent::Replay { said: r.clone() }, "match", 0.95))
}

/// Words that ask for something done on the screen in a few steps, rather
/// than a question: they start with a doing word ("turn on", "toggle",
/// "reply", "click"), or name Settings without asking about it. "Open X",
/// "switch to X" and the other commands are matched before this.
pub fn screen_task(said: &str) -> bool {
    const LEADS: &[&str] = &[
        "turn ",
        "switch on ",
        "switch off ",
        "enable ",
        "disable ",
        "toggle ",
        "click ",
        "press ",
        "tap ",
        "select ",
        "scroll ",
        "type ",
        "reply ",
        "mute ",
        "unmute ",
        "expand ",
        "collapse ",
        "uncheck ",
        "tick ",
        "untick ",
    ];
    const QUESTIONS: &[&str] = &[
        "what", "how", "why", "when", "where", "who", "which", "is ", "are ", "can ", "could ",
        "does ", "do ", "should ", "tell ", "explain ",
    ];
    let w = said.trim();
    if w.split_whitespace().count() < 2 {
        return false;
    }
    if QUESTIONS.iter().any(|q| w.starts_with(q)) {
        return false;
    }
    LEADS.iter().any(|l| w.starts_with(l))
        || ((w.starts_with("set ") || w.starts_with("change ")) && w.contains(" in settings"))
}

/// "Carry on with the list": pick up a screen task that stopped part way.
/// It names the list: "carry on" alone is for the voice that reads aloud.
pub fn goes_on(said: &str) -> bool {
    const VERBS: &[&str] = &[
        "carry on with",
        "continue with",
        "continue",
        "go on with",
        "keep going with",
        "resume",
        "finish",
        "pick up",
    ];
    const WHAT: &[&str] = &[
        "list",
        "checklist",
        "rest of the list",
        "rest of the checklist",
        "screen task",
    ];
    VERBS.iter().any(|v| {
        said.strip_prefix(v)
            .and_then(|r| r.trim_start().split_once(' '))
            .is_some_and(|(the, what)| ["the", "my", "that"].contains(&the) && WHAT.contains(&what))
    })
}

fn routed(intent: Intent, tier: &'static str, confidence: f32) -> Routed {
    Routed {
        intent,
        tier,
        confidence,
    }
}

/// Lower case, plain words, no wake words or "please".
pub fn normalize(text: &str) -> String {
    let lower = text.to_lowercase();
    let cleaned: String = lower
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '\'' || c == '-' {
                c
            } else {
                ' '
            }
        })
        .collect();
    let mut words: Vec<&str> = cleaned.split_whitespace().collect();
    const LEAD: &[&str] = &["hey", "ok", "okay", "claude", "please", "um", "uh", "so"];
    while words.first().is_some_and(|w| LEAD.contains(w)) {
        words.remove(0);
    }
    while words.last().is_some_and(|w| *w == "please" || *w == "now") {
        words.pop();
    }
    words.join(" ")
}

fn word_count(s: &str) -> usize {
    s.split_whitespace().count()
}

fn needs_windows(said: &str) -> bool {
    CAPTURE_LEADS.iter().any(|l| said.starts_with(l))
}

const STOP: &[&str] = &[
    "stop",
    "quiet",
    "be quiet",
    "shut up",
    "stop talking",
    "stop reading",
    "stop it",
    "enough",
    "silence",
    "hush",
    "that's enough",
    "mute",
];
const PAUSE: &[&str] = &["pause", "pause that", "pause it", "hold on", "wait"];
const RESUME: &[&str] = &[
    "resume",
    "continue reading",
    "carry on",
    "go on",
    "keep going",
    "keep reading",
    "unpause",
];
const REPEAT: &[&str] = &[
    "repeat",
    "repeat that",
    "say that again",
    "say it again",
    "read that again",
    "read it again",
    "again",
    "what did you say",
];
/// Every phrase that controls agent-rs's own voice.
#[cfg(test)]
pub fn voice_words() -> impl Iterator<Item = &'static str> {
    [STOP, PAUSE, RESUME, REPEAT].into_iter().flatten().copied()
}

/// "What's on screen": the opener, then the screen, in any of these forms.
const LOOK_OPEN: &[&str] = &[
    "what's on",
    "whats on",
    "what s on",
    "what is on",
    "read",
    "look at",
    "describe",
];
const LOOK_SCREEN: &[&str] = &["screen", "my screen", "the screen", "this screen"];

fn is_look(said: &str) -> bool {
    LOOK_OPEN.iter().any(|open| {
        said.strip_prefix(open)
            .and_then(|r| r.strip_prefix(' '))
            .is_some_and(|rest| LOOK_SCREEN.contains(&rest))
    })
}

/// The app's own pages, by the names people use for them.
const PAGES: &[(&str, &[&str])] = &[
    ("methods", &["methods", "method library", "ways of working"]),
    ("runs", &["method runs", "runs"]),
    ("learn", &["learn page", "agent practices"]),
    ("skills", &["skills", "skills page"]),
    ("studio", &["studio"]),
    (
        "creations",
        &[
            "creations",
            "files it made",
            "what it made",
            "what you made",
            "what this session made",
            "what the session made",
        ],
    ),
    (
        "changes",
        &["code changes", "changes", "diff", "what changed"],
    ),
    (
        "site",
        &[
            "dev server",
            "local site",
            "local server",
            "site",
            "localhost",
        ],
    ),
    (
        "design",
        &[
            "design system",
            "design tokens",
            "design",
            "design tab",
            "color palette",
            "colour palette",
        ],
    ),
];
const PAGE_LEADS: &[&str] = &["show me", "show", "open", "go to"];

fn app_page(said: &str) -> Option<&'static str> {
    // The longest lead first: "show me the methods" isn't "show" and "me the methods".
    let rest = PAGE_LEADS
        .iter()
        .find_map(|l| said.strip_prefix(l)?.strip_prefix(' '))?;
    let name = ["the ", "my "]
        .iter()
        .find_map(|f| rest.strip_prefix(f))
        .unwrap_or(rest);
    PAGES
        .iter()
        .find(|(_, names)| names.contains(&name) || names.contains(&rest))
        .map(|(p, _)| *p)
}

const APPROVE: &[&str] = &[
    "approve the stage",
    "approve this stage",
    "approve that stage",
    "approve the plan",
    "approve the spec",
    "approve the run",
    "go to the next stage",
    "next stage",
];

/// "Pick B": which copy, counted from 0. Whisper writes the letters as words.
fn picks(said: &str) -> Option<usize> {
    let rest = ["pick ", "go with ", "choose ", "i pick ", "i choose "]
        .iter()
        .find_map(|l| said.strip_prefix(l))?;
    let rest = ["take ", "option ", "version ", "design "]
        .iter()
        .find_map(|l| rest.strip_prefix(l))
        .unwrap_or(rest);
    match rest {
        "a" | "ay" | "one" | "1" | "the first one" => Some(0),
        "b" | "be" | "bee" | "two" | "2" | "the second one" => Some(1),
        "c" | "see" | "sea" | "three" | "3" | "the third one" => Some(2),
        "d" | "dee" | "four" | "4" => Some(3),
        "e" => Some(4),
        "f" => Some(5),
        _ => None,
    }
}

const CANCEL: &[&str] = &[
    "cancel",
    "cancel that",
    "cancel it",
    "cancel the task",
    "cancel this task",
    "stop the task",
    "stop this task",
    "stop working",
    "abort",
    "abort the task",
];
const NEW: &[&str] = &[
    "new session",
    "new task",
    "start a new session",
    "start a new task",
    "open a new session",
    "create a new session",
];
const SWITCH_LEADS: &[&str] = &[
    "switch to ",
    "go to ",
    "show me ",
    "show ",
    "open the ",
    "open ",
];
const CAPTURE_LEADS: &[&str] = &[
    "take a screenshot of ",
    "take a picture of ",
    "screenshot ",
    "capture ",
    "grab ",
    "snap ",
];
const QUICK_LEADS: &[&str] = &["quick question ", "quickly ", "quick "];
const OPEN_LEADS: &[&str] = &[
    "open up ",
    "open the ",
    "open ",
    "launch ",
    "start up ",
    "start the app ",
    "run the app ",
];
/// Longest app name to look for, in words: "open the readme and fix the typo"
/// is a request, not an app.
const APP_WORDS: usize = 3;
/// How well a name must fit before an app is opened.
const APP_SURE: f32 = 0.6;

/// Words Whisper adds after an app's name: "open WhatsApp desktop please",
/// "open what's up this though".
const APP_TAIL: &[&str] = &[
    "this", "that", "it", "though", "desktop", "please", "now", "thanks", "thank", "you", "then",
    "there", "so", "right", "quickly", "for", "me",
];
/// Words that make "open ..." a request rather than an app's name:
/// "open the readme and fix the typo", "open notes in VS Code".
const APP_JOINERS: &[&str] = &[
    "and", "to", "in", "with", "for", "on", "from", "file", "folder", "it", "that", "this",
];

/// What "open ..." asks for: the names to try, longest first.
#[derive(Debug, PartialEq)]
struct AppAsk {
    tries: Vec<String>,
    /// The whole name was tried (three words at most), so a miss is answered
    /// here; otherwise only leading words were, and a miss goes on to Claude.
    whole: bool,
}

/// "open WhatsApp" -> "whatsapp": the app's name, if the words ask to open one.
fn opens_app(said: &str) -> Option<AppAsk> {
    let said = open_lead(said)?;
    OPEN_LEADS.iter().find_map(|lead| {
        let rest = said.strip_prefix(lead)?;
        const DROP: &[&str] = &["the", "my", "app", "application", "program", "window"];
        let mut words: Vec<&str> = rest
            .split_whitespace()
            .filter(|w| !DROP.contains(w))
            .collect();
        while words.len() > 1 && words.last().is_some_and(|w| APP_TAIL.contains(w)) {
            words.pop();
        }
        if words.is_empty() {
            return None;
        }
        if words.len() <= APP_WORDS && !words.iter().any(|w| APP_JOINERS.contains(w)) {
            return Some(AppAsk {
                tries: vec![words.join(" ")],
                whole: true,
            });
        }
        // Longer, with no word that turns it into a request: the name may be
        // its first words, with more of Whisper's guesses after it.
        const REQUEST: &[&str] = &[
            "and", "to", "in", "with", "for", "on", "from", "file", "folder",
        ];
        if words.iter().any(|w| REQUEST.contains(w)) {
            return None;
        }
        let tries: Vec<String> = (1..=APP_WORDS.min(words.len()))
            .rev()
            .map(|n| words[..n].join(" "))
            .filter(|t| !t.split_whitespace().any(|w| APP_JOINERS.contains(&w)))
            .collect();
        (!tries.is_empty()).then_some(AppAsk {
            tries,
            whole: false,
        })
    })
}

/// Words that may come before "open" and still leave it a command: "can you
/// open Spotify", or Whisper's "take a open WhatsApp". Two at most, and none
/// that turns it into something else ("don't open", "why won't it open").
const BEFORE_OPEN: usize = 2;
const NOT_BEFORE_OPEN: &[&str] = &[
    "not", "don't", "dont", "do", "never", "didn't", "won't", "can't", "cannot", "why", "how",
    "what", "when", "where", "who", "which", "if", "it", "i", "we", "they", "you'll",
];

/// The part of `said` from "open" on, when it starts there or after a word
/// or two that leave it a command.
fn open_lead(said: &str) -> Option<&str> {
    let starts = |s: &str| OPEN_LEADS.iter().any(|l| s.starts_with(l)) || BARE_OPEN.contains(&s);
    let mut rest = said;
    for _ in 0..=BEFORE_OPEN {
        if starts(rest) {
            return Some(rest);
        }
        let (word, after) = rest.split_once(' ')?;
        if NOT_BEFORE_OPEN.contains(&word) {
            return None;
        }
        rest = after;
    }
    None
}

/// "Open" with nothing after it.
const BARE_OPEN: &[&str] = &[
    "open",
    "open up",
    "open it",
    "open it up",
    "open an app",
    "open the app",
    "open app",
    "open something",
    "launch",
    "launch an app",
    "start up",
];

/// An "open ..." that found nothing, for the companion: say so, and name the
/// app that came closest.
fn app_miss(said: &str, live: &Live) -> Option<Routed> {
    let rest = open_lead(said)?;
    let lead = OPEN_LEADS.iter().find(|l| rest.starts_with(*l))?;
    let mut words: Vec<&str> = rest[lead.len()..]
        .split_whitespace()
        .filter(|w| !["the", "my", "app", "application", "program", "window"].contains(w))
        .take_while(|w| !APP_JOINERS.contains(w))
        .take(APP_WORDS)
        .collect();
    while words.len() > 1 && words.last().is_some_and(|w| APP_TAIL.contains(w)) {
        words.pop();
    }
    if words.is_empty() {
        return Some(routed(Intent::OpenWhat, "grammar", 0.8));
    }
    let name = words.join(" ");
    let closest = match find_app(&name, live) {
        Err(c) => c,
        // The app's there, but more was said after it: ask before opening.
        Ok(Intent::OpenApp {
            name: n,
            app_id,
            window_id,
            ..
        }) => {
            return Some(routed(
                Intent::OpenApp {
                    name: n,
                    app_id,
                    window_id,
                    heard_as: Some(name),
                    confirm: true,
                },
                "grammar",
                0.6,
            ))
        }
        Ok(_) => None,
    }
    .or_else(|| near_apps(&name, live).first().map(|(a, _)| a.name.clone()));
    Some(routed(
        Intent::Unclear {
            reason: match closest {
                Some(c) => format!("I couldn't find an app called {name}. The closest is {c}."),
                None => format!("I couldn't find an app called {name}."),
            },
        },
        "grammar",
        0.7,
    ))
}

/// Apps a one-word name might have been, best first, for a question rather
/// than opening: "water" -> WhatsApp.
fn near_apps<'a>(name: &str, live: &Live<'a>) -> Vec<(&'a StartApp, f32)> {
    if name.split_whitespace().count() != 1 {
        return Vec::new();
    }
    let mut found: Vec<(&StartApp, f32)> = live
        .apps
        .iter()
        .map(|a| {
            let mut s = sounds_near(name, &a.name);
            // An app with a window open is the likelier one.
            if s > 0.0
                && live.windows.iter().any(|w| {
                    sounds_alike(&w.app, &a.name) >= 0.8 || name_score(&w.app, &a.name) >= APP_SURE
                })
            {
                s += 0.05;
            }
            (a, s)
        })
        .filter(|(_, s)| *s >= NEAR)
        .collect();
    found.sort_by(|a, b| b.1.total_cmp(&a.1));
    found
}
/// How near a one-word name must be to ask about it.
const NEAR: f32 = 0.6;

/// How well a spoken name fits an app's name: by its words, or a little less
/// by how it sounds. The second part is whether the words fit on their own.
fn app_score(said: &str, label: &str) -> (f32, bool) {
    let by_words = name_score(said, label);
    let by_sound = sounds_alike(said, label) * 0.9;
    let by_letters = letters_alike(said, label) * 0.9;
    (by_words.max(by_sound).max(by_letters), by_words >= APP_SURE)
}

/// The two names with spaces and punctuation removed, compared letter by
/// letter: "what's up" and "WhatsApp" are "whatsup" and "whatsapp". Only for
/// names of five letters or more, and only when they're close.
fn letters_alike(said: &str, label: &str) -> f32 {
    let squash = |s: &str| -> String {
        s.to_lowercase()
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect()
    };
    let (a, b) = (squash(said), squash(label));
    if a.chars().count() < 5 || b.chars().count() < 5 {
        return 0.0;
    }
    let longest = a.chars().count().max(b.chars().count());
    let score = 1.0 - distance(&a, &b) as f32 / longest as f32;
    if score >= 0.75 {
        score
    } else {
        0.0
    }
}

/// The app to open for a spoken name: an open window to bring forward, or a
/// Start menu app to start, or what came closest.
fn find_app(name: &str, live: &Live) -> Result<Intent, Option<String>> {
    let best_app = live
        .apps
        .iter()
        .map(|a| (a, app_score(name, &a.name)))
        .max_by(|a, b| a.1 .0.total_cmp(&b.1 .0));
    let best_win = live
        .windows
        .iter()
        .map(|w| {
            let (s, sure) = app_score(name, &w.app);
            let (t, tsure) = app_score(name, &w.title);
            if s >= t * 0.95 {
                (w, (s, sure))
            } else {
                (w, (t * 0.95, tsure))
            }
        })
        .max_by(|a, b| a.1 .0.total_cmp(&b.1 .0));
    let app_s = best_app.map(|(_, (s, _))| s).unwrap_or(0.0);
    let win_s = best_win.map(|(_, (s, _))| s).unwrap_or(0.0);
    if app_s.max(win_s) < APP_SURE {
        return Err(best_app
            .filter(|(_, (s, _))| *s >= 0.4)
            .map(|(a, _)| a.name.clone()));
    }
    let app = best_app.filter(|(_, (s, _))| *s >= APP_SURE);
    // An open window of the app is brought forward rather than a second copy started.
    let win = best_win.filter(|(_, (s, _))| *s >= APP_SURE && *s >= app_s - 0.05);
    let sure = app.map(|(_, (_, sure))| sure).unwrap_or(false)
        || win.map(|(_, (_, sure))| sure).unwrap_or(false);
    let name_out = match (app, win) {
        (Some((a, _)), _) => a.name.clone(),
        (None, Some((w, _))) => title_case(&w.app),
        (None, None) => return Err(None),
    };
    Ok(Intent::OpenApp {
        name: name_out,
        app_id: app.map(|(a, _)| a.app_id.clone()),
        window_id: win.map(|(w, _)| w.id),
        heard_as: (!sure).then(|| name.to_string()),
        confirm: false,
    })
}

/// How close a name's words must be to open it without asking: "whatsup"
/// for WhatsApp (0.88) opens, "water" for Weather (0.71) asks.
const WORD_SURE: f32 = 0.85;

/// How closely each spoken word matches a word of the label, letter by
/// letter, for the worst-matched word: 1.0 when every word is in the label
/// (or starts one), less for a word that's only near one. 0-1.
fn word_fit(said: &str, label: &str) -> f32 {
    let label = normalize(label);
    if label == said || label.contains(said) {
        return 1.0;
    }
    let squash = |s: &str| -> String { s.chars().filter(|c| c.is_alphanumeric()).collect() };
    let whole = squash(&label);
    said.split_whitespace()
        .map(|w| {
            let w = squash(w);
            label
                .split_whitespace()
                .map(squash)
                .chain(std::iter::once(whole.clone()))
                .map(|l| {
                    if l == w || (w.len() >= 3 && l.starts_with(&w)) {
                        1.0
                    } else {
                        let longest = w.chars().count().max(l.chars().count()).max(1);
                        1.0 - edit_distance(&w, &l) as f32 / longest as f32
                    }
                })
                .fold(0.0, f32::max)
        })
        .fold(1.0, f32::min)
}

fn option_of(intent: &Intent) -> Option<AppOption> {
    match intent {
        Intent::OpenApp {
            name,
            app_id,
            window_id,
            ..
        } => Some(AppOption {
            name: name.clone(),
            app_id: app_id.clone(),
            window_id: *window_id,
        }),
        _ => None,
    }
}

/// An app found for a spoken name, before it's opened: open it when the
/// words fit; ask "Weather or WhatsApp?" when the name is only near a word
/// and also sounds like another app; ask "Open Weather?" when it's only near.
/// Apps opened by voice lately come first.
fn settle_open(intent: Intent, said: &str, live: &Live) -> Routed {
    let Some(first) = option_of(&intent) else {
        return routed(intent, "grammar", 0.85);
    };
    let fit = word_fit(said, &first.name);
    if fit >= 1.0 {
        return routed(intent, "grammar", 0.85);
    }
    let same = |a: &str, b: &str| normalize(a) == normalize(b);
    let mut options = vec![first];
    for (a, _) in near_apps(said, live) {
        if options.iter().any(|o| same(&o.name, &a.name)) {
            continue;
        }
        if let Some(o) = find_app(&a.name, live).ok().as_ref().and_then(option_of) {
            if !options.iter().any(|x| same(&x.name, &o.name)) {
                options.push(o);
            }
        }
    }
    let opened = |name: &str| live.recent.iter().filter(|r| same(r, name)).count();
    options.sort_by_key(|o| std::cmp::Reverse(opened(&o.name)));
    options.truncate(3);
    if options.len() > 1 {
        return routed(
            Intent::ChooseApp {
                heard_as: said.to_string(),
                options,
            },
            "grammar",
            0.6,
        );
    }
    match intent {
        Intent::OpenApp {
            name,
            app_id,
            window_id,
            heard_as: None,
            ..
        } if fit < WORD_SURE => routed(
            Intent::OpenApp {
                name,
                app_id,
                window_id,
                heard_as: Some(said.to_string()),
                confirm: true,
            },
            "grammar",
            0.6,
        ),
        other => routed(other, "grammar", 0.85),
    }
}

/// The app a name was heard as before ("water" -> WhatsApp), if the user said
/// yes to it once.
fn learnt_app(name: &str, live: &Live) -> Option<Intent> {
    let app = live.heard.get(name)?;
    match find_app(app, live) {
        Ok(Intent::OpenApp {
            name: n,
            app_id,
            window_id,
            ..
        }) => Some(Intent::OpenApp {
            name: n,
            app_id,
            window_id,
            heard_as: Some(name.to_string()),
            confirm: false,
        }),
        _ => None,
    }
}

fn grammar(text: &str, live: &Live) -> Option<Routed> {
    let said = normalize(text);
    if said.is_empty() {
        return None;
    }
    let is = |list: &[&str]| list.contains(&said.as_str());
    if is(STOP) {
        return Some(routed(Intent::StopVoice, "grammar", 0.95));
    }
    if is(PAUSE) {
        return Some(routed(Intent::PauseVoice, "grammar", 0.95));
    }
    if is(RESUME) {
        return Some(routed(Intent::ResumeVoice, "grammar", 0.95));
    }
    if is(REPEAT) {
        return Some(routed(Intent::Repeat, "grammar", 0.95));
    }
    if is_look(&said) {
        return Some(routed(Intent::Look, "grammar", 0.95));
    }
    if is(CANCEL) {
        return Some(
            match live
                .current
                .and_then(|id| live.tasks.iter().find(|t| t.id == id))
            {
                Some(t) => routed(
                    Intent::CancelTask {
                        task_id: t.id.clone(),
                        name: t.name.clone(),
                    },
                    "grammar",
                    0.9,
                ),
                None => routed(
                    Intent::Unclear {
                        reason: "There's no session in view to cancel.".into(),
                    },
                    "grammar",
                    0.9,
                ),
            },
        );
    }
    // A session by that name comes before a page.
    if let Some(page) = app_page(&said) {
        let name = said.rsplit_once(' ').map_or(said.as_str(), |(_, n)| n);
        if !best_task(name, live.tasks).is_some_and(|(_, s)| s >= 0.9) {
            return Some(routed(
                Intent::OpenPage { page: page.into() },
                "grammar",
                0.95,
            ));
        }
    }
    if is(APPROVE) {
        return Some(routed(Intent::ApproveStage { pick: None }, "grammar", 0.95));
    }
    if let Some(pick) = picks(&said) {
        return Some(routed(
            Intent::ApproveStage { pick: Some(pick) },
            "grammar",
            0.95,
        ));
    }
    // "cancel the API task": only a close name match cancels.
    for lead in ["cancel ", "abort "] {
        if let Some(rest) = said.strip_prefix(lead) {
            let name = strip_filler(rest, &["the", "task", "session"]);
            if let Some((t, score)) = best_task(&name, live.tasks) {
                if score >= 0.8 {
                    return Some(routed(
                        Intent::CancelTask {
                            task_id: t.id.clone(),
                            name: t.name.clone(),
                        },
                        "grammar",
                        0.85,
                    ));
                }
            }
            return Some(routed(
                Intent::Unclear {
                    reason: format!("I didn't find a session called {name} to cancel."),
                },
                "grammar",
                0.8,
            ));
        }
    }
    if is(NEW) {
        return Some(routed(Intent::NewSession { name: None }, "grammar", 0.95));
    }
    for lead in NEW {
        for joiner in [" called ", " named ", " for "] {
            if let Some(rest) = said.strip_prefix(&format!("{lead}{joiner}")) {
                return Some(routed(
                    Intent::NewSession {
                        name: Some(title_case(rest)),
                    },
                    "grammar",
                    0.9,
                ));
            }
        }
    }
    for lead in CAPTURE_LEADS {
        if let Some(rest) = said.strip_prefix(lead) {
            let name = strip_filler(rest, &["the", "my", "window", "app", "screen"]);
            return Some(match best_window(&name, live.windows) {
                Some((w, score)) if score >= 0.6 => routed(
                    Intent::Capture {
                        window_id: w.id,
                        title: w.title.clone(),
                        app: w.app.clone(),
                    },
                    "grammar",
                    score,
                ),
                _ => routed(
                    Intent::Unclear {
                        reason: format!("I can't see a {name} window open."),
                    },
                    "grammar",
                    0.8,
                ),
            });
        }
    }
    if open_lead(&said).is_some_and(|r| BARE_OPEN.contains(&r)) {
        return Some(routed(Intent::OpenWhat, "grammar", 0.9));
    }
    // "open WhatsApp": a session by that name first, then an app, and never Claude.
    if let Some(ask) = opens_app(&said) {
        let name = &ask.tries[0];
        if ask.whole {
            if let Some((t, score)) = best_task(name, live.tasks) {
                if score >= 0.75 {
                    return Some(switch(t, score));
                }
            }
        }
        if !live.apps.is_empty() || !live.windows.is_empty() {
            if let Some(intent) = ask.tries.iter().find_map(|t| learnt_app(t, live)) {
                return Some(routed(intent, "grammar", 0.85));
            }
            let mut closest = None;
            for t in &ask.tries {
                match find_app(t, live) {
                    Ok(intent) => return Some(settle_open(intent, t, live)),
                    Err(c) => closest = closest.or(c),
                }
            }
            if ask.whole {
                // One word Whisper got wrong: ask about the one app it's near.
                let near = near_apps(name, live);
                match near.as_slice() {
                    [(a, s), rest @ ..] if rest.first().is_none_or(|(_, t)| s - t >= 0.05) => {
                        if let Ok(Intent::OpenApp {
                            name: n,
                            app_id,
                            window_id,
                            ..
                        }) = find_app(&a.name, live)
                        {
                            return Some(routed(
                                Intent::OpenApp {
                                    name: n,
                                    app_id,
                                    window_id,
                                    heard_as: Some(name.clone()),
                                    confirm: true,
                                },
                                "grammar",
                                0.6,
                            ));
                        }
                    }
                    [(a, _), ..] => closest = closest.or(Some(a.name.clone())),
                    [] => {}
                }
                return Some(routed(
                    Intent::Unclear {
                        reason: match closest {
                            Some(c) => {
                                format!("I didn't find an app called {name}. The closest is {c}.")
                            }
                            None => format!("I didn't find an app called {name}."),
                        },
                    },
                    "grammar",
                    0.8,
                ));
            }
        }
    }
    for lead in SWITCH_LEADS {
        if let Some(rest) = said.strip_prefix(lead) {
            let name = strip_filler(rest, &["the", "task", "session", "tab"]);
            if name == "main" || name == "main one" || name == "coordinator" {
                if let Some(t) = live
                    .tasks
                    .iter()
                    .find(|t| t.role.as_deref() == Some("main"))
                {
                    return Some(switch(t, 0.95));
                }
            }
            if let Some((t, score)) = best_task(&name, live.tasks) {
                if score >= 0.6 {
                    return Some(switch(t, score));
                }
            }
            // "open the README" is more likely a prompt: let it fall through.
            return None;
        }
    }
    for lead in QUICK_LEADS {
        if said.starts_with(lead) {
            // Keep the original wording after the lead's last word.
            let last = lead.split_whitespace().last().unwrap_or(lead.trim());
            let lower = text.to_lowercase();
            let Some(at) = lower.find(last) else { continue };
            let q = text[at + last.len()..]
                .trim_start_matches([',', ':', ';', '-', ' ', '.'])
                .trim();
            if !q.is_empty() {
                return Some(routed(
                    Intent::Quick {
                        text: q.to_string(),
                    },
                    "grammar",
                    0.9,
                ));
            }
        }
    }
    None
}

fn switch(t: &Task, confidence: f32) -> Routed {
    routed(
        Intent::SwitchTo {
            task_id: t.id.clone(),
            name: t.name.clone(),
        },
        "grammar",
        confidence,
    )
}

/// Short commands said a little differently. Never a cancel.
fn close_match(said: &str) -> Option<Routed> {
    if word_count(said) > 5 {
        return None;
    }
    let sets: [(&[&str], Intent); 4] = [
        (STOP, Intent::StopVoice),
        (PAUSE, Intent::PauseVoice),
        (RESUME, Intent::ResumeVoice),
        (REPEAT, Intent::Repeat),
    ];
    let mut best: Option<(f32, Intent)> = None;
    for (phrases, intent) in sets {
        for p in phrases {
            let s = similarity(said, p);
            if best.as_ref().is_none_or(|(b, _)| s > *b) {
                best = Some((s, intent.clone()));
            }
        }
    }
    best.filter(|(s, _)| *s >= 0.75)
        .map(|(s, intent)| routed(intent, "match", s))
}

/// Word-level similarity, 0-1: shared words over the longer phrase, with
/// near-spellings ("repete") counted as shared.
pub fn similarity(a: &str, b: &str) -> f32 {
    let aw: Vec<&str> = a
        .split_whitespace()
        .filter(|w| !FILLER.contains(w))
        .collect();
    let bw: Vec<&str> = b
        .split_whitespace()
        .filter(|w| !FILLER.contains(w))
        .collect();
    if aw.is_empty() || bw.is_empty() {
        return 0.0;
    }
    let shared = aw
        .iter()
        .filter(|w| bw.iter().any(|v| close_word(w, v)))
        .count();
    shared as f32 / aw.len().max(bw.len()) as f32
}

const FILLER: &[&str] = &[
    "the", "a", "an", "it", "that", "this", "me", "you", "just", "now",
];

fn close_word(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    if a.len() < 4 || b.len() < 4 {
        return false;
    }
    edit_distance(a, b) <= 1 + (a.len().max(b.len()) / 6)
}

/// Edit distance between two strings (apps' sound keys use it too).
pub fn distance(a: &str, b: &str) -> usize {
    edit_distance(a, b)
}

fn edit_distance(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut cur = vec![i; b.len() + 1];
        for j in 1..=b.len() {
            let cost = usize::from(a[i - 1] != b[j - 1]);
            cur[j] = (prev[j] + 1).min(cur[j - 1] + 1).min(prev[j - 1] + cost);
        }
        prev = cur;
    }
    prev[b.len()]
}

fn strip_filler(s: &str, drop: &[&str]) -> String {
    s.split_whitespace()
        .filter(|w| !drop.contains(w))
        .collect::<Vec<_>>()
        .join(" ")
}

fn title_case(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

/// How well a spoken name fits a label, 0-1.
pub fn name_score(said: &str, label: &str) -> f32 {
    let label = normalize(label);
    if said.is_empty() || label.is_empty() {
        return 0.0;
    }
    if label == said {
        return 1.0;
    }
    let sw: Vec<&str> = said.split_whitespace().collect();
    let lw: Vec<&str> = label.split_whitespace().collect();
    let hits = sw
        .iter()
        .filter(|w| {
            lw.iter()
                .any(|l| close_word(w, l) || (w.len() >= 3 && l.starts_with(*w)))
        })
        .count();
    let cover = hits as f32 / sw.len() as f32;
    // Every word said is in the label: strong, a little less for long labels.
    let fit = cover * (0.75 + 0.25 * (sw.len() as f32 / lw.len() as f32).min(1.0));
    if label.contains(said) {
        fit.max(0.85)
    } else {
        fit
    }
}

fn best_task<'a>(said: &str, tasks: &'a [Task]) -> Option<(&'a Task, f32)> {
    tasks
        .iter()
        .map(|t| (t, name_score(said, &t.name)))
        .max_by(|a, b| a.1.total_cmp(&b.1))
}

fn best_window<'a>(said: &str, windows: &'a [WindowInfo]) -> Option<(&'a WindowInfo, f32)> {
    windows
        .iter()
        .map(|w| {
            let s = name_score(said, &w.app).max(name_score(said, &w.title) * 0.95);
            (w, s)
        })
        .max_by(|a, b| a.1.total_cmp(&b.1))
}

/// Ask the local model, briefly. Only these answers are taken, and never a
/// cancel: anything else falls through to Claude.
async fn local_model(url: &str, text: &str, live: &Live<'_>) -> Option<Routed> {
    let sessions: Vec<&str> = live
        .tasks
        .iter()
        .map(|t| t.name.as_str())
        .take(30)
        .collect();
    let windows: Vec<&str> = live
        .windows
        .iter()
        .map(|w| w.app.as_str())
        .take(30)
        .collect();
    let system = "You sort a spoken command for a desktop app. Answer with one JSON object and nothing else: \
{\"intent\": one of \"stop_voice\", \"pause_voice\", \"resume_voice\", \"repeat\", \"switch\", \"capture\", \"new_session\", \"none\", \"target\": a name from the lists or null}. \
Use \"none\" when the words are a request for the assistant rather than a command for the app.";
    let user = format!(
        "Sessions: {}\nOpen apps: {}\nCommand: {}",
        serde_json::to_string(&sessions).ok()?,
        serde_json::to_string(&windows).ok()?,
        text.trim()
    );
    let body = json!({
        "messages": [{"role":"system","content":system},{"role":"user","content":user}],
        "temperature": 0,
        "max_tokens": 60,
        "response_format": {"type": "json_object"},
    });
    let c = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_millis(1500))
        .build()
        .ok()?;
    let r = c
        .post(format!("{url}/v1/chat/completions"))
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .ok()?;
    let v: Value = serde_json::from_slice(&r.bytes().await.ok()?).ok()?;
    let content = v["choices"][0]["message"]["content"].as_str()?;
    let start = content.find('{')?;
    let end = content.rfind('}')?;
    let ans: Value = serde_json::from_str(&content[start..=end]).ok()?;
    let target = ans["target"].as_str().map(normalize).unwrap_or_default();
    let intent = match ans["intent"].as_str()? {
        "stop_voice" => Intent::StopVoice,
        "pause_voice" => Intent::PauseVoice,
        "resume_voice" => Intent::ResumeVoice,
        "repeat" => Intent::Repeat,
        "new_session" => Intent::NewSession { name: None },
        "switch" => {
            let (t, s) = best_task(&target, live.tasks)?;
            if s < 0.6 {
                return None;
            }
            Intent::SwitchTo {
                task_id: t.id.clone(),
                name: t.name.clone(),
            }
        }
        "capture" => {
            let (w, s) = best_window(&target, live.windows)?;
            if s < 0.6 {
                return None;
            }
            Intent::Capture {
                window_id: w.id,
                title: w.title.clone(),
                app: w.app.clone(),
            }
        }
        _ => return None,
    };
    Some(routed(intent, "local", 0.7))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_apps_own_pages_and_a_stage_open_by_voice() {
        let live = Live {
            tasks: &[],
            windows: &[],
            apps: &[],
            heard: &BTreeMap::new(),
            recent: &[],
            current: None,
        };
        let what = |t: &str| grammar(t, &live).map(|r| r.intent);
        assert_eq!(
            what("Show me the methods."),
            Some(Intent::OpenPage {
                page: "methods".into()
            })
        );
        assert_eq!(
            what("open method runs"),
            Some(Intent::OpenPage {
                page: "runs".into()
            })
        );
        for (said, page) in [
            ("open the studio", "studio"),
            ("show my skills", "skills"),
            ("Show me what it made.", "creations"),
            ("show me the changes", "changes"),
            ("open my dev server", "site"),
            ("Show me the design system.", "design"),
        ] {
            assert_eq!(
                what(said),
                Some(Intent::OpenPage { page: page.into() }),
                "{said}"
            );
        }
        assert_eq!(
            what("Approve the stage."),
            Some(Intent::ApproveStage { pick: None })
        );
        assert_eq!(
            what("Pick bee"),
            Some(Intent::ApproveStage { pick: Some(1) })
        );
        assert_eq!(
            what("go with option A"),
            Some(Intent::ApproveStage { pick: Some(0) })
        );
        // Only the exact words: "pick a colour" is something to say to Claude.
        assert!(!matches!(
            what("pick a colour for the header"),
            Some(Intent::ApproveStage { .. })
        ));
        assert!(!matches!(
            what("approve"),
            Some(Intent::ApproveStage { .. })
        ));
    }

    #[test]
    fn remembered_words_replay_only_when_said_exactly() {
        let kept = vec!["turn bluetooth off".to_string()];
        let r = replay_match(&normalize("Hey Claude, turn Bluetooth off please"), &kept).unwrap();
        assert_eq!(
            r.intent,
            Intent::Replay {
                said: "turn bluetooth off".into()
            }
        );
        assert!(replay_match(&normalize("turn bluetooth on"), &kept).is_none());
        assert!(replay_match(&normalize("turn bluetooth"), &kept).is_none());
        assert!(replay_match("", &kept).is_none());
    }

    #[test]
    fn screen_tasks_are_doing_words_not_questions() {
        for yes in [
            "turn on bluetooth",
            "turn bluetooth off",
            "reply thanks to mom on whatsapp",
            "toggle dark mode",
            "click the send button",
            "set night light to on in settings",
            "switch off wifi",
        ] {
            assert!(screen_task(&normalize(yes)), "{yes}");
        }
        for no in [
            "what is bluetooth",
            "how do i turn on bluetooth",
            "turn",
            "write a poem about bluetooth",
            "open whatsapp",
            "tell me a joke",
            "can you turn on bluetooth",
            "check the weather",
        ] {
            assert!(!screen_task(&normalize(no)), "{no}");
        }
    }

    #[test]
    fn a_stopped_list_goes_on_by_name() {
        for yes in [
            "Carry on with the list.",
            "continue the list",
            "keep going with my checklist",
            "resume the screen task",
            "finish the rest of the list",
            "go on with that list please",
        ] {
            assert!(goes_on(&normalize(yes)), "{yes}");
        }
        for no in [
            // These are for its own voice.
            "carry on",
            "continue",
            "go on",
            // And these are for Claude.
            "carry on with the tests",
            "finish the list component",
            "continue with the task list page",
            "show me the list",
        ] {
            assert!(!goes_on(&normalize(no)), "{no}");
        }
    }

    fn task(id: &str, name: &str) -> Task {
        serde_json::from_value(json!({
            "id": id, "name": name, "cwd": "/tmp", "mode": "chat", "level": "ask",
            "createdAt": 0, "updatedAt": 0
        }))
        .unwrap_or_else(|e| panic!("task fixture: {e}"))
    }

    fn win(id: i64, title: &str, app: &str) -> WindowInfo {
        WindowInfo {
            id,
            title: title.into(),
            app: app.into(),
        }
    }

    fn routes(text: &str, current: Option<&str>, companion: bool) -> Option<Intent> {
        let tasks = vec![task("a", "API refactor"), task("b", "Landing page")];
        let windows = vec![
            win(1, "General | Slack", "slack"),
            win(2, "notes.txt - Notepad", "notepad"),
        ];
        let apps = vec![
            StartApp {
                name: "WhatsApp".into(),
                app_id: "5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App".into(),
            },
            StartApp {
                name: "Spotify".into(),
                app_id: "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify".into(),
            },
            StartApp {
                name: "Calculator".into(),
                app_id: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App".into(),
            },
            StartApp {
                name: "Notepad".into(),
                app_id: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App".into(),
            },
            StartApp {
                name: "Visual Studio Code".into(),
                app_id: "Microsoft.VisualStudioCode".into(),
            },
        ];
        let mut heard = BTreeMap::new();
        heard.insert("spotty fly".to_string(), "Spotify".to_string());
        let live = Live {
            tasks: &tasks,
            windows: &windows,
            apps: &apps,
            heard: &heard,
            recent: &[],
            current,
        };
        grammar(text, &live)
            .or_else(|| {
                if companion {
                    app_miss(&normalize(text), &live)
                } else {
                    None
                }
            })
            .or_else(|| close_match(&normalize(text)))
            .map(|r| r.intent)
    }

    fn route(text: &str, current: Option<&str>) -> Option<Intent> {
        routes(text, current, false)
    }

    #[test]
    fn what_is_on_screen_reads_the_screen() {
        for said in [
            "What's on screen?",
            "hey Claude, what's on my screen",
            "what\u{2019}s on the screen",
            "what is on my screen",
            "read the screen please",
            "look at my screen",
        ] {
            assert_eq!(route(said, None), Some(Intent::Look), "{said}");
        }
        assert_ne!(
            route("read the screen reader docs", None),
            Some(Intent::Look)
        );
        assert_ne!(route("what's on the menu", None), Some(Intent::Look));
    }

    #[test]
    fn stop_only_stops_the_voice() {
        assert_eq!(route("Stop.", Some("a")), Some(Intent::StopVoice));
        assert_eq!(
            route("hey Claude, stop talking please", None),
            Some(Intent::StopVoice)
        );
        assert_eq!(
            route("please stop reading it", None),
            Some(Intent::StopVoice)
        );
    }

    #[test]
    fn cancel_needs_the_word() {
        assert_eq!(
            route("cancel the task", Some("a")),
            Some(Intent::CancelTask {
                task_id: "a".into(),
                name: "API refactor".into()
            })
        );
        assert!(matches!(
            route("cancel", None),
            Some(Intent::Unclear { .. })
        ));
        assert!(matches!(
            route("cancel the landing page", None),
            Some(Intent::CancelTask { .. })
        ));
        // Close-match never cancels.
        assert!(close_match("cancel the tusk").is_none());
    }

    #[test]
    fn switch_and_capture_fill_from_whats_open() {
        assert_eq!(
            route("switch to the landing page", None),
            Some(Intent::SwitchTo {
                task_id: "b".into(),
                name: "Landing page".into()
            })
        );
        assert!(matches!(
            route("capture Slack", None),
            Some(Intent::Capture { window_id: 1, .. })
        ));
        assert!(matches!(
            route("take a screenshot of the notepad window", None),
            Some(Intent::Capture { window_id: 2, .. })
        ));
        assert!(matches!(
            route("capture Figma", None),
            Some(Intent::Unclear { .. })
        ));
        // Not a session: a prompt.
        assert_eq!(route("open the readme and fix the typo", None), None);
    }

    #[test]
    fn open_finds_apps_by_name_and_sound() {
        let Some(Intent::OpenApp {
            name,
            app_id,
            heard_as,
            ..
        }) = route("Hey Claude, open WhatsApp.", None)
        else {
            panic!("not opened");
        };
        assert_eq!(name, "WhatsApp");
        assert!(app_id.unwrap().contains("WhatsApp"));
        assert_eq!(heard_as, None);
        // Whisper's spelling of a name it doesn't know.
        assert!(matches!(
            route("open what's up", None),
            Some(Intent::OpenApp {
                heard_as: Some(_),
                ..
            })
        ));
        assert!(matches!(
            route("launch VS code", None),
            Some(Intent::OpenApp { .. }) | Some(Intent::Unclear { .. })
        ));
        // An open window is brought forward rather than a second copy started.
        assert!(matches!(
            route("open notepad", None),
            Some(Intent::OpenApp {
                window_id: Some(2),
                app_id: Some(_),
                ..
            })
        ));
        // No such app: answered here, not sent to Claude.
        assert!(matches!(
            route("open Photoshop", None),
            Some(Intent::Unclear { .. })
        ));
        // A session by that name still wins.
        assert!(matches!(
            route("open the landing page", None),
            Some(Intent::SwitchTo { .. })
        ));
    }

    #[test]
    fn open_ignores_words_whisper_adds_after_the_name() {
        let opened = |text: &str| match route(text, None) {
            Some(Intent::OpenApp { name, .. }) => name,
            other => panic!("{text:?} gave {other:?}"),
        };
        assert_eq!(
            opened("Hey Claude, open what's up this though."),
            "WhatsApp"
        );
        assert_eq!(opened("open what's up this though"), "WhatsApp");
        assert_eq!(opened("Open WhatsApp desktop please."), "WhatsApp");
        assert_eq!(opened("open whatsup"), "WhatsApp");
        assert_eq!(opened("open what's up this morning"), "WhatsApp");
        // Still requests, for Claude.
        assert_eq!(route("open notes in VS Code", None), None);
        assert_eq!(route("open notes for the meeting tomorrow", None), None);
        assert_eq!(route("open my holiday photos folder", None), None);
    }

    /// "Hey Claude, open water." with Weather installed: Weather is only near
    /// the word, and WhatsApp sounds like it, so ask which.
    fn with_weather(text: &str, heard: &[(&str, &str)], recent: &[&str]) -> Option<Intent> {
        let apps = vec![
            StartApp {
                name: "WhatsApp".into(),
                app_id: "5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App".into(),
            },
            StartApp {
                name: "Weather".into(),
                app_id: "Microsoft.BingWeather_8wekyb3d8bbwe!App".into(),
            },
            StartApp {
                name: "Spotify".into(),
                app_id: "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify".into(),
            },
        ];
        let heard: BTreeMap<String, String> = heard
            .iter()
            .map(|(h, a)| (h.to_string(), a.to_string()))
            .collect();
        let recent: Vec<String> = recent.iter().map(|r| r.to_string()).collect();
        let live = Live {
            tasks: &[],
            windows: &[],
            apps: &apps,
            heard: &heard,
            recent: &recent,
            current: None,
        };
        grammar(text, &live).map(|r| r.intent)
    }

    fn choices(intent: Option<Intent>) -> Vec<String> {
        match intent {
            Some(Intent::ChooseApp { heard_as, options }) => {
                assert_eq!(heard_as, "water");
                options.into_iter().map(|o| o.name).collect()
            }
            other => panic!("expected a question, got {other:?}"),
        }
    }

    #[test]
    fn a_name_near_two_apps_asks_which() {
        assert_eq!(
            choices(with_weather("Hey Claude, open water.", &[], &[])),
            ["Weather", "WhatsApp"]
        );
        // The app you've been opening by voice comes first.
        assert_eq!(
            choices(with_weather(
                "Hey Claude, open water.",
                &[],
                &["WhatsApp", "WhatsApp", "WhatsApp"]
            )),
            ["WhatsApp", "Weather"]
        );
        // A name you taught (or said yes to) opens straight away.
        assert!(matches!(
            with_weather("open water", &[("water", "WhatsApp")], &[]),
            Some(Intent::OpenApp { confirm: false, ref name, .. }) if name == "WhatsApp"
        ));
        // The right word opens without a question.
        assert!(matches!(
            with_weather("open weather", &[], &[]),
            Some(Intent::OpenApp { confirm: false, heard_as: None, ref name, .. }) if name == "Weather"
        ));
        assert!(matches!(
            with_weather("open whatsapp", &[], &["Weather"]),
            Some(Intent::OpenApp { confirm: false, ref name, .. }) if name == "WhatsApp"
        ));
        // Only near one word, and like nothing else: ask about that one.
        let spatofy = with_weather("open spatofy", &[], &[]);
        assert!(
            matches!(&spatofy, Some(Intent::OpenApp { confirm: true, name, heard_as: Some(h), .. })
                if name == "Spotify" && h == "spatofy"),
            "{spatofy:?}"
        );
        // One letter out on a long name still opens.
        assert!(matches!(
            with_weather("open wether", &[], &[]),
            Some(Intent::OpenApp { confirm: false, ref name, .. }) if name == "Weather"
        ));
        assert!(matches!(
            with_weather("open spottify", &[], &[]),
            Some(Intent::OpenApp { confirm: false, ref name, .. }) if name == "Spotify"
        ));
    }

    #[test]
    fn word_fit_is_letter_by_letter() {
        assert_eq!(word_fit("weather", "Weather"), 1.0);
        assert_eq!(word_fit("whats", "WhatsApp"), 1.0);
        assert!(word_fit("water", "Weather") < WORD_SURE);
        // Two letters out of eight: asked once, then learnt on the yes.
        assert!(word_fit("whatsup", "WhatsApp") < WORD_SURE);
        assert!(word_fit("spottify", "Spotify") >= WORD_SURE);
    }

    #[test]
    fn a_misheard_name_is_asked_about() {
        // "water" is only near WhatsApp: asked, not opened.
        assert!(matches!(
            route("take a open water", None),
            Some(Intent::OpenApp { confirm: true, ref name, heard_as: Some(ref h), .. })
                if name == "WhatsApp" && h == "water"
        ));
        // A name heard before and confirmed opens at once.
        assert!(matches!(
            route("open spotty fly", None),
            Some(Intent::OpenApp { confirm: false, ref name, .. }) if name == "Spotify"
        ));
        // A word or two before "open" are fine; a "don't" is not.
        assert!(matches!(
            route("can you open spotify", None),
            Some(Intent::OpenApp { confirm: false, .. })
        ));
        assert_eq!(route("don't open spotify", None), None);
    }

    #[test]
    fn open_alone_asks_what() {
        assert_eq!(route("Open.", None), Some(Intent::OpenWhat));
        assert_eq!(route("a cloud open", None), Some(Intent::OpenWhat));
        assert_eq!(route("hey Claude, open up", None), Some(Intent::OpenWhat));
    }

    #[test]
    fn the_companion_never_sends_a_failed_open_on() {
        // In a session, Claude can still be asked to open a file.
        assert_eq!(route("open notes in VS Code", None), None);
        // The companion's quick questions can't open anything: answer here.
        assert!(matches!(
            routes("open my holiday photos folder", None, true),
            Some(Intent::Unclear { ref reason }) if reason.starts_with("I couldn't find an app called holiday photos")
        ));
        assert!(routes("open notes in VS Code", None, true).is_some());
        assert!(matches!(
            routes("open what's up this morning with Sam please", None, true),
            Some(Intent::OpenApp { confirm: true, ref name, .. }) if name == "WhatsApp"
        ));
    }

    #[test]
    fn quick_and_repeat() {
        assert_eq!(
            route("Quick question: what's 12% of 340?", None),
            Some(Intent::Quick {
                text: "what's 12% of 340?".into()
            })
        );
        assert_eq!(route("say that again", None), Some(Intent::Repeat));
        assert_eq!(route("repete that", None), Some(Intent::Repeat));
        assert_eq!(
            route("new session called voice tests", None),
            Some(Intent::NewSession {
                name: Some("Voice tests".into())
            })
        );
        assert_eq!(route("write a function that adds two numbers", None), None);
    }
}
