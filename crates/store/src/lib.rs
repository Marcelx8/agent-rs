//! Tasks, settings and per-task event logs, as plain files.
//!
//! ```text
//! <data dir>/
//!   tasks.json        every task (small; rewritten atomically)
//!   settings.json     app settings
//!   logs/<task>.jsonl one line per event, append-only
//! ```

use agent_cc::{Agent, Backend, ClaudePaths, Mode, ProgramPaths};
use agent_core::{Gate, Level};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Json(#[from] serde_json::Error),
    #[error("no task {0}")]
    NoTask(String),
}

pub type Result<T> = std::result::Result<T, StoreError>;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// One piece of work: a folder, an agent session and its settings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub name: String,
    pub cwd: PathBuf,
    /// Which CLI runs the task. Tasks saved before agents existed are Claude.
    #[serde(default)]
    pub agent: Agent,
    pub mode: Mode,
    #[serde(default)]
    pub backend: Backend,
    #[serde(default)]
    pub model: Option<String>,
    /// Trust level for permission asks (Chat mode).
    pub level: Level,
    /// The task's own minimum gate for anything that isn't a read.
    #[serde(default = "default_floor")]
    pub floor: Gate,
    /// The agent's session id, used with `--resume` (Claude, Gemini).
    #[serde(default, alias = "claudeSessionId")]
    pub session_id: Option<String>,
    /// Tools the person allowed for the rest of this task.
    #[serde(default)]
    pub always_allow: Vec<String>,
    /// What the main session asked of it when it started it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub goal: Option<String>,
    /// Terminal mode: has the session been started at least once?
    #[serde(default)]
    pub started: bool,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub total_cost_usd: f64,
    #[serde(default)]
    pub last_result: Option<String>,
    /// `"main"` for the main session, which delegates to the others.
    #[serde(default)]
    pub role: Option<String>,
    /// The task that started this one (the main session), if any.
    #[serde(default)]
    pub parent: Option<String>,
    /// The method run this session works for, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<String>,
    /// Starts without the tools that change files.
    #[serde(default)]
    pub reads_only: bool,
    /// Groups of tools it starts without: "commands", "web", "helpers".
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub off: Vec<String>,
    /// Commands it runs without asking, by how they start. Never one that
    /// can't be undone.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub allow: Vec<String>,
    /// Skills it may use without asking.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub skills: Vec<String>,
    /// How hard the model thinks (`--effort`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    /// What its process may use before Claude Code stops it, in dollars.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub budget_usd: Option<f64>,
    /// The running total the CLI gave last, to work out what a turn added.
    #[serde(default)]
    pub cost_seen: f64,
    /// Index into the app's session colours.
    #[serde(default)]
    pub color: Option<u8>,
    /// What was typed in the message box and not sent yet.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub draft: String,
    /// What its session has to hear before the next message: "fresh" (it
    /// carries on from the kept notes), "back" (the user returned to an
    /// earlier one) or "notes" (the user changed them).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tell: Option<String>,
    /// The sessions this conversation was in before, newest last.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub earlier: Vec<Earlier>,
    /// Don't carry on in a fresh session before it's this many tokens long.
    #[serde(default, skip_serializing_if = "none_yet")]
    pub carry_after: u64,
    pub created_at: u64,
    pub updated_at: u64,
}

/// A session a conversation was in before it carried on in a fresh one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Earlier {
    pub session: String,
    pub at: u64,
    /// What a step sent by then.
    #[serde(default)]
    pub tokens: u64,
}

fn none_yet(n: &u64) -> bool {
    *n == 0
}

fn default_floor() -> Gate {
    Gate::None
}

/// What the "new task" form sends.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTask {
    pub name: String,
    pub cwd: PathBuf,
    #[serde(default)]
    pub agent: Agent,
    pub mode: Mode,
    #[serde(default)]
    pub backend: Backend,
    #[serde(default)]
    pub model: Option<String>,
    pub level: Level,
    /// The task that starts this one (the main session), if any.
    #[serde(default)]
    pub parent: Option<String>,
}

/// Per-agent settings.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentConfig {
    #[serde(default, flatten)]
    pub paths: ProgramPaths,
    /// Model for new tasks. None means the agent's own default.
    #[serde(default)]
    pub default_model: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentsConfig {
    #[serde(default)]
    pub claude: AgentConfig,
    #[serde(default)]
    pub codex: AgentConfig,
    #[serde(default)]
    pub gemini: AgentConfig,
    #[serde(default)]
    pub local: AgentConfig,
}

