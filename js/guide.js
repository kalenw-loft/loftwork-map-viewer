// The guide: talks you down the star river. When the rider passes a piece (river.js onPass) it opens the
// piece's card without flying, lights its link threads, and says one line about it: built from the data
// straight away, and — with a Claude key and "Claude talks" on — replaced by a Claude-written sentence that
// links it to the pieces passed before (claude.js askAbout). Also answers "tell me about this" and
// "what's it linked to" (idea.js action). Loaded lazily by main.js; a failure here only mutes the guide.
import { S, $, RV, TYPE_ONE, neighbours, byPerson, byClient, onThisRiver } from './state.js';
import { select } from './ui.js';
import { narrate, speech, speak } from './idea.js';
import { askAbout, canAsk, viaRuntime } from './claude.js';
import { ready, RT } from './runtime.js';

const RECENT = 5;
const SHOW_MS = 2500;       // onPass fires 2–3× a second: show at most one piece per window, the heaviest
const CLAUDE_GAP_MS = 8000; // and ask Claude at most this often
const recent = [];          // the last pieces passed, oldest first
let current = -1;           // the piece the rider is passing now
let inFlight = null;        // { i, abort } while a Claude line is on its way
let talk = true;            // "Claude talks" (only matters with a key)
let lastShow = 0, lastAsk = 0, windowBuf = [], windowTimer = 0;

const isJa = (s) => /[぀-ヿ㐀-鿿]/.test(s);
const short = (s, n = 42) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const titleOf = (i) => S.items[i].n || S.items[i].s;
const whereOf = (it) => (it.d === S.FAB ? `FabCafe ${S.D.cities[it.fc]?.en ?? ''}`.trim() : S.D.groups[it.d].en);
const tagNames = (it) => (it.g || []).map((g) => S.D.tags[g]).filter(Boolean);

// Everything piece i is linked to, by kind, as far as the timeline shows.
export function linksOf(i) {
  const { items } = S, it = items[i], live = (j) => j !== i && items[j].f <= S.yearNow;
  const related = [...new Set(neighbours[i] || [])].filter(live);
  const client = it.ci != null ? (byClient[it.ci] || []).filter(live) : [];
  const shared = new Map();
  for (const p of it.p || []) for (const j of byPerson[p] || []) if (live(j)) shared.set(j, (shared.get(j) || 0) + 1);
  const people = [...shared.keys()].sort((a, b) => shared.get(b) - shared.get(a) || (items[b].w ?? 0) - (items[a].w ?? 0));
  const tagSet = new Set(it.g || []), tags = [];
  if (tagSet.size) for (let j = 0; j < S.N; j++) if (live(j) && items[j].g?.some((g) => tagSet.has(g))) tags.push(j);
  return { related, client, people, shared, tags };
}

