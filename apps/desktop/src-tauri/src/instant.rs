//! Small spoken commands that are one key or one switch: "next tab", "volume
//! up", "minimize". They run here straight away, with no model call.
//!
//! Only a whole phrase counts. Anything longer, or with a second step in it,
//! goes on to the planner or Claude as before. The words that control
//! agent-rs's own voice ("stop", "pause", "mute", "again") keep that meaning.

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Duration;

/// How long after an instant command "again" still means that command.
const AGAIN: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Instant {
    NextTab,
    PreviousTab,
    NewTab,
    CloseTab,
    ReopenTab,
    Back,
    Forward,
    Copy,
    Undo,
    Redo,
    ScrollDown,
    ScrollUp,
    ScrollTop,
    ScrollBottom,
    Minimize,
    Maximize,
    Restore,
    VolumeUp,
    VolumeDown,
    SoundOff,
    SoundOn,
    Play,
    Pause,
    NextTrack,
    PreviousTrack,
}

/// What a whole phrase asks for, if it's one of these. `said` is normalized.
pub fn parse(said: &str) -> Option<Instant> {
    const LEADS: &[&str] = &["can", "could", "would", "will", "you", "just", "then"];
    const SMALL: &[&str] = &["the", "my", "this", "that", "it", "a", "me"];
    const TAILS: &[&str] = &["bit", "little", "more", "further", "again", "for"];
    let mut words: Vec<&str> = said.split_whitespace().collect();
    if words.len() > 8 {
        return None;
    }
    while words.len() > 1 && LEADS.contains(&words[0]) {
        words.remove(0);
    }
    words.retain(|w| !SMALL.contains(w));
    while words.len() > 1 && words.last().is_some_and(|w| TAILS.contains(w)) {
        words.pop();
    }
    Some(match words.join(" ").as_str() {
        "next tab" | "go to next tab" | "switch to next tab" | "tab right" => Instant::NextTab,
        "previous tab"
        | "go to previous tab"
        | "switch to previous tab"
        | "last tab"
        | "tab left" => Instant::PreviousTab,
        "new tab" | "open new tab" | "open tab" => Instant::NewTab,
        "close tab" | "close current tab" => Instant::CloseTab,
        "reopen tab" | "reopen closed tab" | "reopen last tab" | "undo close tab" => {
            Instant::ReopenTab
        }
        "go back" | "back" | "go back page" | "previous page" => Instant::Back,
        "go forward" | "forward" | "go forward page" => Instant::Forward,
        "copy" => Instant::Copy,
        "undo" => Instant::Undo,
        "redo" => Instant::Redo,
        "scroll down" | "page down" => Instant::ScrollDown,
        "scroll up" | "page up" => Instant::ScrollUp,
        "scroll to top" | "go to top" | "scroll to very top" | "back to top" => Instant::ScrollTop,
        "scroll to bottom" | "go to bottom" | "scroll to very bottom" | "scroll to end" => {
            Instant::ScrollBottom
        }
        "minimize" | "minimise" | "minimize window" | "minimise window" => Instant::Minimize,
        "maximize" | "maximise" | "maximize window" | "maximise window" => Instant::Maximize,
        "restore window" | "bring window back" | "unmaximize" | "unminimize" => Instant::Restore,
        "volume up" | "turn up" | "turn up volume" | "turn volume up" | "turn sound up"
        | "turn up sound" | "turn up music" | "turn music up" | "louder" | "raise volume"
        | "increase volume" => Instant::VolumeUp,
        "volume down" | "turn down" | "turn down volume" | "turn volume down"
        | "turn sound down" | "turn down sound" | "turn down music" | "turn music down"
        | "quieter" | "lower volume" | "decrease volume" => Instant::VolumeDown,
        "mute sound" | "mute volume" | "mute computer" | "mute audio" | "mute speakers"
        | "turn sound off" | "turn off sound" => Instant::SoundOff,
        "unmute" | "unmute sound" | "unmute volume" | "unmute computer" | "unmute audio"
        | "unmute speakers" | "turn sound on" | "turn on sound" => Instant::SoundOn,
        "play" | "play music" | "play song" | "play video" | "resume music" | "resume song"
        | "resume video" | "unpause music" | "unpause video" => Instant::Play,
        "pause music" | "pause song" | "pause video" | "pause track" | "pause playback"
        | "stop music" => Instant::Pause,
        "next song" | "next track" | "skip" | "skip song" | "skip track" | "play next song" => {
            Instant::NextTrack
        }
        "previous song" | "previous track" | "last song" | "play previous song" => {
            Instant::PreviousTrack
        }
        _ => return None,
    })
}