impl AgentsConfig {
    pub fn get(&self, agent: Agent) -> &AgentConfig {
        match agent {
            Agent::Claude => &self.claude,
            Agent::Codex => &self.codex,
            Agent::Gemini => &self.gemini,
            Agent::Local => &self.local,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default)]
    pub agents: AgentsConfig,
    #[serde(default)]
    pub default_agent: Agent,
    #[serde(default)]
    pub default_backend: Backend,
    /// Claude's overrides from before agents existed; moved into `agents`.
    #[serde(default, skip_serializing)]
    pub paths: ClaudePaths,
    /// Claude's default model from before agents existed; moved into `agents`.
    #[serde(default, skip_serializing)]
    pub default_model: Option<String>,
    #[serde(default = "default_level")]
    pub default_level: Level,
    #[serde(default = "default_theme")]
    pub theme: String,
    /// The colour theme, a name from the app's `themes.ts`. A name the app
    /// doesn't know looks like the default.
    #[serde(default = "default_palette")]
    pub palette: String,
    /// Claude Code uses only the saved /login: CLAUDE_CODE_OAUTH_TOKEN and
    /// ANTHROPIC_API_KEY are not passed on to the sessions.
    #[serde(default = "yes")]
    pub use_login_only: bool,
    /// Make one tiny request when the app starts, to confirm the login works.
    #[serde(default = "yes")]
    pub check_login_on_start: bool,
    /// llama.cpp's `llama-server` address.
    #[serde(default = "default_local_url")]
    pub local_url: String,
    /// Where ComfyUI answers on this computer.
    #[serde(default = "default_comfy_url")]
    pub comfy_url: String,
    /// The folder ComfyUI is in. Empty: only talk to it.
    #[serde(default)]
    pub comfy_folder: String,
    /// Run every session on llama.cpp, without Claude, Codex or Gemini.
    #[serde(default)]
    pub local_only: bool,
    /// Enter sends a message (Shift+Enter for a new line). Off: Ctrl+Enter sends.
    #[serde(default = "yes")]
    pub send_with_enter: bool,
    /// How long replies should be: "brief", "balanced" or "detailed".
    #[serde(default = "default_reply_style")]
    pub reply_style: String,
    /// The AI acknowledges a message with an emoji reaction instead of
    /// repeating it back.
    #[serde(default = "yes")]
    pub react_instead_of_repeating: bool,
    /// The AI says so when an idea looks like a mistake, before doing it.
    #[serde(default = "yes")]
    pub pushback: bool,
    /// Open what a session just made (its `show:` lines) beside the chat.
    #[serde(default = "yes")]
    pub studio_auto: bool,
    /// Tell Claude sessions about the Studio's beat and 3D scene files, so
    /// "make me a beat" gives one that can be played and edited.
    #[serde(default = "yes")]
    pub studio_skills: bool,
    /// Point out a request that needs a loop, work that could be a skill and
    /// a cheaper way to make something. Noticed on this computer.
    #[serde(default = "yes")]
    pub notices: bool,
    /// A long conversation carries on in a fresh session with kept notes:
    /// "auto", "ask" (only a tip) or "off".
    #[serde(default = "default_carry")]
    pub carry: String,
    /// How long it may get before that, in thousands of tokens a step.
    #[serde(default = "default_carry_at")]
    pub carry_at: u32,
    /// Preferences the user chose to keep, shown and editable in Settings.
    #[serde(default)]
    pub learned: Vec<Learned>,
    /// Reading replies aloud (Kokoro) and typing what you say (Whisper).
    #[serde(default)]
    pub voice: VoiceSettings,
    /// Pasted and captured pictures: how they're shrunk and what goes with them.
    #[serde(default)]
    pub images: ImageSettings,
    /// Let the main session read the screen (read only): the window's
    /// buttons, fields and text through Windows' accessibility tree. Off by
    /// default; the "what's on screen" voice command and the debug panel
    /// work either way, because you start those yourself.
    #[serde(default)]
    pub screen_reading: bool,
    /// Lets the main session press, toggle and scroll in windows too
    /// (act_on_screen). Off by default, and it needs screen_reading. Every
    /// click still asks the user first.
    #[serde(default)]
    pub screen_actions: bool,
    /// Remember screen steps the main session finished for a request, so the
    /// same words said again by voice run them here, without a model call.
    /// Each run still asks the user first.
    #[serde(default = "yes")]
    pub screen_routines: bool,
    /// Send spoken screen tasks ("turn on Bluetooth", "reply thanks to Mom
    /// on WhatsApp") to the hands planner, a warm Haiku session that writes
    /// one step per line. Needs screen_reading and screen_actions. Each task
    /// asks once first; typing and risky steps ask again.
    #[serde(default = "yes")]
    pub screen_planner: bool,
    /// Which screen actions show the user a card first.
    #[serde(default)]
    pub screen_ask: ScreenAsk,
}

/// When a screen action asks the user before it happens.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ScreenAsk {
    /// Before every click and all typing.
    #[default]
    Every,
    /// Only before what sends, deletes, pays, overwrites or can't be checked.
    Risky,
}

/// How pictures are prepared before they go to a session.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageSettings {
    /// The longest side a picture is sent at, in pixels. Bigger ones are
    /// scaled down (the original can still be sent, per picture).
    pub max_side: u32,
    /// Read the text in a picture on this computer (Windows' own OCR, and the
    /// window's own text for a captured window) and send it along.
    pub read_text: bool,
    /// Send only the text, not the picture, when the picture is mostly text
    /// and the text was read cleanly.
    pub text_when_enough: bool,
    /// Draw numbered marks on a captured window's buttons and fields, with a
    /// key, so a reply can say "press 4".
    pub marks: bool,
}

impl Default for ImageSettings {
    fn default() -> Self {
        ImageSettings {
            max_side: 1280,
            read_text: true,
            text_when_enough: false,
            marks: false,
        }
    }
}

/// One voice in the blend, with its share.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoicePart {
    /// A Kokoro voice id, such as `af_heart` or `bm_george`.
    pub id: String,
    /// Its share of the blend, 1 to 10.
    pub weight: u8,
}

/// Voice settings. Both models run on this computer: inside the app by
/// default, or as servers the user runs.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VoiceSettings {
    /// "builtin": Kokoro and Whisper run inside the app. "servers": the app
    /// talks to Kokoro-FastAPI and whisper-server at the addresses below.
    pub engine: String,
    /// Kokoro-FastAPI's address.
    pub kokoro_url: String,
    /// The voices blended into one, by weight.
    pub voices: Vec<VoicePart>,
    /// 0.5 to 2.0.
    pub speed: f32,
    /// Silence after a sentence that ends with a full stop, in ms.
    pub pause_ms: u32,
    /// Read each new reply aloud as it finishes, in the session you're looking at.
    pub auto_read: bool,
    /// whisper.cpp's `whisper-server` address.
    pub whisper_url: String,
    /// A language code such as "en", or "auto".
    pub whisper_language: String,
    /// The English speech model: "base" (the first download, fastest),
    /// "best" (the most accurate one downloaded), "small" (more accurate,
    /// about three times slower) or "distil-small" (nearly as accurate,
    /// quicker), or "turbo" (large-v3-turbo on an NVIDIA graphics card).
    pub whisper_size: String,
    /// Voice commands: hold the hotkey anywhere, speak, let go.
    pub commands: bool,
    /// The push-to-talk key, as Tauri writes shortcuts ("Ctrl+Alt+V").
    pub hotkey: String,
    /// Clean background noise out of the mic before anything listens to it.
    pub denoise: bool,
    /// How sure the speech detector must be that it's a voice, 0.3 to 0.9.
    pub vad_threshold: f32,
    /// Speech shorter than this is ignored as a noise, in ms.
    pub min_speech_ms: u32,
    /// Read the reply to a spoken request aloud as it arrives.
    pub speak_replies: bool,
    /// The model quick questions go to ("haiku").
    pub quick_model: String,
    /// Companion mode: "wake" answers only after the wake words, "open"
    /// treats everything said as meant for it.
    pub companion_listen: String,
    /// What wakes the companion ("Hey Claude").
    pub wake_word: String,
    /// What Whisper typed when the user taught it the wake words in their
    /// own voice ("take load"), lower case. They wake it too.
    pub wake_heard: Vec<String>,
    /// The wake words `wake_heard` was taught for; other wake words don't use them.
    pub wake_heard_for: String,
    /// Where the companion's orb starts.
    pub companion_spot: OrbSpot,
}

