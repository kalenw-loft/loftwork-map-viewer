// The mycelium: an alternate view of every grouping as a living fungal network.
// Each domain (the Loftwork domains and FabCafe) is a colony on a softly undulating substrate;
// each piece is a node in its colony, the oldest work nearest the core, like growth rings. Hyphae
// grow procedurally from every piece toward its parent (an older linked piece, or the core), with
// fuzzy side branches and exploratory tips; finer filaments reach across to linked pieces (related,
// shared client, shared people) and thick braided cords join colonies that share work
// (D.bridges). Fruiting bodies stand at each colony core. Everything is fine points, coloured as on
// the map, and grows in with the year slider (U.uYear) while slow nutrient pulses travel outward.
// It stands far from the overview (z = MZ); the camera's far plane keeps the two apart.
// Draw calls: one Points for the hyphae/fruit/spores/substrate, one Points for the pieces
// (the map's pointMat), one faint LineSegments, plus a label per colony.
import * as THREE from 'three';
import { S, typeOn, colorOf, neighbours, byPerson, byClient, TYPE_SIZE, LANGS, langOf } from './state.js';
import { scene, U, pointMat, Segments, label } from './scene.js';

export const MZ = -4000;
export const mpos = [];

const small = matchMedia('(pointer: coarse)').matches || innerWidth < 760;
const BUDGET = small ? 80000 : 260000;          // hypha + fruit + spore + substrate points
const K = { LOCAL: 0, FUZZ: 1, CROSS: 2, CORD: 3, KNOT: 4, FRUIT: 5, SPORE: 6, GRAIN: 7 };
const root = new THREE.Group(); root.visible = false;
const colonies = [];      // by domain: { d, x, z, y, r, start, members, top, seed, label }
let built = false, nodeGeo, hyGeo, owners, extent = 200;
let hyDomain, hyLang;     // hypha colours for the domain and language views

