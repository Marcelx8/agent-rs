// The app's own actions by voice: what counts, and what has to go to a session.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aboutThis, asksWhat, hearAction, hearFiling, hearMethod, hearTheme, toApp } from "../src/spoken.ts";
import { APP } from "../src/name.ts";

const ran = [];
const act = (label, say, on) => ({ label, say, on, run: () => ran.push(label) });
const list = [act("rail", ["session list", "sidebar"], true), act("settings", ["settings", "preferences"], false), act("guide", ["guide"], false), act("find", ["search box"]), act("End")];
const hear = (text) => hearAction(toApp(text).t, list);

test("a verb and a name do it, whatever the politeness around them", () => {
  hear("Could you open the settings, please?").run();
  hear("Hide the sidebar.").run();
  assert.deepEqual(ran, ["settings", "rail"]);
  assert.match(hear("show the session list").say, /already/);
  assert.match(hear("close the guide").say, /already/);
});

test("a request for Claude is never a button", () => {
  for (const t of ["open the settings page in the login app and fix the header", "settings", "end this session", "close the search box", "show me how the guide is built", "open the readme", "add a settings page"]) assert.equal(hear(t), null, t);
});

test("the app's name makes it the app's, from anywhere", () => {
  assert.deepEqual(toApp(`Open settings in ${APP}.`), { t: "open settings", named: true });
  assert.equal(toApp("Open settings.").named, false);
});

test("filing: a new collection only when the words can't mean a file", () => {
  assert.equal(hearFiling("File this under games.", []), "Games");
  assert.equal(hearFiling("Mark it as a game", []), "Games");
  assert.equal(hearFiling("put this in games", ["Games"]), "Games");
  assert.equal(hearFiling("put this in the Christmas trees collection", []), "Christmas trees");
  assert.equal(hearFiling("add it to the readme", ["Games"]), null);
  assert.equal(hearFiling("file a bug under login", []), null);
});

test("methods by name, a one-word name only with the word method", () => {
  const all = [{ name: "Plan first" }, { name: "Test-first" }, { name: "Review" }];
  assert.equal(hearMethod("use the plan first method", all).name, "Plan first");
  assert.equal(hearMethod("start test first", all).name, "Test-first");
  assert.equal(hearMethod("run review", all), null);
  assert.equal(hearMethod("run the review method", all).name, "Review");
});

test("themes, but not Windows' own dark mode", () => {
  const p = [{ value: "tide", label: "Tide" }];
  assert.equal(hearTheme("switch to the light theme", p).theme, "light");
  assert.equal(hearTheme("use the tide colours", p).palette, "tide");
  assert.equal(hearTheme("turn on dark mode", p), null);
});

test("asking what there is to say, and words about what's open", () => {
  assert.ok(asksWhat(toApp("What can I say?").t));
  assert.ok(asksWhat(toApp("Show me the voice commands").t));
  assert.ok(!asksWhat(toApp("What can I say to a customer who's angry").t));
  assert.ok(aboutThis("make it sadder") && !aboutThis("run the tests"));
});

test("what a line offers can be said as a whole sentence, and nothing more", () => {
  const got = [];
  const offers = [{ label: "The line above the message box", does: ["build the loop", "build a loop"], done: "The loop is drawn.", run: () => got.push("loop") }];
  const h = hearAction(toApp("Build the loop, please.").t, offers);
  assert.equal(h.say, "The loop is drawn.");
  h.run();
  assert.deepEqual(got, ["loop"]);
  assert.equal(hearAction("build a loop that retries the upload", offers), null);
});

test("the orb's place is kept from any window, and by a whole sentence only", () => {
  const offers = [{ label: "Start the orb where it is now", does: ["start here", "stay here"], done: "I'll start here from now on.", anywhere: true, run() {} }];
  const h = hearAction(toApp("Start here.").t, offers);
  assert.equal(h.say, "I'll start here from now on.");
  assert.equal(h.anywhere, true);
  assert.equal(hearAction("start here with the login page", offers), null);
});

test("a sentence with a small word in it, like now or please, is still heard", () => {
  const offers = [{ label: "Start the orb where it is now", does: ["start here from now on"], anywhere: true, run() {} }];
  assert.ok(hearAction(toApp("Start here from now on.").t, offers));
  assert.ok(hearAction(toApp("Please start here from now on").t, offers));
});
