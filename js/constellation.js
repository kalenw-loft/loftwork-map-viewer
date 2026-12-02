// Idea sessions and the trail (docs/VISION.md, "Leave with ideas").
//
// Idea session: a whole idea ("a community lab for a regional university"), spoken or typed, becomes a
// constellation: 5–15 real pieces from the archive, each with a one-line reason. The browser shortlists
// candidates by keywords, tags, domain and client (candidates()); with a Claude key, claude.js findCases()
// picks from that shortlist only, so nothing is invented; without one the shortlist's best matches are used.
// The pieces light up together in the current view (map, river, galaxy, mycelium) with threads between them,
// and "Walk the idea" visits them one by one while the guide reads each reason.
//
// Trail: every piece opened in this session (and the link that led from the last one), kept in sessionStorage,
// to copy or download as a short list of case-study links, or share as a URL (#trail=…).
// Loaded lazily by main.js; a failure here only turns these two features off.
import * as THREE from 'three';
import { S, $, el, at, colorOf, urlOf, metaOf, onThisRiver, RV } from './state.js';
import { scene, camera, controls, Segments, fit, flyTo } from './scene.js';
import { select, setSide, cardHooks, selectHooks } from './ui.js';
import { applyFilter } from './search.js';
import { narrate } from './idea.js';
import { findCases, canAsk, viaRuntime, describeRuntimeError } from './claude.js';
import { RT, inArtifact } from './runtime.js';
import { vote, verdictOf, bias, teamNote, counts, onFeedback, isShared } from './feedback.js';
import { linksOf } from './guide.js';

const isJa = (s) => /[぀-ヿ㐀-鿿]/.test(s);
const short = (s, n = 48) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const titleOf = (i) => S.items[i].n || S.items[i].s;
const phone = () => innerWidth <= 760;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const visible = (i) => ((S.items[i].lg ?? 1) & 1) === 1;   // the map shows the Japanese-site pieces (search.js)
const tagLabel = (slug) => slug.split(/[_-]+/).map((w, k) => (w === 'and' ? '&' : /^(r|d|ai|vr|ar|dx|ui|ux|vi|ci|i)$/.test(w) ? w.toUpperCase() : k ? w : w[0].toUpperCase() + w.slice(1))).join(' ');

