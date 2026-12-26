//! A ComfyUI workflow in its API format: a map from a node's id to its class
//! and inputs, where an input is a value or `[node id, output number]`.
//!
//! The file stays exactly what ComfyUI exports and opens. What this app adds
//! sits in each node's `_meta`, which ComfyUI ignores: `knobs` names the few
//! inputs worth showing on the simple page, and `files` says where a model
//! file comes from. Nothing here talks to ComfyUI; see `comfy.rs`.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

pub type Flow = Map<String, Value>;

const MAX_NODES: usize = 2000;

pub fn parse(text: &str) -> Result<Flow, String> {
    let v: Value = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("This file isn't whole JSON: {e}"))?;
    let v = match v {
        Value::Object(mut m) => {
            if m.get("nodes").is_some_and(Value::is_array) {
                return Err("This is ComfyUI's editor format, which only its own page can run. In ComfyUI, open it and choose Workflow, Export (API), then open that file here.".into());
            }
            match m.remove("prompt") {
                Some(Value::Object(p)) => p,
                Some(other) => {
                    m.insert("prompt".into(), other);
                    m
                }
                None => m,
            }
        }
        _ => return Err("This file isn't a ComfyUI workflow.".into()),
    };
    if v.is_empty() || v.len() > MAX_NODES || !v.values().all(|n| n["class_type"].is_string() && n["inputs"].is_object()) {
        return Err("This file isn't a ComfyUI workflow in API format.".into());
    }
    Ok(v)
}

pub fn class(node: &Value) -> &str {
    node["class_type"].as_str().unwrap_or("")
}

pub fn title(node: &Value) -> &str {
    node["_meta"]["title"].as_str().filter(|t| !t.is_empty()).unwrap_or_else(|| class(node))
}

/// `["4", 1]`: the value comes from output 1 of node 4.
pub fn link(v: &Value) -> Option<(&str, u64)> {
    match v.as_array()?.as_slice() {
        [Value::String(id), n] => Some((id, n.as_u64()?)),
        _ => None,
    }
}

/// The folder a model file input reads from, by the input's name.
fn folder(class: &str, input: &str) -> Option<&'static str> {
    Some(match input {
        "ckpt_name" => "checkpoints",
        "vae_name" => "vae",
        "unet_name" => "diffusion_models",
        "clip_name" if class == "CLIPVisionLoader" => "clip_vision",
        "clip_name" | "clip_name1" | "clip_name2" | "clip_name3" => "text_encoders",
        "control_net_name" => "controlnet",
        "bg_removal_name" => "background_removal",
        "model_name" if class == "LoadMoGeModel" => "geometry_estimation",
        "model_name" if class == "UpscaleModelLoader" => "upscale_models",
        i if i.starts_with("lora_name") => "loras",
        _ => return None,
    })
}

/// A file of the user's that a node reads: a picture or a sound beside the
/// workflow, uploaded when it runs.
pub fn reads_file(class: &str, input: &str) -> bool {
    matches!(
        (class, input),
        ("LoadImage" | "LoadImageMask", "image") | ("LoadAudio", "audio") | ("LoadVideo", "file")
    )
}

// Knobs: the inputs worth changing without looking at the nodes.

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Knob {
    pub name: String,
    /// Every node and input it sets.
    pub at: Vec<(String, String)>,
    pub value: Value,
}

const ORDER: [&str; 12] = [
    "picture", "prompt", "negative", "lyrics", "seconds", "width", "height", "model", "steps", "detail", "faces", "seed",
];

pub fn knobs(flow: &Flow) -> Vec<Knob> {
    let mut found: Vec<Knob> = Vec::new();
    let mut add = |name: &str, node: &str, input: &str| {
        let value = &flow[node]["inputs"][input];
        if name.is_empty() || value.is_null() || link(value).is_some() {
            return;
        }
        let at = (node.to_string(), input.to_string());
        match found.iter_mut().find(|k| k.name == name) {
            Some(k) if k.at.contains(&at) => {}
            Some(k) => k.at.push(at),
            None => found.push(Knob { name: name.into(), at: vec![at], value: value.clone() }),
        }
    };
    let named: Vec<_> = flow
        .iter()
        .filter_map(|(id, n)| Some((id, n["_meta"]["knobs"].as_object()?)))
        .collect();
    for (id, k) in &named {
        for (input, name) in *k {
            add(name.as_str().unwrap_or(""), id, input);
        }
    }
    if named.is_empty() {
        guess(flow, &mut add);
    }
    found.sort_by_key(|k| ORDER.iter().position(|o| *o == k.name).unwrap_or(ORDER.len()));
    found
}

