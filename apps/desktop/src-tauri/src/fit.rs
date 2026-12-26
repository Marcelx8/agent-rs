//! What a model file is, read from the list of parts at its start: which
//! family of models it belongs to, so a LoRA made for another one is named
//! before it wastes a run, and whether the download ever finished.
//!
//! Only `.safetensors` files, only the list, and only from the ComfyUI folder
//! in Settings. No file's name counts: people call them anything.

use std::collections::{BTreeMap, HashMap};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

use serde::Serialize;
use serde_json::Value;

use crate::comfy_home::{self, Home};
use crate::flow::{self, Flow};

pub const FLUX: &str = "FLUX";
pub const SDXL: &str = "SDXL";
const FLUX2: &str = "FLUX.2";
const SD15: &str = "SD 1.5";
const QWEN: &str = "Qwen Image";
const WAN: &str = "Wan";
const Z: &str = "Z-Image";
const KREA2: &str = "Krea 2";

/// Longer than any real list of parts.
const MAX_LIST: u64 = 100_000_000;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct FileLook {
    /// `None`: it can't be told, which is nothing to warn about.
    pub family: Option<&'static str>,
    /// Why it can't be used, to show as it is.
    pub broken: Option<String>,
    /// A model that also holds what reads the words and what makes the
    /// picture, so one loader is enough.
    #[serde(skip)]
    whole: bool,
}

type Parts = Vec<(String, Vec<u64>)>;

fn gb(n: u64) -> String {
    match n as f64 / 1e9 {
        g if g >= 1.0 => format!("{g:.1} GB"),
        _ => format!("{} MB", (n as f64 / 1e6).ceil()),
    }
}

/// The parts of a file and their sizes, or what's wrong with it.
fn parts(file: &Path) -> std::io::Result<Result<Parts, String>> {
    let mut f = std::fs::File::open(file)?;
    let len = f.metadata()?.len();
    let odd = || Ok(Err("This file is damaged, or isn't a model. Download it again.".to_string()));
    let mut n = [0u8; 8];
    if len < 8 {
        return Ok(Err("This file is empty. Its download never got going, so download it again.".into()));
    }
    f.read_exact(&mut n)?;
    let n = u64::from_le_bytes(n);
    if n > MAX_LIST {
        return odd();
    }
    if n + 8 > len {
        return Ok(Err("Only the start of this file is there. Download it again.".into()));
    }
    let mut list = vec![0; n as usize];
    f.read_exact(&mut list)?;
    let Ok(Value::Object(all)) = serde_json::from_slice(&list) else { return odd() };
    let (mut out, mut end) = (Vec::with_capacity(all.len()), 0);
    for (name, p) in all {
        if name == "__metadata__" {
            continue;
        }
        end = end.max(p["data_offsets"][1].as_u64().unwrap_or(0));
        out.push((name, p["shape"].as_array().into_iter().flatten().filter_map(Value::as_u64).collect()));
    }
    let whole = end.saturating_add(n + 8);
    if whole > len {
        return Ok(Err(format!("This download never finished: {} of {} is there. Download it again.", gb(len), gb(whole))));
    }
    Ok(Ok(out))
}

fn is_lora(parts: &Parts) -> bool {
    parts.iter().any(|(k, _)| k.contains("lora_") || k.contains("lokr_") || k.contains("hada_") || k.contains(".lora."))
}

