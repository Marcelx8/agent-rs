//! Whisper large-v3-turbo through whisper.cpp, built into the app.
//!
//! The sherpa-onnx models (base, small) run on the processor and can't be
//! given a prompt. This one runs on an NVIDIA graphics card when the app is
//! built with the `gpu-whisper` feature, and takes a prompt: the wake words
//! and the names of your apps, so "WhatsApp" isn't typed as "water".
//!
//! Builds without the feature have none of this, and "turbo" falls back to
//! the base English model.

/// Whether this build has whisper.cpp in it.
pub const BUILT: bool = cfg!(feature = "whisper-cpp");
/// Whether this build runs whisper.cpp on an NVIDIA card.
pub const GPU: bool = cfg!(feature = "gpu-whisper");

/// The prompt Whisper is given: a short, natural sentence, since a bare list
/// of names is sometimes typed back out on a quiet clip.
/// `phrases`: what you had remembered steps kept under, newest first.
pub fn prompt(wake_word: &str, apps: &[String], phrases: &[String]) -> String {
    let mut names: Vec<&str> = Vec::new();
    for a in apps {
        let a = a.trim();
        // Short, plain names only: the prompt has room for about 220 tokens.
        if !a.is_empty()
            && a.len() <= 24
            && !a.contains(['\0', '(', ')'])
            && !names.iter().any(|n| n.eq_ignore_ascii_case(a))
        {
            names.push(a);
        }
        if names.len() >= 40 {
            break;
        }
    }
    let wake = wake_word.trim().replace('\0', "");
    let wake = if wake.is_empty() { "Hey Claude" } else { &wake };
    let mut out = if names.is_empty() {
        format!("{wake}, open the app.")
    } else {
        format!("{wake}, open {}.", names.join(", "))
    };
    for p in phrases
        .iter()
        .map(|p| p.trim())
        .filter(|p| !p.is_empty() && p.len() <= 60 && !p.contains('\0'))
        .take(5)
    {
        let mut c = p.chars();
        let first = c.next().map(|f| f.to_uppercase().to_string());
        out.push_str(&format!(" {}{}.", first.unwrap_or_default(), c.as_str()));
    }
    out
}

#[cfg(feature = "whisper-cpp")]
pub use imp::Turbo;

#[cfg(feature = "whisper-cpp")]
mod imp {
    use std::path::Path;
    use whisper_rs::{
        FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, WhisperState,
    };

    /// A loaded model, ready to type out speech.
    pub struct Turbo {
        state: WhisperState,
    }

    impl Turbo {
        pub fn load(file: &Path) -> Result<Turbo, String> {
            // whisper.cpp's own messages go nowhere instead of the console.
            whisper_rs::install_logging_hooks();
            let path = file
                .to_str()
                .ok_or("The model's folder has an unusual name.")?;
            let mut params = WhisperContextParameters::default();
            params.use_gpu(super::GPU);
            // Flash attention is quicker on cards that have it, and whisper.cpp
            // falls back where they don't.
            params.flash_attn(super::GPU);
            let ctx = WhisperContext::new_with_params(path, params)
                .map_err(|e| format!("Whisper turbo didn't start: {e}"))?;
            let state = ctx
                .create_state()
                .map_err(|e| format!("Whisper turbo didn't start: {e}"))?;
            Ok(Turbo { state })
        }

        /// 16 kHz mono samples typed out. `language` is a code ("en") or
        /// empty for any language.
        pub fn transcribe(
            &mut self,
            samples: &[f32],
            language: &str,
            prompt: &str,
            threads: i32,
        ) -> Result<String, String> {
            if samples.is_empty() {
                return Ok(String::new());
            }
            let mut p = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
            p.set_language(Some(if language.is_empty() {
                "auto"
            } else {
                language
            }));
            p.set_n_threads(threads);
            p.set_no_context(true);
            p.set_single_segment(true);
            p.set_no_timestamps(true);
            p.set_print_progress(false);
            p.set_print_realtime(false);
            p.set_print_special(false);
            p.set_print_timestamps(false);
            p.set_suppress_blank(true);
            // Leaves out "(buzzer)", "[static]" and the like.
            p.set_suppress_nst(true);
            if !prompt.is_empty() {
                p.set_initial_prompt(prompt);
            }
            // Whisper needs at least a second; pad a shorter clip with quiet.
            let mut padded;
            let samples = if samples.len() < 16_000 + 1_600 {
                padded = samples.to_vec();
                padded.resize(16_000 + 1_600, 0.0);
                &padded[..]
            } else {
                samples
            };
            self.state
                .full(p, samples)
                .map_err(|e| format!("Whisper turbo failed: {e}"))?;
            let mut text = String::new();
            for seg in self.state.as_iter() {
                if let Ok(t) = seg.to_str_lossy() {
                    text.push_str(&t);
                }
            }
            Ok(text.trim().to_string())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prompt_names_the_apps_once() {
        let apps = [
            "WhatsApp",
            "Spotify",
            "whatsapp",
            "A very long app name that runs on",
            "Notepad",
        ]
        .map(String::from);
        assert_eq!(
            prompt("Hey Claude", &apps, &[]),
            "Hey Claude, open WhatsApp, Spotify, Notepad."
        );
        assert_eq!(prompt("", &[], &[]), "Hey Claude, open the app.");
        assert_eq!(
            prompt("", &[], &["turn bluetooth off".into(), " ".into()]),
            "Hey Claude, open the app. Turn bluetooth off."
        );
    }
}
