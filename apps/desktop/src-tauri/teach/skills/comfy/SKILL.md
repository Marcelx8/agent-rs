---
name: comfy
description: Make or change a ComfyUI workflow as a .comfy.json file that the user runs on their own graphics card from the Studio beside the chat. Use when they ask for a realistic or painted picture, a change to a photo, a 3D model from a photo, or a song with singing, when a game or page needs such art, or to change a .comfy.json file. Not for icons, shapes, diagrams or simple 3D: code is quicker for those.
---

# A workflow is one JSON file

`<name>.comfy.json` is a ComfyUI workflow in its API format: a map from node id to `class_type` and `inputs`. An input is a value, or `["4", 0]` for output 0 of node 4. The Studio shows it as a short form or as nodes, runs it on the ComfyUI on this computer, and saves what it makes beside the file. You write or change the file; the user presses Run. You can't run it from here.

If the main session asked you for the art, tell it which recipe and prompt you'd use: it can start one itself.

## Changing one

Read the file, change the values that were asked for and leave the rest: ids, links and `_meta` (names, which inputs the form shows, where model files come from) stay as they are.

- **Prompt:** the node whose `_meta.knobs` names `prompt`. Write it in full: subject, setting, light, lens or painting style.
- **Keep the picture, change one thing:** keep `seed` and change only the words.
- **Size:** SDXL wants about a million pixels, in steps of 64: 1024x1024, 1152x896, 1344x768, or turned.
- **LoRA:** it only works on the kind of model it was made for: an SDXL LoRA does nothing useful on FLUX, and the other way round. Go by the file's name or ask. A `LoraLoader` node between the checkpoint and everything that used its outputs 0 (model) and 1 (clip). Output 2 (vae) stays on the checkpoint.

```json
"20": {
  "class_type": "LoraLoader",
  "inputs": { "model": ["4", 0], "clip": ["4", 1], "lora_name": "me.safetensors", "strength_model": 0.8, "strength_clip": 0.8 },
  "_meta": { "title": "LoRA" }
}
```

## A new one: SDXL picture

```json
{
  "4": { "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": "sd_xl_base_1.0.safetensors" }, "_meta": { "title": "Model", "knobs": { "ckpt_name": "model" } } },
  "5": { "class_type": "EmptyLatentImage", "inputs": { "width": 1152, "height": 896, "batch_size": 1 }, "_meta": { "title": "Size", "knobs": { "width": "width", "height": "height" } } },
  "6": { "class_type": "CLIPTextEncode", "inputs": { "clip": ["4", 1], "text": "A quiet harbour at dawn, fishing boats, soft fog, 35mm photo" }, "_meta": { "title": "What you want", "knobs": { "text": "prompt" } } },
  "7": { "class_type": "CLIPTextEncode", "inputs": { "clip": ["4", 1], "text": "blurry, watermark, text" }, "_meta": { "title": "What to avoid", "knobs": { "text": "negative" } } },
  "3": { "class_type": "KSampler", "inputs": { "model": ["4", 0], "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["5", 0], "seed": 41, "steps": 28, "cfg": 6.5, "sampler_name": "dpmpp_2m", "scheduler": "karras", "denoise": 1 }, "_meta": { "title": "Paint", "knobs": { "seed": "seed", "steps": "steps" } } },
  "8": { "class_type": "VAEDecode", "inputs": { "samples": ["3", 0], "vae": ["4", 2] }, "_meta": { "title": "Develop" } },
  "9": { "class_type": "SaveImage", "inputs": { "images": ["8", 0], "filename_prefix": "starleap/picture" }, "_meta": { "title": "Save" } }
}
```

## FLUX (flux1-dev)

It follows long, plain sentences: say what is where, the light and the camera, as you'd tell a person. Comma lists of tags and quality words ("masterpiece, 8k") make it worse. There is no negative prompt, so say what should be there instead of what shouldn't.

The user starts one from the Studio's New menu ("Picture with FLUX"). In that file: `cfg` stays 1, sampler `euler`, scheduler `simple`, 20 to 28 steps. How closely it follows the words is `guidance` on the `FluxGuidance` node: 3.5, lower (2 to 2.5) for a photo that looks less polished. Never turn `cfg` up instead: it doubles the time and burns the colors.

For anything else (a photo to 3D, a song, changing a picture) don't write the nodes from memory: they change between versions. Tell the user to start it from the Studio's New menu, or ask the main session, then change that file.

A `LoadImage` node's `image` is the name of a picture beside the workflow, or a path inside the project.

Only use node classes that come with ComfyUI. Never add a custom node, download a model or call a paid online node unless the user asked for that one.