/// Which family a whole model is, and whether it holds all it needs.
fn model(parts: &Parts) -> (Option<&'static str>, bool) {
    const IN: &str = "model.diffusion_model.";
    let find = |k: &str| parts.iter().find(|(n, _)| n.strip_prefix(IN).unwrap_or(n) == k).map(|(_, s)| s);
    let starts = |k: &str| parts.iter().any(|(n, _)| n.starts_with(k));
    let inside = |k: &str| parts.iter().any(|(n, _)| n.strip_prefix(IN).unwrap_or(n).starts_with(k));
    let (words, picture) = (starts("text_encoders.") || starts("conditioner.") || starts("cond_stage_model."), starts("vae.") || starts("first_stage_model."));
    let family = if inside("double_blocks.0.img_attn.") {
        match find("img_in.weight") {
            _ if find("double_stream_modulation_img.lin.weight").is_some() => Some(FLUX2),
            // One that fills holes or follows an outline takes more than words.
            Some(s) if !inside("distilled_guidance_layer") && s.get(1) == Some(&64) => Some(FLUX),
            _ => None,
        }
    } else if inside("txtfusion.") {
        Some(KREA2)
    } else if inside("transformer_blocks.0.img_mod.") {
        Some(QWEN)
    } else if inside("blocks.0.self_attn.") && inside("blocks.0.cross_attn.") && inside("blocks.0.ffn.") {
        Some(WAN)
    } else if inside("layers.0.attention.") && find("cap_embedder.1.weight").and_then(|s| s.first()) == Some(&3840) {
        Some(Z)
    } else if inside("input_blocks.") {
        // What the words arrive as: each of these models has its own size.
        parts.iter().find(|(n, _)| n.starts_with(IN) && n.ends_with("attn2.to_k.weight")).and_then(|(_, s)| by_words(*s.get(1)?))
    } else {
        None
    };
    (family, words && picture)
}

fn by_words(size: u64) -> Option<&'static str> {
    match size {
        2048 => Some(SDXL),
        768 => Some(SD15),
        _ => None,
    }
}

/// The number after `blocks.` or `blocks_`, highest of all parts.
fn deepest(parts: &Parts, after: &str) -> u64 {
    let of = |k: &str| k.split_once(after)?.1.trim_start_matches(['.', '_']).split(['.', '_']).next()?.parse().ok();
    parts.iter().filter_map(|(k, _)| of(k)).max().unwrap_or(0)
}

/// Which family a LoRA was made for. Its parts carry the names of the parts
/// they change, in one of a few spellings.
fn lora(parts: &Parts) -> Option<&'static str> {
    let has = |k: &str| parts.iter().any(|(n, _)| n.contains(k));
    let size = |test: &dyn Fn(&str) -> bool, sizes: &[u64]| parts.iter().any(|(n, s)| test(n) && s.iter().any(|d| sizes.contains(d)));
    if has("lora_te1_") || has("lora_te2_") {
        return Some(SDXL);
    }
    if has("double_blocks") || has("single_blocks") || has("single_transformer_blocks") {
        let attn = |n: &str| n.contains("attn");
        if has("img_mlp_fc1") || has("img_mlp.fc1") {
            return None;
        }
        // The second FLUX has other sizes, and joins what the first keeps apart.
        let second = has("to_qkv_mlp_proj") || has("stream_modulation") || size(&attn, &[4096, 6144, 12288, 18432]) || size(&|n| n.contains("linear1"), &[27648]);
        return Some(if second { FLUX2 } else { FLUX });
    }
    if has("txtfusion") || has("text_fusion") || has("attn.wq") || has("attn_wq") || has("attn.to_gate") || has("attn_to_gate") {
        return Some(KREA2);
    }
    if has("input_blocks") || has("down_blocks") || has("output_blocks") || has("up_blocks") {
        let words = |n: &str| n.contains("attn2") && (n.contains("to_k") || n.contains("to_v"));
        return parts.iter().filter(|(n, _)| words(n)).flat_map(|(_, s)| s).find_map(|d| by_words(*d)).or_else(|| has("lora_te_").then_some(SD15));
    }
    if has("lora_te_text_model") {
        return Some(SD15);
    }
    if has("transformer_blocks") {
        // The first FLUX has 19 of these, Qwen Image 60.
        let qwen = has("img_mlp") || has("img_mod") || has("txt_mod") || has("txt_mlp") || deepest(parts, "transformer_blocks") > 18;
        return qwen.then_some(QWEN);
    }
    if has("cross_attn") && has("self_attn") && !has("adaln") {
        return Some(WAN);
    }
    if has("attention") && has("layers") && size(&|n| n.contains("attention"), &[3840]) {
        return Some(Z);
    }
    None
}

