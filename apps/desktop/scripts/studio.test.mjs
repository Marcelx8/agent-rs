import test from "node:test";
import assert from "node:assert/strict";
import * as s from "../src/studio.ts";

test("files are known by their names", () => {
  assert.equal(s.kindOf("C:\\work\\Scene.GLB"), "model");
  assert.equal(s.kindOf("site/index.html"), "page");
  assert.equal(s.kindOf("Makefile"), "code");
  assert.equal(s.kindOf("a.b/readme"), "code");
  assert.equal(s.nameOf("C:\\a\\b.png"), "b.png");
  assert.equal(s.folderOf("src/ui/b.png"), "src/ui");
  assert.equal(s.folderOf("b.png"), "");
  assert.ok(s.isCreation("x.csv") && !s.isCreation("x.ts"));
});

test("each button above the files shows its own kind and nothing else", () => {
  const files = ["a.png", "b/a.png", "c.svg", "spec.json", "sales.csv", "notes.md", "index.html", "ship.glb", "theme.mp3", "clip.mp4"].map((path) => ({ path, kind: s.kindOf(path) }));
  const filters = s.filtersOf(files);
  assert.deepEqual(filters[0], { name: "Pictures", count: 3 });
  // Tables and JSON are one button: two that both read "Data" can't be told apart.
  assert.deepEqual(filters[1], { name: "Data", count: 2 });
  assert.equal(new Set(filters.map((f) => f.name)).size, filters.length);
  for (const f of filters) {
    const got = s.filterFiles(files, f.name);
    assert.equal(got.length, f.count, f.name);
    assert.ok(got.every((x) => s.KIND_NAMES[x.kind][1] === f.name), f.name);
  }
  assert.deepEqual(s.filterFiles(files, "Pictures").map((f) => f.path), ["a.png", "b/a.png", "c.svg"]);
  assert.equal(s.filterFiles(files, null).length, files.length);
  // The last sound was deleted while Sound was pressed.
  assert.equal(s.filterFiles(files.slice(0, 2), "Sound").length, 2);
});

test("times read as a player shows them", () => {
  assert.equal(s.clock(75.32), "1:15");
  assert.equal(s.clock(75.32, true), "1:15.3");
  assert.equal(s.clock(3605, true), "1:00:05.0");
  assert.equal(s.clock(59.99, true), "0:59.9");
  assert.equal(s.clock(NaN), "0:00");
});

test("notes name the file and the spot", () => {
  assert.equal(s.elementNote("site/index.html", { selector: "main > h1", text: "Fresh  bread", style: "10×20px" }), "In `site/index.html`, `main > h1` (“Fresh bread”, 10×20px): ");
  // Words from a page can't close the code marks around them.
  assert.ok(!s.elementNote("a.html", { selector: "p`x`" }).includes("p`x"));
  assert.equal(s.timeNote("a.mp3", 1, 2.5), "In `a.mp3` from 0:01.0 to 0:02.5: ");
  assert.match(s.errorsNote("a.html", [{ text: "x is not defined", where: "app.js:3", count: 2 }]), /has an error .*\n- x is not defined \(app\.js:3\), 2 times$/);
});

const PATCH = `diff --git a/a.ts b/a.ts
index 1..2 100644
--- a/a.ts
+++ b/a.ts
@@ -1,4 +1,4 @@ function a() {
 one
-const total = price * 2;
+const total = price * 3;
 
-gone
\\ No newline at end of file
@@ -20,0 +21,2 @@
+-- a comment
+two
`;

test("a patch is read with its line numbers", () => {
  const [a, b] = s.parseDiff(PATCH);
  assert.equal(a.title, "function a() {");
  assert.deepEqual(a.lines.map((l) => [l.kind, l.old, l.now]), [["same", 1, 1], ["del", 2, undefined], ["add", undefined, 2], ["same", 3, 3], ["del", 4, undefined], ["note", undefined, undefined]]);
  const del = a.lines[1];
  assert.equal(del.text.slice(...del.part), "2");
  assert.equal(a.lines[4].part, undefined);
  assert.deepEqual(b.lines.map((l) => [l.now, l.text]), [[21, "-- a comment"], [22, "two"]]);
  assert.deepEqual(s.parseDiff(""), []);
});

