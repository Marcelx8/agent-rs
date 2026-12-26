//! Built-in voice: Kokoro (reading aloud) and Whisper (the mic) run inside the
//! app through sherpa-onnx, so there's nothing else to install or start.
//!
//! The models aren't in the installer. Each one is downloaded once, on the
//! user's say-so, from sherpa-onnx's GitHub releases, checked against a pinned
//! SHA-256 and unpacked under the app's local data folder. A model is loaded on
//! first use (or warmed when the mic starts), stays loaded while it's in use,
//! and is let go after a quiet spell so it isn't holding memory all day.

use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

use sherpa_rs::tts::{CommonTtsConfig, KokoroTts, KokoroTtsConfig};
use sherpa_rs::whisper::{WhisperConfig, WhisperRecognizer};
use sherpa_rs::OnnxConfig;

// ---- The models ----

#[derive(Debug)]
pub struct Model {
    pub id: &'static str,
    /// Shown in Settings.
    pub title: &'static str,
    url: &'static str,
    sha256: &'static str,
    /// The download's size, for the button and the progress bar.
    pub bytes: u64,
    /// The folder at the top of the archive.
    top: &'static str,
    /// Files in the archive that aren't needed (test clips, full-size copies).
    skip: &'static [&'static str],
}

const RELEASES: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download";

pub const KOKORO: Model = Model {
    id: "kokoro",
    title: "Kokoro voices",
    // The full-precision model: the int8 one is under half the size but its
    // quantization adds an audible high-frequency grit to the voice.
    url: "tts-models/kokoro-multi-lang-v1_0.tar.bz2",
    sha256: "60703707bc05ccd48d60e1eb723f38b07d6e474795a0b6a588d7220400e0f7a4",
    bytes: 349_886_476,
    top: "kokoro-multi-lang-v1_0",
    skip: &["README.md", "dict/generate_user_dict.py"],
};

pub const WHISPER_EN: Model = Model {
    id: "whisper-base.en",
    title: "Whisper, English",
    url: "asr-models/sherpa-onnx-whisper-base.en.tar.bz2",
    sha256: "475bc7052ce299c007f6d5d5407ba8601f819a2867f6eecee510ed17df581542",
    bytes: 208_576_005,
    top: "sherpa-onnx-whisper-base.en",
    skip: &["test_wavs/", "base.en-encoder.onnx", "base.en-decoder.onnx"],
};

pub const WHISPER_MULTI: Model = Model {
    id: "whisper-base",
    title: "Whisper, any language",
    url: "asr-models/sherpa-onnx-whisper-base.tar.bz2",
    sha256: "911b2083efd7c0dca2ac3b358b75222660dc09fb716d64fbfc417ba6c99ff3de",
    bytes: 207_557_382,
    top: "sherpa-onnx-whisper-base",
    skip: &["test_wavs/", "base-encoder.onnx", "base-decoder.onnx"],
};

/// Larger English models, for when the base one mishears (accents, short
/// clips). Same file layout; only the int8 files are kept.
pub const WHISPER_SMALL_EN: Model = Model {
    id: "whisper-small.en",
    title: "Whisper small, English",
    url: "asr-models/sherpa-onnx-whisper-small.en.tar.bz2",
    sha256: SMALL_EN_SHA256,
    bytes: 635_693_775,
    top: "sherpa-onnx-whisper-small.en",
    skip: &[
        "test_wavs/",
        "small.en-encoder.onnx",
        "small.en-decoder.onnx",
    ],
};

pub const WHISPER_DISTIL_SMALL_EN: Model = Model {
    id: "whisper-distil-small.en",
    title: "Whisper distil-small, English",
    url: "asr-models/sherpa-onnx-whisper-distil-small.en.tar.bz2",
    sha256: DISTIL_SMALL_EN_SHA256,
    bytes: 453_710_017,
    top: "sherpa-onnx-whisper-distil-small.en",
    skip: &[
        "test_wavs/",
        "distil-small.en-encoder.onnx",
        "distil-small.en-decoder.onnx",
    ],
};

/// Fingerprints of the two archives above (SHA-256 of the release files): a
/// download is only kept if it matches.
const SMALL_EN_SHA256: &str = "0cdba2b8aaab69e04847f3427cc9709574112e67913a1a84b7fec3a8729faa9a";
const DISTIL_SMALL_EN_SHA256: &str =
    "1483a4ddd62ea2e892a366262740f4dd5e24fc6effecbdf277c5b2d34600f7f1";

/// Silero's speech detector, for voice commands: it tells a voice from a
/// noise, so a cough or the TV doesn't become a command. One small file.
pub const SILERO: Model = Model {
    id: "silero-vad",
    title: "Speech detector",
    url: "asr-models/silero_vad.onnx",
    sha256: "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6",
    bytes: 643_854,
    top: "",
    skip: &[],
};

/// Whisper large-v3-turbo for whisper.cpp (8-bit), the most accurate model,
/// run on an NVIDIA card in builds with the `gpu-whisper` feature. One file,
/// from whisper.cpp's own model page.
pub const WHISPER_TURBO: Model = Model {
    id: "whisper-large-v3-turbo",
    title: "Whisper large-v3-turbo (graphics card)",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q8_0.bin",
    sha256: "317eb69c11673c9de1e1f0d459b253999804ec71ac4c23c17ecf5fbe24e259a1",
    bytes: 874_188_075,
    top: "",
    skip: &[],
};

/// The wake-word spotter's model (sherpa-onnx's 3.3 MB English keyword
/// spotter). It listens for the wake phrase in the sound itself, so waking
/// doesn't depend on how Whisper types it.
pub const KWS_EN: Model = Model {
    id: "kws-gigaspeech",
    title: "Wake-word spotter",
    url: "kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2",
    sha256: KWS_SHA256,
    bytes: KWS_BYTES,
    top: "sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01",
    skip: &[
        "test_wavs/",
        "README.md",
        "configuration.json",
        "keywords.txt",
        "keywords_raw.txt",
        "encoder-epoch-12-avg-2-chunk-16-left-64.onnx",
        "decoder-epoch-12-avg-2-chunk-16-left-64.onnx",
        "joiner-epoch-12-avg-2-chunk-16-left-64.onnx",
    ],
};

/// The spotter archive's fingerprint and size (SHA-256 of the release file).
const KWS_SHA256: &str = "f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a";
const KWS_BYTES: u64 = 17_626_723;

/// The int8 Kokoro that builds before Dec 15 downloaded. Still a working
/// voice, so it's used until the full model is downloaded, not thrown away.
const KOKORO_INT8_SHA256: &str = "72c347230107ef8a31098ec4d468a605244beef5f1ed00db97efa13518800653";

pub const MODELS: [&Model; 8] = [
    &KOKORO,
    &WHISPER_EN,
    &WHISPER_SMALL_EN,
    &WHISPER_DISTIL_SMALL_EN,
    &WHISPER_TURBO,
    &WHISPER_MULTI,
    &SILERO,
    &KWS_EN,
];

