// React counts a component's hooks. One that sits below an early return takes
// the whole window down the first time that return isn't taken.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const src = new URL("../src/", import.meta.url);

/** Hooks called at the top of a function, after a line that can leave it. */
function late(text) {
  const out = [];
  let left = false;
  text.split("\n").forEach((l, i) => {
    if (/^(export )?(default )?(function \w+|const \w+ = )/.test(l)) left = false;
    else if (/^  (if .*\) )?return\b/.test(l)) left = true;
    else if (left && /^  (const .*= )?use[A-Z]\w*[(<]/.test(l)) out.push(i + 1);
  });
  return out;
}

test("the check sees a hook below a way out", () => {
  assert.deepEqual(late("function A() {\n  if (!x) return null;\n  const y = useThing();\n}"), [3]);
  assert.deepEqual(late("function A() {\n  const y = useThing();\n  if (!x) return null;\n}\nfunction B() {\n  useThing();\n}"), []);
});

test("every hook comes before the first way out", () => {
  const found = readdirSync(src, { recursive: true })
    .filter((f) => /\.tsx?$/.test(f))
    .flatMap((f) => late(readFileSync(new URL(f.replaceAll("\\", "/"), src), "utf8")).map((n) => `${f}:${n}`));
  assert.deepEqual(found, []);
});
