// Side panel, views, timeline, glowing nodes, the card and bases.
import * as THREE from 'three';
import { S, $, el, yOf, Y0, calm, TYPE_LABEL, GLOW_COUNT, GLOW_FABCAFE, colorOf, urlOf, shown, shownHere, at, langCodes, metaOf, RV, MY, GY,
  typeOn, pos, neighbours, groupLabels, cityLabels, baseLabels, glowing, byPerson, byClient } from './state.js';
import { scene, camera, renderer, controls, U, Segments, fit, flyTo, setOffset } from './scene.js';
import { applyFilter } from './search.js';

let hiLines = null, baseLines = null;
// Extensions (constellation.js): cardHooks(i, body) add to the card, selectHooks(i) hear every piece opened.
export const cardHooks = [], selectHooks = [];

// ---------- the star river and the mycelium (js/river.js, js/mycelium.js, loaded lazily by main.js) ----------
// Calls into them only once built; before that, or if one failed to load, they do nothing.
const call = (H, fn, a) => { if (!H.built) return undefined; try { return H.m[fn]?.(...a); } catch (e) { console.error(`${fn} failed:`, e); } };
const river = (fn, ...a) => call(RV, fn, a);
const myc = (fn, ...a) => call(MY, fn, a);
const gal = (fn, ...a) => call(GY, fn, a);
let pending = null;   // a river / mycelium view asked for before its module was ready (deep link, voice)
function buildOne(H, fn, cls, after) {
  return H.ready.then((m) => {
    if (!m || H.built) return;
    try { m[fn](); H.built = true; } catch (e) { console.error(`${fn} failed:`, e); document.body.classList.add(cls); return; }
    after(m);
    if (pending && pending === (H === RV ? 'river' : H === MY ? 'mycelium' : 'galaxy')) { const v = pending; pending = null; setView(v, 0); }
  });
}
export function buildRiver() {
  return buildOne(RV, 'buildRiver', 'no-river', (m) => {
    river('setRiverVisible', S.mode === 'river'); river('setRiver', S.river); river('recolorRiver'); river('refreshRiver');
  });
}
export function buildGalaxy() {
  return buildOne(GY, 'buildGalaxy', 'no-galaxy', () => { gal('setGalaxyVisible', S.mode === 'galaxy'); gal('recolorGalaxy'); gal('refreshGalaxy'); });
}
export function buildMycelium() {
  return buildOne(MY, 'buildMycelium', 'no-mycelium', (m) => {
    myc('setMyceliumVisible', S.mode === 'mycelium'); myc('recolorMycelium'); myc('refreshMycelium');
  });
}

// Which river: the #tabs switch (Loftwork / FabCafe) and voice change it while on the river.
export function setRiverWhich(which, fly = true) {
  which = which === 'fabcafe' ? 'fabcafe' : 'loftwork';
  const changed = S.river !== which;
  S.river = which; syncTabs();
  if (!RV.built) return;
  if (changed) { river('ride', false); closeCard(); river('setRiver', which); river('refreshRiver'); refreshGlow(); }
  if (S.mode !== 'river') return setView('river');
  if (fly) { const [t, e] = RV.m.entryView(fit()); flyTo(t, e); }
}
function syncTabs() {
  document.querySelectorAll('#tabs [data-view]').forEach((b) => {
    const on = S.mode === 'river' ? b.dataset.view === S.river : b.getAttribute('aria-pressed') === 'true';
    b.setAttribute('aria-pressed', String(on));
  });
}