fn read(file: &Path) -> FileLook {
    match parts(file) {
        // Gone or not ours to read: ComfyUI says so better.
        Err(_) => FileLook::default(),
        Ok(Err(why)) => FileLook { broken: Some(why), ..Default::default() },
        Ok(Ok(p)) if is_lora(&p) => FileLook { family: lora(&p), ..Default::default() },
        Ok(Ok(p)) => {
            let (family, whole) = model(&p);
            FileLook { family, broken: None, whole }
        }
    }
}

/// Read once: a drive full of LoRAs takes a moment.
type Seen = HashMap<PathBuf, (u64, SystemTime, FileLook)>;
static SEEN: Mutex<Option<Seen>> = Mutex::new(None);

fn look(file: &Path) -> FileLook {
    if !file.extension().is_some_and(|e| e.eq_ignore_ascii_case("safetensors") || e.eq_ignore_ascii_case("sft")) {
        return FileLook::default();
    }
    let Ok((len, when)) = file.metadata().and_then(|m| Ok((m.len(), m.modified()?))) else {
        return FileLook::default();
    };
    if let Some((l, w, f)) = SEEN.lock().unwrap().get_or_insert_default().get(file) {
        if (*l, *w) == (len, when) {
            return f.clone();
        }
    }
    let f = read(file);
    SEEN.lock().unwrap().get_or_insert_default().insert(file.to_path_buf(), (len, when, f.clone()));
    f
}

/// Every file of a kind, by the name ComfyUI gives it.
pub fn all(home: &Home, kind: &str) -> BTreeMap<String, FileLook> {
    comfy_home::files(home, kind).into_iter().map(|(name, file)| (name, look(&file))).collect()
}

/// What the page needs to say which files go together.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Fit {
    /// The family of the model this workflow paints with.
    pub model: Option<&'static str>,
    pub models: BTreeMap<String, FileLook>,
    pub loras: BTreeMap<String, FileLook>,
    /// Files it names that can't work, to show as they are.
    pub problems: Vec<String>,
    /// Files that work, but not together.
    pub doubts: Vec<String>,
}

fn short(name: &str) -> &str {
    let last = name.rsplit(['/', '\\']).next().unwrap_or(name);
    last.strip_suffix(".safetensors").unwrap_or(last)
}

pub fn fit(home: &Home, flow: &Flow) -> Fit {
    let Some((name, whole)) = flow::model(flow) else { return Fit::default() };
    let kind = if whole { "checkpoints" } else { "diffusion_models" };
    let (models, loras) = (all(home, kind), all(home, "loras"));
    fn find<'a>(all: &'a BTreeMap<String, FileLook>, name: &str) -> Option<&'a FileLook> {
        let names: Vec<Value> = all.keys().map(|k| Value::from(k.as_str())).collect();
        all.get(flow::same_file(name, &names)?)
    }
    let (mut problems, mut doubts) = (Vec::new(), Vec::new());
    let mut family = None;
    if let Some(m) = find(&models, &name) {
        family = m.family;
        if let Some(why) = &m.broken {
            problems.push(format!("{}: {why}", short(&name)));
        } else if whole && !m.whole && family.is_some() {
            problems.push(format!("{} holds only the part that paints, so this workflow can't read your words with it. Choose another model.", short(&name)));
        }
    }
    for l in flow::loras(flow) {
        let Some(f) = find(&loras, &l.name) else { continue };
        match (&f.broken, f.family, family) {
            (Some(why), _, _) => problems.push(format!("{}: {why}", short(&l.name))),
            (_, Some(a), Some(b)) if a != b => doubts.push(format!("{} was made for {a}, and this model is {b}, so it won't do what it should.", short(&l.name))),
            _ => {}
        }
    }
    Fit { model: family, models, loras, problems, doubts }
}

