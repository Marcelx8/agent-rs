//! Voice: replies read aloud by Kokoro, and speech typed into the prompt by
//! Whisper. By default both run inside the app (see `voice_engine`). Anyone
//! who'd rather run Kokoro-FastAPI and whisper.cpp's `whisper-server`
//! themselves can point the app at them instead; it only talks to servers on
//! this machine, and only from here, never from the page.

use crate::voice_engine::{self, Engine};
use crate::CoreState;
use agent_store::VoiceSettings;
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, State};

type EngineState<'a> = State<'a, Arc<Engine>>;

fn builtin(v: &VoiceSettings) -> bool {
    v.engine != "servers"
}

fn parts(v: &VoiceSettings) -> Vec<(String, u8)> {
    v.voices.iter().map(|p| (p.id.clone(), p.weight)).collect()
}

fn client(timeout: Duration) -> reqwest::Client {
    reqwest::Client::builder()
        .no_proxy()
        .timeout(timeout)
        .build()
        .unwrap_or_default()
}

/// The address, trimmed, if it points at this computer. Audio and speech stay
/// on the machine, so an address elsewhere is refused rather than used.
pub fn local_address(url: &str) -> Result<String, String> {
    let url = url.trim().trim_end_matches('/');
    let parsed = reqwest::Url::parse(url).map_err(|_| format!("{url} isn't a web address."))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err(format!("{url} isn't an http address."));
    }
    match parsed.host_str() {
        Some("127.0.0.1") | Some("localhost") | Some("[::1]") | Some("::1") => Ok(url.to_string()),
        _ => Err(format!(
            "{url} isn't on this computer. Voice only uses servers on this machine (127.0.0.1 or localhost)."
        )),
    }
}

// ---- Status ----

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerState {
    pub running: bool,
    pub url: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStatus {
    /// "builtin" or "servers".
    pub engine: String,
    pub kokoro: ServerState,
    /// The voices Kokoro offers, such as `af_heart`.
    pub voices: Vec<String>,
    pub whisper: ServerState,
    /// The built-in models, downloaded or not.
    pub models: Vec<ModelState>,
    /// The folder they're kept in, the same for every build.
    pub folder: String,
    /// Whether this build has Whisper turbo (whisper.cpp) in it.
    pub turbo_built: bool,
    /// What Settings says about turbo here: no NVIDIA driver, or no card
    /// support in this build. None when it can run.
    pub turbo_note: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelState {
    pub id: String,
    pub title: String,
    pub bytes: u64,
    pub installed: bool,
    pub downloading: bool,
    /// Loaded in memory right now.
    pub loaded: bool,
    /// The one the current settings use.
    pub in_use: bool,
    /// Installed, but a newer download is available.
    pub outdated: bool,
    /// Why it needs a download, or that a better one is waiting.
    pub note: Option<String>,
    /// This build can download it (its fingerprint is recorded).
    pub available: bool,
}

async fn kokoro_state(url: &str) -> (ServerState, Vec<String>) {
    let mut st = ServerState {
        url: url.to_string(),
        ..Default::default()
    };
    let base = match local_address(url) {
        Ok(b) => b,
        Err(e) => {
            st.error = Some(e);
            return (st, vec![]);
        }
    };
    match client(Duration::from_secs(3))
        .get(format!("{base}/v1/audio/voices"))
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => {
            st.running = true;
            let v: Value = r
                .bytes()
                .await
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok())
                .unwrap_or(Value::Null);
            (st, voice_ids(&v))
        }
        Ok(r) => {
            st.error = Some(format!("Kokoro at {base} answered {}.", r.status()));
            (st, vec![])
        }
        Err(_) => {
            st.error = Some(format!("Kokoro isn't answering at {base}."));
            (st, vec![])
        }
    }
}

/// Voice ids from `/v1/audio/voices`, which lists them as strings or objects.
fn voice_ids(v: &Value) -> Vec<String> {
    let mut ids: Vec<String> = v["voices"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| {
                    x.as_str()
                        .or_else(|| x["id"].as_str())
                        .or_else(|| x["name"].as_str())
                        .map(String::from)
                })
                .collect()
        })
        .unwrap_or_default();
    ids.sort();
    ids.dedup();
    ids
}