// ---------- riding the river ----------
const SPEEDS = [0.5, 1, 2];
let speedAt = 1;
export function isRiding() { return !!river('riding'); }
export function syncRide() {
  const on = S.mode === 'river' && isRiding(), b = $('ride');
  if (!b) return;
  b.textContent = on ? '❚❚ Stop' : '▶ Ride'; b.setAttribute('aria-pressed', String(on));
  b.title = on ? 'Stop riding (space)' : 'Ride down the river (space)';
  $('rideSpeed').textContent = `${SPEEDS[speedAt]}×`;
}
export function setRide(on) {
  if (!RV.built) return;
  if (on && S.mode !== 'river') setView('river', 0);
  if (on) { S.tween = null; stopWalk(); controls.autoRotate = false; }
  river('setRideSpeed', SPEEDS[speedAt]); river('ride', !!on); syncRide();
}
export function setRideSpeed(x) {
  const k = SPEEDS.reduce((best, v, j) => (Math.abs(v - x) < Math.abs(SPEEDS[best] - x) ? j : best), 0);
  speedAt = k; river('setRideSpeed', SPEEDS[k]); syncRide();
  return SPEEDS[k];
}
export const rideSpeed = () => SPEEDS[speedAt];
export function stepRideSpeed(d) { return setRideSpeed(SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, speedAt + d))]); }
$('ride')?.addEventListener('click', () => setRide(!isRiding()));
$('rideSpeed')?.addEventListener('click', () => setRideSpeed(SPEEDS[(speedAt + 1) % SPEEDS.length]));
addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || S.mode !== 'river' || e.target.closest?.('input, textarea, button, a, select, [contenteditable]')) return;
  e.preventDefault(); setRide(!isRiding());
});

// ---------- side panel ----------
export function buildPanel() {
  const { D, items, FAB } = S;
  D.groups.forEach((g, i) => {
    if (i === FAB) return;
    const b = el('button', 'row'); b.setAttribute('aria-pressed', 'false'); b.dataset.g = i;
    const dot = el('span', 'dot'); dot.style.background = g.color;
    const name = el('span', null, g.en + ' '); name.append(el('small', null, g.jp));
    b.append(dot, name, el('span', 'n', g.count.toLocaleString()));
    b.addEventListener('click', () => setFocus(S.focus === i ? -1 : i));
    $('domains').append(b);
  });
  const f = D.groups[FAB], dot = el('span', 'dot'); dot.style.background = 'var(--fab)';
  $('fabRow').append(dot, el('span', null, 'FabCafe'), el('span', 'n', f.count.toLocaleString()));
  $('fabRow').dataset.g = FAB;
  $('fabRow').addEventListener('click', () => setFocus(S.focus === FAB ? -1 : FAB));
  D.cities.forEach((c, b) => {
    const btn = el('button', null, c.en); btn.append(el('span', null, c.count));
    btn.addEventListener('click', () => {
      setMode('map'); setFocus(FAB, false);
      const [x, z, t] = f.tips[b], tip = new THREE.Vector3(x, yOf(t) - 8, z);
      const out = new THREE.Vector3(x - f.x, 0, z - f.z).normalize();
      flyTo(tip, tip.clone().addScaledVector(out, 34).add(new THREE.Vector3(0, 14, 0)));
    });
    $('cities').append(btn);
  });
  D.bases.forEach((b, k) => {
    const btn = el('button', null, b.en); btn.append(el('span', null, Math.floor(items[b.start].f)));
    btn.setAttribute('aria-pressed', 'false'); btn.title = `${b.members.length} pieces, since ${Math.floor(items[b.start].f)}`;
    btn.addEventListener('click', () => setBase(S.baseOn === k ? -1 : k));
    $('bases').append(btn);
  });
  TYPE_LABEL.forEach((name, t) => {
    const row = el('label', 'type'), box = el('input'); box.type = 'checkbox'; box.checked = true;
    row.append(box, el('span', null, name), el('span', 'n', items.filter((i) => i.t === t).length.toLocaleString()));
    box.addEventListener('change', () => { typeOn[t] = box.checked ? 1 : 0; U.uTypes.value.setComponent(t, typeOn[t]); refreshGlow(); });
    $('types').append(row);
  });
}
$('weighted').addEventListener('change', (e) => { U.uWeight.value = e.target.checked ? 1 : 0; });

