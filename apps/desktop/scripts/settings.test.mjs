import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { findSettings, SECTIONS, SETTINGS, startOf } from "../src/components/settingsIndex.ts";

const FILES = ["SettingsDialog", "VoiceSettings", "CommandSettings", "Teach"];

/** The names given to the setting rows in the code. */
function onScreen() {
  const names = [];
  for (const f of FILES) {
    const src = readFileSync(new URL(`../src/components/${f}.tsx`, import.meta.url), "utf8");
    for (const [, attrs] of src.matchAll(/<(?:Row|Toggle|Slider)\b([\s\S]*?\blabel="[^"]+")/g)) {
      names.push(attrs.match(/\blabel="([^"]+)"$/)[1]);
    }
  }
  return names;
}

test("search knows every setting, and only settings that exist", () => {
  assert.deepEqual([...onScreen()].sort(), SETTINGS.map((s) => s.label).sort());
});

test("every section has settings", () => {
  for (const s of SECTIONS) assert.ok(SETTINGS.some((x) => x.section === s.id), s.title);
});

test("search finds a setting by its name or by another word for it", () => {
  assert.equal(findSettings("wake words")[0].label, "Wake words");
  assert.equal(findSettings("dark")[0].label, "Theme");
  assert.equal(findSettings("hotkey").some((s) => s.label === "Key to hold"), true);
  assert.deepEqual(findSettings("wake", ["companion"]), []);
  assert.deepEqual(findSettings("  "), []);
});

test("going to a setting with choices starts on the one that's picked", () => {
  const row = (has) => ({ querySelector: (q) => (q.includes("aria-checked") ? (has.picked ?? null) : (has.first ?? null)) });
  assert.equal(startOf(row({ picked: "tide", first: "switchboard" })), "tide");
  assert.equal(startOf(row({ first: "switch" })), "switch");
  assert.equal(startOf(row({})), null);
});