async fn whisper_state(url: &str) -> ServerState {
    let mut st = ServerState {
        url: url.to_string(),
        ..Default::default()
    };
    let base = match local_address(url) {
        Ok(b) => b,
        Err(e) => {
            st.error = Some(e);
            return st;
        }
    };
    // whisper-server serves a small page at its root; any answer means it's up.
    match client(Duration::from_secs(3))
        .get(format!("{base}/"))
        .send()
        .await
    {
        Ok(_) => st.running = true,
        Err(_) => st.error = Some(format!("Whisper isn't answering at {base}.")),
    }
    st
}

#[tauri::command]
pub async fn voice_status(
    core: CoreState<'_>,
    engine: EngineState<'_>,
) -> Result<VoiceStatus, String> {
    let v = core.settings().voice;
    let whisper_model = voice_engine::whisper_for(&voice_engine::speech(&v));
    let models = voice_engine::MODELS
        .iter()
        .filter(|m| m.runs_here())
        .map(|m| ModelState {
            id: m.id.into(),
            title: m.title.into(),
            bytes: m.bytes,
            installed: engine.installed(m),
            downloading: engine.downloading(m),
            loaded: if m.id == voice_engine::KOKORO.id {
                engine.kokoro_loaded()
            } else {
                engine.whisper_loaded(m)
            },
            in_use: m.id == voice_engine::KOKORO.id
                || m.id == whisper_model.id
                || (m.id == voice_engine::KWS_EN.id && v.companion_listen != "open"),
            outdated: engine.outdated(m),
            note: engine.note(m),
            available: m.available(),
        })
        .collect();
    let folder = engine.folder().display().to_string();
    let turbo_built = crate::gpu_whisper::BUILT;
    let turbo_note = if !turbo_built {
        None
    } else if !crate::gpu_whisper::GPU {
        Some("This build runs turbo on the processor, which takes several seconds a phrase.".into())
    } else if !voice_engine::nvidia_card() {
        Some("No NVIDIA driver was found, so the base model is used instead.".into())
    } else {
        None
    };
    if builtin(&v) {
        let state = |m: &voice_engine::Model| ServerState {
            running: engine.installed(m),
            url: String::new(),
            error: (!engine.installed(m)).then(|| voice_engine::need(m)),
        };
        return Ok(VoiceStatus {
            engine: "builtin".into(),
            kokoro: state(&voice_engine::KOKORO),
            voices: voice_engine::english_voices(),
            whisper: state(whisper_model),
            models,
            folder,
            turbo_built,
            turbo_note,
        });
    }
    let ((kokoro, voices), whisper) =
        tokio::join!(kokoro_state(&v.kokoro_url), whisper_state(&v.whisper_url));
    Ok(VoiceStatus {
        engine: "servers".into(),
        kokoro,
        voices,
        whisper,
        models,
        folder,
        turbo_built,
        turbo_note,
    })
}

/// Download a built-in model. Progress arrives as `voice-download` events.
#[tauri::command]
pub fn voice_download(app: AppHandle, engine: EngineState<'_>, id: String) -> Result<(), String> {
    let m = voice_engine::model(&id).ok_or("There's no such voice model.")?;
    if (engine.installed(m) && !engine.outdated(m)) || engine.downloading(m) {
        return Ok(());
    }
    let engine = engine.inner().clone();
    std::thread::spawn(move || {
        let _ = engine.download(&app, m);
    });
    Ok(())
}

#[tauri::command]
pub fn voice_cancel_download(engine: EngineState<'_>, id: String) {
    engine.cancel_download(&id);
}

#[tauri::command]
pub fn voice_remove(engine: EngineState<'_>, id: String) -> Result<(), String> {
    let m = voice_engine::model(&id).ok_or("There's no such voice model.")?;
    engine.remove(m)
}

