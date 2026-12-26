//! Voice commands: what the mic hears while the push-to-talk key is held.
//!
//! The page records the mic (with the browser engine's echo cancellation, so
//! a reply being read aloud isn't heard as you) and sends the sound here in
//! small pieces as you talk. Each piece is cleaned of background noise
//! (RNNoise), then Silero's speech detector decides what is a voice: anything
//! under the minimum length, or under its threshold, is dropped as a noise.
//! Each stretch of speech is typed out by Whisper as soon as it ends, while
//! you're still holding the key, so letting go only waits for the last bit.
//!
//! In companion mode the mic stays open ("hands-free"): each stretch of
//! speech is typed out in turn and sent to the page as a `heard` event as soon
//! as it ends, with nothing to let go of.
//!
//! The hotkey itself is registered here too, and comes to the page as `ptt`
//! events (down and up).

use crate::APP;
use crate::voice_engine::Engine;
use nnnoiseless::DenoiseState;
use serde::Serialize;
use serde_json::json;
use sherpa_rs::silero_vad::{SileroVad, SileroVadConfig};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Emitter, Manager, State};

type CoreState<'a> = State<'a, Arc<crate::Core>>;
type EngineState<'a> = State<'a, Arc<Engine>>;

/// What's being heard right now, if the key is held.
#[derive(Default)]
pub struct Listener {
    live: Mutex<Option<Live>>,
    /// Hands-free: the last few stretches of speech, kept so a short one can
    /// be typed out again together with the next (`listen_join`).
    recent: Arc<Mutex<VecDeque<Clip>>>,
}

/// One stretch of speech kept for joining.
struct Clip {
    listen: u64,
    seq: u64,
    samples: Vec<f32>,
}

/// Sound kept from before the detector says speech began, so the first sound
/// of a word ("Hey") isn't cut off: 0.3 s at 16 kHz.
const PREROLL: usize = 4_800;
/// How much sound is kept for the lead-in, 20 s at 16 kHz.
const HISTORY: usize = 320_000;
/// How much sound a held key keeps, 5 minutes at 16 kHz.
const HELD_MOST: usize = 4_800_000;
/// Stretches kept for joining.
const KEEP_CLIPS: usize = 4;

struct Live {
    id: u64,
    denoise: Option<Box<DenoiseState<'static>>>,
    /// 48 kHz samples waiting for a whole RNNoise frame.
    pending48: Vec<f32>,
    /// 16 kHz samples waiting for a whole detector window.
    pending16: Vec<f32>,
    vad: SileroVad,
    /// While a key is held: all the cleaned 16 kHz sound. Holding the key
    /// says it's speech, so nothing is cut out of it.
    held: Vec<f32>,
    /// While a key is held: stretches of speech the detector found.
    stretches: u32,
    /// Whether the detector heard a voice at all.
    heard: bool,
    /// Hands-free: stretches of speech go to one worker, in order, instead of `held`.
    stream: Option<std::sync::mpsc::Sender<Piece>>,
    /// Hands-free: what the mic did lately, for companion.log.
    watch: MicWatch,
    /// The cleaned 16 kHz sound lately given to the detector, and the
    /// position of its first sample since listening began.
    history: VecDeque<f32>,
    history_start: i64,
    /// Where the last stretch of speech ended, in samples since listening began.
    last_end: Option<i64>,
    /// Counts stretches of speech, for joining.
    seq: u64,
    /// Hands-free with wake words: the wake-word spotter, when its model is
    /// downloaded. It hears the wake phrase in the sound, before Whisper.
    spotter: Option<crate::wake_spot::Spotter>,
    /// Where the spotter last heard the wake phrase, in samples since
    /// listening began.
    spotted_at: Option<i64>,
}

/// One stretch of speech on its way to Whisper, hands-free.
struct Piece {
    seq: u64,
    samples: Vec<f32>,
    /// Seconds of quiet since the stretch before it ended.
    gap: f32,
    /// The wake-word spotter heard the wake phrase in it (or just before it).
    spotted: bool,
}

