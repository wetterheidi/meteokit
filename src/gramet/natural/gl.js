/**
 * Naturansicht, Zeichenteil: WebGL2-Volumenrenderer.
 *
 * Der Querschnitt wird als dünne Scheibe Atmosphäre behandelt: Zeit nach
 * rechts, Höhe nach oben, dazu ein paar Kilometer Tiefe. Je Pixel läuft ein
 * Sehstrahl durch diese Tiefe, sammelt Extinktion aus Wasser-/Eisgehalt
 * (fields.js) und an jedem Punkt das Licht, das Sonne und Himmel dort noch
 * hinbringen. Die Wolkenform ist 3D-Rauschen, dessen Schwelle aus der
 * Modellbedeckung folgt: Wie VIEL Fläche bedeckt ist, kommt aus dem Modell (s.
 * COVER_CURVE), WO die Lücken liegen, ist zufällig.
 *
 * Gezeichnet wird in schmalen Kacheln, die in eine 2D-Zeichenfläche kopiert
 * werden: so laufen schwache Grafikchips nicht in den Zeitwächter des Browsers,
 * und ein Chart über mehrere Tage darf breiter sein als die größte GL-Fläche.
 */
import { Z_TOP, Z_POW, COL_ROWS } from "./fields.js";

const VERT = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(p*2.-1.,0.,1.); }`;

const FRAG = `#version 300 es
precision highp float; precision highp sampler3D;
uniform sampler2D uCloud, uLight, uCols;
uniform sampler3D uNoise;
uniform vec2 uRes;        // Zeichenfläche in Gerätepixeln
uniform float uPxScale;   // Gerätepixel je CSS-Pixel
uniform float uOffX;      // linker Rand der Kachel, Gerätepixel
uniform float uGround;    // Höhe des Bodenstreifens, CSS-px
uniform float uZMin, uZMax, uNx, uSeed, uExposure;
uniform bool uCover;      // Messmodus: gibt nur die Wolkendeckung (1 - T) aus
uniform float uCurve[35]; // Bedeckung -> Rauschanteil je Charakter, s. COVER_CURVE
out vec4 frag;

const int STEPS = 44, LSTEPS = 6;
const float PI = 3.14159265;
float sat(float x){ return clamp(x,0.,1.); }
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }

vec4 colAt(float u, int row){
  float x = clamp(u,0.,1.)*(uNx-1.); int i = int(min(floor(x),uNx-2.));
  return mix(texelFetch(uCols,ivec2(i,row),0), texelFetch(uCols,ivec2(i+1,row),0), x-float(i));
}
vec2 fieldUV(float u, float z){
  return vec2((clamp(u,0.,1.)*(uNx-1.)+.5)/uNx, pow(clamp(z,0.,${Z_TOP.toFixed(1)})/${Z_TOP.toFixed(1)}, ${(1 / Z_POW).toFixed(6)}));
}

float curveAt(float cf, float cu, float cell, float small){
  const float K[7] = float[7](0.,.1,.25,.5,.75,.9,1.);
  int i = 0; while (i < 5 && K[i+1] < cf) i++;
  float w = sat((cf-K[i])/(K[i+1]-K[i])), c[5];
  for (int t=0;t<5;t++) c[t] = mix(uCurve[i*5+t], uCurve[i*5+5+t], w);
  return mix(c[0], mix(c[1],c[2],small), cell)*(1.-cu) + mix(c[3],c[4],small)*cu;
}

// Modellgelände (m AMSL): Wolken, Dunst und Niederschlag sind Höhen über Grund
float baseAt(float u){ return colAt(u,7).z; }

float gPeriod, gMpp, gWidthM; // Rauschperiode, Meter je CSS-px, Bildbreite in Bild-Metern

