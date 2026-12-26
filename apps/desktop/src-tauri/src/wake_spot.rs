//! A wake-word spotter: a small model that listens to the sound itself for
//! one phrase, so waking doesn't depend on how Whisper types it out.
//!
//! It's sherpa-onnx's keyword spotter with its 3.3 MB English model
//! (zipformer, trained on GigaSpeech). It hears every piece of sound while
//! the companion listens, takes a few milliseconds a second on the
//! processor, and fires on the wake words in any voice the model knows,
//! without a second model to train.
//!
//! The model is told the phrase as its own word pieces (tokens), so any wake
//! phrase works: the pieces are worked out here from the model's word-piece
//! list (`bpe.model`), the same way they were cut when it was trained.

use std::collections::HashMap;
use std::ffi::{CStr, CString};
use std::fs;
use std::path::Path;

use sherpa_rs::sherpa_rs_sys as sys;

/// Word pieces and how likely each is, from the model's `bpe.model`.
pub struct Pieces {
    scores: HashMap<String, f32>,
    longest: usize,
}

/// The start of a word in a word piece.
const WORD_START: char = '\u{2581}';

impl Pieces {
    /// From `tokens.txt` (the pieces the model knows) and, when it's there,
    /// `bpe.model` (how likely each is). Without scores, the fewest pieces win.
    pub fn load(tokens: &Path, bpe: Option<&Path>) -> Result<Pieces, String> {
        let list = fs::read_to_string(tokens)
            .map_err(|e| format!("The wake-word model is incomplete: {e}"))?;
        let scores = bpe
            .and_then(|p| fs::read(p).ok())
            .map(|b| sentencepiece_scores(&b))
            .unwrap_or_default();
        Ok(Pieces::new(
            list.lines()
                .filter_map(|l| l.split_whitespace().next())
                .map(String::from),
            &scores,
        ))
    }

    pub fn new(known: impl IntoIterator<Item = String>, scores: &HashMap<String, f32>) -> Pieces {
        let mut map = HashMap::new();
        let mut longest = 0;
        for p in known {
            if p.starts_with('<') || p.starts_with('#') {
                continue;
            }
            longest = longest.max(p.chars().count());
            let s = scores.get(&p).copied().unwrap_or(-10.0);
            map.insert(p, s);
        }
        Pieces {
            scores: map,
            longest,
        }
    }

    /// One word cut into pieces, most likely cut first; None when it can't
    /// be spelled with the pieces the model knows.
    fn word(&self, word: &str) -> Option<Vec<String>> {
        let chars: Vec<char> = std::iter::once(WORD_START).chain(word.chars()).collect();
        let n = chars.len();
        // best[i]: the best score of a cut of the first i characters, and where its last piece starts.
        let mut best: Vec<Option<(f32, usize)>> = vec![None; n + 1];
        best[0] = Some((0.0, 0));
        for end in 1..=n {
            for start in end.saturating_sub(self.longest)..end {
                let Some((before, _)) = best[start] else {
                    continue;
                };
                let piece: String = chars[start..end].iter().collect();
                if let Some(s) = self.scores.get(&piece) {
                    // Each piece costs a little, so a near tie goes to fewer pieces.
                    let total = before + s - 0.01;
                    if best[end].is_none_or(|(b, _)| total > b) {
                        best[end] = Some((total, start));
                    }
                }
            }
        }
        best[n]?;
        let mut out = Vec::new();
        let mut end = n;
        while end > 0 {
            let (_, start) = best[end]?;
            out.push(chars[start..end].iter().collect());
            end = start;
        }
        out.reverse();
        Some(out)
    }

    /// The spotter's line for a phrase: its pieces, then its name.
    /// "Hey Claude" becomes "▁HE Y ▁C LA U DE @HEY_CLAUDE" (the pieces depend
    /// on the model).
    pub fn keyword_line(&self, phrase: &str) -> Option<String> {
        let words: Vec<String> = phrase
            .split(|c: char| !(c.is_alphanumeric() || c == '\''))
            .filter(|w| !w.is_empty())
            .map(|w| w.to_uppercase())
            .collect();
        if words.is_empty() {
            return None;
        }
        let mut pieces = Vec::new();
        for w in &words {
            pieces.extend(self.word(w)?);
        }
        Some(format!("{} @{}", pieces.join(" "), words.join("_")))
    }
}