/// A few lines a minute about the mic while hands-free, so a log shows
/// whether sound comes in, whether it's heard as speech, and where it went.
struct MicWatch {
    since: std::time::Instant,
    peak: f32,
    pieces: u32,
    speaking: bool,
    /// Samples at full scale in this stretch of 15 s: the mic is clipping.
    clipped: u32,
    /// Whether the page has been told the mic clips (once per listening).
    warned: bool,
}

impl MicWatch {
    fn new() -> Self {
        MicWatch {
            since: std::time::Instant::now(),
            peak: 0.0,
            pieces: 0,
            speaking: false,
            clipped: 0,
            warned: false,
        }
    }
}

/// Full-scale samples in 15 s that count as a mic that clips: a few are a
/// knock on the desk, this many is speech hitting the top.
const CLIPPED_TOO_OFTEN: u32 = 40;

/// One stretch of speech heard hands-free, typed out. `text` is empty when
/// Whisper found no words, so the page can still join it with the next.
#[derive(Serialize, Clone)]
pub struct Said {
    pub id: u64,
    pub text: String,
    /// Which stretch since listening began, for `listen_join`.
    pub seq: u64,
    /// How long it was, in seconds.
    pub secs: f32,
    /// Seconds of quiet since the stretch before it ended.
    pub gap: f32,
    /// The wake-word spotter heard the wake phrase in it, so it's meant for
    /// the companion whatever Whisper typed.
    pub spotted: bool,
}

const WINDOW: usize = 512;

#[derive(Serialize)]
pub struct Heard {
    pub text: String,
    /// False when nothing but noise came in.
    pub heard: bool,
}

/// Start listening. Fails with a download offer if the detector isn't here.
/// `hands_free` keeps listening until cancelled, sending what's said as
/// `heard` events; otherwise it's push-to-talk and `listen_finish` answers.
#[tauri::command]
pub fn listen_start(
    app: AppHandle,
    hands_free: Option<bool>,
    core: CoreState<'_>,
    engine: EngineState<'_>,
    listener: State<'_, Listener>,
) -> Result<u64, String> {
    let v = core.settings().voice;
    let hands_free = hands_free.unwrap_or(false);
    // Hands-free waits a little longer for the end of a sentence, and cuts a
    // stretch that never stops (a radio in the room) sooner.
    // 0.9 s keeps "Hey Claude ... open WhatsApp" with a breath between in
    // one stretch, so Whisper hears the wake words with the request.
    let (silence, longest) = if hands_free {
        (0.9, 15.0)
    } else {
        (0.35, 25.0)
    };
    let model = engine.vad_model()?;
    let vad = SileroVad::new(
        SileroVadConfig {
            model: model.to_string_lossy().into_owned(),
            threshold: v.vad_threshold.clamp(0.3, 0.9),
            min_speech_duration: shortest_speech(v.min_speech_ms, hands_free),
            min_silence_duration: silence,
            max_speech_duration: longest,
            sample_rate: 16_000,
            window_size: WINDOW as i32,
            provider: Some("cpu".into()),
            num_threads: Some(1),
            debug: false,
        },
        60.0,
    )
    .map_err(|e| format!("The speech detector didn't start: {e}"))?;
    let id = next_id();
    // Hands-free with wake words: the spotter listens for them, when its
    // model is here. Without it, Whisper's text is checked as before.
    let wake_word = v.wake_word.trim().to_string();
    let spotter = if hands_free && v.companion_listen != "open" {
        engine.spotter_dir().and_then(|dir| {
            let phrase = if wake_word.is_empty() {
                "Hey Claude"
            } else {
                &wake_word
            };
            match crate::wake_spot::Spotter::new(&dir, phrase) {
                Ok(s) => {
                    crate::companion::log(
                        &app,
                        &format!("wake-word spotter listening for {}", s.keyword),
                    );
                    Some(s)
                }
                Err(e) => {
                    crate::companion::log(&app, &format!("wake-word spotter didn't start: {e}"));
                    None
                }
            }
        })
    } else {
        None
    };
    // Whisper turbo is primed with the wake words, the names you taught and
    // the Start menu's apps, so it types them the way they're spelt.
    {
        let engine = engine.inner().clone();
        let taught: Vec<String> = core
            .store
            .lock()
            .unwrap()
            .heard_names()
            .values()
            .cloned()
            .collect();
        let phrases: Vec<String> = core
            .store
            .lock()
            .unwrap()
            .routines()
            .iter()
            .rev()
            .map(|r| r.said.clone())
            .collect();
        let wake = wake_word.clone();
        tauri::async_runtime::spawn(async move {
            let mut names = taught;
            names.extend(
                crate::apps::start_apps()
                    .await
                    .into_iter()
                    .map(|a| a.name)
                    .filter(|n| plain_app_name(n)),
            );
            engine.set_hints(crate::gpu_whisper::prompt(&wake, &names, &phrases));
        });
    }
    let stream = hands_free.then(|| {
        listener.recent.lock().unwrap().clear();
        said_worker(
            app,
            engine.inner().clone(),
            listener.recent.clone(),
            id,
            crate::voice_engine::speech(&v),
        )
    });
    *listener.live.lock().unwrap() = Some(Live {
        id,
        denoise: v.denoise.then(DenoiseState::new),
        pending48: Vec::new(),
        pending16: Vec::new(),
        vad,
        held: Vec::new(),
        stretches: 0,
        heard: false,
        stream,
        watch: MicWatch::new(),
        history: VecDeque::new(),
        history_start: 0,
        last_end: None,
        seq: 0,
        spotter,
        spotted_at: None,
    });
    // Load Whisper while you talk.
    let engine = engine.inner().clone();
    let lang = crate::voice_engine::speech(&v);
    std::thread::spawn(move || {
        let _ = engine.warm_whisper(crate::voice_engine::whisper_for(&lang), &lang);
    });
    Ok(id)
}

