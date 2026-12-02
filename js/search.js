// Search, a base and an idea's constellation decide which dots are on (aDim). The search bar is also where whole
// ideas are typed: a few words filter as you type; a sentence waits for Enter (voice.js) to find cases for it.
export const isLiveSearch = (q) => !!q && (/[぀-鿿]/.test(q) ? q.replace(/\s/g, '').length <= 10 : q.length <= 32 && q.split(/\s+/).length <= 3);
import { S, $, el } from './state.js';
import { refreshGlow, closeCard, syncWalk, loadThumbsInView } from './ui.js';

export function applyFilter() {
  const { items, D } = S;
  const raw = $('search').value.trim(), live = isLiveSearch(raw), q = live ? raw.toLowerCase() : '', dim = S.geo.attributes.aDim.array; let n = 0;
  items.forEach((it, i) => {
    const hit = ((it.lg ?? 1) & 1) && (S.baseOn < 0 || (it.b || []).includes(S.baseOn)) &&
      (S.ideaSet ? S.ideaSet.has(i)   // an idea's constellation (constellation.js) lights only its pieces
        : !q || [it.n, it.s, it.c, ...(it.g || []).map((s) => D.tags[s])].join(' ').toLowerCase().includes(q));
    dim[i] = hit ? 1 : 0; n += hit;
  });
  S.geo.attributes.aDim.needsUpdate = true; refreshGlow(); loadThumbsInView();
  if (S.selected >= 0 && !dim[S.selected]) closeCard();
  const found = $('found'); found.replaceChildren();
  if (raw && !live && !S.ideaSet) found.append(el('span', null, 'Press Enter or 💡 to find cases for this idea'));
  if (q && !S.ideaSet) {   // the count, and a Walk button that steps through the matches (also in presentation mode)
    found.append(el('span', null, `${n.toLocaleString()} match${n === 1 ? '' : 'es'}`));
    if (n) { const walk = el('button', 'walkBtn'); walk.title = 'Walk through the matches, heaviest first'; found.append(walk); syncWalk(); }
  }
}
$('search').addEventListener('input', applyFilter);