impl Instant {
    /// Sound and media: about the whole computer, not a window.
    pub fn is_sound(self) -> bool {
        matches!(
            self,
            Instant::VolumeUp
                | Instant::VolumeDown
                | Instant::SoundOff
                | Instant::SoundOn
                | Instant::Play
                | Instant::Pause
                | Instant::NextTrack
                | Instant::PreviousTrack
        )
    }

    /// The shortcut it presses in the window. Scrolling uses these only where
    /// the window has nothing it can scroll directly.
    pub fn keys(self) -> Option<&'static str> {
        Some(match self {
            Instant::NextTab => "ctrl+tab",
            Instant::PreviousTab => "ctrl+shift+tab",
            Instant::NewTab => "ctrl+t",
            Instant::CloseTab => "ctrl+w",
            Instant::ReopenTab => "ctrl+shift+t",
            Instant::Back => "alt+left",
            Instant::Forward => "alt+right",
            Instant::Copy => "ctrl+c",
            Instant::Undo => "ctrl+z",
            Instant::Redo => "ctrl+y",
            Instant::ScrollDown => "page down",
            Instant::ScrollUp => "page up",
            Instant::ScrollTop => "ctrl+home",
            Instant::ScrollBottom => "ctrl+end",
            _ => return None,
        })
    }

    /// The words the user sees once it's done.
    pub fn done(self) -> &'static str {
        match self {
            Instant::NextTab => "Next tab.",
            Instant::PreviousTab => "Previous tab.",
            Instant::NewTab => "New tab.",
            Instant::CloseTab => "Closed the tab.",
            Instant::ReopenTab => "Reopened the tab.",
            Instant::Back => "Back.",
            Instant::Forward => "Forward.",
            Instant::Copy => "Copied.",
            Instant::Undo => "Undone.",
            Instant::Redo => "Redone.",
            Instant::ScrollDown => "Scrolled down.",
            Instant::ScrollUp => "Scrolled up.",
            Instant::ScrollTop => "At the top.",
            Instant::ScrollBottom => "At the bottom.",
            Instant::Minimize => "Minimized.",
            Instant::Maximize => "Maximized.",
            Instant::Restore => "Window restored.",
            Instant::VolumeUp => "Volume up.",
            Instant::VolumeDown => "Volume down.",
            Instant::SoundOff => "Sound off.",
            Instant::SoundOn => "Sound on.",
            Instant::Play => "Playing.",
            Instant::Pause => "Paused.",
            Instant::NextTrack => "Next track.",
            Instant::PreviousTrack => "Previous track.",
        }
    }

    /// Asks on a card first, as the same key does anywhere else.
    pub fn asks(self) -> bool {
        self.keys()
            .and_then(|k| crate::hands::parse_keys(k).ok())
            .is_some_and(|k| k.risky())
    }

    /// Said with agent-rs in front, it's more likely about the session's work.
    fn could_be_for_a_session(self) -> bool {
        matches!(
            self,
            Instant::Back | Instant::Forward | Instant::Copy | Instant::Undo | Instant::Redo
        )
    }
}

/// What the choice depends on.
pub struct Now {
    /// The user lets agent-rs act on the screen.
    pub acting: bool,
    /// They're looking at agent-rs itself.
    pub own_front: bool,
    /// The last thing they said was this, moments ago.
    pub last: Option<Instant>,
}

/// The instant command in what was said, if it should run as one.
pub fn choose(said: &str, now: &Now) -> Option<Instant> {
    let what = match said {
        "again" | "do that again" | "do it again" | "once more" => now.last?,
        _ => parse(said)?,
    };
    if what.is_sound() {
        return Some(what);
    }
    (now.acting && !(now.own_front && what.could_be_for_a_session())).then_some(what)
}

/// Several screen steps in one breath, one of them an instant one ("next tab
/// and scroll down"): a job for the planner.
pub fn several(text: &str) -> bool {
    let steps: Vec<String> = text
        .to_lowercase()
        .replace([',', '.', ';'], " then ")
        .replace(" and ", " then ")
        .split(" then ")
        .map(crate::router::normalize)
        .filter(|s| !s.is_empty() && s != "then" && s != "and")
        .collect();
    // Beside a screen step, these are for the screen too.
    const ALSO: &[&str] = &["open ", "close ", "go to ", "search ", "send "];
    let screen = |s: &str| parse(s).is_some() || crate::router::screen_task(s);
    steps.len() > 1
        && steps.iter().any(|s| screen(s))
        && steps
            .iter()
            .all(|s| screen(s) || ALSO.iter().any(|l| s.starts_with(l)))
}

