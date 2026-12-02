// The river's dreamer and guide. Turns a wish ("ride", "make it dusk", "FabCafe river") into a scene change
// { mood?, search?, year?, view?, river?, ride?, speed?, action?, say? } (see docs/RIVER_CONTRACT.md v2), and,
// with askAbout(), writes the one spoken line that links a piece the rider passes to the ones before it.
// Claude does it through the Artifact runtime (the viewer's own Claude account, runtime.js) when the page is an
// Artifact, or with a pasted API key elsewhere; parseCommand() / localIdea() do it offline otherwise.
// Nothing here touches the DOM or other modules at import time, so the pure parts run under Node.
import { RT } from './runtime.js';

export const MODEL = 'claude-haiku-5-5';   // fast; switch to 'claude-sonnet-5-5' / 'claude-opus-5-5' for richer ideas
const API = 'https://api.anthropic.com/v1/messages';
const KEY_STORE = 'loftwork.claudeKey';
const TIMEOUT_MS = 12000;

const VIEWS = ['river', 'map', 'mycelium', 'galaxy'], RIVERS = ['loftwork', 'fabcafe'];
const isJa = (s) => /[぀-ヿ㐀-鿿]/.test(s);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const jitter = (v, d, lo, hi) => +clamp(v + (Math.random() * 2 - 1) * d, lo, hi).toFixed(3);

// ---------- the key (only in this browser's localStorage, only sent to api.anthropic.com) ----------
// Claude can answer: through the Artifact runtime, or with a key. The runtime wins (an Artifact cannot reach the API).
export const viaRuntime = () => !!RT.sample;
export const canAsk = () => viaRuntime() || !!getKey();
export function getKey() { try { return localStorage.getItem(KEY_STORE) || ''; } catch { return ''; } }
function setKey(k) { try { k ? localStorage.setItem(KEY_STORE, k) : localStorage.removeItem(KEY_STORE); } catch { /* private mode */ } }

let dlg = null;
// Opens a small dialog to paste, replace or forget the key. Resolves true when a key is set afterwards.
export function promptForKey() {
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'keyDialog'; dlg.className = 'panel';
    dlg.style.cssText = 'max-width:min(420px,calc(100vw - 32px));padding:18px;color:var(--text);background:var(--panel);border:1px solid var(--line);border-radius:14px';
    dlg.innerHTML = `<form method="dialog">
      <h1 style="font-size:16px">Claude key</h1>
      <p style="color:var(--muted)">Paste an Anthropic API key to let Claude dream up scenes and talk you down the river.
      It is kept only in this browser's localStorage and sent only to api.anthropic.com. Without one, offline ideas are used.</p>
      <input name="key" type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-…" aria-label="Anthropic API key"
        style="width:100%;min-height:44px;padding:0 10px;border-radius:10px;border:1px solid var(--line);background:rgba(0,0,0,.3);color:inherit;font:inherit">
      <p class="keyNote" role="status" style="color:var(--muted);min-height:1.4em;margin:6px 0"></p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">
        <button value="forget" style="min-height:44px;padding:0 12px">Forget key</button>
        <button value="cancel" style="min-height:44px;padding:0 12px">Cancel</button>
        <button value="save" style="min-height:44px;padding:0 14px;border-radius:10px;background:rgba(255,255,255,.14)">Save</button>
      </div></form>`;
    document.body.append(dlg);
  }
  const input = dlg.querySelector('input'), note = dlg.querySelector('.keyNote');
  input.value = '';
  note.textContent = getKey() ? 'A key is saved in this browser.' : 'No key saved.';
  dlg.returnValue = '';
  return new Promise((done) => {
    dlg.addEventListener('close', () => {
      const v = input.value.trim(); input.value = '';
      if (dlg.returnValue === 'forget') setKey('');
      else if (dlg.returnValue === 'save' && v) setKey(v);
      done(!!getKey());
    }, { once: true });
    dlg.showModal(); input.focus();
  });
}

