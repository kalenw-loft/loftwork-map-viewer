// Voice and the guide's text field: speak (#mic) or type (#ideaInput, in the menu) a command or a wish.
// Quick commands run locally (parseCommand: ride / stop / faster / slower, "tell me about this", "what's it
// linked to", "FabCafe river", "mycelium", years, search, views); everything else goes to Claude (askClaude),
// and the result to applyIdea. Tap #mic to listen / stop, hold it to switch 日本語 ⇄ English. Every element is optional.
import { $, RV } from './state.js';
import { applyIdea, narrate as say } from './idea.js';
import { parseCommand, askClaude, worldContext, surprise, promptForKey, getKey } from './claude.js';

const mic = $('mic'), input = $('ideaInput');
const getMood = () => { try { return RV.m?.getMood?.() || {}; } catch { return {}; } };
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let lang = /^ja\b/i.test(document.documentElement.lang || navigator.language || '') ? 'ja-JP' : 'en-US';
let rec = null, listening = false, busy = false;

const narrate = (text) => say(text, { voice: false });   // status lines (listening…) are never spoken

// The whole pipeline, shared by voice, the text box and window.__idea.
export async function run(text) {
  text = String(text || '').trim();
  if (!text || busy) return null;
  const quick = parseCommand(text, getMood());
  if (quick) { applyIdea(quick); return quick; }
  busy = true; narrate(lang === 'ja-JP' && /[぀-鿿]/.test(text) ? `「${text}」…` : `“${text}” …`);
  try {
    const result = await askClaude(text, await worldContext());
    applyIdea(result);
    return result;
  } finally { busy = false; }
}

// ---------- microphone ----------
function micLabel() {
  if (!mic) return;
  const name = lang === 'ja-JP' ? '日本語' : 'English';
  const label = Recognition ? `${listening ? 'Stop listening' : 'Speak an idea'} (${name}; hold to switch language)` : 'Type an idea (voice not supported here)';
  mic.setAttribute('aria-label', label); mic.title = label;
  mic.setAttribute('aria-pressed', String(listening));
}

function setListening(on) { listening = on; mic?.classList.toggle('listening', on); micLabel(); }

function makeRecognizer() {
  const r = new Recognition();
  r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
  r.onresult = (e) => {
    let said = '', final = false;
    for (const res of e.results) { said += res[0].transcript; final ||= res.isFinal; }
    narrate(said);
    if (final) run(said);
  };
  r.onerror = (e) => {
    narrate({ 'not-allowed': 'Microphone blocked — allow it in the browser, or type an idea',
      'no-speech': 'Didn’t catch that — try again', 'network': 'Voice needs a connection — type an idea' }[e.error] || 'Voice stopped');
  };
  r.onend = () => setListening(false);
  return r;
}

function toggleListening() {
  if (!Recognition) { (input || $('search'))?.focus(); narrate('Voice not supported here — type an idea'); return; }
  if (listening) { rec?.stop(); return; }
  rec ||= makeRecognizer(); rec.lang = lang;
  try { rec.start(); setListening(true); narrate(lang === 'ja-JP' ? '聞いています…' : 'Listening…'); }
  catch { setListening(false); }   // start() throws if a session is still closing
}

function toggleLang() {
  lang = lang === 'ja-JP' ? 'en-US' : 'ja-JP';
  if (listening) rec?.abort();
  micLabel(); narrate(lang === 'ja-JP' ? '音声: 日本語' : 'Voice: English');
}

if (mic) {
  mic.disabled = false; micLabel();
  let hold = null, held = false;
  const cancel = () => { clearTimeout(hold); hold = null; };
  mic.addEventListener('pointerdown', () => {
    held = false; cancel();
    if (Recognition) hold = setTimeout(() => { held = true; toggleLang(); }, 600);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) mic.addEventListener(ev, cancel);
  mic.addEventListener('contextmenu', (e) => e.preventDefault());   // a long press on a phone shouldn't open a menu
  mic.addEventListener('click', () => { if (held) { held = false; return; } toggleListening(); });
}

// ---------- idea bar ----------
input?.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;   // isComposing: Enter that confirms Japanese input
  e.preventDefault(); const text = input.value; input.value = ''; run(text);
});
const surpriseBtn = $('surprise');
surpriseBtn?.addEventListener('click', () => {
  if (busy) return;
  busy = true; surpriseBtn.setAttribute('aria-busy', 'true'); narrate('✨ …');
  surprise().catch((e) => console.error(e)).finally(() => { busy = false; surpriseBtn.removeAttribute('aria-busy'); });
});
const keyBtn = $('claudeKey');
const syncKey = () => keyBtn?.classList.toggle('set', !!getKey());
keyBtn?.addEventListener('click', () => promptForKey().then((on) => { syncKey(); narrate(on ? 'Claude key saved in this browser' : 'Using offline ideas'); }));
syncKey();

window.__idea = { run };
