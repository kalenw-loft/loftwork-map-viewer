// The galaxy: every piece as a star in a spiral galaxy you can see whole and zoom into.
// Loftwork is the main galaxy, one spiral arm per society domain; FabCafe is a smaller companion
// galaxy beside it, one arm per city. Time runs outward: the 2007 work glows in the core, the
// newest work sits on the rim. Heavier pieces are brighter stars (the map's own point material).
// Around them a disc of star dust follows the same arms and turns slowly, with a faint halo and
// distant background stars. No fog, so the whole galaxy stays crisp from far away.
// It stands far from the overview (x = GX); the camera's far plane keeps the views apart.
// Draw calls: dust, pieces, background stars, plus a label per arm.
import * as THREE from 'three';
import { S, typeOn, colorOf, TYPE_SIZE, Y0 } from './state.js';
import { scene, U, label } from './scene.js';

export const GX = 4000;
export const gpos = [];   // piece i: where its star sits (world space)

const small = matchMedia('(pointer: coarse)').matches || innerWidth < 760;
const DUST = small ? 50000 : 130000;
const RMAIN = 300, RFAB = 120;                       // galaxy radii
const FAB_AT = new THREE.Vector3(GX + 470, 60, -260); // the companion galaxy's centre
const TWIST = 2.4;                                    // how far an arm winds from core to rim (radians)
const root = new THREE.Group(); root.visible = false;
const spin = new THREE.Group(); root.add(spin);       // the dust turns; the pieces stay put so you can click them
const arms = [];   // { key, d, label, mid, color }
let built = false, nodeGeo;

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const R = rng(31337);
const gauss = () => { let s = 0; for (let k = 0; k < 4; k++) s += R(); return (s - 2) * 1.732; };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// A point on a spiral arm: t = 0 core … 1 rim. Returns local coordinates (galaxy centre = 0).
function onArm(arm0, t, rmax, spread) {
  const r = 10 + Math.pow(t, 0.8) * rmax;
  const a = arm0 + t * TWIST + gauss() * spread * (0.6 + 0.4 * (1 - t));
  const rr = r * (1 + gauss() * 0.05);
  const h = gauss() * (3 + 14 * Math.exp(-t * 5)) * (rmax / RMAIN);   // a bulge in the core, a thin disc outside
  return new THREE.Vector3(Math.cos(a) * rr, h, Math.sin(a) * rr);
}

