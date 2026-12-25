import assert from "node:assert/strict";
import { test } from "node:test";
import { parseChart } from "../src/chartSpec.ts";

const p = (o) => parseChart(typeof o === "string" ? o : JSON.stringify(o));

test("a normal chart keeps its labels and numbers", () => {
  const c = p({ type: "line", labels: ["a", "b"], series: [{ name: "x", data: [1, 2] }] });
  assert.deepEqual(c.labels, ["a", "b"]);
  assert.deepEqual(c.series[0].data, [1, 2]);
});

test("blocks that used to break the window are answered in words", () => {
  for (const bad of ["null", "3", '"x"', {}, { series: [{ data: "12" }] }, { series: [{ data: { a: 1 } }] }, { type: "area", y: ["n/a", null] }, { series: [null] }]) {
    assert.equal(typeof p(bad), "string", JSON.stringify(bad));
  }
});

test("missing numbers are gaps, and every point has a label", () => {
  const c = p({ type: "bar", labels: "oops", series: [{ data: [1, null, "3", ""] }] });
  assert.equal(c.labels.length, 4);
  assert.ok(Number.isNaN(c.series[0].data[1]));
  assert.equal(c.series[0].data[2], 3);
  assert.ok(Number.isNaN(c.series[0].data[3]));
});