/// A place for the orb. `x` and `y` run from 0 (left, top) to 1 (right,
/// bottom) over the part of the screen it can start in, so a place still fits
/// after a change of resolution or scaling. Dragged close to an edge, it can
/// be a little outside that.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OrbSpot {
    pub x: f64,
    pub y: f64,
    /// The screen it was kept on. None is the screen the app is on.
    pub screen: Option<String>,
}

/// Bottom right, where it always was.
impl Default for OrbSpot {
    fn default() -> Self {
        OrbSpot {
            x: 1.0,
            y: 1.0,
            screen: None,
        }
    }
}

/// The push-to-talk key out of the box. Ctrl+Alt+Space was the first
/// default, but the Claude desktop app holds it on Windows.
pub const DEFAULT_HOTKEY: &str = "Ctrl+Alt+V";

impl Default for VoiceSettings {
    fn default() -> Self {
        VoiceSettings {
            engine: "builtin".into(),
            kokoro_url: "http://127.0.0.1:8880".into(),
            voices: vec![VoicePart {
                id: "af_heart".into(),
                weight: 1,
            }],
            speed: 1.0,
            pause_ms: 350,
            auto_read: false,
            whisper_url: "http://127.0.0.1:8081".into(),
            whisper_language: "en".into(),
            whisper_size: "base".into(),
            commands: true,
            hotkey: DEFAULT_HOTKEY.into(),
            denoise: true,
            vad_threshold: 0.6,
            min_speech_ms: 300,
            speak_replies: true,
            quick_model: "haiku".into(),
            companion_listen: "wake".into(),
            wake_word: "Hey Claude".into(),
            wake_heard: Vec::new(),
            wake_heard_for: String::new(),
            companion_spot: OrbSpot::default(),
        }
    }
}

/// One preference the user saved from a reply ("Remember this").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Learned {
    pub text: String,
    /// When it was saved or last confirmed, in ms since the epoch.
    pub at: i64,
}

fn default_reply_style() -> String {
    "balanced".into()
}

pub fn default_comfy_url() -> String {
    "http://127.0.0.1:8188".into()
}

fn default_carry() -> String {
    "auto".into()
}

fn default_carry_at() -> u32 {
    120
}

pub fn default_local_url() -> String {
    "http://127.0.0.1:8080".into()
}

/// How many session colours the app has.
pub const COLORS: u8 = 8;

fn yes() -> bool {
    true
}

fn default_level() -> Level {
    Level::Ask
}

fn default_theme() -> String {
    "system".into()
}

fn default_palette() -> String {
    "switchboard".into()
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            agents: AgentsConfig::default(),
            default_agent: Agent::Claude,
            default_backend: Backend::Native,
            paths: ClaudePaths::default(),
            default_model: None,
            default_level: Level::Ask,
            theme: default_theme(),
            palette: default_palette(),
            use_login_only: true,
            check_login_on_start: true,
            local_url: default_local_url(),
            comfy_url: default_comfy_url(),
            comfy_folder: String::new(),
            local_only: false,
            send_with_enter: true,
            reply_style: default_reply_style(),
            react_instead_of_repeating: true,
            pushback: true,
            studio_auto: true,
            studio_skills: true,
            notices: true,
            carry: default_carry(),
            carry_at: default_carry_at(),
            learned: Vec::new(),
            voice: VoiceSettings::default(),
            images: ImageSettings::default(),
            screen_reading: false,
            screen_actions: false,
            screen_routines: true,
            screen_planner: true,
            screen_ask: ScreenAsk::default(),
        }
    }
}

impl Settings {
    /// Move settings saved by older versions into their current place.
    fn migrate(mut self) -> Self {
        if self.agents.claude == AgentConfig::default() {
            self.agents.claude = AgentConfig {
                paths: std::mem::take(&mut self.paths),
                default_model: self.default_model.take(),
            };
        }
        self.paths = ClaudePaths::default();
        self.default_model = None;
        // The first default key clashed with the Claude app; a key picked
        // on purpose stays.
        if self.voice.hotkey == "Ctrl+Alt+Space" {
            self.voice.hotkey = DEFAULT_HOTKEY.into();
        }
        self
    }

    /// Overrides for one agent's program.
    pub fn paths(&self, agent: Agent) -> &ProgramPaths {
        &self.agents.get(agent).paths
    }
}

/// The colour fewest open tasks use, lowest first.
fn least_used(tasks: &[Task]) -> u8 {
    let mut n = [0usize; COLORS as usize];
    for t in tasks.iter().filter(|t| !t.archived) {
        if let Some(c) = t.color {
            n[(c % COLORS) as usize] += 1;
        }
    }
    (0..COLORS).min_by_key(|c| n[*c as usize]).unwrap_or(0)
}

/// Screen steps remembered for a request, run again when the same words
/// are said by voice. Controls are found by role and name, never by number.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Routine {
    /// The request, as the router compares it (lower case, no punctuation).
    pub said: String,
    /// The app whose window the steps run in, e.g. "Settings".
    pub app: String,
    pub steps: Vec<RoutineStep>,
    /// When it was remembered, in milliseconds since 1970.
    pub made: u64,
    /// How often it ran to the end since.
    #[serde(default)]
    pub runs: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineStep {
    pub action: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keys: Option<String>,
    /// For a toggle: "on" or "off", what it was turned to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<String>,
}