impl Model {
    /// Whether this build can download it: only a download that matches a
    /// recorded fingerprint is kept.
    pub fn available(&self) -> bool {
        !self.sha256.is_empty() && self.bytes > 0
    }

    /// Whether this build can run it at all: the turbo model needs
    /// whisper.cpp in the build.
    pub fn runs_here(&self) -> bool {
        self.id != WHISPER_TURBO.id || crate::gpu_whisper::BUILT
    }

    /// The address it's downloaded from.
    fn address(&self) -> String {
        if self.url.starts_with("https://") {
            self.url.to_string()
        } else {
            format!("{RELEASES}/{}", self.url)
        }
    }
}

pub fn model(id: &str) -> Option<&'static Model> {
    MODELS.iter().copied().find(|m| m.id == id)
}

/// What Whisper is set to use, as one string the engine keys on: the
/// language setting, and for English the model size ("en", "en|small").
/// "best" (the default) is the most accurate English model downloaded.
pub fn speech(v: &agent_store::VoiceSettings) -> String {
    let lang = v.whisper_language.trim();
    let size = match v.whisper_size.trim() {
        "best" => best_english(),
        "" => "base",
        s => s,
    };
    match (lang, size) {
        // Turbo knows every language; without it (no card, not downloaded,
        // or a build without whisper.cpp) the best English model that's
        // here is used, or the base one for other languages.
        (_, "turbo") if turbo_ready() => {
            format!("{}|turbo", if lang.is_empty() { "en" } else { lang })
        }
        ("" | "en", "small" | "distil-small") => format!("en|{size}"),
        ("" | "en", "turbo") => format!("en|{}", best_english()),
        _ => lang.to_string(),
    }
}

/// Whether the turbo model can be used: built in, an NVIDIA card is there
/// (in a GPU build), and it's downloaded.
fn turbo_ready() -> bool {
    crate::gpu_whisper::BUILT
        && (!crate::gpu_whisper::GPU || nvidia_card())
        && MODELS_DIR.get().is_some_and(|dir| {
            fs::read_to_string(dir.join(WHISPER_TURBO.id).join(".complete"))
                .is_ok_and(|s| s.trim() == WHISPER_TURBO.sha256)
        })
}

/// Whether the NVIDIA driver is installed: without it the graphics-card
/// Whisper can't run, so the base model is used instead.
pub fn nvidia_card() -> bool {
    if cfg!(windows) {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
        Path::new(&root)
            .join("System32")
            .join("nvcuda.dll")
            .exists()
    } else {
        Path::new("/dev/nvidia0").exists()
    }
}

/// Where the models live, set when the engine starts.
static MODELS_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// The most accurate English model that's downloaded: small, then
/// distil-small, then base.
fn best_english() -> &'static str {
    let Some(dir) = MODELS_DIR.get() else {
        return "base";
    };
    let ready = |m: &Model| {
        m.available()
            && fs::read_to_string(dir.join(m.id).join(".complete"))
                .is_ok_and(|s| s.trim() == m.sha256)
    };
    if turbo_ready() {
        "turbo"
    } else if ready(&WHISPER_SMALL_EN) {
        "small"
    } else if ready(&WHISPER_DISTIL_SMALL_EN) {
        "distil-small"
    } else {
        "base"
    }
}

/// The language part of a `speech` string.
fn language_of(setting: &str) -> &str {
    setting.split('|').next().unwrap_or("").trim()
}

/// The Whisper model for a `speech` string: English uses an English-only
/// model (base unless a larger one is chosen); anything else (or "auto") the
/// one for any language.
pub fn whisper_for(setting: &str) -> &'static Model {
    let mut parts = setting.split('|');
    let lang = parts.next().unwrap_or("").trim();
    let size = parts.next().unwrap_or("").trim();
    match (lang, size) {
        (_, "turbo") => &WHISPER_TURBO,
        ("" | "en", "small") => &WHISPER_SMALL_EN,
        ("" | "en", "distil-small") => &WHISPER_DISTIL_SMALL_EN,
        ("" | "en", _) => &WHISPER_EN,
        _ => &WHISPER_MULTI,
    }
}

/// Kokoro v1.0's speakers, in the order of its voices file.
pub const KOKORO_SPEAKERS: [&str; 54] = [
    "af_alloy",
    "af_aoede",
    "af_bella",
    "af_heart",
    "af_jessica",
    "af_kore",
    "af_nicole",
    "af_nova",
    "af_river",
    "af_sarah",
    "af_sky",
    "am_adam",
    "am_echo",
    "am_eric",
    "am_fenrir",
    "am_liam",
    "am_michael",
    "am_onyx",
    "am_puck",
    "am_santa",
    "bf_alice",
    "bf_emma",
    "bf_isabella",
    "bf_lily",
    "bm_daniel",
    "bm_fable",
    "bm_george",
    "bm_lewis",
    "ef_dora",
    "em_alex",
    "ff_siwis",
    "hf_alpha",
    "hf_beta",
    "hm_omega",
    "hm_psi",
    "if_sara",
    "im_nicola",
    "jf_alpha",
    "jf_gongitsune",
    "jf_nezumi",
    "jf_tebukuro",
    "jm_kumo",
    "pf_dora",
    "pm_alex",
    "pm_santa",
    "zf_xiaobei",
    "zf_xiaoni",
    "zf_xiaoxiao",
    "zf_xiaoyi",
    "zm_yunjian",
    "zm_yunxi",
    "zm_yunxia",
    "zm_yunyang",
    "em_santa",
];

/// The English voices, the ones the blend offers.
pub fn english_voices() -> Vec<String> {
    KOKORO_SPEAKERS
        .iter()
        .filter(|v| {
            ["af_", "am_", "bf_", "bm_"]
                .iter()
                .any(|p| v.starts_with(p))
        })
        .map(|v| v.to_string())
        .collect()
}

/// One speaker's style in the voices file: 510 rows of 256 floats.
const STYLE_FLOATS: usize = 510 * 256;

// ---- State ----

struct Loaded<T> {
    inner: T,
    /// What it was built from: the voice recipe, or the model id.
    key: String,
    last_used: Instant,
}

struct Kokoro {
    tts: KokoroTts,
    sid: i32,
}

pub struct Engine {
    dir: PathBuf,
    kokoro: Mutex<Option<Loaded<Kokoro>>>,
    whisper: Mutex<Option<Loaded<WhisperRecognizer>>>,
    /// Whisper turbo through whisper.cpp, in builds that have it.
    #[cfg(feature = "whisper-cpp")]
    turbo: Mutex<Option<Loaded<crate::gpu_whisper::Turbo>>>,
    /// What turbo is primed with: the wake words and app names.
    hints: Mutex<String>,
    /// Downloads under way, each with its cancel flag.
    downloads: Mutex<HashMap<&'static str, Arc<AtomicBool>>>,
}

/// After this long unused, a loaded model is let go.
const IDLE: Duration = Duration::from_secs(15 * 60);