/// A piece of sound: 32-bit float samples, little-endian, at the rate in the
/// `x-rate` header. Answers whether a voice is being heard right now.
#[tauri::command]
pub fn listen_feed(
    app: AppHandle,
    request: Request<'_>,
    listener: State<'_, Listener>,
) -> Result<bool, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected sound.".into());
    };
    let rate: u32 = request
        .headers()
        .get("x-rate")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .filter(|r| (8_000..=192_000).contains(r))
        .ok_or("The sound's rate is missing.")?;
    let id: u64 = request
        .headers()
        .get("x-listen")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let samples: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect();
    let mut slot = listener.live.lock().unwrap();
    let Some(live) = slot.as_mut().filter(|l| l.id == id) else {
        // Stopped or replaced: late pieces are dropped.
        return Ok(false);
    };
    if live.take(&samples, rate) {
        crate::companion::log(&app, "wake-word spotter: heard the wake words");
        let _ = app.emit_to("main", "wake-spotted", json!({ "id": id }));
    }
    let segments_before = live.heard;
    live.collect();
    let speaking = live.vad.is_speech();
    if live.stream.is_some() {
        let w = &mut live.watch;
        w.pieces += 1;
        w.peak = samples.iter().fold(w.peak, |m, s| m.max(s.abs()));
        w.clipped += samples.iter().filter(|s| s.abs() >= 0.999).count() as u32;
        if w.clipped >= CLIPPED_TOO_OFTEN && !w.warned {
            w.warned = true;
            crate::companion::log(
                &app,
                &format!(
                    "mic: clipping ({} samples at full scale), told the page",
                    w.clipped
                ),
            );
            let _ = app.emit_to("main", "mic-clipping", json!({ "id": id }));
        }
        if speaking != w.speaking {
            w.speaking = speaking;
            crate::companion::log(
                &app,
                if speaking {
                    "mic: speech started"
                } else {
                    "mic: speech ended"
                },
            );
        }
        if !segments_before && live.heard {
            crate::companion::log(&app, "mic: first stretch of speech sent to Whisper");
        }
        if w.since.elapsed() >= Duration::from_secs(15) {
            crate::companion::log(
                &app,
                &format!(
                    "mic: {} pieces at {rate} Hz in the last 15 s, loudest {:.3}",
                    w.pieces, w.peak
                ),
            );
            *w = MicWatch {
                speaking: w.speaking,
                warned: w.warned,
                ..MicWatch::new()
            };
        }
    }
    Ok(speaking)
}