test("notes on lines become one message", () => {
  const t = s.reviewText([{ path: "a.ts", line: 2, removed: false, code: "const total", text: "Use a\nconstant" }]);
  assert.match(t, /- `a\.ts:2` `const total`\n {2}Use a\n {2}constant$/);
});

test("numbers are read the way people write them", () => {
  assert.equal(s.toNumber("1,234.5"), 1234.5);
  assert.equal(s.toNumber("R 45"), 45);
  assert.equal(s.toNumber("-$3.20"), -3.2);
  assert.equal(s.toNumber("(300)"), -300);
  assert.equal(s.toNumber("12%"), 12);
  assert.equal(s.toNumber("1 200"), 1200);
  for (const v of ["", "12 34", "2025-01-02", "v2", null, "1,2"]) assert.ok(Number.isNaN(s.toNumber(v)), String(v));
});

test("columns are described and drawn", () => {
  const rows = [
    { day: "2025-02-01", source: "Search", visits: "1,200", id: "1" },
    { day: "2025-01-01", source: "Ads", visits: "300", id: "2" },
    { day: "2025-02-01", source: "Ads", visits: "n/a", id: "3" },
    ...Array.from({ length: 17 }, (_, i) => ({ day: "2025-03-01", source: "Ads", visits: "10", id: String(i + 4) })),
  ];
  const cols = ["day", "source", "visits", "id"].map((k) => s.describeColumn(k, rows.map((r) => r[k])));
  assert.deepEqual(cols.map((c) => c.kind), ["date", "text", "number", "number"]);
  assert.equal(cols[2].max, 1200);
  assert.equal(cols[2].bars.reduce((a, b) => a + b), 19);
  const pick = s.guessChart(cols);
  assert.deepEqual(pick, { by: "day", of: ["visits"], how: "sum" });
  assert.deepEqual(s.group(rows, pick, true), { labels: ["2025-01-01", "2025-02-01", "2025-03-01"], series: [{ name: "visits", data: [300, 1200, 170] }], left: 0 });
  const by = s.group(rows, { by: "source", of: [], how: "count" }, false, 1);
  assert.deepEqual([by.labels, by.series[0].data, by.left], [["Ads"], [19], 1]);
  assert.equal(s.sortRows(rows, "visits", true, "number")[0].id, "1");
  assert.equal(s.sortRows(rows, "visits", true, "number").at(-1).id, "3");
  assert.match(s.tableNote("a.csv", 20, cols), /- visits: number, 10 to 1200/);
});

test("rows are found in a JSON file", () => {
  assert.equal(s.rowsIn([{ a: 1 }]).length, 1);
  assert.equal(s.rowsIn({ total: 2, items: [{ a: 1 }, { a: 2 }] }).length, 2);
  assert.equal(s.rowsIn([1, 2]), null);
  assert.equal(s.rowsIn({ a: [{ x: 1 }], b: [{ x: 1 }] }), null);
});

test("the file a tool writes", () => {
  assert.equal(s.fileOf("Write", { file_path: "a/b.html" }), "a/b.html");
  assert.equal(s.fileOf("NotebookEdit", { notebook_path: "n.ipynb" }), "n.ipynb");
  for (const [tool, input] of [["Read", { file_path: "a" }], ["Write", {}], ["Edit", null], ["Write", { file_path: 3 }]]) assert.equal(s.fileOf(tool, input), null);
});

test("a model's size and what is wrong with it", () => {
  assert.equal(s.spanText([2.84, 0.9, 2.84], "glb"), "2.84 × 0.9 × 2.84 m");
  assert.equal(s.spanText([0.25, 0.1, 0.05], "gltf"), "25 × 10 × 5 cm");
  assert.equal(s.spanText([40, 20, 10], "stl"), "40 × 20 × 10");
  const fine = { triangles: 4000, vertices: 2000, meshes: 2, materials: 2, textures: 1, largest: 1024, clips: 0, bones: 0, size: [1, 1, 1], noUv: 0 };
  assert.deepEqual(s.modelAdvice(fine, "glb"), []);
  assert.equal(s.modelAdvice({ ...fine, triangles: 9e5, largest: 8192, meshes: 900, noUv: 1, size: [5000, 1, 1] }, "glb").length, 5);
  assert.deepEqual(s.modelAdvice({ ...fine, size: [5000, 1, 1] }, "stl"), []);
});

