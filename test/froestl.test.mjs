// Fröstl gegen den tlogp: Die Erwartungswerte in fixtures/froestl-tlogp.json
// stammen aus dem Originalcode (sounding_data/om/index.html, 23.12.2026),
// gerechnet auf denselben echten Modelllevel-Profilen (ICON-D2, -EU, Global).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { froestl, froestlClass } from "../src/froestl.js";

const cases = JSON.parse(readFileSync(new URL("./fixtures/froestl-tlogp.json", import.meta.url)));
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} statt ${b}`);

for (const c of cases) {
  test(`wie tlogp: ${c.where} → ${c.tlogp.froestl ?? "nichts"}`, () => {
    const r = froestl(c.levels.map(([p, z, t, td]) => ({ p, z, t, td })));
    assert.equal(r.cls?.id ?? null, c.tlogp.froestl);
    near(r.cclP, c.tlogp.cclP, 0.01, "CCL hPa");
    near(r.elP, c.tlogp.elP, 0.01, "EL hPa");
    near(r.taC, c.tlogp.taC, 0.01, "Auslösetemperatur");
    near(r.iso0Z, c.tlogp.iso0Z, 0.2, "Nullgradgrenze");
  });
}

test("Stufen: beide Kriterien müssen erfüllt sein", () => {
  assert.equal(froestlClass(-60, 28000).id, "+TSRAGR");
  assert.equal(froestlClass(-55, 28000).id, "TSRAGR");   // +TSRAGR erst unter −55
  assert.equal(froestlClass(-60, 13000).id, "-TSRA");
  assert.equal(froestlClass(-12, 30000).id, "-SHRA");
  assert.equal(froestlClass(-9, 30000), null);
  assert.equal(froestlClass(-60, 4000), null);
});

test("Profil endet mit Auftrieb: oberstes Niveau als Mindesthöhe", () => {
  const c = cases.find((x) => x.tlogp.froestl === "TSRA");
  const L = c.levels.map(([p, z, t, td]) => ({ p, z, t, td })).filter((l) => l.p > c.tlogp.elP + 60);
  const r = froestl(L);
  assert.equal(r.capped, true);
  assert.equal(r.elP, L.at(-1).p);
});
