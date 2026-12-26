// A lock taken in the middle of a statement is held to its end. Asking the
// store for something else inside that statement waits on itself, for good.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const src = new URL("../src-tauri/src/", import.meta.url);
const again = /\b(core|self)\.(settings|task|update_task)\(/;

/** Statements that lock the store, from the lock to where it's let go. */
function held(text) {
  const out = [];
  for (const m of text.matchAll(/\.store\s*\.lock\(\)/g)) {
    let depth = 0;
    let i = m.index + m[0].length;
    const from = i;
    for (; i < text.length; i++) {
      const c = text[i];
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) {
        if (--depth < 0) break;
      } else if (c === ";" && depth === 0) break;
    }
    out.push({ line: text.slice(0, m.index).split("\n").length, code: text.slice(from, i) });
  }
  return out;
}

test("the check sees a statement that waits on itself", () => {
  const bad = "let t = core\n.store\n.lock()\n.unwrap()\n.create(New { level: core.settings().level });";
  assert.ok(held(bad).some((s) => again.test(s.code)));
  assert.ok(!held("let a = core.store.lock().unwrap().x();\nlet b = core.settings();").some((s) => again.test(s.code)));
});

test("nothing asks the store again while holding it", () => {
  const found = readdirSync(src)
    .filter((f) => f.endsWith(".rs"))
    .flatMap((f) => held(readFileSync(new URL(f, src), "utf8")).filter((s) => again.test(s.code)).map((s) => `${f}:${s.line}`));
  assert.deepEqual(found, []);
});