export function buildGalaxy() {
  if (built) return;
  const { D, items, N, FAB, maxYear } = S;
  const span = Math.max(1, (maxYear ?? 2027) - Y0);
  const tOf = (it) => Math.min(1, Math.max(0, (it.f - Y0) / span));

  // Which arm each piece is on: Loftwork domains in the main galaxy, FabCafe cities in the companion.
  const main = D.groups.map((g, d) => d).filter((d) => d !== FAB);
  const cities = D.cities.map((c, k) => k);
  const armOf = new Map();
  main.forEach((d, k) => armOf.set('d' + d, { a0: (k / main.length) * Math.PI * 2, rmax: RMAIN, c: new THREE.Vector3(GX, 0, 0), color: D.groups[d].color, name: D.groups[d].en, jp: D.groups[d].jp, d }));
  cities.forEach((b, k) => armOf.set('c' + b, { a0: (k / cities.length) * Math.PI * 2, rmax: RFAB, c: FAB_AT, color: k % 2 ? '#F6F3EE' : '#ff6a5c', name: `FabCafe ${D.cities[b].en}`, jp: '', d: FAB }));
  const keyOf = (it) => (it.d === FAB ? 'c' + (it.fc ?? 0) : 'd' + it.d);

  // Pieces.
  const A = (k) => new Float32Array(N * k);
  const NP = A(3), NC = A(3), NS = A(1), NY = A(1), NT = A(1), NG = A(1), NR = A(1), NGl = A(1), ND = A(1).fill(1), NW = A(1);
  const c = new THREE.Color();
  items.forEach((it, i) => {
    const arm = armOf.get(keyOf(it)) || armOf.get('d' + main[0]);
    const p = onArm(arm.a0, tOf(it), arm.rmax, 0.11).add(arm.c);
    gpos[i] = p;
    NP.set([p.x, p.y, p.z], i * 3); c.set(colorOf(it)); NC.set([c.r, c.g, c.b], i * 3);
    NS[i] = TYPE_SIZE[it.t] * 0.55; NY[i] = it.f; NT[i] = it.t; NG[i] = it.d; NR[i] = (i * 0.618034) % 1; NW[i] = it.w ?? 0.5;
  });
  nodeGeo = new THREE.BufferGeometry();
  for (const [name, arr, k] of [['position', NP, 3], ['aColor', NC, 3], ['aSize', NS, 1], ['aYear', NY, 1], ['aType', NT, 1],
    ['aGroup', NG, 1], ['aSeed', NR, 1], ['aGlow', NGl, 1], ['aDim', ND, 1], ['aWeight', NW, 1]]) nodeGeo.setAttribute(name, new THREE.BufferAttribute(arr, k));
  const nodes = new THREE.Points(nodeGeo, starMat); nodes.frustumCulled = false; nodes.renderOrder = 2; root.add(nodes);

  // Dust: mostly along the arms (in the arm's colour, paler toward white), plus a bulge and a halo.
  // The main galaxy's dust lives in `spin` around the main centre; the companion's turns in its own group.
  const fabSpin = new THREE.Group(); fabSpin.position.copy(FAB_AT); root.add(fabSpin);
  spin.position.set(GX, 0, 0);
  const armList = [...armOf.values()];
  const mainArms = armList.filter((a) => a.d !== FAB), fabArms = armList.filter((a) => a.d === FAB);
  const makeDust = (list, n, rmax) => {
    const P = new Float32Array(n * 3), C = new Float32Array(n * 3), Sd = new Float32Array(n), w = new THREE.Color(1, 1, 1), core = new THREE.Color('#ffe2b8');
    for (let k = 0; k < n; k++) {
      const roll = R();
      let p, col;
      if (roll < 0.72) {           // along an arm
        const arm = list[Math.floor(R() * list.length)], t = Math.pow(R(), 0.85);
        p = onArm(arm.a0, t, rmax, 0.2); col = new THREE.Color(arm.color).lerp(w, 0.35 + 0.4 * R());
      } else if (roll < 0.9) {     // the bulge
        const r = Math.abs(gauss()) * rmax * 0.12, a = R() * Math.PI * 2;
        p = new THREE.Vector3(Math.cos(a) * r, gauss() * rmax * 0.05, Math.sin(a) * r); col = core.clone();
      } else {                     // the halo
        const r = rmax * (0.3 + R() * 1.1), a = R() * Math.PI * 2, z = R() * 2 - 1, q = Math.sqrt(1 - z * z);
        p = new THREE.Vector3(Math.cos(a) * q * r, z * r * 0.45, Math.sin(a) * q * r); col = new THREE.Color('#9fb2ff').lerp(w, R() * 0.6);
      }
      P.set([p.x, p.y, p.z], k * 3); C.set([col.r, col.g, col.b], k * 3); Sd[k] = R();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('aColor', new THREE.BufferAttribute(C, 3)); g.setAttribute('aSeed', new THREE.BufferAttribute(Sd, 1));
    const pts = new THREE.Points(g, dustMat); pts.frustumCulled = false; pts.renderOrder = 1; return pts;
  };
  spin.add(makeDust(mainArms, Math.round(DUST * 0.82), RMAIN));
  fabSpin.add(makeDust(fabArms, Math.round(DUST * 0.18), RFAB));
  root.userData.fabSpin = fabSpin;

  // Background stars: a big sparse shell around both galaxies.
  const ns = small ? 1500 : 3000, BP = new Float32Array(ns * 3), BC = new Float32Array(ns * 3), BS = new Float32Array(ns);
  for (let k = 0; k < ns; k++) {
    const z = R() * 2 - 1, a = R() * Math.PI * 2, r = 1300, q = Math.sqrt(1 - z * z);
    BP.set([GX + 200 + Math.cos(a) * q * r, z * r, Math.sin(a) * q * r], k * 3);
    const col = new THREE.Color(['#cfd8ff', '#ffffff', '#ffe6c7', '#bfe3ff'][Math.floor(R() * 4)]).multiplyScalar(0.25 + R() * 0.35);
    BC.set([col.r, col.g, col.b], k * 3); BS[k] = R();
  }
  const bg = new THREE.BufferGeometry();
  bg.setAttribute('position', new THREE.BufferAttribute(BP, 3)); bg.setAttribute('aColor', new THREE.BufferAttribute(BC, 3)); bg.setAttribute('aSeed', new THREE.BufferAttribute(BS, 1));
  const back = new THREE.Points(bg, dustMat); back.frustumCulled = false; back.renderOrder = 0; root.add(back);

  // A label at the outer end of every arm, and one for each galaxy.
  for (const [key, arm] of armOf) {
    const tip = onArm(arm.a0, 1.04, arm.rmax, 0).add(arm.c); tip.y += 10;
    const mid = onArm(arm.a0, 0.55, arm.rmax, 0).add(arm.c);
    const s = arm.d === FAB ? label(arm.name, '', { size: 40, world: 26 }) : label(arm.name, arm.jp, { color: arm.color, size: 52, world: 44 });
    s.position.copy(tip); root.add(s);
    arms.push({ key, d: arm.d, label: s, mid, color: arm.color });
  }
  const t1 = label('Loftwork', `${items.filter((it) => it.d !== FAB).length.toLocaleString()} pieces · ${Y0} in the core, now on the rim`, { size: 64, world: 70 });
  t1.position.set(GX, 70, 0); root.add(t1); arms.push({ key: 'main', label: t1, mid: new THREE.Vector3(GX, 0, 0), big: true });
  const t2 = label('FabCafe', `${items.filter((it) => it.d === FAB).length.toLocaleString()} pieces · ファブカフェ`, { size: 58, world: 46 });
  t2.position.copy(FAB_AT).add(new THREE.Vector3(0, 40, 0)); root.add(t2); arms.push({ key: 'fab', label: t2, mid: FAB_AT.clone(), big: true });

  scene.add(root);
  built = true;
  recolorGalaxy(); refreshGalaxy();
}

// Pieces: the map's point shader, but every piece is at least a clear dot, sized by weight, with a bright core
// and a soft halo so it reads against the dust from far out (the map keeps its own flat discs).
const starMat = new THREE.ShaderMaterial({
  uniforms: U, transparent: true, depthWrite: false,
  vertexShader: `
    attribute vec3 aColor; attribute float aSize, aYear, aType, aGroup, aSeed, aGlow, aDim, aWeight;
    uniform float uYear, uTime, uScale, uFocus, uPR; uniform vec4 uTypes;
    varying vec3 vC; varying float vA;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      float tm = aType < 0.5 ? uTypes.x : aType < 1.5 ? uTypes.y : aType < 2.5 ? uTypes.z : uTypes.w;
      float on = step(aYear, uYear) * aDim * tm;
      float foc = (uFocus < -0.5 || abs(aGroup - uFocus) < 0.5) ? 1.0 : 0.12;
      float px = 1.1 * aSize * (0.6 + 1.4 * aWeight) * uScale / -mv.z;
      gl_PointSize = on * clamp(px, (2.6 + 2.4 * aWeight) * uPR, (9.0 + 12.0 * aWeight) * uPR);
      vC = mix(aColor, vec3(1.0), 0.12);
      vA = on * foc * (0.7 + 0.3 * aWeight);
    }`,
  fragmentShader: `
    varying vec3 vC; varying float vA;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      if (d > 1.0 || vA < 0.004) discard;
      float core = smoothstep(0.55, 0.42, d), halo = (1.0 - d) * (1.0 - d) * 0.5;
      gl_FragColor = vec4(mix(vC, vec3(1.0), core * 0.3), (core + halo) * vA);
    }`,
});

const dustMat = new THREE.ShaderMaterial({
  uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: `
    attribute vec3 aColor; attribute float aSeed;
    uniform float uTime, uScale, uPR;
    varying vec3 vC;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      float px = (0.9 + aSeed) * uScale / -mv.z;
      float mn = 1.0 * uPR;
      float energy = clamp(px * px / (mn * mn), 0.25, 1.0);   // far, dense areas glow instead of burning out
      gl_PointSize = clamp(px, mn, 2.2 * uPR);
      vC = aColor * 0.3 * energy   // quiet dust: the arms keep their shape and colour, the pieces stand out
         * (0.75 + 0.25 * sin(uTime * (0.6 + aSeed) + aSeed * 90.0));
    }`,
  fragmentShader: `
    varying vec3 vC;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      if (d > 1.0) discard;
      gl_FragColor = vec4(vC * (1.0 - d * d), 1.0);
    }`,
});

// Pieces follow the year, type filters and search.
export function refreshGalaxy() {
  if (!built) return;
  const { items, N } = S, dim = S.geo?.attributes.aDim.array, nd = nodeGeo.attributes.aDim;
  for (let i = 0; i < N; i++) nd.array[i] = items[i].f <= S.yearNow && typeOn[items[i].t] && (!dim || dim[i] > 0) ? 1 : 0;
  nd.needsUpdate = true;
}
export function recolorGalaxy() {
  if (!built) return;
  const nc = nodeGeo.attributes.aColor, c = new THREE.Color();
  S.items.forEach((it, i) => { c.set(colorOf(it)); nc.array.set([c.r, c.g, c.b], i * 3); });
  nc.needsUpdate = true;
}
export function setGalaxyVisible(on) { root.visible = !!on; }

// The dust turns slowly; arm labels fade as you come close so they never sit in your face.
export function updateGalaxy(timeSec, camera) {
  if (!built || !root.visible) return;
  spin.rotation.y = -timeSec * 0.006;
  root.userData.fabSpin.rotation.y = -timeSec * 0.01;
  for (const a of arms) {
    const d = camera.position.distanceTo(a.label.position);
    a.label.material.opacity = a.big ? smooth(120, 360, d) : smooth(40, 140, d) * (1 - smooth(900, 1300, d));
  }
}

// Arrival: far out and tilted, the whole galaxy in view with its companion. At an arm: above the
// middle of the arm, looking in toward the core. At a piece: close by, keeping your direction.
export function entryView(k = 1) {
  const s = Math.min(1.3, Math.sqrt(k)), t = new THREE.Vector3(GX + 90, 0, -40);
  return [t, new THREE.Vector3(GX + 60, 430 * s, 720 * s)];
}
export function armView(d, k = 1) {
  const a = arms.find((x) => x.d === d && !x.big); if (!a) return entryView(k);
  const centre = d === S.FAB ? FAB_AT : new THREE.Vector3(GX, 0, 0);
  const out = a.mid.clone().sub(centre).setY(0).normalize(), s = Math.sqrt(k) * (d === S.FAB ? 0.6 : 1);
  return [a.mid.clone(), a.mid.clone().addScaledVector(out, 90 * s).add(new THREE.Vector3(0, 70 * s, 0))];
}
export function pieceView(i, from, k = 1) {
  const p = gpos[i]; if (!p) return entryView(k);
  const dir = from.clone().sub(p); if (dir.lengthSq() < 1) dir.set(0, 0.4, 1);
  const w = S.items[i].w ?? 0.5;
  return [p.clone(), p.clone().addScaledVector(dir.normalize(), (10 + 6 * w) * Math.sqrt(k))];
}