// ---------- offline understanding of an idea ----------
// English stems → Loftwork tags, domains (group keys) and Japanese words that appear in titles and clients.
const LEX = [
  [['universit', 'college', 'campus', 'academ'], ['university', 'education', 'industry-academia-government_collaboration', 'research_institute'], ['learning'], ['大学', 'キャンパス', '学生']],
  [['school', 'student', 'pupil', 'kid', 'child', 'youth', 'young'], ['education'], ['learning'], ['学校', '学生', '子ども', 'こども', '若者', '高校', '中学']],
  [['educat', 'learn', 'teach', 'train', 'skill', 'talent'], ['education', 'human-resource_management'], ['learning'], ['教育', '学び', '人材', '研修']],
  [['communit', 'neighbo', 'resident', 'citizen', 'people'], ['community_management', 'co-creation_space', 'regional_issues'], [], ['コミュニティ', '住民', '市民']],
  [['lab', 'makerspace', 'fablab', 'hub', 'base'], ['co-creation_space', 'prototyping', 'r_and_d', 'research_institute'], [], ['ラボ', 'Lab', 'LAB', '研究所', '拠点', 'ファブ']],
  [['region', 'rural', 'local', 'town', 'village', 'prefect', 'province'], ['regional_issues', 'local_government', 'urban_design', 'area_development'], ['cities'], ['地域', '地方', 'まち', '町', '村', '県', '市']],
  [['city', 'cities', 'urban', 'street', 'district', 'neighbourhood'], ['urban_design', 'area_development'], ['cities'], ['都市', 'まち', '街', 'エリア']],
  [['govern', 'public', 'policy', 'municipal', 'ministry', 'civic'], ['local_government', 'industry-academia-government_collaboration'], ['public'], ['行政', '自治体', '省', '庁', '政策', '公共']],
  [['upcycl', 'recycl', 'circular', 'waste', 'reuse', 'leftover'], ['sustainability', 'material'], ['environment'], ['アップサイクル', 'リサイクル', '循環', '廃材', 'サーキュラー', '資源']],
  [['sustain', 'climate', 'carbon', 'green', 'environment', 'ecolog'], ['sustainability', 'biodiversity', 'energy'], ['environment'], ['サステナ', '環境', '脱炭素', '気候']],
  [['material', 'textile', 'fabric', 'wood', 'timber', 'paper', 'clay'], ['material'], ['environment', 'industry'], ['素材', 'マテリアル', '木', '紙', '繊維', 'テキスタイル']],
  [['maker', 'craft', 'artisan', 'manufactur', 'factory', 'workshop', 'fabricat', 'make'], ['maker_and_manufacturer', 'prototyping', 'workshop'], ['industry'], ['ものづくり', '製造', '職人', '工芸', '工場', 'ワークショップ']],
  [['prototyp', 'product', 'hardware', 'device'], ['prototyping', 'product_design'], ['industry'], ['プロトタイプ', 'プロダクト', '試作']],
  [['food', 'agri', 'farm', 'kitchen', 'restaurant', 'sake', 'tea'], ['food_and_agriculture'], [], ['食', '農', '料理', 'フード', '酒', '茶']],
  [['health', 'medic', 'care', 'hospital', 'wellbeing', 'well-being', 'elder', 'aging', 'ageing'], ['medical_care', 'well-being'], ['wellbeing'], ['医療', '健康', 'ヘルスケア', 'ウェルビーイング', '介護', '病院']],
  [['art', 'artist', 'creative', 'music', 'culture', 'museum'], ['art_and_technology', 'art-thinking', 'exhibition'], ['culture'], ['アート', '芸術', '文化', 'ミュージアム', '美術']],
  [['office', 'workplace', 'workspace', 'organi', 'team', 'employee', 'hr'], ['workspace', 'creative_teams', 'human-resource_management'], ['work'], ['オフィス', '働き方', '組織', 'ワークプレイス']],
  [['space', 'venue', 'facility', 'building', 'interior', 'store'], ['space_design', 'co-creation_space'], [], ['空間', '施設', 'スペース', '店舗']],
  [['architect', 'construct'], ['construction_and_architecture', 'space_design'], [], ['建築', '建設']],
  [['brand', 'identity', 'logo'], ['branding', 'vi_ci', 'purpose'], [], ['ブランド', 'ブランディング', 'ロゴ']],
  [['web', 'website', 'digital', 'online', 'app', 'platform'], ['website', 'dx', 'ui_ux', 'apprication'], ['technology'], ['Web', 'ウェブ', 'サイト', 'デジタル', 'アプリ', 'DX']],
  [['ai', 'machine', 'data', 'algorithm'], ['ai', 'dx'], ['technology'], ['AI', '人工知能', 'データ']],
  [['robot'], ['robotics'], ['technology'], ['ロボット']],
  [['vr', 'ar', 'xr', 'metavers', 'virtual'], ['vr_ar', 'metaverse'], ['technology'], ['VR', 'AR', 'メタバース', 'バーチャル']],
  [['bio', 'biotech'], ['biotechnology', 'biodiversity'], ['environment'], ['バイオ', '生物']],
  [['nature', 'forest', 'biodivers', 'ocean', 'river', 'mountain'], ['biodiversity', 'sustainability'], ['environment'], ['森', '自然', '生物多様性', '海', '川', '山', '林業']],
  [['energy', 'solar', 'power'], ['energy'], ['environment'], ['エネルギー', '電力']],
  [['startup', 'venture', 'entrepreneur', 'business', 'innovat', 'incubat', 'accelerat'], ['startup', 'business_development', 'r_and_d'], [], ['スタートアップ', '新規事業', 'イノベーション', 'ベンチャー', '起業']],
  [['research', 'study', 'insight', 'foresight', 'future'], ['design_research', 'future_insight', 'research_institute'], ['learning'], ['リサーチ', '研究', '未来', '調査']],
  [['service', 'experience', 'ux', 'journey', 'user'], ['service_design', 'ux_design', 'ui_ux'], [], ['サービス', '体験', 'UX']],
  [['co-creat', 'cocreat', 'collaborat', 'partner', 'consorti', 'open innovation'], ['co-creation', 'co-creation_space', 'collective-impact', 'consortium'], [], ['共創', 'コラボ', '連携', 'コンソーシアム']],
  [['event', 'festival', 'exhibit', 'conference', 'talk', 'award', 'competition', 'hackathon'], ['exhibition', 'talk-event', 'awards'], [], ['展示', 'イベント', 'フェス', 'カンファレンス', 'アワード', 'ハッカソン']],
  [['touris', 'travel', 'visitor', 'inbound'], ['sightseeing', 'regional_issues'], ['cities'], ['観光', '旅', 'インバウンド']],
  [['divers', 'inclusi', 'equity', 'accessib', 'disab'], ['d_and_i', 'well-being'], [], ['ダイバーシティ', 'インクルー', '障がい', '多様']],
  [['retail', 'shop', 'commerce'], ['retail'], [], ['リテール', '店', '販売']],
  [['financ', 'bank', 'insur'], ['finance'], [], ['金融', '銀行', '保険']],
  [['video', 'film', 'movie'], ['video'], ['culture'], ['映像', '動画']],
  [['design thinking', 'design management', 'systems thinking'], ['desing_thinking', 'designkeiei', 'systems-thinking'], [], ['デザイン思考', 'デザイン経営', 'システム思考']],
];
const STOP = new Set(['a', 'an', 'the', 'for', 'and', 'or', 'of', 'to', 'in', 'on', 'with', 'about', 'our', 'their', 'we', 'i', 'my', 'want', 'like', 'some', 'new',
  'idea', 'ideas', 'that', 'this', 'from', 'into', 'how', 'what', 'could', 'would', 'should', 'make', 'build', 'create', 'start', 'thinking', 'project', 'projects']);