// ---------- what Claude may change ----------
// The star river's mood is kept small (docs/RIVER_CONTRACT.md v2).
const MOOD_SCHEMA = {
  type: 'object',
  properties: {
    flow: { type: 'number', description: '0..2: how fast the star-dust streams along the current, 0 still, 1 normal' },
    twinkle: { type: 'number', description: '0..1: how much the stars twinkle' },
    density: { type: 'number', description: '0..1: how much faint star dust fills the river' },
    hue: { type: 'string', description: 'A tint over the whole river, #rrggbb (#ffffff = none)' },
    narration: { type: 'string', description: 'Optional short poetic line shown on screen' },
  },
  additionalProperties: false,
};
const TOOL = {
  name: 'shape_world',
  description: 'Change the Loftwork map world. Include only the fields that should change.',
  input_schema: {
    type: 'object',
    properties: {
      mood: MOOD_SCHEMA,
      search: { type: 'string', description: 'Filter pieces by title, client or tag. Empty string clears the search.' },
      year: { type: 'integer', description: 'Show the work up to this year' },
      view: { type: 'string', enum: VIEWS, description: 'Where to take the visitor: river = the star river, mycelium = every grouping as a fungal network, galaxy = every piece as a star in a spiral galaxy (zoomable)' },
      river: { type: 'string', enum: RIVERS, description: 'Which star river: the Loftwork one or the FabCafe one' },
      ride: { type: 'boolean', description: 'true starts riding down the star river, false stops' },
      say: { type: 'string', description: 'One short line (max ~12 words) spoken back, in the language of the wish' },
    },
    additionalProperties: false,
  },
};

function systemPrompt(ctx) {
  return `You are the guide of the Loftwork map: an interactive 3D world of every Loftwork and FabCafe piece (projects,
findings, events, news). Views: the map, the star river (a river of fine star points flowing through
time, oldest upstream, newest at the mouth, one for Loftwork and one for FabCafe, which the visitor can ride while you
narrate) and the mycelium (every grouping as a fungal colony, hyphae between linked work).
A visitor speaks a wish; you answer by calling shape_world exactly once.
Change only what the wish asks for or clearly implies; be evocative but restrained. Colours are #rrggbb.
Use search only when they ask for particular pieces, clients or topics; use year only for a specific time.
"say" is one short warm line in the visitor's language (Japanese if they wrote Japanese).

Current mood: ${JSON.stringify(ctx.mood || {})}
Current view: ${ctx.view ?? 'map'}${ctx.river ? `, ${ctx.river} river` : ''}
Current year shown: ${ctx.year ?? 'all'} (years ${ctx.years?.[0] ?? 2007}–${ctx.years?.[1] ?? 'now'})
Domains: ${(ctx.domains || []).join(', ')}`;
}

const HEX = /^#[0-9a-f]{6}$/i;
export function sanitizeMood(m) {
  if (!m || typeof m !== 'object') return null;
  const mood = {};
  for (const [k, hi] of [['flow', 2], ['twinkle', 1], ['density', 1]]) if (Number.isFinite(m[k])) mood[k] = clamp(m[k], 0, hi);
  if (HEX.test(m.hue)) mood.hue = m.hue;
  if (typeof m.narration === 'string' && m.narration.trim()) mood.narration = m.narration.trim().slice(0, 140);
  return Object.keys(mood).length ? mood : null;
}

// Keeps only valid fields, clamped to their ranges, so a creative answer can never break the scene.
export function sanitize(r, ctx = {}) {
  const out = {};
  const mood = sanitizeMood(r?.mood); if (mood) out.mood = mood;
  if (typeof r?.search === 'string') out.search = r.search.trim().slice(0, 60);
  if (Number.isFinite(r?.year)) {
    const [lo, hi] = ctx.years || [2007, 2030];
    out.year = clamp(Math.round(r.year), lo, hi ?? 2030);
  }
  if (VIEWS.includes(r?.view)) out.view = r.view;
  if (RIVERS.includes(r?.river)) out.river = r.river;
  if (typeof r?.ride === 'boolean') out.ride = r.ride;
  if (typeof r?.say === 'string' && r.say.trim()) out.say = r.say.trim().slice(0, 140);
  return out;
}

// ---------- Claude ----------
let toldOffline = false;
function offline(text, ctx, why) {
  const r = localIdea(text, ctx);
  if (why) r.say = `${why} ${r.say}`;
  else if (!toldOffline) { toldOffline = true; r.say = `${r.say} (Using offline ideas — ${viaRuntime() ? 'Claude could not answer' : 'add a Claude key for richer ones'})`; }
  return r;
}