// ---------- menu and presentation mode ----------
// One floating button opens Views & filters. Open by default on a desktop, closed on a phone.
const phone = () => innerWidth <= 760;
export function setSide(open) {
  document.body.classList.toggle('side-open', open);
  $('menuBtn').setAttribute('aria-expanded', String(open));
  setOffset();
}
$('menuBtn').addEventListener('click', () => setSide(!document.body.classList.contains('side-open')));
setSide(!phone());
// On a phone the menu covers the map, so picking something in it, or touching the map, closes it.
$('side').addEventListener('click', (e) => {
  if (phone() && e.target.closest('#views button[data-view], #domains button, #fabRow, #cities button, #bases button')) setSide(false);
});
renderer.domElement.addEventListener('pointerdown', () => { if (phone()) setSide(false); });

// The bottom of the screen stacks up: the search bar (bottom left; on a phone full width), the timeline (bottom
// right; on a phone above the search bar), then the narration line above the timeline when it has text.
// CSS reads the measured heights (--master-h, --above-time, --stack) so the card and the narration never sit on
// top of them, at any size or zoom. The search bar's results panel opens over the map and is not counted.
function layoutVars() {
  const root = document.documentElement.style, H = innerHeight;
  const docked = (id) => { const e = $(id); if (!e) return null; const r = e.getBoundingClientRect(); return r.height && r.top > H / 2 ? r : null; };   // shown, at the bottom
  let master = H;
  for (const id of ['masterRow', 'found']) { const r = docked(id); if (r) master = Math.min(master, r.top); }
  root.setProperty('--master-h', Math.max(0, H - master) + 'px');
  const all = $('master')?.getBoundingClientRect(); root.setProperty('--master-full', (all?.height ? H - all.top : 0) + 'px');   // with its results open   // the timeline sits on this on a phone, so measure it first
  let top = master;
  const t = docked('time') || docked('tabs');
  if (t) top = Math.min(top, t.top);
  root.setProperty('--above-time', (t ? H - t.top : H - master) + 'px');
  const line = docked('narration'); if (line) top = Math.min(top, line.top);
  root.setProperty('--stack', Math.max(0, H - top) + 'px');
}
const ro = new ResizeObserver(layoutVars);
for (const id of ['time', 'tabs', 'narration', 'master', 'masterRow', 'found']) if ($(id)) ro.observe($(id));
addEventListener('resize', layoutVars); layoutVars();