// What an idea asks for: tags, domains and title words (each with how it was found, for the reason line).
export function readIdea(text) {
  const t = ` ${String(text).toLowerCase()} `, words = t.match(/[a-z][a-z-]+/g) || [];
  const tags = new Map(), doms = new Set(), terms = new Set();
  const addTag = (g, why) => { if (S.D.tags[g] && !tags.has(g)) tags.set(g, why); };
  for (const [stems, tg, dm, ja] of LEX) {
    const hit = stems.some((s) => (s.includes(' ') ? t.includes(s) : s.length <= 3 ? words.includes(s) || words.includes(s + 's') : words.some((w) => w.startsWith(s))))
      || ja.some((j) => text.includes(j));
    if (!hit) continue;
    tg.forEach((g) => addTag(g)); dm.forEach((d) => doms.add(d)); ja.forEach((j) => terms.add(j));
  }
  // Loftwork's own tag names, in either language, said outright.
  for (const [g, jp] of Object.entries(S.D.tags)) {
    const en = g.replace(/[_-]+/g, ' ');
    if (text.includes(jp) || (en.length > 2 && new RegExp(`\\b${en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(t))) addTag(g);
  }
  // Domains by name; Japanese chunks (kanji / katakana runs) and long English words as title terms.
  S.D.groups.forEach((g) => { if (t.includes(g.en.toLowerCase().split(' ')[0]) || text.includes(g.jp)) doms.add(g.key); });
  for (const m of String(text).match(/[一-鿿ァ-ヿー]{2,}|[A-Za-z][A-Za-z0-9]{2,}(?=[^a-z]|$)/g) || []) if (!STOP.has(m.toLowerCase())) terms.add(m);
  for (const w of words) if (w.length >= 5 && !STOP.has(w)) terms.add(w);
  return { tags, doms, terms: [...terms] };
}
export const ideaWeight = (text) => { if (!S.D) return 0; const r = readIdea(text); return r.tags.size + r.doms.size; };

// The local shortlist: every visible piece scored by the idea's tags, domains, title words and client.
export function candidates(text, n = 60) {
  const { items, D } = S, { tags, doms, terms } = readIdea(text);
  const domIdx = new Set(D.groups.map((g, k) => (doms.has(g.key) ? k : -1)).filter((k) => k >= 0));
  const lowTerms = [...new Set(terms.map((x) => x.toLowerCase()))], shown = new Map(terms.map((x) => [x.toLowerCase(), x]));
  const out = [];
  for (let i = 0; i < S.N; i++) {
    const it = items[i]; if (!visible(i)) continue;
    let score = 0; const why = { tags: [], title: [], client: '', domain: '' };
    for (const g of it.g || []) if (tags.has(g)) { score += 3; why.tags.push(g); }
    const title = (it.n || it.s).toLowerCase(), client = (it.c || '').toLowerCase();
    for (const x of lowTerms) {   // a one-character word (市, 森) is only a hint
      if (title.includes(x)) { score += x.length >= 3 ? 2.5 : x.length === 2 ? 1.5 : 0.5; if (x.length > 1 && why.title.length < 2) why.title.push(shown.get(x)); }
      if (client && x.length > 1 && !why.client && client.includes(x)) { score += 2; why.client = it.c; }
    }
    if (domIdx.has(it.d) || domIdx.has(it.d2) || domIdx.has(it.dd)) { score += 1.2; why.domain = D.groups[domIdx.has(it.d) ? it.d : domIdx.has(it.d2) ? it.d2 : it.dd]?.en || ''; }
    const team = bias(i, text);   // what the team kept or dismissed for ideas like this one (feedback.js)
    if (score + Math.max(0, team) < 2.4) continue;   // a domain alone is not a match
    score += team;
    score += 1.5 * (it.w ?? 0.5) + (it.t === 0 ? 0.6 : it.t === 1 ? 0.3 : 0);   // projects and findings make the best case studies
    out.push({ i, score, why });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, n);
}
function localReason({ why }, ja) {
  const bits = [];
  if (why.tags.length) bits.push(ja ? `タグ: ${why.tags.slice(0, 3).map((g) => S.D.tags[g]).join('・')}` : `tagged ${why.tags.slice(0, 3).map(tagLabel).join(', ')}`);
  if (why.title.length) bits.push(ja ? `タイトルに「${why.title.join('」「')}」` : `title mentions “${why.title.join('”, “')}”`);
  if (why.client) bits.push(ja ? `クライアント: ${why.client}` : `client ${why.client}`);
  if (!bits.length && why.domain) bits.push(ja ? `領域: ${why.domain}` : `in ${why.domain}`);
  const s = bits.join(' · ');
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}
// Varied picks: at most two per client and three per domain, best first.
function varied(list, n) {
  const byClient = new Map(), byDomain = new Map(), out = [];
  for (const c of list) {
    const it = S.items[c.i], ck = it.ci ?? `x${c.i}`;
    if ((byClient.get(ck) || 0) >= 2 || (byDomain.get(it.d) || 0) >= 3) continue;
    byClient.set(ck, (byClient.get(ck) || 0) + 1); byDomain.set(it.d, (byDomain.get(it.d) || 0) + 1); out.push(c);
    if (out.length >= n) break;
  }
  for (const c of list) { if (out.length >= Math.min(n, 5)) break; if (!out.includes(c)) out.push(c); }   // top up to five
  return out;
}

// ---------- the constellation ----------
export const idea = { text: '', title: '', source: '', picks: [] };   // picks: [{ i, reason }]
let threads = null, halos = [], drawnFor = '', halo = null;
const reasonOf = (i) => idea.picks.find((p) => p.i === i)?.reason || '';
const live = () => idea.picks.filter((p) => verdictOf(p.i) !== -1);   // a dismissed piece leaves the constellation
const pickIndex = (i) => live().findIndex((p) => p.i === i);
function relight() {   // after a verdict: the lit set, the threads and the list follow
  if (!idea.picks.length) return;
  const l = live(); S.ideaSet = new Set(l.map((p) => p.i));
  applyFilter(); draw(); renderIdea();
}
const inIdea = (i) => !!S.ideaSet?.has(i);

function haloTexture() {
  if (halo) return halo;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), grad = g.createRadialGradient(32, 32, 10, 32, 32, 31);
  grad.addColorStop(0, 'rgba(255,255,255,0)'); grad.addColorStop(0.62, 'rgba(255,255,255,0.05)'); grad.addColorStop(0.8, 'rgba(255,255,255,0.85)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  halo = new THREE.CanvasTexture(c); return halo;
}
function clearDrawing() {
  if (threads) { scene.remove(threads); threads.geometry.dispose(); threads.material.dispose(); threads = null; }
  for (const h of halos) { scene.remove(h); h.material.dispose(); }
  halos = []; drawnFor = '';
}
const here = (i) => { const p = at()[i]; return p && (S.mode !== 'river' || onThisRiver(i)) && S.items[i].f <= S.yearNow ? p : null; };
// Threads in the order of the walk, plus a brighter one wherever two pieces really link (page, client, people).
function draw() {
  clearDrawing();
  if (!idea.picks.length || !S.items) return;
  drawnFor = `${S.mode}|${S.river}|${S.yearNow}`;
  const list = live().map((p) => p.i).filter(here);
  if (!list.length) return;
  const s = new Segments(), ca = new THREE.Color(), cb = new THREE.Color();
  const lift = S.mode === 'map' ? 0.14 : 0.1;
  for (let k = 1; k < list.length; k++) {
    const a = here(list[k - 1]), b = here(list[k]);
    s.curve(a, b, ca.set(colorOf(S.items[list[k - 1]])), cb.set(colorOf(S.items[list[k]])), 0, -2, a.distanceTo(b) * lift, 18);
  }
  const white = new THREE.Color('#ffffff');
  for (let x = 0; x < list.length; x++) {
    const L = linksOf(list[x]);
    for (let y = x + 2; y < list.length; y++) {   // neighbours in the walk already have a thread
      const j = list[y];
      if (L.related.includes(j) || L.client.includes(j) || L.shared.has(j)) { const a = here(list[x]), b = here(j); s.curve(a, b, white, white, 0, -2, a.distanceTo(b) * lift * 1.6, 18); }
    }
  }
  if (s.p.length) { threads = s.mesh(S.mode === 'map' ? 0.75 : 0.95); threads.renderOrder = 5; }
  const size = phone() ? 0.05 : 0.036;   // a share of the screen height: halos read at any zoom (sizeAttenuation off)
  for (const i of list) {
    const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTexture(), color: colorOf(S.items[i]), transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, opacity: 0.95, sizeAttenuation: false, fog: false }));   // the river's fog must not swallow them
    m.position.copy(here(i)); m.scale.setScalar(size * (0.8 + 0.4 * (S.items[i].w ?? 0.5))); m.renderOrder = 5;
    scene.add(m); halos.push(m);
  }
}
// Views, rivers and the timeline change what is on screen: redraw when they do.
setInterval(() => { if (idea.picks.length && drawnFor !== `${S.mode}|${S.river}|${S.yearNow}`) draw(); }, 300);

function frame() {
  const list = live().map((p) => p.i).filter(here);
  if (!list.length) return;
  const pts = list.map(here), box = new THREE.Box3().setFromPoints(pts), mid = box.getCenter(new THREE.Vector3());
  const r = Math.min({ galaxy: 700, mycelium: 420, river: 620 }[S.mode] || 260, Math.max(16, box.getSize(new THREE.Vector3()).length() * 0.7));
  const dir = camera.position.clone().sub(controls.target); if (dir.lengthSq() < 1) dir.set(0, 0.3, 1);
  if (S.mode === 'river') {   // the river is long: look at the constellation from the side, across the current
    const size = box.getSize(new THREE.Vector3()), side = size.x > size.z ? new THREE.Vector3(0, 0, Math.sign(dir.z) || 1) : new THREE.Vector3(Math.sign(dir.x) || 1, 0, 0);
    dir.copy(side).add(new THREE.Vector3(0, 0.35, 0));
    const reach = r * 1.5 * fit() + 30;
    if (controls.maxDistance < reach) { controls.maxDistance = reach; riverReach = true; }   // put back when the idea is cleared
  }
  flyTo(mid, mid.clone().addScaledVector(dir.normalize(), r * 1.5 * fit()).add(new THREE.Vector3(0, r * 0.25, 0)), 1600);
}
let riverReach = false;
function restoreReach() { if (riverReach && S.mode === 'river') controls.maxDistance = 340; riverReach = false; }

export function setIdea({ text = '', title = '', source = '', picks = [] }, { fly = true } = {}) {
  stopIdeaWalk();
  idea.text = text; idea.title = title || short(text, 40); idea.source = source; idea.picks = picks.filter((p) => S.items[p.i]);
  S.ideaSet = idea.picks.length ? new Set(live().map((p) => p.i)) : null;
  $('search').value = idea.picks.length ? text : '';   // the idea stays in the search bar while it is lit
  applyFilter(); draw(); renderIdea();
  if (idea.picks.length) openResults('idea');
  if (S.ideaSet && fly) frame();
}
export function clearIdea() {
  if (!S.ideaSet && !idea.picks.length) return;
  stopIdeaWalk(); restoreReach(); idea.picks = []; idea.text = idea.title = ''; S.ideaSet = null;
  $('search').value = ''; clearDrawing(); applyFilter(); renderIdea();
}
// Typing a search takes over from the constellation.
$('search').addEventListener('input', () => { if ($('search').value.trim() && S.ideaSet) clearIdea(); });

let busy = false, asking = null;
// The whole idea session: shortlist → Claude (or offline) → constellation → a spoken line.
export async function runIdea(text) {
  text = String(text || '').replace(/^\s*(?:idea|アイデア|アイディア)\s*[:：]\s*/i, '').trim();
  if (!text || !S.items) return null;
  if (busy) asking?.abort();
  busy = true; const abort = asking = new AbortController(), ja = isJa(text);
  setBusy(true);
  narrate(ja ? `「${short(text, 40)}」の事例を探しています…` : `Looking for cases for “${short(text, 50)}”…`, { voice: false });
  try {
    const pool = candidates(text, 60);
    if (!pool.length) { narrate(ja ? 'この考えに合う事例が見つかりませんでした。別の言葉で試してください。' : 'No pieces match that idea yet. Try other words: a place, a material, a kind of client.'); return null; }
    let result = null, why = '';
    if (canAsk()) {
      const line = ({ i }) => { const it = S.items[i]; return [it.y, metaOf(it).split(' · ').slice(0, 2).join(' · '), titleOf(i), it.c || '', (it.g || []).map((g) => S.D.tags[g]).join('、'), teamNote(i)].filter((x, k) => k < 5 || x).join(' | '); };
      if (viaRuntime()) narrate(ja ? 'Claude が候補から選んでいます…' : 'Claude is picking from the shortlist…', { voice: false });
      const r = await findCases(text, pool.map((c) => ({ id: c.i, line: line(c) })), { signal: abort.signal }).catch((e) => { why = describeRuntimeError(e, ja); return null; });
      if (abort.signal.aborted) return null;
      if (r) result = { text, title: r.title, source: 'claude', say: r.say, picks: r.picks.map((p) => ({ i: p.id, reason: p.reason || localReason(pool.find((c) => c.i === p.id), ja) })) };
    }
    if (!result) {
      const picks = varied(pool, 10).map((c) => ({ i: c.i, reason: localReason(c, ja) }));
      const say = ja ? `${why}${picks.length}件の事例が光りました（キーワード検索）。` : `${why ? why + ' ' : ''}${picks.length} pieces light up${canAsk() ? ' (keyword match)' : ' (keyword match: add a Claude key for reasons)'}.`;
      result = { text, title: short(text, 40), source: 'offline', say, picks };
    }
    setIdea(result);
    if (phone()) setSide(false);
    narrate(`${result.say || ''} ${ja ? '「アイデアを歩く」で一つずつ巡れます。' : 'Walk the idea to visit them one by one.'}`.trim());
    return result;
  } finally { if (asking === abort) { busy = false; asking = null; setBusy(false); } }
}
function setBusy(on) { for (const id of ['ideaGo', 'ideaWalk']) { const b = $(id); if (b) on ? b.setAttribute('aria-busy', 'true') : b.removeAttribute('aria-busy'); } }

// ---------- walking the idea ----------
let walkTimer = 0, walkAt = -1;
export function showPick(k) {
  const picks = live(), n = picks.length; if (!n) return;
  walkAt = ((k % n) + n) % n;
  const { i, reason } = picks[walkAt];
  if (phone()) setResults(false);
  select(i, true);
  narrate(`${walkAt + 1}/${n} · ${short(titleOf(i), 50)}${reason ? ` — ${reason}` : ''}`);
}
export function walkIdea() {
  if (!live().length) return;
  if (walkTimer) return stopIdeaWalk();
  if (phone()) setSide(false);
  const step = () => {
    if (walkAt >= live().length - 1) { stopIdeaWalk(); return narrate(isJa(idea.title) ? '一巡しました。検索バー横のリストから「トレイル」をコピーできます。' : 'That was the whole constellation. Copy or share it from the Trail beside the search bar.'); }
    showPick(walkAt + 1);
    const words = (live()[walkAt]?.reason || '').split(/\s+/).length;
    walkTimer = setTimeout(step, Math.max(7000, 3500 + words * 380));
  };
  walkAt = -1; walkTimer = -1; syncWalkBtn(); step();
}
export function stopIdeaWalk() { if (walkTimer) { clearTimeout(walkTimer); walkTimer = 0; syncWalkBtn(); } }
function syncWalkBtn() { const b = $('ideaWalk'); if (b) { b.setAttribute('aria-pressed', String(!!walkTimer)); b.textContent = walkTimer ? 'Walking ❚❚' : 'Walk the idea ▸'; } }
addEventListener('keydown', (e) => { if (e.key === 'Escape') stopIdeaWalk(); });
document.querySelector('canvas')?.addEventListener('pointerdown', stopIdeaWalk);

// ---------- the results panel above the search bar: the idea's pieces and the trail ----------
export function setResults(open) {
  const r = $('results'); if (!r) return;
  r.hidden = !open; $('resultsBtn')?.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('results-open', open);
}
function showTab(which) {
  for (const [tab, pane] of [['tabIdea', 'ideaPane'], ['tabTrail', 'trailPane']]) {
    const on = (which === 'idea') === (tab === 'tabIdea');
    $(tab).setAttribute('aria-selected', String(on)); $(pane).hidden = !on;
  }
}
function openResults(which) { showTab(which); setResults(true); }
$('resultsBtn')?.addEventListener('click', () => setResults($('results').hidden));
$('resultsClose')?.addEventListener('click', () => setResults(false));
$('tabIdea')?.addEventListener('click', () => showTab('idea'));
$('tabTrail')?.addEventListener('click', () => showTab('trail'));

function verdictButtons(i, { labels = false } = {}) {
  const box = el('span', 'verdict'), v = verdictOf(i), c = counts(i);
  const make = (val, cls, sym, word) => {
    const b = el('button', cls, labels ? `${sym} ${word}` : sym), mineToo = v === val;
    const others = (val > 0 ? c.up : c.down) - (mineToo ? 1 : 0);
    b.setAttribute('aria-pressed', String(mineToo));
    b.setAttribute('aria-label', `${word} this piece for the idea${others > 0 ? ` (${others} teammate${others > 1 ? 's' : ''} did)` : ''}`);
    b.title = b.getAttribute('aria-label');
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      vote(i, val, idea.text || idea.title);
      const now = verdictOf(i);
      narrate(now === 1 ? 'Kept: the next searches will favour it.' : now === -1 ? 'Dismissed: it leaves this constellation and ranks lower next time.' : 'Verdict taken back.', { voice: false });
      relight();
      if (S.selected === i) select(i, false);   // refresh the card's buttons
    });
    return b;
  };
  box.append(make(1, 'keep', '✓', 'Keep'), make(-1, 'drop', '✕', 'Dismiss'));
  return box;
}
function teamLine(i) {
  const c = counts(i), v = verdictOf(i), up = c.up - (v === 1 ? 1 : 0), down = c.down - (v === -1 ? 1 : 0);
  if (!up && !down) return '';
  return `${isShared() ? 'Team' : 'Earlier'}: ${[up && `kept ${up}×`, down && `dismissed ${down}×`].filter(Boolean).join(', ')}`;
}
function pieceButton(i, sub) {
  const b = el('button', 'piece'), d = el('span', 'dot'); d.style.background = colorOf(S.items[i]);
  const txt = el('span', 'txt'); txt.append(el('span', 't', titleOf(i)));
  if (sub) txt.append(el('small', null, sub));
  b.append(d, txt, el('small', 'yr', String(S.items[i].y ?? '')));
  b.addEventListener('click', () => {
    stopIdeaWalk(); if (phone()) { setSide(false); setResults(false); }
    const k = pickIndex(i); k >= 0 ? showPick(k) : select(i, true);
  });
  return b;
}
function pickRow(i, reason) {
  const row = el('div', 'pick'), team = teamLine(i);
  row.classList.toggle('out', verdictOf(i) === -1);
  const b = pieceButton(i, reason);
  if (team) b.querySelector('.txt').append(el('small', 'team', team));
  row.append(b, verdictButtons(i));
  return row;
}
function renderIdea() {
  const box = $('ideaBox'); if (!box) return;
  box.hidden = !idea.picks.length; $('ideaEmpty').hidden = !!idea.picks.length;
  const list = $('ideaList'); list.replaceChildren();
  if (!idea.picks.length) return;
  $('ideaTitle').textContent = idea.title;
  $('ideaSource').textContent = { claude: 'picked by Claude', offline: 'keyword match', shared: 'shared link' }[idea.source] || '';
  idea.picks.forEach(({ i, reason }) => list.append(pickRow(i, reason)));
  syncWalkBtn();
}
$('ideaWalk')?.addEventListener('click', walkIdea);
$('ideaClear')?.addEventListener('click', () => { clearIdea(); narrate('Idea cleared.', { voice: false }); });
$('ideaGo')?.addEventListener('click', () => {
  const input = $('search'), text = input.value.trim();
  if (!text) { input.focus(); openResults('idea'); return narrate('Describe the idea first — “a community lab for a regional university”.', { voice: false }); }
  runIdea(text);
});
onFeedback(() => { if (idea.picks.length) renderIdea(); });   // a teammate's verdict arrived

// The card shows where a piece sits in the idea, its reason, and ‹ › to step through.
cardHooks.push((i, body) => {
  if (!idea.picks.some((p) => p.i === i)) return;
  const k = pickIndex(i), n = live().length, box = el('div', 'ideaNote');
  const head = el('div', 'head'), prev = el('button', null, '‹'), next = el('button', null, '›');
  prev.setAttribute('aria-label', 'Previous piece of the idea'); next.setAttribute('aria-label', 'Next piece of the idea');
  prev.addEventListener('click', () => { stopIdeaWalk(); showPick(k - 1); }); next.addEventListener('click', () => { stopIdeaWalk(); showPick(k + 1); });
  head.append(el('span', null, k >= 0 ? `Idea · ${k + 1}/${n}` : 'Idea · dismissed'), prev, next);
  box.append(head); if (reasonOf(i)) box.append(el('p', null, reasonOf(i)));
  box.append(verdictButtons(i, { labels: true }));
  body.insertBefore(box, body.children[2] || null);
});

// ---------- the trail ----------
const TRAIL_STORE = 'loftwork.trail', TRAIL_MAX = 60;
export const trail = [];   // [{ i, via, t }]: via = how it links to the piece before it
const keyOf = (i) => `${S.items[i].t}.${S.items[i].s}`;
let byKey = null;
const indexOf = (k) => { byKey ||= new Map(S.items.map((it, i) => [`${it.t}.${it.s}`, i])); return byKey.get(k); };

function viaOf(a, b) {
  if (a == null) return '';
  const L = linksOf(a);
  if (L.related.includes(b)) return 'linked page';
  if (L.client.includes(b)) return 'same client';
  if (L.shared.has(b)) return `${L.shared.get(b)} ${L.shared.get(b) > 1 ? 'people' : 'person'} in common`;
  if (inIdea(a) && inIdea(b)) return 'same idea';
  if (L.tags.includes(b)) return 'shared theme';
  return '';
}
function record(i) {
  const last = trail[trail.length - 1];
  if (last?.i === i) return;
  trail.push({ i, via: viaOf(last?.i, i), t: Date.now() });
  while (trail.length > TRAIL_MAX) trail.shift();
  save(); renderTrail();
}
selectHooks.push(record);
function save() { try { sessionStorage.setItem(TRAIL_STORE, JSON.stringify(trail.map((x) => [keyOf(x.i), x.via, x.t]))); } catch { /* private mode */ } }
function load() {
  try {
    for (const [k, via, t] of JSON.parse(sessionStorage.getItem(TRAIL_STORE) || '[]')) { const i = indexOf(k); if (i != null) trail.push({ i, via, t }); }
  } catch { /* nothing saved */ }
}

// In an Artifact only a plain #name survives in the link, so the trail travels as #trail-<piece numbers in base 36>.
const artifactHash = (list) => `#trail-${[...new Set(list)].slice(-30).map((i) => i.toString(36)).join('-')}`;
let ownHash = '';
function shareInArtifact() {
  const rows = trail.map((x) => x.i); if (!rows.length) return;
  ownHash = artifactHash(rows); location.hash = ownHash;
  narrate('The page link now opens this trail: copy it with Share → Copy link.', { voice: false });
}
export function shareUrl(list = trail.map((x) => x.i)) {
  if (inArtifact) return `this map's link + ${artifactHash(list)}`;
  const ids = [...new Set(list)].slice(-30).map((i) => encodeURIComponent(keyOf(i))).join(',');
  const title = idea.picks.length ? `&title=${encodeURIComponent(idea.title)}` : '';
  return `${location.origin}${location.pathname}${location.search}#trail=${ids}${title}`;
}
// A short list of case-study links with the reasons and how each led to the next.
export function trailText() {
  const seen = new Set(), rows = trail.filter((x) => (seen.has(x.i) ? false : seen.add(x.i)));
  const date = today();
  const lines = [`# Loftwork map trail · ${date}`];
  if (idea.picks.length) lines.push('', `Idea: ${idea.text || idea.title}`);
  lines.push('');
  rows.forEach((x, k) => {
    const it = S.items[x.i];
    lines.push(`${k + 1}. ${titleOf(x.i)} (${metaOf(it).split(' · ').filter((s) => !/^(JP|EN|TC)(\/|$)/.test(s)).join(', ')})`, `   ${urlOf(it)}`);
    if (reasonOf(x.i)) lines.push(`   Why: ${reasonOf(x.i)}`);
    if (k && x.via) lines.push(`   Linked from the one before: ${x.via}`);
  });
  lines.push('', `Open this trail on the map: ${shareUrl(rows.map((x) => x.i))}`);
  return lines.join('\n');
}
async function copy(text, what) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = el('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0'; document.body.append(ta); ta.select();
    try { document.execCommand('copy'); } finally { ta.remove(); }
  }
  narrate(`${what} copied.`, { voice: false });
}
function download() {
  if (RT.downloads) {   // an Artifact cannot download by itself: the viewer confirms the save
    RT.downloads.save({ filename: `loftwork-trail-${today()}.md`, data: trailText() })
      .then(() => narrate('Trail saved.', { voice: false }))
      .catch((e) => narrate(e?.code === 'cancelled' || e?.code === 'declined' ? 'Not saved.' : 'This view cannot save files: use Copy instead.', { voice: false }));
    return;
  }
  const a = el('a'), url = URL.createObjectURL(new Blob([trailText()], { type: 'text/markdown;charset=utf-8' }));
  a.href = url; a.download = `loftwork-trail-${today()}.md`; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  narrate('Trail downloaded.', { voice: false });
}
function renderTrail() {
  const box = $('trailList'); if (!box) return;
  box.replaceChildren();
  const seen = new Set(), rows = trail.filter((x) => (seen.has(x.i) ? false : seen.add(x.i)));
  $('trailCount').textContent = rows.length ? String(rows.length) : '';
  $('trailEmpty').hidden = !!rows.length; $('trailBtns').hidden = !rows.length;
  const show = rows.slice(-8);
  if (rows.length > show.length) box.append(el('div', 'more', `… ${rows.length - show.length} earlier`));
  for (const x of show) box.append(pieceButton(x.i, x.via ? `↳ ${x.via}` : ''));
}
$('trailCopy')?.addEventListener('click', () => copy(trailText(), 'Trail'));
$('trailDownload')?.addEventListener('click', download);
$('trailShare')?.addEventListener('click', () => (inArtifact ? shareInArtifact() : copy(shareUrl(), 'Share link')));
$('trailClear')?.addEventListener('click', () => { trail.length = 0; save(); renderTrail(); narrate('Trail cleared.', { voice: false }); });

// A shared link (#trail=…) opens its pieces as a constellation.
function openShared() {
  if (ownHash && location.hash === ownHash) return;   // the link this page just set for sharing
  const a = location.hash.match(/^#trail-([0-9a-z-]+)$/);
  const m = a ? [null, null, null] : location.hash.match(/^#trail=([^&]*)(?:&title=(.*))?$/);
  if (!m) return;
  const list = (a ? a[1].split('-').map((x) => parseInt(x, 36)).filter((i) => S.items[i])
    : m[1].split(',').map((k) => indexOf(decodeURIComponent(k))).filter((i) => i != null));
  if (!list.length) return narrate('That trail link has no pieces this map knows.');
  let title = 'Shared trail'; try { if (m[2]) title = decodeURIComponent(m[2]); } catch { /* keep default */ }
  setIdea({ text: '', title, source: 'shared', picks: list.map((i) => ({ i, reason: '' })) });
  narrate(`${title}: ${list.length} piece${list.length > 1 ? 's' : ''}. Walk the idea to visit them.`);
}

(function start(tries = 0) {
  if (!S.items || !S.geo) { if (tries < 600) setTimeout(() => start(tries + 1), 200); return; }
  load(); renderTrail(); renderIdea();
  setTimeout(openShared, 400);   // after the deep-link view has settled
})();
addEventListener('hashchange', () => { if (/^#trail[-=]/.test(location.hash)) openShared(); });

window.__constellation = { idea, trail, runIdea, setIdea, clearIdea, candidates, readIdea, walkIdea, trailText, shareUrl };
