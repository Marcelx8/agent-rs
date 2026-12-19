//! "Open WhatsApp": the apps in the Start menu, matched by name and by how
//! the name sounds, so a voice command opens an app on this computer instead
//! of being sent to Claude. Whisper often writes an app's name as ordinary
//! words ("what's up" for WhatsApp), so the match is loose, and a match that
//! only sounds alike is said back ("Opening WhatsApp").
//!
//! The list comes from PowerShell's `Get-StartApps`, read once and kept for a
//! few minutes. An app opens through `shell:AppsFolder`, as the Start menu
//! does it, so store apps and ordinary programs both work.

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
pub struct StartApp {
    #[serde(rename = "Name")]
    pub name: String,
    #[serde(rename = "AppID")]
    pub app_id: String,
}

/// How long the list is trusted before it's read again.
const FRESH: Duration = Duration::from_secs(600);

static CACHE: Mutex<Option<(Instant, Vec<StartApp>)>> = Mutex::new(None);

/// The Start menu's apps (empty off Windows, or if PowerShell fails).
pub async fn start_apps() -> Vec<StartApp> {
    if let Some((at, list)) = CACHE.lock().unwrap().as_ref() {
        if at.elapsed() < FRESH {
            return list.clone();
        }
    }
    let list = tauri::async_runtime::spawn_blocking(load)
        .await
        .unwrap_or_default();
    if !list.is_empty() {
        *CACHE.lock().unwrap() = Some((Instant::now(), list.clone()));
    }
    list
}

/// Read the list ahead of the first "open", so it doesn't wait for PowerShell.
pub fn warm() {
    tauri::async_runtime::spawn(async {
        let _ = start_apps().await;
    });
}

#[cfg(windows)]
fn load() -> Vec<StartApp> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = std::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    match out {
        Ok(o) if o.status.success() => parse(&String::from_utf8_lossy(&o.stdout)),
        _ => Vec::new(),
    }
}

#[cfg(not(windows))]
fn load() -> Vec<StartApp> {
    Vec::new()
}

/// `ConvertTo-Json` gives an array, or one object when there's one app.
#[cfg_attr(not(windows), allow(dead_code))]
fn parse(json: &str) -> Vec<StartApp> {
    let json = json.trim().trim_start_matches('\u{feff}');
    if let Ok(list) = serde_json::from_str::<Vec<StartApp>>(json) {
        return list;
    }
    serde_json::from_str::<StartApp>(json)
        .map(|a| vec![a])
        .unwrap_or_default()
}

/// Open an app from the Start menu list by its id.
pub fn launch(app_id: &str) -> Result<(), String> {
    if app_id.is_empty() || app_id.contains(['\0', '\n', '\r', '"']) {
        return Err("That app can't be opened.".into());
    }
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(format!("shell:AppsFolder\\{app_id}"))
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Windows didn't open it: {e}"))
    }
    #[cfg(not(windows))]
    {
        Err("Opening apps by voice works on Windows only for now.".into())
    }
}

/// Open an app (from the Start menu) or bring an open window to the front.
#[tauri::command]
pub async fn open_app(
    app_id: Option<String>,
    window_id: Option<i64>,
    name: Option<String>,
) -> Result<(), String> {
    let opened = 'open: {
        if let Some(id) = window_id {
            if crate::capture::focus_window(id).await.is_ok() {
                break 'open Ok(());
            }
        }
        match app_id {
            Some(a) => launch(&a),
            None => Err("That window has closed.".into()),
        }
    };
    if let (Ok(()), Some(n)) = (&opened, name) {
        note_opened(&n);
    }
    opened
}

/// Apps opened by voice, newest last, so a name that could be two apps
/// offers the one you've been opening first.
static RECENT: Mutex<Vec<(String, Instant)>> = Mutex::new(Vec::new());
/// How long an app counts as recently opened.
const RECENT_FOR: Duration = Duration::from_secs(30 * 60);

fn note_opened(name: &str) {
    let mut list = RECENT.lock().unwrap();
    list.retain(|(_, at)| at.elapsed() < RECENT_FOR);
    list.push((name.to_string(), Instant::now()));
    let extra = list.len().saturating_sub(20);
    list.drain(..extra);
}

/// The apps opened by voice in the last half hour, oldest first, once per
/// opening.
pub fn recently_opened() -> Vec<String> {
    RECENT
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, at)| at.elapsed() < RECENT_FOR)
        .map(|(n, _)| n.clone())
        .collect()
}