// "2015 · FabCafe Tokyo — Website renewal. Linked: 3 with the same client, 2 people in common with ‘…’"
// threads: river.js's [{ i, kind }] when it drew them; their counts are what the line reports.
export function dataLine(i, L = linksOf(i), threads = null) {
  const it = S.items[i], ja = isJa(titleOf(i));
  const head = `${it.y ?? Math.floor(it.f)} · ${whereOf(it)} — ${short(titleOf(i), 60)}`;
  const earlier = recent.filter((j) => j !== i);
  if (threads) {   // count what is actually lit
    const by = (k) => threads.filter((t) => t.kind === k).map((t) => t.i);
    L = { ...L, related: by('related'), client: by('client'), tags: by('tags'), people: by('people').sort((a, b) => (L.shared.get(b) || 0) - (L.shared.get(a) || 0)) };
  }
  const bits = [];
  // Links to what the rider has just passed come first: that's the thread of the ride.
  const back = earlier.slice().reverse().find((j) => L.client.includes(j) || L.shared.has(j) || L.related.includes(j));
  if (back != null) {
    const how = L.related.includes(back) ? (ja ? 'ページがつながる' : 'links to') : L.client.includes(back) ? (ja ? '同じクライアント' : 'same client as')
      : (ja ? `${L.shared.get(back)}人が共通` : `${L.shared.get(back)} ${L.shared.get(back) > 1 ? 'people' : 'person'} in common with`);
    bits.push(ja ? `さっきの「${short(titleOf(back), 28)}」と${how}` : `${how} ‘${short(titleOf(back), 32)}’ you just passed`);
  }
  if (L.related.length) bits.push(ja ? `リンク ${L.related.length}件` : `${L.related.length} linked page${L.related.length > 1 ? 's' : ''}`);
  if (L.client.length) bits.push(ja ? `同じクライアント ${L.client.length}件` : `${L.client.length} with the same client`);
  if (L.people.length && back == null) {
    const j = L.people[0], n = L.shared.get(j);
    bits.push(ja ? `「${short(titleOf(j), 28)}」と${n}人が共通` : `${n} ${n > 1 ? 'people' : 'person'} in common with ‘${short(titleOf(j), 32)}’`);
  }
  if (!bits.length && L.tags.length) bits.push(ja ? `同じテーマ ${L.tags.length}件` : `${L.tags.length} sharing a theme`);
  const end = /[.。!?！？…]$/.test(head) ? '' : '.';
  return bits.length ? `${head}${end} ${ja ? 'つながり' : 'Linked'}: ${bits.join(', ')}` : `${head}${end}`;
}

// What Claude gets to see about a piece (titles may be Japanese, that's fine).
const brief = (i) => { const it = S.items[i]; return { title: titleOf(i), year: it.y ?? Math.floor(it.f), where: `${whereOf(it)} · ${TYPE_ONE[it.t]}`, client: it.c, tags: tagNames(it).slice(0, 5) }; };
function linkBrief(L) {
  const k = (list) => ({ count: list.length, titles: list.slice(0, 3).map((j) => short(titleOf(j), 50)) });
  return { 'linked pages': k(L.related), 'with the same client': k(L.client), 'with people in common': k(L.people), 'sharing a theme': { count: L.tags.length } };
}

// Lights the threads; returns river.js's [{ i, kind }] (or null when it can't).
function lightThreads(i) {
  if (!RV.built || S.mode !== 'river') return null;
  try { const r = RV.m.linkThreads?.(i, { related: true, people: true, client: true, tags: true }); return Array.isArray(r) ? r : null; }
  catch (e) { console.error('linkThreads failed:', e); return null; }
}
const kindCounts = (threads) => threads.reduce((c, { kind }) => ((c[kind] = (c[kind] || 0) + 1), c), {});

// One Claude line at a time; dropped if the rider has moved on by the time it arrives.
function claudeLine(i, L, { force = false } = {}) {
  if (!canAsk() || (!talk && !force)) return false;
  if (inFlight) { if (!force) return false; inFlight.abort.abort(); }
  if (!force && performance.now() - lastAsk < CLAUDE_GAP_MS) return false;
  lastAsk = performance.now();
  const abort = new AbortController(), job = { i, abort }; inFlight = job;
  askAbout(brief(i), recent.filter((j) => j !== i).map(brief), linkBrief(L), { signal: abort.signal })
    .then((text) => { if (text && (current === i || force) && S.selected === i) narrate(text); })
    .finally(() => { if (inFlight === job) inFlight = null; });
  return true;
}

// Passes are gathered per window; the heaviest one is shown.
function onPass(i) {
  if (S.mode !== 'river' || !S.items?.[i] || i === current) return;
  windowBuf.push(i);
  const wait = SHOW_MS - (performance.now() - lastShow);
  if (wait <= 0) flush();
  else if (!windowTimer) windowTimer = setTimeout(flush, wait);
}
function flush() {
  clearTimeout(windowTimer); windowTimer = 0;
  const buf = windowBuf.filter((j) => S.items[j] && onThisRiver(j)); windowBuf = [];
  if (S.mode !== 'river' || !buf.length) return;
  show(buf.reduce((a, b) => ((S.items[b].w ?? 0) > (S.items[a].w ?? 0) ? b : a)));
}
function show(i) {
  lastShow = performance.now();
  if (recent.length && !onThisRiver(recent[recent.length - 1])) recent.length = 0;   // a new river: a new thread
  current = i;
  const k = recent.indexOf(i); if (k >= 0) recent.splice(k, 1);
  select(i, false);
  const threads = lightThreads(i), L = linksOf(i);
  narrate(dataLine(i, L, threads));
  recent.push(i); while (recent.length > RECENT) recent.shift();
  claudeLine(i, L);
}