// ---------- small helpers ----------
function rng(seed) {   // mulberry32: the network looks the same on every load
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const R = rng(20071);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The substrate: gentle swells, with a low mound under every colony.
function ground(x, z) {
  let h = 4.5 * Math.sin(x * 0.018 + 1.3) * Math.cos(z * 0.021 + 0.4) + 2.6 * Math.sin(x * 0.043 - z * 0.037 + 2.1)
    + 1.1 * Math.sin(x * 0.11 + z * 0.093 + 0.7);
  for (const c of colonies) { const dx = x - c.x, dz = z - c.z; h += 4 * Math.exp(-(dx * dx + dz * dz) / (c.r * c.r) * 1.4); }
  return h;
}

// A wandering 2D walk from a to b: the heading drifts randomly and is steered home ever harder.
function walk(ax, az, bx, bz, rnd, wig = 0.55, step = 0) {
  const L = Math.hypot(bx - ax, bz - az);
  step ||= Math.max(0.35, L / 40);
  let x = ax, z = az, th = Math.atan2(bz - az, bx - ax) + (rnd() - 0.5) * 1.4;
  const out = [x, z], max = Math.ceil(L / step * 3) + 8;
  for (let n = 0; n < max; n++) {
    const dx = bx - x, dz = bz - z, d = Math.hypot(dx, dz);
    if (d < step * 1.4) break;
    const prog = 1 - Math.min(1, d / L), k = 0.06 + 0.55 * prog * prog + n / max * 0.5;
    th += wrap(Math.atan2(dz, dx) - th) * k + (rnd() - 0.5) * wig;
    x += Math.cos(th) * step; z += Math.sin(th) * step; out.push(x, z);
  }
  out.push(bx, bz);
  return out;
}

// ---------- build ----------
const paths = [];   // { p: [x,y,z,...], kind, ca, cb, la, lb, y0, y1, oa, ob, ph0, seed, jit, size, line }
function addPath(xz, lift, o) {
  const p = [], n = xz.length / 2;
  for (let k = 0; k < n; k++) {
    const x = xz[2 * k], z = xz[2 * k + 1], t = n > 1 ? k / (n - 1) : 0;
    p.push(x, ground(x, z) + (o.base ?? 0.25) + lift(t), z);
  }
  if (o.y3) { p[1] = o.y3[0] ?? p[1]; p[p.length - 2] = o.y3[1] ?? p[p.length - 2]; }   // pin the ends to the nodes' heights
  const rec = { p, ...o };
  paths.push(rec);
  return rec;
}
const plen = (p) => { let L = 0; for (let k = 3; k < p.length; k += 3) L += Math.hypot(p[k] - p[k - 3], p[k + 1] - p[k - 2], p[k + 2] - p[k - 1]); return L; };

export function buildMycelium() {
  if (built) return;
  const { D, items, N, FAB } = S;
  const gc = D.groups.map((g) => new THREE.Color(g.color));
  const nodeC = items.map((it) => new THREE.Color(colorOf(it)));
  const langC = items.map((it) => new THREE.Color(LANGS[langOf(it)].color));
  const grey = new THREE.Color('#5b6478');

  // Colonies: radius from size, centres by a small force layout pulling bridged domains together.
  const nG = D.groups.length;
  const members = D.groups.map((_, d) => items.map((it, i) => (it.d === d ? i : -1)).filter((i) => i >= 0).sort((a, b) => items[a].f - items[b].f));
  const bridges = D.bridges.domains.map(([a, b, n]) => [a, b, n]).concat(D.bridges.fab.map(([d, n]) => [FAB, d, n]));
  const maxB = Math.max(...bridges.map((b) => b[2]));
  for (let d = 0; d < nG; d++) {
    const n = members[d].length, a = d / nG * Math.PI * 2;
    colonies[d] = { d, x: Math.cos(a) * 150, z: Math.sin(a) * 150, vx: 0, vz: 0, r: 1.7 * Math.sqrt(n) + 7, n, members: members[d],
      start: n ? items[members[d][0]].f : D.groups[d].t0, seed: R() * 10, top: 0 };
  }
  for (let it = 0; it < 900; it++) {
    const cool = 1 - it / 900;
    for (const c of colonies) { c.vx -= c.x * 0.002; c.vz -= c.z * 0.002; }
    for (let a = 0; a < nG; a++) for (let b = a + 1; b < nG; b++) {
      const A = colonies[a], B = colonies[b], dx = B.x - A.x, dz = B.z - A.z, d = Math.hypot(dx, dz) || 1, min = A.r + B.r + 16;
      const f = (d < min ? (min - d) * 0.25 : 0) + 260 / (d * d);
      A.vx -= dx / d * f; A.vz -= dz / d * f; B.vx += dx / d * f; B.vz += dz / d * f;
    }
    for (const [a, b, n] of bridges) {
      const A = colonies[a], B = colonies[b], dx = B.x - A.x, dz = B.z - A.z, d = Math.hypot(dx, dz) || 1;
      const rest = A.r + B.r + 18 + 50 * (1 - n / maxB), f = (d - rest) * 0.004 * (0.3 + n / maxB);
      A.vx += dx / d * f; A.vz += dz / d * f; B.vx -= dx / d * f; B.vz -= dz / d * f;
    }
    for (const c of colonies) { c.x += c.vx * cool; c.z += c.vz * cool; c.vx *= 0.6; c.vz *= 0.6; }
  }
  let mx = 0, mz = 0; colonies.forEach((c) => { mx += c.x; mz += c.z; });
  mx /= nG; mz /= nG; colonies.forEach((c) => { c.x -= mx; c.z -= mz; });
  extent = Math.max(...colonies.map((c) => Math.hypot(c.x, c.z) + c.r));

  // Pieces: by age, oldest at the core; a piece linked to an older one in its colony leans toward it,
  // so linked work radiates outward together like a hyphal front.
  const ang = new Float32Array(N), parent = new Int32Array(N).fill(-1), depth = new Float32Array(N);
  const rank = new Int32Array(N);
  for (const c of colonies) {
    const n = c.n, rr = rng(c.d * 977 + 13), ph = [rr() * 6.3, rr() * 6.3, rr() * 6.3];
    const lobe = (a) => 1 + 0.17 * Math.sin(3 * a + ph[0]) + 0.1 * Math.sin(5 * a + ph[1]) + 0.05 * Math.sin(8 * a + ph[2]);
    c.lobe = lobe;
    c.members.forEach((i, j) => {
      rank[i] = j;
      const older = neighbours[i].filter((k) => items[k].d === c.d && rank[k] < j && mpos[k] && items[k].f <= items[i].f);
      let a = j * 2.399963 + (rr() - 0.5) * 1.6;
      if (older.length && rr() < 0.85) a = ang[older[0]] + (rr() - 0.5) * 0.7;
      ang[i] = a;
      const rad = c.r * 0.9 * Math.pow((j + 0.5) / n, 0.55) * lobe(a) * (0.88 + 0.24 * rr());
      const x = c.x + Math.cos(a) * rad, z = c.z + Math.sin(a) * rad;
      mpos[i] = new THREE.Vector3(x, 0, z);
    });
  }
  for (const c of colonies) c.y = ground(c.x, c.z);
  for (let i = 0; i < N; i++) { const p = mpos[i]; p.y = ground(p.x, p.z) + 0.45 + (items[i].w ?? 0.5) * 0.9; }

  // Parents: an older linked piece nearer the core if there is one, else the cheapest older piece
  // inward (distance, plus a pull toward the core), else the core itself.
  for (const c of colonies) {
    const m = c.members, core = new THREE.Vector3(c.x, c.y, c.z);
    m.forEach((i, j) => {
      const p = mpos[i], dc = Math.hypot(p.x - c.x, p.z - c.z);
      if (j < 3 || dc < 3) { parent[i] = -1; return; }
      let best = -1, cost = Infinity;
      for (const k of neighbours[i]) {
        if (items[k].d !== c.d || rank[k] >= j) continue;
        const q = mpos[k], dk = Math.hypot(q.x - c.x, q.z - c.z), dd = p.distanceTo(q);
        if (dk < dc && dd < c.r * 0.55 && dd < cost) { best = k; cost = dd; }
      }
      if (best < 0) {
        for (let jj = 0; jj < j; jj++) {
          const k = m[jj], q = mpos[k], dk = Math.hypot(q.x - c.x, q.z - c.z);
          if (dk >= dc - 0.5) continue;
          const dd = Math.hypot(q.x - p.x, q.z - p.z);
          // stay inside a cone toward the core
          const cos = ((q.x - p.x) * (c.x - p.x) + (q.z - p.z) * (c.z - p.z)) / (dd * dc + 1e-6);
          if (cos < 0.35) continue;
          const cst = dd + 0.35 * dk;
          if (cst < cost) { cost = cst; best = k; }
        }
      }
      if (best >= 0 && Math.hypot(mpos[best].x - p.x, mpos[best].z - p.z) > dc * 1.1) best = -1;
      parent[i] = best;
    });
    c.core = core;
  }

  // ---- paths ----
  const linked = new Set(), key = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  const local = [];
  for (const c of colonies) {
    const rr = rng(c.d * 31 + 7), cc = gc[c.d];
    for (const i of c.members) {
      const pi = parent[i], p = mpos[i], it = items[i];
      const from = pi >= 0 ? mpos[pi] : new THREE.Vector3(c.x + (rr() - 0.5) * 2, c.y + 0.5, c.z + (rr() - 0.5) * 2);
      const fy = pi >= 0 ? items[pi].f : c.start - 0.5;
      const ca = pi >= 0 ? nodeC[pi] : cc, la = pi >= 0 ? langC[pi] : langC[i];
      const xz = walk(from.x, from.z, p.x, p.z, rr, 0.55, 0.4);
      const rec = addPath(xz, () => 0, { kind: K.LOCAL, ca: ca.clone().lerp(cc, 0.5), cb: nodeC[i].clone().lerp(cc, 0.3), la, lb: langC[i],
        y0: Math.max(fy, it.f - 0.7), y1: it.f, oa: i, ob: -1, ph0: pi >= 0 ? depth[pi] : 0, seed: c.seed, jit: 0.1, size: 0.2, line: 2, y3: [from.y, p.y] });
      depth[i] = (pi >= 0 ? depth[pi] : 0) + plen(rec.p);
      if (pi >= 0) linked.add(key(i, pi));
      local.push(rec);
    }
  }
  // Side branches along local hyphae and exploratory tips at every piece: the fuzz of a mycelium.
  const twig = (x, y, z, th, len, rr, base, depthLeft) => {
    const ex = x + Math.cos(th) * len, ez = z + Math.sin(th) * len;
    const xz = walk(x, z, ex, ez, rr, 0.7, Math.max(0.18, len / 10));
    const up = rr() < 0.3 ? 0.25 * len : 0;   // a few twigs reach up off the substrate
    const rec = addPath(xz, (t) => t * up, { ...base, kind: K.FUZZ, jit: 0.05, size: 0.15, line: 0, y3: [y, null] });
    rec.p[rec.p.length - 2] = ground(ex, ez) + 0.25 + up;
    if (depthLeft > 0 && rr() < 0.45) {
      const k = Math.floor(xz.length / 4) * 2;
      twig(xz[k], y, xz[k + 1], th + (rr() < 0.5 ? -1 : 1) * (0.5 + rr() * 0.6), len * 0.55, rr, { ...base, y0: base.y0 + 0.1, y1: base.y1 + 0.1 }, depthLeft - 1);
    }
  };
  for (const rec of local) {
    const rr = rng(rec.oa * 7 + 3), p = rec.p, n = p.length / 3;
    let acc = 0;
    for (let k = 1; k < n - 1; k++) {
      acc += Math.hypot(p[3 * k] - p[3 * k - 3], p[3 * k + 2] - p[3 * k - 1]);
      if (acc < 1.1 + rr() * 1.6) continue;
      acc = 0;
      const t = k / (n - 1), th = Math.atan2(p[3 * k + 5] - p[3 * k + 2] || 0, p[3 * k + 3] - p[3 * k] || 1) + (rr() < 0.5 ? -1 : 1) * (0.6 + rr() * 0.9);
      const yr = rec.y0 + (rec.y1 - rec.y0) * t;
      twig(p[3 * k], p[3 * k + 1], p[3 * k + 2], th, 0.6 + rr() * 2.2, rr,
        { ca: rec.ca.clone().lerp(rec.cb, t), cb: rec.cb, la: rec.la, lb: rec.lb, y0: yr + 0.05, y1: yr + 0.35, oa: rec.oa, ob: -1, ph0: rec.ph0, seed: rec.seed }, 1);
    }
  }
  for (const c of colonies) {
    for (const i of c.members) {
      const rr = rng(i * 13 + 5), p = mpos[i], it = items[i], out = Math.atan2(p.z - c.z, p.x - c.x);
      const dc = Math.hypot(p.x - c.x, p.z - c.z) / c.r, n = 1 + Math.round((it.w ?? 0.5) * 3 + dc * 3);
      for (let k = 0; k < n; k++) {
        const th = out + (rr() - 0.5) * (2.6 - dc * 1.2);
        twig(p.x, p.y, p.z, th, (1 + rr() * 2.5) * (0.6 + dc), rr,
          { ca: nodeC[i].clone().lerp(gc[c.d], 0.4), cb: gc[c.d], la: langC[i], lb: langC[i], y0: it.f + 0.05, y1: it.f + 0.6, oa: i, ob: -1, ph0: depth[i], seed: c.seed }, 2);
      }
    }
  }

  // Filaments between linked pieces: related pages, shared clients, shared people.
  const pairs = [];
  for (let k = 0; k < D.edges.length; k += 2) pairs.push([D.edges[k], D.edges[k + 1]]);
  const chain = (lists, cap) => { for (const l of lists) if (l) { const s = l.slice().sort((a, b) => items[a].f - items[b].f); for (let k = 1; k < Math.min(s.length, cap); k++) pairs.push([s[k - 1], s[k]]); } };
  chain(byClient, 12); chain(byPerson, 24);
  for (const [a0, b0] of pairs) {
    if (a0 === b0 || linked.has(key(a0, b0))) continue;
    linked.add(key(a0, b0));
    const [a, b] = items[a0].f <= items[b0].f ? [a0, b0] : [b0, a0];
    const A = mpos[a], B = mpos[b], L = Math.hypot(B.x - A.x, B.z - A.z), rr = rng(a * 101 + b);
    if (L < 0.5) continue;
    const same = items[a].d === items[b].d, lift = same ? 0.2 + L * 0.03 : Math.min(L * 0.07, 14) * (0.5 + rr());
    const xz = walk(A.x, A.z, B.x, B.z, rr, same ? 0.45 : 0.3, Math.max(0.4, L / 50));
    const fb = items[b].f;
    addPath(xz, (t) => Math.sin(Math.PI * t) * lift, { kind: K.CROSS, ca: nodeC[a].clone().lerp(gc[items[a].d], 0.5), cb: nodeC[b].clone().lerp(gc[items[b].d], 0.5),
      la: langC[a], lb: langC[b], y0: fb - 0.5, y1: fb, oa: a, ob: b, ph0: 0, seed: rr(), jit: 0.12, size: 0.17, line: same ? 2 : 3, y3: [A.y, B.y] });
  }

  // Cords: braided bundles between colonies that share work, thicker for more shared work.
  for (const [a, b, n] of bridges) {
    const A = colonies[a], B = colonies[b], rr = rng(a * 53 + b * 7 + 1);
    const ux = B.x - A.x, uz = B.z - A.z, L0 = Math.hypot(ux, uz);
    const ax = A.x + ux / L0 * A.r * 0.45, az = A.z + uz / L0 * A.r * 0.45, bx = B.x - ux / L0 * B.r * 0.45, bz = B.z - uz / L0 * B.r * 0.45;
    const cp = walk(ax, az, bx, bz, rr, 0.18, Math.max(1, Math.hypot(bx - ax, bz - az) / 70));
    const m = cp.length / 2, L = Math.hypot(bx - ax, bz - az), lift = Math.min(L * 0.04, 8);
    const strands = Math.max(3, Math.min(16, Math.round(n / 7))), thick = 0.45 + n / 45;
    const base = Math.max(A.start, B.start) + 2, ca = gc[a], cb = gc[b];   // a cord forms once both colonies are established
    for (let s = 0; s < strands; s++) {
      const a0 = rr() * Math.PI * 2, rad = thick * (0.35 + 0.65 * rr()), twist = (rr() < 0.5 ? -1 : 1) * (1.5 + rr() * 2.5) * L / 60;
      const fanA = (rr() - 0.5) * 1.6, fanB = (rr() - 0.5) * 1.6, fanL = 5 + rr() * 8;
      const p = [];
      for (let k = 0; k < m; k++) {
        const t = k / (m - 1), x = cp[2 * k], z = cp[2 * k + 1];
        const k2 = Math.min(m - 1, k + 1), k1 = Math.max(0, k - 1);
        let tx = cp[2 * k2] - cp[2 * k1], tz = cp[2 * k2 + 1] - cp[2 * k1 + 1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
        const an = a0 + t * twist * Math.PI * 2, r = rad * (1 + 0.25 * Math.sin(t * 17 + s));
        const ea = 1 - smooth(0, 0.14, t), eb = smooth(0.86, 1, t);   // strands splay out where the cord enters a colony
        const side = Math.cos(an) * r + ea * fanA * fanL + eb * fanB * fanL;
        const X = x - tz * side, Z = z + tx * side;
        const Y = ground(X, Z) + 0.3 + Math.sin(Math.PI * t) * lift + (Math.sin(an) * 0.5 + 0.5) * r * (1 - ea - eb);
        p.push(X, Y, Z);
      }
      paths.push({ p, kind: K.CORD, ca, cb, la: grey, lb: grey, y0: base, y1: base, cordBase: base, oa: -1, ob: -1, ph0: 0, seed: rr(), jit: 0.08, size: 0.3, line: s % 2 === 0 ? 2 : 0 });
    }
  }

  // ---- sample the paths into points ----
  const dens = { [K.LOCAL]: 7, [K.FUZZ]: 2.4, [K.CROSS]: 0.6, [K.CORD]: 2.6 };
  const fixed = Math.round(BUDGET * 0.25);   // knots, fruit, spores, grain (about a quarter)
  let want = 0;
  for (const r of paths) { r.L = plen(r.p); want += r.L * dens[r.kind]; }
  const scale = (BUDGET - fixed) / want;
  const P = [], C = [], LC = [], Y = [], PH = [], SD = [], KD = [], SZ = [], OA = [], OB = [];
  const tmp = new THREE.Color(), tmp2 = new THREE.Color();
  const DIM = { [K.LOCAL]: 0.95, [K.FUZZ]: 0.6, [K.CROSS]: 0.5, [K.CORD]: 1.1, [K.KNOT]: 0.8, [K.FRUIT]: 0.85, [K.SPORE]: 0.7, [K.GRAIN]: 0.09 };
  const push = (x, y, z, c, lc, yr, ph, seed, kind, size, oa, ob) => {
    const dm = DIM[kind];
    P.push(x, y, z); C.push(c.r * dm, c.g * dm, c.b * dm); LC.push(lc.r * dm, lc.g * dm, lc.b * dm);
    Y.push(yr); PH.push(ph); SD.push(seed); KD.push(kind); SZ.push(size); OA.push(oa); OB.push(ob);
  };
  const segs = new Segments(), lineCol = (c) => ({ r: c.r * 0.6, g: c.g * 0.6, b: c.b * 0.6 });
  const pr = rng(4242);
  for (const r of paths) {
    const p = r.p, n = p.length / 3, d = dens[r.kind] * scale;
    let s = 0, carry = pr() / d;
    for (let k = 1; k < n; k++) {
      const x0 = p[3 * k - 3], y0 = p[3 * k - 2], z0 = p[3 * k - 1], x1 = p[3 * k], y1 = p[3 * k + 1], z1 = p[3 * k + 2];
      const sl = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
      while (carry < sl) {
        const u = carry / sl, t = (s + carry) / (r.L || 1);
        const j = r.jit * (pr() + pr() - 1);
        const yr = r.cordBase != null ? r.cordBase + 2.5 * (1 - Math.abs(2 * t - 1)) : r.y0 + (r.y1 - r.y0) * t;
        tmp.copy(r.ca).lerp(r.cb, t); tmp2.copy(r.la).lerp(r.lb, t);
        push(x0 + (x1 - x0) * u + j * (pr() * 2 - 1) * 1.4, y0 + (y1 - y0) * u + j * (pr() * 2 - 1), z0 + (z1 - z0) * u + j * (pr() * 2 - 1) * 1.4,
          tmp, tmp2, yr, r.ph0 + s + carry, r.seed, r.kind, r.size * (0.8 + 0.4 * pr()), r.oa, r.ob);
        carry += (0.4 + 1.2 * pr()) / d;
      }
      carry -= sl; s += sl;
      if (r.line && (k % r.line === 0 || k === n - 1)) {
        const kk = Math.max(0, k - r.line), t0 = kk / (n - 1), t1 = k / (n - 1);
        const yr = r.cordBase != null ? r.cordBase + 1.3 : r.y0 + (r.y1 - r.y0) * t1;
        segs.add(new THREE.Vector3(p[3 * kk], p[3 * kk + 1], p[3 * kk + 2]), new THREE.Vector3(x1, y1, z1),
          lineCol(tmp.copy(r.ca).lerp(r.cb, t0)), lineCol(tmp2.copy(r.ca).lerp(r.cb, t1)), yr, -2);
      }
    }
  }
  // Knots: a little bright tangle around every piece.
  const fixedR = BUDGET / 260000;
  for (let i = 0; i < N; i++) {
    const p = mpos[i], it = items[i], c = colonies[it.d], rr = rng(i * 3 + 11), n = Math.round((3 + (it.w ?? 0.5) * 5) * fixedR);
    tmp.copy(nodeC[i]).lerp(gc[it.d], 0.35);
    for (let k = 0; k < n; k++) {
      const rad = (0.3 + (it.w ?? 0.5) * 0.7) * Math.sqrt(rr()), th = rr() * 6.283;
      push(p.x + Math.cos(th) * rad, p.y + (rr() - 0.5) * rad, p.z + Math.sin(th) * rad, tmp, langC[i], it.f, depth[i], c.seed, K.KNOT, 0.22, i, -1);
    }
  }
  // Fruiting bodies: a cluster of small mushrooms at every core; the biggest colonies raise a large one.
  const bySize = colonies.slice().sort((a, b) => b.n - a.n), big = new Set(bySize.slice(0, 3).map((c) => c.d));
  const mushroom = (c, x, z, H, rc, rr, yStart) => {
    const y = ground(x, z), col = gc[c.d].clone().lerp(new THREE.Color(1, 1, 1), 0.35), lcol = grey.clone().lerp(new THREE.Color(1, 1, 1), 0.3);
    const lean = (rr() - 0.5) * 0.25, leanA = rr() * 6.283, sr = Math.max(0.25, rc * 0.16);
    const at = (h) => [Math.cos(leanA) * lean * h * h / H, Math.sin(leanA) * lean * h * h / H];
    const dn = fixedR;
    const nStipe = Math.round(H * sr * 30 * dn);
    for (let k = 0; k < nStipe; k++) {   // stipe, flaring a little at the foot
      const h = Math.pow(rr(), 0.9) * H, th = rr() * 6.283, w = sr * (1 + 0.8 * Math.exp(-h / (H * 0.12))), [ox, oz] = at(h);
      push(x + ox + Math.cos(th) * w, y + h, z + oz + Math.sin(th) * w, col, lcol, yStart + 1.2 * h / H, h, c.seed, K.FRUIT, 0.2, -1, -1);
    }
    const [cx, cz] = at(H), nCap = Math.round(rc * rc * 16 * dn);
    for (let k = 0; k < nCap; k++) {   // cap: a flattened dome with a slight upturned rim
      const u = Math.sqrt(rr()), th = rr() * 6.283, rad = rc * u;
      const hy = rc * 0.55 * Math.sqrt(Math.max(0, 1 - u * u)) - rc * 0.08 * u * u + rc * 0.06 * Math.pow(u, 8);
      push(x + cx + Math.cos(th) * rad, y + H + hy, z + cz + Math.sin(th) * rad, col, lcol, yStart + 1.2 + 0.6 * u, H + u * rc, c.seed, K.FRUIT, 0.2, -1, -1);
    }
    const gills = Math.round(18 + rc * 4), nGill = Math.round(rc * 6 * dn);
    for (let g = 0; g < gills; g++) {   // gills radiating under the cap
      const th = g / gills * 6.283 + rr() * 0.05;
      for (let k = 0; k < nGill; k++) {
        const u = sr / rc + (1 - sr / rc) * rr(), rad = rc * u * 0.97;
        push(x + cx + Math.cos(th) * rad, y + H - 0.1 - rc * 0.12 * (1 - u) - rr() * rc * 0.12 * (1 - u * u), z + cz + Math.sin(th) * rad,
          col.clone().multiplyScalar(0.7), lcol, yStart + 1.4 + 0.5 * u, H + u * rc, c.seed, K.FRUIT, 0.16, -1, -1);
      }
    }
    const nSp = Math.round(rc * 30 * dn);
    for (let k = 0; k < nSp; k++) {   // spores drifting up from under the cap
      const th = rr() * 6.283, rad = rc * Math.sqrt(rr());
      push(x + cx + Math.cos(th) * rad, y + H, z + cz + Math.sin(th) * rad, col, lcol, yStart + 2, 0, rr(), K.SPORE, 0.2, -1, -1);
    }
    c.top = Math.max(c.top, y + H + rc * 0.6);
  };
  for (const c of colonies) {
    const rr = rng(c.d * 71 + 3), yStart = c.start + 1.5;
    c.top = c.y + 2;
    if (big.has(c.d)) mushroom(c, c.x + (rr() - 0.5) * 2, c.z + (rr() - 0.5) * 2, 10 + c.r * 0.16, 4 + c.r * 0.08, rr, yStart);
    const nSmall = 2 + Math.round(c.n / 70);
    for (let k = 0; k < nSmall; k++) {
      const a = rr() * 6.283, d = 2 + rr() * c.r * 0.18, H = 1.6 + rr() * 3.5;
      mushroom(c, c.x + Math.cos(a) * d, c.z + Math.sin(a) * d, H, H * (0.4 + rr() * 0.25), rr, yStart + 0.5 + rr() * 4);
    }
  }
  // Grain: faint particles in the substrate, so the ground reads as a surface when orbited.
  const nGrain = Math.round(BUDGET * 0.05), gr = rng(99);
  for (let k = 0; k < nGrain; k++) {
    let x, z, c;
    if (gr() < 0.6) { c = colonies[Math.floor(gr() * nG)]; const a = gr() * 6.283, d = c.r * 1.35 * Math.sqrt(gr()); x = c.x + Math.cos(a) * d; z = c.z + Math.sin(a) * d; tmp.copy(gc[c.d]).lerp(grey, 0.5); }
    else { const a = gr() * 6.283, d = (extent + 50) * Math.sqrt(gr()); x = Math.cos(a) * d; z = Math.sin(a) * d; tmp.copy(grey); }
    push(x, ground(x, z) - 0.1 - gr() * 0.6, z, tmp, grey, 0, 0, gr(), K.GRAIN, 0.22, -1, -1);
  }

  // ---- geometry ----
  const n = P.length / 3;
  for (let k = 0; k < P.length; k += 3) P[k + 2] += MZ;
  hyGeo = new THREE.BufferGeometry();
  hyDomain = new Float32Array(C); hyLang = new Float32Array(LC);
  hyGeo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  hyGeo.setAttribute('aColor', new THREE.BufferAttribute(hyDomain.slice(), 3));
  for (const [name, arr] of [['aYear', Y], ['aPh', PH], ['aSeed', SD], ['aKind', KD], ['aSize', SZ]]) hyGeo.setAttribute(name, new THREE.Float32BufferAttribute(arr, 1));
  hyGeo.setAttribute('aOn', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
  owners = [Int32Array.from(OA), Int32Array.from(OB)];
  const hy = new THREE.Points(hyGeo, hyphaMat); hy.frustumCulled = false; hy.renderOrder = 1; root.add(hy);

  // Pieces: the map's own point material, so they look exactly like the map's stars.
  const A = (k) => new Float32Array(N * k);
  const NP = A(3), NC = A(3), NS = A(1), NY = A(1), NT = A(1), NG = A(1), NR = A(1), NGl = A(1), ND = A(1).fill(1), NW = A(1);
  items.forEach((it, i) => {
    NP.set([mpos[i].x, mpos[i].y, mpos[i].z + MZ], i * 3); NC.set([nodeC[i].r, nodeC[i].g, nodeC[i].b], i * 3);
    NS[i] = TYPE_SIZE[it.t] * 0.42; NY[i] = it.f; NT[i] = it.t; NG[i] = it.d; NR[i] = (i * 0.618034) % 1; NW[i] = it.w ?? 0.5;
  });
  nodeGeo = new THREE.BufferGeometry();
  for (const [name, arr, k] of [['position', NP, 3], ['aColor', NC, 3], ['aSize', NS, 1], ['aYear', NY, 1], ['aType', NT, 1],
    ['aGroup', NG, 1], ['aSeed', NR, 1], ['aGlow', NGl, 1], ['aDim', ND, 1], ['aWeight', NW, 1]]) nodeGeo.setAttribute(name, new THREE.BufferAttribute(arr, k));
  const nodes = new THREE.Points(nodeGeo, pointMat); nodes.frustumCulled = false; nodes.renderOrder = 2; root.add(nodes);
  for (const v of mpos) v.z += MZ;   // mpos is in world space from here on
  for (const c of colonies) c.core.z += MZ;

  const lines = segs.mesh(0.12); root.add(lines);
  for (const c of colonies) {
    const g = D.groups[c.d];
    const s = c.d === FAB ? label('FabCafe', `${c.n} pieces · ファブカフェ`, { size: 58, world: 42 }) : label(g.en, g.jp, { color: g.color, size: 52, world: 38 });
    s.position.set(c.x, c.top + 7, c.z + MZ); c.label = s; root.add(s);
  }
  scene.add(root);
  owners.n = n; owners.vis = new Uint8Array(N).fill(1);
  built = true;
  mycelium.points = n; mycelium.segments = segs.y.length / 2;
  recolorMycelium(); refreshMycelium();
}
export const mycelium = { points: 0, segments: 0 };   // counts, for the console

const hyphaMat = new THREE.ShaderMaterial({
  uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: `
    attribute vec3 aColor; attribute float aYear, aPh, aSeed, aKind, aOn, aSize;
    uniform float uYear, uTime, uScale, uPR;
    varying vec3 vC;
    void main() {
      vec3 p = position; float vis = aOn;
      if (aKind > 5.5 && aKind < 6.5) {   // spores rise and drift, fading in and out
        float cyc = fract(uTime * 0.03 + aSeed);
        p.y += cyc * 34.0;
        p.x += sin(uTime * 0.37 + aSeed * 61.0) * (0.5 + cyc * 7.0);
        p.z += cos(uTime * 0.31 + aSeed * 37.0) * (0.5 + cyc * 7.0);
        vis *= sin(cyc * 3.14159);
      }
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      float age = uYear - aYear;
      float on = step(0.0, age) * step(0.001, vis);
      float tip = (1.0 - smoothstep(0.0, 0.45, age)) * step(aKind, 4.5);   // the growing tip glows
      float ph = fract(aPh * 0.014 - uTime * 0.085 + aSeed);
      float pulse = aKind < 4.5 ? pow(ph, 22.0) : 0.0;                     // nutrient pulses travel outward
      float px = aSize * uScale / -mv.z;
      float mn = 1.0 * uPR;
      float energy = clamp(px * px / (mn * mn), 0.3, 1.0);                 // sub-pixel points fade, so far dense areas don't burn out
      gl_PointSize = on * clamp(px, mn, 3.2 * uPR) * (1.0 + 0.7 * pulse + 0.9 * tip);
      gl_Position = on > 0.5 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
      float tw = aKind > 6.5 ? 1.0 : 0.82 + 0.18 * sin(uTime * 1.4 + aSeed * 80.0 + aPh * 0.7);
      vC = aColor * vis * energy * tw * (1.0 + 2.4 * pulse + 2.2 * tip) + vec3(0.12, 0.11, 0.09) * tip;
    }`,
  fragmentShader: `
    varying vec3 vC;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      if (d > 1.0) discard;
      gl_FragColor = vec4(vC * (1.0 - d * d), 1.0);
    }`,
});

// Pieces and their hyphae follow the year (in the shaders), type filters, search and the Japanese-only switch.
export function refreshMycelium() {
  if (!built) return;
  const { items, N } = S, dim = S.geo?.attributes.aDim.array, nd = nodeGeo.attributes.aDim, v = owners.vis;
  let changed = false;
  for (let i = 0; i < N; i++) {
    const on = items[i].f <= S.yearNow && typeOn[items[i].t] && (!dim || dim[i] > 0) ? 1 : 0;
    nd.array[i] = on; if (v[i] !== on) { v[i] = on; changed = true; }
  }
  nd.needsUpdate = true;
  if (changed) {
    const a = hyGeo.attributes.aOn.array, [oa, ob] = owners;
    for (let k = 0; k < owners.n; k++) a[k] = (oa[k] < 0 || v[oa[k]]) && (ob[k] < 0 || v[ob[k]]) ? 1 : 0;
    hyGeo.attributes.aOn.needsUpdate = true;
  }
  for (const c of colonies) c.label.visible = c.start <= S.yearNow;
}
export function recolorMycelium() {
  if (!built) return;
  const nc = nodeGeo.attributes.aColor, c = new THREE.Color();
  S.items.forEach((it, i) => { c.set(colorOf(it)); nc.array.set([c.r, c.g, c.b], i * 3); });
  nc.needsUpdate = true;
  hyGeo.attributes.aColor.array.set(S.langView ? hyLang : hyDomain); hyGeo.attributes.aColor.needsUpdate = true;
}

export function setMyceliumVisible(on) { root.visible = !!on; }

// Labels fade as the camera comes close, so they never sit in your face inside a colony.
export function updateMycelium(timeSec, camera) {
  if (!built || !root.visible) return;
  for (const c of colonies) {
    const d = camera.position.distanceTo(c.label.position);
    c.label.material.opacity = smooth(25, 75, d);
  }
}

// Where the camera stands: on arrival, above the whole network at an angle; at a colony, outside
// it looking in toward the middle of the network; at a piece, close by, keeping its direction.
export function entryView(k = 1) {
  const s = Math.min(1.25, Math.sqrt(k));
  const t = new THREE.Vector3(0, 0, MZ + extent * 0.22);
  return [t, new THREE.Vector3(0, extent * 1.35 * s, MZ + extent * 1.5 * s)];
}
export function colonyView(d, k = 1) {
  const c = colonies[d]; if (!c) return entryView(k);
  const out = new THREE.Vector2(c.x, c.z); if (out.lengthSq() < 1) out.set(0, 1); out.normalize();
  const back = (c.r * 1.25 + 16) * Math.sqrt(k);
  return [c.core.clone().setY(c.y + 2), new THREE.Vector3(c.x + out.x * back, c.y + back * 0.7, c.z + MZ + out.y * back)];
}
export function pieceView(i, from, k = 1) {
  const p = mpos[i], dir = from.clone().sub(p).setY(0);
  if (dir.lengthSq() < 1) dir.set(0, 0, 1);
  const s = Math.sqrt(k), eye = p.clone().addScaledVector(dir.normalize(), 13 * s);
  eye.y = p.y + 7 * s;
  return [p.clone(), eye];
}