// Presentation mode keeps only the search bar, the Loftwork / FabCafe switch and the card.
// Open it straight away with #present in the address.
export function setPresent(on) {
  if (S.maxYear == null) return;   // not loaded yet
  document.body.classList.toggle('present', on);
  $('presentBtn').setAttribute('aria-pressed', String(on));
  $('presentBtn').textContent = on ? 'Leave presentation mode' : 'Presentation mode';
  if (on) {
    S.playing = null; $('play').textContent = '▶'; $('year').value = S.maxYear; setYear(S.maxYear);   // show every year
    stopWalk(); setSide(false); setView('loftwork-river');   // presenting starts on the Loftwork star river
  }
  history.replaceState(null, '', on ? '#present' : location.pathname + location.search);
}
$('presentBtn').addEventListener('click', () => setPresent(!document.body.classList.contains('present')));
addEventListener('hashchange', () => { if (!/^#trail[-=]/.test(location.hash)) setPresent(location.hash === '#present'); });   // #trail= is a shared trail (constellation.js)

export function setFocus(g, fly = true) {
  const { D, FAB } = S;
  S.focus = g; U.uFocus.value = g;
  document.querySelectorAll('[data-g]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.g === g)));
  refreshGlow();
  if (g < 0) { if (fly) setView(['river', 'mycelium', 'galaxy'].includes(S.mode) ? S.mode : 'all'); return; }
  if (!fly) return;
  if (S.mode === 'mycelium') { const v = myc('colonyView', g, fit()); if (v) flyTo(v[0], v[1]); return markView(null); }
  if (S.mode === 'galaxy') { const v = gal('armView', g, fit()); if (v) flyTo(v[0], v[1]); return markView(null); }
  if (S.mode === 'river') {   // the river has no groves: drift to the domain's heaviest star on this river
    if ((g === FAB) !== (S.river === 'fabcafe')) setRiverWhich(g === FAB ? 'fabcafe' : 'loftwork', false);
    river('ride', false);
    const rp = at(); let best = -1;
    for (let i = 0; i < S.N; i++) if (S.items[i].d === g && rp[i] && shownHere(i) && (best < 0 || (S.items[i].w ?? 0) > (S.items[best].w ?? 0))) best = i;
    if (best >= 0) { const [t, e] = RV.m.pieceView(best, camera.position, fit()); flyTo(t, e); }
    return markView(null);
  }
  if (g === FAB) return setView('fabcafe');
  const gr = D.groups[g], mid = (yOf(gr.t0) + yOf(gr.top)) / 2, target = new THREE.Vector3(gr.x, mid, gr.z);
  const out = target.clone().setY(0).lengthSq() > 1 ? target.clone().setY(0).normalize() : new THREE.Vector3(0.6, 0, 0.8);
  flyTo(target, target.clone().addScaledVector(out, 62 * fit()).add(new THREE.Vector3(0, 22, 0)));
  markView(null);
}

// ---------- views ----------
function markView(name) { document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === name))); }
// Switching between the 3D overview, the star river and the mycelium. They live in the same scene, far apart.
export function setMode(mode) {
  if (mode === 'river' && !RV.built) mode = 'map';      // river.js not ready (or failed): stay on the map
  if (mode === 'mycelium' && !MY.built) mode = 'map';
  if (mode === 'galaxy' && !GY.built) mode = 'map';
  if (S.mode === mode) return;
  if (S.baseOn >= 0) setBase(-1);
  if (S.mode === 'river') river('ride', false);
  closeCard(); S.mode = mode;
  const water = mode === 'river', fungi = mode === 'mycelium', space = mode === 'galaxy';
  scene.fog = water ? RV.m.riverFog ?? null : null;   // the mycelium and the galaxy have no fog
  controls.minDistance = water || fungi || space ? 1.5 : 6; controls.maxDistance = water ? 340 : fungi ? 500 : space ? 1100 : 420;
  if (water || fungi || space) controls.autoRotate = false;
  river('setRiverVisible', water); myc('setMyceliumVisible', fungi); gal('setGalaxyVisible', space);
  for (const m of ['map', 'river', 'mycelium', 'galaxy']) document.body.classList.toggle('mode-' + m, m === mode);
  refreshGlow(); syncRide(); syncTabs();
}
document.body.classList.add('mode-map');
export function setView(name, ms) {
  if (name === 'loftwork') name = 'loftwork-river';   // the Loftwork forest is gone; old links and voice land on the river
  if (name === 'fabcafe-river' || name === 'loftwork-river') { S.river = name === 'fabcafe-river' ? 'fabcafe' : 'loftwork'; name = 'river'; }
  if (name === 'river' || name === 'mycelium' || name === 'galaxy') {   // the star river (S.river picks which), the mycelium or the galaxy
    const H = name === 'river' ? RV : name === 'mycelium' ? MY : GY;
    if (!H.built) { pending = document.body.classList.contains('no-' + name) ? null : name; return; }   // flies there once built
    if (name === 'river') river('setRiver', S.river);
    setMode(name);
    const [t, e] = H.m.entryView(fit()); flyTo(t, e, ms); markView(name); return syncTabs();
  }
  setMode('map');
  const fx = S.D.groups[S.FAB].x, k = fit();
  const v = {
    all: [new THREE.Vector3(fx * 0.36, 25, 0), new THREE.Vector3(fx * 0.36 - 24 * k, 25 + 40 * k, 190 * k)],
    fabcafe: [new THREE.Vector3(fx, 32, 0), new THREE.Vector3(fx + 30 * k, 32 + 24 * k, 80 * k)],
  }[name];
  flyTo(v[0], v[1], ms); markView(name);
}
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
  stopWalk();
  if (b.closest('#tabs')) return setRiverWhich(b.dataset.view);   // the Loftwork / FabCafe switch picks the river
  if (S.focus >= 0) setFocus(-1, false); setView(b.dataset.view);
}));

