// The river's dreamer: turns a wish ("make it dusk", "a storm over the ocean") into a scene change
// { mood?, search?, year?, view?, say? } (see docs/RIVER_CONTRACT.md).
// Claude does it when the visitor has pasted a key; localIdea() does it offline otherwise.
// Nothing here touches the DOM or other modules at import time, so the pure parts run under Node.

export const MODEL = 'claude-haiku-5-5';   // fast; switch to 'claude-sonnet-5-5' / 'claude-opus-5-5' for richer ideas
const API = 'https://api.anthropic.com/v1/messages';
const KEY_STORE = 'loftwork.claudeKey';
const TIMEOUT_MS = 12000;

const FORMS = ['river', 'ocean', 'delta'], VIEWS = ['river', 'forest', 'map'];
const isJa = (s) => /[぀-ヿ㐀-鿿]/.test(s);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const jitter = (v, d, lo, hi) => +clamp(v + (Math.random() * 2 - 1) * d, lo, hi).toFixed(3);

// ---------- the key (only in this browser's localStorage, only sent to api.anthropic.com) ----------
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
      <p style="color:var(--muted)">Paste an Anthropic API key to let Claude dream up scenes.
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
const MOOD_SCHEMA = {
  type: 'object',
  properties: {
    form: { type: 'string', enum: FORMS, description: 'Shape of the water body' },
    timeOfDay: { type: 'number', description: '0..1: 0 midnight, .25 dawn, .5 noon, .75 dusk' },
    water: { type: 'string', description: 'Base water tint, #rrggbb' },
    sky: { type: 'string', description: 'Horizon / fog tint, #rrggbb' },
    waveHeight: { type: 'number', description: '0..2: 0 glassy, 1 normal, 2 stormy' },
    flow: { type: 'number', description: '0..2: how fast pieces drift downstream, 0 still' },
    mist: { type: 'number', description: '0..1 fog density' },
    sparkle: { type: 'number', description: '0..1 glints / bioluminescence on the pieces' },
    narration: { type: 'string', description: 'Optional short poetic line shown on screen' },
  },
  additionalProperties: false,
};
const TOOL = {
  name: 'shape_world',
  description: 'Change the Loftwork river world. Include only the fields that should change.',
  input_schema: {
    type: 'object',
    properties: {
      mood: MOOD_SCHEMA,
      search: { type: 'string', description: 'Filter pieces by title, client or tag. Empty string clears the search.' },
      year: { type: 'integer', description: 'Show the river up to this year' },
      view: { type: 'string', enum: VIEWS, description: 'Where to take the visitor' },
      say: { type: 'string', description: 'One short line (max ~12 words) spoken back, in the language of the wish' },
    },
    additionalProperties: false,
  },
};

function systemPrompt(ctx) {
  return `You are the river's dreamer in the Loftwork map: an interactive 3D world where every Loftwork and FabCafe piece
(projects, findings, events, news) drifts as a cluster of light on a river that flows through time, oldest upstream,
newest at the mouth, opening into an ocean. A visitor speaks a wish; you answer by calling shape_world exactly once.
Change only what the wish asks for or clearly implies; be evocative but restrained. Colours are #rrggbb.
Use search only when they ask for particular pieces, clients or topics; use year only for a specific time.
"say" is one short warm line in the visitor's language (Japanese if they wrote Japanese).

Current mood: ${JSON.stringify(ctx.mood || {})}
Current year shown: ${ctx.year ?? 'all'} (years ${ctx.years?.[0] ?? 2007}–${ctx.years?.[1] ?? 'now'})
Domains: ${(ctx.domains || []).join(', ')}`;
}

// Keeps only valid fields, clamped to their ranges, so a creative answer can never break the scene.
export function sanitize(r, ctx = {}) {
  const out = {}, hex = /^#[0-9a-f]{6}$/i;
  if (r?.mood && typeof r.mood === 'object') {
    const m = r.mood, mood = {};
    if (FORMS.includes(m.form)) mood.form = m.form;
    for (const [k, hi] of [['timeOfDay', 1], ['waveHeight', 2], ['flow', 2], ['mist', 1], ['sparkle', 1]])
      if (Number.isFinite(m[k])) mood[k] = clamp(m[k], 0, hi);
    for (const k of ['water', 'sky']) if (hex.test(m[k])) mood[k] = m[k];
    if (typeof m.narration === 'string' && m.narration.trim()) mood.narration = m.narration.trim().slice(0, 140);
    if (Object.keys(mood).length) out.mood = mood;
  }
  if (typeof r?.search === 'string') out.search = r.search.trim().slice(0, 60);
  if (Number.isFinite(r?.year)) {
    const [lo, hi] = ctx.years || [2007, 2030];
    out.year = clamp(Math.round(r.year), lo, hi ?? 2030);
  }
  if (VIEWS.includes(r?.view)) out.view = r.view;
  if (typeof r?.say === 'string' && r.say.trim()) out.say = r.say.trim().slice(0, 140);
  return out;
}