/// Let go of the key: the rest is typed out and everything comes back joined.
#[tauri::command]
pub async fn listen_finish(
    app: AppHandle,
    id: u64,
    held_ms: Option<u32>,
    mic_ms: Option<u32>,
    core: CoreState<'_>,
    engine: EngineState<'_>,
    listener: State<'_, Listener>,
) -> Result<Heard, String> {
    let lang = crate::voice_engine::speech(&core.settings().voice);
    let (sound, stretches, heard) = {
        let mut slot = listener.live.lock().unwrap();
        let Some(mut live) = slot.take().filter(|l| l.id == id) else {
            return Ok(Heard {
                text: String::new(),
                heard: false,
            });
        };
        // What's left in the buffers, padded to a whole window.
        if !live.pending16.is_empty() {
            let mut rest = std::mem::take(&mut live.pending16);
            rest.resize(WINDOW, 0.0);
            live.vad.accept_waveform(rest);
        }
        live.vad.flush();
        live.collect();
        (std::mem::take(&mut live.held), live.stretches, live.heard)
    };
    let secs = sound.len() as f32 / 16_000.0;
    let started = std::time::Instant::now();
    let text = if heard {
        let engine = engine.inner().clone();
        let lang = lang.clone();
        // The whole of it at once: Whisper gets every word with the ones
        // around it.
        tauri::async_runtime::spawn_blocking(move || engine.transcribe_pcm(&level(sound), &lang))
            .await
            .map_err(|e| e.to_string())?
    } else {
        Ok(String::new())
    };
    let ms = |v: Option<u32>| v.map_or("?".to_string(), |v| format!("{:.1}", v as f32 / 1000.0));
    // Lengths and counts only: never what was said.
    crate::companion::log(
        &app,
        &format!(
            "held key ({}): held {} s, mic ready after {} s, {secs:.1} s of sound, {stretches} stretches of speech, {} ({} ms)",
            crate::voice_engine::whisper_for(&lang).id,
            ms(held_ms),
            ms(mic_ms),
            match &text {
                Ok(t) => format!("{} words", t.split_whitespace().count()),
                Err(_) => "Whisper failed".into(),
            },
            started.elapsed().as_millis()
        ),
    );
    Ok(Heard {
        text: crate::voice::tidy(text?.trim()),
        heard,
    })
}

#[tauri::command]
pub fn listen_cancel(listener: State<'_, Listener>) {
    *listener.live.lock().unwrap() = None;
}

impl Live {
    /// Clean the sound and pass it to the detector in whole windows. Answers
    /// whether the wake-word spotter just heard the wake words.
    fn take(&mut self, samples: &[f32], rate: u32) -> bool {
        let at16 = match self.denoise.as_mut() {
            Some(dn) => {
                self.pending48.extend(resample(samples, rate, 48_000));
                let frame = DenoiseState::FRAME_SIZE;
                let whole = self.pending48.len() / frame * frame;
                let mut clean = Vec::with_capacity(whole);
                let mut out = vec![0f32; frame];
                let mut inp = vec![0f32; frame];
                for chunk in self.pending48[..whole].chunks_exact(frame) {
                    // RNNoise works on 16-bit-scaled samples.
                    for (i, s) in chunk.iter().enumerate() {
                        inp[i] = s * 32_768.0;
                    }
                    dn.process_frame(&mut out, &inp);
                    clean.extend(out.iter().map(|s| s / 32_768.0));
                }
                self.pending48.drain(..whole);
                resample(&clean, 48_000, 16_000)
            }
            None => resample(samples, rate, 16_000),
        };
        self.pending16.extend(at16.into_iter().map(limit));
        let whole = self.pending16.len() / WINDOW * WINDOW;
        let mut spotted = false;
        if whole > 0 {
            let chunk: Vec<f32> = self.pending16.drain(..whole).collect();
            if self.stream.is_some() {
                self.history.extend(chunk.iter().copied());
                let over = self.history.len().saturating_sub(HISTORY);
                self.history.drain(..over);
                self.history_start += over as i64;
            } else if self.held.len() < HELD_MOST {
                self.held.extend(chunk.iter().copied());
            }
            if let Some(sp) = self.spotter.as_mut() {
                if sp.feed(&chunk) {
                    spotted = true;
                    self.spotted_at = Some(self.history_start + self.history.len() as i64);
                }
            }
            for w in chunk.chunks_exact(WINDOW) {
                self.vad.accept_waveform(w.to_vec());
            }
        }
        spotted
    }