/// Load a model ahead of use: Whisper while the mic records, Kokoro when
/// replies are read aloud on their own. Quietly does nothing when the model
/// isn't downloaded or the user runs their own servers.
#[tauri::command]
pub async fn voice_warm(
    core: CoreState<'_>,
    engine: EngineState<'_>,
    which: String,
) -> Result<(), String> {
    let v = core.settings().voice;
    if !builtin(&v) {
        return Ok(());
    }
    let engine = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _ = match which.as_str() {
            "whisper" => {
                let speech = voice_engine::speech(&v);
                engine.warm_whisper(voice_engine::whisper_for(&speech), &speech)
            }
            _ => engine.warm_kokoro(&parts(&v)),
        };
    })
    .await
    .map_err(|e| e.to_string())
}

// ---- Reading aloud ----

/// Kokoro's blend syntax: `af_heart(2)+bm_george(1)`.
pub fn blend(v: &VoiceSettings) -> String {
    let parts: Vec<_> = v
        .voices
        .iter()
        .filter(|p| p.weight > 0 && valid_voice_id(&p.id))
        .collect();
    match parts.as_slice() {
        [] => "af_heart".into(),
        [one] => one.id.clone(),
        many => many
            .iter()
            .map(|p| format!("{}({})", p.id, p.weight.min(10)))
            .collect::<Vec<_>>()
            .join("+"),
    }
}

fn valid_voice_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 40
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// One sentence's audio (WAV), from Kokoro.
#[tauri::command]
pub async fn tts_speak(
    core: CoreState<'_>,
    engine: EngineState<'_>,
    text: String,
    voice: Option<VoiceSettings>,
) -> Result<Response, String> {
    // Settings not yet saved, for trying a voice out.
    let v = voice.unwrap_or_else(|| core.settings().voice);
    let text: String = text.chars().take(1200).collect();
    if text.trim().is_empty() {
        return Err("Nothing to read.".into());
    }
    if builtin(&v) {
        let engine = engine.inner().clone();
        let parts = parts(&v);
        let wav =
            tauri::async_runtime::spawn_blocking(move || engine.speak(&text, &parts, v.speed))
                .await
                .map_err(|e| e.to_string())??;
        return Ok(Response::new(wav));
    }
    let base = local_address(&v.kokoro_url)?;
    let body = json!({
        "model": "kokoro",
        "input": text,
        "voice": blend(&v),
        "response_format": "wav",
        "speed": v.speed.clamp(0.5, 2.0),
    });
    let r = client(Duration::from_secs(60))
        .post(format!("{base}/v1/audio/speech"))
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(|_| format!("Kokoro isn't answering at {base}. Start it, then try again."))?;
    let status = r.status();
    let bytes = r.bytes().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let why = String::from_utf8_lossy(&bytes[..bytes.len().min(300)]).to_string();
        return Err(format!("Kokoro answered {status}: {why}"));
    }
    Ok(Response::new(bytes.to_vec()))
}

/// One piece to read, and what follows it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sentence {
    pub text: String,
    /// Ends with a full stop (or ! or ?): the set pause follows it.
    pub stop: bool,
}

#[tauri::command]
pub fn tts_prepare(text: String) -> Vec<Sentence> {
    sentences(&speakable(&text))
}

/// The parts of a reply worth hearing: no code, tables, diagrams, links or
/// commit ids. Times and amounts stay, even inside code marks.
pub fn speakable(md: &str) -> String {
    let mut out = String::new();
    let mut fence: Option<char> = None;
    for line in md.lines() {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            let c = t.chars().next().unwrap();
            match fence {
                None => fence = Some(c),
                Some(f) if f == c => fence = None,
                _ => {}
            }
            // A paragraph break, so text either side doesn't run together.
            out.push('\n');
            continue;
        }
        if fence.is_some() {
            continue;
        }
        // Tables and HTML tags.
        if t.starts_with('|') || t.starts_with('<') {
            out.push('\n');
            continue;
        }
        let t = t.trim_start_matches('>').trim_start();
        let t = strip_marker(t);
        out.push_str(&clean_line(t));
        out.push('\n');
    }
    out
}