/// Routines kept at most; the oldest goes first.
pub const MAX_ROUTINES: usize = 50;

pub struct Store {
    dir: PathBuf,
    tasks: Vec<Task>,
    settings: Settings,
    /// Names Whisper heard for apps, and the app each turned out to be
    /// ("water" -> "WhatsApp"), learnt when the user says yes to "Open
    /// WhatsApp?".
    heard: std::collections::BTreeMap<String, String>,
    /// Remembered screen steps, oldest first.
    routines: Vec<Routine>,
    /// Files that couldn't be read on open and were set aside, so the app can
    /// say so instead of refusing to start.
    recovered: Vec<String>,
}

fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    {
        let mut f = File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    fs::rename(tmp, path)
}

fn read_json<T: serde::de::DeserializeOwned + Default>(path: &Path) -> Result<T> {
    match fs::read(path) {
        Ok(bytes) if !bytes.is_empty() => Ok(serde_json::from_slice(&bytes)?),
        Ok(_) => Ok(T::default()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => Err(e.into()),
    }
}

/// Read a JSON file, or, if it is damaged, move it aside as
/// `<name>.broken-<time>` and start from the default. Only parse errors are
/// recovered; a file that can't be read at all still fails.
fn read_json_or_set_aside<T: serde::de::DeserializeOwned + Default>(
    path: &Path,
    recovered: &mut Vec<String>,
) -> Result<T> {
    match read_json(path) {
        Ok(v) => Ok(v),
        Err(StoreError::Json(e)) => {
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
            let aside = path.with_file_name(format!("{name}.broken-{}", now_ms()));
            fs::rename(path, &aside)?;
            recovered.push(format!(
                "{name} couldn't be read ({e}). It was kept as {} and the app started without it.",
                aside
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("a backup")
            ));
            Ok(T::default())
        }
        Err(e) => Err(e),
    }
}

impl Store {
    pub fn open(dir: impl Into<PathBuf>) -> Result<Self> {
        let dir = dir.into();
        fs::create_dir_all(dir.join("logs"))?;
        private_dir(&dir)?;
        private_dir(&dir.join("logs"))?;
        let mut recovered = Vec::new();
        let mut tasks: Vec<Task> = read_json_or_set_aside(&dir.join("tasks.json"), &mut recovered)?;
        // Tasks from before colours: hand them out in the order they were made.
        tasks.sort_by_key(|t| t.created_at);
        for i in 0..tasks.len() {
            if tasks[i].color.is_none() {
                let c = least_used(&tasks[..i]);
                tasks[i].color = Some(c);
            }
        }
        let settings: Settings =
            read_json_or_set_aside::<Settings>(&dir.join("settings.json"), &mut recovered)?
                .migrate();
        let heard = read_json_or_set_aside(&dir.join("heard-names.json"), &mut recovered)?;
        let routines = read_json_or_set_aside(&dir.join("screen-routines.json"), &mut recovered)?;
        Ok(Store {
            dir,
            tasks,
            settings,
            heard,
            routines,
            recovered,
        })
    }

    /// What was set aside on open, if anything.
    pub fn recovered(&self) -> &[String] {
        &self.recovered
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn save_tasks(&self) -> Result<()> {
        write_atomic(
            &self.dir.join("tasks.json"),
            &serde_json::to_vec_pretty(&self.tasks)?,
        )?;
        Ok(())
    }

    pub fn settings(&self) -> &Settings {
        &self.settings
    }

    pub fn set_settings(&mut self, s: Settings) -> Result<()> {
        write_atomic(
            &self.dir.join("settings.json"),
            &serde_json::to_vec_pretty(&s)?,
        )?;
        self.settings = s.migrate();
        Ok(())
    }

    /// Names Whisper heard for apps, and the app each one was.
    pub fn heard_names(&self) -> &std::collections::BTreeMap<String, String> {
        &self.heard
    }

    /// Remember that `heard` meant the app called `app`. Kept to the last
    /// hundred or so, since a bad one only costs a question.
    pub fn remember_heard(&mut self, heard: &str, app: &str) -> Result<()> {
        let heard = heard.trim().to_lowercase();
        if heard.is_empty() || heard.len() > 60 || app.trim().is_empty() {
            return Ok(());
        }
        if self.heard.len() >= 100 && !self.heard.contains_key(&heard) {
            if let Some(k) = self.heard.keys().next().cloned() {
                self.heard.remove(&k);
            }
        }
        self.heard.insert(heard, app.trim().to_string());
        write_atomic(
            &self.dir.join("heard-names.json"),
            &serde_json::to_vec_pretty(&self.heard)?,
        )?;
        Ok(())
    }

    /// Forget one learnt name.
    pub fn forget_heard_one(&mut self, heard: &str) -> Result<()> {
        if self.heard.remove(&heard.trim().to_lowercase()).is_some() {
            write_atomic(
                &self.dir.join("heard-names.json"),
                &serde_json::to_vec_pretty(&self.heard)?,
            )?;
        }
        Ok(())
    }

    /// Forget every learnt name.
    pub fn forget_heard(&mut self) -> Result<()> {
        self.heard.clear();
        write_atomic(&self.dir.join("heard-names.json"), b"{}")?;
        Ok(())
    }

    /// Remembered screen steps, oldest first.
    pub fn routines(&self) -> &[Routine] {
        &self.routines
    }

    fn save_routines(&self) -> Result<()> {
        write_atomic(
            &self.dir.join("screen-routines.json"),
            &serde_json::to_vec_pretty(&self.routines)?,
        )?;
        Ok(())
    }

    /// Keep a routine, in place of one for the same words.
    pub fn remember_routine(&mut self, r: Routine) -> Result<()> {
        if r.said.trim().is_empty() || r.steps.is_empty() {
            return Ok(());
        }
        self.routines.retain(|o| o.said != r.said);
        while self.routines.len() >= MAX_ROUTINES {
            self.routines.remove(0);
        }
        self.routines.push(r);
        self.save_routines()
    }

    /// Count a run that went to the end.
    pub fn routine_ran(&mut self, said: &str) -> Result<()> {
        if let Some(r) = self.routines.iter_mut().find(|r| r.said == said) {
            r.runs = r.runs.saturating_add(1);
            self.save_routines()?;
        }
        Ok(())
    }

    /// Forget one routine.
    pub fn forget_routine(&mut self, said: &str) -> Result<()> {
        let before = self.routines.len();
        self.routines.retain(|r| r.said != said);
        if self.routines.len() != before {
            self.save_routines()?;
        }
        Ok(())
    }

    /// Tasks, newest activity first.
    pub fn tasks(&self) -> Vec<Task> {
        let mut t = self.tasks.clone();
        t.sort_by_key(|t| std::cmp::Reverse(t.updated_at));
        t
    }

    pub fn get(&self, id: &str) -> Result<Task> {
        self.tasks
            .iter()
            .find(|t| t.id == id)
            .cloned()
            .ok_or_else(|| StoreError::NoTask(id.into()))
    }

    pub fn create(&mut self, new: NewTask) -> Result<Task> {
        let now = now_ms();
        let id = format!("t{}", &uuid::Uuid::new_v4().simple().to_string()[..12]);
        let name = if new.name.trim().is_empty() {
            new.cwd
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "Task".into())
        } else {
            new.name.trim().to_string()
        };
        // Like terminal tabs: a second session in the same folder is "x 2".
        let taken = |n: &str| self.tasks.iter().any(|t| !t.archived && t.name == n);
        let name = if taken(&name) {
            (2..)
                .map(|i| format!("{name} {i}"))
                .find(|n| !taken(n))
                .unwrap_or(name)
        } else {
            name
        };
        // Terminal sessions get their id up front so a restart can resume them.
        let session_id = match new.mode {
            Mode::Terminal => Some(uuid::Uuid::new_v4().to_string()),
            Mode::Chat => None,
        };
        let task = Task {
            goal: None,
            id,
            name,
            cwd: new.cwd,
            agent: new.agent,
            // Only Claude Code has a chat mode.
            mode: if new.agent == Agent::Local {
                Mode::Chat
            } else if new.agent.supports_chat() {
                new.mode
            } else {
                Mode::Terminal
            },
            backend: new.backend,
            model: new.model.filter(|m| !m.trim().is_empty()),
            level: new.level,
            floor: Gate::None,
            session_id,
            always_allow: Vec::new(),
            started: false,
            archived: false,
            total_cost_usd: 0.0,
            last_result: None,
            role: None,
            parent: new.parent,
            run: None,
            reads_only: false,
            off: Vec::new(),
            allow: Vec::new(),
            skills: Vec::new(),
            effort: None,
            budget_usd: None,
            cost_seen: 0.0,
            color: Some(least_used(&self.tasks)),
            draft: String::new(),
            tell: None,
            earlier: Vec::new(),
            carry_after: 0,
            created_at: now,
            updated_at: now,
        };
        self.tasks.push(task.clone());
        self.save_tasks()?;
        Ok(task)
    }

    /// Change a task and save. `touch` moves it to the top of the list.
    pub fn update(&mut self, id: &str, touch: bool, f: impl FnOnce(&mut Task)) -> Result<Task> {
        let t = self
            .tasks
            .iter_mut()
            .find(|t| t.id == id)
            .ok_or_else(|| StoreError::NoTask(id.into()))?;
        f(t);
        if touch {
            t.updated_at = now_ms();
        }
        let out = t.clone();
        self.save_tasks()?;
        Ok(out)
    }

    /// Remove a task and its log for good.
    pub fn delete(&mut self, id: &str) -> Result<()> {
        self.tasks.retain(|t| t.id != id);
        self.save_tasks()?;
        let _ = fs::remove_file(self.log_path(id));
        Ok(())
    }

    fn log_path(&self, id: &str) -> PathBuf {
        log_path(&self.dir, id)
    }

    pub fn append_event(&self, id: &str, event: &Value) -> Result<()> {
        let mut opts = OpenOptions::new();
        opts.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(self.log_path(id))?;
        let mut event = event.clone();
        redact(&mut event);
        let mut line = serde_json::to_vec(&event)?;
        line.push(b'\n');
        f.write_all(&line)?;
        Ok(())
    }

    /// The last `limit` events of a task, oldest first. Reads the file
    /// backwards, so a long history costs only the lines it returns.
    pub fn read_events(&self, id: &str, limit: usize) -> Result<Vec<Value>> {
        let mut f = match File::open(self.log_path(id)) {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e.into()),
        };
        let lines = tail_lines(&mut f, limit)?;
        let mut out: Vec<Value> = lines
            .iter()
            .filter_map(|l| serde_json::from_slice(l).ok())
            .take(limit)
            .collect();
        out.reverse();
        Ok(out)
    }
}