/// The usual places, for a workflow that came from ComfyUI itself.
fn guess(flow: &Flow, add: &mut impl FnMut(&str, &str, &str)) {
    let has = |id: &str, i: &str| flow.get(id).is_some_and(|n| !n["inputs"][i].is_null() && link(&n["inputs"][i]).is_none());
    let mut prompt = None;
    for n in flow.values() {
        for side in ["positive", "negative"] {
            if let Some((from, _)) = link(&n["inputs"][side]) {
                if let Some((id, input)) = words(flow, from, 0) {
                    if side == "positive" {
                        prompt.get_or_insert_with(|| id.clone());
                        add("prompt", &id, input);
                    } else if prompt.as_ref() != Some(&id) {
                        add("negative", &id, input);
                    }
                }
            }
        }
    }
    let mut picture = false;
    for (id, n) in flow {
        let c = class(n);
        if prompt.is_none() && c.starts_with("CLIPTextEncode") && has(id, "text") {
            prompt = Some(id.clone());
            add("prompt", id, "text");
        }
        if c.contains("Latent") && c.starts_with("Empty") {
            for i in ["width", "height", "seconds"] {
                add(i, id, i);
            }
        }
        if !picture && reads_file(c, "image") {
            picture = true;
            add("picture", id, "image");
        }
        for (input, name) in [
            ("ckpt_name", "model"),
            ("unet_name", "model"),
            ("seed", "seed"),
            ("noise_seed", "seed"),
            ("steps", "steps"),
            ("lyrics", "lyrics"),
        ] {
            add(name, id, input);
        }
    }
}

/// Follow a link back to the node that holds the words.
fn words(flow: &Flow, id: &str, deep: usize) -> Option<(String, &'static str)> {
    let n = flow.get(id)?;
    for input in ["text", "caption", "prompt", "tags"] {
        if n["inputs"][input].is_string() {
            return Some((id.to_string(), input));
        }
    }
    if deep > 12 || class(n).contains("ZeroOut") {
        return None;
    }
    ["conditioning", "positive", "text"]
        .iter()
        .filter_map(|i| link(&n["inputs"][*i]))
        .find_map(|(from, _)| words(flow, from, deep + 1))
}

/// Set a knob everywhere it stands. Numbers stay whole where they were whole.
pub fn set(flow: &mut Flow, name: &str, to: &Value) -> Result<(), String> {
    let all = knobs(flow);
    let Some(k) = all.iter().find(|k| k.name == name) else {
        let names: Vec<_> = all.iter().map(|k| k.name.as_str()).collect();
        return Err(format!("This workflow has no {name}. It has: {}.", names.join(", ")));
    };
    for (node, input) in &k.at {
        let at = &mut flow[node]["inputs"][input];
        let v = match (&*at, to) {
            (Value::Number(was), Value::Number(n)) => {
                if was.is_f64() {
                    json!(n.as_f64())
                } else {
                    let whole = n.as_u64().or_else(|| n.as_f64().filter(|f| *f >= 0.0).map(|f| f.round() as u64));
                    json!(whole.ok_or(format!("{name} has to be a whole number."))?)
                }
            }
            (Value::Number(_), _) => return Err(format!("{name} has to be a number.")),
            (Value::String(_), Value::String(s)) => json!(s),
            (Value::String(_), _) => return Err(format!("{name} has to be text.")),
            (_, v) => v.clone(),
        };
        *at = v;
    }
    Ok(())
}

// LoRAs: small add-on models that sit between a model and what uses it.

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Lora {
    pub node: String,
    pub name: String,
    pub strength: f64,
}