    /// Hands-free: the stretch with 0.3 s of the sound before it.
    fn with_lead_in(&self, start: i64, samples: Vec<f32>) -> Vec<f32> {
        lead_in(
            &self.history,
            self.history_start,
            self.last_end,
            start,
            samples,
        )
    }

    /// Take each finished stretch of speech from the detector: to Whisper's
    /// worker hands-free, only counted while a key is held.
    fn collect(&mut self) {
        while !self.vad.is_empty() {
            let seg = self.vad.front();
            self.vad.pop();
            self.heard = true;
            if self.stream.is_some() {
                let start = seg.start as i64;
                let end = start + seg.samples.len() as i64;
                let gap = self
                    .last_end
                    .map(|e| (start - e).max(0) as f32 / 16_000.0)
                    .unwrap_or(999.0);
                let samples = self.with_lead_in(start, seg.samples);
                // The spotter fires as the phrase ends, so a hit from just
                // before this stretch to its end belongs to it.
                let spotted = self
                    .spotted_at
                    .is_some_and(|at| at >= start - PREROLL as i64 && at <= end + WINDOW as i64);
                if spotted {
                    self.spotted_at = None;
                }
                self.last_end = Some(end);
                self.seq += 1;
                if let Some(tx) = &self.stream {
                    let _ = tx.send(Piece {
                        seq: self.seq,
                        samples,
                        gap,
                        spotted,
                    });
                }
                continue;
            }
            self.stretches += 1;
        }
    }
}

/// The hands-free worker: types out each stretch in the order it was said and
/// sends it to the main window. It ends when listening stops (the sender goes).
fn said_worker(
    app: AppHandle,
    engine: Arc<Engine>,
    recent: Arc<Mutex<VecDeque<Clip>>>,
    id: u64,
    lang: String,
) -> std::sync::mpsc::Sender<Piece> {
    let (tx, rx) = std::sync::mpsc::channel::<Piece>();
    let model = crate::voice_engine::whisper_for(&lang).id;
    std::thread::spawn(move || {
        for Piece {
            seq,
            samples,
            gap,
            spotted,
        } in rx
        {
            let samples = level(samples);
            let secs = samples.len() as f32 / 16_000.0;
            let started = std::time::Instant::now();
            let result = engine.transcribe_pcm(&samples, &lang);
            {
                let mut kept = recent.lock().unwrap();
                kept.push_back(Clip {
                    listen: id,
                    seq,
                    samples,
                });
                while kept.len() > KEEP_CLIPS {
                    kept.pop_front();
                }
            }
            let text = match result {
                Ok(t) => crate::voice::tidy(t.trim()),
                Err(e) => {
                    crate::companion::log(
                        &app,
                        &format!("whisper ({model}) failed on {secs:.1} s of speech: {e}"),
                    );
                    let _ = app.emit_to("main", "heard-error", json!({ "id": id, "error": e }));
                    continue;
                }
            };
            let ms = started.elapsed().as_millis();
            let after = if gap < 999.0 {
                format!(", {gap:.1} s after the last")
            } else {
                String::new()
            };
            if text.trim().is_empty() {
                crate::companion::log(
                    &app,
                    &format!("whisper ({model}): {secs:.1} s of speech{after}, no words ({ms} ms)"),
                );
            } else {
                crate::companion::log(
                    &app,
                    &format!(
                        "whisper ({model}): {secs:.1} s of speech{after}, \"{text}\" ({ms} ms)"
                    ),
                );
            }
            let said = Said {
                id,
                text,
                seq,
                secs,
                gap,
                spotted,
            };
            if let Err(e) = app.emit_to("main", "heard", said) {
                crate::companion::log(&app, &format!("couldn't pass it to the main window: {e}"));
            }
        }
    });
    tx
}