fn log_path(dir: &Path, id: &str) -> PathBuf {
    // Task ids are generated by us; still, never let one leave the logs folder.
    let safe: String = id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    dir.join("logs").join(format!("{safe}.jsonl"))
}

/// How many events a session shows when it's opened. Searching looks no
/// further back, so a match can always be shown in place.
pub const SHOWN_EVENTS: usize = 3000;

/// Something said in a session that holds the words looked for.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Said {
    pub task: String,
    pub ts: i64,
    /// Said by you (or on your behalf), not by the agent.
    pub you: bool,
    /// The piece of it around the first match, on one line.
    pub text: String,
}

/// Look for `query` in what was said in these sessions: your messages and
/// the replies, never tool output. Every word has to be in the same message.
/// Sessions are searched in the order given and `each` newest matches are
/// kept from one, `most` in all. It stops after `time`, with what it has.
/// Reads files only, so no lock needs to be held.
pub fn search_said(
    dir: &Path,
    ids: &[String],
    query: &str,
    each: usize,
    most: usize,
    time: std::time::Duration,
) -> Vec<Said> {
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    let mut out = Vec::new();
    if words.is_empty() {
        return out;
    }
    let until = std::time::Instant::now() + time;
    for id in ids {
        if out.len() >= most || std::time::Instant::now() > until {
            break;
        }
        let Ok(mut f) = File::open(log_path(dir, id)) else {
            continue;
        };
        let Ok(lines) = tail_lines(&mut f, SHOWN_EVENTS) else {
            continue;
        };
        let mut here = 0;
        for line in lines.iter().take(SHOWN_EVENTS) {
            // Most lines are tool results: only read the ones that can count.
            let has = |k: &[u8]| line.windows(k.len()).any(|w| w == k);
            if !has(br#""kind":"prompt""#) && !has(br#""kind":"assistant""#) {
                continue;
            }
            let Ok(e) = serde_json::from_slice::<Value>(line) else {
                continue;
            };
            let you = e["kind"] == "prompt";
            // What a subagent said isn't drawn as a message of its own.
            if !you && (e["kind"] != "assistant" || e["parent"].is_string()) {
                continue;
            }
            let text = if you {
                e["text"].as_str().unwrap_or_default().to_string()
            } else {
                let blocks = e["message"]["content"].as_array();
                let texts = blocks
                    .into_iter()
                    .flatten()
                    .filter_map(|b| b["text"].as_str());
                // The emoji line is for the app, it isn't something said.
                let lines = texts
                    .flat_map(str::lines)
                    .filter(|l| !l.starts_with("react:"));
                lines.collect::<Vec<_>>().join("\n")
            };
            let Some(text) = around(&text, &words) else {
                continue;
            };
            out.push(Said {
                task: id.clone(),
                ts: e["ts"].as_i64().unwrap_or_default(),
                you,
                text,
            });
            here += 1;
            if here >= each || out.len() >= most {
                break;
            }
        }
    }
    out
}

