//! Runs ComfyUI workflows (`.comfy.json`) on the ComfyUI on this computer,
//! over the HTTP and WebSocket it already serves. The page's Run button and
//! the main session's tools both come through here.
//!
//! Loopback only. ComfyUI is updated by the user and started on their press
//! (see `comfy_home`), model files are downloaded by the user, and what a run makes is copied beside its workflow
//! under a name of its own, never over a file that's there.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::card_use;
use crate::comfy_home::{self, HomeLook};
use crate::fit::{self, Fit};
use crate::flow::{self, Flow, Info, Knob, Lora, Need, NodeLook, Problem};
use crate::studio::{find, in_folder, kind_of, name_of, slashes, Kind, Picked};
use crate::{Core, CoreState};

/// The kinds of file a run may put in the user's folder.
const KEPT: [&str; 17] = [
    "png", "jpg", "jpeg", "webp", "gif", "mp4", "webm", "mp3", "flac", "wav", "ogg", "opus", "glb", "gltf", "obj", "stl", "ply",
];
const MAX_UPLOAD: u64 = 200 * 1024 * 1024;
const KEEP_RUNS: usize = 40;

/// Workflows that come with the app: each is a whole file to run and change.
pub struct Recipe {
    pub id: &'static str,
    pub name: &'static str,
    pub what: &'static str,
    /// Any checkpoint of this family will do for it.
    family: Option<&'static str>,
    text: &'static str,
}

pub const RECIPES: [Recipe; 7] = [
    Recipe {
        id: "picture-fast",
        name: "Picture, fast",
        what: "Z-Image-Turbo: good hands and readable words, 8 steps",
        family: None,
        text: include_str!("../recipes/picture-fast.comfy.json"),
    },
    Recipe {
        id: "picture",
        name: "Picture with your LoRAs",
        what: "SDXL, and the LoRAs you trained for it",
        family: Some(fit::SDXL),
        text: include_str!("../recipes/picture.comfy.json"),
    },
    Recipe {
        id: "picture-flux",
        name: "Picture with FLUX",
        what: "FLUX.1 dev and your LoRAs for it: follows a long description closely",
        family: Some(fit::FLUX),
        text: include_str!("../recipes/picture-flux.comfy.json"),
    },
    Recipe {
        id: "change-picture",
        name: "Change a picture",
        what: "FLUX.2 klein: say what to change, the rest stays",
        family: None,
        text: include_str!("../recipes/change-picture.comfy.json"),
    },
    Recipe {
        id: "photo-3d",
        name: "Photo to 3D",
        what: "Pixal3D: stays closest to the photo",
        family: None,
        text: include_str!("../recipes/photo-3d.comfy.json"),
    },
    Recipe {
        id: "photo-3d-trellis",
        name: "Photo to 3D, TRELLIS.2",
        what: "Guesses the sides you can't see more freely",
        family: None,
        text: include_str!("../recipes/photo-3d-trellis.comfy.json"),
    },
    Recipe {
        id: "song",
        name: "Song",
        what: "ACE Music: up to 10 minutes, sung or without words",
        family: None,
        text: include_str!("../recipes/song.comfy.json"),
    },
];

pub fn recipe(id: &str) -> Result<&'static Recipe, String> {
    RECIPES.iter().find(|r| r.id == id).ok_or_else(|| {
        let ids: Vec<_> = RECIPES.iter().map(|r| r.id).collect();
        format!("There's no recipe {id}. There are: {}.", ids.join(", "))
    })
}

// Talking to it

/// The address from Settings, if it's one on this computer.
fn address(typed: &str) -> Result<String, String> {
    let typed = typed.trim();
    let whole = if typed.contains("://") { typed.to_string() } else { format!("http://{typed}") };
    let no = || "The ComfyUI address in Settings has to be on this computer, like http://127.0.0.1:8188.".to_string();
    let u = reqwest::Url::parse(&whole).map_err(|_| no())?;
    let host = u.host_str().unwrap_or("");
    if u.scheme() != "http" || !matches!(host, "127.0.0.1" | "localhost" | "[::1]") || !u.username().is_empty() {
        return Err(no());
    }
    Ok(format!("http://{host}:{}", u.port().unwrap_or(80)))
}

fn silent(url: &str) -> String {
    format!("ComfyUI isn't answering at {url}. Start it, then try again.")
}

#[derive(Clone)]
struct Server {
    url: String,
    http: reqwest::Client,
}

impl Server {
    fn new(url: String) -> Server {
        let http = reqwest::Client::builder()
            .no_proxy()
            // Nothing it answers may send the app to another address.
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(3))
            .build()
            .unwrap_or_default();
        Server { url, http }
    }

    fn of(core: &Core) -> Result<Server, String> {
        Ok(Server::new(address(&core.settings().comfy_url)?))
    }

    async fn get(&self, path: &str, wait: u64) -> Result<(u16, Vec<u8>), String> {
        let r = self
            .http
            .get(format!("{}{path}", self.url))
            .timeout(Duration::from_secs(wait))
            .send()
            .await
            .map_err(|_| silent(&self.url))?;
        let code = r.status().as_u16();
        let bytes = r.bytes().await.map_err(|_| silent(&self.url))?;
        Ok((code, bytes.to_vec()))
    }

    async fn json(&self, path: &str) -> Result<Value, String> {
        // The first question after a start can take a while: it lists models.
        let (_, bytes) = self.get(path, 30).await?;
        serde_json::from_slice(&bytes).map_err(|_| format!("What answers at {} isn't ComfyUI.", self.url))
    }

    async fn post(&self, path: &str, body: &Value) -> Result<(u16, Value), String> {
        let r = self
            .http
            .post(format!("{}{path}", self.url))
            .header("Content-Type", "application/json")
            .timeout(Duration::from_secs(30))
            .body(body.to_string())
            .send()
            .await
            .map_err(|_| silent(&self.url))?;
        let code = r.status().as_u16();
        let bytes = r.bytes().await.unwrap_or_default();
        Ok((code, serde_json::from_slice(&bytes).unwrap_or(Value::Null)))
    }

    /// What it knows about each kind of node, asked side by side.
    async fn info(&self, classes: BTreeSet<String>) -> Result<Info, String> {
        let mut asks = tokio::task::JoinSet::new();
        for c in classes {
            let me = self.clone();
            asks.spawn(async move {
                let v = me.json(&format!("/object_info/{}", quote(&c))).await?;
                Ok::<_, String>((c.clone(), v.get(&c).cloned()))
            });
        }
        let mut out = Info::new();
        while let Some(got) = asks.join_next().await {
            let (c, v) = got.map_err(|e| e.to_string())??;
            out.insert(c, v);
        }
        Ok(out)
    }

    /// Copy a file into ComfyUI's input folder, named after what's in it, so
    /// the same picture is there once and never replaces another.
    async fn upload(&self, file: &Path) -> Result<String, String> {
        let size = std::fs::metadata(file).map_err(|e| format!("Couldn't read {}: {e}", name_of(file)))?.len();
        if size > MAX_UPLOAD {
            return Err(format!("{} is too large to send to ComfyUI.", name_of(file)));
        }
        let bytes = std::fs::read(file).map_err(|e| format!("Couldn't read {}: {e}", name_of(file)))?;
        let ending = file
            .extension()
            .and_then(|e| e.to_str())
            .map(str::to_lowercase)
            .filter(|e| e.chars().all(|c| c.is_ascii_alphanumeric()))
            .unwrap_or_else(|| "png".into());
        let name = format!("starleap-{}.{ending}", &hex(&Sha256::digest(&bytes))[..16]);
        let mark = format!("----starleap{}", id()?.replace('-', ""));
        let mut body = Vec::with_capacity(bytes.len() + 400);
        body.extend(
            format!("--{mark}\r\nContent-Disposition: form-data; name=\"overwrite\"\r\n\r\ntrue\r\n--{mark}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n")
                .bytes(),
        );
        body.extend(&bytes);
        body.extend(format!("\r\n--{mark}--\r\n").bytes());
        let r = self
            .http
            .post(format!("{}/upload/image", self.url))
            .header("Content-Type", format!("multipart/form-data; boundary={mark}"))
            .timeout(Duration::from_secs(120))
            .body(body)
            .send()
            .await
            .map_err(|_| silent(&self.url))?;
        let ok = r.status().is_success();
        let v: Value = serde_json::from_slice(&r.bytes().await.unwrap_or_default()).unwrap_or(Value::Null);
        let got = v["name"].as_str().filter(|_| ok).ok_or_else(|| format!("ComfyUI didn't take {}.", name_of(file)))?;
        Ok(match v["subfolder"].as_str().filter(|s| !s.is_empty()) {
            Some(sub) => format!("{sub}/{got}"),
            None => got.to_string(),
        })
    }
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|b| format!("{b:02x}")).collect()
}

