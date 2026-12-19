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

use crate::voice_engine::Engine;
use nnnoiseless::DenoiseState;
use serde::Serialize;
use serde_json::json;
use sherpa_rs::silero_vad::{SileroVad, SileroVadConfig};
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
}

struct Live {
    id: u64,
    denoise: Option<Box<DenoiseState<'static>>>,
    /// 48 kHz samples waiting for a whole RNNoise frame.
    pending48: Vec<f32>,
    /// 16 kHz samples waiting for a whole detector window.
    pending16: Vec<f32>,
    vad: SileroVad,
    /// Whisper's work on each stretch of speech, in order.
    jobs: Vec<tauri::async_runtime::JoinHandle<Result<String, String>>>,
    /// Whether the detector heard a voice at all.
    heard: bool,
    /// Hands-free: stretches of speech go to one worker, in order, instead of `jobs`.
    stream: Option<std::sync::mpsc::Sender<Vec<f32>>>,
    /// Hands-free: what the mic did lately, for companion.log.
    watch: MicWatch,
}

/// A few lines a minute about the mic while hands-free, so a log shows
/// whether sound comes in, whether it's heard as speech, and where it went.
struct MicWatch {
    since: std::time::Instant,
    peak: f32,
    pieces: u32,
    speaking: bool,
}

impl MicWatch {
    fn new() -> Self {
        MicWatch {
            since: std::time::Instant::now(),
            peak: 0.0,
            pieces: 0,
            speaking: false,
        }
    }
}

/// One stretch of speech heard hands-free, typed out.
#[derive(Serialize, Clone)]
pub struct Said {
    pub id: u64,
    pub text: String,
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
    let (silence, longest) = if hands_free {
        (0.6, 15.0)
    } else {
        (0.35, 25.0)
    };
    let model = engine.vad_model()?;
    let vad = SileroVad::new(
        SileroVadConfig {
            model: model.to_string_lossy().into_owned(),
            threshold: v.vad_threshold.clamp(0.3, 0.9),
            min_speech_duration: (v.min_speech_ms.clamp(100, 2000) as f32) / 1000.0,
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
    let stream = hands_free
        .then(|| said_worker(app, engine.inner().clone(), id, v.whisper_language.clone()));
    *listener.live.lock().unwrap() = Some(Live {
        id,
        denoise: v.denoise.then(DenoiseState::new),
        pending48: Vec::new(),
        pending16: Vec::new(),
        vad,
        jobs: Vec::new(),
        heard: false,
        stream,
        watch: MicWatch::new(),
    });
    // Load Whisper while you talk.
    let engine = engine.inner().clone();
    let lang = v.whisper_language.clone();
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
    core: CoreState<'_>,
    engine: EngineState<'_>,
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
    let lang = core.settings().voice.whisper_language;
    let mut slot = listener.live.lock().unwrap();
    let Some(live) = slot.as_mut().filter(|l| l.id == id) else {
        // Stopped or replaced: late pieces are dropped.
        return Ok(false);
    };
    live.take(&samples, rate);
    let segments_before = live.heard;
    live.collect(engine.inner(), &lang);
    let speaking = live.vad.is_speech();
    if live.stream.is_some() {
        let w = &mut live.watch;
        w.pieces += 1;
        w.peak = samples.iter().fold(w.peak, |m, s| m.max(s.abs()));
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
                ..MicWatch::new()
            };
        }
    }
    Ok(speaking)
}

/// Let go of the key: the rest is typed out and everything comes back joined.
#[tauri::command]
pub async fn listen_finish(
    id: u64,
    core: CoreState<'_>,
    engine: EngineState<'_>,
    listener: State<'_, Listener>,
) -> Result<Heard, String> {
    let lang = core.settings().voice.whisper_language;
    let jobs = {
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
        live.collect(engine.inner(), &lang);
        (std::mem::take(&mut live.jobs), live.heard)
    };
    let (jobs, heard) = jobs;
    let mut parts = Vec::new();
    for j in jobs {
        let t = j.await.map_err(|e| e.to_string())??;
        if !t.trim().is_empty() {
            parts.push(t.trim().to_string());
        }
    }
    Ok(Heard {
        text: crate::voice::tidy(&parts.join(" ")),
        heard,
    })
}

#[tauri::command]
pub fn listen_cancel(listener: State<'_, Listener>) {
    *listener.live.lock().unwrap() = None;
}

impl Live {
    /// Clean the sound and pass it to the detector in whole windows.
    fn take(&mut self, samples: &[f32], rate: u32) {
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
        self.pending16.extend(at16);
        let whole = self.pending16.len() / WINDOW * WINDOW;
        if whole > 0 {
            let chunk: Vec<f32> = self.pending16.drain(..whole).collect();
            for w in chunk.chunks_exact(WINDOW) {
                self.vad.accept_waveform(w.to_vec());
            }
        }
    }

    /// Hand each finished stretch of speech to Whisper.
    fn collect(&mut self, engine: &Arc<Engine>, lang: &str) {
        while !self.vad.is_empty() {
            let seg = self.vad.front();
            self.vad.pop();
            self.heard = true;
            if let Some(tx) = &self.stream {
                let _ = tx.send(seg.samples);
                continue;
            }
            let engine = engine.clone();
            let lang = lang.to_string();
            self.jobs
                .push(tauri::async_runtime::spawn_blocking(move || {
                    engine.transcribe_pcm(&seg.samples, &lang)
                }));
        }
    }
}

/// The hands-free worker: types out each stretch in the order it was said and
/// sends it to the main window. It ends when listening stops (the sender goes).
fn said_worker(
    app: AppHandle,
    engine: Arc<Engine>,
    id: u64,
    lang: String,
) -> std::sync::mpsc::Sender<Vec<f32>> {
    let (tx, rx) = std::sync::mpsc::channel::<Vec<f32>>();
    std::thread::spawn(move || {
        for samples in rx {
            let secs = samples.len() as f32 / 16_000.0;
            let started = std::time::Instant::now();
            let text = match engine.transcribe_pcm(&samples, &lang) {
                Ok(t) => crate::voice::tidy(t.trim()),
                Err(e) => {
                    crate::companion::log(
                        &app,
                        &format!("whisper failed on {secs:.1} s of speech: {e}"),
                    );
                    let _ = app.emit_to("main", "heard-error", json!({ "id": id, "error": e }));
                    continue;
                }
            };
            let ms = started.elapsed().as_millis();
            if text.trim().is_empty() {
                crate::companion::log(
                    &app,
                    &format!("whisper: {secs:.1} s of speech, no words ({ms} ms)"),
                );
                continue;
            }
            crate::companion::log(
                &app,
                &format!("whisper: {secs:.1} s of speech, \"{text}\" ({ms} ms)"),
            );
            if let Err(e) = app.emit_to("main", "heard", Said { id, text }) {
                crate::companion::log(&app, &format!("couldn't pass it to the main window: {e}"));
            }
        }
    });
    tx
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
    if !v.commands || v.hotkey.trim().is_empty() {
        return Ok(());
    }
    let key = v.hotkey.trim();
    gs.register(key)
        .map_err(|e| hotkey_problem(key, &e.to_string()))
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
        format!("{key} isn't a key combination agent-rs can use. Pick another in Settings > Voice commands.")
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