// ---------- timeline ----------
export function setYear(v) {
  const { maxYear } = S;
  S.yearNow = v >= maxYear ? 2030 : v; U.uYear.value = S.yearNow;
  $('yearLabel').textContent = v >= maxYear ? 'All' : Math.floor(v);
  for (const s of groupLabels.concat(cityLabels)) s.visible = s.userData.t0 <= S.yearNow;
  baseLabels.forEach((s, k) => { s.visible = s.userData.t0 <= S.yearNow && (S.baseOn < 0 || S.baseOn === k); });
  for (const s of groupLabels) s.position.y = yOf(Math.min(s.userData.top, S.yearNow)) + s.userData.lift;   // labels ride the growing tip
  refreshGlow();
}
$('year').addEventListener('input', (e) => { S.playing = null; $('play').textContent = '▶'; setYear(+e.target.value); });
$('play').addEventListener('click', () => {
  if (S.playing) { S.playing = null; $('play').textContent = '▶'; return; }
  const from = +$('year').value >= S.maxYear ? Y0 : +$('year').value;
  S.playing = { t0: performance.now(), from }; $('play').textContent = '❚❚';
});

// ---------- glowing nodes with key visuals ----------
export function pickGlow() {
  const { D, items, FAB } = S;
  for (const g of glowing) { scene.remove(g.sprite); g.sprite.material.map?.dispose(); g.sprite.material.dispose(); }
  glowing.length = 0;
  const glow = S.geo.attributes.aGlow.array.fill(0);
  // Weighted shuffle: heavier pieces are more likely to show their picture, but any can.
  const key = (i) => Math.random() ** (1 / (0.15 + (items[i].w ?? 0.5)));
  const pool = items.map((it, i) => (it.k ? [i, key(i)] : null)).filter(Boolean).sort((a, b) => b[1] - a[1]).map(([i]) => i);
  const fab = pool.filter((i) => items[i].d === FAB).slice(0, GLOW_FABCAFE);
  const rest = pool.filter((i) => items[i].d !== FAB).slice(0, GLOW_COUNT - fab.length);
  for (const i of [...fab, ...rest].sort(() => Math.random() - 0.5)) {
    glow[i] = 1;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, opacity: 0 }));
    sprite.center.set(0.5, 0); sprite.position.copy(pos[i]).add(new THREE.Vector3(0, 2.6, 0)); sprite.renderOrder = 4; sprite.userData.i = i;
    scene.add(sprite); glowing.push({ i, sprite, requested: false });
  }
  S.geo.attributes.aGlow.needsUpdate = true; refreshGlow(); loadThumbsInView();
}
export function refreshGlow() { for (const g of glowing) g.sprite.visible = shown(g.i); river('refreshRiver'); myc('refreshMycelium'); gal('refreshGalaxy'); }

// Pictures load lazily: only once their piece is shown (year, filters) and on screen within reach.
const frustum = new THREE.Frustum(), viewProj = new THREE.Matrix4();
export function loadThumbsInView() {
  camera.updateMatrixWorld(); viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(viewProj);
  for (const g of glowing) {
    if (g.requested || !g.sprite.visible || !frustum.containsPoint(g.sprite.position) || camera.position.distanceTo(g.sprite.position) > 440) continue;
    g.requested = true; loadThumb(g);
  }
}
function loadThumb({ i, sprite }) {
  const { D, items, FAB } = S, img = new Image();
  img.onload = () => {   // rounded card with a border in the organism's colour
    if (!sprite.parent) return;   // a new set was picked meanwhile
    const w = img.width, h = img.height, c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.beginPath(); g.roundRect(2, 2, w - 4, h - 4, 18); g.clip(); g.drawImage(img, 0, 0, w, h);
    g.lineWidth = 4; g.strokeStyle = items[i].d === FAB ? '#D81C19' : D.groups[items[i].d].color; g.stroke();
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy(); tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
    const size = 7 + 5 * (items[i].w ?? 0.5);   // heavier pieces get a bigger picture
    sprite.material.map = tex; sprite.material.opacity = 0.95; sprite.material.needsUpdate = true; sprite.scale.set(size, size * h / w, 1);
  };
  img.src = `thumbs/${items[i].k}.jpg`;
}

