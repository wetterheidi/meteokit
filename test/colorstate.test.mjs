import test from "node:test";
import assert from "node:assert/strict";
import { COLOR_STATES, colorState } from "../src/clouds.js";
import { visibilitySeries } from "../src/visibility.js";
import { colorStateNeeds, colorStatePrecipVars, colorStateSeries, colorStateVars, NO_COLOR_STATE } from "../src/colorstate.js";

// Zufällige, aber wiederholbare Säulen: die sparsame Auswahl muss überall
// dieselbe Klasse liefern wie die volle Säule.
let seed = 7;
const rnd = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + (b - a) * (seed / 2147483647); };
const N = 65, T = 8, time = Array.from({ length: T }, (_, i) => 1797724800 + i * 3600 * 3);
const FIELDS = {
  temperature: ["t", 1], pressure: ["p", 1], specific_humidity: ["q", 1e-3], cloud_water: ["qw", 1e-3], cloud_ice: ["qi", 1e-3],
  cloud_cover: ["clc", 1], wind_u_component: ["u", 1 / 3.6], wind_v_component: ["v", 1 / 3.6],
  rain_water: ["qr", 1e-3], snow_water: ["qs", 1e-3], graupel_water: ["qg", 1e-3],
};
function column(dz) {
  const heights = Array.from({ length: 28 }, (_, k) => 10 + dz * k * (1 + k / 20));
  const hourly = { time, rain: time.map(() => Math.max(0, rnd(-3, 2))), snowfall: time.map(() => 0) };
  const t0 = rnd(-8, 12), moist = rnd(0.7, 1.02), cloudy = rnd();
  heights.forEach((z, k) => {
    const s = (fn) => time.map(fn);
    const T0 = s(() => t0 - z * rnd(-0.004, 0.0098));
    const p = 980 * Math.exp(-z / 8000);
    const set = (name, v) => { hourly[`${name}_level${N - k}`] = v; };
    set("temperature", T0);
    set("pressure", s(() => p));
    set("specific_humidity", T0.map((x) => moist * rnd(0.9, 1) * 622 * 6.11 * Math.exp((17.27 * x) / (x + 237.3)) / p));
    set("cloud_cover", s(() => (rnd() < cloudy * 0.5 ? rnd(0, 100) : 0)));
    set("cloud_water", s(() => (rnd() < 0.2 ? rnd(0, 0.2) : 0)));
    set("cloud_ice", s(() => 0));
    set("wind_u_component", s(() => rnd(-30, 30)));
    set("wind_v_component", s(() => rnd(-30, 30)));
    for (const f of ["rain_water", "snow_water", "graupel_water"]) if (k < 3) set(f, s(() => Math.max(0, rnd(-0.1, 0.1))));
    set("relative_humidity", s(() => 90));
  });
  return { heights, hourly };
}

test("sparsame Auswahl liefert dieselbe Klasse wie die volle Säule", () => {
  const pos = { lat: 48, lon: 11, model: "icon_d2" };
  const seen = new Set();
  for (let n = 0; n < 400; n++) {
    const { heights, hourly } = column(rnd(18, 70)); // Gipfel bis Flachland
    const col = { time, nLevels: 28, model: "icon_d2", h: heights.map((z) => Array(T).fill(z)) };
    for (const [name, [x, f]] of Object.entries(FIELDS)) {
      col[x] = heights.map((_, k) => (hourly[`${name}_level${N - k}`] ?? Array(T).fill(null)).map((v) => (v == null ? NaN : v * f)));
    }
    col.rh = [Array(T).fill(90)];
    const { vis } = visibilitySeries(col, hourly, pos);
    const want = [...["rain", "snowfall"], ...colorStateVars(N, [colorStateNeeds(heights)]), ...colorStatePrecipVars(N, "icon_d2")];
    const sparse = { time, ...Object.fromEntries(want.map((v) => [v, hourly[v]])) };
    const { rank } = colorStateSeries(sparse, heights, N, pos);
    time.forEach((_, i) => {
      const full = colorState(col, i, vis[i]);
      seen.add(full.state.id);
      assert.equal(COLOR_STATES[rank[i]]?.id, full.state.id, `Säule ${n}, Stunde ${i}`);
    });
  }
  assert.ok(seen.size >= 6, `nur ${[...seen]}`);
});

test("fehlt der Bedeckungsgrad einer Stunde, gibt es keine Klasse", () => {
  const { heights, hourly } = column(60);
  hourly[`cloud_cover_level${N - 5}`][2] = null;
  const { rank } = colorStateSeries(hourly, heights, N, { lat: 48, lon: 11, model: "icon_d2" });
  assert.equal(rank[2], NO_COLOR_STATE);
  assert.notEqual(rank[3], NO_COLOR_STATE);
});