// ---------- Claude ----------
let toldOffline = false;
function offline(text, ctx, why) {
  const r = localIdea(text, ctx);
  if (why) r.say = `${why} ${r.say}`;
  else if (!toldOffline) { toldOffline = true; r.say = `${r.say} (Using offline ideas — add a Claude key for richer ones)`; }
  return r;
}

export async function askClaude(text, ctx = {}) {
  const key = getKey();
  if (!key) return offline(text, ctx);
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(API, {
      method: 'POST', signal: abort.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2026-10-21',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: MODEL, max_tokens: 1024,
        output_config: { effort: 'low' },
        system: systemPrompt(ctx),
        tools: [TOOL], tool_choice: { type: 'auto' },
        messages: [{ role: 'user', content: `${text}\n\n(Answer by calling shape_world.)` }],
      }),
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
  } finally { clearTimeout(timer); }
}

// The scene as Claude should see it. Imported lazily so this file stays importable outside the browser.
export async function worldContext() {
  const [{ getMood }, { S, Y0 }] = await Promise.all([import('./river.js'), import('./state.js')]);
  return {
    mood: getMood(), year: S.yearNow >= 2030 ? null : Math.floor(S.yearNow),
    domains: (S.D?.groups || []).map((g) => g.en), years: [Y0, S.maxYear ?? new Date().getFullYear()],
  };
}

// "Claude, give me an idea": a fresh mood for the world, applied straight away.
export async function surprise() {
  const ctx = await worldContext();
  const r = getKey()
    ? await askClaude('Surprise me: dream up a new, different mood for the river (and maybe its form). Keep the current year and view.', ctx)
    : offline('', ctx);
  const { applyIdea } = await import('./idea.js');
  applyIdea(r);
  return r;
}

// ---------- offline ideas ----------
// Each preset: words that call it (EN + JA), a mood, and a few lines to say.
const PRESETS = [
  { words: ['storm', 'stormy', 'thunder', 'rough', 'wild', 'typhoon', '嵐', '台風', '雷', '荒れ'],
    mood: { waveHeight: 1.9, flow: 1.6, mist: 0.6, sparkle: 0.2, water: '#1d2b33', sky: '#3a4350' },
    say: ['The river remembers every storm.', 'Thunder over the work.', '嵐の川。'] },
  { words: ['calm', 'still', 'quiet', 'peace', 'peaceful', 'gentle', 'relax', '静か', '穏やか', '凪'],
    mood: { waveHeight: 0.1, flow: 0.3, mist: 0.25, sparkle: 0.4, water: '#2c5a6e', sky: '#9fb8c8' },
    say: ['Glassy water. Everything slows.', 'A quiet current.', '凪の時間。'] },
  { words: ['dream', 'dreamy', 'magic', 'surreal', 'fantasy', '夢', '幻'],
    mood: { waveHeight: 0.5, flow: 0.6, mist: 0.55, sparkle: 0.9, water: '#5b3f8c', sky: '#e0a6d8' },
    say: ['Half awake, the pieces glow.', 'A river in a dream.', '夢の中の川。'] },
  { words: ['deep sea', 'deep', 'abyss', 'underwater', 'ocean', 'sea', '深海', '海', '海原'],
    mood: { form: 'ocean', timeOfDay: 0.05, waveHeight: 0.8, flow: 0.4, mist: 0.7, sparkle: 1, water: '#06263a', sky: '#0a1a2a' },
    say: ['Down where the pieces glow on their own.', 'Open water, deep and dark.', '深い海へ。'] },
  { words: ['spring', 'sakura', 'cherry', 'blossom', 'fresh', '春', '桜'],
    mood: { timeOfDay: 0.35, waveHeight: 0.5, flow: 1, mist: 0.3, sparkle: 0.6, water: '#4f8f8a', sky: '#f3c6d3' },
    say: ['Spring melt, the river runs bright.', 'Blossom season on the water.', '春の川。'] },
  { words: ['night', 'midnight', 'stars', 'moon', 'dark', '夜', '星', '月', '真夜中'],
    mood: { timeOfDay: 0.02, waveHeight: 0.4, flow: 0.5, mist: 0.35, sparkle: 0.85, water: '#0d1b33', sky: '#141c33' },
    say: ['Night on the river, every piece a lantern.', 'Starlight on the current.', '夜の川。'] },
  { words: ['dusk', 'sunset', 'evening', 'golden', 'twilight', '夕方', '夕暮れ', '夕焼け', '黄昏'],
    mood: { timeOfDay: 0.76, waveHeight: 0.6, flow: 0.7, mist: 0.4, sparkle: 0.55, water: '#7a4a3a', sky: '#f29a5b' },
    say: ['Golden hour downstream.', 'The day drifts out to sea.', '夕暮れの川。'] },
  { words: ['festival', 'party', 'celebrate', 'fireworks', 'matsuri', '祭', '祭り', '花火'],
    mood: { timeOfDay: 0.9, waveHeight: 0.9, flow: 1.3, mist: 0.15, sparkle: 1, water: '#1b2550', sky: '#ff7a59' },
    say: ['Lanterns on the water: matsuri night.', 'Every piece is celebrating.', 'お祭りの夜！'] },
  { words: ['fog', 'mist', 'misty', 'mysterious', 'rain', '霧', '雨', '霞'],
    mood: { waveHeight: 0.4, flow: 0.5, mist: 0.95, sparkle: 0.3, water: '#3f5257', sky: '#a8b2b0' },
    say: ['The far bank disappears.', 'Rain on the river.', '霧の中へ。'] },
  { words: ['delta', 'branches', 'spread', 'wetland', '三角州', 'デルタ'],
    mood: { form: 'delta', waveHeight: 0.4, flow: 0.6, mist: 0.3, sparkle: 0.5, water: '#3c6b5c', sky: '#b6c9a8' },
    say: ['The river splits and spreads.', 'Many mouths, many paths.', '川が枝分かれする。'] },
  { words: ['river', 'stream', 'flow', '川', '流れ'],
    mood: { form: 'river', waveHeight: 0.7, flow: 1, mist: 0.3, sparkle: 0.5, water: '#2f6276', sky: '#9cc3d5' },
    say: ['Back to the river.', 'Let it flow.', '川に戻る。'] },
  { words: ['morning', 'dawn', 'sunrise', '朝', '夜明け', '日の出'],
    mood: { timeOfDay: 0.26, waveHeight: 0.3, flow: 0.6, mist: 0.5, sparkle: 0.45, water: '#4a6a80', sky: '#f6c59a' },
    say: ['First light upstream.', 'Morning mist on the water.', '朝の川。'] },
];