// Extinktion [1/m] am Punkt P (Bild-Meter). fine: mit Feinstruktur am Rand
float density(vec3 P, bool fine, out float ice){
  ice = 0.;
  float agl = P.y - baseAt(P.x/gWidthM);
  if (agl < 0.) return 0.;
  vec3 q = P/gPeriod + uSeed;
  vec4 warp = texture(uNoise, q*.37 + .31);
  // Form nach Gattung (genera.js): cu Quellwolke, kind < 0 zellig, > 0 Schleier
  vec2 uv0 = fieldUV(P.x/gWidthM, agl);
  float cu0 = texture(uCloud, uv0).w, cell0 = max(-texture(uLight, uv0).y, 0.);
  // Ränder verwerfen: Quellwolken nach oben ausbeulen, Schichten kaum
  float low = smoothstep(0., 900., agl);
  float amp = mix(mix(.04, .10, cell0), .30, cu0)*gPeriod*low;
  float bulge = texture(uNoise, q*1.1).r - .35;
  float u = (P.x + (warp.b-.5)*gPeriod*.5)/gWidthM;
  float z = agl - bulge*amp*(.35 + .65*step(0., bulge));
  vec2 uv = fieldUV(u, z);
  vec4 f = texture(uCloud, uv);
  if (f.x < .02) return 0.;
  vec4 k = texture(uLight, uv);
  ice = f.z/(f.y + f.z + 1e-6);
  float cu = f.w, cell = max(-k.y,0.)*(1.-cu), deck = max(k.y,0.)*(1.-cu), small = k.z;
  float fib = smoothstep(.75,1.,ice)*(1.-smoothstep(.3,1.,cu))*(1.-cell);
  deck *= 1. - .75*fib; // Eisschleier behalten ihre Fasern

  // Ein Rauschen je Charakter. Zellen flach und breit, Quellwolken senkrecht
  // gestreckt: ein Turm ist über seine ganze Höhe derselbe.
  float n = 0.;
  if (cu + cell < .99) n = texture(uNoise, q*vec3(.42,1.5,.6) + .17).r;
  if (cell > .01) {
    vec3 qc = q*vec3(.55,.85,1.) + .23;
    float c = 0.;
    if (small < .98) c += (1.-small)*texture(uNoise, qc).r;
    if (small > .02) c += small*texture(uNoise, qc*2.3 + .4).r;
    n = mix(n, c, cell/(1.-cu));
  }
  if (cu > .01) {
    vec3 qp = q*vec3(1.,.6,1.);
    float c = 0.;
    if (small < .98) c += (1.-small)*texture(uNoise, qp).r;
    if (small > .02) c += small*texture(uNoise, qp*2. + .4).r;
    n = mix(n, c, cu);
  }
  if (fib > .01) {
    vec3 qs = vec3(q.x*.22 + q.y*.55, q.y*2.6 + (warp.b-.5)*.5, q.z*.9);
    n = mix(n, texture(uNoise, qs).b*.6 + texture(uNoise, qs*vec3(2.,3.1,2.)+.5).b*.4, fib);
  }

  // Cirrus bleibt unkorrigiert, dort bestimmt der Eisgehalt die Durchsicht
  float thr = 1. - mix(curveAt(f.x, cu, cell, small), f.x, fib);
  float soft = mix(mix(mix(.22,.14,cell),.10,cu), .55, fib);
  float d = sat((n - thr)/soft + smoothstep(.93,1.,f.x));
  // Schleier: die Bedeckung ist Dichte, nicht Flächenanteil
  if (deck > .01) d = mix(d, f.x*(.72 + .56*mix(texture(uNoise, q*vec3(.3,1.1,.5)+.6).b, n, .5*fib)), deck);
  // Flache Untergrenze der Quellwolken
  if (cu > .01) d *= mix(1., smoothstep(0., .02*gPeriod, agl - k.w*1000.), cu);
  if (d <= 0.) return 0.;
  if (fine && fib < .9){
    float det = texture(uNoise, q*3.7 + warp.b*.3).g*.6 + texture(uNoise, q*8.3).g*.4;
    d = sat(d - (1.-d)*det*mix(mix(.5,1.,cell),1.5,cu)*(1.-deck));
  }
  d *= mix(.55 + .9*n, .15 + 1.7*n*n, fib*(1.-deck));
  return d*(.15*f.y + .041*f.z);
}

float phase(float c, float g){ return (1.-g*g)/pow(1.+g*g-2.*g*c, 1.5); }