/// The part of `text` around the first of `words`, when it holds them all.
fn around(text: &str, words: &[String]) -> Option<String> {
    // Counted in characters: lower case can be longer in bytes than the original.
    // Bold and code marks go: this is shown as plain text.
    let plain = text.replace("**", "").replace('`', "");
    let flat: Vec<char> = plain
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .collect();
    let low: String = flat
        .iter()
        .map(|c| c.to_lowercase().next().unwrap_or(*c))
        .collect();
    if !words.iter().all(|w| low.contains(w.as_str())) {
        return None;
    }
    let at = words
        .iter()
        .filter_map(|w| low.find(w.as_str()))
        .min()
        .map(|b| low[..b].chars().count())?;
    let mut from = at.saturating_sub(32);
    // Start at a word, not in the middle of one.
    while from > 0 && from < at && flat[from - 1] != ' ' {
        from += 1;
    }
    let to = (from + 160).min(flat.len());
    let mut out = String::new();
    if from > 0 {
        out.push('…');
    }
    out.extend(&flat[from..to]);
    if to < flat.len() {
        out.push('…');
    }
    Some(out)
}

/// Up to `limit` + a few non-empty lines from the end of a file, newest
/// first, without reading the rest. A few spare lines make up for any that
/// don't parse.
fn tail_lines(f: &mut File, limit: usize) -> std::io::Result<Vec<Vec<u8>>> {
    use std::io::{Read, Seek, SeekFrom};
    const CHUNK: u64 = 64 * 1024;
    let want = limit + 16;
    let mut pos = f.seek(SeekFrom::End(0))?;
    let mut lines: Vec<Vec<u8>> = Vec::new();
    // Bytes after the last newline seen so far, read back to front.
    let mut carry: Vec<u8> = Vec::new();
    let mut buf = vec![0u8; CHUNK as usize];
    while pos > 0 && lines.len() < want {
        let step = CHUNK.min(pos);
        pos -= step;
        f.seek(SeekFrom::Start(pos))?;
        let chunk = &mut buf[..step as usize];
        f.read_exact(chunk)?;
        let mut end = chunk.len();
        for i in (0..chunk.len()).rev() {
            if chunk[i] == b'\n' {
                let mut line = chunk[i + 1..end].to_vec();
                line.extend_from_slice(&carry);
                carry.clear();
                if !line.iter().all(u8::is_ascii_whitespace) {
                    lines.push(line);
                    if lines.len() >= want {
                        return Ok(lines);
                    }
                }
                end = i;
            }
        }
        let mut rest = chunk[..end].to_vec();
        rest.extend_from_slice(&carry);
        carry = rest;
    }
    if !carry.iter().all(u8::is_ascii_whitespace) && lines.len() < want {
        lines.push(carry);
    }
    Ok(lines)
}

/// Only this user may open the folder (on Windows, the app's data folder
/// under the user's profile is already private to them).
pub fn private_dir(dir: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
    }
    let _ = dir;
    Ok(())
}

/// Write a file only this user can read.
pub fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut o = OpenOptions::new();
    o.create(true).write(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    o.open(path)?.write_all(bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

/// Prefixes of keys and tokens that must never be saved in a log. What
/// follows the prefix is hidden; the prefix stays so the line still reads.
const SECRET_PREFIXES: &[&str] = &[
    "sk-ant-",
    "sk-proj-",
    "sk-",
    "ghp_",
    "gho_",
    "ghu_",
    "ghs_",
    "github_pat_",
    "glpat-",
    "xoxb-",
    "xoxp-",
    "xoxa-",
    "xoxr-",
    "AKIA",
    "ASIA",
    "AIza",
    "hf_",
    "npm_",
    "Bearer ",
];

fn token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~' | '+' | '/' | '=')
}

/// Hide keys, tokens and private keys in a string.
pub fn redact_str(s: &str) -> Option<String> {
    let mut out = String::with_capacity(s.len());
    let mut changed = false;
    let mut rest = s;
    'scan: while !rest.is_empty() {
        if let Some(i) = rest.find("-----BEGIN ") {
            let head = &rest[i..];
            if let Some(end_tag) = head.find("PRIVATE KEY-----") {
                if let Some(stop) = head[end_tag..].find("-----END ") {
                    let after = &head[end_tag + stop..];
                    let close = after[9..]
                        .find("-----")
                        .map(|j| 9 + j + 5)
                        .unwrap_or(after.len());
                    out.push_str(&rest[..i]);
                    out.push_str("[private key hidden]");
                    rest = &after[close..];
                    changed = true;
                    continue 'scan;
                }
            }
        }
        break;
    }
    let s2 = std::mem::take(&mut out) + rest;
    let mut i = 0;
    let bytes = s2.as_str();
    while i < bytes.len() {
        let here = &bytes[i..];
        let boundary = i == 0 || !bytes[..i].chars().next_back().is_some_and(token_char);
        let hit = boundary
            .then(|| SECRET_PREFIXES.iter().find(|p| here.starts_with(**p)))
            .flatten();
        if let Some(p) = hit {
            let body: usize = here[p.len()..]
                .chars()
                .take_while(|c| token_char(*c))
                .map(char::len_utf8)
                .sum();
            // Long enough to be a real key, not a word like "sk-learn".
            if body >= 20 {
                out.push_str(p);
                out.push_str("[hidden]");
                i += p.len() + body;
                changed = true;
                continue;
            }
        }
        let c = here.chars().next().unwrap();
        out.push(c);
        i += c.len_utf8();
    }
    changed.then_some(out)
}

