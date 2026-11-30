// The Loftwork river, drawn entirely as Gaussian splats (see docs/RIVER_CONTRACT.md).
// Time flows downstream: the oldest pieces float near the source, the newest at the mouth and out on
// the sea. Each domain keeps its own lane across the water, so domains read as currents. Every piece
// is a little lantern-lily of 8-14 splats in its domain colour, bobbing on the waves and drifting
// downstream inside its year band.
//
// The environment is procedural but stored and drawn exactly like a splat capture: each splat has a
// centre, a 3D covariance, a colour and an opacity, packed into float textures. One instanced quad
// is drawn per splat; the vertex shader projects the covariance to a screen-space ellipse (EWA, as in
// 3D Gaussian Splatting) and the fragment shader evaluates the Gaussian, blended back to front with
// premultiplied alpha. A Blob worker depth-sorts the splats (16-bit counting sort) whenever the camera
// moves, and uploads only the draw order. Waves, flow, wind, mist and the mood all animate on the GPU.
//
// Like the forest, the river stands far from the overview (x = RX) and the far plane keeps them apart.
import * as THREE from 'three';
import { S, typeOn, calm, colorOf } from './state.js';
import { scene, renderer, label } from './scene.js';

export const RX = -4000;
export const rpos = [];   // piece i: where its lantern floats now (drift included, wave bob not). Same objects every frame.
export const riverFog = new THREE.FogExp2(0xc9a48e, 0.0026);

// ---------- budget ----------
// Phones get fewer splats and a lower pixel ratio: fill rate is what limits splats there.
const phone = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 760;
const qSplats = +new URLSearchParams(location.search).get('splats');
const BUDGET = qSplats > 1000 ? qSplats : (phone ? 120000 : 300000) * ((navigator.deviceMemory ?? 8) < 4 ? 0.7 : 1);
const PR_CAP = phone ? 1.25 : 1.5;
const TW = 2048;   // data texture width (splat i lives at texel (i % TW, i / TW))

// ---------- the river's shape ----------
// u runs down the river: 0 the source, 1 the mouth, past 1 the sea. Coordinates are local (x relative to RX).
const Z0 = 520, LEN = 900, ZM = Z0 - LEN;   // ZM: the mouth
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const frac = (x) => x - Math.floor(x);
const cxOf = (u) => 60 * (1 - smooth(0.72, 1, u)) * (0.8 * Math.sin(u * 9 + 0.5) + 0.2 * Math.sin(u * 21 + 1.7));   // meanders, straightening at the delta
const czOf = (u) => Z0 - LEN * u;
const halfW = (u) => { const v = clamp(u, 0, 1.1); return 9 + 26 * Math.pow(v, 1.4) + 110 * smooth(0.8, 1.06, v) ** 2; };
function at(u) {   // centre, downstream tangent, normal (to the +x bank) and half width
  const dx = (cxOf(u + 1e-3) - cxOf(u - 1e-3)) / 2e-3, l = Math.hypot(dx, LEN), tx = dx / l, tz = -LEN / l;
  return { x: cxOf(u), z: czOf(u), tx, tz, nx: -tz, nz: tx, w: halfW(u) };
}
// Nearest point on the centre line, so far land knows which bank it is on (meanders fold the (u, r) grid).
const NS = 1600, UA = -0.45, UB = 1.15, PX = new Float32Array(NS), PZ = new Float32Array(NS);
for (let k = 0; k < NS; k++) { const u = UA + (UB - UA) * k / (NS - 1); PX[k] = cxOf(u); PZ[k] = czOf(u); }
function nearest(x, z) {
  const k0 = Math.round(((Z0 - z) / LEN - UA) / (UB - UA) * (NS - 1));
  let best = Infinity, bk = 0;
  const scan = (a, b, s) => { for (let k = Math.max(0, a); k <= Math.min(NS - 1, b); k += s) { const d = (x - PX[k]) ** 2 + (z - PZ[k]) ** 2; if (d < best) { best = d; bk = k; } } };
  scan(k0 - 320, k0 + 320, 8); scan(bk - 8, bk + 8, 1);
  const f = at(UA + (UB - UA) * bk / (NS - 1));
  return { r: ((x - f.x) * f.nx + (z - f.z) * f.nz) / f.w, f };
}

// ---------- randomness and noise ----------
let seedState = 20071;
const R = () => { seedState = (seedState + 0x6D2B79F5) | 0; let t = seedState; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const hash2 = (x, z) => { let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function noise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}
const fbm = (x, z) => noise(x, z) * 0.5 + noise(x * 2.1 + 5.3, z * 2.1 - 1.7) * 0.3 + noise(x * 4.3 - 2.1, z * 4.3 + 7.9) * 0.2;
const gauss = () => { let s = 0; for (let k = 0; k < 3; k++) s += R(); return (s - 1.5) * 2; };   // cheap bell curve in about -3..3
// u in [ua, ub], weighted by river width (so samples spread evenly over area).
function wSampler(ua, ub) {
  const M = 512, c = new Float64Array(M + 1); let s = 0;
  for (let k = 0; k < M; k++) { s += halfW(ua + (ub - ua) * (k + 0.5) / M) * (ub - ua) / M; c[k + 1] = s; }
  return { total: s, pick() {
    const t = R() * s; let lo = 0, hi = M;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= t) lo = m; else hi = m; }
    return ua + (ub - ua) * (lo + (t - c[lo]) / (c[lo + 1] - c[lo] || 1)) / M;
  } };
}
// a = lo + span * v^pw: dense near lo. pdf() is its density, used to size splats to the local spacing.
const powS = (lo, span, pw) => ({ pick: () => lo + span * Math.pow(R(), pw), pdf: (a) => (1 / pw) / span * Math.pow(Math.max((a - lo) / span, 1e-4), 1 / pw - 1) });