/// The pieces and scores in a sentencepiece model file (a protobuf message:
/// field 1 holds each piece, as its text in field 1 and score in field 2).
pub fn sentencepiece_scores(b: &[u8]) -> HashMap<String, f32> {
    let mut out = HashMap::new();
    let mut r = Reader(b);
    while let Some((field, value)) = r.next() {
        if let (1, Value::Bytes(inner)) = (field, value) {
            let mut piece = None;
            let mut score = 0.0;
            let mut p = Reader(inner);
            while let Some((f, v)) = p.next() {
                match (f, v) {
                    (1, Value::Bytes(t)) => piece = std::str::from_utf8(t).ok().map(String::from),
                    (2, Value::Fixed32(x)) => score = f32::from_bits(x),
                    _ => {}
                }
            }
            if let Some(piece) = piece {
                out.insert(piece, score);
            }
        }
    }
    out
}

enum Value<'a> {
    Varint,
    Fixed32(u32),
    Bytes(&'a [u8]),
}

/// Just enough protobuf to read a sentencepiece model.
struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn varint(&mut self) -> Option<u64> {
        let mut v = 0u64;
        for shift in (0..64).step_by(7) {
            let (&b, rest) = self.0.split_first()?;
            self.0 = rest;
            v |= u64::from(b & 0x7f) << shift;
            if b & 0x80 == 0 {
                return Some(v);
            }
        }
        None
    }

    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        if self.0.len() < n {
            return None;
        }
        let (a, rest) = self.0.split_at(n);
        self.0 = rest;
        Some(a)
    }

    fn next(&mut self) -> Option<(u64, Value<'a>)> {
        if self.0.is_empty() {
            return None;
        }
        let key = self.varint()?;
        let value = match key & 7 {
            0 => {
                self.varint()?;
                Value::Varint
            }
            1 => {
                self.take(8)?;
                Value::Varint
            }
            2 => {
                let n = usize::try_from(self.varint()?).ok()?;
                Value::Bytes(self.take(n)?)
            }
            5 => Value::Fixed32(u32::from_le_bytes(self.take(4)?.try_into().ok()?)),
            _ => return None,
        };
        Some((key >> 3, value))
    }
}

/// The spotter, listening to one stream of sound.
pub struct Spotter {
    spotter: *const sys::SherpaOnnxKeywordSpotter,
    stream: *const sys::SherpaOnnxOnlineStream,
    /// The phrase, as the model was told it.
    pub keyword: String,
}

// The spotter is only used by one listener at a time, behind its lock.
unsafe impl Send for Spotter {}

/// The model's files, in its folder.
pub const ENCODER: &str = "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx";
pub const DECODER: &str = "decoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx";
pub const JOINER: &str = "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx";

impl Spotter {
    /// Start listening for `phrase` with the model in `dir`.
    pub fn new(dir: &Path, phrase: &str) -> Result<Spotter, String> {
        let pieces = Pieces::load(&dir.join("tokens.txt"), Some(&dir.join("bpe.model")))?;
        let line = pieces
            .keyword_line(phrase)
            .ok_or_else(|| format!("The wake-word spotter can't spell \"{phrase}\"."))?;
        let file = |name: &str| -> Result<CString, String> {
            let p = dir.join(name);
            if !p.exists() {
                return Err(
                    "The wake-word model is incomplete. Download it again in Settings > Voice."
                        .into(),
                );
            }
            CString::new(p.to_string_lossy().into_owned()).map_err(|e| e.to_string())
        };
        let encoder = file(ENCODER)?;
        let decoder = file(DECODER)?;
        let joiner = file(JOINER)?;
        let tokens = file("tokens.txt")?;
        let keywords = CString::new(line.clone()).map_err(|e| e.to_string())?;
        let provider = CString::new("cpu").unwrap();
        let empty = CString::new("").unwrap();
        // SAFETY: every pointer is to a CString that lives to the end of this
        // function, and sherpa-onnx copies what it needs while creating.
        let spotter = unsafe {
            let mut config: sys::SherpaOnnxKeywordSpotterConfig = std::mem::zeroed();
            config.feat_config.sample_rate = 16_000;
            config.feat_config.feature_dim = 80;
            config.model_config.transducer.encoder = encoder.as_ptr();
            config.model_config.transducer.decoder = decoder.as_ptr();
            config.model_config.transducer.joiner = joiner.as_ptr();
            config.model_config.tokens = tokens.as_ptr();
            config.model_config.num_threads = 1;
            config.model_config.provider = provider.as_ptr();
            config.model_config.model_type = empty.as_ptr();
            config.model_config.modeling_unit = empty.as_ptr();
            config.model_config.bpe_vocab = empty.as_ptr();
            config.max_active_paths = 4;
            config.num_trailing_blanks = 1;
            config.keywords_score = 1.5;
            config.keywords_threshold = 0.25;
            config.keywords_file = empty.as_ptr();
            config.keywords_buf = keywords.as_ptr();
            config.keywords_buf_size = line.len() as i32;
            sys::SherpaOnnxCreateKeywordSpotter(&config)
        };
        if spotter.is_null() {
            return Err("The wake-word spotter didn't start.".into());
        }
        // SAFETY: the spotter was just created and isn't null.
        let stream = unsafe { sys::SherpaOnnxCreateKeywordStream(spotter) };
        if stream.is_null() {
            unsafe { sys::SherpaOnnxDestroyKeywordSpotter(spotter) };
            return Err("The wake-word spotter didn't start.".into());
        }
        Ok(Spotter {
            spotter,
            stream,
            keyword: line,
        })
    }