/// Hands-free: type out two stretches together, a short one and the one
/// right after it. A short "Hey Claude" on its own is often misheard; with
/// the request after it, Whisper has the context to get both right.
#[tauri::command]
pub async fn listen_join(
    id: u64,
    first: u64,
    second: u64,
    core: CoreState<'_>,
    engine: EngineState<'_>,
    listener: State<'_, Listener>,
) -> Result<String, String> {
    let joined = {
        let kept = listener.recent.lock().unwrap();
        let find = |seq: u64| {
            kept.iter()
                .find(|c| c.listen == id && c.seq == seq)
                .map(|c| c.samples.clone())
        };
        let (Some(a), Some(b)) = (find(first), find(second)) else {
            return Err("Those stretches of speech are gone.".into());
        };
        // A breath between them, as it was said.
        let mut joined = a;
        joined.extend(std::iter::repeat_n(0.0, 3_200));
        joined.extend(b);
        joined
    };
    let lang = crate::voice_engine::speech(&core.settings().voice);
    let engine = engine.inner().clone();
    let text = tauri::async_runtime::spawn_blocking(move || engine.transcribe_pcm(&joined, &lang))
        .await
        .map_err(|e| e.to_string())??;
    Ok(crate::voice::tidy(text.trim()))
}

/// Whether a Start-menu entry is an app worth naming to Whisper, not an
/// uninstaller or a help page.
fn plain_app_name(name: &str) -> bool {
    let n = name.to_lowercase();
    ![
        "uninstall",
        "help",
        "readme",
        "documentation",
        "release notes",
        "website",
        "manual",
        "license",
        "debug",
        "safe mode",
    ]
    .iter()
    .any(|w| n.contains(w))
}

/// `samples` (which began at `start`) with up to `PREROLL` samples of what
/// came before it from `history` (whose first sample is at `history_start`),
/// never reaching back into the stretch before (which ended at `last_end`).
fn lead_in(
    history: &VecDeque<f32>,
    history_start: i64,
    last_end: Option<i64>,
    start: i64,
    samples: Vec<f32>,
) -> Vec<f32> {
    let from = (start - PREROLL as i64)
        .max(history_start)
        .max(last_end.unwrap_or(i64::MIN));
    if from >= start {
        return samples;
    }
    let a = (from - history_start) as usize;
    let b = ((start - history_start) as usize).min(history.len());
    if a >= b {
        return samples;
    }
    let mut out = Vec::with_capacity(b - a + samples.len());
    out.extend(history.range(a..b).copied());
    out.extend(samples);
    out
}

/// A soft limiter: quiet and normal speech pass unchanged, and loud peaks
/// are bent under full scale instead of being cut flat.
fn limit(x: f32) -> f32 {
    const KNEE: f32 = 0.7;
    let a = x.abs();
    if a <= KNEE {
        return x;
    }
    let room = 1.0 - KNEE;
    (KNEE + room * ((a - KNEE) / room).tanh()).copysign(x)
}

/// The shortest stretch that counts as speech, in seconds. Holding the key
/// already says "I'm talking to you", so a quick "stop" or "yes" (a fifth of
/// a second) gets through there; the always-open mic keeps the full setting.
fn shortest_speech(setting_ms: u32, hands_free: bool) -> f32 {
    let ms = setting_ms.clamp(100, 2000);
    (if hands_free { ms } else { ms.min(150) }) as f32 / 1000.0
}

/// Even out one stretch of speech for Whisper: a quiet voice is raised and a
/// loud one lowered, so its loudest point sits at 0.7. Very quiet sound (no
/// voice at all) is left alone, so a hum isn't blown up into words.
fn level(mut samples: Vec<f32>) -> Vec<f32> {
    let peak = samples.iter().fold(0f32, |m, s| m.max(s.abs()));
    if peak < 0.01 {
        return samples;
    }
    let gain = (0.7 / peak).clamp(0.5, 8.0);
    if (gain - 1.0).abs() > 0.05 {
        samples.iter_mut().for_each(|s| *s *= gain);
    }
    samples
}

/// Linear resampling; plenty for speech going to a detector and Whisper.
pub fn resample(input: &[f32], from: u32, to: u32) -> Vec<f32> {
    if from == to || input.is_empty() {
        return input.to_vec();
    }
    if from > to && from.is_multiple_of(to) {
        // Whole-number steps down (48k to 16k): average each group.
        let k = (from / to) as usize;
        return input
            .chunks(k)
            .map(|c| c.iter().sum::<f32>() / c.len() as f32)
            .collect();
    }
    let ratio = from as f64 / to as f64;
    let n = ((input.len() as f64) / ratio).floor() as usize;
    (0..n)
        .map(|i| {
            let pos = i as f64 * ratio;
            let j = pos.floor() as usize;
            let f = (pos - j as f64) as f32;
            let a = input[j.min(input.len() - 1)];
            let b = input[(j + 1).min(input.len() - 1)];
            a + (b - a) * f
        })
        .collect()
}

