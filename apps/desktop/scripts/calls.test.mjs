// Every call the screens make has to fit the Rust command behind it. TypeScript can't see across that
// line, so a wrong argument only shows when someone presses the button.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const here = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const files = (dir) =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".rs") ? [p] : [];
  });

/** Splits on commas that aren't inside brackets. */
function parts(s) {
  const out = [];
  let depth = 0;
  let cur = "";
  let last = "";
  for (const c of s + ",") {
    if ("<([{".includes(c)) depth++;
    if (")]}".includes(c) || (c === ">" && last !== "=")) depth--;
    if (c === "," && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
    } else cur += c;
    last = c;
  }
  return out;
}
const pair = (s) => {
  const at = s.indexOf(":");
  return at < 0 ? [s.trim(), ""] : [s.slice(0, at).trim(), s.slice(at + 1).trim()];
};
const camel = (s) => s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());

const rust = files(join(here, "src-tauri", "src")).map((f) => readFileSync(f, "utf8")).join("\n");
const commands = new Map();
for (const m of rust.matchAll(/#\[tauri::command[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([a-z]+\))? )?(?:async )?fn (\w+)(?:<[^>]*>)?\s*\(([\s\S]*?)\)\s*(?:->|\{)/g))
  commands.set(
    m[1],
    parts(m[2]).map(pair).filter(([, t]) => !/State<|AppHandle|Window\b|Webview\b/.test(t)).map(([n, t]) => [camel(n), t]),
  );

const api = readFileSync(join(here, "src", "api.ts"), "utf8");
const calls = [...api.matchAll(/\(([^()]*(?:\([^()]*\)[^()]*)*)\)(?:: [^=\n]+)? =>\s*invoke(?:<[^(]*>)?\(\s*"(\w+)"\s*(?:,\s*(\{[\s\S]*?\})\s*)?\)/g)].map(([, sig, name, body]) => ({
  name,
  types: new Map(parts(sig).map((p) => pair(p.replace("?:", ":"))).map(([n, t]) => [n, t.split(" = ")[0]])),
  args: parts((body ?? "{}").slice(1, -1)).map(pair),
}));

/** What a Rust type looks like in JSON: string, number, boolean, or null when only the type knows. */
function shape(type) {
  const t = type.replace(/^Option<(.*)>$/s, "$1").trim();
  if (/^(String|PathBuf|&str)$/.test(t)) return "string";
  if (t === "bool") return "boolean";
  if (/^([uif]\d+|usize|isize)$/.test(t)) return "number";
  if (new RegExp(`enum ${t}\\b`).test(rust)) return "string";
  return new RegExp(`struct ${t}\\b`).test(rust) ? "object" : null;
}

test("the calls and the commands are found", () => {
  assert.ok(commands.size > 90, `${commands.size} commands`);
  assert.ok(calls.length > 80, `${calls.length} calls`);
});

test("every call names a command and gives it what it asks for", () => {
  for (const c of calls) {
    const wants = commands.get(c.name);
    assert.ok(wants, `${c.name} isn't a command`);
    const given = c.args.map(([n]) => n);
    for (const [n, t] of wants) if (!t.startsWith("Option")) assert.ok(given.includes(n), `${c.name} needs ${n}`);
    for (const n of given) assert.ok(wants.some(([w]) => w === n), `${c.name} doesn't take ${n}`);
  }
});

test("plain arguments have the right kind", () => {
  for (const c of calls)
    for (const [n, t] of commands.get(c.name) ?? []) {
      const ts = c.types.get(n)?.replace(/\s*\|\s*null$/, "");
      const want = shape(t);
      if (!ts || !want || !/^(string|number|boolean)$/.test(ts)) continue;
      assert.equal(ts, want, `${c.name}: ${n} is ${ts} here and ${t} in Rust`);
    }
});