test("moments of a video and lines of a file", () => {
  assert.deepEqual(s.sheetTimes(0, 9, 3), [1.5, 4.5, 7.5]);
  assert.equal(s.lineNote("a.ts", 3, 3, " let x"), "In `a.ts:3`, `let x`: ");
  assert.equal(s.lineNote("a.ts", 3, 9, "x"), "In `a.ts:3-9`: ");
});

test("only a server on this computer is an address for the Site tab", () => {
  assert.equal(s.siteAddress("5173"), "http://localhost:5173/");
  assert.equal(s.siteAddress(" localhost:3000/shop?a=1 "), "http://localhost:3000/shop?a=1");
  assert.equal(s.siteAddress("http://127.0.0.1:8080"), "http://127.0.0.1:8080/");
  for (const v of ["", "99999", "example.com", "https://localhost:3000", "http://localhost.evil.com:80", "http://localhost@evil.com:81/", "javascript:alert(1)", "file:///etc/passwd", "192.168.1.4:3000"]) assert.equal(s.siteAddress(v), null, v);
});

test("a date column says from when to when", () => {
  const c = s.describeColumn("day", ["2026-02-03", "2026-01-09", "", "2026-02-01"]);
  assert.deepEqual([c.kind, c.first, c.last, c.distinct], ["date", "2026-01-09", "2026-02-03", 3]);
});

test("a reply can point at what it made", async () => {
  const { parseReply } = await import("../src/session.ts");
  const r = parseReply("react: 👍\nTwo to pick from.\n\nshow: takes/a/index.html\nshow: `takes/b/index.html`\nlearn: always make two");
  assert.deepEqual(r, { body: "Two to pick from.", react: "👍", learn: "always make two", show: ["takes/a/index.html", "takes/b/index.html"] });
  // Either order, and only at the end.
  assert.deepEqual(parseReply("Done.\nlearn: x\nshow: a.glb").show, ["a.glb"]);
  assert.equal(parseReply("In show: notation\nshow: a.glb\nMore").body, "In show: notation\nshow: a.glb\nMore");
  // Half a line doesn't flash by while it's written.
  assert.equal(parseReply("Done.\nsho", true).body, "Done.");
  assert.equal(parseReply("Done.\nsho").body, "Done.\nsho");
  const { speakable } = await import("../src/session.ts");
  assert.equal(speakable("react: 👍\nTwo to pick from.\nshow: a.glb\nlearn: two").trim(), "Two to pick from.");
});

test("a show line is a file or a server on this computer", () => {
  assert.deepEqual(s.shownAt("./site/index.html"), { path: "site/index.html" });
  assert.deepEqual(s.shownAt("http://localhost:5173/shop"), { site: "http://localhost:5173/shop" });
  assert.equal(s.shownAt("https://example.com/x"), null);
  assert.deepEqual(s.shownAt("C:\\work\\a.glb"), { path: "C:\\work\\a.glb" });
});

test("takes: the file that shows each copy best", () => {
  assert.deepEqual(
    s.bestTakes(["takes/b/shot.png", "takes/a/about.html", "takes/a/index.html", "takes/b/deep/index.html", "takes/c/notes.md", "site/index.html"]),
    ["takes/a/index.html", "takes/b/deep/index.html"],
  );
});

test("the file that shows a session's work best", () => {
  assert.equal(s.bestOf(["src/app.ts", "shots/one.png", "web/deep/index.html", "about.html"]), "about.html");
  assert.equal(s.bestOf(["C:\\wt\\r1-1a\\shop\\hero.png", "notes.md"]), "C:\\wt\\r1-1a\\shop\\hero.png");
  assert.equal(s.bestOf(["src/app.ts"]), undefined);
});