// Keyword + randomness: matched presets blend together, then everything gets a little jitter.
export function localIdea(text = '', ctx = {}) {
  const t = text.toLowerCase(), ja = isJa(text);
  const has = (w) => (/^[a-z ]+$/.test(w) ? new RegExp(`\\b${w}(?:s|es|y|ing|ed|er)?\\b`).test(t) : t.includes(w));   // "sea" must not match "season"
  let hits = PRESETS.filter((p) => p.words.some(has));
  if (!hits.length) hits = [pick(PRESETS.filter((p) => p.mood.form !== ctx.mood?.form || Math.random() < 0.3))];
  const mood = {};
  // Later presets set colours, form and time; intensities keep the strongest, so "stormy night" stays stormy.
  for (const p of hits) for (const [k, v] of Object.entries(p.mood))
    mood[k] = ['waveHeight', 'flow', 'mist', 'sparkle'].includes(k) && k in mood ? Math.max(mood[k], v) : v;
  for (const [k, d, hi] of [['timeOfDay', 0.04, 1], ['waveHeight', 0.15, 2], ['flow', 0.15, 2], ['mist', 0.08, 1], ['sparkle', 0.1, 1]])
    if (k in mood) mood[k] = jitter(mood[k], d, 0, hi);
  const lines = hits.flatMap((p) => p.say).filter((s) => isJa(s) === ja);
  return { mood, say: pick(lines.length ? lines : hits[0].say) };
}

