// Names on the stars. In the star river, the galaxy and the mycelium the pieces are fine points, so a few of
// them carry a small label (title, year) chosen for being near and heavy, kept apart so they never pile up.
// Close by, a piece with a picture shows it as a small card. The idea's pieces come first, and pieces already
// on the trail are marked. Click a label to open the piece. Plain DOM over the canvas, repositioned each frame;
// the choice of which pieces to label is remade a few times a second. Loaded lazily by main.js.
import * as THREE from 'three';
import { S, el, at, shownHere, colorOf, metaOf } from './state.js';
import { camera } from './scene.js';
import { select } from './ui.js';
import { inArtifact } from './runtime.js';

const layer = el('div'); layer.id = 'plabels'; layer.setAttribute('aria-hidden', 'true');
document.body.append(layer);
const v = new THREE.Vector3();
const MODES = new Set(['river', 'galaxy', 'mycelium']);
const NEAR = { river: 22, galaxy: 30, mycelium: 20 };      // closer than this (world units): show the picture
const REACH = { river: 150, galaxy: 420, mycelium: 160 };  // further than this: no label at all
let shown = new Map();   // i → { node, card }
let pickedAt = 0;

const budget = () => (innerWidth <= 760 ? 4 : innerWidth >= 1600 ? 10 : 7);
const visited = () => new Set((window.__constellation?.trail || []).map((x) => x.i));

function screenOf(i, pos) {
  v.copy(pos[i]).project(camera);
  if (v.z > 1 || v.z < -1) return null;
  const x = (v.x + 1) * innerWidth / 2, y = (1 - v.y) * innerHeight / 2;
  return x < 8 || y < 8 || x > innerWidth - 8 || y > innerHeight - 8 ? null : { x, y };
}

// Where a label of size w × h sits beside its point: to the right, or flipped left near the right edge.
const place = (p, w, h) => ({ x: p.x + 10 + w > innerWidth - 8 ? p.x - 10 - w : p.x + 10, y: Math.min(Math.max(8, p.y - h / 2), innerHeight - 8 - h), w, h });
const hits = (a, b, m = 6) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;
const SIZE = () => (innerWidth >= 1600 ? { lw: 240, lh: 66, cw: 210, ch: 176 } : innerWidth <= 760 ? { lw: 150, lh: 60, cw: 132, ch: 128 } : { lw: 190, lh: 60, cw: 168, ch: 148 });
const hasPicture = (it) => !!(it.k || (!inArtifact && it.i));
function obstacles() {   // the panels on screen: labels never sit under them
  return ['bar', 'side', 'master', 'time', 'tabs', 'card', 'narration'].map((id) => document.getElementById(id)?.getBoundingClientRect())
    .filter((r) => r && r.width && r.height).map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height }));
}

function pick() {
  const pos = at(), mode = S.mode, idea = S.ideaSet, seen = visited(), list = [];
  for (let i = 0; i < S.N; i++) {
    if (!pos[i] || !shownHere(i)) continue;
    const d = camera.position.distanceTo(pos[i]), w = S.items[i].w ?? 0.5;
    if (d > REACH[mode] && !idea?.has(i) && !(w >= 0.86 && d < REACH[mode] * 2.6)) continue;   // from far out, only the heaviest
    const p = screenOf(i, pos); if (!p) continue;
    // Near and heavy first; the idea's pieces far ahead; a little help for pieces already visited.
    const score = (0.3 + w * w) / Math.max(4, d) * (idea?.has(i) ? 40 : 1) * (seen.has(i) ? 1.5 : 1);
    list.push({ i, d, p, score });
  }
  list.sort((a, b) => b.score - a.score);
  const out = [], taken = obstacles(), Z = SIZE();
  let cards = 0, far = 0;
  const farMax = innerWidth <= 760 ? 2 : 3;   // from far out a few names, so the shape still reads
  for (const c of list) {
    if (c.i === S.selected) continue;   // its card already says it all
    const isFar = c.d > REACH[mode] && !idea?.has(c.i);
    if (isFar && far >= farMax) continue;
    const card = cards < 2 && c.d < NEAR[mode] && hasPicture(S.items[c.i]);
    const r = place(c.p, card ? Z.cw : Z.lw, card ? Z.ch : Z.lh);
    if (taken.some((t) => hits(r, t))) continue;
    taken.push(r, { x: c.p.x - 4, y: c.p.y - 4, w: 8, h: 8 });   // and never cover another labelled point
    c.card = card; if (card) cards++; if (isFar) far++;
    out.push(c); if (out.length >= budget()) break;
  }
  return out;
}

function make(i, card) {
  const it = S.items[i], seen = visited().has(i), node = el('button', 'plabel');
  node.style.setProperty('--c', colorOf(it));
  if (S.ideaSet?.has(i)) node.classList.add('idea');
  if (seen) node.classList.add('seen');
  if (card) {
    node.classList.add('card');
    const img = el('img'); img.alt = ''; img.referrerPolicy = 'no-referrer'; img.onerror = () => img.remove();
    img.src = it.k ? `thumbs/${it.k}.jpg` : S.D.img + it.i;   // an Artifact cannot load loftwork.com images (hasPicture)
    node.append(img);
  }
  const t = it.n || it.s;
  node.append(el('span', 't', t.length > 34 ? t.slice(0, 33).trimEnd() + '…' : t), el('span', 'y', `${it.y ?? ''}${seen ? ' · visited' : ''}`));
  node.title = `${t}\n${metaOf(it)}`;
  node.tabIndex = -1;
  node.addEventListener('click', (e) => { e.stopPropagation(); select(i, true); });
  layer.append(node);
  return { node, card };
}

function frame(now) {
  requestAnimationFrame(frame);
  const on = MODES.has(S.mode) && S.items && !document.body.classList.contains('results-open');
  layer.hidden = !on;
  if (!on) { if (shown.size) { layer.replaceChildren(); shown = new Map(); } return; }
  const pos = at();
  if (now - pickedAt > 280) {
    pickedAt = now;
    const want = pick(), keep = new Map();
    for (const c of want) {
      const had = shown.get(c.i);
      if (had && had.card === c.card) { keep.set(c.i, had); shown.delete(c.i); }
      else { if (had) { had.node.remove(); shown.delete(c.i); } keep.set(c.i, make(c.i, c.card)); }
    }
    for (const { node } of shown.values()) node.remove();
    shown = keep;
  }
  const Z = SIZE();
  for (const [i, { node, card }] of shown) {
    const p = pos[i] && screenOf(i, pos);
    if (!p) { node.style.visibility = 'hidden'; continue; }
    const r = place(p, card ? Z.cw : node.offsetWidth || Z.lw, card ? node.offsetHeight || Z.ch : node.offsetHeight || Z.lh);
    node.style.visibility = '';
    node.style.transform = `translate(${Math.round(r.x)}px, ${Math.round(r.y)}px)`;
  }
}
requestAnimationFrame(frame);
