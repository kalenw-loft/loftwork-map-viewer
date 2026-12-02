// The star river (docs/RIVER_CONTRACT.md, v2). Two rivers of fine points flowing through time, the
// oldest work at the source and the newest at the mouth: the Loftwork river (lanes = domains) and the
// FabCafe river (lanes = cities). Each piece is one brighter star in its lane; around them a current of
// star dust drifts downstream. The dust moves entirely in the vertex shader (the river's path lives in
// a small float texture), so the CPU does no per-point work. While riding, the camera follows the
// river's centre line, and link threads light up from the pieces it passes to the pieces they link to.
// Draw calls: dust + pieces for the visible river, one thread pool, one sparse sky of distant stars.
// Like the forest, the rivers stand far from the overview (x = RX); the far plane keeps them apart.
import * as THREE from 'three';
import { S, typeOn, colorOf, neighbours, byPerson, byClient, calm } from './state.js';
import { scene, controls, label, U } from './scene.js';

export const RX = -4000;
export const rpos = [];   // piece i: where its star sits (static). Pieces of both rivers.
export const riverFog = new THREE.FogExp2(0x07080c, 0.0025);

const phone = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 760;
const qStars = +new URLSearchParams(location.search).get('stars');
const BUDGET = Math.round(qStars > 1000 ? qStars : (phone ? 60000 : 150000) * ((navigator.deviceMemory ?? 8) < 4 ? 0.7 : 1));
const NS = 1024;            // path samples (arc-length spaced) in the path texture
const PASS_R = 6;           // the rider "passes" a piece that comes this close
const RIDE_SECONDS = 60;    // source → mouth at speed 1
const THREAD_SEG = 24, THREAD_MAX = 96, THREAD_LIFE = 6.5;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
let seed = 20071;
const R = () => { seed = (seed + 0x6D2B79F5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const gauss = () => { let s = 0; for (let k = 0; k < 4; k++) s += R(); return (s - 2) * 1.732; };   // about N(0, 1)

// ---------- shared uniforms ----------
const UR = {
  uTime: { value: 0 }, uPhase: { value: 0 }, uTwinkle: { value: 0.5 }, uFogD: { value: riverFog.density },
  uHue: { value: new THREE.Color(1, 1, 1) }, uHueK: { value: 0 }, uLit: { value: -1 },
  uScale: U.uScale, uPR: U.uPR,
};
const FOG_GLSL = `float fogK(float d, float k) { float f = uFogD * k * d; return exp(-f * f); }`;

// Dust: position.x = home u, position.yz = lateral / vertical offset (in river half-widths).
// Each grain flows downstream through a short window around its home and fades in and out, so the
// dust keeps the shape of the river (denser where there is more work) while it streams.
const dustMat = (path) => new THREE.ShaderMaterial({
  uniforms: { ...UR, uPath: { value: path } },
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: `
    uniform sampler2D uPath; uniform float uTime, uPhase, uTwinkle, uFogD, uScale, uPR, uHueK; uniform vec3 uHue;
    attribute vec3 aColor; attribute vec3 aData;   // seed, speed, size
    varying vec3 vC; varying float vA;
    ${FOG_GLSL}
    vec4 path(int row, float u) {
      float x = clamp(u, 0.0, 1.0) * ${(NS - 1).toFixed(1)}; float i0 = floor(x);
      vec4 a = texelFetch(uPath, ivec2(int(i0), row), 0), b = texelFetch(uPath, ivec2(min(int(i0) + 1, ${NS - 1}), row), 0);
      return mix(a, b, x - i0);
    }
    void main() {
      float sd = aData.x, win = 0.045;
      float k = fract(uPhase * aData.y + sd * 7.31);           // where in its window the grain is
      float u = position.x + (k - 0.5) * win;
      vec4 P = path(0, u); vec3 N = path(1, u).xyz, B = path(2, u).xyz;
      float th = 0.5 * sin(u * 23.0 + sd * 6.28) + k * 0.6 * (sd - 0.5);   // a slow helical swirl
      vec2 o = mat2(cos(th), sin(th), -sin(th), cos(th)) * position.yz;
      vec3 w = P.xyz + N * o.x * P.w + B * o.y * P.w * 0.42;
      vec4 mv = modelViewMatrix * vec4(w, 1.0);
      gl_Position = projectionMatrix * mv;
      float z = -mv.z;
      float tw = 1.0 - uTwinkle * 0.55 * (0.5 + 0.5 * sin(uTime * (1.3 + sd * 2.0) + sd * 91.0));
      float px = aData.z * 0.11 * uScale / max(z, 0.1);
      gl_PointSize = clamp(px, 0.9 * uPR, 2.0 * uPR);
      float edge = smoothstep(0.0, 0.03, u) * smoothstep(1.0, 0.97, u);
      vA = 0.75 * sin(k * 3.14159) * tw * edge   // quiet: the dust is the river's shape, the pieces are what you read
         * fogK(z, 1.0) * smoothstep(0.6, 5.0, z)
         * clamp(px / (0.9 * uPR), 0.35, 1.0);                 // grains below a pixel get dimmer, not bigger
      vC = mix(aColor, aColor * 0.4 + uHue * 0.6, uHueK);
    }`,
  fragmentShader: `
    varying vec3 vC; varying float vA;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      if (d > 1.0 || vA < 0.004) discard;
      gl_FragColor = vec4(vC * vA * smoothstep(1.0, 0.35, d), 1.0);
    }`,
});

// Pieces: crisp bright stars over the quiet dust, clearly bigger with weight, a soft halo, normal blending so colours stay true.
const pieceMat = () => new THREE.ShaderMaterial({
  uniforms: UR, transparent: true, depthWrite: false,
  vertexShader: `
    uniform float uTime, uTwinkle, uFogD, uScale, uPR, uLit;
    attribute vec3 aColor; attribute vec4 aData;   // weight, seed, on, index
    varying vec3 vC; varying float vA, vCore;
    ${FOG_GLSL}
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      float z = -mv.z, w = aData.x, lit = step(abs(aData.w - uLit), 0.5);
      float px = (0.5 + 1.2 * w) * (1.0 + lit) * uScale / max(z, 0.1);
      float cap = (5.0 + 7.0 * w + 6.0 * lit) * uPR;
      gl_PointSize = aData.z * clamp(px, (3.0 + 1.6 * w) * uPR, cap);
      float tw = 1.0 - uTwinkle * 0.3 * (0.5 + 0.5 * sin(uTime * (0.9 + aData.y * 1.7) + aData.y * 57.0));
      vA = aData.z * tw * fogK(z, 0.75) * smoothstep(0.3, 2.0, z);
      vCore = 0.4 + 0.08 * lit;
      vC = mix(aColor, vec3(1.0), 0.18 + 0.5 * lit);
    }`,
  fragmentShader: `
    varying vec3 vC; varying float vA, vCore;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      if (d > 1.0 || vA < 0.004) discard;
      float core = smoothstep(vCore + 0.18, vCore, d), halo = (1.0 - d) * (1.0 - d) * 0.6;
      gl_FragColor = vec4(mix(vC, vec3(1.0), core * 0.35), (core + halo) * vA);
    }`,
});

// Threads: thin additive lines that draw themselves from a piece to the one it links to, carry a
// travelling spark, and fade out after a few seconds.
const threadMat = new THREE.ShaderMaterial({
  uniforms: UR, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  vertexShader: `
    uniform float uTime, uFogD;
    attribute vec3 aColor; attribute vec2 aT;   // along (0..1), birth time
    varying vec3 vC; varying float vA;
    ${FOG_GLSL}
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      float age = uTime - aT.y, t = aT.x;
      float grow = smoothstep(t - 0.08, t, age / 1.1);
      float fade = 1.0 - smoothstep(${(THREAD_LIFE - 2).toFixed(1)}, ${THREAD_LIFE.toFixed(1)}, age);
      float spark = exp(-pow((t - fract(age * 0.35)) * 14.0, 2.0));
      vA = grow * fade * (0.42 + 1.2 * spark) * (0.35 + 0.65 * sin(t * 3.14159)) * fogK(-mv.z, 0.35) * step(0.0, age);
      vC = aColor;
    }`,
  fragmentShader: `
    varying vec3 vC; varying float vA;
    void main() { if (vA < 0.004) discard; gl_FragColor = vec4(vC * vA, 1.0); }`,
});

// The sky: a sparse shell of faint distant stars that travels with the camera (no fog, no parallax).
const skyMat = new THREE.ShaderMaterial({
  uniforms: UR, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: `
    uniform float uTime, uTwinkle, uPR; attribute vec3 aColor; attribute float aSeed;
    varying vec3 vC; varying float vA;
    void main() {
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = (0.9 + 1.1 * fract(aSeed * 13.7)) * uPR;
      vA = 0.45 * (0.25 + 0.5 * fract(aSeed * 7.3)) * (1.0 - uTwinkle * 0.4 * (0.5 + 0.5 * sin(uTime * 1.7 + aSeed * 80.0)));
      vC = aColor;
    }`,
  fragmentShader: `
    varying vec3 vC; varying float vA;
    void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard; gl_FragColor = vec4(vC * vA * smoothstep(1.0, 0.3, d), 1.0); }`,
});

// ---------- the two rivers ----------
// Each river is a 3D meander: it swings side to side, rises and falls, and its cross-section twists a
// little, so it reads as a river in space rather than a flat ribbon. u is arc length (0 source, 1 mouth).
const SPEC = {
  loftwork: { ox: RX, oy: 34, oz: 0, len: 820, swing: 78, rise: 16, w0: 15, w1: 34, ph: 0.4, title: 'Loftwork' },
  fabcafe: { ox: RX + 300, oy: 34, oz: 120, len: 520, swing: 52, rise: 12, w0: 11, w1: 24, ph: 2.1, title: 'FabCafe' },
};
const rivers = {};
let cur = 'loftwork', built = false, visible = false, group, sky, threads;
const T = new THREE.Vector3(), Np = new THREE.Vector3(), Bp = new THREE.Vector3();

function makePath(sp) {
  const F = 4096, raw = [];
  for (let k = 0; k <= F; k++) {
    const s = k / F, calmEnd = 1 - 0.55 * Math.pow(s, 3);
    raw.push(new THREE.Vector3(
      sp.ox + sp.swing * calmEnd * (0.75 * Math.sin(s * 7.2 + sp.ph) + 0.3 * Math.sin(s * 15.5 + 1.3 + sp.ph)),
      sp.oy + sp.rise * (Math.sin(s * 5.1 + 0.8 + sp.ph) + 0.35 * Math.sin(s * 12.3 + sp.ph)),
      sp.oz + sp.len / 2 - sp.len * s));
  }
  const cum = [0];
  for (let k = 1; k <= F; k++) cum.push(cum[k - 1] + raw[k].distanceTo(raw[k - 1]));
  const L = cum[F], P = [], Tn = [], N = [], B = [], W = [];
  let j = 0;
  for (let k = 0; k < NS; k++) {
    const target = k / (NS - 1) * L;
    while (j < F - 1 && cum[j + 1] < target) j++;
    const f = (target - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
    P.push(raw[j].clone().lerp(raw[j + 1], f));
  }
  const up = new THREE.Vector3(0, 1, 0);
  for (let k = 0; k < NS; k++) {
    const a = P[Math.max(0, k - 1)], b = P[Math.min(NS - 1, k + 1)], u = k / (NS - 1);
    const t = b.clone().sub(a).normalize();
    const n = new THREE.Vector3().crossVectors(up, t).normalize(), bn = new THREE.Vector3().crossVectors(t, n).normalize();
    const tw = 0.45 * Math.sin(u * 5.5 + sp.ph) + 0.15 * Math.sin(u * 13 + 1);   // the cross-section twists a little
    const c = Math.cos(tw), s = Math.sin(tw);
    Tn.push(t); N.push(n.clone().multiplyScalar(c).addScaledVector(bn, s)); B.push(bn.clone().multiplyScalar(c).addScaledVector(n, -s));
    W.push(sp.w0 + (sp.w1 - sp.w0) * Math.pow(u, 0.8));
  }
  const data = new Float32Array(NS * 3 * 4);
  for (let k = 0; k < NS; k++) {
    data.set([P[k].x, P[k].y, P[k].z, W[k]], k * 4);
    data.set([N[k].x, N[k].y, N[k].z, 0], (NS + k) * 4);
    data.set([B[k].x, B[k].y, B[k].z, 0], (2 * NS + k) * 4);
  }
  const tex = new THREE.DataTexture(data, NS, 3, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter; tex.needsUpdate = true;
  return { P, T: Tn, N, B, W, L, tex };
}
// Frame at u, interpolated: position, tangent, normal, binormal, half-width.
function frame(rv, u, out = {}) {
  const x = clamp(u, 0, 1) * (NS - 1), i = Math.min(NS - 2, Math.floor(x)), f = x - i;
  out.p = (out.p || new THREE.Vector3()).lerpVectors(rv.path.P[i], rv.path.P[i + 1], f);
  out.t = (out.t || new THREE.Vector3()).lerpVectors(rv.path.T[i], rv.path.T[i + 1], f).normalize();
  out.n = (out.n || new THREE.Vector3()).lerpVectors(rv.path.N[i], rv.path.N[i + 1], f).normalize();
  out.b = (out.b || new THREE.Vector3()).lerpVectors(rv.path.B[i], rv.path.B[i + 1], f).normalize();
  out.w = rv.path.W[i] + (rv.path.W[i + 1] - rv.path.W[i]) * f;
  if (u < 0 || u > 1) out.p.addScaledVector(out.t, (u < 0 ? u : u - 1) * rv.path.L);   // straight on beyond the ends
  return out;
}
const local = (rv, u, ox, oy) => { const f = frame(rv, u); return f.p.addScaledVector(f.n, ox * f.w).addScaledVector(f.b, oy * f.w * 0.42); };

function buildOne(key, members, laneOf, laneNames, laneColors) {
  const sp = SPEC[key], { items } = S, path = makePath(sp);
  const rv = { key, sp, path, members, group: new THREE.Group(), labels: [] };
  rv.group.visible = false; group.add(rv.group);

  // Downstream position follows the year: half linear, half by how much work there is, so busy years get room.
  const fs = members.map((i) => items[i].f).sort((a, b) => a - b), f0 = fs[0] - 0.4, f1 = fs[fs.length - 1] + 0.25;
  const cdf = (f) => { let lo = 0, hi = fs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (fs[m] < f) lo = m + 1; else hi = m; } return lo / fs.length; };
  rv.uOf = (f) => 0.035 + 0.93 * (0.5 * (f - f0) / (f1 - f0) + 0.5 * cdf(f));

  // Lanes across the river, alternating a little up and down so the braid has depth.
  const nL = laneNames.length, count = new Array(nL).fill(0);
  for (const i of members) count[laneOf(i)]++;
  const used = laneNames.map((_, k) => k).filter((k) => count[k] > 0);
  const lane = [];
  used.forEach((k, j) => { lane[k] = { x: used.length > 1 ? -0.82 + 1.64 * j / (used.length - 1) : 0, y: (j % 2 ? 0.45 : -0.45) * (j % 4 > 1 ? 0.5 : 1), sp: 0.55 / Math.max(3, used.length) }; });
  rv.lane = lane;

  // Pieces.
  const n = members.length, P = new Float32Array(n * 3), C = new Float32Array(n * 3), D = new Float32Array(n * 4);
  rv.pu = new Float32Array(n); rv.slot = new Map();
  members.forEach((i, m) => {
    const it = items[i], ln = lane[laneOf(i)], u = rv.uOf(it.f);
    const ox = ln.x + gauss() * ln.sp * 0.6, oy = ln.y + gauss() * 0.2;
    const p = local(rv, u, ox, oy); rpos[i] = p; rv.pu[m] = u; rv.slot.set(i, m);
    P.set([p.x, p.y, p.z], m * 3);
    D.set([it.w ?? 0.5, R(), 1, i], m * 4);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('aColor', new THREE.BufferAttribute(C, 3)); g.setAttribute('aData', new THREE.BufferAttribute(D, 4));
  rv.pieces = new THREE.Points(g, pieceMat()); rv.pieces.frustumCulled = false; rv.pieces.renderOrder = 3; rv.group.add(rv.pieces);
  rv.order = members.map((_, m) => m).sort((a, b) => rv.pu[a] - rv.pu[b]);   // slots, upstream → downstream

  // Dust: most grains belong to a random piece's lane near its time (so the current is thicker where
  // there is more work and carries its lane's colour), the rest is pale neutral star dust.
  const nd = Math.round(BUDGET * (key === 'loftwork' ? 1 : 0.55));
  const DP = new Float32Array(nd * 3), DC = new Float32Array(nd * 3), DD = new Float32Array(nd * 3);
  rv.dustSrc = new Int32Array(nd); rv.dustK = new Float32Array(nd);
  for (let k = 0; k < nd; k++) {
    const sd = R(); let u, ox, oy, src = -1;
    if (R() < 0.68) {
      const m = Math.floor(R() * n); src = members[m];
      const ln = lane[laneOf(src)];
      u = clamp(rv.pu[m] + gauss() * 0.035, 0, 1); ox = ln.x + gauss() * ln.sp * 1.1; oy = ln.y + gauss() * 0.25;
    } else {
      u = R(); ox = gauss() * 0.5; oy = gauss() * 0.55;
    }
    DP.set([u, ox, oy], k * 3);
    DD.set([sd, 0.7 + 0.6 * R(), 0.5 + R() * R() * 1.6], k * 3);
    rv.dustSrc[k] = src; rv.dustK[k] = 0.5 + 0.5 * R();
  }
  const dg = new THREE.BufferGeometry();
  dg.setAttribute('position', new THREE.BufferAttribute(DP, 3)); dg.setAttribute('aColor', new THREE.BufferAttribute(DC, 3)); dg.setAttribute('aData', new THREE.BufferAttribute(DD, 3));
  rv.dust = new THREE.Points(dg, dustMat(path.tex)); rv.dust.frustumCulled = false; rv.dust.renderOrder = 1; rv.group.add(rv.dust);

  // Labels: the river's name at the source, lane names, and the years along the bank.
  const add = (s, p) => { s.position.copy(p); rv.group.add(s); rv.labels.push(s); return s; };
  add(label(sp.title, `${n.toLocaleString()} pieces · ${Math.floor(fs[0])}–${Math.floor(fs[n - 1])}`, { size: 56, world: 34 }), local(rv, -0.02, 0, 3.2));
  used.forEach((k, j) => add(label(laneNames[k], null, { color: laneColors[k], size: 40, world: 8 }), local(rv, 0.004 + 0.006 * (j % 3), lane[k].x, lane[k].y + 0.3)));
  for (let y = Math.ceil(f0); y <= Math.floor(f1); y++) {
    const s = add(label(String(y), null, { color: '#8b93a7', size: 46, world: 10 }), local(rv, rv.uOf(y), 1.35, 0.9));
    s.userData.year = y;
  }
  rivers[key] = rv;
  return rv;
}

export function buildRiver() {
  if (built) return;
  const { D, items, FAB } = S;
  group = new THREE.Group(); group.visible = false; scene.add(group);
  const lw = [], fc = [];
  items.forEach((it, i) => (it.d === FAB ? fc : lw).push(i));
  buildOne('loftwork', lw, (i) => items[i].d, D.groups.map((g) => g.en), D.groups.map((g) => g.color));
  buildOne('fabcafe', fc, (i) => items[i].fc ?? 0, D.cities.map((c) => c.en), D.cities.map((_, k) => (k % 2 ? '#F6F3EE' : '#ff6a5c')));

  // Tag index for shared-tag threads.
  tagIndex = new Map();
  items.forEach((it, i) => { if (it.g) for (const t of it.g) { let a = tagIndex.get(t); if (!a) tagIndex.set(t, (a = [])); a.push(i); } });

  // Sky.
  const ns = phone ? 1400 : 2600, SP = new Float32Array(ns * 3), SC = new Float32Array(ns * 3), SS = new Float32Array(ns);
  const tints = ['#cfd8ff', '#ffffff', '#ffe6c7', '#bfe3ff', ...D.groups.slice(0, 10).map((g) => g.color)].map((h) => new THREE.Color(h));
  for (let k = 0; k < ns; k++) {
    const z = R() * 2 - 1, a = R() * Math.PI * 2, r = 1150, q = Math.sqrt(1 - z * z);
    SP.set([Math.cos(a) * q * r, z * r * 0.8, Math.sin(a) * q * r], k * 3);
    const c = tints[R() < 0.8 ? Math.floor(R() * 4) : 4 + Math.floor(R() * 10)];
    SC.set([c.r, c.g, c.b], k * 3); SS[k] = R();
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(SP, 3)); sg.setAttribute('aColor', new THREE.BufferAttribute(SC, 3)); sg.setAttribute('aSeed', new THREE.BufferAttribute(SS, 1));
  sky = new THREE.Points(sg, skyMat); sky.frustumCulled = false; sky.renderOrder = 0; group.add(sky);

  // Thread pool.
  const nv = THREAD_MAX * THREAD_SEG * 2, tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
  tg.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const at = new Float32Array(nv * 2); for (let v = 0; v < nv; v++) at[v * 2 + 1] = -1e6;   // long dead
  tg.setAttribute('aT', new THREE.BufferAttribute(at, 2).setUsage(THREE.DynamicDrawUsage));
  threads = new THREE.LineSegments(tg, threadMat); threads.frustumCulled = false; threads.renderOrder = 4; group.add(threads);

  built = true;
  setRiver(S.river === 'fabcafe' ? 'fabcafe' : 'loftwork');
  recolorRiver(); refreshRiver();
}

// ---------- switching, filters, colours ----------
export function setRiver(which) {
  cur = which === 'fabcafe' ? 'fabcafe' : 'loftwork'; S.river = cur;
  if (!built) return;
  if (riding()) ride(false);
  for (const k in rivers) rivers[k].group.visible = k === cur;
  UR.uLit.value = -1;
}
export const whichRiver = () => cur;
export const inCurrentRiver = (i) => built && rivers[cur].slot.has(i);   // for picking: pieces of the hidden river don't count
const pieceOn = (i) => S.items[i].f <= S.yearNow && typeOn[S.items[i].t] && S.geo.attributes.aDim.array[i] > 0;

export function refreshRiver() {
  if (!built) return;
  for (const k in rivers) {
    const rv = rivers[k], a = rv.pieces.geometry.attributes.aData;
    rv.members.forEach((i, m) => { a.array[m * 4 + 2] = pieceOn(i) ? 1 : 0; });
    a.needsUpdate = true;
    for (const s of rv.labels) if (s.userData.year) s.visible = s.userData.year <= S.yearNow;
  }
}
export function recolorRiver() {
  if (!built) return;
  const c = new THREE.Color(), neutral = new THREE.Color('#b9c4e6');
  for (const k in rivers) {
    const rv = rivers[k], pc = rv.pieces.geometry.attributes.aColor, dc = rv.dust.geometry.attributes.aColor;
    rv.members.forEach((i, m) => { c.set(colorOf(S.items[i])); pc.array.set([c.r, c.g, c.b], m * 3); });
    for (let d = 0; d < rv.dustSrc.length; d++) {
      const src = rv.dustSrc[d], kk = rv.dustK[d];
      if (src >= 0) c.set(colorOf(S.items[src])); else c.copy(neutral);
      dc.array[d * 3] = c.r * kk; dc.array[d * 3 + 1] = c.g * kk; dc.array[d * 3 + 2] = c.b * kk;
    }
    pc.needsUpdate = true; dc.needsUpdate = true;
  }
}
export function setRiverVisible(on) {
  visible = !!on;
  if (!built) return;
  group.visible = visible;
  if (!visible && riding()) ride(false);
}

// ---------- views ----------
// Arrival: above and behind the source, looking down the river as it winds away.
export function entryView(k = 1) {
  const rv = rivers[cur], f = frame(rv, 0.0), a = frame(rv, 0.14), dir = f.p.clone().sub(a.p).setY(0).normalize();
  const eye = f.p.clone().addScaledVector(dir, 45 + 35 * k).add(new THREE.Vector3(0, 26 + 18 * k, 0));
  return [a.p.clone().lerp(f.p, 0.35), eye];
}
// Next to a piece, keeping the direction the camera came from.
export function pieceView(i, from, k = 1) {
  const p = rpos[i];
  if (!p) return entryView(k);
  const dir = from.clone().sub(p);
  if (dir.lengthSq() < 1) dir.set(0, 0.3, 1);
  const w = S.items[i].w ?? 0.5;
  return [p.clone(), p.clone().addScaledVector(dir.normalize(), (9 + 6 * w) * Math.sqrt(k))];
}
// Above a year on the current river, looking downstream.
export function yearView(year, k = 1) {
  const rv = rivers[cur], u = rv.uOf(year + 0.5), f = frame(rv, u), b = frame(rv, u - 0.05 * k);
  return [f.p.clone(), b.p.clone().add(new THREE.Vector3(0, 14 + 10 * k, 0))];
}

// ---------- link threads ----------
let tagIndex = new Map(), slotNext = 0, clock = 0;
const linkKinds = { related: '#9fd4ff', people: '#ffd27a', client: '#ff9ec4', tags: '#b6ff9e' };
function linksOf(i, kinds = {}) {
  const { items } = S, it = items[i], rv = rivers[cur], out = new Map();
  const ok = (j) => j !== i && rv.slot.has(j) && pieceOn(j) && !out.has(j);
  const near = (arr, cap) => arr.filter(ok).sort((a, b) => Math.abs(items[a].f - it.f) - Math.abs(items[b].f - it.f)).slice(0, cap);
  const want = (k) => kinds[k] !== false;
  if (want('related')) for (const j of near(neighbours[i] || [], 10)) out.set(j, 'related');
  if (want('people') && it.p) for (const j of near([...new Set(it.p.flatMap((p) => byPerson[p] || []))], 8)) out.set(j, 'people');
  if (want('client') && it.ci != null) for (const j of near(byClient[it.ci] || [], 8)) out.set(j, 'client');
  if (want('tags') && it.g?.length) {
    const score = new Map();
    for (const t of it.g) { const a = tagIndex.get(t); if (a && a.length < 400) for (const j of a) if (ok(j)) score.set(j, (score.get(j) || 0) + 1); }
    [...score].sort((a, b) => b[1] - a[1] || Math.abs(items[a[0]].f - it.f) - Math.abs(items[b[0]].f - it.f)).slice(0, 8).forEach(([j]) => out.set(j, 'tags'));
  }
  return [...out].map(([j, kind]) => ({ i: j, kind }));
}
// Lights threads from piece i to its linked pieces in the current river. Returns [{ i, kind }] so the
// guide can talk about them. kinds: { related, people, client, tags } (all on unless set to false).
export function linkThreads(i, kinds) {
  if (!built || !rpos[i] || !rivers[cur].slot.has(i)) return [];
  const links = linksOf(i, kinds);
  if (!links.length) return links;
  const g = threads.geometry, P = g.attributes.position.array, C = g.attributes.aColor.array, A = g.attributes.aT.array;
  const a = rpos[i], ca = new THREE.Color(colorOf(S.items[i])), cb = new THREE.Color(), ck = new THREE.Color(), c = new THREE.Color();
  const rv = rivers[cur], fa = frame(rv, rv.pu[rv.slot.get(i)]), mid = new THREE.Vector3(), q0 = new THREE.Vector3(), q1 = new THREE.Vector3();
  links.forEach(({ i: j, kind }, n) => {
    const b = rpos[j], d = a.distanceTo(b), s = slotNext; slotNext = (slotNext + 1) % THREAD_MAX;
    cb.set(colorOf(S.items[j])); ck.set(linkKinds[kind]);
    // Arch up and out of the river, more for longer links, alternating sides so a fan stays readable.
    mid.copy(a).add(b).multiplyScalar(0.5).addScaledVector(fa.b, 4 + Math.min(d * 0.2, 36)).addScaledVector(fa.n, (n % 2 ? 1 : -1) * Math.min(d * 0.08, 24));
    const birth = clock + n * 0.06;
    for (let k = 0; k < THREAD_SEG; k++) {
      for (let e = 0; e < 2; e++) {
        const t = (k + e) / THREAD_SEG, v = (s * THREAD_SEG + k) * 2 + e;
        q0.copy(a).lerp(mid, t); q1.copy(mid).lerp(b, t); q0.lerp(q1, t);
        P[v * 3] = q0.x; P[v * 3 + 1] = q0.y; P[v * 3 + 2] = q0.z;
        c.copy(ca).lerp(cb, t).lerp(ck, 0.35);
        C[v * 3] = c.r; C[v * 3 + 1] = c.g; C[v * 3 + 2] = c.b;
        A[v * 2] = t; A[v * 2 + 1] = birth;
      }
    }
  });
  g.attributes.position.needsUpdate = g.attributes.aColor.needsUpdate = g.attributes.aT.needsUpdate = true;
  UR.uLit.value = i;
  return links;
}

// ---------- riding ----------
const passFns = [];
export const onPass = (fn) => { passFns.push(fn); return () => passFns.splice(passFns.indexOf(fn) >>> 0, 1); };
let R_ = null, rideSpeed = 1;   // ride state
export const riding = () => !!R_;
export const setRideSpeed = (x) => { rideSpeed = clamp(+x || 0, 0, 3); };
export const rideProgress = () => (R_ ? R_.u : -1);

function nearestU(rv, p) {
  let best = 0, bd = Infinity;
  for (let k = 0; k < NS; k += 2) { const d = rv.path.P[k].distanceToSquared(p); if (d < bd) { bd = d; best = k; } }
  return { u: best / (NS - 1), d: Math.sqrt(bd) };
}
export function ride(on) {
  if (!built) return;
  const cam = controls.object;
  if (on) {
    if (R_) return;
    const rv = rivers[cur], nu = nearestU(rv, cam.position);
    const u = nu.d < rv.path.W[Math.round(nu.u * (NS - 1))] * 3 && nu.u < 0.97 ? nu.u : 0;
    S.tween = null; controls.autoRotate = false;
    R_ = { rv, u, t: 0, last: -1, from: cam.position.clone(), fromLook: controls.target.clone(), passed: new Set(), ptr: 0, look: controls.target.clone() };
    // Skip pieces already behind the starting point.
    while (R_.ptr < rv.order.length && rv.pu[rv.order[R_.ptr]] < u) R_.ptr++;
  } else if (R_) {
    controls.target.copy(R_.look);
    cam.up.set(0, 1, 0); cam.lookAt(R_.look);
    R_ = null;
  }
}
const rf = {}, lf = {}, eye = new THREE.Vector3(), look = new THREE.Vector3(), upV = new THREE.Vector3();
function stepRide(timeSec, camera) {
  const r = R_, rv = r.rv, dt = r.last < 0 ? 0 : clamp(timeSec - r.last, 0, 0.1); r.last = timeSec;
  r.t += dt; r.u += dt * rideSpeed / RIDE_SECONDS;
  if (r.u >= 1) { r.u = 1; ride(false); return; }
  const f = frame(rv, r.u, rf), sw = Math.sin(r.t * 0.19), sv = Math.cos(r.t * 0.13);
  eye.copy(f.p).addScaledVector(f.n, sw * f.w * 0.55).addScaledVector(f.b, 1.5 + sv * f.w * 0.16);
  const l = frame(rv, Math.min(1.02, r.u + 26 / rv.path.L), lf);
  look.copy(l.p).addScaledVector(l.n, Math.sin((r.t + 2.2) * 0.19) * l.w * 0.4).addScaledVector(l.b, 1.0);
  const blend = clamp(r.t / 2.2, 0, 1), e = blend * blend * (3 - 2 * blend);   // ease in from wherever the camera was
  if (e < 1) { eye.lerpVectors(r.from, eye, e); look.lerpVectors(r.fromLook, look, e); }
  const bank = -0.16 * Math.cos(r.t * 0.19) * e;
  upV.set(0, 1, 0).applyAxisAngle(f.t, bank);
  camera.position.copy(eye); camera.up.copy(upV); camera.lookAt(look);
  r.look.copy(look); controls.target.copy(look);

  // Passing: pieces whose place along the river the rider has just crossed, if close enough.
  const passed = [];
  while (r.ptr < rv.order.length && rv.pu[rv.order[r.ptr]] <= r.u) {
    const m = rv.order[r.ptr++], i = rv.members[m];
    if (!r.passed.has(i) && pieceOn(i)) { const d = rpos[i].distanceTo(eye); if (d < PASS_R) passed.push([d, i]); }
  }
  passed.sort((a, b) => a[0] - b[0]);
  for (const [, i] of passed) { r.passed.add(i); UR.uLit.value = i; for (const fn of passFns) try { fn(i); } catch (err) { console.error(err); } }
}

// ---------- mood ----------
const DEFAULT_MOOD = { flow: 1, twinkle: 0.5, density: 1, hue: '', narration: '' };
let M = { ...DEFAULT_MOOD }, mFrom = null, mTo = null, mT0 = -1;
const moodNums = (m) => ({ flow: clamp(+m.flow, 0, 2), twinkle: clamp(+m.twinkle, 0, 1), density: clamp(+m.density, 0, 1), hueK: /^#[0-9a-f]{6}$/i.test(m.hue || '') ? 0.55 : 0, hue: new THREE.Color(/^#[0-9a-f]{6}$/i.test(m.hue || '') ? m.hue : '#ffffff') });
let mCur = moodNums(M);
export function setMood(spec = {}) {
  const next = { ...M };
  for (const k of Object.keys(DEFAULT_MOOD)) if (spec[k] !== undefined && spec[k] !== null) next[k] = spec[k];
  M = next; mFrom = { ...mCur, hue: mCur.hue.clone() }; mTo = moodNums(M); mT0 = -1;
  if (mFrom.hueK === 0) mFrom.hue.copy(mTo.hue);   // fade the tint in, not from white
  return getMood();
}
export const getMood = () => ({ ...M });
function stepMood(timeSec) {
  if (!mTo) return;
  if (mT0 < 0) mT0 = timeSec;
  const k = calm ? 1 : clamp((timeSec - mT0) / 1.5, 0, 1), e = k * k * (3 - 2 * k);
  for (const key of ['flow', 'twinkle', 'density', 'hueK']) mCur[key] = mFrom[key] + (mTo[key] - mFrom[key]) * e;
  mCur.hue.copy(mFrom.hue).lerp(mTo.hue, e);
  if (k >= 1) mTo = null;
}

// ---------- every frame in river mode ----------
let lastT = -1, phase = 0;
export function updateRiver(timeSec, camera) {
  if (!built) return;
  clock = timeSec;
  const dt = lastT < 0 ? 0 : clamp(timeSec - lastT, 0, 0.1); lastT = timeSec;
  stepMood(timeSec);
  phase += dt * 0.12 * mCur.flow * (calm ? 0.25 : 1);
  UR.uTime.value = calm ? 0 : timeSec; UR.uPhase.value = phase; UR.uTwinkle.value = calm ? 0 : mCur.twinkle;
  UR.uHue.value.copy(mCur.hue); UR.uHueK.value = mCur.hueK; UR.uFogD.value = riverFog.density;
  const rv = rivers[cur], nd = rv.dust.geometry.attributes.position.count;
  rv.dust.geometry.setDrawRange(0, Math.round(nd * (0.15 + 0.85 * mCur.density)));
  sky.position.copy(camera.position);
  if (R_) stepRide(timeSec, camera);
}

export const stats = () => ({ phone, budget: BUDGET, dust: built ? Object.fromEntries(Object.entries(rivers).map(([k, r]) => [k, r.dust.geometry.attributes.position.count])) : null, pieces: built ? Object.fromEntries(Object.entries(rivers).map(([k, r]) => [k, r.members.length])) : null, length: built ? Object.fromEntries(Object.entries(rivers).map(([k, r]) => [k, Math.round(r.path.L)])) : null });