    /// Hear 16 kHz sound; answers true when the phrase was just said.
    pub fn feed(&mut self, samples: &[f32]) -> bool {
        let mut hit = false;
        // SAFETY: the spotter and stream live as long as self.
        unsafe {
            sys::SherpaOnnxOnlineStreamAcceptWaveform(
                self.stream,
                16_000,
                samples.as_ptr(),
                samples.len() as i32,
            );
            while sys::SherpaOnnxIsKeywordStreamReady(self.spotter, self.stream) == 1 {
                sys::SherpaOnnxDecodeKeywordStream(self.spotter, self.stream);
                let r = sys::SherpaOnnxGetKeywordResult(self.spotter, self.stream);
                if !r.is_null() {
                    let k = (*r).keyword;
                    if !k.is_null() && !CStr::from_ptr(k).to_bytes().is_empty() {
                        hit = true;
                        // Start afresh, so it fires once per time it's said.
                        sys::SherpaOnnxResetKeywordStream(self.spotter, self.stream);
                    }
                    sys::SherpaOnnxDestroyKeywordResult(r);
                }
            }
        }
        hit
    }
}

impl Drop for Spotter {
    fn drop(&mut self) {
        // SAFETY: both were created in `new` and are freed once, here.
        unsafe {
            sys::SherpaOnnxDestroyOnlineStream(self.stream);
            sys::SherpaOnnxDestroyKeywordSpotter(self.spotter);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pieces(list: &[(&str, f32)]) -> Pieces {
        let scores: HashMap<String, f32> = list.iter().map(|(p, s)| (p.to_string(), *s)).collect();
        Pieces::new(list.iter().map(|(p, _)| p.to_string()), &scores)
    }

    #[test]
    fn phrases_are_cut_into_the_likeliest_pieces() {
        let p = pieces(&[
            ("<blk>", 0.0),
            ("\u{2581}", -3.0),
            ("\u{2581}HE", -4.0),
            ("Y", -5.0),
            ("\u{2581}C", -5.0),
            ("LA", -6.0),
            ("U", -5.0),
            ("DE", -6.0),
            ("\u{2581}CLA", -9.0),
            ("C", -5.0),
            ("L", -5.0),
            ("A", -5.0),
            ("D", -5.0),
            ("E", -5.0),
            ("H", -5.0),
        ]);
        // "▁CLA U DE" (-20) beats "▁C LA U DE" (-22).
        assert_eq!(
            p.keyword_line("Hey Claude").as_deref(),
            Some("\u{2581}HE Y \u{2581}CLA U DE @HEY_CLAUDE")
        );
        // A letter the model has no piece for can't be spelled.
        assert_eq!(p.keyword_line("Hey Zed"), None);
        assert_eq!(p.keyword_line("  "), None);
    }

    #[test]
    fn reads_scores_from_a_sentencepiece_model() {
        // Two pieces: ("▁HE", -4.5) and ("Y", -2.0), as protobuf.
        fn piece(text: &str, score: f32) -> Vec<u8> {
            let mut inner = vec![0x0a, text.len() as u8];
            inner.extend(text.as_bytes());
            inner.push(0x15);
            inner.extend(score.to_le_bytes());
            inner.extend([0x18, 0x01]);
            let mut out = vec![0x0a, inner.len() as u8];
            out.extend(inner);
            out
        }
        let mut model = piece("\u{2581}HE", -4.5);
        model.extend(piece("Y", -2.0));
        // Another field after the pieces (the trainer's settings) is skipped.
        model.extend([0x12, 0x02, 0x08, 0x01]);
        let s = sentencepiece_scores(&model);
        assert_eq!(s.len(), 2);
        assert_eq!(s["\u{2581}HE"], -4.5);
        assert_eq!(s["Y"], -2.0);
    }
}