fn is_lora(n: &Value) -> bool {
    matches!(class(n), "LoraLoader" | "LoraLoaderModelOnly")
}

pub fn loras(flow: &Flow) -> Vec<Lora> {
    flow.iter()
        .filter(|(_, n)| is_lora(n))
        .map(|(id, n)| Lora {
            node: id.clone(),
            name: n["inputs"]["lora_name"].as_str().unwrap_or("").into(),
            strength: n["inputs"]["strength_model"].as_f64().unwrap_or(1.0),
        })
        .collect()
}

/// Whether there's a model a LoRA could go on.
pub fn takes_lora(flow: &Flow) -> bool {
    base(flow).is_some()
}

fn base(flow: &Flow) -> Option<(String, bool)> {
    let of = |c: &str| flow.iter().find(|(_, n)| class(n) == c).map(|(id, _)| id.clone());
    let ckpt = of("CheckpointLoaderSimple").filter(|id| {
        // Not a song model: LoRAs for those are another thing.
        flow.values().any(|n| {
            class(n).starts_with("CLIPTextEncode") && (link(&n["inputs"]["clip"]).is_some_and(|(f, _)| f == id || flow.get(f).is_some_and(is_lora)))
        })
    });
    ckpt.map(|id| (id, true)).or_else(|| Some((of("UNETLoader")?, false)))
}

/// The model it paints with, and whether that's a whole checkpoint.
pub fn model(flow: &Flow) -> Option<(String, bool)> {
    let (id, whole) = base(flow)?;
    let input = if whole { "ckpt_name" } else { "unet_name" };
    Some((flow[&id]["inputs"][input].as_str()?.into(), whole))
}

pub fn add_lora(flow: &mut Flow, name: &str, strength: f64) -> Result<String, String> {
    let (start, clip) = base(flow).ok_or("This workflow has no model a LoRA can go on.")?;
    // Past the LoRAs that are already on it.
    let mut last = start.clone();
    while let Some((id, _)) = flow
        .iter()
        .find(|(_, n)| is_lora(n) && link(&n["inputs"]["model"]).is_some_and(|(f, _)| f == last))
    {
        last = id.clone();
    }
    let next = flow.keys().filter_map(|k| k.parse::<u64>().ok()).max().unwrap_or(0) + 1;
    let new = next.to_string();
    // A checkpoint's third output (its picture decoder) stays where it is.
    let passes = |out: u64| out == 0 || (clip && out == 1);
    for n in flow.values_mut() {
        let Some(inputs) = n["inputs"].as_object_mut() else { continue };
        for v in inputs.values_mut() {
            if link(v).is_some_and(|(f, out)| f == last && passes(out)) {
                v[0] = json!(new);
            }
        }
    }
    let mut inputs = json!({ "model": [last, 0], "lora_name": name, "strength_model": strength });
    if clip {
        inputs["clip"] = json!([last, 1]);
        inputs["strength_clip"] = json!(strength);
    }
    flow.insert(
        new.clone(),
        json!({
            "class_type": if clip { "LoraLoader" } else { "LoraLoaderModelOnly" },
            "inputs": inputs,
            "_meta": { "title": "LoRA" }
        }),
    );
    Ok(new)
}

pub fn remove_lora(flow: &mut Flow, node: &str) -> Result<(), String> {
    let n = flow.get(node).filter(|n| is_lora(n)).ok_or("That LoRA isn't in the workflow any more.")?;
    let (model, clip) = (n["inputs"]["model"].clone(), n["inputs"]["clip"].clone());
    flow.remove(node);
    for n in flow.values_mut() {
        let Some(inputs) = n["inputs"].as_object_mut() else { continue };
        for v in inputs.values_mut() {
            match link(v) {
                Some((f, 0)) if f == node => *v = model.clone(),
                Some((f, _)) if f == node => *v = clip.clone(),
                _ => {}
            }
        }
    }
    Ok(())
}

