// What a step sends, and when a conversation carries on in a fresh session.
import assert from "node:assert/strict";
import { test } from "node:test";
import { canCarry, carryLimit, contextUse, longAt, tokens } from "../src/context.ts";

const reply = (sent, cached = 0, over = {}) => ({
  kind: "assistant",
  message: { usage: { input_tokens: 10, cache_creation_input_tokens: sent - cached - 10, cache_read_input_tokens: cached, output_tokens: 500 } },
  ...over,
});

test("the latest reply says what a step sends and how much came from the cache", () => {
  const u = contextUse([reply(40_000), reply(80_000, 76_000)], null);
  assert.deepEqual([u.sent, u.used, u.cached, u.window], [80_000, 80_500, 0.95, 200_000]);
  assert.equal(contextUse([reply(80_000), reply(3_000, 0, { parent: "toolu_1" })], null).sent, 80_000, "a subagent's own reading isn't this conversation's");
  assert.equal(contextUse([], null), null);
});

test("the window is the larger one when the model or the size says so", () => {
  assert.equal(contextUse([reply(80_000)], "opus[1m]").window, 1_000_000);
  assert.equal(contextUse([reply(355_000)], "opus").window, 1_000_000);
});

test("a fresh session starts the count again, and going back brings the old one", () => {
  const on = { kind: "carry", reason: "size", tokens: 130_000, text: "## Goal" };
  assert.equal(contextUse([reply(130_000), on], null), null);
  assert.equal(contextUse([reply(130_000), on, reply(24_000)], null).sent, 24_000);
  assert.equal(contextUse([reply(130_000), on, reply(24_000), { kind: "carry", back: true, tokens: 130_000 }], null).used, 130_000);
  assert.equal(contextUse([reply(130_000), { kind: "notice", reset: true }], null), null);
});

test("only Claude's chats carry on by themselves, and only when that's on", () => {
  const chat = { agent: "claude", mode: "chat" };
  const auto = { carry: "auto", carryAt: 120 };
  assert.equal(carryLimit(chat, auto), 120_000);
  assert.equal(carryLimit({ ...chat, carryAfter: 170_000 }, auto), 170_000, "after going back it leaves some room");
  assert.equal(longAt({ ...chat, carryAfter: 110_000 }, { carry: "ask", carryAt: 80 }), 110_000, "a new chat that starts at 70k");
  assert.equal(carryLimit(chat, { ...auto, carry: "ask" }), null);
  assert.equal(carryLimit(chat, null), null);
  for (const t of [{ ...chat, agent: "codex" }, { ...chat, mode: "terminal" }, { ...chat, run: "r1" }]) assert.equal(canCarry(t), false);
  assert.deepEqual([tokens(900), tokens(84_400), tokens(1_200_000)], ["900", "84k", "1.2M"]);
});