// One request to the Messages API, straight from the browser with the visitor's own key.
async function post(key, body, ms = TIMEOUT_MS, signal) {
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), ms);
  const stop = () => abort.abort(); signal?.addEventListener('abort', stop);
  try {
    return await fetch(API, {
      method: 'POST', signal: abort.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2026-10-21',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({ model: MODEL, output_config: { effort: 'low' }, ...body }),
    });
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}

// Why a runtime call failed, as one short line for the narration ('' = say nothing).
function runtimeWhy(e, ja) {
  const c = e?.code;
  if (c === 'cancelled') return '';
  if (c === 'not_granted' || c === 'sampling_disabled') return ja ? 'このページでは Claude がオフです。' : 'Claude is off for this page.';
  if (c === 'rate_limited') return ja ? 'Claude が混み合っています。少し待ってください。' : 'Claude is busy: try again in a moment.';
  return ja ? '今は Claude に届きません。' : 'Claude could not answer.';
}
export const describeRuntimeError = runtimeWhy;

const SHAPE_FIELDS = `mood {flow 0..2, twinkle 0..1, density 0..1, hue "#rrggbb", narration}, search (string), year (integer),
view ("river" | "map" | "mycelium" | "galaxy"), river ("loftwork" | "fabcafe"), ride (boolean), say (one short line, max ~12 words)`;

export async function askClaude(text, ctx = {}) {
  if (viaRuntime()) {
    try {
      const r = await RT.sample.json(`${systemPrompt(ctx).replace('you answer by calling shape_world exactly once', 'you answer with one JSON object')}

Reply with only one JSON object holding just the fields that should change, from: ${SHAPE_FIELDS}.

The wish: ${text}`, { modelTier: 'quick', cache: false });
      const out = sanitize(r, ctx);
      return Object.keys(out).length ? out : offline(text, ctx, '');
    } catch (e) { return offline(text, ctx, runtimeWhy(e, isJa(text))); }
  }
  const key = getKey();
  if (!key) return offline(text, ctx);
  try {
    const res = await post(key, {
      max_tokens: 1024, system: systemPrompt(ctx),
      tools: [TOOL], tool_choice: { type: 'auto' },
      messages: [{ role: 'user', content: `${text}\n\n(Answer by calling shape_world.)` }],
    });
    if (res.status === 401) return offline(text, ctx, isJa(text) ? 'キーが無効です。' : 'That Claude key was refused.');
    if (!res.ok) return offline(text, ctx, isJa(text) ? '今は Claude に届きません。' : `Claude is unavailable (${res.status}).`);
    const msg = await res.json();
    const call = msg.content?.find((b) => b.type === 'tool_use' && b.name === 'shape_world');
    const r = call ? sanitize(call.input, ctx) : {};
    if (!Object.keys(r).length) return offline(text, ctx, msg.stop_reason === 'refusal' ? 'Claude passed on that one.' : '');
    return r;
  } catch (e) {
    const why = e.name === 'AbortError' ? 'Claude took too long.' : 'Could not reach Claude.';
    return offline(text, ctx, isJa(text) ? '今は Claude に届きません。' : why);
  }
}