/// Your newest checkpoint of this family that needs no other files.
pub fn yours(home: &Home, family: &str) -> Option<String> {
    let files = comfy_home::files(home, "checkpoints");
    let fits = files.into_iter().filter(|(_, f)| {
        let l = look(f);
        l.family == Some(family) && l.whole && l.broken.is_none()
    });
    fits.max_by_key(|(_, f)| f.metadata().and_then(|m| m.modified()).ok()).map(|(name, _)| name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A file as these are written: how long the list is, the list, then
    /// the numbers, of which `cut` are missing.
    fn put(at: &Path, parts: &[(&str, &[u64])], cut: usize) {
        std::fs::create_dir_all(at.parent().unwrap()).unwrap();
        let (mut all, mut end) = (json!({ "__metadata__": { "x": "y" } }), 0);
        for (name, shape) in parts {
            all[*name] = json!({ "dtype": "F32", "shape": shape, "data_offsets": [end, end + 4] });
            end += 4;
        }
        let list = all.to_string();
        let mut b = (list.len() as u64).to_le_bytes().to_vec();
        b.extend(list.bytes());
        b.extend(vec![0; end as usize]);
        b.truncate(b.len() - cut);
        std::fs::write(at, b).unwrap();
    }

    fn of(parts: &[(&str, &[u64])]) -> Option<&'static str> {
        let p: Parts = parts.iter().map(|(k, s)| (k.to_string(), s.to_vec())).collect();
        assert!(is_lora(&p), "{parts:?}");
        lora(&p)
    }

    #[test]
    fn knows_what_a_lora_was_made_for_in_every_spelling() {
        // Two trainers' spellings, and diffusers'.
        assert_eq!(of(&[("lora_unet_double_blocks_0_img_attn_proj.lora_up.weight", &[3072, 16])]), Some(FLUX));
        assert_eq!(of(&[("diffusion_model.single_blocks.3.linear1.lora_B.weight", &[21504, 16])]), Some(FLUX));
        assert_eq!(of(&[("transformer.single_transformer_blocks.0.attn.to_k.lora_A.weight", &[16, 3072])]), Some(FLUX));
        assert_eq!(of(&[("diffusion_model.double_blocks.0.img_attn.proj.lora_B.weight", &[4096, 16])]), Some(FLUX2));
        assert_eq!(of(&[("diffusion_model.single_blocks.3.linear1.lora_B.weight", &[27648, 16])]), Some(FLUX2));
        assert_eq!(of(&[("lora_unet_down_blocks_1_attentions_0_transformer_blocks_0_attn2_to_k.lora_down.weight", &[8, 2048])]), Some(SDXL));
        assert_eq!(of(&[("lora_te2_text_model_encoder_layers_0_mlp_fc1.lora_down.weight", &[8, 1280])]), Some(SDXL));
        assert_eq!(of(&[("lora_unet_down_blocks_1_attentions_0_transformer_blocks_0_attn2_to_k.lora_down.weight", &[8, 768])]), Some(SD15));
        assert_eq!(of(&[("transformer_blocks.4.img_mod.1.lora_down.weight", &[16, 3072])]), Some(QWEN));
        assert_eq!(of(&[("transformer_blocks.44.attn.to_k.lora_down.weight", &[16, 3072])]), Some(QWEN));
        let wan: [(&str, &[u64]); 2] = [("lora_unet__blocks_0_cross_attn_k.lora_down.weight", &[8, 5120]), ("lora_unet__blocks_0_self_attn_k.lora_down.weight", &[8, 5120])];
        assert_eq!(of(&wan), Some(WAN));
        assert_eq!(of(&[("diffusion_model.layers.0.attention.to_q.lora_A.weight", &[16, 3840])]), Some(Z));
        assert_eq!(of(&[("diffusion_model.blocks.0.attn.wq.lora_A.weight", &[16, 6144])]), Some(KREA2));
        // Two that look alike, and one nobody has heard of: no guess.
        assert_eq!(of(&[("transformer_blocks.4.attn.to_k.lora_down.weight", &[16, 3072])]), None);
        assert_eq!(of(&[("lora_unet_single_blocks_0_linear1.lora_up.weight", &[21504, 8]), ("lora_unet_double_blocks_0_img_mlp_fc1.lora_up.weight", &[1, 1])]), None);
        assert_eq!(of(&[("something.new.lora_up.weight", &[1, 1])]), None);
    }

    const FLUX_FILE: [(&str, &[u64]); 4] = [
        ("model.diffusion_model.double_blocks.0.img_attn.norm.key_norm.scale", &[128]),
        ("model.diffusion_model.img_in.weight", &[3072, 64]),
        ("text_encoders.clip_l.x", &[1]),
        ("vae.x", &[1]),
    ];
    const SDXL_FILE: [(&str, &[u64]); 3] = [
        ("model.diffusion_model.input_blocks.4.1.transformer_blocks.0.attn2.to_k.weight", &[640, 2048]),
        ("conditioner.embedders.0.x", &[1]),
        ("first_stage_model.x", &[1]),
    ];

    #[test]
    fn says_which_files_go_together_and_which_never_arrived() {
        let d = tempfile::tempdir().unwrap();
        let m = d.path().join("models");
        std::fs::create_dir_all(d.path().join("comfy")).unwrap();
        std::fs::write(d.path().join("main.py"), "").unwrap();
        put(&m.join("checkpoints/a.safetensors"), &SDXL_FILE, 0);
        put(&m.join("checkpoints/b.safetensors"), &FLUX_FILE, 0);
        put(&m.join("checkpoints/c.safetensors"), &FLUX_FILE[..2], 0);
        let xl: [(&str, &[u64]); 1] = [("lora_te1_x.lora_up.weight", &[1])];
        put(&m.join("loras/xl.safetensors"), &xl, 0);
        put(&m.join("loras/half.safetensors"), &xl, 2);
        std::fs::write(m.join("loras/none.safetensors"), "").unwrap();
        std::fs::write(m.join("loras/page.safetensors"), "<!doctype html><html>").unwrap();
        std::fs::write(m.join("loras/old.pt"), "?").unwrap();
        let h = comfy_home::home(&d.path().to_string_lossy()).unwrap();

        let mut f = flow::parse(include_str!("../recipes/picture.comfy.json")).unwrap();
        flow::set(&mut f, "model", &json!("a.safetensors")).unwrap();
        for l in ["xl.safetensors", "half.safetensors"] {
            flow::add_lora(&mut f, l, 1.0).unwrap();
        }
        let got = fit(&h, &f);
        assert_eq!((got.model, got.doubts.len()), (Some(SDXL), 0));
        assert_eq!(got.problems.len(), 1);
        assert!(got.problems[0].starts_with("half: This download never finished"), "{:?}", got.problems);
        assert_eq!(got.loras["xl.safetensors"], FileLook { family: Some(SDXL), ..Default::default() });
        assert_eq!(got.loras["old.pt"], FileLook::default());
        assert!(got.loras["none.safetensors"].broken.as_ref().unwrap().contains("empty"));
        assert!(got.loras["page.safetensors"].broken.as_ref().unwrap().contains("damaged"));

        // The same LoRA on the other model, then a model without the rest of it.
        flow::set(&mut f, "model", &json!("b.safetensors")).unwrap();
        assert_eq!(fit(&h, &f).doubts, ["xl was made for SDXL, and this model is FLUX, so it won't do what it should."]);
        flow::set(&mut f, "model", &json!("c.safetensors")).unwrap();
        assert!(fit(&h, &f).problems[0].contains("only the part that paints"));

        assert_eq!(yours(&h, FLUX).as_deref(), Some("b.safetensors"));
        assert_eq!(yours(&h, SDXL).as_deref(), Some("a.safetensors"));
        assert_eq!(yours(&h, WAN), None);
        // A finished download is looked at again.
        put(&m.join("loras/half.safetensors"), &xl, 0);
        assert_eq!(all(&h, "loras")["half.safetensors"].family, Some(SDXL));
    }
}