// ---------- Walk ----------
// Autoplay: when a search, base or domain narrows the map it walks through those pieces, heaviest
// first; otherwise through the glowing pictures, picking a fresh set after each round.
let walking = null, walkAt = 0;
const narrowed = () => !!$('search').value.trim() || S.baseOn >= 0 || S.focus >= 0;
function walkList() {
  if (!narrowed()) { const g = glowing.filter((g) => shownHere(g.i)).map((g) => g.i); if (g.length || S.mode === 'map') return g; }
  const out = []; for (let i = 0; i < S.N; i++) if (shownHere(i) && (S.focus < 0 || S.items[i].d === S.focus)) out.push(i);
  return narrowed() ? out.sort((a, b) => (S.items[b].w ?? 0) - (S.items[a].w ?? 0)).slice(0, 40)
    : out.sort(() => Math.random() - 0.5).slice(0, 20);   // on the river / in the mycelium: a random stroll
}
export function syncWalk() {
  document.querySelectorAll('.walkBtn').forEach((b) => { b.setAttribute('aria-pressed', String(!!walking)); b.textContent = walking ? 'Walking ❚❚' : 'Walk ▸'; });
}
export function stopWalk() { if (walking) { clearInterval(walking); walking = null; syncWalk(); } }
function walkNext() {
  let list = walkList();
  if (walkAt >= list.length) { walkAt = 0; if (!narrowed()) { if (S.mode === 'map') pickGlow(); list = walkList(); } }
  if (!list.length) return stopWalk();
  select(list[walkAt++], true);
}
function startWalk() {
  if (!S.items || !walkList().length) return;
  if (S.mode === 'river') river('ride', false);
  walkAt = 0; controls.autoRotate = !calm && S.mode === 'map'; walkNext();
  walking = setInterval(walkNext, 6500); syncWalk();
}
document.addEventListener('click', (e) => { if (e.target.closest('.walkBtn')) walking ? stopWalk() : startWalk(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeCard(); stopWalk(); } });

// ---------- card ----------
// Three ways two pieces relate, strongest first: one page links to the other (or is its
// sub-page); they were for the same client; the same Loftwork people worked on both.
// Each list is shown up to the current year, heaviest first.
function relationsOf(i) {
  const { items } = S;
  const it = items[i], seen = new Set([i]), live = (j) => !seen.has(j) && items[j].f <= S.yearNow;
  const take = (list) => { const out = list.filter(live); out.forEach((j) => seen.add(j)); return out; };
  const byW = (a, b) => (items[b].w ?? 0) - (items[a].w ?? 0);
  const linked = take([...neighbours[i]].sort(byW));
  const client = it.ci != null ? take([...byClient[it.ci]].sort(byW)) : [];
  const shared = new Map();
  for (const p of it.p || []) for (const j of byPerson[p]) shared.set(j, (shared.get(j) || 0) + 1);
  const people = take([...shared.keys()].sort((a, b) => shared.get(b) - shared.get(a) || byW(a, b))).slice(0, 12);
  return { linked, client, people };
}
const personName = (slug) => slug.split(/[_-]/).map((s) => s[0].toUpperCase() + s.slice(1)).join(' ');
function weightText(it) {
  const top = Math.max(1, Math.round((1 - (it.w ?? 0.5)) * 100));
  const [cited, langs, parts, people] = it.h || [0, 1, 0, 0];
  const why = [cited && `cited by ${cited} page${cited > 1 ? 's' : ''}`, langs > 1 && `translated (${langCodes(it)})`,
    parts && `${parts} sub-page${parts > 1 ? 's' : ''}`, people && `${people} people credited`].filter(Boolean);
  return `Weight: top ${top}%` + (why.length ? ' · ' + why.join(' · ') : '');
}