fn redact(v: &mut Value) {
    match v {
        Value::String(s) => {
            if let Some(r) = redact_str(s) {
                *s = r;
            }
        }
        Value::Array(a) => a.iter_mut().for_each(redact),
        Value::Object(o) => o.values_mut().for_each(redact),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_damaged_tasks_file_is_set_aside_not_fatal() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        fs::write(dir.join("tasks.json"), b"{ not json").unwrap();
        let store = Store::open(dir).unwrap();
        assert!(store.tasks().is_empty());
        assert_eq!(store.recovered().len(), 1);
        let aside = fs::read_dir(dir).unwrap().filter_map(|e| e.ok()).any(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("tasks.json.broken-")
        });
        assert!(aside);
    }

    #[test]
    fn long_logs_read_from_the_end() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        let t = s.create(new(Mode::Chat)).unwrap();
        for i in 0..5000 {
            let pad = "x".repeat(i % 300);
            s.append_event(&t.id, &serde_json::json!({ "n": i, "pad": pad }))
                .unwrap();
        }
        let tail = s.read_events(&t.id, 1200).unwrap();
        assert_eq!(tail.len(), 1200);
        assert_eq!(tail[0]["n"], 3800);
        assert_eq!(tail[1199]["n"], 4999);
        let all = s.read_events(&t.id, 10_000).unwrap();
        assert_eq!(all.len(), 5000);
        assert_eq!(all[0]["n"], 0);
    }

    #[test]
    fn secrets_are_hidden_in_logs() {
        let s = "key sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAA and ghp_0123456789abcdefghij0123 ok";
        let r = super::redact_str(s).unwrap();
        assert_eq!(r, "key sk-ant-[hidden] and ghp_[hidden] ok");
        assert!(super::redact_str("pip install scikit-learn sk-learn").is_none());
        let pem = "a\n-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----\nb";
        assert_eq!(
            super::redact_str(pem).unwrap(),
            "a\n[private key hidden]\nb"
        );
        assert_eq!(
            super::redact_str("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig").unwrap(),
            "Authorization: Bearer [hidden]"
        );
    }

    use super::*;
    use serde_json::json;

    fn new(mode: Mode) -> NewTask {
        NewTask {
            name: "".into(),
            cwd: "/work/agent-rs".into(),
            agent: Agent::Claude,
            mode,
            backend: Backend::Native,
            model: Some(" ".into()),
            level: Level::Ask,
            parent: None,
        }
    }

    #[test]
    fn tasks_persist_across_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let id = {
            let mut s = Store::open(dir.path()).unwrap();
            let t = s.create(new(Mode::Chat)).unwrap();
            assert_eq!(t.name, "agent-rs", "name falls back to the folder");
            assert_eq!(t.model, None, "blank model is dropped");
            assert!(t.session_id.is_none());
            s.update(&t.id, true, |t| t.session_id = Some("abc".into()))
                .unwrap();
            t.id
        };
        let s = Store::open(dir.path()).unwrap();
        assert_eq!(s.get(&id).unwrap().session_id.as_deref(), Some("abc"));
    }

    #[test]
    fn sessions_in_one_folder_are_numbered_like_tabs() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        let names: Vec<String> = (0..3)
            .map(|_| s.create(new(Mode::Chat)).unwrap().name)
            .collect();
        assert_eq!(names, ["agent-rs", "agent-rs 2", "agent-rs 3"]);
    }

    #[test]
    fn sessions_get_different_colours_and_local_is_chat() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        let a = s.create(new(Mode::Chat)).unwrap();
        let b = s.create(new(Mode::Chat)).unwrap();
        assert_ne!(a.color, b.color);
        let mut n = new(Mode::Terminal);
        n.agent = Agent::Local;
        assert_eq!(s.create(n).unwrap().mode, Mode::Chat);
    }

    #[test]
    fn terminal_tasks_get_a_session_id_up_front() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        let t = s.create(new(Mode::Terminal)).unwrap();
        let id = t.session_id.unwrap();
        assert_eq!(id.len(), 36);
    }

    #[test]
    fn other_agents_get_terminal_tasks() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        let mut n = new(Mode::Chat);
        n.agent = Agent::Codex;
        let t = s.create(n).unwrap();
        assert_eq!((t.agent, t.mode), (Agent::Codex, Mode::Terminal));
    }

    #[test]
    fn clashing_first_hotkey_moves_to_the_new_default() {
        for (saved, now) in [
            ("Ctrl+Alt+Space", DEFAULT_HOTKEY),
            ("Ctrl+Shift+F9", "Ctrl+Shift+F9"),
        ] {
            let dir = tempfile::tempdir().unwrap();
            std::fs::write(
                dir.path().join("settings.json"),
                format!(r#"{{"voice":{{"hotkey":"{saved}"}}}}"#),
            )
            .unwrap();
            let s = Store::open(dir.path()).unwrap();
            assert_eq!(s.settings().voice.hotkey, now);
        }
    }

    #[test]
    fn old_files_still_load() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("tasks.json"),
            r#"[{"id":"t1","name":"x","cwd":"/x","mode":"terminal","level":"ask","claudeSessionId":"u1","createdAt":1,"updatedAt":1}]"#,
        )
        .unwrap();
        std::fs::write(
            dir.path().join("settings.json"),
            r#"{"paths":{"nativeProgram":"/opt/claude"},"defaultModel":"opus"}"#,
        )
        .unwrap();
        let s = Store::open(dir.path()).unwrap();
        let t = s.get("t1").unwrap();
        assert_eq!(
            (t.agent, t.session_id.as_deref()),
            (Agent::Claude, Some("u1"))
        );
        let c = &s.settings().agents.claude;
        assert_eq!(c.default_model.as_deref(), Some("opus"));
        assert_eq!(
            c.paths.native_program.as_deref(),
            Some(Path::new("/opt/claude"))
        );
        let saved = serde_json::to_value(s.settings()).unwrap();
        assert!(saved.get("paths").is_none());
        assert_eq!(saved["agents"]["claude"]["nativeProgram"], "/opt/claude");
    }

    #[test]
    fn event_log_keeps_the_tail() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        let t = s.create(new(Mode::Chat)).unwrap();
        for i in 0..10 {
            s.append_event(&t.id, &json!({ "n": i })).unwrap();
        }
        let tail = s.read_events(&t.id, 3).unwrap();
        assert_eq!(tail, vec![json!({"n":7}), json!({"n":8}), json!({"n":9})]);
        s.delete(&t.id).unwrap();
        assert!(s.read_events(&t.id, 3).unwrap().is_empty());
        assert!(s.get(&t.id).is_err());
    }

    #[test]
    fn heard_names_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        s.remember_heard(" Water ", "WhatsApp").unwrap();
        let s = Store::open(dir.path()).unwrap();
        assert_eq!(
            s.heard_names().get("water").map(String::as_str),
            Some("WhatsApp")
        );
    }

    #[test]
    fn routines_are_kept_replaced_and_forgotten() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        let r = |said: &str, name: &str| Routine {
            said: said.into(),
            app: "Settings".into(),
            steps: vec![RoutineStep {
                action: "toggle".into(),
                role: Some("toggle".into()),
                name: Some(name.into()),
                direction: None,
                keys: None,
                to: Some("off".into()),
            }],
            made: 1,
            runs: 0,
        };
        s.remember_routine(r("turn bluetooth off", "Bluetooth"))
            .unwrap();
        s.remember_routine(r("turn bluetooth off", "Bluetooth 2"))
            .unwrap();
        s.routine_ran("turn bluetooth off").unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        assert_eq!(s.routines().len(), 1);
        assert_eq!(
            s.routines()[0].steps[0].name.as_deref(),
            Some("Bluetooth 2")
        );
        assert_eq!(s.routines()[0].runs, 1);
        for i in 0..MAX_ROUTINES + 3 {
            s.remember_routine(r(&format!("r{i}"), "x")).unwrap();
        }
        assert_eq!(s.routines().len(), MAX_ROUTINES);
        assert_eq!(s.routines()[0].said, "r3");
        s.forget_routine("r3").unwrap();
        assert_eq!(s.routines()[0].said, "r4");
        assert!(s.settings().screen_routines);
    }

    #[test]
    fn settings_round_trip_with_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Store::open(dir.path()).unwrap();
        assert_eq!(s.settings().default_level, Level::Ask);
        let mut set = s.settings().clone();
        assert_eq!(set.screen_ask, ScreenAsk::Every);
        set.screen_ask = ScreenAsk::Risky;
        set.default_backend = Backend::Wsl {
            distro: Some("Ubuntu".into()),
        };
        s.set_settings(set.clone()).unwrap();
        assert_eq!(Store::open(dir.path()).unwrap().settings(), &set);
    }

    #[test]
    fn finds_what_was_said() {
        let d = tempfile::tempdir().unwrap();
        let s = Store::open(d.path()).unwrap();
        let long = "word ".repeat(40);
        for (id, e) in [
            (
                "a",
                serde_json::json!({"kind":"prompt","text":"Let's settle the Pricing page","ts":1}),
            ),
            (
                "a",
                serde_json::json!({"kind":"assistant","message":{"content":[{"type":"text","text":format!("react: 👍\n{long}We picked three **tiers** for the `pricing`.\n\nÉclair is the top one.")}]},"ts":2}),
            ),
            (
                "a",
                serde_json::json!({"kind":"tool_result","text":"pricing.ts: pricing","ts":3}),
            ),
            (
                "a",
                serde_json::json!({"kind":"assistant","parent":"t1","message":{"content":[{"type":"text","text":"pricing, said a subagent"}]},"ts":4}),
            ),
            (
                "b",
                serde_json::json!({"kind":"prompt","text":"The pricing again","ts":5}),
            ),
        ] {
            s.append_event(id, &e).unwrap();
        }
        let ids = ["b".to_string(), "a".into(), "gone".into()];
        let t = std::time::Duration::from_secs(5);
        let find = |q: &str, each, most| search_said(d.path(), &ids, q, each, most, t);
        let all = find("PRICING", 5, 9);
        assert_eq!(all.iter().map(|h| h.ts).collect::<Vec<_>>(), [5, 2, 1]);
        assert!(all[0].you && !all[1].you);
        assert!(
            all[1].text.starts_with("…") && all[1].text.contains("tiers for the pricing. Éclair")
        );
        assert_eq!(find("tiers éclair", 5, 9).len(), 1);
        assert_eq!(find("tiers donut", 5, 9).len(), 0);
        assert_eq!(find("react", 5, 9).len(), 0);
        assert_eq!(find("pricing", 1, 9).len(), 2);
        assert_eq!(find("pricing", 5, 1).len(), 1);
        assert!(find("  ", 5, 9).is_empty());
    }

    /// Settings saved before the orb had a place put it where it always was.
    #[test]
    fn the_orb_starts_bottom_right_until_told_otherwise() {
        let old: VoiceSettings = serde_json::from_str(r#"{"wakeWord":"Hey Computer"}"#).unwrap();
        assert_eq!(old.companion_spot, OrbSpot::default());
        let v: VoiceSettings =
            serde_json::from_str(r#"{"companionSpot":{"x":0.5,"y":0}}"#).unwrap();
        assert_eq!((v.companion_spot.x, v.companion_spot.y), (0.5, 0.0));
        assert_eq!(v.companion_spot.screen, None);
    }
}
