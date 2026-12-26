import assert from "node:assert/strict";
import { test } from "node:test";
import { groupFiles, slowCard, tookWords, tooOld } from "../src/comfy/fit.ts";

const look = (family, broken = null) => ({ family, broken });

test("the LoRAs that fit come first, and broken ones can't be chosen", () => {
  const looks = { a: look("SDXL"), b: look("FLUX"), c: look(null), d: look("FLUX", "This download never finished") };
  assert.deepEqual(groupFiles(["a", "b", "c", "d", "e"], looks, "FLUX"), [
    { label: "Fits this FLUX model", names: ["b"] },
    { label: "Can't tell what it's for", names: ["c", "e"] },
    { label: "For SDXL, not this model", names: ["a"] },
    { label: "Damaged or half downloaded", names: ["d"], broken: true },
  ]);
  assert.deepEqual(groupFiles(["c", "a", "b"], looks, null).map((g) => g.label), ["FLUX", "SDXL", "Can't tell what it's for"]);
});

test("says how long a run took", () => {
  assert.equal(tookWords(200), "1 s");
  assert.equal(tookWords(41_600), "42 s");
  assert.equal(tookWords(125_000), "2:05 min");
  assert.equal(tookWords(59_700), "1:00 min");
});

test("knows an older PyTorch or CUDA that switches the fast code off", () => {
  assert.match(slowCard("2.7.1+cu118"), /PyTorch 2\.7 with CUDA 11\.8/);
  assert.match(slowCard("2.7.1+cu118"), /only a little slower/);
  assert.match(slowCard("2.7.1+cu130"), /2\.7/);
  assert.match(slowCard("2.12.0+cu128"), /12\.8/);
  assert.equal(slowCard("2.12.0+cu130"), null);
  // Not an Nvidia build, or it doesn't say: no guess.
  assert.equal(slowCard("2.9.0+cpu"), null);
  assert.equal(slowCard("2.9.0"), null);
  assert.equal(slowCard(""), null);
});

test("an old ComfyUI gets one line, and only when that is the reason", () => {
  const lacks = ["Your ComfyUI doesn't have the node X. Update ComfyUI, or install the add-on it belongs to."];
  assert.match(tooOld(lacks, "0.46.0", "0.49.0", "Songs"), /^Songs need ComfyUI 0\.49\.0 or newer, and this one is 0\.46\.0\./);
  assert.equal(tooOld(lacks, "0.50.0", "0.49.0", "Songs"), null);
  assert.equal(tooOld(["Other"], "0.46.0", "0.49.0", "Songs"), null);
  assert.equal(tooOld(lacks, "", "0.49.0", "Songs"), null);
});