// The piece just passed, if it is still on the river being shown.
const passing = () => (current >= 0 && S.mode === 'river' && onThisRiver(current) ? current : -1);

// "tell me about this": the selected piece (or the one just passed).
export function tellAbout() {
  const i = S.selected >= 0 ? S.selected : passing();
  if (i < 0) return narrate(S.mode === 'river' ? 'Ride, or pick a star, and ask again.' : 'Pick a piece first, then ask again.');
  const L = linksOf(i);
  narrate(dataLine(i, L));
  claudeLine(i, L, { force: true });
}

// "what's it linked to": light the threads and count them.
export function tellLinks() {
  const i = S.selected >= 0 ? S.selected : passing();
  if (i < 0) return narrate('Pick a piece first, then ask what it links to.');
  const threads = lightThreads(i), L = linksOf(i), ja = isJa(titleOf(i));
  if (threads) {   // what river.js actually drew
    const c = kindCounts(threads), names = ja ? { related: 'リンク', client: '同じクライアント', people: '同じ人', tags: '同じテーマ' }
      : { related: 'linked pages', client: 'same client', people: 'same people', tags: 'sharing a theme' };
    const list = Object.keys(names).filter((k) => c[k]).map((k) => (ja ? `${names[k]} ${c[k]}件` : `${c[k]} ${names[k]}`));
    return narrate(`${short(titleOf(i), 40)} — ${list.length ? list.join(' · ') : (ja ? 'この川にはつながりがありません' : 'nothing linked on this river')}`);
  }
  const parts = ja
    ? [`リンク ${L.related.length}件`, `同じクライアント ${L.client.length}件`, `同じ人 ${L.people.length}件`, `同じテーマ ${L.tags.length}件`]
    : [`${L.related.length} linked pages`, `${L.client.length} same client`, `${L.people.length} by the same people`, `${L.tags.length} sharing a theme`];
  narrate(`${short(titleOf(i), 40)} — ${parts.join(' · ')}`);
}

// ---------- the menu toggles ----------
const speakBtn = $('speakBtn'), talkBtn = $('talkBtn');
if (speakBtn) {
  if (!window.speechSynthesis) speakBtn.hidden = true;
  speakBtn.addEventListener('click', () => {
    speech.on = !speech.on; speakBtn.setAttribute('aria-pressed', String(speech.on));
    if (!speech.on) { window.speechSynthesis?.cancel(); RT.tts?.stop?.(); } else speak($('narration')?.textContent || 'Speaking.');
  });
}
talkBtn?.addEventListener('click', () => {
  talk = !talk; talkBtn.setAttribute('aria-pressed', String(talk));
  if (!talk && inFlight) { inFlight.abort.abort(); inFlight = null; }
  narrate(talk ? (canAsk() ? 'Claude will talk as you ride.' : 'Claude talks once you add a key (🔑).') : 'Only the data lines now.', { voice: false });
});
// In an Artifact every Claude line spends the viewer's own usage, so riding starts quiet until they turn talk on.
ready.then(() => { if (viaRuntime() && talk) { talk = false; talkBtn?.setAttribute('aria-pressed', 'false'); }
});

// Hook into river.js once it is built (it loads lazily and may fail; then the guide just stays quiet).
(function hook(tries = 0) {
  if (RV.built) {
    try { RV.m.onPass?.(onPass); } catch (e) { console.error('onPass failed:', e); }
    return;
  }
  if (document.body.classList.contains('no-river') || tries > 400) return;
  setTimeout(() => hook(tries + 1), 250);
})();

window.__guide = { linksOf, dataLine, tellAbout, tellLinks, get recent() { return recent.slice(); } };
