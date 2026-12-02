// One place where an idea, from the voice, the text field, the guide or Claude, changes the map.
// applyIdea({ mood, search, year, view, river, ride, speed, action, say }) — every key is optional
// (docs/RIVER_CONTRACT.md v2). speed is a step (+1 / -1), action 'about' | 'links' asks the guide.
import { S, $, Y0, RV } from './state.js';
import { setView, setYear, setRiverWhich, setRide, stepRideSpeed } from './ui.js';

const VIEWS = { map: 'all', all: 'all', forest: 'loftwork', loftwork: 'loftwork', river: 'river', ocean: 'river', stars: 'river',
  fabcafe: 'fabcafe', mycelium: 'mycelium', fungi: 'mycelium', galaxy: 'galaxy', universe: 'galaxy', space: 'galaxy', 'fabcafe-river': 'fabcafe-river', 'loftwork-river': 'loftwork-river' };

export function applyIdea(idea) {
  if (!idea || typeof idea !== 'object') return;
  const { mood, search, year, view, river, ride, speed, action, say } = idea;
  const loaded = !!S.items;
  let to = VIEWS[String(view ?? '').toLowerCase()];
  if (river === 'fabcafe' || river === 'loftwork') {
    if (!to || to === 'river') { to = null; if (loaded) setRiverWhich(river); }
    else S.river = river;
  }
  const off = (to === 'mycelium' && document.body.classList.contains('no-mycelium')) || (/river/.test(to || '') && document.body.classList.contains('no-river'));
  if (off) return narrate(to === 'mycelium' ? 'The mycelium view is unavailable here.' : 'The star river is unavailable here.');
  if (loaded && to) setView(to);
  if (mood && typeof mood === 'object') {
    // A mood reshapes the star river, so show it — unless the idea explicitly asked for somewhere else.
    if (loaded && S.mode !== 'river' && !to && !river) setView('river');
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
  if (loaded && Number.isFinite(speed) && speed) stepRideSpeed(Math.sign(speed));
  if (loaded && typeof ride === 'boolean') {
    if (ride && !RV.built) narrate('The star river is still loading…');
    else setRide(ride);
  }
  const line = typeof say === 'string' && say.trim() ? say : mood?.narration;
  if (typeof line === 'string' && line.trim()) narrate(line.trim());
  if (loaded && (action === 'about' || action === 'links'))
    import('./guide.js').then((g) => (action === 'about' ? g.tellAbout() : g.tellLinks())).catch(() => narrate('The guide is unavailable.'));
}

// ---------- speech out (off by default; guide.js wires the 🔊 button) ----------
export const speech = { on: false };
import { RT } from './runtime.js';
const isJa = (s) => /[぀-ヿ㐀-鿿]/.test(s);
export function speak(text) {
  if (!speech.on || !text) return;
  if (RT.tts) { RT.tts.speak(text).catch(() => {}); return; }   // an Artifact: a Claude voice
  const synth = window.speechSynthesis;
  if (!synth) return;
  try {
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text), lang = isJa(text) ? 'ja' : 'en';
    u.lang = lang === 'ja' ? 'ja-JP' : 'en-US'; u.rate = 1; u.pitch = 1;
    const v = synth.getVoices().find((x) => x.lang?.toLowerCase().startsWith(lang));
    if (v) u.voice = v;
    synth.speak(u);
  } catch (e) { console.error('Speech failed:', e); }
}

// The narration line above the timeline fades in, stays a while, then fades out.
let fadeTimer = 0, clearTimer = 0;
export function narrate(text, { voice = true } = {}) {
  const n = $('narration'); if (!n) return;
  clearTimeout(fadeTimer); clearTimeout(clearTimer);
  n.classList.remove('out', 'in'); void n.offsetWidth;   // restart the fade-in
  n.textContent = text; n.title = text; n.classList.add('in');
  if (voice) speak(text);
  const ms = Math.min(16000, 4000 + text.length * 70);   // longer lines stay longer
  fadeTimer = setTimeout(() => {
    n.classList.add('out');
    clearTimer = setTimeout(() => { if (n.classList.contains('out')) { n.textContent = ''; n.title = ''; n.classList.remove('out', 'in'); } }, 700);
  }, ms);
}
