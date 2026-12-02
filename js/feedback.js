// What the team teaches the map: a keep (+1) or dismiss (-1) verdict on a piece, for the idea it came up for.
// In an Artifact the verdicts are shared by everyone the page is shared with: each person writes one document,
// feedback/<their id>, holding their own verdicts, and everyone reads them all. Elsewhere they stay in this
// browser (localStorage). They feed back two ways: candidates() ranks kept pieces up and dismissed ones down,
// more so for ideas that sound like the one they were given for, and Claude sees the team's verdicts in the
// shortlist it picks from (teamNote).
import { S } from './state.js';
import { RT, ready } from './runtime.js';

const LOCAL = 'loftwork.feedback';
const mine = {};          // key → [verdict, idea, time]: this person's verdicts
let team = new Map();     // key → [{ v, idea, mine }]: everyone's, this person's included
let me = null, ref = null, saveTimer = 0, shared = false;
const listeners = [];
export const onFeedback = (fn) => listeners.push(fn);
const changed = () => listeners.forEach((f) => { try { f(); } catch (e) { console.error(e); } });

// Field names must not hold "." or "/": the piece's type and slug, made safe.
export const keyOf = (i) => `${S.items[i].t}~${S.items[i].s.replace(/[./]/g, '|')}`;
const words = (s) => new Set(String(s || '').toLowerCase().match(/[a-z]{4,}|[一-鿿ァ-ヿー]{2,}/g) || []);
function overlap(a, b) { if (!a.size || !b.size) return 0; let n = 0; for (const w of a) if (b.has(w)) n++; return n / Math.min(a.size, b.size); }

function rebuild(docs) {
  const t = new Map();
  for (const { v, own } of docs) for (const [k, [verdict, idea]] of Object.entries(v || {})) {
    if (verdict !== 1 && verdict !== -1) continue;
    if (!t.has(k)) t.set(k, []);
    t.get(k).push({ v: verdict, idea: String(idea || '').slice(0, 80), mine: own });
  }
  team = t; changed();
}

export const verdictOf = (i) => mine[keyOf(i)]?.[0] || 0;
export const isShared = () => shared;

// Keep (+1), dismiss (-1), or the same again to take it back.
export function vote(i, v, idea) {
  const k = keyOf(i);
  if (mine[k]?.[0] === v) delete mine[k]; else mine[k] = [v, String(idea || '').slice(0, 80), Date.now()];
  rebuild(shared ? [...othersDocs, { v: mine, own: true }] : [{ v: mine, own: true }]);
  clearTimeout(saveTimer); saveTimer = setTimeout(save, 700);   // one write per burst of clicks
}
function save() {
  if (shared && ref) ref.set({ v: mine, t: Date.now() }).catch((e) => console.error('Could not save the verdicts:', e?.code || e));
  else { try { localStorage.setItem(LOCAL, JSON.stringify(mine)); } catch { /* private mode */ } }
}

// How much the team's verdicts move a piece for this idea: kept ones up, dismissed ones down, most for similar ideas.
export function bias(i, ideaText) {
  const list = team.get(keyOf(i)); if (!list) return 0;
  const w = words(ideaText);
  return list.reduce((sum, x) => sum + x.v * (x.v > 0 ? 1.5 : 2.5) * (0.4 + overlap(w, words(x.idea))), 0);
}
// One line for Claude's shortlist: "team kept 2× (for “a community lab…”), dismissed 1×".
export function teamNote(i) {
  const list = team.get(keyOf(i)); if (!list) return '';
  const up = list.filter((x) => x.v > 0), down = list.filter((x) => x.v < 0);
  const ex = (l) => (l[0]?.idea ? ` (for “${l[0].idea.slice(0, 40)}”)` : '');
  return [up.length && `team kept ${up.length}×${ex(up)}`, down.length && `team dismissed ${down.length}×${ex(down)}`].filter(Boolean).join(', ');
}
export const counts = (i) => { const l = team.get(keyOf(i)) || []; return { up: l.filter((x) => x.v > 0).length, down: l.filter((x) => x.v < 0).length }; };

let othersDocs = [];
(async function start() {
  try { Object.assign(mine, JSON.parse(localStorage.getItem(LOCAL) || '{}')); } catch { /* nothing kept */ }
  rebuild([{ v: mine, own: true }]);
  await ready;
  if (!RT.db || !RT.user) return;
  me = await RT.user.id().catch(() => null);
  if (!me) return;
  ref = RT.db.doc(`feedback/${me}`);
  shared = true;
  let first = true;
  RT.db.collection('feedback').onSnapshot((snap) => {
    othersDocs = [];
    for (const d of snap.docs) {
      if (d.id === me) {   // this person's own document: it wins over what this browser had
        if (first) { for (const k in mine) delete mine[k]; Object.assign(mine, d.data()?.v || {}); }
      } else othersDocs.push({ v: d.data()?.v, own: false });
    }
    first = false;
    rebuild([...othersDocs, { v: mine, own: true }]);
  }, (e) => { console.error('Team verdicts unavailable:', e?.code || e); shared = false; });
})();

window.__feedback = { mine, get team() { return team; }, bias, teamNote, isShared };