export function select(i, fly) {
  const { D, items, FAB } = S;
  if (S.mode === 'river' && at()[i] && (S.items[i].d === S.FAB) !== (S.river === 'fabcafe')) setRiverWhich(S.items[i].d === S.FAB ? 'fabcafe' : 'loftwork', false);
  if ((S.mode === 'river' || S.mode === 'mycelium' || S.mode === 'galaxy') && !at()[i]) { setMode('map'); markView(null); }   // not on the river / in the mycelium
  S.selected = i; const it = items[i], card = $('card'), pos = at();
  if (hiLines) { scene.remove(hiLines); hiLines.geometry.dispose(); hiLines = null; }
  const rel = relationsOf(i), all = [...rel.linked, ...rel.client, ...rel.people].filter((j) => pos[j]);
  if (all.length && S.mode !== 'river') {   // on the river, river.js lights its own link threads (guide.js)
    const s = new Segments(), w = new THREE.Color('#ffffff');
    for (const j of all) s.curve(pos[i], pos[j], w, new THREE.Color(colorOf(items[j])), 0, -2, pos[i].distanceTo(pos[j]) * 0.12, 12);
    hiLines = s.mesh(0.8); hiLines.renderOrder = 3;
  }
  S.ring.position.copy(pos[i]); S.ring.visible = true; S.ring.scale.setScalar(S.mode === 'river' ? 1.1 : S.mode === 'mycelium' || S.mode === 'galaxy' ? 1.2 : 1);

  card.replaceChildren();
  const src = it.k ? `thumbs/${it.k}.jpg` : it.i ? D.img + it.i : null;
  if (src) { const img = el('img'); img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer'; img.onerror = () => img.remove(); img.src = src; card.append(img); }
  const close = el('button', null, '✕'); close.id = 'close'; close.setAttribute('aria-label', 'Close'); close.addEventListener('click', closeCard);
  const body = el('div', 'body'), where = el('div', 'where'), dot = el('span', 'dot');
  dot.style.background = it.d === FAB ? 'var(--fab)' : D.groups[it.d].color; where.append(dot, el('span', null, metaOf(it)));
  body.append(where, el('h3', null, it.n || it.s));
  const tagNames = (it.g || []).map((s) => D.tags[s]).filter(Boolean);
  if (it.d === FAB && it.dd < FAB - 1) tagNames.unshift(D.groups[it.dd].en);
  if (it.d2 != null) tagNames.unshift('also ' + D.groups[it.d2].en);
  if (tagNames.length) { const tags = el('div', 'tags'); tagNames.slice(0, 6).forEach((t) => tags.append(el('span', null, t))); body.append(tags); }
  body.append(el('div', 'weight', weightText(it)));
  for (const k of it.b || []) {
    const b = D.bases[k], row = el('div', 'base'), btn = el('button', null, b.en);
    btn.addEventListener('click', () => setBase(S.baseOn === k ? -1 : k));
    row.append(el('span', null, b.start === i ? 'Where this base started:' : 'Grew from:'), btn, el('span', null, `${b.members.length} pieces`));
    body.append(row);
  }
  if (it.p) body.append(el('div', 'people', 'People · ' + it.p.map((p) => personName(D.people[p])).join(', ')));
  const a = el('a', 'open', 'Open on loftwork.com ↗'); a.href = urlOf(it); a.target = '_blank'; a.rel = 'noopener'; body.append(a);
  const grew = (it.b || []).filter((k) => D.bases[k].start === i).flatMap((k) =>
    [[`Grew from this · ${D.bases[k].en}`, D.bases[k].members.filter((j) => j !== i && items[j].f <= S.yearNow && S.geo.attributes.aDim.array[j])]]);
  for (const [title, list] of [...grew, ['Linked from or to this page', rel.linked], [`Same client · ${it.c || ''}`, rel.client], ['Same people', rel.people]]) {
    if (!list.length) continue;
    const box = el('div', 'links'); box.append(el('h2', null, `${title} · ${list.length}`)); box.firstChild.style.marginTop = '0';
    for (const j of list.slice(0, title.startsWith('Grew') ? 12 : 6)) {
      const b = el('button'), d = el('span', 'dot'); d.style.background = colorOf(items[j]);
      b.append(d, el('span', null, `${items[j].n || items[j].s} `), el('small', null, items[j].y || ''));
      b.addEventListener('click', () => select(j, true)); box.append(b);
    }
    body.append(box);
  }
  card.append(close, body); card.style.display = 'block'; card.scrollTop = 0;
  for (const f of cardHooks) { try { f(i, body); } catch (e) { console.error('card hook failed:', e); } }
  for (const f of selectHooks) { try { f(i); } catch (e) { console.error('select hook failed:', e); } }
  if (fly && S.mode === 'river') { river('ride', false); const [t, e] = RV.m.pieceView(i, camera.position, fit()); flyTo(t, e, 1800); }
  else if (fly && S.mode === 'galaxy') { const [t, e] = GY.m.pieceView(i, camera.position, fit()); flyTo(t, e, 1800); }
  else if (fly && S.mode === 'mycelium') { const [t, e] = MY.m.pieceView(i, camera.position, fit()); flyTo(t, e, 1800); }
  else if (fly) {
    const dir = camera.position.clone().sub(controls.target).setY(0); if (dir.lengthSq() < 1) dir.set(0, 0, 1);
    flyTo(pos[i].clone(), pos[i].clone().addScaledVector(dir.normalize(), 30 * fit()).add(new THREE.Vector3(0, 9, 0)), 1800);
  }
}

// ---------- bases ----------
// Turning a base on shows only its pieces, draws a line from where it started to each
// piece that grew from it, and opens the starting piece.
export function setBase(k) {
  if (k >= 0 && S.mode !== 'map' && !at()[S.D.bases[k].start]) { setMode('map'); markView(null); }   // a FabCafe base, or one not on the river
  const { D, items } = S, pos = at();
  S.baseOn = k;
  document.querySelectorAll('#bases button').forEach((b, j) => b.setAttribute('aria-pressed', String(j === k)));
  if (baseLines) { scene.remove(baseLines); baseLines.geometry.dispose(); baseLines = null; }
  applyFilter(); setYear(+$('year').value);
  if (k < 0) return;
  const b = D.bases[k], a = pos[b.start], s = new Segments(), w = new THREE.Color('#ffffff');
  for (const j of b.members) if (j !== b.start && pos[j] && pos[b.start]) s.curve(a, pos[j], w, new THREE.Color(colorOf(items[j])), items[j].f, -2, a.distanceTo(pos[j]) * 0.15, 14);
  baseLines = s.mesh(0.5); baseLines.renderOrder = 3;
  if (S.focus >= 0) setFocus(-1, false);
  select(b.start, false);
  // Frame the whole base: from where it started to its latest piece.
  if (!pos[b.start]) return;
  const box = new THREE.Box3().setFromPoints(b.members.map((j) => pos[j]).filter(Boolean)), mid = box.getCenter(new THREE.Vector3());
  const r = Math.max(14, box.getSize(new THREE.Vector3()).length() * 0.75);
  const dir = camera.position.clone().sub(controls.target).setY(0); if (dir.lengthSq() < 1) dir.set(0, 0, 1);
  flyTo(mid, mid.clone().addScaledVector(dir.normalize(), r * 1.6 * fit()).add(new THREE.Vector3(0, r * 0.35, 0)), 1600);
}

export function closeCard() {
  S.selected = -1; $('card').style.display = 'none'; S.ring.visible = false;
  if (hiLines) { scene.remove(hiLines); hiLines.geometry.dispose(); hiLines = null; }
}