/// A rough sound of a word or name: the first sound, then its consonants in
/// groups that sound alike, with vowels and soft letters dropped. "WhatsApp"
/// and "what's up" both come out as "atsp".
pub fn sound_key(text: &str) -> String {
    let letters: Vec<char> = text
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphabetic())
        .collect();
    let class = |c: char| -> Option<char> {
        Some(match c {
            'b' | 'p' => 'p',
            'c' | 'k' | 'q' | 'g' => 'k',
            'd' | 't' => 't',
            'f' | 'v' => 'f',
            's' | 'z' | 'x' => 's',
            'm' | 'n' => 'n',
            'j' => 'j',
            'l' => 'l',
            'r' => 'r',
            _ => return None,
        })
    };
    let mut key = String::new();
    let mut last: Option<char> = None;
    for (i, &c) in letters.iter().enumerate() {
        let k = match class(c) {
            Some(k) => Some(k),
            // A word that starts with a vowel or soft letter keeps one mark for it.
            None if i == 0 => Some('a'),
            None => None,
        };
        if let Some(k) = k {
            if last != Some(k) {
                key.push(k);
            }
            last = Some(k);
        }
    }
    key
}

/// How alike two names sound, 0-1, comparing `said` only as far as the name
/// goes (Whisper often adds a word after a name it didn't know). Strict: the
/// same sounds, or one sound off in a long name, and the same first sound.
pub fn sounds_alike(said: &str, name: &str) -> f32 {
    let (a, b) = (sound_key(said), sound_key(name));
    if a.len() < 3 || b.len() < 3 || a.chars().next() != b.chars().next() {
        return 0.0;
    }
    let mut best = 0f32;
    for len in [b.len(), b.len() + 1] {
        let head: String = a.chars().take(len).collect();
        let score = match crate::router::distance(&head, &b) {
            0 => 1.0,
            1 if b.len() >= 5 && head.len() >= 5 => 0.8,
            _ => 0.0,
        };
        best = best.max(score);
    }
    best
}

/// A looser fit for one spoken word that Whisper got wrong, "water" for
/// "WhatsApp": the same first letter, then half how alike the sounds are and
/// half how many of the word's letters the name has in the same order. 0-1.
/// Only ever good enough to ask ("Open WhatsApp?"), never to open outright.
pub fn sounds_near(word: &str, name: &str) -> f32 {
    let squash = |s: &str| -> Vec<char> {
        s.to_lowercase()
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect()
    };
    let (w, n) = (squash(word), squash(name));
    if w.len() < 4 || n.len() < 3 || w[0] != n[0] {
        return 0.0;
    }
    let (a, b) = (sound_key(word), sound_key(name));
    if a.len() < 3 {
        return 0.0;
    }
    let mut sound = 0f32;
    for len in [a.len(), a.len() + 1] {
        let len = len.min(b.len());
        let head: String = b.chars().take(len).collect();
        let d = crate::router::distance(&a, &head) as f32;
        sound = sound.max(1.0 - d / a.len().max(len) as f32);
    }
    let reach = (w.len() + 3).min(n.len());
    let letters = in_order(&w, &n[..reach]) as f32 / w.len() as f32;
    0.5 * sound + 0.5 * letters
}

/// How many letters of `a` appear in `b` in the same order.
fn in_order(a: &[char], b: &[char]) -> usize {
    let mut prev = vec![0usize; b.len() + 1];
    for &x in a {
        let mut row = vec![0usize; b.len() + 1];
        for (j, &y) in b.iter().enumerate() {
            row[j + 1] = if x == y {
                prev[j] + 1
            } else {
                prev[j + 1].max(row[j])
            };
        }
        prev = row;
    }
    prev[b.len()]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_powershell_json() {
        let many = r#"[{"Name":"WhatsApp","AppID":"5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App"},{"Name":"Spotify","AppID":"SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"}]"#;
        assert_eq!(parse(many).len(), 2);
        let one = "\u{feff}{\"Name\":\"Notepad\",\"AppID\":\"notepad\"}";
        assert_eq!(parse(one)[0].name, "Notepad");
        assert!(parse("").is_empty());
    }

    #[test]
    fn names_sound_alike() {
        assert_eq!(sound_key("WhatsApp"), sound_key("what's up"));
        assert!(sounds_alike("what's up", "WhatsApp") > 0.99);
        assert!(sounds_alike("spot a fly", "Spotify") > 0.99);
        assert!(sounds_alike("calculator", "WhatsApp") < 0.5);
        assert_eq!(sounds_alike("photoshop", "WhatsApp"), 0.0);
    }

    #[test]
    fn near_names_for_a_question() {
        assert!(sounds_near("water", "WhatsApp") >= 0.6);
        assert!(sounds_near("tellagram", "Telegram") >= 0.8);
        // Another first letter, or too short, is never near.
        assert_eq!(sounds_near("water", "Outlook"), 0.0);
        assert_eq!(sounds_near("fire", "Firefox"), 0.0);
        assert!(sounds_near("water", "Windows PowerShell") < 0.6);
    }

    #[test]
    fn launch_refuses_odd_ids() {
        assert!(launch("").is_err());
        assert!(launch("a\"b").is_err());
    }
}