/// A random UUID (version 4), the form ComfyUI wants for a run's id.
fn id() -> Result<String, String> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).map_err(|e| format!("no random source: {e}"))?;
    b[6] = b[6] & 0x0f | 0x40;
    b[8] = b[8] & 0x3f | 0x80;
    let h = hex(&b);
    Ok(format!("{}-{}-{}-{}-{}", &h[..8], &h[8..12], &h[12..16], &h[16..20], &h[20..]))
}

/// Small enough to survive the page's numbers.
fn new_seed() -> u64 {
    let mut b = [0u8; 8];
    let _ = getrandom::fill(&mut b);
    u64::from_le_bytes(b) % 1_000_000_000_000
}

fn quote(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn classes(flows: &[Flow]) -> BTreeSet<String> {
    flows.iter().flat_map(|f| f.values()).map(|n| flow::class(n).to_string()).collect()
}

// What's there

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComfyInfo {
    pub running: bool,
    pub url: String,
    pub error: Option<String>,
    pub version: String,
    /// As it says it itself: "2.7.1+cu118".
    pub pytorch: String,
    pub gpu: String,
    pub memory: u64,
    pub memory_free: u64,
    /// Held by other programs, not by ComfyUI.
    pub memory_others: u64,
    pub recipes: Vec<RecipeLook>,
    pub models: BTreeMap<String, Vec<String>>,
    /// The ComfyUI folder from Settings, when there is one.
    pub home: Option<HomeLook>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecipeLook {
    pub id: &'static str,
    pub name: &'static str,
    pub what: &'static str,
    pub ready: bool,
    pub need: Vec<Need>,
    /// ComfyUI is too old for it.
    pub update: bool,
}

/// The folders whose files a request can name.
const FOLDERS: [&str; 3] = ["checkpoints", "loras", "diffusion_models"];

async fn status(core: &Core) -> ComfyInfo {
    let mut out = ComfyInfo {
        recipes: RECIPES
            .iter()
            .map(|r| RecipeLook { id: r.id, name: r.name, what: r.what, ready: false, need: Vec::new(), update: false })
            .collect(),
        ..Default::default()
    };
    let server = match Server::of(core) {
        Ok(s) => s,
        Err(e) => {
            out.error = Some(e);
            return out;
        }
    };
    out.url = server.url.clone();
    if let Err(e) = fill(&server, &mut out).await {
        out.error = Some(e);
    }
    let (folder, off) = (core.settings().comfy_folder, !out.running);
    // A drive that has to wake up shouldn't hold anything else.
    let seen = tokio::task::spawn_blocking(move || {
        let h = comfy_home::home(&folder).ok();
        let mine = h.as_ref().filter(|_| off).map(|h| comfy_home::models(h, &FOLDERS));
        let has = |f: &&str| h.as_ref().is_some_and(|h| fit::yours(h, f).is_some());
        let families: Vec<_> = RECIPES.iter().filter_map(|r| r.family).filter(has).collect();
        (comfy_home::look(&folder), mine, families)
    });
    if let Ok((home, mine, families)) = seen.await {
        out.home = home;
        out.models.extend(mine.unwrap_or_default());
        for (look, r) in out.recipes.iter_mut().zip(&RECIPES) {
            // One of yours goes in when it starts.
            if r.family.is_some_and(|f| families.contains(&f)) {
                look.need.retain(|n| n.folder != "checkpoints");
                look.ready = out.running && look.need.is_empty() && !look.update;
            }
        }
    }
    out
}

/// ComfyUI keeps its models on the card between runs, and counts what it could
/// hand out again as free, so both are taken off before anyone else is blamed.
/// A newer one leaves its models out of `torch_vram_total`: see `card_use`.
fn others(card: &Value) -> u64 {
    let n = |k: &str| card[k].as_u64();
    let (Some(total), Some(free), Some(own), Some(spare)) = (n("vram_total"), n("vram_free"), n("torch_vram_total"), n("torch_vram_free")) else {
        return 0;
    };
    total.saturating_sub(free.saturating_sub(spare)).saturating_sub(own)
}

/// The page says nothing below this, so there's no need to ask who has it.
const WORTH_ASKING: u64 = 3_000_000_000;

async fn held_by_others(stats: &Value, url: &str) -> u64 {
    let left = others(&stats["devices"][0]);
    if left < WORTH_ASKING || card_use::counts_all(stats) {
        return left;
    }
    // Its own models are in there too, so nobody is blamed unless Windows says so.
    let port = reqwest::Url::parse(url).ok().and_then(|u| u.port_or_known_default());
    let ask = tokio::task::spawn_blocking(move || port.and_then(card_use::beside));
    let told = tokio::time::timeout(Duration::from_secs(10), ask).await;
    told.ok().and_then(Result::ok).flatten().map_or(0, |n| n.min(left))
}

async fn fill(server: &Server, out: &mut ComfyInfo) -> Result<(), String> {
    let v = server.json("/system_stats").await?;
    let version = v["system"]["comfyui_version"].as_str();
    let card = &v["devices"][0];
    if version.is_none() && card.is_null() {
        return Err(format!("What answers at {} isn't ComfyUI.", server.url));
    }
    out.running = true;
    out.version = version.unwrap_or("").into();
    out.pytorch = v["system"]["pytorch_version"].as_str().unwrap_or("").into();
    // "cuda:0 Quadro RTX 5000 : cudaMallocAsync" is one name between two notes.
    let name = card["name"].as_str().unwrap_or("");
    out.gpu = name
        .split(" : ")
        .next()
        .unwrap_or(name)
        .trim_start_matches(|c: char| !c.is_whitespace())
        .trim()
        .to_string();
    out.memory = card["vram_total"].as_u64().unwrap_or(0);
    out.memory_free = card["vram_free"].as_u64().unwrap_or(0);
    out.memory_others = held_by_others(&v, &server.url).await;
    for f in FOLDERS {
        let (code, bytes) = server.get(&format!("/models/{f}"), 30).await?;
        if code == 200 {
            out.models.insert(f.into(), serde_json::from_slice(&bytes).unwrap_or_default());
        }
    }
    let flows: Vec<Flow> = RECIPES.iter().map(|r| flow::parse(r.text)).collect::<Result<_, _>>()?;
    let info = server.info(classes(&flows)).await?;
    for (r, f) in out.recipes.iter_mut().zip(&flows) {
        let (_, problems) = flow::look(f, Some(&info), |_| true);
        // The picture to work on is chosen later.
        let real: Vec<_> = problems.into_iter().filter(|p| p.text != "Choose your picture first.").collect();
        r.ready = real.is_empty();
        r.update = real.iter().any(|p| p.need.is_none());
        r.need = real.into_iter().filter_map(|p| p.need).collect();
    }
    Ok(())
}

/// The models under what each is for, when that can be read: a LoRA for
/// another kind of model does nothing.
pub fn sorted(core: &Core, models: BTreeMap<String, Vec<String>>) -> Value {
    let Ok(h) = comfy_home::home(&core.settings().comfy_folder) else { return json!(models) };
    let kinds = models.into_iter().map(|(kind, names)| {
        let looks = fit::all(&h, &kind);
        let mut by: BTreeMap<&str, Vec<String>> = BTreeMap::new();
        for n in names {
            let at = match looks.get(&n) {
                Some(l) if l.broken.is_some() => "can't be used: damaged or never finished downloading",
                Some(l) => l.family.unwrap_or("not known"),
                None => "not known",
            };
            by.entry(at).or_default().push(n);
        }
        (kind, json!(by))
    });
    Value::Object(kinds.collect())
}

/// Ask ComfyUI from a thread that isn't the runtime's.
pub fn status_blocking(app: &AppHandle) -> ComfyInfo {
    let core = app.state::<Arc<Core>>().inner().clone();
    wait(async move { status(&core).await }, 45).unwrap_or_default()
}

fn wait<T: Send + 'static>(work: impl std::future::Future<Output = T> + Send + 'static, secs: u64) -> Option<T> {
    let (tx, rx) = mpsc::channel();
    tauri::async_runtime::spawn(async move {
        let _ = tx.send(work.await);
    });
    rx.recv_timeout(Duration::from_secs(secs)).ok()
}

// Looking at one workflow

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Look {
    pub running: bool,
    pub error: Option<String>,
    pub knobs: Vec<Knob>,
    pub loras: Vec<Lora>,
    pub takes_lora: bool,
    /// Every LoRA ComfyUI has.
    pub lora_files: Vec<String>,
    pub nodes: Vec<NodeLook>,
    pub problems: Vec<Problem>,
}

async fn look(server: Result<Server, String>, flow: &Flow, beside: &Beside) -> Look {
    let (mut info, mut error, mut lora_files) = (None, None, Vec::new());
    match server {
        Ok(s) => match s.info(classes(std::slice::from_ref(flow))).await {
            Ok(i) => {
                if flow::takes_lora(flow) {
                    if let Ok((200, b)) = s.get("/models/loras", 30).await {
                        lora_files = serde_json::from_slice(&b).unwrap_or_default();
                    }
                }
                info = Some(i);
            }
            Err(e) => error = Some(e),
        },
        Err(e) => error = Some(e),
    }
    let (nodes, problems) = flow::look(flow, info.as_ref(), |n| beside.file(n).is_some());
    Look {
        running: info.is_some(),
        error,
        knobs: flow::knobs(flow),
        loras: flow::loras(flow),
        takes_lora: flow::takes_lora(flow),
        lora_files,
        nodes,
        problems,
    }
}

/// Where a workflow's own files are: beside it, inside its session's folder.
#[derive(Debug, Clone)]
struct Beside {
    root: PathBuf,
    full: PathBuf,
}

impl Beside {
    fn file(&self, name: &str) -> Option<PathBuf> {
        if name.is_empty() {
            return None;
        }
        let dir = self.full.parent()?;
        [dir, &self.root].into_iter().find_map(|from| {
            // Through the same check as opening a file: nothing outside the
            // folder, nothing hidden.
            let (root, rel) = in_folder(&self.root, &from.join(name).to_string_lossy()).ok()?;
            let full = root.join(rel);
            (full.is_file() && matches!(kind_of(&full), Kind::Image | Kind::Audio | Kind::Video)).then_some(full)
        })
    }
}

// Runs

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RunState {
    Waiting,
    Running,
    Done,
    Failed,
    Stopped,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: String,
    pub task_id: Option<String>,
    pub path: String,
    pub state: RunState,
    /// What it's doing or how it ended, to show as it is.
    pub text: String,
    /// 0 to 1.
    pub done: f64,
    pub node: Option<String>,
    pub made: Vec<Made>,
    pub started: u64,
    /// When its turn came, and when it ended. 0: not yet.
    pub began: u64,
    pub ended: u64,
    /// The graphics card holding itself back, which the time alone hides.
    pub slow: Option<String>,
}

impl Run {
    /// On the card: the wait in line doesn't count.
    fn began(&mut self) {
        self.state = RunState::Running;
        if self.began == 0 {
            self.began = agent_store::now_ms();
        }
    }

    fn took(&self) -> Option<String> {
        let s = self.ended.checked_sub(self.began).filter(|_| self.began > 0)?.div_ceil(1000);
        Some(if s < 60 { format!("{s} seconds") } else { format!("{}:{:02} minutes", s / 60, s % 60) })
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Made {
    pub path: String,
    pub name: String,
}

struct Job {
    run: Run,
    stop: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct Comfy(Mutex<HashMap<String, Job>>);

impl Comfy {
    fn put(&self, run: Run, stop: Arc<AtomicBool>) {
        let mut all = self.0.lock().unwrap();
        while all.len() >= KEEP_RUNS {
            let old = all
                .iter()
                .filter(|(_, j)| !matches!(j.run.state, RunState::Waiting | RunState::Running))
                .min_by_key(|(_, j)| j.run.started)
                .map(|(id, _)| id.clone());
            match old {
                Some(id) => all.remove(&id),
                None => break,
            };
        }
        all.insert(run.id.clone(), Job { run, stop });
    }

    fn set(&self, run: &Run) {
        if let Some(j) = self.0.lock().unwrap().get_mut(&run.id) {
            j.run = run.clone();
        }
    }
}

/// What ComfyUI pushes while it works, reduced to what's shown.
#[derive(Debug, PartialEq)]
enum News {
    /// Nodes it didn't need to run again.
    Cached(Vec<String>),
    /// Node, how far, of how much, finished.
    At(Vec<(String, f64, f64, bool)>),
    /// It's over; the history says how.
    Over,
}

fn news(text: &str, run: &str) -> Option<News> {
    let v: Value = serde_json::from_str(text).ok()?;
    let d = &v["data"];
    if d["prompt_id"].as_str() != Some(run) {
        return None;
    }
    match v["type"].as_str()? {
        "execution_cached" => Some(News::Cached(
            d["nodes"].as_array()?.iter().filter_map(|n| n.as_str().map(String::from)).collect(),
        )),
        "progress_state" => Some(News::At(
            d["nodes"]
                .as_object()?
                .values()
                .filter_map(|n| {
                    // A node may split itself into parts with ids of their own.
                    let id = n["display_node_id"].as_str().or(n["node_id"].as_str())?;
                    Some((id.to_string(), n["value"].as_f64()?, n["max"].as_f64()?, n["state"] == "finished"))
                })
                .collect(),
        )),
        "execution_success" | "execution_error" | "execution_interrupted" => Some(News::Over),
        _ => None,
    }
}

/// How far a run is, from its news.
struct Progress {
    titles: BTreeMap<String, String>,
    over: BTreeSet<String>,
    at: Option<(String, f64, f64)>,
}

impl Progress {
    fn new(flow: &Flow) -> Self {
        Progress {
            titles: flow.iter().map(|(id, n)| (id.clone(), flow::title(n).to_string())).collect(),
            over: BTreeSet::new(),
            at: None,
        }
    }

    fn hear(&mut self, n: News) {
        match n {
            News::Cached(ids) => self.over.extend(ids),
            News::At(all) => {
                self.at = None;
                for (id, value, max, finished) in all {
                    if finished {
                        self.over.insert(id);
                    } else {
                        self.over.remove(&id);
                        self.at = Some((id, value, max));
                    }
                }
            }
            News::Over => {}
        }
    }

    fn show(&self, run: &mut Run) {
        let all = self.titles.len().max(1);
        let over = self.over.iter().filter(|id| self.titles.contains_key(*id)).count();
        let part = self.at.as_ref().map_or(0.0, |(_, v, m)| if *m > 0.0 { (v / m).clamp(0.0, 1.0) } else { 0.0 });
        run.done = ((over as f64 + part) / all as f64).min(1.0).max(run.done);
        run.node = self.at.as_ref().map(|(id, _, _)| id.clone());
        run.text = match &self.at {
            Some((id, v, m)) => {
                let title = self.titles.get(id).map_or("Working", String::as_str);
                let step = (over + 1).min(all);
                // One of one is a node that says nothing of how far it is.
                if *m > 1.0 {
                    format!("Step {step} of {all}: {title}, {} of {}", v.round(), m.round())
                } else {
                    format!("Step {step} of {all}: {title}")
                }
            }
            None if over > 0 => format!("Step {} of {all}", (over + 1).min(all)),
            None => "Starting".into(),
        };
    }
}

/// Listen on a thread of its own until `end` is set or ComfyUI goes away.
fn listen(url: &str, client: &str, run: String, end: Arc<AtomicBool>) -> Option<mpsc::Receiver<News>> {
    let at = url.strip_prefix("http://")?.to_string();
    let ask = format!("ws://{at}/ws?clientId={client}");
    let (tx, rx) = mpsc::channel();
    let (ready, is) = mpsc::channel();
    std::thread::spawn(move || {
        let open = || -> Option<_> {
            let stream = TcpStream::connect(&at).ok()?;
            stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
            let (ws, _) = tungstenite::client(ask, stream).ok()?;
            ws.get_ref().set_read_timeout(Some(Duration::from_millis(400))).ok()?;
            Some(ws)
        };
        let ws = open();
        let _ = ready.send(ws.is_some());
        let Some(mut ws) = ws else { return };
        while !end.load(Ordering::Relaxed) {
            match ws.read() {
                Ok(tungstenite::Message::Text(t)) => {
                    if let Some(n) = news(t.as_str(), &run) {
                        if tx.send(n).is_err() {
                            break;
                        }
                    }
                }
                Ok(_) => {}
                Err(tungstenite::Error::Io(e))
                    if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {}
                Err(_) => break,
            }
        }
        let _ = ws.close(None);
    });
    is.recv_timeout(Duration::from_secs(8)).ok().filter(|ok| *ok).map(|_| rx)
}

/// How a run that's in the history ended.
#[derive(Debug, PartialEq)]
enum End {
    Done(Vec<Out>),
    Failed(String),
    Stopped,
}

#[derive(Debug, Clone, PartialEq)]
struct Out {
    name: String,
    sub: String,
    kind: String,
}

fn ending(h: &Value, flow: &Flow) -> End {
    let messages = h["status"]["messages"].as_array().cloned().unwrap_or_default();
    let said = |what: &str| messages.iter().find(|m| m[0] == what).map(|m| &m[1]);
    if said("execution_interrupted").is_some() {
        return End::Stopped;
    }
    if let Some(e) = said("execution_error") {
        let at = e["node_id"].as_str().and_then(|id| flow.get(id)).map_or("A node", |n| flow::title(n));
        let why = e["exception_message"].as_str().unwrap_or("").trim();
        let kind = e["exception_type"].as_str().unwrap_or("");
        let memory = kind.contains("OutOfMemory") || why.to_lowercase().contains("out of memory");
        return End::Failed(if memory {
            format!("The graphics card ran out of memory at \"{at}\". Close other programs that use it (a local model in llama.cpp too), or make it smaller, then run it again.")
        } else {
            format!("\"{at}\" failed: {}", crate::mcp::clip(why, 400))
        });
    }
    let mut all = Vec::new();
    for node in h["outputs"].as_object().into_iter().flatten().map(|(_, v)| v) {
        for list in node.as_object().into_iter().flatten().filter_map(|(_, v)| v.as_array()) {
            for f in list {
                if let Some(name) = f["filename"].as_str() {
                    let o = Out {
                        name: name.into(),
                        sub: f["subfolder"].as_str().unwrap_or("").into(),
                        kind: f["type"].as_str().unwrap_or("output").into(),
                    };
                    if !all.contains(&o) {
                        all.push(o);
                    }
                }
            }
        }
    }
    // Previews only count when nothing was saved.
    if all.iter().any(|o| o.kind == "output") {
        all.retain(|o| o.kind == "output");
    }
    if h["status"]["status_str"] == "error" {
        return End::Failed("ComfyUI couldn't finish it. Its own window says why.".into());
    }
    End::Done(all)
}

/// Its answer to a workflow it won't run, in a line or two.
fn refused(v: &Value, flow: &Flow) -> String {
    let mut why: Vec<String> = Vec::new();
    for (id, e) in v["node_errors"].as_object().into_iter().flatten() {
        let at = flow.get(id).map_or(id.as_str(), |n| flow::title(n));
        for one in e["errors"].as_array().into_iter().flatten().take(2) {
            let (m, d) = (one["message"].as_str().unwrap_or(""), one["details"].as_str().unwrap_or(""));
            why.push(format!("{at}: {m} ({})", crate::mcp::clip(d, 160)));
        }
    }
    if why.is_empty() {
        let e = &v["error"];
        why.push(e["message"].as_str().or(e.as_str()).unwrap_or("it gave no reason").to_string());
    }
    why.truncate(3);
    format!("ComfyUI won't run this. {}", why.join(". "))
}

struct Start {
    flow: Flow,
    task_id: Option<String>,
    path: String,
    beside: Beside,
    /// The main session asked for it, and hears how it ends.
    main: bool,
}

/// Check, upload and queue. What's wrong comes back here; the rest is
/// followed in the background.
async fn start(app: &AppHandle, core: &Arc<Core>, s: Start) -> Result<Run, String> {
    let server = Server::of(core)?;
    let info = server.info(classes(std::slice::from_ref(&s.flow))).await?;
    let (nodes, problems) = flow::look(&s.flow, Some(&info), |n| s.beside.file(n).is_some());
    if s.main {
        if let Some(n) = nodes.iter().find(|n| n.add_on || n.paid) {
            return Err(format!(
                "It's open in the Studio, not started: \"{}\" is {}, so only the user can press Run.",
                n.title,
                if n.paid { "a paid online node" } else { "an add-on node" }
            ));
        }
    }
    if !problems.is_empty() {
        return Err(sum_up(&problems));
    }
    if let Some(f) = fitting(core, &s.flow).await {
        if !f.problems.is_empty() {
            return Err(f.problems.join(" "));
        }
    }
    let mut files = BTreeMap::new();
    for n in s.flow.values() {
        for (input, v) in n["inputs"].as_object().into_iter().flatten() {
            let Some(name) = v.as_str().filter(|_| flow::reads_file(flow::class(n), input)) else { continue };
            if let Some(file) = s.beside.file(name).filter(|_| !files.contains_key(name)) {
                files.insert(name.to_string(), server.upload(&file).await?);
            }
        }
    }
    let (run_id, client) = (id()?, id()?);
    let end = Arc::new(AtomicBool::new(false));
    let hears = {
        // Before it's queued, or the first news is missed.
        let (url, client, run, end) = (server.url.clone(), client.clone(), run_id.clone(), end.clone());
        tokio::task::spawn_blocking(move || listen(&url, &client, run, end)).await.ok().flatten()
    };
    let body = json!({ "prompt": flow::to_send(&s.flow, &info, &files), "client_id": client, "prompt_id": run_id });
    let sent = server.post("/prompt", &body).await;
    let run_id = match sent {
        // An older ComfyUI gives it an id of its own.
        Ok((200, v)) => v["prompt_id"].as_str().unwrap_or(&run_id).to_string(),
        Ok((_, v)) => {
            end.store(true, Ordering::Relaxed);
            return Err(refused(&v, &s.flow));
        }
        Err(e) => {
            end.store(true, Ordering::Relaxed);
            return Err(e);
        }
    };
    let run = Run {
        id: run_id,
        task_id: s.task_id.clone(),
        path: s.path.clone(),
        state: RunState::Waiting,
        text: "Sent to ComfyUI".into(),
        done: 0.0,
        node: None,
        made: Vec::new(),
        started: agent_store::now_ms(),
        began: 0,
        ended: 0,
        slow: None,
    };
    let stop = Arc::new(AtomicBool::new(false));
    app.state::<Comfy>().put(run.clone(), stop.clone());
    let _ = app.emit("comfy-run", &run);
    let (app, core, shown) = (app.clone(), core.clone(), run.clone());
    tauri::async_runtime::spawn(async move {
        let flow = s.flow.clone();
        let mut run = shown;
        let mut heat = None;
        let ended = follow(&server, &flow, &mut run, hears, &stop, |r| {
            let mut r = r.clone();
            if r.state == RunState::Running {
                // ComfyUI is on this computer, so its card is this one's.
                r.slow = heat.get_or_insert_with(|| crate::heat::watch(end.clone())).lock().unwrap().now();
            }
            app.state::<Comfy>().set(&r);
            let _ = app.emit("comfy-run", &r);
        })
        .await;
        end.store(true, Ordering::Relaxed);
        run.ended = agent_store::now_ms();
        run.slow = heat.and_then(|h| h.lock().unwrap().after());
        finish(&app, &server, &s, &mut run, ended).await;
        app.state::<Comfy>().set(&run);
        let _ = app.emit("comfy-run", &run);
        if s.main {
            report(&app, &core, &s, &run);
        }
    });
    Ok(run)
}

/// What the files a workflow names are, when the ComfyUI folder is known.
async fn fitting(core: &Core, flow: &Flow) -> Option<Fit> {
    let (folder, flow) = (core.settings().comfy_folder, flow.clone());
    tokio::task::spawn_blocking(move || Some(fit::fit(&comfy_home::home(&folder).ok()?, &flow))).await.ok()?
}

/// A recipe as a new workflow: a seed of its own, and one of your models when
/// the one it names isn't there.
fn fresh(core: &Core, r: &Recipe) -> Result<Flow, String> {
    let mut flow = flow::parse(r.text)?;
    flow::set(&mut flow, "seed", &json!(new_seed()))?;
    if let (Some(family), Ok(h)) = (r.family, comfy_home::home(&core.settings().comfy_folder)) {
        let has: Vec<Value> = comfy_home::files(&h, "checkpoints").into_iter().map(|(n, _)| json!(n)).collect();
        let named = flow::model(&flow).is_some_and(|(n, _)| flow::same_file(&n, &has).is_some());
        if let Some(mine) = fit::yours(&h, family).filter(|_| !named) {
            flow::set(&mut flow, "model", &json!(mine))?;
        }
    }
    Ok(flow)
}

fn sum_up(problems: &[Problem]) -> String {
    let more = problems.len().saturating_sub(3);
    let mut t = problems.iter().take(3).map(|p| p.text.as_str()).collect::<Vec<_>>().join(" ");
    if more > 0 {
        t.push_str(&format!(" And {more} more."));
    }
    t
}

/// Watch one run to its end. The history is what counts; the news only says
/// how far it is.
async fn follow(
    server: &Server,
    flow: &Flow,
    run: &mut Run,
    mut hears: Option<mpsc::Receiver<News>>,
    stop: &AtomicBool,
    mut show: impl FnMut(&Run),
) -> End {
    let mut p = Progress::new(flow);
    let mut looked = Instant::now();
    let (mut silent_since, mut lost, mut stopping) = (None::<Instant>, 0, None::<Instant>);
    loop {
        tokio::time::sleep(Duration::from_millis(250)).await;
        let mut over = false;
        let before = run.text.clone();
        while let Some(got) = hears.as_ref().map(|h| h.try_recv()) {
            match got {
                Ok(News::Over) => over = true,
                Ok(n) => {
                    p.hear(n);
                    run.began();
                    p.show(run);
                }
                Err(mpsc::TryRecvError::Empty) => break,
                Err(mpsc::TryRecvError::Disconnected) => hears = None,
            }
        }
        if stop.load(Ordering::Relaxed) && stopping.is_none() {
            stopping = Some(Instant::now());
            // Out of the queue if it's waiting, interrupted if it's running.
            let _ = server.post("/queue", &json!({ "delete": [run.id] })).await;
            let _ = server.post("/interrupt", &json!({ "prompt_id": run.id })).await;
            run.text = "Stopping".into();
        }
        if stopping.is_some() {
            run.text = "Stopping".into();
        }
        if run.text != before {
            show(run);
        }
        if !over && looked.elapsed() < Duration::from_millis(900) {
            continue;
        }
        looked = Instant::now();
        let h = match server.json(&format!("/history/{}", run.id)).await {
            Ok(h) => {
                silent_since = None;
                h
            }
            Err(_) => {
                // It may be busy loading a model; gone for good is a restart.
                if silent_since.get_or_insert_with(Instant::now).elapsed() > Duration::from_secs(60) {
                    return End::Failed("ComfyUI stopped answering before it was done.".into());
                }
                continue;
            }
        };
        if let Some(h) = h.get(&run.id) {
            return ending(h, flow);
        }
        if stopping.is_some_and(|t| t.elapsed() > Duration::from_secs(20)) {
            return End::Stopped;
        }
        let Ok(q) = server.json("/queue").await else { continue };
        let is = |list: &str| q[list].as_array().into_iter().flatten().position(|j| j[1] == json!(run.id));
        let now = if is("queue_running").is_some() {
            lost = 0;
            if run.state == RunState::Waiting {
                run.began();
                Some("Starting".to_string())
            } else {
                None
            }
        } else if is("queue_pending").is_some() {
            lost = 0;
            // The list isn't in order; its first number is.
            let place = |j: &Value| j[0].as_f64().unwrap_or(0.0);
            let all: Vec<&Value> = q["queue_pending"].as_array().into_iter().flatten().collect();
            let mine = all.iter().find(|j| j[1] == json!(run.id)).map_or(0.0, |j| place(j));
            let ahead = all.iter().filter(|j| place(j) < mine).count() + q["queue_running"].as_array().map_or(0, Vec::len);
            Some(match ahead {
                0 => "Next in line".into(),
                1 => "Waiting for 1 other run".into(),
                n => format!("Waiting for {n} other runs"),
            })
        } else {
            // Between leaving the queue and entering the history.
            lost += 1;
            if lost > 5 {
                return if stopping.is_some() {
                    End::Stopped
                } else {
                    End::Failed("ComfyUI doesn't have this run any more. It may have restarted.".into())
                };
            }
            None
        };
        if let Some(text) = now.filter(|t| *t != run.text && stopping.is_none()) {
            run.text = text;
            show(run);
        }
    }
}

/// Fetch what it made and put it beside the workflow.
async fn finish(app: &AppHandle, server: &Server, s: &Start, run: &mut Run, ended: End) {
    run.node = None;
    let outs = match ended {
        End::Stopped => {
            (run.state, run.text) = (RunState::Stopped, "Stopped".into());
            return;
        }
        End::Failed(why) => {
            (run.state, run.text) = (RunState::Failed, why);
            return;
        }
        End::Done(outs) => outs,
    };
    run.text = "Fetching what it made".into();
    let picked = app.state::<Picked>();
    match fetch(server, &outs, &s.beside.full).await {
        Ok(files) => {
            for f in files {
                let path = match &s.task_id {
                    Some(_) => slashes(f.strip_prefix(&s.beside.root).unwrap_or(&f)),
                    None => picked.number(&f).to_string(),
                };
                run.made.push(Made { path, name: name_of(&f) });
            }
            run.state = RunState::Done;
            run.done = 1.0;
            run.text = match run.made.as_slice() {
                [] => "It ran, and made no file. Add a Save node to the workflow.".into(),
                [one] => format!("Made {}", one.name),
                all => format!("Made {} files", all.len()),
            };
        }
        Err(e) => (run.state, run.text) = (RunState::Failed, e),
    }
}

async fn fetch(server: &Server, outs: &[Out], from: &Path) -> Result<Vec<PathBuf>, String> {
    let mut files = Vec::new();
    for o in outs {
        let ending = o.name.rsplit_once('.').map_or(String::new(), |(_, e)| e.to_lowercase());
        if !KEPT.contains(&ending.as_str()) {
            continue;
        }
        let at = format!("/view?filename={}&subfolder={}&type={}", quote(&o.name), quote(&o.sub), quote(&o.kind));
        let (code, bytes) = server.get(&at, 300).await?;
        if code != 200 || bytes.is_empty() {
            return Err(format!("It's done, but ComfyUI wouldn't hand over {}. It's in ComfyUI's output folder.", o.name));
        }
        files.push(crate::make::beside(from, &ending, &bytes)?);
    }
    Ok(files)
}

fn report(app: &AppHandle, core: &Arc<Core>, s: &Start, run: &Run) {
    let name = s.path.as_str();
    let text = match run.state {
        RunState::Done => {
            let made: Vec<_> = run.made.iter().map(|m| m.path.as_str()).collect();
            format!(
                "[agent-rs] ComfyUI finished {name}{}. It made: {}.{} The user sees it in the Studio; look at a picture yourself only if you need to judge it.",
                run.took().map_or(String::new(), |t| format!(" in {t}")),
                if made.is_empty() { "nothing".into() } else { made.join(", ") },
                run.slow.as_ref().map_or(String::new(), |s| format!(" {s}"))
            )
        }
        RunState::Stopped => format!("[agent-rs] The user stopped the ComfyUI run of {name}."),
        _ => format!("[agent-rs] The ComfyUI run of {name} failed: {}", crate::mcp::fence(&run.text)),
    };
    if let Some(id) = &s.task_id {
        crate::mcp::tell_main_of(app, core, id, text);
    }
}

// For the main session's tools

/// What `comfy_run` may set on a recipe or a workflow.
const VALUES: [&str; 11] = [
    "prompt", "negative", "lyrics", "seconds", "width", "height", "seed", "steps", "model", "picture", "detail",
];

/// Change what the tool's `values` name. LoRAs replace the ones that are there.
fn apply(flow: &mut Flow, values: &Value) -> Result<(), String> {
    for (k, v) in values.as_object().into_iter().flatten() {
        if k == "loras" {
            for l in flow::loras(flow) {
                flow::remove_lora(flow, &l.node)?;
            }
            for l in v.as_array().into_iter().flatten() {
                let name = l["name"].as_str().or(l.as_str()).ok_or("Each LoRA needs its name.")?;
                flow::add_lora(flow, name, l["strength"].as_f64().unwrap_or(0.8))?;
            }
        } else if VALUES.contains(&k.as_str()) {
            flow::set(flow, k, v)?;
        } else {
            return Err(format!("There's no value {k}. There are: {}, loras.", VALUES.join(", ")));
        }
    }
    Ok(())
}

/// A name that can be a file's on any computer.
pub(crate) fn plain_name(name: &str, or: &str) -> String {
    let name: String = name
        .chars()
        .map(|c| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { ' ' } else { c })
        .collect();
    let name = name.trim().trim_matches('.').trim();
    crate::mcp::clip(if name.is_empty() { or } else { name }, 60)
}

fn write_new(folder: &Path, name: &str, flow: &Flow) -> Result<PathBuf, String> {
    let text = serde_json::to_string_pretty(&Value::Object(flow.clone())).map_err(|e| e.to_string())?;
    crate::make::beside(&folder.join(format!("{}.comfy.json", plain_name(name, "workflow"))), "comfy.json", text.as_bytes())
}

/// `comfy_run`: make or change a workflow, open it, start it. Returns at once.
pub fn run_for_main(app: &AppHandle, core: &Arc<Core>, task: &agent_store::Task, args: &Value) -> Result<String, String> {
    let (root, full) = match (args["path"].as_str(), args["recipe"].as_str()) {
        (Some(p), None) => {
            let (root, rel) = in_folder(&task.cwd, p)?;
            let full = root.join(&rel);
            if kind_of(&full) != Kind::Flow {
                return Err("Only a .comfy.json file runs in ComfyUI.".into());
            }
            let mut flow = read(&full)?;
            if args["values"].as_object().is_some_and(|v| !v.is_empty()) {
                apply(&mut flow, &args["values"])?;
                let text = serde_json::to_string_pretty(&Value::Object(flow)).map_err(|e| e.to_string())?;
                std::fs::write(&full, text).map_err(|e| format!("Couldn't write {p}: {e}"))?;
            }
            (root, full)
        }
        (None, Some(r)) => {
            let r = recipe(r)?;
            let mut flow = fresh(core, r)?;
            apply(&mut flow, &args["values"])?;
            let root = task.cwd.canonicalize().map_err(|e| format!("Couldn't open the folder: {e}"))?;
            let full = write_new(&root, args["name"].as_str().unwrap_or(r.id), &flow)?;
            (root, full)
        }
        _ => return Err("Give a recipe, or the path of a workflow, not both.".into()),
    };
    let path = slashes(full.strip_prefix(&root).unwrap_or(&full));
    let _ = app.emit("studio-show", json!({ "taskId": task.id, "path": path }));
    let s = Start {
        flow: read(&full)?,
        task_id: Some(task.id.clone()),
        path: path.clone(),
        beside: Beside { root, full },
        main: true,
    };
    let (app2, core2) = (app.clone(), core.clone());
    let started = wait(
        async move {
            let doubts = fitting(&core2, &s.flow).await.map(|f| f.doubts.join(" ")).filter(|d| !d.is_empty());
            start(&app2, &core2, s).await.map(|_| doubts.map_or(String::new(), |d| format!(" Tell the user: {d}")))
        },
        150,
    ).ok_or("ComfyUI is taking too long to answer.")?;
    match started {
        Ok(doubts) => Ok(format!("{path} is open in the Studio and running. A message says when it's done, so don't wait or ask again.{doubts}")),
        Err(e) => Err(format!("{path} is written and open in the Studio, but it didn't start: {e}")),
    }
}

fn read(full: &Path) -> Result<Flow, String> {
    let text = std::fs::read_to_string(full).map_err(|e| format!("Couldn't read {}: {e}", name_of(full)))?;
    flow::parse(&text)
}

// Commands

#[tauri::command]
pub async fn comfy_status(core: CoreState<'_>) -> Result<ComfyInfo, String> {
    let core = core.inner().clone();
    Ok(status(&core).await)
}

fn place(core: &CoreState<'_>, picked: &Picked, task_id: Option<&str>, path: &str) -> Result<(Beside, String), String> {
    let (root, full, shown) = find(core, picked, task_id, path)?;
    Ok((Beside { root, full }, shown))
}

/// What the page shows of a workflow as it is in the page right now.
#[tauri::command]
pub async fn comfy_look(
    core: CoreState<'_>,
    picked: State<'_, Picked>,
    task_id: Option<String>,
    path: String,
    text: String,
) -> Result<Look, String> {
    let flow = flow::parse(&text)?;
    let (beside, _) = place(&core, &picked, task_id.as_deref(), &path)?;
    let server = Server::of(&core);
    let mut out = look(server, &flow, &beside).await;
    if !out.running && out.takes_lora {
        // Yours can be chosen before it's up.
        let folder = core.settings().comfy_folder;
        let all = tauri::async_runtime::spawn_blocking(move || comfy_home::home(&folder).map(|h| comfy_home::models(&h, &["loras"])));
        out.lora_files = all.await.ok().and_then(Result::ok).and_then(|mut m| m.remove("loras")).unwrap_or_default();
    }
    Ok(out)
}

/// Which model and LoRA files go with this workflow. Nothing when Settings
/// doesn't say where ComfyUI is.
#[tauri::command]
pub async fn comfy_fit(core: CoreState<'_>, text: String) -> Result<Option<Fit>, String> {
    let flow = flow::parse(&text)?;
    let core = core.inner().clone();
    Ok(fitting(&core, &flow).await)
}

#[tauri::command]
pub async fn comfy_run(
    app: AppHandle,
    core: CoreState<'_>,
    picked: State<'_, Picked>,
    task_id: Option<String>,
    path: String,
    text: String,
) -> Result<Run, String> {
    let (beside, shown) = place(&core, &picked, task_id.as_deref(), &path)?;
    let core = core.inner().clone();
    let s = Start { flow: flow::parse(&text)?, task_id, path: shown, beside, main: false };
    start(&app, &core, s).await
}

#[tauri::command]
pub fn comfy_stop(comfy: State<'_, Comfy>, id: String) {
    if let Some(j) = comfy.0.lock().unwrap().get(&id) {
        j.stop.store(true, Ordering::Relaxed);
    }
}

/// The runs of one workflow, newest first.
#[tauri::command]
pub fn comfy_runs(comfy: State<'_, Comfy>, task_id: Option<String>, path: String) -> Vec<Run> {
    let mut out: Vec<Run> = comfy
        .0
        .lock()
        .unwrap()
        .values()
        .map(|j| j.run.clone())
        .filter(|r| r.task_id == task_id && r.path == path)
        .collect();
    out.sort_by_key(|r| std::cmp::Reverse(r.started));
    out
}

/// Add or take off a LoRA: the links around it have to move with it.
#[tauri::command]
pub fn comfy_lora(text: String, add: Option<String>, remove: Option<String>) -> Result<String, String> {
    let mut f = flow::parse(&text)?;
    if let Some(name) = add {
        flow::add_lora(&mut f, &name, 0.8)?;
    }
    if let Some(node) = remove {
        flow::remove_lora(&mut f, &node)?;
    }
    serde_json::to_string_pretty(&Value::Object(f)).map_err(|e| e.to_string())
}

/// Write a recipe into a session's folder and say what it's called there.
/// Off the main thread: it may look through a drive for your model.
#[tauri::command(async)]
pub fn comfy_new(
    core: CoreState<'_>,
    task_id: String,
    recipe: String,
    picture: Option<PathBuf>,
    pasted: Option<Pasted>,
    words: Option<String>,
) -> Result<String, String> {
    let r = self::recipe(&recipe)?;
    let mut flow = fresh(&core, r)?;
    let root = core.task(&task_id)?.cwd.canonicalize().map_err(|e| format!("Couldn't open the folder: {e}"))?;
    if let Some(from) = picture {
        flow::set(&mut flow, "picture", &json!(name_of(&bring(&from, &root)?)))?;
    } else if let Some(p) = pasted {
        flow::set(&mut flow, "picture", &json!(name_of(&p.keep(&root)?)))?;
    }
    if let Some(words) = words.as_deref().map(str::trim).filter(|w| !w.is_empty()) {
        flow::set(&mut flow, "prompt", &json!(words))?;
    }
    let full = write_new(&root, r.name, &flow)?;
    Ok(slashes(full.strip_prefix(&root).unwrap_or(&full)))
}

/// A picture from the message box, which has no file yet.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pasted {
    media_type: String,
    /// Base64.
    data: String,
}

impl Pasted {
    fn keep(&self, root: &Path) -> Result<PathBuf, String> {
        use base64::Engine;
        let ending = match self.media_type.as_str() {
            "image/png" => "png",
            "image/jpeg" => "jpg",
            "image/webp" => "webp",
            _ => return Err("That picture is of a kind ComfyUI can't read.".into()),
        };
        let bytes = base64::engine::general_purpose::STANDARD.decode(&self.data).map_err(|e| format!("Couldn't read the picture: {e}"))?;
        crate::make::beside(&root.join(format!("photo.{ending}")), ending, &bytes)
    }
}

/// Copy a picture or sound the user chose beside a workflow. Returns its name.
#[tauri::command]
pub fn comfy_bring(
    core: CoreState<'_>,
    picked: State<'_, Picked>,
    task_id: Option<String>,
    path: String,
    from: PathBuf,
) -> Result<String, String> {
    let (_, full, _) = find(&core, &picked, task_id.as_deref(), &path)?;
    let dir = full.parent().ok_or("That file has no folder.")?;
    Ok(name_of(&bring(&from, dir)?))
}

fn bring(from: &Path, into: &Path) -> Result<PathBuf, String> {
    if !matches!(kind_of(from), Kind::Image | Kind::Audio) {
        return Err("Choose a picture or a sound.".into());
    }
    if from.canonicalize().ok().and_then(|f| Some(f.parent()? == into.canonicalize().ok()?)) == Some(true) {
        return Ok(from.to_path_buf());
    }
    let bytes = std::fs::read(from).map_err(|e| format!("Couldn't read {}: {e}", name_of(from)))?;
    let ending = from.extension().and_then(|e| e.to_str()).unwrap_or("png").to_lowercase();
    // The same picture chosen again is the same file.
    let there = into.join(name_of(from));
    if std::fs::read(&there).is_ok_and(|b| b == bytes) {
        return Ok(there);
    }
    crate::make::beside(&there, &ending, &bytes)
}

/// Open ComfyUI's own page, or a model's download page, in the browser.
#[tauri::command]
pub fn comfy_open(app: AppHandle, core: CoreState<'_>, url: Option<String>) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let to = match url {
        None => address(&core.settings().comfy_url)?,
        Some(u) if u == "https://acemusic.ai" || u.starts_with("https://huggingface.co/") => u,
        Some(_) => return Err("That link doesn't open from here.".into()),
    };
    app.opener().open_url(to, None::<&str>).map_err(|e| format!("Couldn't open the browser: {e}"))
}

/// Start the ComfyUI in the folder from Settings. Only ever on the user's press.
#[tauri::command]
pub async fn comfy_start(core: CoreState<'_>) -> Result<(), String> {
    let s = core.settings();
    let url = address(&s.comfy_url)?;
    tauri::async_runtime::spawn_blocking(move || comfy_home::start(&s.comfy_folder, &url)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn comfy_quit() -> Result<(), String> {
    comfy_home::quit()
}

/// Where a model file of this kind goes. With `open`, also shows that folder.
#[tauri::command]
pub fn comfy_folder(app: AppHandle, core: CoreState<'_>, kind: String, open: bool) -> Result<String, String> {
    use tauri_plugin_opener::OpenerExt;
    let home = comfy_home::home(&core.settings().comfy_folder)?;
    let dir = comfy_home::goes_in(&home, &kind).ok_or("That isn't a models folder.")?;
    if open {
        let there = dir.ancestors().find(|d| d.is_dir()).unwrap_or(&home.comfy);
        app.opener().open_path(there.to_string_lossy(), None::<&str>).map_err(|e| format!("Couldn't open the folder: {e}"))?;
    }
    Ok(dir.display().to_string())
}

#[cfg(test)]
#[path = "comfy_tests.rs"]
mod tests;