/// What a reply or mic press needs when a model isn't downloaded yet. The page
/// turns this into a Download button.
pub fn need(m: &Model) -> String {
    format!(
        "need-model:{}:{} needs a one-time {} MB download.",
        m.id,
        m.title,
        m.bytes.div_ceil(1_000_000)
    )
}

fn threads() -> i32 {
    std::thread::available_parallelism()
        .map(|n| n.get().clamp(1, 4) as i32)
        .unwrap_or(2)
}

impl Engine {
    pub fn new(dir: PathBuf) -> Arc<Engine> {
        let _ = MODELS_DIR.set(dir.clone());
        let engine = Arc::new(Engine {
            dir,
            kokoro: Mutex::new(None),
            whisper: Mutex::new(None),
            #[cfg(feature = "whisper-cpp")]
            turbo: Mutex::new(None),
            hints: Mutex::new(String::new()),
            downloads: Mutex::new(HashMap::new()),
        });
        // Let go of models nobody has used for a while.
        let weak = Arc::downgrade(&engine);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(60));
            let Some(e) = weak.upgrade() else { return };
            e.drop_idle(IDLE);
        });
        engine
    }

    fn drop_idle(&self, after: Duration) {
        if let Ok(mut k) = self.kokoro.try_lock() {
            if k.as_ref().is_some_and(|l| l.last_used.elapsed() > after) {
                *k = None;
            }
        }
        if let Ok(mut w) = self.whisper.try_lock() {
            if w.as_ref().is_some_and(|l| l.last_used.elapsed() > after) {
                *w = None;
            }
        }
        #[cfg(feature = "whisper-cpp")]
        if let Ok(mut t) = self.turbo.try_lock() {
            if t.as_ref().is_some_and(|l| l.last_used.elapsed() > after) {
                *t = None;
            }
        }
    }

    /// What the turbo model is primed with (see `gpu_whisper::prompt`).
    pub fn set_hints(&self, hints: String) {
        if let Ok(mut h) = self.hints.lock() {
            *h = hints;
        }
    }

    fn model_dir(&self, m: &Model) -> PathBuf {
        self.dir.join(m.id)
    }

    /// The fingerprint `.complete` holds: what was unpacked into the folder.
    fn fingerprint(&self, m: &Model) -> Option<String> {
        fs::read_to_string(self.model_dir(m).join(".complete"))
            .ok()
            .map(|s| s.trim().to_string())
    }

    /// Ready to use: the current download, or the older int8 Kokoro, which
    /// still works and is kept until the full model replaces it.
    pub fn installed(&self, m: &Model) -> bool {
        match self.fingerprint(m) {
            Some(sum) if m.available() && sum == m.sha256 => true,
            Some(sum) => {
                m.id == KOKORO.id
                    && sum == KOKORO_INT8_SHA256
                    && self.model_dir(m).join("model.int8.onnx").exists()
            }
            None => false,
        }
    }

    /// Installed, but an older download than the current one.
    pub fn outdated(&self, m: &Model) -> bool {
        self.installed(m) && self.fingerprint(m).as_deref() != Some(m.sha256)
    }

    /// What Settings says under a model: why it needs a download, or that a
    /// better one is waiting. None when there's nothing to say.
    pub fn note(&self, m: &Model) -> Option<String> {
        let dir = self.model_dir(m);
        if self.outdated(m) {
            return Some("You have the older, smaller Kokoro, which can sound gritty. It keeps working; download the full model for clearer voices.".into());
        }
        if self.installed(m) || self.downloading(m) {
            return None;
        }
        if self.dir.join(format!("{}.unpacking", m.id)).exists()
            || self.dir.join(format!("{}.tar.bz2.part", m.id)).exists()
        {
            return Some("An earlier download didn't finish.".into());
        }
        match self.fingerprint(m) {
            Some(_) => Some("A different version is in its folder, so this one is needed.".into()),
            None if dir.exists() => {
                Some("Its folder is here but incomplete, so it needs downloading again.".into())
            }
            None => None,
        }
    }

    /// Where the models live, for Settings.
    pub fn folder(&self) -> &Path {
        &self.dir
    }

    /// The Kokoro model file in the folder: the full one, or the older int8.
    fn kokoro_file(dir: &Path) -> PathBuf {
        let full = dir.join("model.onnx");
        if full.exists() {
            full
        } else {
            dir.join("model.int8.onnx")
        }
    }

    pub fn downloading(&self, m: &Model) -> bool {
        self.downloads.lock().unwrap().contains_key(m.id)
    }

    pub fn kokoro_loaded(&self) -> bool {
        self.kokoro.lock().map(|k| k.is_some()).unwrap_or(true)
    }

    pub fn whisper_loaded(&self, m: &Model) -> bool {
        if m.id == WHISPER_TURBO.id {
            #[cfg(feature = "whisper-cpp")]
            return self.turbo.lock().map(|t| t.is_some()).unwrap_or(true);
            #[cfg(not(feature = "whisper-cpp"))]
            return false;
        }
        self.whisper
            .lock()
            .map(|w| {
                w.as_ref()
                    .is_some_and(|l| l.key.split(':').next() == Some(m.id))
            })
            .unwrap_or(true)
    }

    // ---- Reading aloud ----

    /// One piece of text as WAV bytes. Blocking: run it off the async runtime.
    pub fn speak(&self, text: &str, parts: &[(String, u8)], speed: f32) -> Result<Vec<u8>, String> {
        if !self.installed(&KOKORO) {
            return Err(need(&KOKORO));
        }
        let parts = valid_parts(parts);
        let key = recipe(&parts);
        let mut slot = self
            .kokoro
            .lock()
            .map_err(|_| "Voice is busy.".to_string())?;
        if slot.as_ref().map(|l| l.key != key).unwrap_or(true) {
            // Free the old voice first: two copies of the model at once is
            // memory for nothing.
            *slot = None;
            let k = self.load_kokoro(&parts)?;
            *slot = Some(Loaded {
                inner: k,
                key,
                last_used: Instant::now(),
            });
        }
        let l = slot.as_mut().expect("loaded above");
        l.last_used = Instant::now();
        let audio = l
            .inner
            .tts
            .create(text, l.inner.sid, speed.clamp(0.5, 2.0))
            .map_err(|e| format!("Kokoro couldn't read that: {e}"))?;
        Ok(wav(&audio.samples, audio.sample_rate))
    }

    fn load_kokoro(&self, parts: &[(usize, u8)]) -> Result<Kokoro, String> {
        let dir = self.model_dir(&KOKORO);
        // sherpa-onnx ends the whole process on a missing file, so check first.
        let data = dir.join("espeak-ng-data");
        let model_file = Self::kokoro_file(&dir);
        for f in [
            model_file.clone(),
            dir.join("voices.bin"),
            dir.join("tokens.txt"),
            dir.join("lexicon-us-en.txt"),
            dir.join("lexicon-gb-en.txt"),
            dir.join("dict/jieba.dict.utf8"),
            dir.join("dict/hmm_model.utf8"),
            dir.join("dict/user.dict.utf8"),
            dir.join("dict/idf.utf8"),
            dir.join("dict/stop_words.utf8"),
            data.join("phontab"),
            data.join("phonindex"),
            data.join("phondata"),
            data.join("intonations"),
        ] {
            if !f.exists() {
                let _ = fs::remove_file(dir.join(".complete"));
                return Err(format!(
                    "The Kokoro download is incomplete ({} is missing). Download it again in Settings > Voice.",
                    f.file_name().unwrap_or_default().to_string_lossy()
                ));
            }
        }
        let (voices, sid) = match parts {
            [(one, _)] => (dir.join("voices.bin"), *one as i32),
            many => (self.blend_file(many)?, 0),
        };
        // British voices read better with the British word list.
        let british: u32 = many_weight(parts, "b");
        let american: u32 = many_weight(parts, "a");
        let lexicon = if british > american {
            "lexicon-gb-en.txt"
        } else {
            "lexicon-us-en.txt"
        };
        let s = |p: PathBuf| p.to_string_lossy().into_owned();
        let tts = KokoroTts::new(KokoroTtsConfig {
            model: s(model_file),
            voices: s(voices),
            tokens: s(dir.join("tokens.txt")),
            data_dir: s(data),
            dict_dir: s(dir.join("dict")),
            lexicon: s(dir.join(lexicon)),
            length_scale: 1.0,
            onnx_config: OnnxConfig {
                provider: "cpu".into(),
                debug: false,
                num_threads: threads(),
            },
            common_config: CommonTtsConfig {
                max_num_sentences: 1,
                silence_scale: 0.2,
                ..Default::default()
            },
            lang: String::new(),
        });
        Ok(Kokoro { tts, sid })
    }

    /// A copy of the voices file with the blend in the first speaker's place.
    /// Kokoro checks the file's size against its speaker count, so the copy
    /// keeps every speaker and swaps only the first.
    fn blend_file(&self, parts: &[(usize, u8)]) -> Result<PathBuf, String> {
        let dir = self.model_dir(&KOKORO);
        let name = format!(
            "blend-{}.bin",
            parts
                .iter()
                .map(|(i, w)| format!("{i}x{w}"))
                .collect::<Vec<_>>()
                .join("-")
        );
        let out = dir.join("blends").join(&name);
        if out.exists() {
            return Ok(out);
        }
        let bytes = fs::read(dir.join("voices.bin")).map_err(|e| e.to_string())?;
        let floats = bytes.len() / 4;
        if bytes.len() % 4 != 0 || floats % STYLE_FLOATS != 0 {
            return Err("Kokoro's voices file isn't the expected size.".into());
        }
        let speakers = floats / STYLE_FLOATS;
        let blended = blend_styles(&bytes, speakers, parts)?;
        let mut copy = bytes;
        copy[..blended.len()].copy_from_slice(&blended);
        let blends = dir.join("blends");
        fs::create_dir_all(&blends).map_err(|e| e.to_string())?;
        // Keep a handful of recent blends; each is the size of the voices file.
        if let Ok(rd) = fs::read_dir(&blends) {
            let mut old: Vec<_> = rd
                .flatten()
                .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
                .collect();
            old.sort();
            while old.len() >= 4 {
                let _ = fs::remove_file(old.remove(0).1);
            }
        }
        let tmp = blends.join(format!("{name}.part"));
        fs::write(&tmp, &copy).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &out).map_err(|e| e.to_string())?;
        Ok(out)
    }

    // ---- The mic ----

    /// Load Whisper ahead of time, so it's ready when the recording ends.
    pub fn warm_whisper(&self, m: &'static Model, language: &str) -> Result<(), String> {
        if !self.installed(m) {
            return Err(need(m));
        }
        if m.id == WHISPER_TURBO.id {
            return self.warm_turbo();
        }
        let key = format!("{}:{}", m.id, language.trim());
        let mut slot = self
            .whisper
            .lock()
            .map_err(|_| "The mic is busy.".to_string())?;
        if slot.as_ref().map(|l| l.key != key).unwrap_or(true) {
            *slot = None;
            *slot = Some(Loaded {
                inner: self.load_whisper(m, language)?,
                key,
                last_used: Instant::now(),
            });
        }
        Ok(())
    }

    pub fn warm_kokoro(&self, parts: &[(String, u8)]) -> Result<(), String> {
        if !self.installed(&KOKORO) {
            return Err(need(&KOKORO));
        }
        let parts = valid_parts(parts);
        let key = recipe(&parts);
        let mut slot = self
            .kokoro
            .lock()
            .map_err(|_| "Voice is busy.".to_string())?;
        if slot.as_ref().map(|l| l.key != key).unwrap_or(true) {
            *slot = None;
            *slot = Some(Loaded {
                inner: self.load_kokoro(&parts)?,
                key,
                last_used: Instant::now(),
            });
        } else if let Some(l) = slot.as_mut() {
            // Warming a loaded voice keeps it loaded (the companion does this
            // while it's on, so an answer never waits for the voice to load).
            l.last_used = Instant::now();
        }
        Ok(())
    }

    /// Load the turbo model, if this build has whisper.cpp.
    fn warm_turbo(&self) -> Result<(), String> {
        #[cfg(feature = "whisper-cpp")]
        {
            let mut slot = self
                .turbo
                .lock()
                .map_err(|_| "The mic is busy.".to_string())?;
            match slot.as_mut() {
                Some(l) => l.last_used = Instant::now(),
                None => {
                    let file = self.model_dir(&WHISPER_TURBO).join(turbo_file());
                    if !file.exists() {
                        let _ = fs::remove_file(self.model_dir(&WHISPER_TURBO).join(".complete"));
                        return Err("The Whisper turbo download is incomplete. Download it again in Settings > Voice.".into());
                    }
                    *slot = Some(Loaded {
                        inner: crate::gpu_whisper::Turbo::load(&file)?,
                        key: WHISPER_TURBO.id.into(),
                        last_used: Instant::now(),
                    });
                }
            }
            Ok(())
        }
        #[cfg(not(feature = "whisper-cpp"))]
        Err("This build doesn't include Whisper turbo.".into())
    }

    /// Speech typed out by the turbo model, primed with the hints.
    #[cfg(feature = "whisper-cpp")]
    fn transcribe_turbo(&self, samples: &[f32], language: &str) -> Result<String, String> {
        self.warm_turbo()?;
        let hints = self.hints.lock().map(|h| h.clone()).unwrap_or_default();
        let lang = match language_of(language) {
            "auto" => "",
            "" => "en",
            l => l,
        };
        let mut slot = self
            .turbo
            .lock()
            .map_err(|_| "The mic is busy.".to_string())?;
        let l = slot.as_mut().ok_or("Whisper turbo didn't load.")?;
        let mut text = Vec::new();
        for piece in pieces(samples, 16_000) {
            let t = l.inner.transcribe(piece, lang, &hints, threads())?;
            if !t.is_empty() {
                text.push(t);
            }
        }
        l.last_used = Instant::now();
        Ok(text.join(" "))
    }

    fn load_whisper(&self, m: &Model, language: &str) -> Result<WhisperRecognizer, String> {
        let dir = self.model_dir(m);
        let stem = m.top.trim_start_matches("sherpa-onnx-whisper-");
        let encoder = dir.join(format!("{stem}-encoder.int8.onnx"));
        let decoder = dir.join(format!("{stem}-decoder.int8.onnx"));
        let tokens = dir.join(format!("{stem}-tokens.txt"));
        for f in [&encoder, &decoder, &tokens] {
            if !f.exists() {
                let _ = fs::remove_file(dir.join(".complete"));
                return Err(
                    "The Whisper download is incomplete. Download it again in Settings > Voice."
                        .into(),
                );
            }
        }
        let lang = match language_of(language) {
            "auto" => "",
            l => l,
        };
        let s = |p: &PathBuf| p.to_string_lossy().into_owned();
        WhisperRecognizer::new(WhisperConfig {
            encoder: s(&encoder),
            decoder: s(&decoder),
            tokens: s(&tokens),
            // The English-only model takes no language.
            language: if m.top.ends_with(".en") {
                String::new()
            } else {
                lang.to_string()
            },
            provider: Some("cpu".into()),
            num_threads: Some(threads()),
            ..Default::default()
        })
        .map_err(|e| format!("Whisper didn't start: {e}"))
    }

    /// A WAV recording typed out. Blocking: run it off the async runtime.
    pub fn transcribe(&self, wav_bytes: &[u8], language: &str) -> Result<String, String> {
        let (rate, samples) = read_wav(wav_bytes)?;
        self.transcribe_pcm(&to_16k(&samples, rate), language)
    }

    /// The wake-word spotter's folder, once downloaded.
    pub fn spotter_dir(&self) -> Option<PathBuf> {
        self.installed(&KWS_EN).then(|| self.model_dir(&KWS_EN))
    }

    /// The speech detector's model file, once downloaded.
    pub fn vad_model(&self) -> Result<PathBuf, String> {
        if !self.installed(&SILERO) {
            return Err(need(&SILERO));
        }
        Ok(self.model_dir(&SILERO).join("silero_vad.onnx"))
    }

    /// 16 kHz mono samples typed out. Blocking.
    pub fn transcribe_pcm(&self, samples: &[f32], language: &str) -> Result<String, String> {
        // Whisper often hears nothing in a clip under a second, so one short
        // word gets quiet around it.
        let padded = with_quiet(samples);
        let samples = padded.as_deref().unwrap_or(samples);
        let m = whisper_for(language);
        #[cfg(feature = "whisper-cpp")]
        if m.id == WHISPER_TURBO.id {
            match self.transcribe_turbo(samples, language) {
                Ok(t) => return Ok(t),
                // The card or its driver let it down: the base model hears
                // this clip instead, so the mic keeps working.
                Err(e) if self.installed(&WHISPER_EN) => {
                    eprintln!("whisper turbo failed, using base.en: {e}");
                    return self.transcribe_pcm(samples, "en");
                }
                Err(e) => return Err(e),
            }
        }
        self.warm_whisper(m, language)?;
        let mut slot = self
            .whisper
            .lock()
            .map_err(|_| "The mic is busy.".to_string())?;
        let l = slot.as_mut().ok_or("Whisper didn't load.")?;
        l.last_used = Instant::now();
        let mut text = Vec::new();
        // Whisper hears up to 30 seconds at a time, so longer recordings are
        // cut at their quietest moments.
        for piece in pieces(samples, 16_000) {
            let r = l.inner.transcribe(16_000, piece);
            let t = r.text.trim().to_string();
            if !t.is_empty() {
                text.push(t);
            }
        }
        l.last_used = Instant::now();
        Ok(text.join(" "))
    }

    // ---- Downloads ----

    /// Download, check and unpack a model, reporting progress as
    /// `voice-download` events. Blocking: run it on its own thread.
    pub fn download(&self, app: &AppHandle, m: &'static Model) -> Result<(), String> {
        if !m.available() {
            return Err(format!(
                "{} can't be downloaded yet: this build doesn't know its fingerprint.",
                m.title
            ));
        }
        let cancel = {
            let mut d = self.downloads.lock().unwrap();
            if d.contains_key(m.id) {
                return Ok(());
            }
            let flag = Arc::new(AtomicBool::new(false));
            d.insert(m.id, flag.clone());
            flag
        };
        let result = self.fetch_and_unpack(app, m, &cancel);
        self.downloads.lock().unwrap().remove(m.id);
        let event = match &result {
            Ok(()) => json!({ "id": m.id, "phase": "ready" }),
            Err(e) if cancel.load(Ordering::Relaxed) => {
                let _ = e;
                json!({ "id": m.id, "phase": "cancelled" })
            }
            Err(e) => json!({ "id": m.id, "phase": "error", "error": e }),
        };
        let _ = app.emit("voice-download", event);
        result
    }

    pub fn cancel_download(&self, id: &str) {
        if let Some(flag) = self.downloads.lock().unwrap().get(id) {
            flag.store(true, Ordering::Relaxed);
        }
    }

    fn fetch_and_unpack(
        &self,
        app: &AppHandle,
        m: &'static Model,
        cancel: &AtomicBool,
    ) -> Result<(), String> {
        fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let part = self.dir.join(format!("{}.tar.bz2.part", m.id));
        let url = m.address();
        let progress = |phase: &str, done: u64| {
            let _ = app.emit(
                "voice-download",
                json!({ "id": m.id, "phase": phase, "done": done, "total": m.bytes }),
            );
        };
        progress("downloading", 0);

        // Fetch on a small runtime of its own; this runs on a plain thread.
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| e.to_string())?;
        let hash = rt.block_on(async {
            let client = reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(20))
                .read_timeout(Duration::from_secs(60))
                .build()
                .map_err(|e| e.to_string())?;
            let mut r = client
                .get(&url)
                .send()
                .await
                .map_err(|e| format!("The download didn't start: {e}"))?;
            if !r.status().is_success() {
                return Err(format!(
                    "The download failed: the server answered {}.",
                    r.status()
                ));
            }
            let mut file = fs::File::create(&part).map_err(|e| e.to_string())?;
            let mut hasher = Sha256::new();
            let mut done = 0u64;
            let mut last = Instant::now();
            while let Some(chunk) = r
                .chunk()
                .await
                .map_err(|e| format!("The download stopped: {e}"))?
            {
                if cancel.load(Ordering::Relaxed) {
                    return Err("Cancelled.".to_string());
                }
                hasher.update(&chunk);
                file.write_all(&chunk).map_err(|e| e.to_string())?;
                done += chunk.len() as u64;
                if done > m.bytes + 1_000_000 {
                    return Err("The download is bigger than expected, so it was stopped.".into());
                }
                if last.elapsed() > Duration::from_millis(250) {
                    progress("downloading", done);
                    last = Instant::now();
                }
            }
            file.flush().map_err(|e| e.to_string())?;
            Ok::<_, String>(hex(&hasher.finalize()))
        });
        let hash = match hash {
            Ok(h) => h,
            Err(e) => {
                let _ = fs::remove_file(&part);
                return Err(e);
            }
        };
        if hash != m.sha256 {
            let _ = fs::remove_file(&part);
            return Err(
                "The download didn't match its expected checksum, so it wasn't used. Try again."
                    .into(),
            );
        }

        progress("unpacking", m.bytes);
        let target = self.model_dir(m);
        let staging = self.dir.join(format!("{}.unpacking", m.id));
        let _ = fs::remove_dir_all(&staging);
        // A single model file is kept as it is; archives are unpacked.
        let unpacked = match m
            .url
            .rsplit('/')
            .next()
            .filter(|f| f.ends_with(".onnx") || f.ends_with(".bin"))
        {
            Some(file) => fs::create_dir_all(&staging)
                .and_then(|_| fs::copy(&part, staging.join(file)).map(|_| ()))
                .map_err(|e| e.to_string()),
            None => unpack(&part, m, &staging, cancel),
        };
        let _ = fs::remove_file(&part);
        if let Err(e) = unpacked {
            let _ = fs::remove_dir_all(&staging);
            return Err(e);
        }
        fs::write(staging.join(".complete"), m.sha256).map_err(|e| e.to_string())?;
        // Windows won't delete files a loaded model still has open.
        if m.id == KOKORO.id {
            *self.kokoro.lock().unwrap_or_else(|e| e.into_inner()) = None;
        }
        #[cfg(feature = "whisper-cpp")]
        if m.id == WHISPER_TURBO.id {
            *self.turbo.lock().unwrap_or_else(|e| e.into_inner()) = None;
        }
        let _ = fs::remove_dir_all(&target);
        fs::rename(&staging, &target).map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Remove a downloaded model to free the space.
    pub fn remove(&self, m: &Model) -> Result<(), String> {
        if m.id == KOKORO.id {
            *self.kokoro.lock().unwrap() = None;
        } else if m.id == WHISPER_TURBO.id {
            #[cfg(feature = "whisper-cpp")]
            {
                *self.turbo.lock().unwrap() = None;
            }
        } else if self.whisper_loaded(m) {
            *self.whisper.lock().unwrap() = None;
        }
        let dir = self.model_dir(m);
        if dir.exists() {
            fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}

/// The turbo model's file name in its folder.
#[cfg(feature = "whisper-cpp")]
fn turbo_file() -> &'static str {
    WHISPER_TURBO.url.rsplit('/').next().unwrap_or("model.bin")
}

