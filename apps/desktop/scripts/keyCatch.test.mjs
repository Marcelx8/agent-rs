import assert from "node:assert/strict";
import { test } from "node:test";
import { accelerator, keyCatcher } from "../src/keyCatch.ts";

const key = (code, mods = "") => ({ code, ctrlKey: mods.includes("c"), altKey: mods.includes("a"), shiftKey: mods.includes("s"), metaKey: false });

test("reads a combination, and wants a modifier with a letter", () => {
  assert.equal(accelerator(key("KeyV", "ca")), "Ctrl+Alt+V");
  assert.equal(accelerator(key("F9")), "F9");
  assert.equal(accelerator(key("KeyV")), null);
});

test("a key that only comes up was taken by another app", () => {
  const k = keyCatcher();
  assert.equal(k.down(key("ControlLeft", "c")), null);
  assert.equal(k.down(key("AltLeft", "ca")), null);
  assert.equal(k.up(key("Space", "ca")), "Ctrl+Alt+Space");
});

test("also when the modifiers are let go first", () => {
  const k = keyCatcher();
  k.down(key("ControlLeft", "c"));
  k.down(key("AltLeft", "ca"));
  assert.equal(k.up(key("AltLeft", "c")), null);
  assert.equal(k.up(key("ControlLeft")), null);
  assert.equal(k.up(key("F10")), "Ctrl+Alt+F10");
});

test("a normal press, or the Enter that opened the box, isn't taken", () => {
  const k = keyCatcher();
  assert.equal(k.up(key("Enter")), null);
  k.down(key("ControlLeft", "c"));
  assert.equal(k.down(key("KeyB", "c")), "Ctrl+B");
  assert.equal(k.up(key("KeyB", "c")), null);
});
