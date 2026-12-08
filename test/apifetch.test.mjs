import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchWithFallback, fetchJsonWithFallback } from "../src/apifetch.js";

const resp = (status, body = {}) => ({
  ok: status >= 200 && status < 300, status,
  text: async () => JSON.stringify(body), headers: { get: () => null },
});
const fakeFetch = (map) => async (url) => map[new URL(url).origin]();

test("400 vom einen Host hat Vorrang vor 502 vom anderen", async () => {
  const f = fakeFetch({ "https://a.test": () => resp(400, { error: true }), "https://b.test": () => resp(502) });
  const r = await fetchWithFallback(["https://a.test", "https://b.test"], "/v1/forecast?x=1", { fetchImpl: f, sourceKey: "k1" });
  assert.equal(r.status, 400);
  // a hat keinen Cooldown bekommen: auch in umgekehrter Reihenfolge 400
  const r2 = await fetchWithFallback(["https://b.test", "https://a.test"], "/v1/forecast?x=1", { fetchImpl: f, sourceKey: "k1" });
  assert.equal(r2.status, 400);
});

test("4xx vom Primärhost, Fallback liefert: Fallback gewinnt", async () => {
  const f = fakeFetch({ "https://a.test": () => resp(400, { error: true }), "https://b.test": () => resp(200, {}) });
  const r = await fetchWithFallback(["https://a.test", "https://b.test"], "/v1/forecast", { fetchImpl: f, sourceKey: "k2" });
  assert.equal(r.status, 200);
});

test("429 bleibt ein Host-Problem (letzte Antwort zählt)", async () => {
  const f = fakeFetch({ "https://a.test": () => resp(429), "https://b.test": () => resp(503) });
  const r = await fetchWithFallback(["https://a.test", "https://b.test"], "/v1/forecast", { fetchImpl: f, sourceKey: "k3" });
  assert.equal(r.status, 503);
});

test("fetchJsonWithFallback wirft den 4xx-Fehler statt 502", async () => {
  const f = fakeFetch({
    "https://a.test": () => resp(400, { error: true, reason: "invalid variable" }),
    "https://b.test": () => resp(502),
  });
  await assert.rejects(
    fetchJsonWithFallback(["https://a.test", "https://b.test"], "/v1/forecast", { fetchImpl: f, sourceKey: "k4" }),
    (e) => e.status === 400 && /invalid variable/.test(e.message));
});