/// Unpack only the model's own files, refusing anything that would land
/// outside its folder.
fn unpack(archive: &Path, m: &Model, to: &Path, cancel: &AtomicBool) -> Result<(), String> {
    let file = fs::File::open(archive).map_err(|e| e.to_string())?;
    let mut tar = tar::Archive::new(bzip2::read::BzDecoder::new(std::io::BufReader::new(file)));
    fs::create_dir_all(to).map_err(|e| e.to_string())?;
    let mut files = 0;
    for entry in tar.entries().map_err(|e| e.to_string())? {
        if cancel.load(Ordering::Relaxed) {
            return Err("Cancelled.".into());
        }
        let mut entry = entry.map_err(|e| format!("The download is damaged: {e}"))?;
        let kind = entry.header().entry_type();
        let path = entry.path().map_err(|e| e.to_string())?.into_owned();
        let Some(rel) = safe_relative(&path, m.top) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if rel_str.is_empty()
            || m.skip.iter().any(|s| {
                rel_str == *s
                    || (s.ends_with('/') && (rel_str.starts_with(s) || rel_str == s[..s.len() - 1]))
            })
        {
            continue;
        }
        let out = to.join(&rel);
        if kind.is_dir() {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
        } else if kind.is_file() {
            if let Some(p) = out.parent() {
                fs::create_dir_all(p).map_err(|e| e.to_string())?;
            }
            let mut f = fs::File::create(&out).map_err(|e| e.to_string())?;
            let mut buf = vec![0u8; 1 << 16];
            loop {
                let n = entry
                    .read(&mut buf)
                    .map_err(|e| format!("The download is damaged: {e}"))?;
                if n == 0 {
                    break;
                }
                f.write_all(&buf[..n]).map_err(|e| e.to_string())?;
            }
            files += 1;
        }
        // Links and anything else are left out.
    }
    if files == 0 {
        return Err("The download held none of the expected files.".into());
    }
    Ok(())
}