// Stärke 0..1, logarithmisch von 0,2 bis 20 mm/h: Dichte und Größe der
// Tropfen/Flocken folgen ihr, damit leicht/mäßig/stark unterscheidbar bleiben.
float strength(float rate){ return sat(log(max(rate,.2)/.2)/log(100.)); }

// Tropfen und Flocken als angedeutete Einzelteilchen. x = Deckung des Teilchens,
// y = Deckung seiner Kontur. Alle Werte (Rate, Phase, Neigung) gelten für die
// ZELLE, nicht das Pixel, sonst werden Teilchen angeschnitten oder verzerrt.
vec2 particles(vec2 px, float W, float layer){
  vec2 cell = vec2(11.,17.); vec2 p = px + layer*vec2(5.3,8.7);
  p.y += hash(vec2(floor(p.x/cell.x), layer+uSeed))*cell.y; // Spalten versetzen
  vec2 id = floor(p/cell); vec2 key = id + layer*37. + uSeed*11.;
  vec2 c = px + (id+.5)*cell - p;                             // Zellmitte im Bild
  c.x += (hash(key+1.7)-.5)*4.; c.y += (hash(key+5.1)-.5)*4.;
  vec4 pr = colAt(c.x/W, 5), gr = colAt(c.x/W, 7);
  float amsl = uZMin + c.y*gMpp, z = max(amsl - gr.z, 0.);
  if (pr.x < .1 || amsl < gr.w + 5.*gMpp || z > pr.y*(.86+.14*hash(key+8.))) return vec2(0.);
  float st = strength(pr.x);
  if (hash(key) > mix(.10,.85,st)) return vec2(0.);
  bool snow = z > pr.z; if (z < pr.w) snow = hash(key+3.3) < .5;
  vec2 d = px - c; float dist;
  if (snow){
    // sechsstrahliger Stern
    float a = atan(d.y,d.x) + hash(key+2.)*PI, r = length(d), R = mix(2.4,3.8,st);
    float k = mod(a, PI/3.) - PI/6.;
    vec2 q = r*vec2(cos(k), abs(sin(k)));
    dist = length(vec2(max(q.x-R,0.), q.y)) - .45;
  } else {
    // Strich, mit dem Wind geneigt
    float s = clamp(colAt(c.x/W,7).x*.035, -.8, .8), len = mix(3.,6.5,st);
    vec2 ax = normalize(vec2(s,1.)); float t = clamp(dot(d,ax),-len,len);
    dist = length(d-ax*t) - mix(.45,.85,st);
  }
  return vec2(smoothstep(.5,-.5,dist), smoothstep(1.7,.2,dist));
}