/// Small and counting, so the page's numbers hold it exactly.
fn next_id() -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(1);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

// ---- The hotkey ----

/// Register the push-to-talk key from the settings, replacing any before.
/// Errors (a key another app holds, a key that doesn't parse) come back as text.
pub fn register_hotkey(app: &AppHandle) -> Result<(), String> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let v = app.state::<Arc<crate::Core>>().settings().voice;
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    crate::correct::set_key(None);
    if !v.commands || v.hotkey.trim().is_empty() {
        return Ok(());
    }
    let key = v.hotkey.trim();
    gs.register(key)
        .map_err(|e| hotkey_problem(key, &e.to_string()))?;
    crate::correct::set_key(crate::correct::chord(key));
    Ok(())
}

/// Why a key couldn't be set, in words. Windows refuses a key another app
/// already holds, which is by far the usual reason.
fn hotkey_problem(key: &str, err: &str) -> String {
    let e = err.to_ascii_lowercase();
    if e.contains("parse")
        || e.contains("unrecognized")
        || e.contains("invalid")
        || e.contains("unsupported")
    {
        format!("{key} isn't a key combination {APP} can use. Pick another in Settings > Voice commands.")
    } else {
        format!("Another app is already using {key}, so holding it won't start voice commands. Pick another key in Settings > Voice commands, or free it in the other app.")
    }
}

/// The plugin, with its handler: the key going down and up reaches the page.
pub fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    use tauri_plugin_global_shortcut::{Builder, ShortcutState};
    Builder::new()
        .with_handler(|app, _shortcut, event| {
            let down = event.state() == ShortcutState::Pressed;
            // A screen task waits from the first moment, before the page
            // hears about the key.
            crate::correct::hold(if down {
                crate::correct::KEY_HOLD
            } else {
                crate::correct::WORDS_HOLD
            });
            let _ = app.emit("ptt", json!({ "down": down }));
        })
        .build()
}

/// Set the key again after the settings change; the answer is any problem.
#[tauri::command]
pub fn set_voice_hotkey(app: AppHandle) -> Result<(), String> {
    register_hotkey(&app)
}

#[cfg(test)]
mod tests {
    use super::resample;

    #[test]
    fn a_quick_word_on_the_key_counts_as_speech() {
        assert_eq!(super::shortest_speech(300, false), 0.15);
        assert_eq!(super::shortest_speech(300, true), 0.3);
        assert_eq!(super::shortest_speech(1000, false), 0.15);
        assert_eq!(super::shortest_speech(50, false), 0.1);
    }

    #[test]
    fn hotkey_problems_read_plainly() {
        assert!(
            super::hotkey_problem("Ctrl+Alt+V", "FailedToRegister(\"x\")")
                .starts_with("Another app")
        );
        assert!(
            super::hotkey_problem("Ctrl+Q+Q", "HotKeyParseError(\"x\")").contains("isn't a key")
        );
    }

    #[test]
    fn lead_in_adds_the_sound_before_but_not_the_last_stretch() {
        use super::{lead_in, PREROLL};
        use std::collections::VecDeque;
        // History holds samples 1000..11000, each equal to its position.
        let history: VecDeque<f32> = (1000..11_000).map(|i| i as f32).collect();
        let speech = vec![-1.0; 10];
        let out = lead_in(&history, 1000, None, 8000, speech.clone());
        assert_eq!(out.len(), PREROLL + 10);
        assert_eq!(out[0], (8000 - PREROLL) as f32);
        assert_eq!(out[PREROLL - 1], 7999.0);
        // The stretch before ended at 7000: only from there.
        let out = lead_in(&history, 1000, Some(7000), 8000, speech.clone());
        assert_eq!(out.len(), 1000 + 10);
        assert_eq!(out[0], 7000.0);
        // History starts at 6000: only from there.
        let out = lead_in(&history, 6000, None, 6500, speech.clone());
        assert_eq!(out[0], 1000.0);
        // Right at the start: nothing before.
        assert_eq!(lead_in(&history, 8000, None, 8000, speech.clone()), speech);
    }