/// The path inside the model's folder, or None if it's outside it or tries to
/// climb out.
fn safe_relative(path: &Path, top: &str) -> Option<PathBuf> {
    let mut comps = path.components();
    match comps.next()? {
        Component::Normal(first) if first == top => {}
        _ => return None,
    }
    let mut rel = PathBuf::new();
    for c in comps {
        match c {
            Component::Normal(p) => rel.push(p),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(rel)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

// ---- Voices ----

/// Known English voices with their shares, capped at 10 each.
fn valid_parts(parts: &[(String, u8)]) -> Vec<(usize, u8)> {
    let mut out: Vec<(usize, u8)> = parts
        .iter()
        .filter(|(_, w)| *w > 0)
        .filter_map(|(id, w)| {
            let i = KOKORO_SPEAKERS.iter().position(|s| s == id)?;
            Some((i, (*w).min(10)))
        })
        .collect();
    out.sort();
    out.dedup_by_key(|(i, _)| *i);
    if out.is_empty() {
        out.push((3, 1)); // af_heart
    }
    out
}

fn recipe(parts: &[(usize, u8)]) -> String {
    parts
        .iter()
        .map(|(i, w)| format!("{i}x{w}"))
        .collect::<Vec<_>>()
        .join("+")
}

fn many_weight(parts: &[(usize, u8)], accent: &str) -> u32 {
    parts
        .iter()
        .filter(|(i, _)| KOKORO_SPEAKERS[*i].starts_with(accent))
        .map(|(_, w)| *w as u32)
        .sum()
}

/// The weighted average of the chosen speakers' styles, as little-endian bytes.
fn blend_styles(voices: &[u8], speakers: usize, parts: &[(usize, u8)]) -> Result<Vec<u8>, String> {
    let total: f32 = parts.iter().map(|(_, w)| *w as f32).sum();
    let mut acc = vec![0f32; STYLE_FLOATS];
    for (i, w) in parts {
        if *i >= speakers {
            return Err("That voice isn't in Kokoro's voices file.".into());
        }
        let start = i * STYLE_FLOATS * 4;
        let share = *w as f32 / total;
        for (k, a) in acc.iter_mut().enumerate() {
            let o = start + k * 4;
            let v = f32::from_le_bytes([voices[o], voices[o + 1], voices[o + 2], voices[o + 3]]);
            *a += v * share;
        }
    }
    Ok(acc.iter().flat_map(|f| f.to_le_bytes()).collect())
}

// ---- Audio ----

/// 16-bit mono WAV.
pub fn wav(samples: &[f32], rate: u32) -> Vec<u8> {
    let data_len = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&rate.to_le_bytes());
    out.extend_from_slice(&(rate * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for s in samples {
        let v = (s.clamp(-1.0, 1.0) * i16::MAX as f32) as i16;
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

/// A 16-bit PCM WAV as mono floats, with its sample rate.
pub fn read_wav(b: &[u8]) -> Result<(u32, Vec<f32>), String> {
    let bad = || "That recording isn't a WAV file the mic makes.".to_string();
    if b.len() < 12 || &b[..4] != b"RIFF" || &b[8..12] != b"WAVE" {
        return Err(bad());
    }
    let (mut channels, mut rate, mut bits) = (0u16, 0u32, 0u16);
    let mut i = 12;
    while i + 8 <= b.len() {
        let id = &b[i..i + 4];
        let len = u32::from_le_bytes([b[i + 4], b[i + 5], b[i + 6], b[i + 7]]) as usize;
        let body = i + 8;
        let end = body.saturating_add(len).min(b.len());
        if id == b"fmt " && end - body >= 16 {
            let format = u16::from_le_bytes([b[body], b[body + 1]]);
            channels = u16::from_le_bytes([b[body + 2], b[body + 3]]);
            rate = u32::from_le_bytes([b[body + 4], b[body + 5], b[body + 6], b[body + 7]]);
            bits = u16::from_le_bytes([b[body + 14], b[body + 15]]);
            if format != 1 {
                return Err(bad());
            }
        } else if id == b"data" {
            if channels == 0 || bits != 16 || rate == 0 {
                return Err(bad());
            }
            let frame = channels as usize * 2;
            let data = &b[body..end];
            let samples = data
                .chunks_exact(frame)
                .map(|f| {
                    let sum: f32 = f
                        .as_chunks::<2>()
                        .0
                        .iter()
                        .map(|s| i16::from_le_bytes(*s) as f32 / 32768.0)
                        .sum();
                    sum / channels as f32
                })
                .collect();
            return Ok((rate, samples));
        }
        i = body + len + (len & 1);
    }
    Err(bad())
}

/// A clip shorter than 1.25 s with silence put around it; none if long enough.
fn with_quiet(samples: &[f32]) -> Option<Vec<f32>> {
    const ENOUGH: usize = 20_000;
    const LEAD: usize = 3_200;
    if samples.is_empty() || samples.len() >= ENOUGH {
        return None;
    }
    let mut out = vec![0.0; LEAD];
    out.extend_from_slice(samples);
    out.resize(out.len().max(ENOUGH) + LEAD, 0.0);
    Some(out)
}

/// Resampled to 16 kHz, which Whisper expects.
fn to_16k(samples: &[f32], rate: u32) -> Vec<f32> {
    if rate == 16_000 || samples.is_empty() {
        return samples.to_vec();
    }
    let ratio = rate as f64 / 16_000.0;
    let n = (samples.len() as f64 / ratio) as usize;
    (0..n)
        .map(|i| {
            let pos = i as f64 * ratio;
            let j = pos as usize;
            let frac = (pos - j as f64) as f32;
            let a = samples[j];
            let b = *samples.get(j + 1).unwrap_or(&a);
            a + (b - a) * frac
        })
        .collect()
}

/// Pieces of at most 28 seconds, each cut at the quietest moment between 20
/// and 28 seconds in, so words aren't split.
fn pieces(samples: &[f32], rate: usize) -> Vec<&[f32]> {
    let max = 28 * rate;
    let min = 20 * rate;
    let win = rate / 10; // 100 ms
    let mut out = Vec::new();
    let mut rest = samples;
    while rest.len() > max {
        let mut best = max;
        let mut quietest = f32::MAX;
        let mut at = min;
        while at + win <= max {
            let energy: f32 = rest[at..at + win].iter().map(|s| s * s).sum();
            if energy < quietest {
                quietest = energy;
                best = at + win / 2;
            }
            at += win / 2;
        }
        let (head, tail) = rest.split_at(best);
        out.push(head);
        rest = tail;
    }
    if rest.len() > rate / 4 {
        out.push(rest);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_short_word_gets_quiet_around_it() {
        let word = vec![0.5; 4_000];
        let out = with_quiet(&word).unwrap();
        assert!(out.len() >= 20_000);
        assert_eq!(out[0], 0.0);
        assert_eq!(out[3_200..7_200], word[..]);
        assert!(with_quiet(&vec![0.1; 20_000]).is_none());
        assert!(with_quiet(&[]).is_none());
    }

    #[test]
    fn older_kokoro_keeps_working_and_offers_the_full_one() {
        let root = std::env::temp_dir().join(format!("agentrs-models-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let e = Engine::new(root.clone());
        assert!(!e.installed(&KOKORO) && e.note(&KOKORO).is_none());
        let dir = root.join("kokoro");
        fs::create_dir_all(&dir).unwrap();
        assert!(e.note(&KOKORO).unwrap().contains("incomplete"));
        fs::write(dir.join(".complete"), KOKORO_INT8_SHA256).unwrap();
        // The int8 fingerprint alone isn't enough: its model file must be there.
        assert!(!e.installed(&KOKORO));
        fs::write(dir.join("model.int8.onnx"), b"x").unwrap();
        assert!(e.installed(&KOKORO) && e.outdated(&KOKORO));
        assert_eq!(Engine::kokoro_file(&dir), dir.join("model.int8.onnx"));
        assert!(e.note(&KOKORO).unwrap().contains("older"));
        fs::write(dir.join(".complete"), KOKORO.sha256).unwrap();
        fs::write(dir.join("model.onnx"), b"x").unwrap();
        assert!(e.installed(&KOKORO) && !e.outdated(&KOKORO) && e.note(&KOKORO).is_none());
        assert_eq!(Engine::kokoro_file(&dir), dir.join("model.onnx"));
        // Another model's old fingerprint doesn't count.
        fs::create_dir_all(root.join("whisper-base.en")).unwrap();
        fs::write(root.join("whisper-base.en/.complete"), KOKORO_INT8_SHA256).unwrap();
        assert!(!e.installed(&WHISPER_EN));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn archive_paths_stay_inside_the_model_folder() {
        let top = "kokoro-int8-multi-lang-v1_0";
        assert_eq!(
            safe_relative(Path::new("kokoro-int8-multi-lang-v1_0/dict/idf.utf8"), top),
            Some(PathBuf::from("dict/idf.utf8"))
        );
        assert_eq!(
            safe_relative(Path::new("kokoro-int8-multi-lang-v1_0/../evil"), top),
            None
        );
        assert_eq!(safe_relative(Path::new("/etc/passwd"), top), None);
        assert_eq!(safe_relative(Path::new("other/model.onnx"), top), None);
    }

    #[test]
    fn voices_are_checked_and_ordered() {
        let parts = valid_parts(&[
            ("bm_george".into(), 1),
            ("af_heart".into(), 2),
            ("nope".into(), 3),
            ("af_heart".into(), 5),
        ]);
        assert_eq!(parts, vec![(3, 2), (26, 1)]);
        assert_eq!(valid_parts(&[]), vec![(3, 1)]);
        assert_eq!(english_voices().len(), 28);
        assert_eq!(KOKORO_SPEAKERS[26], "bm_george");
    }

    #[test]
    fn blend_is_the_weighted_average() {
        let speakers = 3;
        let mut voices = Vec::new();
        for s in 0..speakers {
            for _ in 0..STYLE_FLOATS {
                voices.extend_from_slice(&(s as f32).to_le_bytes());
            }
        }
        // Speaker 0 at 1 share and speaker 2 at 3 shares: (0*1 + 2*3) / 4 = 1.5.
        let b = blend_styles(&voices, speakers, &[(0, 1), (2, 3)]).unwrap();
        let first = f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
        assert!((first - 1.5).abs() < 1e-6);
        assert_eq!(b.len(), STYLE_FLOATS * 4);
    }

    #[test]
    fn wav_round_trip() {
        let s = vec![0.0, 0.5, -0.5, 0.25];
        let (rate, back) = read_wav(&wav(&s, 24_000)).unwrap();
        assert_eq!(rate, 24_000);
        for (a, b) in s.iter().zip(back) {
            assert!((a - b).abs() < 1e-3);
        }
        assert!(read_wav(b"not a wav").is_err());
    }

    #[test]
    fn long_recordings_are_cut_at_quiet_points() {
        let rate = 16_000;
        // 60 s of tone with silence at 25 s and 50 s.
        let mut s: Vec<f32> = (0..60 * rate)
            .map(|i| ((i as f32) * 0.05).sin() * 0.5)
            .collect();
        for q in [25 * rate, 50 * rate] {
            for x in &mut s[q - 1600..q + 1600] {
                *x = 0.0;
            }
        }
        let p = pieces(&s, rate);
        assert_eq!(p.len(), 3);
        assert!(p.iter().all(|x| x.len() <= 28 * rate));
        let first = p[0].len() as f32 / rate as f32;
        assert!((first - 25.0).abs() < 0.2, "cut at {first}s");
        assert_eq!(p.iter().map(|x| x.len()).sum::<usize>(), s.len());
        // Short ones stay whole; a blip under a quarter second is dropped.
        assert_eq!(pieces(&s[..5 * rate], rate).len(), 1);
        assert!(pieces(&s[..1000], rate).is_empty());
    }

    #[test]
    fn resampling_keeps_the_length_right() {
        let s = vec![0.0f32; 48_000];
        assert_eq!(to_16k(&s, 48_000).len(), 16_000);
        assert_eq!(to_16k(&s, 16_000).len(), 48_000);
    }

    /// The real thing: unpack the downloaded archives the way the app does,
    /// read a sentence with Kokoro, then type it back with Whisper.
    /// `AGENTRS_VOICE_ARCHIVES=/folder/with/the/archives cargo test -- --ignored`
    #[test]
    #[ignore]
    fn kokoro_reads_and_whisper_hears_it() {
        let Ok(src) = std::env::var("AGENTRS_VOICE_ARCHIVES") else {
            return;
        };
        let src = PathBuf::from(src);
        let dir = std::env::temp_dir().join("agentrs-voice-test");
        let no = AtomicBool::new(false);
        for (m, file) in [
            (&KOKORO, "kokoro.tar.bz2"),
            (&WHISPER_EN, "whisper.tar.bz2"),
        ] {
            let to = dir.join(m.id);
            if !to.join(".complete").exists() {
                let _ = fs::remove_dir_all(&to);
                unpack(&src.join(file), m, &to, &no).unwrap();
                fs::write(to.join(".complete"), m.sha256).unwrap();
            }
        }
        assert!(!dir.join("whisper-base.en/test_wavs").exists());
        assert!(!dir.join("whisper-base.en/base.en-encoder.onnx").exists());
        let e = Engine::new(dir);
        let heart = [("af_heart".to_string(), 1)];
        let mix = [("af_heart".to_string(), 2), ("bm_george".to_string(), 1)];
        let t = Instant::now();
        let one = e
            .speak("The build passed at half past two.", &heart, 1.0)
            .unwrap();
        eprintln!("first sentence, with loading: {:?}", t.elapsed());
        let t = Instant::now();
        let mixed = e
            .speak("Release notes are ready for review.", &mix, 1.1)
            .unwrap();
        eprintln!("blended voice, with loading: {:?}", t.elapsed());
        let t = Instant::now();
        let again = e
            .speak("Second sentence, already loaded.", &mix, 1.0)
            .unwrap();
        eprintln!("next sentence: {:?}", t.elapsed());
        for w in [&one, &mixed, &again] {
            let (rate, s) = read_wav(w).unwrap();
            assert_eq!(rate, 24_000);
            assert!(s.len() > rate as usize / 2, "too short");
            assert!(s.iter().any(|x| x.abs() > 0.05), "silent");
        }
        let out = std::env::temp_dir().join("agentrs-voice-test-out");
        let _ = fs::create_dir_all(&out);
        fs::write(out.join("one.wav"), &one).unwrap();
        fs::write(out.join("mixed.wav"), &mixed).unwrap();
        let t = Instant::now();
        let heard = e.transcribe(&one, "en").unwrap();
        eprintln!("whisper, with loading: {:?} -> {heard}", t.elapsed());
        let heard = heard.to_lowercase();
        assert!(
            heard.contains("build") && heard.contains("passed"),
            "{heard}"
        );
        let heard = e.transcribe(&mixed, "en").unwrap().to_lowercase();
        eprintln!("blended -> {heard}");
        assert!(
            heard.contains("release") && heard.contains("review"),
            "{heard}"
        );
    }

    #[test]
    fn whisper_model_follows_the_language() {
        assert_eq!(whisper_for("en").id, "whisper-base.en");
        assert_eq!(whisper_for("").id, "whisper-base.en");
        assert_eq!(whisper_for("af").id, "whisper-base");
        assert_eq!(whisper_for("auto").id, "whisper-base");
        assert_eq!(whisper_for("en|small").id, "whisper-small.en");
        assert_eq!(whisper_for("en|distil-small").id, "whisper-distil-small.en");
        let mut v = agent_store::VoiceSettings::default();
        assert_eq!(speech(&v), "en");
        v.whisper_size = "small".into();
        assert_eq!(speech(&v), "en|small");
        // The larger models are English only: another language keeps base.
        v.whisper_language = "af".into();
        assert_eq!(whisper_for(&speech(&v)).id, "whisper-base");
    }
}