void main(){
  vec2 frg = gl_FragCoord.xy + vec2(uOffX, 0.), px = frg/uPxScale;
  float W = uRes.x/uPxScale, H = uRes.y/uPxScale;
  float u = px.x/W, yG = px.y - uGround;
  gMpp = (uZMax-uZMin)/(H-uGround); gWidthM = W*gMpp;
  gPeriod = 2600.*pow(gMpp/28., .7);
  // zs: Höhe im Bild (AMSL auf der Route), z: über Modellgrund. Wo das echte
  // Tal unter dem Modellgelände liegt, gilt dort das unterste Modellniveau.
  float zs = uZMin + yG*gMpp; vec4 gr = colAt(u,7);
  float z = max(zs - gr.z, 0.);

  vec4 cz = colAt(u,0), ch = colAt(u,1), sun = colAt(u,2), dir = colAt(u,3), hz = colAt(u,4), pr = colAt(u,5);
  vec3 L = normalize(dir.xyz);

  bool strip = uGround > 0.;
  if (strip ? yG < 0. : zs < gr.w){
    float below = strip ? -yG/uGround : sat((gr.w-zs)/gMpp/70.); // 0 Oberkante .. 1
    // Boden, beleuchtet mit dem Licht, das unter den Wolken ankommt
    float t = texture(uLight, fieldUV(u, 1.)).x;
    vec3 g = colAt(u,6).rgb;
    float dq = 1./(.25 + below); // Perspektive: zum Horizont hin feiner
    float n = strip ? texture(uNoise, vec3(px.x*.0016*dq, dq*.35, .3+uSeed)).b
      : .5 + (texture(uNoise, vec3(px*vec2(.0021,.006), .3+uSeed)).b-.5)*.45 + (texture(uNoise, vec3(px*vec2(.013,.031),.7)).b-.5)*.2;
    if (!strip) {
      // Hanglicht nur nahe der Oberkante und schräg versetzt, sonst entstehen
      // senkrechte Streifen; nach unten gleichmäßig dunkler (Schnittfläche)
      float dpx = below*70., us = u + (n-.5)*dpx*.9/W, e = 5./W;
      float slope = (colAt(us+e,7).w-colAt(us-e,7).w)/(10.*gMpp);
      float lightSide = clamp(-slope*L.x*.55, -.32, .32)*exp(-dpx/16.);
      // Farbe über rund 30 px mitteln, Schnee nach unten ausdünnen
      vec3 gs = (colAt(u-.02,6).rgb + colAt(u-.01,6).rgb + g + colAt(u+.01,6).rgb + colAt(u+.02,6).rgb)/5.;
      vec3 rock = vec3(.10,.105,.10);
      float deep = 1.-exp(-(gr.w-zs)/gMpp/38.);
      g = mix(gs, rock, deep*.8)*(1.+lightSide)*mix(1.,.62,deep);
    }
    vec3 c = g*(.65+.7*n)*(sun.rgb*(.15+.5*t) + (cz.rgb+ch.rgb)*(.45+.75*t))*1.25;
    float a = 1.-exp(-hz.x*500.);
    c = mix(c, ch.rgb*(.25+.75*t), a*.6*(1.-below));
    frag = vec4(c,1.);
  } else {
    // Himmel: an der Höhe festgemacht, nicht am Bildausschnitt
    float s = pow(sat(zs/14000.), .55);
    vec3 col = mix(ch.rgb, cz.rgb, s);
    vec2 sc = floor(px/2.); float st = hash(sc);
    col += cz.w*step(.9991,st)*(.05+.22*hash(sc+7.))*smoothstep(1500.,6000.,zs);

    // Sehstrahl durch die Scheibe
    float depth = gPeriod*.9, ds = depth/float(STEPS), toM = 2200./depth;
    float jit = hash(frg);
    float T = 1.; vec3 C = vec3(0.);
    float cosV = L.z; // Blickrichtung +z
    float ph = mix(phase(cosV,.55), phase(cosV,-.15), .5)*.75;
    for (int i=0;i<STEPS;i++){
      vec3 P = vec3(px.x*gMpp, zs, (float(i)+jit)*ds);
      float ice; float b = density(P, true, ice);
      if (b <= 1e-6) continue;
      // Selbstabschattung Richtung Licht
      float tau = 0., l = gPeriod*.018, a = 0.;
      for (int k=0;k<LSTEPS;k++){
        float id; a += l; tau += density(P + L*a, false, id)*l; l *= 1.7;
      }
      float uUp = (P.x+L.x*a)/gWidthM;
      float above = texture(uLight, fieldUV(uUp, P.y + a*L.y - baseAt(uUp))).x;
      float here  = texture(uLight, fieldUV(u, z)).x;
      // Mehrfachstreuung als abklingende Oktaven (Wrenninge-Näherung)
      float ms = .62*exp(-tau) + .40*exp(-tau*.22) + .26*exp(-tau*.045);
      vec3 S = sun.rgb*ms*ph*above*above;
      // Unter dicken Wolken wird das Himmelslicht grau statt blau
      vec3 sky = mix(ch.rgb, cz.rgb, .3); float grey = dot(sky, vec3(.3,.55,.15));
      vec3 amb = mix(vec3(grey)*vec3(.94,1.,1.08), sky, here*.6)*(.42 + .80*here) + vec3(.030,.034,.042)*cz.w + colAt(P.x/gWidthM,6).rgb*sun.rgb*.05*here;
      float tr = exp(-b*ds*toM);
      C += T*(1.-tr)*(S*.78 + amb*.85);
      T *= tr;
      if (T < .01) { T = 0.; break; }
    }
    if (uCover) { frag = vec4(vec3(1.-T),1.); return; }
    col = col*T + C;

    // Niederschlag, Teil 1: zarter Schleier hinter den Wolken
    float tl = texture(uLight, fieldUV(u, z)).x;
    vec3 lit = mix(ch.rgb, cz.rgb, .3)*(.2+.8*tl) + sun.rgb*.18*tl*tl;
    if (pr.x > .02){
      float body = smoothstep(pr.y, pr.y*.6, z)*sat(pr.x/.25)*(.12+.88*T);
      float slant = clamp(colAt(u,7).y*.035, -.8, .8);
      float snow = smoothstep(-120.,120., z - pr.z);
      if (pr.w > 0. && z < pr.w) snow = .5;
      float curtain = .45 + 1.1*texture(uNoise, vec3((px.x-yG*slant)*.009, yG*.0011, .2+uSeed)).b;
      float a = body*curtain*(1.-exp(-(.10+.36*pow(pr.x,.65))*mix(.8,1.5,snow)));
      col = mix(col, lit*mix(vec3(.62,.70,.80), vec3(1.12,1.14,1.18), snow), sat(a)*.75);
    }

    // Dunst aus der Sicht am Boden, nach oben auslaufend
    float hTop = max(hz.z, 80.);
    float prof = 1.-smoothstep(min(hz.y,hTop*.9), hTop*1.15, z + (texture(uNoise, vec3(px*.004,uSeed)).b-.5)*hTop*.5);
    // Grunddunst der Mischungsschicht, höchstens wie bei 25 km Sicht
    float bg = exp(-z/1400.)*min(hz.x, 1.2e-4);
    // Vor einer Wolke liegt nur der vordere Teil des Dunstes, sonst
    // verschwände eine Nebelbank in ihrem eigenen Schleier
    float ah = (1.-exp(-1300.*max(hz.x*prof, bg)))*mix(.12, 1., T);
    vec3 hc = mix(vec3(1.), vec3(1.05,.86,.62), hz.w)*(mix(ch.rgb,cz.rgb,.15)*(.25+.75*tl) + sun.rgb*.10*tl);
    col = mix(col, hc, ah);

    // Niederschlag, Teil 2: Tropfen/Flocken VOR Wolken und Dunst. Nicht
    // beleuchtet, sondern auf Kontrast gesetzt: dunkel auf hell, hell auf dunkel.
    float bright = smoothstep(.16,.34, dot(col, vec3(.3,.55,.15)));
    vec3 ink = mix(vec3(.62,.80,1.05), vec3(.030,.085,.210), bright);
    vec3 rim = mix(vec3(.010,.020,.045), vec3(.80,.88,.96), bright);
    for (float l=0.; l<2.; l++){
      vec2 m = particles(vec2(px.x,yG), W, l);
      col = mix(col, rim, m.y*.35); col = mix(col, ink, m.x*.9);
    }
    frag = vec4(col,1.);
  }
  // Tonwertkurve (ACES-Näherung), sRGB, Rauschen gegen Farbstufen
  vec3 c = frag.rgb*uExposure;
  c = clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);
  c = mix(12.92*c, 1.055*pow(max(c,1e-5),vec3(1./2.4))-.055, step(.0031308,c));
  frag = vec4(c + (hash(frg+3.)-.5)/255., 1.);
}`;

// --- Rauschtextur ---------------------------------------------------------------

/** Kachelbares 3D-Rauschen: R Perlin-Worley (Quellformen), G Worley fein
 *  (Randzerfaserung), B Perlin (Verwerfung, Fasern). R und B sind auf
 *  Gleichverteilung gebracht: "Rauschen > 1 - Bedeckung" füllt dadurch genau
 *  den Anteil, den das Modell meldet. Gibt zwischen den Teilschritten den
 *  Hauptthread frei, auf Handys dauert das Ganze sonst spürbar. */
export async function buildNoise(N = 80) {
  const rnd = (x, y, z, s) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(s, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
    h = Math.imul(h, 2246822519); return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  };
  const octave = async (freq, kind, seed) => {
    await new Promise((r) => setTimeout(r));
    const F = freq, pts = new Float32Array(F * F * F * 3);
    for (let z = 0, i = 0; z < F; z++) for (let y = 0; y < F; y++) for (let x = 0; x < F; x++, i += 3) {
      pts[i] = rnd(x, y, z, seed); pts[i + 1] = rnd(x, y, z, seed + 1); pts[i + 2] = rnd(x, y, z, seed + 2);
    }
    const w = (a) => ((a % F) + F) % F, at = (x, y, z) => (w(z) * F * F + w(y) * F + w(x)) * 3;
    const out = new Float32Array(N * N * N), fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    for (let k = 0, o = 0; k < N; k++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++, o++) {
      const X = (i / N) * F, Y = (j / N) * F, Z = (k / N) * F, x = Math.floor(X), y = Math.floor(Y), z = Math.floor(Z);
      const fx = X - x, fy = Y - y, fz = Z - z;
      if (kind === "worley") {
        let m = 9;
        for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
          const q = at(x + a, y + b, z + c), dx = a + pts[q] - fx, dy = b + pts[q + 1] - fy, dz = c + pts[q + 2] - fz;
          const d = dx * dx + dy * dy + dz * dz; if (d < m) m = d;
        }
        out[o] = 1 - Math.min(1, Math.sqrt(m));
      } else {
        const g = (a, b, c) => { const q = at(x + a, y + b, z + c); return (pts[q] * 2 - 1) * (fx - a) + (pts[q + 1] * 2 - 1) * (fy - b) + (pts[q + 2] * 2 - 1) * (fz - c); };
        const u = fade(fx), v = fade(fy), t = fade(fz), l = (a, b, f) => a + (b - a) * f;
        out[o] = l(l(l(g(0, 0, 0), g(1, 0, 0), u), l(g(0, 1, 0), g(1, 1, 0), u), v), l(l(g(0, 0, 1), g(1, 0, 1), u), l(g(0, 1, 1), g(1, 1, 1), u), v), t);
      }
    }
    return out;
  };
  const sum = (list) => { const r = new Float32Array(N * N * N); for (const [a, w] of list) for (let i = 0; i < r.length; i++) r[i] += a[i] * w; return r; };
  const uniform = (a) => {
    // Rang über ein feines Histogramm: Sortieren wäre das Zehnfache an Zeit
    let lo = Infinity, hi = -Infinity;
    for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const BINS = 65536, k = (BINS - 1) / (hi - lo), rank = new Uint32Array(BINS), r = new Float32Array(a.length);
    for (const v of a) rank[Math.floor((v - lo) * k)]++;
    for (let i = 1; i < BINS; i++) rank[i] += rank[i - 1];
    for (let i = 0; i < a.length; i++) r[i] = (rank[Math.floor((a[i] - lo) * k)] - 1) / (a.length - 1);
    return r;
  };
  const w4 = await octave(4, "worley", 11), w8 = await octave(8, "worley", 23), w16 = await octave(16, "worley", 37);
  const p3 = await octave(3, "perlin", 51), p6 = await octave(6, "perlin", 67), p12 = await octave(12, "perlin", 83);
  const R = uniform(sum([[p3, 0.55], [p6, 0.25], [w4, 0.55], [w8, 0.28], [w16, 0.14]]));
  const G = sum([[w8, 0.6], [w16, 0.4]]);
  const B = uniform(sum([[p3, 1], [p6, 0.5], [p12, 0.25]]));
  const data = new Uint8Array(N * N * N * 4);
  for (let i = 0; i < N * N * N; i++) { data[i * 4] = R[i] * 255; data[i * 4 + 1] = G[i] * 255; data[i * 4 + 2] = B[i] * 255; data[i * 4 + 3] = 255; }
  return { N, data };
}

// --- WebGL ------------------------------------------------------------------------

/** Der Blick durch die Tiefe der Scheibe schließt Lücken: 25 % je Tiefenschicht
 *  sähen aus wie 60 bis 85 %. Die Kennlinie kehrt das um, damit die SICHTBARE
 *  Fläche der Modellbedeckung entspricht. Gemessen mit `cover: true` an
 *  gleichförmigen Testfeldern; gilt nur für die aktuellen Rausch-, Tiefen- und
 *  Wassergehaltswerte. Zeilen: Bedeckung 0, 10, 25, 50, 75, 90, 100 %; Spalten:
 *  Schicht, Zellen grob, Zellen fein, Quell grob, Quell fein. */
export const COVER_CURVE = [
  [0.047, 0.044, 0.044, 0.038, 0.036], [0.073, 0.067, 0.067, 0.058, 0.055], [0.108, 0.086, 0.089, 0.077, 0.073],
  [0.183, 0.133, 0.136, 0.12, 0.114], [0.305, 0.211, 0.217, 0.202, 0.192], [0.451, 0.325, 0.332, 0.321, 0.302], [1, 1, 1, 1, 1],
];

let noise = null; // einmal je Seite, überlebt einen verlorenen GL-Kontext

export async function createRenderer(canvas) {
  const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true, antialias: false, alpha: false, depth: false });
  if (!gl) throw new Error("WebGL2 steht in diesem Browser nicht zur Verfügung");
  const { N, data } = await (noise ??= buildNoise());
  const shader = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Shader: ${gl.getShaderInfoLog(s)}`);
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Shader: ${gl.getProgramInfoLog(prog)}`);
  gl.useProgram(prog);
  const loc = (n) => gl.getUniformLocation(prog, n);
  gl.bindVertexArray(gl.createVertexArray());

  const tex2d = (unit, name, filter) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, filter);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    gl.uniform1i(loc(name), unit);
    return (w, h, data, fmt = gl.RGBA16F) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, gl.RGBA, gl.FLOAT, data);
    };
  };
  const setCloud = tex2d(0, "uCloud", gl.LINEAR), setLight = tex2d(1, "uLight", gl.LINEAR), setCols = tex2d(2, "uCols", gl.NEAREST);
  gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_3D, gl.createTexture());
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, N, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, p, gl.LINEAR);
  gl.uniform1i(loc("uNoise"), 3);

  const TILE = 192, FRAME_MS = 14, one = new Uint8Array(4);
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  return {
    lost: () => gl.isContextLost(),
    /** @param alive liefert false, wenn das Bild nicht mehr gebraucht wird
     *  @returns {Promise<{ canvas, ms }|null>} neue 2D-Fläche und Zeichendauer,
     *  null wenn abgebrochen. Immer nur ein Aufruf zur Zeit. */
    async draw(fields, { width, height, scale, zMin = 0, zMax, groundPx, seed, exposure = 1, cover = false, curve = COVER_CURVE, alive = () => true }) {
      const W = Math.round(width * scale), H = Math.round(height * scale);
      const out = document.createElement("canvas");
      out.width = W; out.height = H;
      const ctx = out.getContext("2d");
      canvas.width = TILE; canvas.height = H;
      setCloud(fields.nx, fields.nz, fields.cloud); setLight(fields.nx, fields.nz, fields.light);
      setCols(fields.nx, COL_ROWS, fields.cols, gl.RGBA32F);
      gl.viewport(0, 0, TILE, H);
      gl.uniform2f(loc("uRes"), W, H); gl.uniform1f(loc("uPxScale"), scale); gl.uniform1f(loc("uGround"), groundPx);
      gl.uniform1f(loc("uZMin"), zMin); gl.uniform1f(loc("uZMax"), zMax); gl.uniform1f(loc("uNx"), fields.nx);
      gl.uniform1f(loc("uSeed"), seed); gl.uniform1f(loc("uExposure"), exposure);
      gl.uniform1i(loc("uCover"), cover ? 1 : 0); gl.uniform1fv(loc("uCurve"), curve.flat());
      const t0 = performance.now();
      let since = t0;
      for (let x = 0; x < W; x += TILE) {
        gl.uniform1f(loc("uOffX"), x);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        // Ein Pixel lesen heißt warten, bis die Kachel fertig ist: nur so
        // stimmt das Zeitbudget und es stauen sich keine Aufträge im Chip.
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one);
        if (gl.isContextLost()) throw new Error("WebGL-Kontext verloren");
        ctx.drawImage(canvas, x, 0);
        if (performance.now() - since > FRAME_MS) {
          await frame(); since = performance.now();
          if (!alive()) return null;
        }
      }
      return { canvas: out, ms: performance.now() - t0 };
    },
  };
}
