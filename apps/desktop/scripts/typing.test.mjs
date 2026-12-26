import assert from "node:assert/strict";
import { test } from "node:test";
import {
  codeEnter,
  codeTab,
  inFence,
  leftAfter,
  localCommand,
  matching,
  pasteIsText,
  sends,
  speakInto,
  splice,
  wrapInCode,
} from "../src/typing.ts";

/** "|" marks the caret, "[" and "]" a selection. */
const at = (s) => {
  if (s.includes("[")) {
    const from = s.indexOf("[");
    return [s.replace(/[[\]]/g, ""), from, s.indexOf("]") - 1];
  }
  return [s.replace("|", ""), s.indexOf("|"), s.indexOf("|")];
};
const show = (e) =>
  e &&
  (e.from === undefined
    ? `${e.text.slice(0, e.caret)}|${e.text.slice(e.caret)}`
    : `${e.text.slice(0, e.from)}[${e.text.slice(e.from, e.caret)}]${e.text.slice(e.caret)}`);
const enter = (s) => show(codeEnter(...at(s)));
const tab = (s, back = false) => show(codeTab(...at(s), back));
const tick = (s) => show(wrapInCode(...at(s)));

test("Enter opens a code block and keeps the indent inside it", () => {
  assert.equal(enter("look\n```ts|"), "look\n```ts\n|\n```");
  assert.equal(enter("```\n  a|b\n```"), "```\n  a\n  |b\n```");
  assert.equal(enter("just words|"), null);
  assert.equal(enter("```\na\n```|"), null, "the closing line sends as usual");
});

test("Enter over a selection inside a block is a new line, never a send", () => {
  assert.equal(enter("```\n  a[bc]d\n```"), "```\n  a\n  |d\n```");
  assert.equal(enter("one [two] three"), null, "outside a block it still sends");
});

test("a message that begins with an empty line reads its first line right", () => {
  assert.equal(enter("|\n```ts"), null);
  assert.equal(inFence("\n```\nx", 6), true);
});

test("Tab inside a block indents every selected line and keeps them selected", () => {
  assert.equal(tab("```\na|b\n```"), "```\na  |b\n```");
  assert.equal(tab("```\n[one\ntwo]\n```"), "```\n  [one\n  two]\n```");
  assert.equal(tab("```\no[ne\n\ntw]o\n```"), "```\n  o[ne\n\n  tw]o\n```", "an empty line stays empty");
  assert.equal(tab("```\n[one\n]two\n```"), "```\n  [one\n]two\n```", "a line the selection only touches stays put");
  assert.equal(tab("no block |"), null);
});

test("Shift+Tab takes the indent off every selected line", () => {
  assert.equal(tab("```\n  [one\n    two\n three]\n```", true), "```\n[one\n  two\nthree]\n```");
  assert.equal(tab("```\n  a|b\n```", true), "```\na|b\n```");
  assert.equal(tab("```\n |  ab\n```", true), "```\n| ab\n```");
  assert.equal(tab("```\na|b\n```", true), "```\na|b\n```");
});

test("` round a selection makes code, and never a block inside a block", () => {
  assert.equal(tick("run [npm test] now"), "run `npm test`| now");
  assert.equal(tick("see [a\nb] end"), "see \n```\na\nb\n```\n| end");
  assert.equal(tick("```\n[a\nb]\n```"), "```\n`a\nb`|\n```");
  assert.equal(tick("nothing| here"), null);
});

test("an edit comes down to one splice", () => {
  assert.deepEqual(splice("one two", "one big two"), { from: 4, to: 4, put: "big " });
  assert.deepEqual(splice("aaa", "aa"), { from: 2, to: 3, put: "" });
  assert.deepEqual(splice("same", "same"), { from: 4, to: 4, put: "" });
  for (const [a, b] of [["", "x"], ["x", ""], ["abab", "ab"], ["ab", "abab"], ["a\nb", "  a\n  b"]]) {
    const s = splice(a, b);
    assert.equal(a.slice(0, s.from) + s.put + a.slice(s.to), b);
  }
});

test("speech goes in at the cursor with spaces round it", () => {
  assert.equal(show(speakInto("fix the", null, "login page")), "fix the login page|");
  assert.equal(show(speakInto("fix now", [3, 3], "the page")), "fix the page| now");
  assert.equal(show(speakInto("ab cd", [0, 2], "xy")), "xy| cd");
  assert.equal(show(speakInto("short", [40, 60], "more")), "short more|", "a cursor from a longer text lands at the end");
});

test("what you typed while a message was going stays", () => {
  assert.equal(leftAfter("hello", "hello"), "");
  assert.equal(leftAfter("hello", "hello\nand this"), "and this");
  assert.equal(leftAfter("hello", "something else"), "something else");
  assert.equal(leftAfter("", "typed with only a picture sent"), "typed with only a picture sent");
});

test("only the app's own commands are kept from the agent", () => {
  assert.deepEqual(localCommand(" /model sonnet "), { name: "model", arg: "sonnet" });
  assert.deepEqual(localCommand("/clear"), { name: "clear", arg: "" });
  for (const other of ["/clear-cache", "/model:pick x", "/login-fix the page", "/models", "/clear.all", "clear"])
    assert.equal(localCommand(other), null, other);
});

test("the exact command comes first", () => {
  const all = ["review-pr", "pre-review", "Review"].map((name) => ({ name }));
  assert.deepEqual(matching(all, "review").map((c) => c.name), ["Review", "review-pr", "pre-review"]);
  assert.deepEqual(matching(all, "zzz"), []);
});

test("cells and text paste as words, a picture as a picture", () => {
  assert.equal(pasteIsText("Jan\t100\r\nFeb\t120\r\n", ["image.png"]), true, "Excel");
  assert.equal(pasteIsText("One sentence from Word.", ["image.png"]), true);
  assert.equal(pasteIsText("", ["image.png"]), false, "a screenshot");
  assert.equal(pasteIsText("shot 1.png", ["shot 1.png"]), false, "a copied file");
  assert.equal(pasteIsText("C:\\Users\\me\\a.png\r\nC:\\Users\\me\\b.png", ["a.png", "b.png"]), false);
  assert.equal(pasteIsText("https://example.com/cat.png", ["image.png"]), false, "a picture from a web page");
});

test("Enter sends or breaks the line, by the setting, and never while a word is being composed", () => {
  const key = (o = {}) => ({ key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, nativeEvent: { isComposing: false }, ...o });
  assert.equal(sends(key(), true), true);
  assert.equal(sends(key({ shiftKey: true }), true), false);
  assert.equal(sends(key({ ctrlKey: true }), false), true);
  assert.equal(sends(key(), false), false);
  assert.equal(sends(key({ key: "a" }), true), false);
  assert.equal(sends(key({ nativeEvent: { isComposing: true } }), true), false);
});