    /// The old way (each stretch alone) against the whole held sound, on WAV
    /// files (48 kHz, 16-bit, mono) with the models already downloaded:
    /// `AGENTRS_WAVS=<dir> AGENTRS_MODELS=<dir> cargo test -p agent-desktop held_key -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn held_key_hears_whole_phrases() {
        use super::*;
        let dir = |k: &str| std::path::PathBuf::from(std::env::var(k).unwrap());
        let engine = Engine::new(dir("AGENTRS_MODELS"));
        let model = engine.vad_model().unwrap();
        let mut files: Vec<_> = std::fs::read_dir(dir("AGENTRS_WAVS"))
            .unwrap()
            .map(|f| f.unwrap().path())
            .collect();
        files.sort();
        for f in files {
            let bytes = std::fs::read(&f).unwrap();
            let sound: Vec<f32> = bytes[46..]
                .chunks_exact(2)
                .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32_768.0)
                .collect();
            let vad = SileroVad::new(
                SileroVadConfig {
                    model: model.to_string_lossy().into_owned(),
                    threshold: 0.6,
                    min_speech_duration: 0.3,
                    min_silence_duration: 0.35,
                    max_speech_duration: 25.0,
                    sample_rate: 16_000,
                    window_size: WINDOW as i32,
                    provider: Some("cpu".into()),
                    num_threads: Some(1),
                    debug: false,
                },
                60.0,
            )
            .unwrap();
            let mut live = Live {
                id: 1,
                denoise: Some(DenoiseState::new()),
                pending48: Vec::new(),
                pending16: Vec::new(),
                vad,
                held: Vec::new(),
                stretches: 0,
                heard: false,
                stream: None,
                watch: MicWatch::new(),
                history: VecDeque::new(),
                history_start: 0,
                last_end: None,
                seq: 0,
                spotter: None,
                spotted_at: None,
            };
            for piece in sound.chunks(2048) {
                live.take(piece, 48_000);
            }
            live.vad.flush();
            let mut stretches = Vec::new();
            while !live.vad.is_empty() {
                stretches.push(live.vad.front().samples.clone());
                live.vad.pop();
            }
            let whole = level(std::mem::take(&mut live.held));
            println!("{}", f.file_stem().unwrap().to_string_lossy());
            for lang in ["en", "en|small"] {
                let old: Vec<String> = stretches
                    .iter()
                    .map(|s| engine.transcribe_pcm(s, lang).unwrap())
                    .collect();
                let new = engine.transcribe_pcm(&whole, lang).unwrap();
                println!("  {lang:9} old {:?}  new {new:?}", old.join(" "));
            }
        }
    }

    #[test]
    fn limiter_bends_peaks_and_levels_speech() {
        use super::{level, limit};
        assert_eq!(limit(0.5), 0.5);
        assert_eq!(limit(-0.3), -0.3);
        assert!(limit(1.0) < 1.0 && limit(1.0) > 0.9);
        assert!(limit(-1.5) > -1.0);
        let quiet = level(vec![0.0, 0.1, -0.05]);
        assert!((quiet[1] - 0.7).abs() < 1e-5);
        let loud = level(vec![0.0, 1.0, -0.5]);
        assert!((loud[1] - 0.7).abs() < 1e-5);
        assert_eq!(level(vec![0.001, -0.002]), vec![0.001, -0.002]);
    }

    #[test]
    fn resample_steps_down_and_up() {
        let x: Vec<f32> = (0..48).map(|i| i as f32).collect();
        let d = resample(&x, 48_000, 16_000);
        assert_eq!(d.len(), 16);
        assert_eq!(d[0], 1.0);
        let u = resample(&[0.0, 1.0], 16_000, 48_000);
        assert!(u.len() <= 6 && !u.is_empty());
        assert_eq!(resample(&x, 16_000, 16_000), x);
        let odd = resample(&x, 44_100, 16_000);
        assert_eq!(odd.len(), (48.0 / (44_100.0 / 16_000.0)) as usize);
    }
}