// What ComfyUI says about each kind of node, and what doesn't fit it.

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Field {
    pub name: String,
    /// int, float, text, bool, choice, picture or link.
    pub kind: &'static str,
    pub value: Value,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<Value>,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub step: Option<f64>,
    pub multiline: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Need {
    pub file: String,
    pub folder: String,
    pub size: u64,
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    pub node: String,
    pub input: Option<String>,
    pub text: String,
    /// A model file that isn't on this computer.
    pub need: Option<Need>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeLook {
    pub id: String,
    pub class: String,
    pub title: String,
    /// Installed as an add-on, not part of ComfyUI.
    pub add_on: bool,
    /// Runs on someone's servers and costs money.
    pub paid: bool,
    pub output: bool,
    pub fields: Vec<Field>,
}

/// `/object_info` for the classes in a workflow. `None`: ComfyUI doesn't
/// have that node.
pub type Info = BTreeMap<String, Option<Value>>;

fn spec_parts(spec: &Value) -> (Value, Value) {
    (spec[0].clone(), spec.get(1).cloned().unwrap_or(Value::Null))
}

fn options(kind: &Value, more: &Value) -> Option<Vec<Value>> {
    if let Some(list) = kind.as_array() {
        return Some(list.clone());
    }
    match kind.as_str()? {
        "COMBO" => Some(more["options"].as_array().cloned().unwrap_or_default()),
        "COMFY_DYNAMICCOMBO_V3" => Some(
            more["options"]
                .as_array()
                .map(|a| a.iter().map(|o| o["key"].clone()).collect())
                .unwrap_or_default(),
        ),
        _ => None,
    }
}

/// The inputs a node takes, in ComfyUI's order: name, spec, required.
fn inputs_of(info: &Value, node: &Value) -> Vec<(String, Value, bool)> {
    let mut out = Vec::new();
    for (part, required) in [("required", true), ("optional", false)] {
        let Some(all) = info["input"][part].as_object() else { continue };
        let mut names: Vec<&str> = info["input_order"][part]
            .as_array()
            .map(|a| a.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        names.extend(all.keys().map(String::as_str).filter(|k| !names.contains(k)).collect::<Vec<_>>());
        for name in names {
            if let Some(spec) = all.get(name) {
                push(&mut out, name.to_string(), spec, required, node, 0);
            }
        }
    }
    out
}

/// A choice that brings inputs of its own names them `choice.input`.
fn push(out: &mut Vec<(String, Value, bool)>, name: String, spec: &Value, required: bool, node: &Value, deep: usize) {
    let (kind, more) = spec_parts(spec);
    out.push((name.clone(), spec.clone(), required));
    if kind != "COMFY_DYNAMICCOMBO_V3" || deep > 3 {
        return;
    }
    let picked = &node["inputs"][&name];
    let Some(o) = more["options"].as_array().and_then(|a| a.iter().find(|o| o["key"] == *picked)) else {
        return;
    };
    for (part, required) in [("required", true), ("optional", false)] {
        for (sub, spec) in o["inputs"][part].as_object().into_iter().flatten() {
            push(out, format!("{name}.{sub}"), spec, required, node, deep + 1);
        }
    }
}

/// The file a workflow means, among those ComfyUI has: the same name, with
/// either kind of slash, or the only one with that name in another folder.
pub fn same_file<'a>(want: &str, have: &'a [Value]) -> Option<&'a str> {
    let plain = |s: &str| s.replace('\\', "/").to_lowercase();
    let last = |s: &str| plain(s).rsplit('/').next().unwrap_or("").to_string();
    let names: Vec<&str> = have.iter().filter_map(Value::as_str).collect();
    if let Some(n) = names.iter().find(|n| **n == want).or_else(|| names.iter().find(|n| plain(n) == plain(want))) {
        return Some(n);
    }
    let mut same = names.iter().filter(|n| last(n) == last(want));
    match (same.next(), same.next()) {
        (Some(one), None) if !want.is_empty() => Some(one),
        _ => None,
    }
}

pub fn look(flow: &Flow, info: Option<&Info>, here: impl Fn(&str) -> bool) -> (Vec<NodeLook>, Vec<Problem>) {
    let (mut nodes, mut problems) = (Vec::new(), Vec::new());
    for (id, n) in flow {
        let c = class(n);
        let known = info.map(|i| i.get(c).cloned().flatten());
        let mut bad = |input: Option<&str>, text: String, need: Option<Need>| {
            problems.push(Problem { node: id.clone(), input: input.map(String::from), text, need });
        };
        for (input, v) in n["inputs"].as_object().into_iter().flatten() {
            if link(v).is_some_and(|(from, _)| !flow.contains_key(from)) {
                bad(Some(input), format!("{}: its {input} comes from a node that isn't there.", title(n)), None);
            }
            if reads_file(c, input) && link(v).is_none() {
                let name = v.as_str().unwrap_or("");
                let have = known.as_ref().and_then(|k| k.as_ref()).is_some_and(|k| {
                    let (kind, more) = spec_parts(&k["input"]["required"][input]);
                    options(&kind, &more).is_some_and(|o| o.contains(v))
                });
                if name.is_empty() {
                    bad(Some(input), "Choose your picture first.".replace("picture", if input == "audio" { "sound" } else { "picture" }), None);
                } else if !have && !here(name) {
                    bad(Some(input), format!("{name} isn't beside the workflow."), None);
                }
            }
        }
        let mut fields = Vec::new();
        match &known {
            Some(None) => bad(
                None,
                format!("Your ComfyUI doesn't have the node {c}. Update ComfyUI, or install the add-on it belongs to."),
                None,
            ),
            Some(Some(k)) => {
                for (name, spec, required) in inputs_of(k, n) {
                    let v = &n["inputs"][&name];
                    let (kind, more) = spec_parts(&spec);
                    let list = options(&kind, &more);
                    let read = reads_file(c, &name);
                    if v.is_null() {
                        if required {
                            bad(Some(&name), format!("{} needs its {name}.", title(n)), None);
                        }
                        continue;
                    }
                    let mut f = Field {
                        name: name.clone(),
                        kind: "link",
                        value: v.clone(),
                        options: Vec::new(),
                        min: more["min"].as_f64(),
                        max: more["max"].as_f64(),
                        step: more["step"].as_f64(),
                        multiline: more["multiline"] == true,
                    };
                    if link(v).is_none() {
                        f.kind = match (kind.as_str(), &list) {
                            _ if read => "picture",
                            (_, Some(_)) => "choice",
                            (Some("INT"), _) => "int",
                            (Some("FLOAT"), _) => "float",
                            (Some("BOOLEAN"), _) => "bool",
                            _ => "text",
                        };
                        if let (Some(list), false) = (list, read) {
                            check_choice(n, &name, v, &list, &mut bad);
                            f.options = list;
                        }
                        if let Some(x) = v.as_f64() {
                            if f.min.is_some_and(|m| x < m) || f.max.is_some_and(|m| x > m) {
                                let (lo, hi) = (f.min.unwrap_or(f64::MIN), f.max.unwrap_or(f64::MAX));
                                bad(Some(&name), format!("{}: {name} is {x}, and it goes from {lo} to {hi}.", title(n)), None);
                            }
                        }
                    }
                    fields.push(f);
                }
            }
            None => {
                for (name, v) in n["inputs"].as_object().into_iter().flatten() {
                    fields.push(Field {
                        name: name.clone(),
                        kind: match v {
                            _ if link(v).is_some() => "link",
                            _ if reads_file(c, name) => "picture",
                            Value::Bool(_) => "bool",
                            Value::Number(x) if x.is_f64() => "float",
                            Value::Number(_) => "int",
                            _ => "text",
                        },
                        value: v.clone(),
                        options: Vec::new(),
                        min: None,
                        max: None,
                        step: None,
                        multiline: v.as_str().is_some_and(|s| s.len() > 60 || s.contains('\n')),
                    });
                }
            }
        }
        let k = known.flatten().unwrap_or(Value::Null);
        let module = k["python_module"].as_str().unwrap_or("");
        nodes.push(NodeLook {
            id: id.clone(),
            class: c.into(),
            title: title(n).into(),
            add_on: module.starts_with("custom_nodes"),
            paid: k["api_node"] == true || module.starts_with("comfy_api_nodes"),
            output: k["output_node"] == true,
            fields,
        });
    }
    (nodes, problems)
}

fn check_choice(n: &Value, name: &str, v: &Value, list: &[Value], bad: &mut impl FnMut(Option<&str>, String, Option<Need>)) {
    if list.contains(v) {
        return;
    }
    let want = v.as_str().unwrap_or("");
    let from = &n["_meta"]["files"][name];
    match folder(class(n), name) {
        Some(_) if same_file(want, list).is_some() => {}
        Some(f) => {
            let need = Need {
                file: want.into(),
                folder: from["folder"].as_str().unwrap_or(f).into(),
                size: from["size"].as_u64().unwrap_or(0),
                // Only ever a page on the site the recipes use: a workflow from
                // elsewhere can't put its own link on a Download button.
                url: from["url"]
                    .as_str()
                    .filter(|u| u.starts_with("https://huggingface.co/"))
                    .unwrap_or("")
                    .into(),
            };
            bad(Some(name), format!("ComfyUI doesn't have {want} in models/{}.", need.folder), Some(need));
        }
        None => bad(Some(name), format!("{}: {name} can't be {v} in this ComfyUI.", title(n)), None),
    }
}

/// What goes to ComfyUI: only what it reads, with file names as it spells
/// them and `files` (uploaded pictures) in place of local names.
pub fn to_send(flow: &Flow, info: &Info, files: &BTreeMap<String, String>) -> Value {
    let mut out = Map::new();
    for (id, n) in flow {
        let c = class(n);
        let mut inputs = n["inputs"].clone();
        for (name, v) in inputs.as_object_mut().into_iter().flatten() {
            let Some(s) = v.as_str() else { continue };
            if reads_file(c, name) {
                if let Some(up) = files.get(s) {
                    *v = json!(up);
                }
            } else if folder(c, name).is_some() {
                let k = info.get(c).cloned().flatten().unwrap_or(Value::Null);
                let list = inputs_of(&k, n)
                    .into_iter()
                    .find(|(i, _, _)| i == name)
                    .and_then(|(_, spec, _)| {
                        let (kind, more) = spec_parts(&spec);
                        options(&kind, &more)
                    });
                if let Some(real) = list.as_deref().and_then(|l| same_file(s, l)) {
                    *v = json!(real);
                }
            }
        }
        out.insert(id.clone(), json!({ "class_type": c, "inputs": inputs, "_meta": { "title": title(n) } }));
    }
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picture() -> Flow {
        parse(include_str!("../recipes/picture.comfy.json")).unwrap()
    }
    fn knob(f: &Flow, name: &str) -> Value {
        knobs(f).into_iter().find(|k| k.name == name).map_or(Value::Null, |k| k.value)
    }
    fn id_of(f: &Flow, c: &str) -> String {
        f.iter().find(|(_, n)| class(n) == c).unwrap().0.clone()
    }

    #[test]
    fn says_what_a_file_is_when_it_isnt_a_workflow_it_can_run() {
        assert!(parse(r#"{"nodes": [], "links": []}"#).unwrap_err().contains("Export (API)"));
        assert!(parse(r#"{"a": 1}"#).is_err());
        assert!(parse("{}").is_err());
        assert!(parse("[1]").is_err());
        // What ComfyUI's history holds wraps it.
        let f = parse(r#"{"prompt": {"1": {"class_type": "X", "inputs": {}}}}"#).unwrap();
        assert_eq!(class(&f["1"]), "X");
    }

    #[test]
    fn one_knob_sets_every_place_and_keeps_its_kind_of_number() {
        let mut f = parse(include_str!("../recipes/song.comfy.json")).unwrap();
        set(&mut f, "seed", &json!(42)).unwrap();
        set(&mut f, "seconds", &json!(90)).unwrap();
        let seeds: Vec<_> = f.values().filter_map(|n| n["inputs"].get("seed")).collect();
        assert_eq!(seeds, [&json!(42), &json!(42), &json!(42)]);
        assert_eq!(f.values().filter(|n| n["inputs"]["duration"] == json!(90.0)).count(), 2);
        assert!(set(&mut f, "width", &json!(5)).unwrap_err().contains("lyrics"));
        assert!(set(&mut f, "seed", &json!("x")).is_err());
        assert!(set(&mut f, "seed", &json!(-4)).is_err());
    }

    #[test]
    fn finds_the_knobs_of_a_workflow_from_comfyui() {
        let mut f = picture();
        for n in f.values_mut() {
            n["_meta"].as_object_mut().unwrap().remove("knobs");
        }
        let names: Vec<_> = knobs(&f).into_iter().map(|k| k.name).collect();
        assert_eq!(names, ["prompt", "negative", "width", "height", "model", "steps", "seed"]);
        assert!(knob(&f, "prompt").as_str().unwrap().contains("harbour"));
        assert!(knob(&f, "negative").as_str().unwrap().contains("blurry"));
    }

    #[test]
    fn loras_go_on_in_a_row_and_come_off_again() {
        let mut f = picture();
        let before = f.clone();
        let (model, sampler) = (id_of(&f, "CheckpointLoaderSimple"), id_of(&f, "KSampler"));
        let a = add_lora(&mut f, "me.safetensors", 0.8).unwrap();
        let b = add_lora(&mut f, "style.safetensors", 0.5).unwrap();
        assert_eq!(f[&a]["inputs"]["model"], json!([model, 0]));
        assert_eq!(f[&b]["inputs"]["model"], json!([a, 0]));
        assert_eq!(f[&sampler]["inputs"]["model"], json!([b, 0]));
        // Both text boxes read through them, the decoder stays the model's own.
        assert_eq!(f.values().filter(|n| class(n) == "CLIPTextEncode" && n["inputs"]["clip"] == json!([b, 1])).count(), 2);
        assert_eq!(f[&id_of(&f, "VAEDecode")]["inputs"]["vae"], json!([model, 2]));
        assert_eq!(loras(&f).len(), 2);
        remove_lora(&mut f, &a).unwrap();
        assert_eq!(f[&b]["inputs"]["clip"], json!([model, 1]));
        remove_lora(&mut f, &b).unwrap();
        assert_eq!(f, before);
        assert!(remove_lora(&mut f, &sampler).is_err());
        // The other kind of model takes one too, a song doesn't.
        let mut fast = parse(include_str!("../recipes/picture-fast.comfy.json")).unwrap();
        let l = add_lora(&mut fast, "x", 1.0).unwrap();
        assert_eq!(class(&fast[&l]), "LoraLoaderModelOnly");
        assert!(!takes_lora(&parse(include_str!("../recipes/song.comfy.json")).unwrap()));
    }

    #[test]
    fn finds_a_file_under_windows_slashes_or_in_another_folder() {
        let have = [json!(r"SDXL\base.safetensors"), json!("a/x.safetensors"), json!("b/x.safetensors")];
        assert_eq!(same_file("SDXL/base.safetensors", &have), Some(r"SDXL\base.safetensors"));
        assert_eq!(same_file("base.safetensors", &have), Some(r"SDXL\base.safetensors"));
        assert_eq!(same_file("x.safetensors", &have), None, "two of them: ask");
        assert_eq!(same_file("", &have), None);
    }

    fn info() -> Info {
        let mut i = Info::new();
        i.insert("CheckpointLoaderSimple".into(), Some(json!({ "input": { "required": { "ckpt_name": [["XL\\sd_xl_base_1.0.safetensors"]] } }, "python_module": "nodes" })));
        i.insert("CLIPTextEncode".into(), Some(json!({ "input": { "required": { "text": ["STRING", { "multiline": true }], "clip": ["CLIP"] } } })));
        i.insert("EmptyLatentImage".into(), Some(json!({ "input": { "required": { "width": ["INT", { "min": 16, "max": 2048 }], "height": ["INT", {}], "batch_size": ["INT", {}] } } })));
        i.insert("KSampler".into(), Some(json!({ "input": { "required": { "sampler_name": ["COMBO", { "options": ["euler"] }] } } })));
        i.insert("VAEDecode".into(), None);
        i.insert("SaveImage".into(), Some(json!({ "input": { "required": { "images": ["IMAGE"] } }, "output_node": true, "python_module": "custom_nodes.x" })));
        i
    }

    #[test]
    fn says_what_doesnt_fit_this_comfyui_in_plain_words() {
        let mut f = picture();
        set(&mut f, "width", &json!(9000)).unwrap();
        let (nodes, problems) = look(&f, Some(&info()), |_| false);
        let all: Vec<_> = problems.iter().map(|p| p.text.as_str()).collect();
        assert_eq!(all.len(), 3, "{all:?}");
        assert!(all.iter().any(|t| t.contains("doesn't have the node VAEDecode")));
        assert!(all.iter().any(|t| t.contains("sampler_name can't be")));
        assert!(all.iter().any(|t| t.contains("width is 9000")));
        assert!(nodes.iter().any(|n| n.add_on && n.output));
        // The model is there, in a folder of its own, and is sent by that name.
        let sent = to_send(&f, &info(), &BTreeMap::new());
        assert_eq!(sent[id_of(&f, "CheckpointLoaderSimple")]["inputs"]["ckpt_name"], json!("XL\\sd_xl_base_1.0.safetensors"));
        assert!(sent.as_object().unwrap().values().all(|n| n["_meta"].as_object().unwrap().len() == 1));
    }

    #[test]
    fn a_missing_model_says_where_it_goes_and_links_only_to_the_known_site() {
        let mut f = picture();
        let mut i = info();
        i.insert("CheckpointLoaderSimple".into(), Some(json!({ "input": { "required": { "ckpt_name": [["other.safetensors"]] } } })));
        let need = |f: &Flow, i: &Info| look(f, Some(i), |_| false).1.into_iter().find_map(|p| p.need).unwrap();
        let n = need(&f, &i);
        assert_eq!((n.folder.as_str(), n.size > 6_000_000_000), ("checkpoints", true));
        assert!(n.url.starts_with("https://huggingface.co/stabilityai/"));
        let id = id_of(&f, "CheckpointLoaderSimple");
        f[&id]["_meta"]["files"]["ckpt_name"]["url"] = json!("https://example.com/x");
        assert_eq!(need(&f, &i).url, "");
    }

    #[test]
    fn choices_that_bring_inputs_of_their_own_show_them() {
        let i: Info = [(
            "Save".to_string(),
            Some(json!({ "input": { "required": { "format": ["COMFY_DYNAMICCOMBO_V3", { "options": [
                { "key": "flac", "inputs": { "required": {} } },
                { "key": "mp3", "inputs": { "required": { "quality": ["COMBO", { "options": ["V0", "320k"] }] } } }
            ] }] } } })),
        )]
        .into();
        let f = parse(r#"{"1": {"class_type": "Save", "inputs": {"format": "mp3", "format.quality": "V9"}}}"#).unwrap();
        let (nodes, problems) = look(&f, Some(&i), |_| false);
        assert_eq!(nodes[0].fields.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["format", "format.quality"]);
        assert_eq!(problems.len(), 1);
        let f = parse(r#"{"1": {"class_type": "Save", "inputs": {"format": "mp3"}}}"#).unwrap();
        assert!(look(&f, Some(&i), |_| false).1[0].text.contains("format.quality"));
    }

    #[test]
    fn a_picture_has_to_be_chosen_and_be_there() {
        let f = parse(r#"{"1": {"class_type": "LoadImage", "inputs": {"image": ""}}}"#).unwrap();
        assert_eq!(look(&f, None, |_| false).1[0].text, "Choose your picture first.");
        let f = parse(r#"{"1": {"class_type": "LoadImage", "inputs": {"image": "bag.jpg"}}}"#).unwrap();
        assert_eq!(look(&f, None, |_| false).1.len(), 1);
        assert!(look(&f, None, |n| n == "bag.jpg").1.is_empty());
    }
}