/// The volume after one step up or down, 0 to 1: the next round ten.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn louder(now: f32, what: Instant) -> f32 {
    // Windows hands back 0.39999998 for 40%.
    let percent = (now * 100.0).round();
    let to = if what == Instant::VolumeUp {
        ((percent / 10.0).floor() + 1.0) * 10.0
    } else {
        ((percent / 10.0).ceil() - 1.0) * 10.0
    };
    to.clamp(0.0, 100.0) / 100.0
}

static LAST: Mutex<Option<(Instant, std::time::Instant)>> = Mutex::new(None);

/// The last thing said was an instant command, or something else.
pub fn said(what: Option<Instant>) {
    *LAST.lock().unwrap_or_else(|e| e.into_inner()) = what.map(|w| (w, std::time::Instant::now()));
}

pub fn last() -> Option<Instant> {
    let l = LAST.lock().unwrap_or_else(|e| e.into_inner());
    l.filter(|(_, at)| at.elapsed() < AGAIN).map(|(w, _)| w)
}

/// Do it, asking first where it closes something. The words are for the user.
#[tauri::command]
pub async fn screen_instant(
    app: tauri::AppHandle,
    what: Instant,
    core: tauri::State<'_, std::sync::Arc<crate::Core>>,
) -> Result<String, String> {
    let s = core.settings();
    if !what.is_sound() && !(s.screen_reading && s.screen_actions) {
        return Err("Turn on screen actions in Settings > Screen first.".into());
    }
    crate::hands::set_app(&app);
    tauri::async_runtime::spawn_blocking(move || {
        if what.is_sound() {
            crate::hands::sound(what)
        } else {
            crate::hands::instant(&app, what)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::router::normalize;

    const ALL: &[Instant] = &[
        Instant::NextTab,
        Instant::PreviousTab,
        Instant::NewTab,
        Instant::CloseTab,
        Instant::ReopenTab,
        Instant::Back,
        Instant::Forward,
        Instant::Copy,
        Instant::Undo,
        Instant::Redo,
        Instant::ScrollDown,
        Instant::ScrollUp,
        Instant::ScrollTop,
        Instant::ScrollBottom,
        Instant::Minimize,
        Instant::Maximize,
        Instant::Restore,
        Instant::VolumeUp,
        Instant::VolumeDown,
        Instant::SoundOff,
        Instant::SoundOn,
        Instant::Play,
        Instant::Pause,
        Instant::NextTrack,
        Instant::PreviousTrack,
    ];

    fn heard(text: &str) -> Option<Instant> {
        parse(&normalize(text))
    }

    fn acting() -> Now {
        Now {
            acting: true,
            own_front: false,
            last: None,
        }
    }

    #[test]
    fn short_commands_are_known_however_whisper_writes_them() {
        for (text, want) in [
            ("Next tab.", Instant::NextTab),
            ("Go to the next tab, please.", Instant::NextTab),
            ("previous tab", Instant::PreviousTab),
            ("Open a new tab", Instant::NewTab),
            ("Close this tab.", Instant::CloseTab),
            ("reopen the tab", Instant::ReopenTab),
            ("Go back", Instant::Back),
            ("go forward", Instant::Forward),
            ("Copy that.", Instant::Copy),
            ("undo", Instant::Undo),
            ("Redo that", Instant::Redo),
            ("Scroll down.", Instant::ScrollDown),
            ("scroll down a bit more", Instant::ScrollDown),
            ("Page up", Instant::ScrollUp),
            ("Scroll to the top", Instant::ScrollTop),
            ("go to the bottom", Instant::ScrollBottom),
            ("Minimise this window", Instant::Minimize),
            ("minimize", Instant::Minimize),
            ("Maximize it", Instant::Maximize),
            ("restore the window", Instant::Restore),
            ("Volume up.", Instant::VolumeUp),
            ("Turn it up", Instant::VolumeUp),
            ("turn the volume down", Instant::VolumeDown),
            ("Hey Claude, turn down the volume", Instant::VolumeDown),
            ("Mute the sound", Instant::SoundOff),
            ("unmute", Instant::SoundOn),
            ("Pause the music", Instant::Pause),
            ("play music", Instant::Play),
            ("Can you skip this song?", Instant::NextTrack),
            ("previous song", Instant::PreviousTrack),
        ] {
            assert_eq!(heard(text), Some(want), "{text}");
        }
    }

    #[test]
    fn longer_things_are_not_cut_down_to_a_command() {
        for text in [
            "next tab and scroll down",
            "undo the last commit",
            "go back to the version from yesterday",
            "copy the first paragraph into the email",
            "close the tab with the invoice",
            "scroll down to the pricing table",
            "minimize the bundle size",
            "turn the volume down in Spotify",
            "how do I minimize a window",
            "play the video on the landing page",
            "",
            "the",
        ] {
            assert_eq!(heard(text), None, "{text}");
        }
    }

    #[test]
    fn words_for_agent_rs_own_voice_keep_their_meaning() {
        for text in crate::router::voice_words() {
            assert_eq!(heard(text), None, "{text}");
            assert_eq!(choose(&normalize(text), &acting()), None, "{text}");
        }
    }

    #[test]
    fn again_repeats_only_right_after_one() {
        let after = |last| Now { last, ..acting() };
        for s in ["again", "do that again", "do it again", "once more"] {
            assert_eq!(
                choose(s, &after(Some(Instant::NextTab))),
                Some(Instant::NextTab),
                "{s}"
            );
            assert_eq!(choose(s, &after(None)), None, "{s}");
        }
        // Reading the reply again is still that.
        assert_eq!(
            choose("say that again", &after(Some(Instant::NextTab))),
            None
        );
    }

    #[test]
    fn a_window_is_left_alone_until_screen_actions_are_on() {
        let off = Now {
            acting: false,
            ..acting()
        };
        for i in ALL {
            assert_eq!(i.is_sound(), {
                matches!(
                    i,
                    Instant::VolumeUp
                        | Instant::VolumeDown
                        | Instant::SoundOff
                        | Instant::SoundOn
                        | Instant::Play
                        | Instant::Pause
                        | Instant::NextTrack
                        | Instant::PreviousTrack
                )
            });
        }
        assert_eq!(choose("next tab", &off), None);
        assert_eq!(choose("volume up", &off), Some(Instant::VolumeUp));
        assert_eq!(
            choose(
                "again",
                &Now {
                    last: Some(Instant::NextTab),
                    ..off
                }
            ),
            None
        );
    }

    #[test]
    fn undo_said_to_agent_rs_itself_is_for_the_session() {
        let own = Now {
            own_front: true,
            ..acting()
        };
        for s in ["undo that", "go back", "redo", "copy that"] {
            assert_eq!(choose(s, &own), None, "{s}");
            assert!(choose(s, &acting()).is_some(), "{s}");
        }
        assert_eq!(choose("next tab", &own), Some(Instant::NextTab));
        assert_eq!(choose("volume up", &own), Some(Instant::VolumeUp));
    }

    #[test]
    fn a_key_that_closes_something_still_asks() {
        for i in ALL {
            let risky = i
                .keys()
                .is_some_and(|k| crate::hands::parse_keys(k).unwrap().risky());
            assert_eq!(i.asks(), risky, "{i:?}");
        }
        assert!(Instant::CloseTab.asks());
        assert!(!Instant::NextTab.asks());
    }

    #[test]
    fn each_one_says_what_it_did() {
        for i in ALL {
            assert!(i.done().ends_with('.'), "{i:?}");
        }
    }

    #[test]
    fn the_volume_moves_in_round_steps_and_stops_at_the_ends() {
        let up = |v| (louder(v, Instant::VolumeUp) * 100.0).round();
        let down = |v| (louder(v, Instant::VolumeDown) * 100.0).round();
        assert_eq!((up(0.4), down(0.4)), (50.0, 30.0));
        assert_eq!((up(0.43), down(0.43)), (50.0, 40.0));
        assert_eq!((up(0.95), up(1.0)), (100.0, 100.0));
        assert_eq!((down(0.05), down(0.0)), (0.0, 0.0));
    }

    #[test]
    fn two_steps_in_one_breath_are_for_the_planner() {
        for s in [
            "Next tab and scroll down.",
            "Scroll down, then click Sign in",
            "Open Spotify and turn the volume up",
            "Minimize this, then open Notepad.",
            "Open Spotify, mute Slack and turn on Bluetooth",
            "Click Sign in and type hello",
            "Go to the inbox, then select the first mail",
        ] {
            assert!(several(s), "{s}");
        }
        for s in [
            "Next tab",
            "Undo that and use a hook instead",
            "Go back and check the tests",
            "Copy the file, then rename it",
            "Open the config and change the port",
            "Turn on strict mode and fix the errors",
        ] {
            assert!(!several(s), "{s}");
        }
    }
}