// ---------- splat storage ----------
// T0 centre.xyz, kind | T1 cov xx xy xz yy | T2 cov yz zz, seed, opacity | T3 rgb (or piece params), glow | T4 kind-specific
// Kinds: 0 land, 1 water, 2 mist, 3 sky, 4 piece, 5 glint, 6 vegetation, 7 sun/moon, 8 far hills, 9 delta sandbar.
let n = 0, cap = 0, T0, T1, T2, T3, T4, C3, RAD, KW, PO;
const CV = new Float64Array(6);
function cov3(ax, ay, az, sa, bx, by, bz, sb, cx, cy, cz, sc) {   // Σ = Σ s² v vᵀ over three orthonormal axes
  const a = sa * sa, b = sb * sb, c = sc * sc;
  CV[0] = a * ax * ax + b * bx * bx + c * cx * cx; CV[1] = a * ax * ay + b * bx * by + c * cx * cy; CV[2] = a * ax * az + b * bx * bz + c * cx * cz;
  CV[3] = a * ay * ay + b * by * by + c * cy * cy; CV[4] = a * ay * az + b * by * bz + c * cy * cz; CV[5] = a * az * az + b * bz * bz + c * cz * cz;
  return Math.max(sa, sb, sc) * 3;
}
const flat = (tx, tz, st, sn, sy) => cov3(tx, 0, tz, st, 0, 1, 0, sy, -tz, 0, tx, sn);   // lying flat, long axis along (tx, tz)
const ell = (sx, sy, sz) => { CV.fill(0); CV[0] = sx * sx; CV[3] = sy * sy; CV[5] = sz * sz; return Math.max(sx, sy, sz) * 3; };
function rod(ax, ay, az, sa, sb) {   // a needle along a, round across: Σ = sb² I + (sa² - sb²) a aᵀ
  const l = Math.hypot(ax, ay, az); ax /= l; ay /= l; az /= l; const k = sa * sa - sb * sb, b = sb * sb;
  CV[0] = b + k * ax * ax; CV[1] = k * ax * ay; CV[2] = k * ax * az; CV[3] = b + k * ay * ay; CV[4] = k * ay * az; CV[5] = b + k * az * az;
  return Math.max(sa, sb) * 3;
}
function tumble(sx, sy, sz) {   // a randomly turned ellipsoid (uniform random quaternion)
  const u1 = R(), u2 = R() * 6.2832, u3 = R() * 6.2832, a = Math.sqrt(1 - u1), b = Math.sqrt(u1);
  const x = a * Math.sin(u2), y = a * Math.cos(u2), z = b * Math.sin(u3), w = b * Math.cos(u3);
  return cov3(1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y), sx,
    2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x), sy,
    2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y), sz);
}
// kw: how the sorter treats it (0 world, 1 camera-relative sky, 2 sun/moon, 3 drifting piece); po: piece index.
function put(kind, x, y, z, r, g, b, glow, op, q0, q1, q2, q3, rad, kw = 0, po = -1) {
  if (n >= cap) return;
  const j = n * 4;
  T0[j] = x; T0[j + 1] = y; T0[j + 2] = z; T0[j + 3] = kind;
  T1[j] = CV[0]; T1[j + 1] = CV[1]; T1[j + 2] = CV[2]; T1[j + 3] = CV[3];
  T2[j] = CV[4]; T2[j + 1] = CV[5]; T2[j + 2] = R(); T2[j + 3] = op;
  T3[j] = r; T3[j + 1] = g; T3[j + 2] = b; T3[j + 3] = glow;
  T4[j] = q0; T4[j + 1] = q1; T4[j + 2] = q2; T4[j + 3] = q3;
  C3[n * 3] = x; C3[n * 3 + 1] = y; C3[n * 3 + 2] = z; RAD[n] = rad; KW[n] = kw; PO[n] = po;
  n++;
}
const jit = (c, k = 0.12) => { const s = 1 - k + 2 * k * R(); return [c[0] * s, c[1] * s, c[2] * s]; };
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// ---------- shaders ----------
const SKY_GLSL = `
const float RXV = ${RX.toFixed(1)}, ZM = ${ZM.toFixed(1)};
uniform vec3 uZenith, uHorizon, uSunDir, uSunCol, uMoonDir, uLightDir, uLightCol, uAmb, uWater, uFogColor;
uniform float uSunUp, uNight, uActive;
vec3 skyCol(vec3 d) {
  vec3 c = mix(uHorizon, uZenith, smoothstep(-0.02, 0.55, d.y));
  c = mix(c, uFogColor, smoothstep(0.02, -0.25, d.y));   // below the horizon: haze over the sea
  float s = max(dot(d, uSunDir), 0.0), m = max(dot(d, uMoonDir), 0.0);
  c += uSunCol * (0.22 * pow(s, 5.0) + 0.5 * pow(s, 64.0)) * uSunUp;
  c += vec3(0.5, 0.6, 0.8) * 0.12 * pow(m, 12.0) * uNight;
  return c;
}`;
const VERT = `
precision highp sampler2D;
${SKY_GLSL}
uniform sampler2D tC, tA, tB, tD, tE, tP;
uniform vec2 uViewport;
uniform float uTime, uWave, uFlow, uFlowPhase, uMist, uSparkle, uOpen, uFogDensity, uMaxPx;
attribute float aIdx;
varying vec4 vCol; varying vec2 vUV; varying float vK;
// Height and slope of the water: a few sines leaning downstream, plus a long swell on the open sea.
vec3 waveAt(vec2 p, float oc) {
  vec3 r = vec3(0.0); float t = uTime;
  #define W(dx, dz, k, sp, a, ph) { vec2 d = normalize(vec2(dx, dz)); float th = dot(d, p) * k - t * sp + ph; r += a * vec3(sin(th), d * (k * cos(th))); }
  W(0.2, -1.0, 0.22, 1.1, 1.0, 0.0) W(-0.7, -0.7, 0.41, 1.6, 0.5, 1.3) W(0.9, -0.4, 0.83, 2.3, 0.25, 2.1) W(-0.3, -0.95, 1.7, 3.1, 0.12, 4.0)
  W(0.15, 1.0, 0.05, 0.6, 2.4 * oc, 0.7)
  return r * uWave * mix(0.09, 0.45, oc);
}
void main() {
  vCol = vec4(0.0); vUV = vec2(0.0); vK = 1.0; gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
  if (uActive < 0.5) return;
  int i = int(aIdx + 0.5); ivec2 st = ivec2(i & 2047, i >> 11);
  vec4 c0 = texelFetch(tC, st, 0), c1 = texelFetch(tA, st, 0), c2 = texelFetch(tB, st, 0), c3 = texelFetch(tD, st, 0), c4 = texelFetch(tE, st, 0);
  int kind = int(c0.w + 0.5);
  vec3 p = c0.xyz, col = c3.rgb, cam = cameraPosition - vec3(RXV, 0.0, 0.0);
  float a = c2.w, glow = c3.a, seed = c2.z;
  bool fog = true;
  mat3 Sg = mat3(c1.x, c1.y, c1.z, c1.y, c1.w, c2.x, c1.z, c2.x, c2.y);
  float lit = 0.3 + 0.7 * max(uLightDir.y, 0.0);
  vec3 light = uAmb * 1.25 + uLightCol * lit * 0.9;
  float oc = max(smoothstep(ZM + 80.0, ZM - 250.0, p.z), uOpen * 0.7);   // how much this is open sea

  if (kind == 1 || kind == 5) {   // water and glints
    float r = c4.z, lim = 1.04 + 7.0 * uOpen;   // the banks step back as the river opens into delta and sea
    if (r != 0.0) a *= 1.0 - smoothstep(lim - 0.12, lim + 0.04, abs(r));
    vec3 w = waveAt(p.xz, oc);
    p.y += w.x;
    vec3 N = normalize(vec3(-w.y, 1.0, -w.z)), V = normalize(cam - p), Rf = reflect(-V, N); Rf.y = abs(Rf.y);
    if (kind == 1) {
      float fr = 0.05 + 0.95 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
      float streak = sin(dot(p.xz, c4.xy) * 0.3 + uFlowPhase * 1.6 + seed * 6.283) * sin(dot(p.xz, vec2(-c4.y, c4.x)) * 0.8 + seed * 3.0);
      vec3 body = uWater * (uAmb * 0.8 + uLightCol * 0.3 * lit) * c3.r * (1.0 + 0.12 * streak * (0.3 + uFlow));
      body = mix(body, body * 1.6 + uAmb * 0.08, smoothstep(0.55, 1.05, abs(r)) * (1.0 - uOpen));   // shallows by the banks
      col = mix(body, skyCol(Rf) * 0.9, fr * 0.6);
      col += uLightCol * pow(max(dot(Rf, uLightDir), 0.0), 200.0) * (1.0 + 2.5 * uSparkle);
    } else {   // sun glints by day, bioluminescence by night
      float tw = pow(0.5 + 0.5 * sin(uTime * (1.5 + seed * 3.0) + seed * 90.0), 10.0);
      float sun = pow(max(dot(Rf, uLightDir), 0.0), 24.0);
      col = mix(uLightCol * 1.8 + 0.25, vec3(0.3, 1.0, 0.85) * 1.3, uNight);
      a *= uSparkle * tw * mix(sun * 1.6 + 0.05, 0.9, uNight);
      glow = 1.0;
    }
  } else if (kind == 4) {   // a piece: lily petals, a lantern core, a halo and a reflection streak
    int pi = int(c4.x + 0.5);
    vec4 P = texelFetch(tP, ivec2(pi & 2047, pi >> 11), 0);
    float A = c4.w, f = fract(uFlowPhase / (2.0 * A) + fract(float(pi) * 0.618034));
    p.xz += c4.yz * A * (2.0 * f - 1.0);   // drift downstream, looping inside the year band
    float role = c3.b;
    if (role > 2.5) {   // reflection: lies on the water and points at the viewer
      float rr = c1.x; vec2 tc = cam.xz - p.xz; float lc = length(tc); tc = lc > 1e-3 ? tc / lc : vec2(0.0, 1.0);
      p.xz += tc * rr * 1.5; p.y = 0.03;
      vec3 ax = vec3(tc.x, 0.0, tc.y), bx = vec3(-tc.y, 0.0, tc.x);
      Sg = outerProduct(ax, ax) * (rr * rr * 2.6) + outerProduct(bx, bx) * (rr * rr * 0.09) + mat3(0.0, 0.0, 0.0, 0.0, 0.0009, 0.0, 0.0, 0.0, 0.0);
    }
    p.y += waveAt(p.xz, oc).x;
    col = mix(P.rgb, vec3(1.0), c3.r) * c3.g;
    if (role < 0.5) col *= 0.45 + light * 0.6 + 0.25 * uNight; else col *= 1.0 + 0.6 * uNight;
    a *= P.a * smoothstep(0.0, 0.06, f) * smoothstep(1.0, 0.94, f);
    if (role > 2.5) a *= 0.7 + 0.3 * sin(uTime * 2.5 + p.x * 0.7 + seed * 9.0);
  } else if (kind == 0 || kind == 6 || kind == 9) {   // land, reeds and trees, delta sandbars
    if (kind != 9) {
      p.xz += c4.xy * c4.z * 7.0 * uOpen;   // banks step back...
      p.y -= uOpen * uOpen * 6.0;             // ...and sink as the river becomes sea
      a *= 1.0 - 0.85 * smoothstep(0.6, 1.0, uOpen);
    } else a *= smoothstep(0.15, 0.38, uOpen) * smoothstep(0.85, 0.6, uOpen);
    if (kind == 6) p.xz += vec2(0.8, 0.6) * sin(uTime * 1.3 + seed * 6.283 + p.x * 0.05) * c4.w * (0.5 + 0.5 * uWave);
    col *= light;
  } else if (kind == 2) {   // mist drifting downstream
    float L = c4.z, ph = fract(uTime * (0.25 + 0.5 * uFlow) / L + seed);
    p.xz += c4.xy * (ph - 0.5) * L;
    a *= (0.04 + 0.9 * uMist) * smoothstep(0.0, 0.2, ph) * smoothstep(1.0, 0.8, ph);
    col = mix(uFogColor, uHorizon, 0.4) * (0.85 + 0.3 * c3.r) + uLightCol * 0.08;
  } else if (kind == 3) {   // sky: haze, clouds and stars, always 1200 away
    fog = false;
    vec3 d = normalize(p); p += cam;
    if (c3.g < 0.5) col = skyCol(d) * (0.96 + 0.08 * c3.r);
    else if (c3.g < 1.5) {
      col = vec3(0.8, 0.87, 1.0) * (0.7 + 0.6 * c3.r);
      a *= uNight * (0.55 + 0.45 * sin(uTime * (0.8 + seed * 2.0) + seed * 50.0)) * smoothstep(0.03, 0.25, d.y);
    } else {
      float s = pow(max(dot(d, uSunDir), 0.0), 3.0);
      col = mix(mix(uHorizon, uZenith, 0.35) * 0.95, uSunCol * 1.15 + uAmb * 0.2, s * 0.8 * uSunUp + 0.08);
      col = mix(col, uZenith * 0.7 + 0.03, uNight * 0.7);
      a *= 0.6 + 0.4 * c3.r;
    }
  } else if (kind == 7) {   // sun and moon
    fog = false;
    bool moon = c4.x > 0.5;
    vec3 d = moon ? uMoonDir : uSunDir;
    vec3 rt = normalize(cross(d, vec3(0.0, 1.0, 0.0)) + vec3(1e-4, 0.0, 0.0)), up = cross(rt, d);
    p = cam + d * 1100.0 + rt * p.x + up * p.y;
    if (moon) { col = vec3(0.86, 0.9, 1.0) * c3.r; a *= uNight; }
    else { col = mix(uSunCol, vec3(1.0, 0.97, 0.9), c3.r) * 1.3; a *= uSunUp; }
  } else col *= uAmb * 1.2 + uLightCol * 0.35;   // far hills

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float z = -mv.z;
  if (fog) {
    float dist = length(mv.xyz), ff = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
    col = mix(col, uFogColor, ff);
    a *= (1.0 - ff * glow) * smoothstep(0.4, 2.5, z);   // glows fade into fog; nothing huge right on the lens
  }
  if (z < 0.2 || a < 0.004) return;
  vec4 clip = projectionMatrix * mv;
  // EWA projection: Σ' = J W Σ Wᵀ Jᵀ, with J the Jacobian of the perspective divide at this centre.
  float fx = projectionMatrix[0][0] * uViewport.x * 0.5, fy = projectionMatrix[1][1] * uViewport.y * 0.5;
  mat3 J = mat3(fx / z, 0.0, 0.0, 0.0, fy / z, 0.0, fx * mv.x / (z * z), fy * mv.y / (z * z), 0.0);
  mat3 T = J * mat3(viewMatrix);
  mat3 cv = T * Sg * transpose(T);
  float A_ = cv[0][0] + 0.3, B_ = cv[0][1], C_ = cv[1][1] + 0.3;   // +0.3 px²: low-pass, no sub-pixel aliasing
  float mid = 0.5 * (A_ + C_), rad = length(vec2(0.5 * (A_ - C_), B_));
  float l1 = mid + rad, l2 = max(mid - rad, 0.1);
  vec2 v1 = abs(B_) < 1e-6 ? (A_ >= C_ ? vec2(1.0, 0.0) : vec2(0.0, 1.0)) : normalize(vec2(B_, l1 - A_));
  vec2 v2 = vec2(-v1.y, v1.x);
  // Quad reaches only as far as the Gaussian is visible (alpha > 1/255): faint splats get small quads.
  float k = min(3.0, sqrt(2.0 * log(a * 255.0)));
  float s1 = min(k * sqrt(l1), uMaxPx), s2 = min(k * sqrt(l2), uMaxPx);
  gl_Position = clip;
  gl_Position.xy += (position.x * s1 * v1 + position.y * s2 * v2) * 2.0 / uViewport * clip.w;
  vUV = position.xy * vec2(s1 / sqrt(l1), s2 / sqrt(l2));   // in standard deviations along the ellipse axes
  vCol = vec4(col, min(a, 1.0)); vK = 1.0 - 0.9 * glow;
}`;
// exp(-0.5 dᵀ Σ'⁻¹ d), with d already expressed in the eigenbasis of Σ' (so Σ'⁻¹ is the identity there).
// Premultiplied; glows put out less alpha than colour, so they add light instead of covering.
const FRAG = `
varying vec4 vCol; varying vec2 vUV; varying float vK;
void main() {
  float g = vCol.a * exp(-0.5 * dot(vUV, vUV));
  if (g < 0.004) discard;
  gl_FragColor = vec4(vCol.rgb * g, g * vK);
}`;