// The guide's voice on a ride: one spoken-style sentence (max ~60 words) linking the piece being passed to the
// ones passed before. piece / recent entries: { title, year, where, client?, tags? }; links: counts and a few
// titles by kind ({ related, client, people, tags }). Resolves to the sentence, or null (no key, error, aborted).
export async function askAbout(piece, recent = [], links = {}, { signal } = {}) {
  const key = getKey();
  if ((!key && !viaRuntime()) || !piece) return null;
  const ja = isJa(piece.title || '');
  const line = (p) => `${p.year ?? ''} · ${p.where ?? ''} — ${p.title ?? ''}${p.client ? ` (client: ${p.client})` : ''}`;
  const user = [
    `Now passing: ${line(piece)}${piece.tags?.length ? `\nTags: ${piece.tags.join(', ')}` : ''}`,
    recent.length ? `Passed before (oldest first):\n${recent.map((p) => `- ${line(p)}`).join('\n')}` : 'Nothing passed before: this is the first piece.',
    `Linked work: ${Object.entries(links).filter(([, v]) => v?.count).map(([k, v]) => `${v.count} ${k}${v.titles?.length ? ` (e.g. ${v.titles.join('; ')})` : ''}`).join(' · ') || 'none'}`,
  ].join('\n\n');
  const system = `You narrate a slow ride down a river of stars, where each star is a piece of Loftwork or FabCafe work and the river flows through time.
Reply with one spoken-style sentence, at most 60 words, no lists, no quotes, no preamble: say what this piece is and connect it to the earlier pieces or its links (shared client, people, theme, place, or how the work grew).
Only use facts given here. Write in ${ja ? 'Japanese' : 'English'}.`;
  const tidy = (text) => { text = String(text || '').replace(/\s+/g, ' ').trim(); return text ? text.split(/\s+/).slice(0, 70).join(' ').slice(0, 320) : null; };
  if (viaRuntime()) {
    try { return tidy((await RT.sample(`${system}\n\n${user}`, { modelTier: 'quick', signal })).text); } catch { return null; }
  }
  try {
    const res = await post(key, { max_tokens: 400, system, messages: [{ role: 'user', content: user }] }, 10000, signal);
    if (!res.ok) return null;
    const msg = await res.json();
    if (msg.stop_reason === 'refusal') return null;
    return tidy((msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(' '));
  } catch { return null; }
}

// The scene as Claude should see it. Imported lazily so this file stays importable outside the browser.
export async function worldContext() {
  const { S, Y0, RV } = await import('./state.js');
  let mood = {}; try { mood = RV.m?.getMood?.() || {}; } catch { /* river not ready */ }
  return {
    mood, view: S.mode, river: S.mode === 'river' ? S.river : null, year: S.yearNow >= 2030 ? null : Math.floor(S.yearNow),
    domains: (S.D?.groups || []).map((g) => g.en), years: [Y0, S.maxYear ?? new Date().getFullYear()],
  };
}

// "Claude, give me an idea": a fresh mood for the star river, applied straight away.
export async function surprise() {
  const ctx = await worldContext();
  const r = canAsk()
    ? await askClaude('Surprise me: dream up a new, different mood for the star river. Keep the current year.', ctx)
    : offline('', ctx);
  const { applyIdea } = await import('./idea.js');
  applyIdea(r);
  return r;
}

// ---------- offline ideas ----------
// Each preset: words that call it (EN + JA), a mood, and a few lines to say.
const PRESETS = [
  { words: ['storm', 'stormy', 'thunder', 'rough', 'wild', 'typhoon', '嵐', '台風', '雷', '荒れ'],
    mood: { flow: 1.8, twinkle: 0.9, density: 0.8, hue: '#b9c4ff' },
    say: ['A storm of stars.', 'The current runs wild.', '星の嵐。'] },
  { words: ['calm', 'still', 'quiet', 'peace', 'peaceful', 'gentle', 'relax', '静か', '穏やか', '凪'],
    mood: { flow: 0.3, twinkle: 0.2, density: 0.4, hue: '#dfe8ff' },
    say: ['Everything slows.', 'A quiet current.', '凪の時間。'] },
  { words: ['dream', 'dreamy', 'magic', 'surreal', 'fantasy', '夢', '幻'],
    mood: { flow: 0.6, twinkle: 0.9, density: 0.7, hue: '#e0a6d8' },
    say: ['Half awake, the stars glow.', 'A river in a dream.', '夢の中の川。'] },
  { words: ['deep', 'abyss', 'underwater', 'ocean', 'sea', '深海', '海'],
    mood: { flow: 0.4, twinkle: 0.6, density: 0.9, hue: '#4a8fd0' },
    say: ['Deep water, deep time.', 'Out where the river widens.', '深い海へ。'] },
  { words: ['spring', 'sakura', 'cherry', 'blossom', 'fresh', '春', '桜'],
    mood: { flow: 1, twinkle: 0.6, density: 0.6, hue: '#f3c6d3' },
    say: ['Blossom season on the river.', 'Spring melt, the stars run bright.', '春の川。'] },
  { words: ['night', 'midnight', 'stars', 'moon', 'dark', '夜', '星', '月', '真夜中'],
    mood: { flow: 0.5, twinkle: 1, density: 0.5, hue: '#8fa2ff' },
    say: ['Night on the river, every piece a star.', 'Starlight on the current.', '夜の川。'] },
  { words: ['dusk', 'sunset', 'evening', 'golden', 'twilight', '夕方', '夕暮れ', '夕焼け', '黄昏'],
    mood: { flow: 0.7, twinkle: 0.5, density: 0.6, hue: '#f29a5b' },
    say: ['Golden hour downstream.', 'The day drifts out.', '夕暮れの川。'] },
  { words: ['festival', 'party', 'celebrate', 'fireworks', 'matsuri', '祭', '祭り', '花火'],
    mood: { flow: 1.3, twinkle: 1, density: 1, hue: '#ff7a59' },
    say: ['Lanterns on the water: matsuri night.', 'Every piece is celebrating.', 'お祭りの夜！'] },
  { words: ['fog', 'mist', 'misty', 'mysterious', 'rain', '霧', '雨', '霞'],
    mood: { flow: 0.5, twinkle: 0.2, density: 1, hue: '#a8b2b0' },
    say: ['The far bank disappears.', 'Mist between the stars.', '霧の中へ。'] },
  { words: ['forest', 'green', 'moss', 'fungi', 'mushroom', '森', '緑', '苔'],
    mood: { flow: 0.6, twinkle: 0.4, density: 0.7, hue: '#9fd89a' },
    say: ['Green light between the stars.', 'The river runs through moss.', '緑の川。'] },
  { words: ['morning', 'dawn', 'sunrise', '朝', '夜明け', '日の出'],
    mood: { flow: 0.6, twinkle: 0.4, density: 0.5, hue: '#f6c59a' },
    say: ['First light upstream.', 'Morning on the river.', '朝の川。'] },
];

// Keyword + randomness: matched presets blend together, then everything gets a little jitter.
export function localIdea(text = '', ctx = {}) {
  const t = text.toLowerCase(), ja = isJa(text);
  const has = (w) => (/^[a-z ]+$/.test(w) ? new RegExp(`\\b${w}(?:s|es|y|ing|ed|er)?\\b`).test(t) : t.includes(w));   // "sea" must not match "season"
  let hits = PRESETS.filter((p) => p.words.some(has));
  if (!hits.length) hits = [pick(PRESETS.filter((p) => p.mood.hue !== ctx.mood?.hue || Math.random() < 0.3))];
  const mood = {};
  // Later presets set the hue; intensities keep the strongest, so "stormy night" stays stormy.
  for (const p of hits) for (const [k, v] of Object.entries(p.mood)) mood[k] = k !== 'hue' && k in mood ? Math.max(mood[k], v) : v;
  for (const [k, d, hi] of [['flow', 0.15, 2], ['twinkle', 0.1, 1], ['density', 0.1, 1]]) if (k in mood) mood[k] = jitter(mood[k], d, 0, hi);
  const lines = hits.flatMap((p) => p.say).filter((s) => isJa(s) === ja);
  return { mood, say: pick(lines.length ? lines : hits[0].say) };
}

// ---------- quick local commands (no network) ----------
// Returns a result object, or null when the wish should go to Claude.
// Besides the shape_world fields: speed: +1 / -1 (a ride speed step), action: 'about' | 'links'.
export function parseCommand(text, mood = {}) {
  const raw = String(text).trim().replace(/[。．.!！?？、,]+$/u, '').trim(), ja = isJa(raw);
  const t = raw.toLowerCase().replace(/^(please|hey claude|claude|ok|okay),?\s+/, '').replace(/,?\s+please$/, '').replace(/[’]/g, "'");
  if (!t) return null;
  const say = (en, jp) => (ja ? jp : en);

  // riding: "ride", "start riding", "let's go" / 乗って, 出発; "stop" / 止まって
  if (/^(?:(?:start |go |let's |keep )?rid(?:e|ing)(?: (?:the|down the|along the) (?:star )?river)?|let's go|go|float|drift|start(?: the ride)?)$/.test(t)
    || /^(?:川を)?(?:乗って|乗る|乗ろう|出発|流れて|進んで|スタート)(?:して)?(?:ください)?$/.test(t))
    return { ride: true, say: say('Riding the river.', '川を下ります。') };
  if (/^(?:stop(?: riding| the ride| here)?|pause|wait|hold on|halt)$/.test(t) || /^(?:止まって|止めて|ストップ|待って|停止)(?:して)?(?:ください)?$/.test(t))
    return { ride: false, say: say('Stopped here.', 'ここで止まります。') };
  if (/^(?:(?:go |ride |a bit |even |much )*faster|speed up|quicker)$/.test(t) || /^(?:もっと)?速く(?:して)?(?:ください)?$/.test(t))
    return { speed: +1, say: say('Faster.', '速く。') };
  if (/^(?:(?:go |ride |a bit |even |much )*slower|slow down)$/.test(t) || /^(?:もっと)?(?:遅く|ゆっくり)(?:して)?(?:ください)?$/.test(t))
    return { speed: -1, say: say('Slower.', 'ゆっくり。') };

  // the guide: "tell me about this", "what is this" / これは何, 教えて; "what's it linked to" / 何とつながってる
  if (/^(?:tell me (?:about|more about) (?:this|it|that)(?: one| piece| project)?|what(?:'s| is) (?:this|that)(?: one| piece| project)?|about this|explain this|narrate)$/.test(t)
    || /^(?:これ|この(?:作品|プロジェクト))(?:は何|について(?:教えて)?|を説明して)|^教えて$/.test(t))
    return { action: 'about' };
  if (/^(?:what(?:'s| is| are)? (?:it|this|that) (?:linked|connected|related) to|(?:show )?(?:the )?(?:links|connections|threads)|what links here|how is (?:it|this) connected)$/.test(t)
    || /(?:何と|なにと)(?:つながって|繋がって|関係して)|^(?:つながり|繋がり|リンク)(?:を見せて)?$/.test(t))
    return { action: 'links' };

  // the two rivers: "FabCafe river", "Loftwork river" / ファブカフェの川, ロフトワークの川
  let m = t.match(/^(?:(?:go|take me|back|switch)(?: back)? to |show(?: me)? |open |ride )?(?:the )?(fabcafe|fab cafe|loftwork|loft work)(?:'s)? (?:star )?river$/)
    || t.match(/^(fabcafe|ファブカフェ|loftwork|ロフトワーク)の(?:星の)?川(?:へ|に)?(?:行って|行こう|移動|見せて)?(?:ください)?$/);
  if (m) {
    const fab = /fab|ファブ/.test(m[1]);
    return { view: 'river', river: fab ? 'fabcafe' : 'loftwork', say: fab ? say('The FabCafe river.', 'FabCafe の川へ。') : say('The Loftwork river.', 'ロフトワークの川へ。') };
  }

  // views: "go to river", "mycelium", "fungi", "map" / 川へ, 菌糸, 地図
  m = t.match(/^(?:(?:go|take me|back|switch)(?: back)? to |show(?: me)? |open )?(?:the )?(river|star river|stars|ocean|sea|mycelium|mycelia|fungi|fungus|mold|mould|galaxy|universe|space|cosmos|map|overview)(?: view| mode)?$/)
    || t.match(/^(川|星の川|海|銀河|宇宙|菌糸|菌糸体|菌|カビ|キノコ|森|地図|マップ)(?:へ|に)?(?:行って|行こう|行く|移動|戻って|見せて)?(?:ください)?$/);
  if (m) {
    const w = m[1];
    if (/^(river|star river|stars|ocean|sea|川|星の川|海)$/.test(w)) return { view: 'river', say: say('To the star river.', '星の川へ。') };
    if (/^(galaxy|universe|space|cosmos|銀河|宇宙)$/.test(w)) return { view: 'galaxy', say: say('Out into the galaxy.', '銀河へ。') };
    if (/^(myceli|fung|mo?uld|菌|カビ|キノコ)/.test(w)) return { view: 'mycelium', say: say('Into the mycelium.', '菌糸の中へ。') };
    return { view: 'map', say: say('Back to the map.', '地図へ。') };
  }

  // years: "year 2015", "show me 2016", "2015年"
  m = t.match(/^(?:(?:show|go to|jump to|take me to)\s+(?:me\s+)?)?(?:the\s+)?(?:year\s+|in\s+)?((?:19|20)\d\d)$/) || t.match(/^((?:19|20)\d\d)\s*年/);
  if (m) return { year: +m[1], say: say(`Up to ${m[1]}.`, `${m[1]}年まで。`) };

  // search: "search X", "find X", "look for X", "Xを探して"
  m = raw.match(/^(?:search(?: for)?|find|look for|show me pieces about)\s+(.+)$/i) || raw.match(/^(.+?)\s*(?:を|の)?(?:探して|さがして|検索して?)(?:ください)?$/);
  if (m) {
    const q = m[1].replace(/^["'「]|["'」]$/g, '').trim();
    return { search: q, say: say(`Looking for “${q}”.`, `「${q}」を探します。`) };
  }

  // mood nudges on the star river
  const rel = {
    calmer: /^(?:make it |a bit |more |even )*(?:calmer|calm down|quieter|gentler)$|^(?:もっと)?(?:穏やかに|静かに)(?:して)?$/,
    livelier: /^(?:make it |a bit |more |even )*(?:livelier|stormier|wilder|more alive)$|^(?:もっと)?(?:賑やかに|激しく|荒く)(?:して)?$/,
    denser: /^(?:make it |a bit |even )*(?:denser|more stars|fuller)$|^(?:もっと)?(?:星を増やして|濃く)(?:して)?$/,
    sparser: /^(?:make it |a bit |even )*(?:sparser|fewer stars|emptier)$|^(?:星を減らして|薄く)(?:して)?$/,
    brighter: /^(?:make it |a bit |even )*(?:brighter|lighter|sparklier)$|^(?:もっと)?(?:明るく|キラキラ)(?:して)?$/,
    darker: /^(?:make it |a bit |even )*(?:darker|dimmer)$|^(?:もっと)?暗く(?:して)?$/,
  };
  const cur = (k, d) => (Number.isFinite(mood[k]) ? mood[k] : d);
  const nudge = {
    calmer: () => ({ flow: clamp(cur('flow', 1) - 0.4, 0, 2), twinkle: clamp(cur('twinkle', 0.5) - 0.2, 0, 1) }),
    livelier: () => ({ flow: clamp(cur('flow', 1) + 0.4, 0, 2), twinkle: clamp(cur('twinkle', 0.5) + 0.2, 0, 1) }),
    denser: () => ({ density: clamp(cur('density', 0.5) + 0.25, 0, 1) }),
    sparser: () => ({ density: clamp(cur('density', 0.5) - 0.25, 0, 1) }),
    brighter: () => ({ twinkle: clamp(cur('twinkle', 0.5) + 0.25, 0, 1), density: clamp(cur('density', 0.5) + 0.1, 0, 1) }),
    darker: () => ({ twinkle: clamp(cur('twinkle', 0.5) - 0.25, 0, 1), density: clamp(cur('density', 0.5) - 0.1, 0, 1) }),
  };
  const lines = { calmer: ['Calmer.', '穏やかに。'], livelier: ['Livelier.', '賑やかに。'], denser: ['More stars.', '星を増やします。'],
    sparser: ['Fewer stars.', '星を減らします。'], brighter: ['Brighter.', '明るく。'], darker: ['Darker.', '暗く。'] };
  for (const k in rel) if (rel[k].test(t)) return { mood: nudge[k](), say: say(...lines[k]) };

  // time of day tints the river: dawn / noon / dusk / night, 朝 / 昼 / 夕方 / 夜
  const times = [
    [/^(?:dawn|morning|sunrise|朝|夜明け|日の出)$/, '#f6c59a', 'Dawn.', '朝。'],
    [/^(?:noon|midday|day|daytime|昼|正午|日中)$/, '#ffffff', 'Noon.', '昼。'],
    [/^(?:dusk|sunset|evening|夕方|夕暮れ|夕焼け)$/, '#f29a5b', 'Dusk.', '夕方。'],
    [/^(?:night|midnight|nighttime|夜|真夜中)$/, '#8fa2ff', 'Night.', '夜。'],
  ];
  const bare = t.replace(/^(?:make it |go to |switch to |turn it to |it'?s )/, '').replace(/^(?:the )/, '').replace(/(?:にして|になって|に)$/, '');
  for (const [re, hue, en, jp] of times) if (re.test(bare)) return { mood: { hue }, say: say(en, jp) };

  return null;
}

// ---------- idea sessions: a whole idea → the pieces of the archive that speak to it ----------
// The browser pre-filters a compact candidate list (constellation.js candidates()); Claude may only pick from it,
// so every piece it returns is a real page on loftwork.com. Resolves to { title, say, picks: [{ id, reason }] }
// with ids from the candidate list, or null (no key, refused, error) so the caller falls back to keyword matching.
const FIND_TOOL = {
  name: 'find_cases',
  description: 'Pick the pieces from the candidate list that are most useful precedents for the idea, each with a one-line reason.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'A short name for the idea (max ~6 words), in the visitor\'s language' },
      say: { type: 'string', description: 'One short spoken line introducing the constellation (max ~20 words)' },
      picks: {
        type: 'array', description: '5 to 15 candidates, most useful first',
        items: {
          type: 'object',
          properties: {
            id: { type: 'integer', description: 'The candidate id, exactly as listed' },
            reason: { type: 'string', description: 'One line (max ~20 words): why this piece matters for the idea' },
          },
          required: ['id', 'reason'], additionalProperties: false,
        },
      },
    },
    required: ['title', 'say', 'picks'], additionalProperties: false,
  },
};

const findSystem = (ja) => `You help Loftwork and a client explore precedents for an idea in Loftwork's and FabCafe's public archive.
You get the idea and a numbered list of candidate pieces (projects, findings, events, news) already shortlisted from the archive.
Call find_cases once: pick 5 to 15 candidates that would be the most useful precedents to talk through, most useful first,
favouring variety (different clients, years and angles) over near-duplicates. Pick only ids from the list; never invent pieces or facts.
Each reason is one plain line saying what the piece offers this idea, using only the facts in its line. Titles may be Japanese.
Some lines end with the team's verdicts from earlier searches ("team kept 2×", "team dismissed 1×", with the idea it was for): the team knows these cases,
so favour pieces they kept for similar ideas and leave out ones they dismissed for similar ideas, unless the piece is clearly right for this one.
Write title, say and reasons in ${ja ? 'Japanese' : 'English'}.`;

export function sanitizeFind(r, ids) {
  const ok = new Set(ids), seen = new Set(), picks = [];
  for (const p of Array.isArray(r?.picks) ? r.picks : []) {
    const id = Number(p?.id);
    if (!Number.isInteger(id) || !ok.has(id) || seen.has(id)) continue;   // never an invented piece
    seen.add(id);
    picks.push({ id, reason: typeof p.reason === 'string' ? p.reason.replace(/\s+/g, ' ').trim().slice(0, 160) : '' });
    if (picks.length >= 15) break;
  }
  const str = (s, n) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '');
  return { title: str(r?.title, 60), say: str(r?.say, 160), picks };
}

// candidates: [{ id, line }] where line = "year | where · type | title | client | tags".
export async function findCases(idea, candidates, { signal } = {}) {
  const key = getKey();
  if ((!key && !viaRuntime()) || !candidates?.length) return null;
  const ja = isJa(idea), ids = candidates.map((c) => c.id);
  const list = `Idea: ${idea}\n\nCandidates (id | year | where · type | title | client | tags):\n${candidates.map((c) => `${c.id} | ${c.line}`).join('\n')}`;
  if (viaRuntime()) {   // the Artifact runtime: one JSON answer, checked like the tool call below
    const r = await RT.sample.json(`${findSystem(ja).replace('Call find_cases once:', 'Answer with one JSON object:')}

${list}

Reply with only JSON: {"title": string, "say": string, "picks": [{"id": number, "reason": string}, ...]}`, { modelTier: 'default', signal });
    const out = sanitizeFind(r, ids);
    return out.picks.length ? out : null;
  }
  try {
    const res = await post(key, {
      max_tokens: 4000,
      system: findSystem(ja),
      tools: [FIND_TOOL], tool_choice: { type: 'auto' },
      messages: [{ role: 'user', content: `${list}\n\n(Answer by calling find_cases.)` }],
    }, 25000, signal);
    if (!res.ok) return null;
    const msg = await res.json();
    if (msg.stop_reason === 'refusal') return null;
    const call = msg.content?.find((b) => b.type === 'tool_use' && b.name === 'find_cases');
    if (!call) return null;
    const out = sanitizeFind(call.input, candidates.map((c) => c.id));
    return out.picks.length ? out : null;
  } catch { return null; }
}