// ---------- quick local commands (no network) ----------
// Returns a result object, or null when the wish should go to Claude.
export function parseCommand(text, mood = {}) {
  const raw = String(text).trim().replace(/[。．.!！?？、,]+$/u, '').trim(), ja = isJa(raw);
  const t = raw.toLowerCase().replace(/^(please|hey claude|claude),?\s+/, '').replace(/\s+please$/, '');
  if (!t) return null;
  const say = (en, jp) => (ja ? jp : en);

  // views: "go to river", "ocean", "forest", "map" / 川へ, 海に行って, 森, 地図
  let m = t.match(/^(?:(?:go|take me|back|switch)(?: back)? to |show(?: me)? |open )?(?:the )?(river|ocean|sea|forest|map|overview)(?: view| mode)?$/)
    || t.match(/^(川|海|森|地図|マップ)(?:へ|に)?(?:行って|行こう|行く|移動|戻って|見せて)?(?:ください)?$/);
  if (m) {
    const w = m[1];
    if (/^(ocean|sea|海)$/.test(w)) return { view: 'river', mood: { form: 'ocean' }, say: say('Out to the open ocean.', '海へ。') };
    if (/^(river|川)$/.test(w)) return { view: 'river', mood: { form: 'river' }, say: say('To the river.', '川へ。') };
    if (/^(forest|森)$/.test(w)) return { view: 'forest', say: say('Into the forest.', '森へ。') };
    return { view: 'map', say: say('Back to the map.', '地図へ。') };
  }

  // years: "year 2015", "show me 2016", "2015年"
  m = t.match(/^(?:(?:show|go to|jump to|take me to)\s+(?:me\s+)?)?(?:the\s+)?(?:year\s+|in\s+)?((?:19|20)\d\d)$/) || t.match(/^((?:19|20)\d\d)\s*年/);
  if (m) return { year: +m[1], say: say(`The river in ${m[1]}.`, `${m[1]}年の川。`) };

  // search: "search X", "find X", "look for X", "Xを探して"
  m = raw.match(/^(?:search(?: for)?|find|look for|show me pieces about)\s+(.+)$/i) || raw.match(/^(.+?)\s*(?:を|の)?(?:探して|さがして|検索して?)(?:ください)?$/);
  if (m) {
    const q = m[1].replace(/^["'「]|["'」]$/g, '').trim();
    return { search: q, say: say(`Looking for “${q}”.`, `「${q}」を探します。`) };
  }

  // relative nudges
  const rel = {
    calmer: /^(?:make it |a bit |more |even )*(?:calmer|calm down|quieter|gentler)$|^(?:もっと)?(?:穏やかに|静かに)(?:して)?$/,
    stormier: /^(?:make it |a bit |more |even )*(?:stormier|rougher|wilder)$|^(?:もっと)?(?:荒く|激しく|荒れさせて)(?:して)?$/,
    faster: /^(?:make it |a bit |go |flow |even )*faster$|^(?:もっと)?速く(?:して)?$/,
    slower: /^(?:make it |a bit |go |flow |even )*slower$|^(?:もっと)?(?:遅く|ゆっくり)(?:して)?$/,
    brighter: /^(?:make it |a bit |even )*(?:brighter|lighter)$|^(?:もっと)?明るく(?:して)?$/,
    darker: /^(?:make it |a bit |even )*darker$|^(?:もっと)?暗く(?:して)?$/,
  };
  const cur = (k, d) => (Number.isFinite(mood[k]) ? mood[k] : d);
  const tod = cur('timeOfDay', 0.5);
  const nudge = {
    calmer: () => ({ waveHeight: clamp(cur('waveHeight', 1) - 0.4, 0, 2), flow: clamp(cur('flow', 1) - 0.2, 0, 2) }),
    stormier: () => ({ waveHeight: clamp(cur('waveHeight', 1) + 0.4, 0, 2), mist: clamp(cur('mist', 0.3) + 0.1, 0, 1) }),
    faster: () => ({ flow: clamp(cur('flow', 1) + 0.4, 0, 2) }),
    slower: () => ({ flow: clamp(cur('flow', 1) - 0.4, 0, 2) }),
    brighter: () => ({ timeOfDay: tod + clamp(0.5 - tod, -0.12, 0.12), mist: clamp(cur('mist', 0.3) - 0.1, 0, 1) }),
    darker: () => ({ timeOfDay: tod < 0.5 ? Math.max(0, tod - 0.12) : Math.min(0.999, tod + 0.12), sparkle: clamp(cur('sparkle', 0.5) + 0.1, 0, 1) }),
  };
  const lines = { calmer: ['Calmer.', '穏やかに。'], stormier: ['Stormier.', '荒れてきた。'], faster: ['Faster.', '速く。'],
    slower: ['Slower.', 'ゆっくり。'], brighter: ['Brighter.', '明るく。'], darker: ['Darker.', '暗く。'] };
  for (const k in rel) if (rel[k].test(t)) return { mood: nudge[k](), say: say(...lines[k]) };

  // time of day: dawn / noon / dusk / night, 朝 / 昼 / 夕方 / 夜
  const times = [
    [/^(?:dawn|morning|sunrise|朝|夜明け|日の出)$/, 0.25, 'Dawn.', '朝。'],
    [/^(?:noon|midday|day|daytime|昼|正午|日中)$/, 0.5, 'Noon.', '昼。'],
    [/^(?:dusk|sunset|evening|夕方|夕暮れ|夕焼け)$/, 0.75, 'Dusk.', '夕方。'],
    [/^(?:night|midnight|nighttime|夜|真夜中)$/, 0, 'Night.', '夜。'],
  ];
  const bare = t.replace(/^(?:make it |go to |switch to |turn it to |it'?s )/, '').replace(/^(?:the )/, '').replace(/(?:にして|になって|に)$/, '');
  for (const [re, v, en, jp] of times) if (re.test(bare)) return { mood: { timeOfDay: v }, say: say(en, jp) };

  return null;
}