const UR = {
  tC: { value: null }, tA: { value: null }, tB: { value: null }, tD: { value: null }, tE: { value: null }, tP: { value: null },
  uViewport: { value: new THREE.Vector2(1, 1) }, uMaxPx: { value: 1024 }, uActive: { value: 0 },
  uTime: { value: 0 }, uWave: { value: 0.6 }, uFlow: { value: 0.6 }, uFlowPhase: { value: 0 }, uMist: { value: 0.35 }, uSparkle: { value: 0.6 },
  uOpen: { value: 0 }, uFogDensity: { value: 0.0026 }, uSunUp: { value: 1 }, uNight: { value: 0 },
  ...Object.fromEntries(['uZenith', 'uHorizon', 'uSunDir', 'uSunCol', 'uMoonDir', 'uLightDir', 'uLightCol', 'uAmb', 'uWater', 'uFogColor'].map((k) => [k, { value: new THREE.Vector3() }])),
};
const splatMat = new THREE.ShaderMaterial({
  uniforms: UR, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: true,
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
});
// Behind the splats, a plain gradient dome (one cheap pass) so the sky is never see-through.
const domeMat = new THREE.ShaderMaterial({
  uniforms: UR, side: THREE.BackSide, depthWrite: false, depthTest: false,
  vertexShader: `uniform float uActive; varying vec3 vDir;
    void main() { vDir = position; gl_Position = uActive < 0.5 ? vec4(0.0, 0.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `${SKY_GLSL} varying vec3 vDir;
    void main() { float h = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453); gl_FragColor = vec4(skyCol(normalize(vDir)) + (h - 0.5) / 255.0, 1.0); }`,
});

// ---------- depth sorting (in a worker) ----------
// Splats in front of the camera and roughly inside the view are depth-keyed into 16 bits and
// counting-sorted far to near. Sky splats sit behind everything, the sun and moon just in front of them.
function sorter() {
  let C, K, Rd, PO, PD, n = 0, keys, idx, dep;
  const counts = new Uint32Array(65536);
  return (m) => {
    if (m.init) { ({ C, K, Rd, PO, PD } = m.init); n = K.length; keys = new Uint16Array(n); idx = new Uint32Array(n); dep = new Float32Array(n); return null; }
    const { vp: e, cam, phase, P0, P1, out } = m;
    let cnt = 0, lo = Infinity, hi = -Infinity;
    for (let i = 0; i < n; i++) {
      const k = K[i]; let x = C[3 * i], y = C[3 * i + 1], z = C[3 * i + 2], d;
      if (k === 2) d = 2600;
      else {
        if (k === 1) { x += cam[0]; y += cam[1]; z += cam[2]; }
        else if (k === 3) { const j = PO[i] * 4, A = PD[j + 2], t = phase / (2 * A) + PD[j + 3], s = A * (2 * (t - Math.floor(t)) - 1); x += PD[j] * s; z += PD[j + 1] * s; }
        const w = e[3] * x + e[7] * y + e[11] * z + e[15];
        if (w < 0.2) continue;
        const r = Rd[i], cx = e[0] * x + e[4] * y + e[8] * z + e[12], cy = e[1] * x + e[5] * y + e[9] * z + e[13];
        const mx = w * 1.2 + r * P0, my = w * 1.2 + r * P1;
        if (cx > mx || cx < -mx || cy > my || cy < -my) continue;
        d = k === 1 ? w + 3000 : w;
      }
      dep[cnt] = d; idx[cnt++] = i; if (d < lo) lo = d; if (d > hi) hi = d;
    }
    const sc = 65535 / Math.max(hi - lo, 1e-6);
    counts.fill(0);
    for (let j = 0; j < cnt; j++) { const q = ((hi - dep[j]) * sc) | 0; keys[j] = q; counts[q]++; }
    for (let q = 1; q < 65536; q++) counts[q] += counts[q - 1];
    for (let j = cnt - 1; j >= 0; j--) out[--counts[keys[j]]] = idx[j];
    return { out, count: cnt };
  };
}
let worker = null, sortLocal = null, sortBusy = false, sortDirty = true, outBuf = null, lastSortT = 0;
const sortStats = { ms: 0, count: 0 };

// ---------- mood ----------
const FORM_OPEN = { river: 0, delta: 0.45, ocean: 1 };
const DEFAULT_MOOD = { form: 'river', timeOfDay: 0.74, water: '#23455a', sky: '#f2a27a', waveHeight: 0.6, flow: 0.6, mist: 0.35, sparkle: 0.6, narration: '' };
let M = { ...DEFAULT_MOOD };
const hex3 = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255);
const numOf = (m) => ({ open: FORM_OPEN[m.form], tod: m.timeOfDay, water: hex3(m.water), sky: hex3(m.sky), wave: m.waveHeight, flow: m.flow, mist: m.mist, sparkle: m.sparkle });
let cur = numOf(M), from = cur, to = cur, tw0 = -1;
function toHex(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (/^#?([0-9a-f]{3}){1,2}$/i.test(s)) { const h = s.replace('#', ''); return '#' + (h.length === 3 ? [...h].map((c) => c + c).join('') : h).toLowerCase(); }
  const name = s.toLowerCase();
  if (name in THREE.Color.NAMES || /^(rgb|hsl)a?\(/.test(name)) return '#' + new THREE.Color().setStyle(name).getHexString();
  return null;
}
// Apply a partial Mood; unknown keys are ignored, missing ones kept. Animated over about 2 s.
export function setMood(spec) {
  if (!spec || typeof spec !== 'object') return getMood();
  const next = { ...M }, num = (v) => (v == null || v === '' || !Number.isFinite(+v) ? null : +v);
  if (Object.hasOwn(FORM_OPEN, spec.form)) next.form = spec.form;
  const t = num(spec.timeOfDay); if (t != null) next.timeOfDay = frac(t) === 0 && t >= 1 ? 0 : frac(t);
  for (const [key, hi] of [['waveHeight', 2], ['flow', 2], ['mist', 1], ['sparkle', 1]]) { const v = num(spec[key]); if (v != null) next[key] = clamp(v, 0, hi); }
  for (const key of ['water', 'sky']) { const h = toHex(spec[key]); if (h) next[key] = h; }
  if (spec.narration != null) next.narration = String(spec.narration).slice(0, 240);
  M = next; from = { ...cur }; to = numOf(M); tw0 = performance.now() / 1000;
  if (calm) { cur = to; tw0 = -1; }
  return getMood();
}
export const getMood = () => ({ ...M });
function tweenMood(now) {
  if (tw0 < 0) return;
  const k = clamp((now - tw0) / 2, 0, 1), e = k * k * (3 - 2 * k), L = (a, b) => a + (b - a) * e;
  const dt = frac(to.tod - from.tod + 0.5) - 0.5;   // the short way round the clock
  cur = { open: L(from.open, to.open), tod: frac(from.tod + dt * e), water: mix3(from.water, to.water, e), sky: mix3(from.sky, to.sky, e),
    wave: L(from.wave, to.wave), flow: L(from.flow, to.flow), mist: L(from.mist, to.mist), sparkle: L(from.sparkle, to.sparkle) };
  if (k >= 1) tw0 = -1;
}
// Time of day → sun, sky and light. The sun sets downstream (−z), so dusk lays a glitter path up the river.
const NIGHT_Z = [0.02, 0.03, 0.07], TWI_Z = [0.17, 0.21, 0.42], DAY_Z = [0.27, 0.48, 0.8];
const NIGHT_H = [0.06, 0.08, 0.14], GOLD_H = [0.98, 0.6, 0.4], DAY_H = [0.72, 0.82, 0.92];
const setV = (k, v) => UR[k].value.set(v[0], v[1], v[2]);
function applyMood() {
  const c = cur, e = Math.sin((c.tod - 0.25) * Math.PI * 2), el = Math.asin(e), az = (c.tod - 0.75) * Math.PI;
  const day = smooth(-0.05, 0.35, e), gold = Math.exp(-((e / 0.2) ** 2)), night = smooth(0, -0.2, e);
  const zen = mix3(mix3(NIGHT_Z, DAY_Z, day), TWI_Z, gold * 0.6);
  const hor = mix3(mix3(mix3(NIGHT_H, DAY_H, day), GOLD_H, gold), c.sky, 0.5);
  const sun = [Math.sin(az) * Math.cos(el), e, -Math.cos(az) * Math.cos(el)];
  const sunUp = smooth(-0.08, 0.04, e), sunCol = mix3([1, 0.5, 0.24], [1, 0.95, 0.86], smooth(0.02, 0.4, e)).map((v) => v * sunUp);
  const moon = new THREE.Vector3(-sun[0], Math.max(-e * 0.8, 0) + 0.12, -sun[2]).normalize().toArray();
  const ld = new THREE.Vector3().fromArray(mix3([sun[0], Math.max(e, 0.04), sun[2]], moon, night)).normalize().toArray();
  const lc = sunCol.map((v, k) => v + [0.3, 0.36, 0.5][k] * night);
  const amb = mix3(zen, hor, 0.45).map((v) => v * 0.85);
  const lum = (v) => v[0] * 0.3 + v[1] * 0.55 + v[2] * 0.15;
  const fogC = mix3(hor, [lum(hor), lum(hor), lum(hor) * 1.05], c.mist * 0.35);
  setV('uZenith', zen); setV('uHorizon', hor); setV('uSunDir', sun); setV('uSunCol', sunCol); setV('uMoonDir', moon);
  setV('uLightDir', ld); setV('uLightCol', lc); setV('uAmb', amb); setV('uWater', c.water); setV('uFogColor', fogC);
  UR.uSunUp.value = sunUp; UR.uNight.value = night; UR.uOpen.value = c.open;
  UR.uWave.value = c.wave; UR.uFlow.value = c.flow; UR.uMist.value = c.mist; UR.uSparkle.value = c.sparkle;
  UR.uFogDensity.value = 0.0012 + 0.0055 * Math.pow(c.mist, 1.3);
  riverFog.color.setRGB(fogC[0], fogC[1], fogC[2], THREE.SRGBColorSpace); riverFog.density = UR.uFogDensity.value;
}

// ---------- building ----------
let built = false, group, splats, order, pieceTex, uOfF = null;
const PD = [], rest = [], psize = [], yearLabels = [];
const groundY = (r, w, x, z) => { const a = Math.abs(r); return 0.1 + 1.4 * smooth(1, 1.5, a) + (a - 1) * Math.min(w, 40) * 0.035 + Math.max(0, fbm(x / 90, z / 90) - 0.3) * 30 * smooth(1.6, 4, a); };
function landColor(a, x, z) {
  const nB = fbm(x / 25, z / 25), m = noise(x / 6, z / 6);
  if (a < 1.12) return jit(mix3([0.34, 0.29, 0.22], [0.52, 0.46, 0.36], m));
  if (a < 1.5) return jit(mix3([0.46, 0.44, 0.4], [0.3, 0.36, 0.18], clamp(smooth(1.12, 1.5, a) + (m - 0.5) * 0.6, 0, 1)));
  if (nB > 0.66) return jit([0.5, 0.42, 0.22]);   // a dry field
  return jit(mix3([0.13, 0.2, 0.1], [0.34, 0.37, 0.17], nB), 0.18);
}

export function buildRiver() {
  if (built) return;
  const t0 = performance.now();
  const { items, N } = S, G = S.D.groups.length;
  cap = Math.ceil(BUDGET);
  const rows = Math.ceil(cap / TW), F = () => new Float32Array(rows * TW * 4);
  T0 = F(); T1 = F(); T2 = F(); T3 = F(); T4 = F();
  C3 = new Float32Array(cap * 3); RAD = new Float32Array(cap); KW = new Uint8Array(cap); PO = new Int32Array(cap).fill(-1);
  n = 0; seedState = 20071;

  // Pieces. Downstream position follows the year, half linear and half by how much work there is, so busy
  // years get room. Domains keep lanes across the water (capped so lanes stay together out on the sea).
  const fs = items.map((it) => it.f).sort((a, b) => a - b), fMin = fs[0], fMax = fs[N - 1];
  const cdf = (f) => { let lo = 0, hi = N; while (lo < hi) { const m = (lo + hi) >> 1; if (fs[m] < f) lo = m + 1; else hi = m; } return lo / N; };
  uOfF = (f) => 0.02 + 1.04 * (0.35 * (f - fMin) / (fMax - fMin) + 0.65 * cdf(f));
  const PETALS = phone ? [4, 3, 5, 3] : [6, 4, 8, 3];
  for (let i = 0; i < N; i++) {
    const it = items[i], u = uOfF(it.f), f = at(u), lw = Math.min(f.w, 46), laneW = 1.6 * lw / G;
    const lat = ((it.d + 0.5) / G * 2 - 1) * 0.8 * lw + (R() - 0.5) * laneW * 0.7;
    const x = f.x + f.nx * lat + f.tx * (R() - 0.5) * 2, z = f.z + f.nz * lat + f.tz * (R() - 0.5) * 2, y = 0.22;
    const rr = 0.55 + 0.6 * Math.pow(it.w ?? 0.5, 1.3);   // about 1.6 across for an average piece
    const yr = Math.floor(it.f), A = clamp((uOfF(yr + 1) - uOfF(yr)) * LEN * 0.25, 1.2, 5);
    PD.push(f.tx, f.tz, A, frac(i * 0.618034));
    rest[i] = new THREE.Vector3(x, y, z); psize[i] = rr; rpos[i] = new THREE.Vector3(RX + x, y, z);
    const P = (dx, dy, dz, wm, br, role, glow, op, rad) => put(4, x + dx, y + dy, z + dz, wm, br, role, glow, op, i, f.tx, f.tz, A, rad, 3, i);
    const np = PETALS[it.t], ring = rr * (it.t === 2 ? 0.75 : 0.5), ph = R() * 6.28;
    for (let k = 0; k < np; k++) {
      const th = ph + k * 6.2832 / np + (R() - 0.5) * 0.4, cx = Math.cos(th), cz = Math.sin(th);
      const rad = flat(cx, cz, rr * (it.t === 2 ? 0.22 : 0.36), rr * 0.2, 0.04);
      P(cx * ring, 0.03, cz * ring, R() * 0.08, 0.95 + R() * 0.25, 0, 0.15, 0.95, rad);
    }
    if (it.t === 0 && !phone) for (let k = 0; k < 3; k++) {   // projects: a second, paler ring
      const th = ph + (k + 0.5) * 2.094, cx = Math.cos(th), cz = Math.sin(th);
      P(cx * rr * 0.25, 0.1, cz * rr * 0.25, 0.35, 1.05, 0, 0.12, 0.85, flat(cx, cz, rr * 0.22, rr * 0.13, 0.05));
    }
    P(0, rr * 0.22, 0, 0.35, 1.5, 1, 0.35, 0.95, ell(rr * 0.2, rr * 0.2, rr * 0.2));   // the lantern core
    if (it.t === 1) P(0, rr * 0.6, 0, 0.45, 1.4, 1, 0.3, 0.9, rod(0, 1, 0, rr * 0.45, rr * 0.16));   // findings: a tall paper lantern
    P(0, rr * 0.3, 0, 0.05, 1.1, 2, 0.95, 0.2, ell(rr * 1.1, rr * 0.6, rr * 1.1));   // halo
    CV.fill(0); CV[0] = rr;   // reflection: the shader builds its covariance (T1.x carries the size)
    P(0, -0.2, 0, 0.15, 1.0, 3, 0.9, 0.3, rr * 6);
  }

  // Environment, sized to what the budget leaves.
  const skyN = phone ? 520 : 1050, env = Math.max(30000, cap - n - skyN);
  const share = { waterA: 0.22, waterB: 0.09, ocean: 0.17, bank: 0.12, land: 0.12, reeds: 0.06, trees: 0.07, rocks: 0.03, mist: 0.025, glints: 0.03, hills: 0.03, bars: 0.02 };
  const cnt = (k) => Math.floor(env * share[k]);
  const sw = wSampler(-0.45, 1.05), sl = wSampler(-0.45, 1.0);
  const sigma = (density, lo, hi) => clamp(0.8 / Math.sqrt(density), lo, hi);

  // The channel: dense, flat splats stretched along the flow.
  { const nA = cnt('waterA'), s0 = 0.8 * Math.sqrt(LEN * sw.total * 2.24 / nA);
    for (let k = 0; k < nA; k++) {
      const u = sw.pick(), r = (R() * 2 - 1) * 1.12, f = at(u), s = s0 * (0.7 + 0.6 * R());
      const rad = flat(f.tx, f.tz, s * 1.7, s * 0.75, 0.03);
      put(1, f.x + f.nx * r * f.w, 0, f.z + f.nz * r * f.w, 0.85 + 0.3 * R(), 0, 0, 0, 0.72, f.tx, f.tz, r, 0, rad);
    } }
  // Water under the banks, only shown as the river opens up.
  { const nB = cnt('waterB'), pr = powS(1.12, 7.9, 1.5);
    for (let k = 0, tries = 0; k < nB && tries < nB * 3; tries++) {
      const u = sw.pick(), a = pr.pick(), sg = R() < 0.5 ? -1 : 1, f0 = at(u), x = f0.x + f0.nx * a * sg * f0.w, z = f0.z + f0.nz * a * sg * f0.w;
      const { r, f } = nearest(x, z); if (Math.abs(r) < 1.12) continue;
      const s = sigma(nB * pr.pdf(a) / (2 * LEN * sw.total), 0.6, 30), rad = flat(f.tx, f.tz, s * 1.5, s * 0.8, 0.04);
      put(1, x, 0, z, 0.85 + 0.3 * R(), 0, 0, 0, 0.72, f.tx, f.tz, r, 0, rad); k++;
    } }
  // The sea beyond the mouth: a half disc, finer near the mouth.
  const mouth = at(1), RM = 1400, pRho = powS(0, RM, 1.6);
  const seaPoint = (rho) => { const ph = (R() - 0.5) * Math.PI; return [mouth.x + Math.sin(ph) * rho, mouth.z - Math.cos(ph) * rho, ph]; };
  { const nC = cnt('ocean');
    for (let k = 0; k < nC; k++) {
      const rho = pRho.pick(), [x, z, ph] = seaPoint(rho), s = sigma(nC * pRho.pdf(rho) / (Math.max(rho, 2) * Math.PI), 0.6, 70);
      const tx = Math.sin(ph) * 0.3, tl = Math.hypot(tx, 1);
      put(1, x, 0, z, 0.85 + 0.3 * R(), 0, 0, 0, 0.72, tx / tl, -1 / tl, 0, 0, flat(tx / tl, -1 / tl, s * 1.5, s * 0.8, 0.05));
    } }
  // Banks (mud, pebbles, grass) and the land beyond, rising into soft hills.
  const landPut = (x, z, r, f, s) => {
    const a = Math.abs(r), y = groundY(r, f.w, x, z), [cr, cg, cb] = landColor(a, x, z);
    const th = R() * 6.28, rad = flat(Math.cos(th), Math.sin(th), s * (1 + 0.4 * R()), s * 0.8, 0.06 + s * 0.08);
    put(0, x, y, z, cr, cg, cb, 0, 0.85, f.nx, f.nz, f.w * Math.sign(r), 0, rad);
  };
  { const nL = cnt('bank'), pr = powS(1, 1, 1.3);
    for (let k = 0; k < nL; k++) {
      const u = sl.pick(), a = pr.pick(), r = a * (R() < 0.5 ? -1 : 1), f = at(u);
      landPut(f.x + f.nx * r * f.w, f.z + f.nz * r * f.w, r, f, sigma(nL * pr.pdf(a) / (2 * LEN * sl.total), 0.25, 8));
    } }
  { const nL = cnt('land'), pr = powS(2, 7, 1.6);
    for (let k = 0, tries = 0; k < nL && tries < nL * 3; tries++) {
      const u = sl.pick(), a = pr.pick(), sg = R() < 0.5 ? -1 : 1, f0 = at(u), x = f0.x + f0.nx * a * sg * f0.w, z = f0.z + f0.nz * a * sg * f0.w;
      const { r, f } = nearest(x, z); if (Math.abs(r) < 1.6) continue;
      landPut(x, z, r, f, sigma(nL * pr.pdf(a) / (2 * LEN * sl.total), 0.8, 40)); k++;
    } }
  // Reeds in clumps along the water's edge; they sway with the wind (stronger when the water is rough).
  { const nR = Math.floor(cnt('reeds') / 8);
    for (let k = 0; k < nR; k++) {
      const u = sl.pick(), sg = R() < 0.5 ? -1 : 1, r = sg * (0.96 + R() * 0.18), f = at(u);
      const bx = f.x + f.nx * r * f.w, bz = f.z + f.nz * r * f.w, blades = 5 + Math.floor(R() * 5);
      for (let b = 0; b < blades; b++) {
        const along = (R() - 0.5) * 1.8, side = (R() - 0.5) * 0.8, hb = 0.7 + R() * 1.6;
        const lx = (R() - 0.5) * 0.5 + f.nx * sg * 0.15, lz = (R() - 0.5) * 0.5 + f.nz * sg * 0.15, l = Math.hypot(lx, 1, lz);
        const x = bx + f.tx * along + f.nx * side, z = bz + f.tz * along + f.nz * side, y = groundY(r, f.w, x, z) * 0.5;
        const [cr, cg, cb] = jit(mix3([0.36, 0.42, 0.2], [0.62, 0.55, 0.32], R()), 0.15), rad = rod(lx, 1, lz, hb * 0.5, 0.035);
        put(6, x + lx / l * hb * 0.5, y + hb * 0.5 / l, z + lz / l * hb * 0.5, cr, cg, cb, 0, 0.9, f.nx, f.nz, f.w * sg, hb * 0.12, rad);
        if (R() < 0.3) { const rr2 = ell(0.06, 0.16, 0.06); put(6, x + lx / l * hb, y + hb / l, z + lz / l * hb, 0.32, 0.22, 0.14, 0, 0.9, f.nx, f.nz, f.w * sg, hb * 0.15, rr2); }
      }
    } }
  // Trees: a dark trunk and a crown of soft splats, lighter where the light falls.
  { const per = phone ? 11 : 17, nT = Math.floor(cnt('trees') / (per + 1));
    for (let k = 0, tries = 0; k < nT && tries < nT * 3; tries++) {
      const u = sl.pick(), sg = R() < 0.5 ? -1 : 1, f0 = at(u), a = 1.3 + 6 * R() ** 1.8;
      const x = f0.x + f0.nx * a * sg * f0.w, z = f0.z + f0.nz * a * sg * f0.w, { r, f } = nearest(x, z);
      if (Math.abs(r) < 1.2 || noise(x / 40, z / 40) < 0.35) continue;   // groves, not an even scatter
      k++;
      const y0 = groundY(r, f.w, x, z), h = 4 + 8 * R(), cr = h * 0.32, base = jit(mix3([0.11, 0.19, 0.09], [0.24, 0.3, 0.13], R()), 0.1);
      put(6, x, y0 + h * 0.35, z, 0.2, 0.15, 0.11, 0, 0.9, f.nx, f.nz, f.w * Math.sign(r), 0.02, rod(0, 1, 0, h * 0.3, 0.15 + h * 0.015));
      for (let c = 0; c < per; c++) {
        const dx = gauss() * cr * 0.45, dy = gauss() * cr * 0.5, dz = gauss() * cr * 0.45, top = clamp(0.5 + dy / (cr * 1.5), 0, 1);
        const col = jit(mix3(base, [base[0] * 1.9 + 0.08, base[1] * 1.7 + 0.06, base[2] * 1.3], top * 0.8), 0.1), s = cr * (0.3 + 0.25 * R());
        put(6, x + dx, y0 + h * 0.78 + dy, z + dz, col[0], col[1], col[2], 0, 0.85, f.nx, f.nz, f.w * Math.sign(r), 0.06 * h * top, tumble(s, s * 0.8, s * 0.9));
      }
    } }
  // Rocks and stones at the water's edge, some standing in the shallows.
  { const nK = Math.floor(cnt('rocks') / 7);
    for (let k = 0; k < nK; k++) {
      const u = sl.pick(), sg = R() < 0.5 ? -1 : 1, r0 = sg * (0.82 + R() * 0.3), f = at(u), stones = 4 + Math.floor(R() * 6);
      for (let s = 0; s < stones; s++) {
        const r = r0 + (R() - 0.5) * 0.08, along = (R() - 0.5) * 3, sz = 0.2 + R() ** 2 * 1.0;
        const x = f.x + f.nx * r * f.w + f.tx * along, z = f.z + f.nz * r * f.w + f.tz * along, c = jit([0.36, 0.35, 0.33], 0.2);
        put(0, x, sz * 0.3 - 0.05, z, c[0], c[1] * 0.98, c[2] * 0.95, 0, 0.95, f.nx, f.nz, f.w * sg, 0, tumble(sz, sz * 0.7, sz * 0.55));
      }
    } }
  // Mist: big faint layers above the water, drifting downstream.
  { const nM = cnt('mist');
    for (let k = 0; k < nM; k++) {
      let x, z, tx, tz;
      if (R() < 0.75) { const u = sw.pick(), r = (R() * 2 - 1) * 1.5, f = at(u); x = f.x + f.nx * r * f.w; z = f.z + f.nz * r * f.w; tx = f.tx; tz = f.tz; }
      else { [x, z] = seaPoint(R() * 500); tx = 0; tz = -1; }
      const rad = flat(tx, tz, 6 + 10 * R(), 3 + 5 * R(), 0.8 + 1.5 * R());
      put(2, x, 0.5 + R() ** 2 * 6, z, R(), 0, 0, 0, 0.05 + 0.05 * R(), tx, tz, 30 + 40 * R(), 0, rad);
    } }
  // Glints: tiny points that catch the sun (or glow at night).
  { const nG = cnt('glints');
    for (let k = 0; k < nG; k++) {
      let x, z, r = 0;
      if (R() < 0.7) { const u = sw.pick(), f = at(u); r = (R() * 2 - 1); x = f.x + f.nx * r * f.w; z = f.z + f.nz * r * f.w; }
      else [x, z] = seaPoint(R() * 700);
      const s = 0.12 + 0.3 * R();
      put(5, x, 0.04, z, 1, 1, 1, 1, 0.95, 0, -1, r, 0, flat(0, -1, s * 1.6, s, 0.02));
    } }
  // Far hills in three layers around the valley (open towards the sea); fog gives the aerial depth.
  { const nH = cnt('hills'), layers = [[1150, [0.32, 0.35, 0.42], 160], [980, [0.24, 0.28, 0.3], 120], [830, [0.17, 0.21, 0.17], 85]];
    let used = 0;
    layers.forEach(([rho, col, amp], L) => {
      const arc = rho * 4.7, sh = 28 + 8 * L, cols = Math.floor(arc / (sh * 0.9));
      for (let c = 0; c < cols && used < nH; c++) {
        const th = -2.35 + 4.7 * (c + R() * 0.5) / cols, H = 30 + amp * fbm(th * 2.2 + L * 7, L * 3.1) * (0.6 + 0.4 * Math.abs(Math.sin(th * 0.5)));
        const x = Math.sin(th) * rho, z = 70 + Math.cos(th) * rho, tx = Math.cos(th), tz = -Math.sin(th);
        for (let yy = -10; yy < H && used < nH; yy += sh * 0.7) {
          const top = yy + sh > H, cc = jit(top ? col.map((v) => v * 1.25) : col, 0.06);
          put(8, x + (R() - 0.5) * 10, yy, z + (R() - 0.5) * 10, cc[0], cc[1], cc[2], 0, 0.9, 0, 0, 0, 0, cov3(tx, 0, tz, sh, 0, 1, 0, sh * 0.6, -tz, 0, tx, 8)); used++;
        }
      }
    }); }
  // Sandbars that surface only in the delta.
  { const nS = cnt('bars'), isl = Math.max(1, Math.floor(nS / 40));
    for (let k = 0; k < isl; k++) {
      const u = 0.55 + R() * 0.47, f = at(u), r = (R() < 0.5 ? -1 : 1) * (0.25 + R() * 3.2), L = 10 + R() * 30, W = 3 + R() * 5;
      for (let s = 0; s < 40; s++) {
        const al = gauss() * L * 0.3, ac = gauss() * W * 0.3, x = f.x + f.nx * r * f.w + f.tx * al + f.nx * ac, z = f.z + f.nz * r * f.w + f.tz * al + f.nz * ac;
        const c = jit(R() < 0.75 ? [0.62, 0.55, 0.42] : [0.33, 0.4, 0.2], 0.12), sz = 1 + R() * 2;
        put(9, x, 0.15 + R() * 0.15, z, c[0], c[1], c[2], 0, 0.85, 0, 0, 0, 0, flat(f.tx, f.tz, sz * 1.6, sz, 0.08));
      }
    } }
  // Sky (camera-relative, 1200 away): haze along the horizon, clouds, stars. Then the sun and moon.
  { const SK = 1200, haze = phone ? 60 : 120, clouds = phone ? 90 : 180, stars = phone ? 360 : 740;
    for (let k = 0; k < haze; k++) {
      const az = R() * 6.2832, e = -0.06 + 0.26 * R() ** 1.5, ce = Math.cos(e), s = 70 + 40 * R();
      put(3, Math.sin(az) * ce * SK, Math.sin(e) * SK, Math.cos(az) * ce * SK, R(), 0, 0, 0, 0.18, 0, 0, 0, 0, ell(s, s * 0.5, s), 1);
    }
    for (let k = 0; k < clouds; k++) {
      const az = R() * 6.2832, e = Math.asin(0.04 + 0.35 * R() ** 2), ce = Math.cos(e), d = [Math.sin(az) * ce, Math.sin(e), Math.cos(az) * ce];
      const el = Math.hypot(d[2], d[0]), east = [d[2] / el, 0, -d[0] / el], north = [d[1] * east[2], d[2] * east[0] - d[0] * east[2], -d[1] * east[0]];
      const sM = 90 + 110 * R(), sm = 15 + 20 * R();
      put(3, d[0] * SK, d[1] * SK, d[2] * SK, R(), 2, 0, 0, 0.25 + 0.2 * R(), 0, 0, 0, 0,
        cov3(east[0], east[1], east[2], sM, north[0], north[1], north[2], sm, d[0], d[1], d[2], sm * 0.5), 1);
    }
    for (let k = 0; k < stars; k++) {
      const y = 0.05 + 0.95 * (k + 0.5) / stars, rr = Math.sqrt(1 - y * y), th = k * 2.39996, s = 0.7 + 0.8 * R() ** 3;
      put(3, Math.cos(th) * rr * SK, y * SK, Math.sin(th) * rr * SK, R(), 1, 0, 0.7, 0.9, 0, 0, 0, 0, ell(s, s, s), 1);
    }
    for (const [s, op, wm, glow, moon] of [[10, 1, 0.85, 0.3, 0], [34, 0.55, 0.2, 1, 0], [110, 0.22, 0, 1, 0], [7, 1, 1, 0.2, 1], [30, 0.3, 0.6, 1, 1]])
      put(7, 0, 0, 0, wm, 0, 0, glow, op, moon, 0, 0, 0, ell(s, s, s), 2);
  }

  // Textures, geometry and the worker.
  const tex = (data, type = THREE.FloatType) => { const t = new THREE.DataTexture(data, TW, data.length / 4 / TW, THREE.RGBAFormat, type); t.needsUpdate = true; return t; };
  UR.tC.value = tex(T0); UR.tA.value = tex(T1); UR.tB.value = tex(T2); UR.tD.value = tex(T3); UR.tE.value = tex(T4);
  pieceTex = tex(new Uint8Array(Math.ceil(N / TW) * TW * 4), THREE.UnsignedByteType); UR.tP.value = pieceTex;
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  order = new THREE.InstancedBufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aIdx', order); geo.instanceCount = 0;
  splats = new THREE.Mesh(geo, splatMat); splats.position.x = RX; splats.frustumCulled = false; splats.renderOrder = 1;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1250, 32, 16), domeMat); dome.frustumCulled = false; dome.renderOrder = -10;
  // Never drawn unless updateRiver ran in the last moments, so a stale river can't leak into other modes.
  const live = () => (UR.uActive.value = performance.now() - lastActive < 300 ? 1 : 0);
  dome.onBeforeRender = (r, s, cam) => { live(); dome.position.copy(cam.position); dome.updateMatrixWorld(); };
  splats.onBeforeRender = () => { if (!live()) geo.instanceCount = 0; else geo.instanceCount = drawCount; };
  group = new THREE.Group(); group.add(dome, splats); scene.add(group);

  const init = { C: C3.slice(0, n * 3), K: KW.slice(0, n), Rd: RAD.slice(0, n), PO: PO.slice(0, n), PD: new Float32Array(PD) };
  outBuf = new Float32Array(n);
  try {
    const url = URL.createObjectURL(new Blob([`const run = (${sorter})(); onmessage = (e) => { const r = run(e.data); if (r) postMessage(r, [r.out.buffer]); };`], { type: 'text/javascript' }));
    worker = new Worker(url); URL.revokeObjectURL(url);
    worker.onmessage = (e) => onSorted(e.data);
    worker.onerror = (e) => { console.warn('River sort worker failed, sorting on the main thread', e.message); worker = null; sortLocal = sorter(); sortLocal({ init }); sortBusy = false; outBuf = new Float32Array(n); };
    worker.postMessage({ init });
  } catch (e) { worker = null; sortLocal = sorter(); sortLocal({ init }); }
  C3 = RAD = KW = PO = null;   // the worker has its copies; textures keep T0..T4

  // Year markers along alternate banks.
  const perYear = new Map(); for (const it of items) perYear.set(Math.floor(it.f), (perYear.get(Math.floor(it.f)) || 0) + 1);
  for (let y = Math.ceil(fMin); y <= Math.floor(fMax); y++) {
    const f = at(uOfF(y)), side = y % 2 ? 1 : -1, off = Math.min(f.w, 46) + 6;
    const s = label(String(y), `${perYear.get(y) || 0} pieces`, { size: 56, world: 14 });
    s.position.set(RX + f.x + f.nx * off * side, 5, f.z + f.nz * off * side); yearLabels.push(s);
  }
  built = true; stats.build = Math.round(performance.now() - t0); stats.splats = n; stats.budget = cap; stats.phone = phone;
  applyMood(); recolorRiver(); refreshRiver();
}
let drawCount = 0, lastActive = -1e9, prevPR = 0;
export const stats = { build: 0, splats: 0, budget: 0, phone, sortMs: sortStats };

function onSorted({ out, count }) {
  order.array.set(out.subarray(0, count)); order.needsUpdate = true;
  drawCount = count; outBuf = out; sortBusy = false;
  sortStats.ms = Math.round(performance.now() - sortStats.t0); sortStats.count = count;
}

// ---------- per-frame ----------
const camL = new THREE.Vector3(), fwd = new THREE.Vector3(), lastCam = new THREE.Vector3(1e9, 0, 0), lastFwd = new THREE.Vector3(), vpM = new THREE.Matrix4(), trM = new THREE.Matrix4().makeTranslation(RX, 0, 0);
let flowPhase = 0, lastNow = -1, lastP0 = 0, time0 = performance.now() / 1000;
export function updateRiver(timeSec, camera) {
  if (!built) return;
  const now = performance.now() / 1000, dt = lastNow < 0 ? 0 : clamp(now - lastNow, 0, 0.1); lastNow = now;
  lastActive = performance.now(); UR.uActive.value = 1;
  tweenMood(now); applyMood();
  if (!calm) { UR.uTime.value = (now - time0) % 3600; flowPhase += dt * cur.flow * 1.1; }
  UR.uFlowPhase.value = flowPhase;
  renderer.getDrawingBufferSize(UR.uViewport.value); UR.uMaxPx.value = Math.max(UR.uViewport.value.x, UR.uViewport.value.y) * 0.75;
  // Lanterns' current spots (the shader moves them the same way).
  for (let i = 0; i < rest.length; i++) {
    const j = i * 4, A = PD[j + 2], s = A * (2 * frac(flowPhase / (2 * A) + PD[j + 3]) - 1);
    rpos[i].set(RX + rest[i].x + PD[j] * s, rest[i].y, rest[i].z + PD[j + 1] * s);
  }
  // Re-sort when the view changed meaningfully, or now and then while the lanterns drift.
  camera.updateMatrixWorld();
  camera.getWorldPosition(camL); camL.x -= RX; camera.getWorldDirection(fwd);
  const P0 = camera.projectionMatrix.elements[0];
  const moved = camL.distanceToSquared(lastCam) > 0.04 || fwd.dot(lastFwd) < 0.9995 || Math.abs(P0 - lastP0) > 1e-4;
  if (!sortBusy && (sortDirty || moved || (cur.flow > 0.01 && now - lastSortT > 0.35))) {
    lastCam.copy(camL); lastFwd.copy(fwd); lastP0 = P0; lastSortT = now; sortDirty = false;
    vpM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(trM);
    const msg = { vp: Array.from(vpM.elements), cam: [camL.x, camL.y, camL.z], phase: flowPhase, P0, P1: camera.projectionMatrix.elements[5], out: outBuf };
    sortStats.t0 = performance.now(); sortBusy = true;
    if (worker) worker.postMessage(msg, [outBuf.buffer]); else onSorted(sortLocal(msg));
  }
}

// ---------- filters, colours, visibility ----------
// Same rule as the forest, but every piece (FabCafe too) is on the river.
export const inRiver = (i) => !!rpos[i] && S.items[i].f <= S.yearNow && typeOn[S.items[i].t] && S.geo.attributes.aDim.array[i] > 0;
export function refreshRiver() {
  if (!built) return;
  const d = pieceTex.image.data;
  for (let i = 0; i < S.N; i++) d[i * 4 + 3] = inRiver(i) ? 255 : 0;
  pieceTex.needsUpdate = true;
}
export function recolorRiver() {
  if (!built) return;
  const d = pieceTex.image.data;
  for (let i = 0; i < S.N; i++) { const c = toHex(colorOf(S.items[i])) || '#ffffff'; d.set(hex3(c).map((v) => Math.round(v * 255)), i * 4); }
  pieceTex.needsUpdate = true;
}
// Show or hide the whole river (mesh, sky dome, year labels) and cap the pixel ratio while it shows.
export function setRiverVisible(on) {
  if (!built) return;
  group.visible = on; for (const s of yearLabels) s.visible = on;
  if (on) { sortDirty = true; if (!prevPR) { prevPR = renderer.getPixelRatio(); if (prevPR > PR_CAP) renderer.setPixelRatio(PR_CAP); } }
  else if (prevPR) { renderer.setPixelRatio(prevPR); prevPR = 0; dispatchEvent(new Event('resize')); }
}

// ---------- views ----------
// Arrival: low over the water near the source, looking down the river towards the sea.
export function entryView(k = 1) {
  const f0 = at(-0.05 - 0.03 * k), f1 = at(0.12);
  return [new THREE.Vector3(RX + f1.x, 1, f1.z), new THREE.Vector3(RX + f0.x + f0.nx * 3, 3.5 + 2.5 * k, f0.z)];
}
// Next to a piece, at lantern height, keeping the direction the camera came from.
export function pieceView(i, from, k = 1) {
  const p = rpos[i], dir = from.clone().sub(p).setY(0);
  if (dir.lengthSq() < 1) dir.set(0, 0, 1);   // default: from upstream
  const eye = p.clone().addScaledVector(dir.normalize(), (6 + psize[i] * 4) * Math.sqrt(k));
  eye.y = Math.max(2.5, p.y + 2 + psize[i]);
  return [p.clone().setY(0.4), eye];
}
// Above a year on the river, looking downstream (for "show me 2016").
export function yearView(year, k = 1) {
  if (!uOfF) return entryView(k);
  const u = uOfF(year + 0.5), f = at(u), b = at(u - 0.05 * k);
  return [new THREE.Vector3(RX + f.x, 0.5, f.z), new THREE.Vector3(RX + b.x, 6 + 6 * k, b.z)];
}
