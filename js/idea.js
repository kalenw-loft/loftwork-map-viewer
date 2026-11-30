// One place where an idea, from the voice, the idea bar or Claude, changes the map.
// applyIdea({ mood, search, year, view, say }) — every key is optional (docs/RIVER_CONTRACT.md).
import { S, $, Y0, RV } from './state.js';
import { setView, setYear, stopWalk } from './ui.js';

const VIEWS = { map: 'all', all: 'all', forest: 'loftwork', loftwork: 'loftwork', river: 'river', ocean: 'river', fabcafe: 'fabcafe' };

export function applyIdea(idea) {
  if (!idea || typeof idea !== 'object') return;
  const { mood, search, year, view, say } = idea;
  const loaded = !!S.items;
  const to = VIEWS[String(view ?? '').toLowerCase()];

  if (loaded && to) { stopWalk(); setView(to); }
  if (mood && typeof mood === 'object') {
    // A mood reshapes the water, so show the water — unless the idea explicitly asked for somewhere else.
    if (loaded && S.mode !== 'river' && (!to || to === 'river')) { stopWalk(); setView('river'); }
    try { RV.m?.setMood?.(mood); } catch (e) { console.error('setMood failed:', e); }
  }
  if (loaded && year != null && year !== '' && isFinite(+year)) {
    const y = Math.min(Math.max(Math.round(+year), Y0), S.maxYear), slider = $('year');
    S.playing = null; $('play').textContent = '▶';
    slider.value = y; setYear(+slider.value);
  }
  if (typeof search === 'string') {
    const box = $('search');
    box.value = search.trim();
    box.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const line = typeof say === 'string' && say.trim() ? say : mood?.narration;
  if (typeof line === 'string' && line.trim()) narrate(line.trim());
}

// The narration line under the idea bar fades in, stays a while, then fades out.
let fadeTimer = 0, clearTimer = 0;
export function narrate(text) {
  const n = $('narration'); if (!n) return;
  clearTimeout(fadeTimer); clearTimeout(clearTimer);
  n.classList.remove('out', 'in'); void n.offsetWidth;   // restart the fade-in
  n.textContent = text; n.title = text; n.classList.add('in');
  const ms = Math.min(14000, 4000 + text.length * 70);   // longer lines stay longer
  fadeTimer = setTimeout(() => {
    n.classList.add('out');
    clearTimer = setTimeout(() => { if (n.classList.contains('out')) { n.textContent = ''; n.title = ''; n.classList.remove('out', 'in'); } }, 700);
  }, ms);
}