/// Heading hashes and list markers.
fn strip_marker(t: &str) -> &str {
    let t = t.trim_start_matches('#').trim_start();
    for m in ["- [ ] ", "- [x] ", "- ", "* ", "+ "] {
        if let Some(rest) = t.strip_prefix(m) {
            return rest;
        }
    }
    let digits = t.chars().take_while(|c| c.is_ascii_digit()).count();
    if digits > 0 && digits < 4 {
        let rest = &t[digits..];
        if let Some(r) = rest.strip_prefix(". ").or_else(|| rest.strip_prefix(") ")) {
            return r;
        }
    }
    t
}

fn clean_line(line: &str) -> String {
    let line = drop_inline_code(line);
    let line = unlink(&line);
    let mut words: Vec<String> = Vec::new();
    for w in line.split_whitespace() {
        let Some(w) = spoken_word(w) else { continue };
        // Punctuation left by a dropped word joins the word before it.
        if !w.chars().any(|c| c.is_alphanumeric()) {
            if let Some(last) = words.last_mut() {
                if !last.ends_with(['.', '!', '?', ',', ';', ':']) {
                    last.push_str(&w);
                }
                continue;
            }
        }
        words.push(w);
    }
    words.join(" ")
}

/// `code` is dropped, unless it's a time or an amount.
fn drop_inline_code(line: &str) -> String {
    let mut out = String::new();
    let mut rest = line;
    while let Some(start) = rest.find('`') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        match after.find('`') {
            Some(end) => {
                let inner = after[..end].trim();
                if is_time(inner) || is_money(inner) {
                    out.push_str(inner);
                }
                rest = &after[end + 1..];
            }
            None => {
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// `[text](url)` becomes text; images go.
fn unlink(line: &str) -> String {
    let mut out = String::new();
    let b = line.as_bytes();
    let mut i = 0;
    while i < line.len() {
        let image = b[i] == b'!' && b.get(i + 1) == Some(&b'[');
        if b[i] == b'[' || image {
            let open = if image { i + 1 } else { i };
            if let Some(close) = line[open..].find("](").map(|p| p + open) {
                if let Some(end) = line[close..].find(')').map(|p| p + close) {
                    if !image {
                        out.push_str(&line[open + 1..close]);
                    }
                    i = end + 1;
                    continue;
                }
            }
        }
        let ch = line[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// A word as it should be read, or nothing for one that shouldn't be.
fn spoken_word(raw: &str) -> Option<String> {
    // Emphasis marks and wrapping brackets.
    let w = raw.trim_matches(|c| matches!(c, '*' | '_' | '~' | '"' | '“' | '”'));
    if w.is_empty() {
        return None;
    }
    let core = w.trim_matches(|c: char| !c.is_alphanumeric());
    if core.is_empty() {
        // Lone punctuation or an emoji: keep only a stop or comma it carries.
        let p: String = w
            .chars()
            .filter(|c| matches!(c, '.' | '!' | '?' | ',' | ';' | ':'))
            .collect();
        return (!p.is_empty()).then_some(p);
    }
    if is_time(core) || is_money(core) {
        return Some(read_money(w));
    }
    if w.contains("://") || w.starts_with("www.") {
        return None;
    }
    if is_commit(core) || core.starts_with("cmsg_") {
        return keep_punct(w, core);
    }
    // A path reads as its file name.
    let named;
    let w = if core.contains('/') || core.contains('\\') {
        let name = core.rsplit(['/', '\\']).next().unwrap_or(core);
        named = w.replace(core, name);
        named.as_str()
    } else {
        w
    };
    // Emoji and other symbols Kokoro can't say.
    let kept: String = w
        .chars()
        .filter(|c| c.is_alphanumeric() || c.is_ascii_punctuation() || matches!(c, '’' | '€' | '£'))
        .collect();
    (!kept.is_empty()).then_some(kept)
}

/// A dropped word still ends its sentence if it carried the full stop.
fn keep_punct(w: &str, core: &str) -> Option<String> {
    let tail = &w[w.rfind(core).map(|p| p + core.len()).unwrap_or(w.len())..];
    tail.chars()
        .any(|c| matches!(c, '.' | '!' | '?' | ',' | ';' | ':'))
        .then(|| tail.trim_end_matches(')').to_string())
}

/// A git commit id: 7 to 40 hex digits, with both letters and digits.
pub fn is_commit(w: &str) -> bool {
    (7..=40).contains(&w.len())
        && w.chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        && w.chars().any(|c| c.is_ascii_digit())
        && w.chars().any(|c| c.is_ascii_alphabetic())
}

/// 9:30, 14:05, 9:30am, 3pm, 11 p.m. (the number part).
pub fn is_time(w: &str) -> bool {
    let lower = w.to_ascii_lowercase();
    let w = lower
        .trim_end_matches('.')
        .trim_end_matches("am")
        .trim_end_matches("pm")
        .trim_end_matches("a.m")
        .trim_end_matches("p.m")
        .trim();
    if let Some((h, m)) = w.split_once(':') {
        let m = m.split(':').next().unwrap_or("");
        return (1..=2).contains(&h.len())
            && m.len() == 2
            && h.chars().all(|c| c.is_ascii_digit())
            && m.chars().all(|c| c.is_ascii_digit());
    }
    lower.len() > w.len() && !w.is_empty() && w.len() <= 2 && w.chars().all(|c| c.is_ascii_digit())
}

/// $5, R1,200.50, €30, £4.99, 30 USD is two words and reads fine already.
pub fn is_money(w: &str) -> bool {
    let rest = w
        .strip_prefix('$')
        .or_else(|| w.strip_prefix('€'))
        .or_else(|| w.strip_prefix('£'))
        .or_else(|| w.strip_prefix('R'));
    match rest {
        Some(n) => {
            let n = n.trim_end_matches(['k', 'm', 'K', 'M']);
            !n.is_empty()
                && n.chars().next().unwrap().is_ascii_digit()
                && n.chars()
                    .all(|c| c.is_ascii_digit() || c == ',' || c == '.')
        }
        None => false,
    }
}

/// Rand, which Kokoro would read as the letter R.
fn read_money(w: &str) -> String {
    let core = w.trim_matches(|c: char| !c.is_alphanumeric() && c != '$' && c != '€' && c != '£');
    match core.strip_prefix('R') {
        Some(n) if is_money(core) => {
            let n = n.trim_end_matches(['.', ',']);
            w.replace(core, &format!("{n} rand"))
        }
        _ => w.to_string(),
    }
}

/// Split into sentences. Lines that end without a stop (headings, list items)
/// are their own pieces with a short gap; long sentences break at commas so
/// each piece stays quick to make.
pub fn sentences(text: &str) -> Vec<Sentence> {
    const ABBREV: [&str; 12] = [
        "e.g.", "i.e.", "etc.", "vs.", "mr.", "mrs.", "ms.", "dr.", "st.", "no.", "approx.", "a.m.",
    ];
    let mut out = Vec::new();
    for para in text.split('\n') {
        let words: Vec<&str> = para.split_whitespace().collect();
        let mut cur: Vec<&str> = Vec::new();
        for (i, w) in words.iter().enumerate() {
            cur.push(w);
            let ends = w.ends_with(['.', '!', '?']) || w.ends_with(".\"") || w.ends_with(".)");
            let abbrev = ABBREV.contains(&w.to_ascii_lowercase().as_str());
            let next_starts = words
                .get(i + 1)
                .map(|n| {
                    n.chars()
                        .next()
                        .is_some_and(|c| c.is_uppercase() || c.is_ascii_digit() || c == '"')
                })
                .unwrap_or(true);
            if ends && !abbrev && next_starts {
                push_piece(&mut out, &cur.join(" "), true);
                cur.clear();
            }
        }
        if !cur.is_empty() {
            let s = cur.join(" ");
            let stop = s.ends_with(['.', '!', '?']);
            push_piece(&mut out, &s, stop);
        }
    }
    out
}

fn push_piece(out: &mut Vec<Sentence>, s: &str, stop: bool) {
    let s = s.trim();
    if !s.chars().any(|c| c.is_alphanumeric()) {
        // Nothing to say, but a stop still pauses after what came before.
        if stop {
            if let Some(last) = out.last_mut() {
                last.stop = true;
            }
        }
        return;
    }
    const MAX: usize = 320;
    if s.len() <= MAX {
        out.push(Sentence {
            text: s.to_string(),
            stop,
        });
        return;
    }
    let mut piece = String::new();
    for part in s.split_inclusive([',', ';', ':']) {
        if !piece.is_empty() && piece.len() + part.len() > MAX {
            out.push(Sentence {
                text: piece.trim().to_string(),
                stop: false,
            });
            piece.clear();
        }
        piece.push_str(part);
    }
    if !piece.trim().is_empty() {
        out.push(Sentence {
            text: piece.trim().to_string(),
            stop,
        });
    }
}

// ---- Speech to text ----

/// A WAV recording from the mic, typed out by Whisper.
#[tauri::command]
pub async fn stt_transcribe(
    core: CoreState<'_>,
    engine: EngineState<'_>,
    request: Request<'_>,
) -> Result<String, String> {
    let InvokeBody::Raw(wav) = request.body() else {
        return Err("Expected the recording as audio.".into());
    };
    if wav.len() < 44 || &wav[..4] != b"RIFF" || &wav[8..12] != b"WAVE" {
        return Err("That recording isn't a WAV file.".into());
    }
    if wav.len() > 40 * 1024 * 1024 {
        return Err("That recording is too long. Keep it under a few minutes.".into());
    }
    let v = core.settings().voice;
    if builtin(&v) {
        let engine = engine.inner().clone();
        let wav = wav.to_vec();
        let text = tauri::async_runtime::spawn_blocking(move || {
            engine.transcribe(&wav, &voice_engine::speech(&v))
        })
        .await
        .map_err(|e| e.to_string())??;
        return Ok(tidy(&text));
    }
    let base = local_address(&v.whisper_url)?;
    let lang = v.whisper_language.trim();
    let lang = if lang.is_empty() { "auto" } else { lang };
    let boundary = format!("agentrs{:016x}", rand_u64());
    let body = multipart(&boundary, wav, lang);
    let r = client(Duration::from_secs(120))
        .post(format!("{base}/inference"))
        .header(
            "content-type",
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .map_err(|_| format!("Whisper isn't answering at {base}. Start it, then try again."))?;
    let status = r.status();
    let bytes = r.bytes().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let why = String::from_utf8_lossy(&bytes[..bytes.len().min(300)]).to_string();
        return Err(format!("Whisper answered {status}: {why}"));
    }
    let v: Value = serde_json::from_slice(&bytes)
        .map_err(|_| "Whisper's answer wasn't the expected JSON.".to_string())?;
    Ok(transcript(&v))
}

fn rand_u64() -> u64 {
    let mut b = [0u8; 8];
    let _ = getrandom::fill(&mut b);
    u64::from_le_bytes(b)
}

fn multipart(boundary: &str, wav: &[u8], language: &str) -> Vec<u8> {
    let mut body = Vec::with_capacity(wav.len() + 600);
    let field = |body: &mut Vec<u8>, name: &str, value: &str| {
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
            )
            .as_bytes(),
        );
    };
    field(&mut body, "temperature", "0.0");
    field(&mut body, "response_format", "json");
    field(&mut body, "language", language);
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.wav\"\r\nContent-Type: audio/wav\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(wav);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    body
}

/// Whisper's text, tidied: one line, no "[BLANK_AUDIO]" or similar markers.
fn transcript(v: &Value) -> String {
    tidy(v["text"].as_str().unwrap_or_default())
}

pub(crate) fn tidy(text: &str) -> String {
    let mut out = String::new();
    let mut depth = 0;
    for c in text.chars() {
        match c {
            '[' => depth += 1,
            ']' if depth > 0 => depth -= 1,
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(md: &str) -> Vec<String> {
        tts_prepare(md.into()).into_iter().map(|s| s.text).collect()
    }

    #[test]
    fn code_tables_and_diagrams_are_not_read() {
        let md = "Here's the fix.\n\n```rust\nfn main() {}\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```mermaid\ngraph TD\n```\nRun `cargo test` next.";
        assert_eq!(texts(md), vec!["Here's the fix.", "Run next."]);
    }

    #[test]
    fn commit_ids_go_but_times_and_money_stay() {
        let t = texts(
            "Pushed 5d0ff89 and a937f53e1. Meet at `14:30` or 3pm. It costs $5.20 or R1,200.",
        );
        assert_eq!(
            t,
            vec![
                "Pushed and.",
                "Meet at 14:30 or 3pm.",
                "It costs $5.20 or 1,200 rand."
            ]
        );
        assert!(is_commit("5d0ff89"));
        assert!(!is_commit("abcdefa"), "all letters is a word, not an id");
        assert!(!is_commit("1234567"), "all digits is a number");
        assert!(is_time("9:30am") && is_time("14:05") && is_time("3pm"));
        assert!(!is_time("3") && !is_time("ab:cd"));
        assert!(is_money("R1,200.50") && is_money("$5") && !is_money("Rust"));
    }

    #[test]
    fn sentences_split_on_stops_not_decimals_or_abbreviations() {
        let s = tts_prepare(
            "Version 2.5 is out, e.g. for Windows. Is it fast? Yes!\n## Next steps\n- Try it"
                .into(),
        );
        let t: Vec<_> = s.iter().map(|x| (x.text.as_str(), x.stop)).collect();
        assert_eq!(
            t,
            vec![
                ("Version 2.5 is out, e.g. for Windows.", true),
                ("Is it fast?", true),
                ("Yes!", true),
                ("Next steps", false),
                ("Try it", false),
            ]
        );
    }

    #[test]
    fn links_paths_and_emphasis_read_as_words() {
        let t =
            texts("See **the [guide](https://x.y/z)** in docs/GUIDE.md 👍. Visit https://a.b now.");
        assert_eq!(t, vec!["See the guide in GUIDE.md.", "Visit now."]);
    }

    #[test]
    fn long_sentences_break_at_commas() {
        let long = format!("{}.", vec!["one part of a long sentence"; 30].join(", "));
        let s = sentences(&long);
        assert!(s.len() > 1);
        assert!(s.iter().all(|x| x.text.len() <= 330));
        assert!(s.last().unwrap().stop && !s[0].stop);
    }

    #[test]
    fn only_this_computer() {
        assert!(local_address("http://127.0.0.1:8880/").is_ok());
        assert!(local_address("http://localhost:8081").is_ok());
        assert!(local_address("http://192.168.1.5:8880").is_err());
        assert!(local_address("http://127.0.0.1.evil.com:8880").is_err());
        assert!(local_address("file:///etc").is_err());
    }

    #[test]
    fn blends_voices_by_weight() {
        let mut v = VoiceSettings::default();
        assert_eq!(blend(&v), "af_heart");
        v.voices = vec![
            agent_store::VoicePart {
                id: "af_heart".into(),
                weight: 2,
            },
            agent_store::VoicePart {
                id: "bm_george".into(),
                weight: 1,
            },
            agent_store::VoicePart {
                id: "bad id)".into(),
                weight: 1,
            },
        ];
        assert_eq!(blend(&v), "af_heart(2)+bm_george(1)");
    }

    #[test]
    fn whisper_markers_are_dropped() {
        let v = json!({"text": " [BLANK_AUDIO] Add a  test\n for this. "});
        assert_eq!(transcript(&v), "Add a test for this.");
        let body = multipart("b", b"RIFFxxxxWAVE", "en");
        let s = String::from_utf8_lossy(&body);
        assert!(s.contains("name=\"file\"; filename=\"speech.wav\""));
        assert!(s.ends_with("--b--\r\n"));
    }
}
