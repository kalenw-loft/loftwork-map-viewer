// Voice and the guide's text field: speak (#mic) or type (#ideaInput, in the menu) a command or a wish.
// Quick commands run locally (parseCommand: ride / stop / faster / slower, "tell me about this", "what's it
// linked to", "FabCafe river", "mycelium", years, search, views); everything else goes to Claude (askClaude),
// and the result to applyIdea. Tap #mic to listen / stop, hold it to switch 日本語 ⇄ English. Every element is optional.
import { $, RV } from './state.js';
import { applyIdea, narrate as say } from './idea.js';
import { parseCommand, askClaude, worldContext, surprise, promptForKey, getKey, viaRuntime } from './claude.js';
import { RT, ready, inArtifact } from './runtime.js';

const mic = $('mic'), input = $('search');   // the master search bar: searches, commands and whole ideas
import { isLiveSearch, applyFilter } from './search.js';
const getMood = () => { try { return RV.m?.getMood?.() || {}; } catch { return {}; } };
// In an Artifact the browser's own recognizer has no microphone; the runtime's dictation (if offered) takes its place.
const Recognition = inArtifact ? null : window.SpeechRecognition || window.webkitSpeechRecognition;
let dict = null, heard = '';
let lang = /^ja\b/i.test(document.documentElement.lang || navigator.language || '') ? 'ja-JP' : 'en-US';
let rec = null, listening = false, busy = false;

const narrate = (text) => say(text, { voice: false });   // status lines (listening…) are never spoken

// An idea, not a command or a mood: "idea: …", or several words that name things the archive knows about
// (tags, domains, places, materials…) and that don't start like a command ("make it…", "go to…").
const ideasModule = () => import('./constellation.js').catch(() => null);
function looksLikeIdea(text, ideas) {
  if (/^\s*(?:idea|アイデア|アイディア)\s*[:：]/i.test(text)) return true;
  if (/^(?:make|turn|go|switch|show|take|let'?s|set|play|ride|search|find)\b/i.test(text.trim())) return false;
  const long = /[぀-鿿]/.test(text) ? text.replace(/\s/g, '').length >= 8 : text.trim().split(/\s+/).length >= 4;
  return long && ideas.ideaWeight(text) >= 1;
}

// The whole pipeline, shared by voice, the search bar and window.__idea: a command runs; a whole idea finds its
// cases; a few words are a search; any other sentence is a wish for the scene, for Claude.
export async function run(text) {
  text = String(text || '').trim();
  if (!text || busy) return null;
  const quick = parseCommand(text, getMood());
  if (quick) {
    if (quick.search === undefined && input && input.value.trim() === text) { input.value = ''; applyFilter(); }   // the command is done: free the bar
    applyIdea(quick); return quick;
  }
  if (isLiveSearch(text) && !/^\s*(?:idea|アイデア|アイディア)\s*[:：]/i.test(text)) {
    if (input && input.value.trim() !== text) { input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })); }
    return { search: text };
  }
  // A whole idea ("a community lab for a regional university") becomes a constellation of real pieces.
  const ideas = await ideasModule();
  if (ideas && looksLikeIdea(text, ideas)) return ideas.runIdea(text);
  busy = true; narrate(lang === 'ja-JP' && /[぀-鿿]/.test(text) ? `「${text}」…` : `“${text}” …`);
  try {
    const result = await askClaude(text, await worldContext());
    if (input && input.value.trim() === text) { input.value = ''; applyFilter(); }   // a wish for the scene, now done
    applyIdea(result);
    return result;
  } finally { busy = false; }
}

// ---------- microphone ----------
function micLabel() {
  if (!mic) return;
  const name = lang === 'ja-JP' ? '日本語' : 'English';
  const label = Recognition || dict ? `${listening ? 'Stop listening' : 'Speak an idea'} (${name}; hold to switch language)` : 'Type an idea (voice not supported here)';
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
  if (dict) {   // start() straight from the click: nothing is awaited before it
    if (listening) { dict.stop().catch(() => {}); return; }
    heard = '';
    dict.start({ language: lang === 'ja-JP' ? 'ja' : 'en' }).catch((e) => {
      if (e?.code === 'not_granted' || e?.code === 'unavailable') { dict = null; micLabel(); narrate('Voice is off here — type an idea'); }
    });
    return;
  }
  if (!Recognition) { input?.focus(); narrate('Voice not supported here — type an idea'); return; }
  if (listening) { rec?.stop(); return; }
  rec ||= makeRecognizer(); rec.lang = lang;
  try { rec.start(); setListening(true); narrate(lang === 'ja-JP' ? '聞いています…' : 'Listening…'); }
  catch { setListening(false); }   // start() throws if a session is still closing
}

function toggleLang() {
  lang = lang === 'ja-JP' ? 'en-US' : 'ja-JP';
  if (listening) { rec?.abort(); dict?.stop().catch(() => {}); }
  micLabel(); narrate(lang === 'ja-JP' ? '音声: 日本語' : 'Voice: English');
}

if (mic) {
  mic.disabled = false; micLabel();
  let hold = null, held = false;
  const cancel = () => { clearTimeout(hold); hold = null; };
  mic.addEventListener('pointerdown', () => {
    held = false; cancel();
    if (Recognition || dict) hold = setTimeout(() => { held = true; toggleLang(); }, 600);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) mic.addEventListener(ev, cancel);
  mic.addEventListener('contextmenu', (e) => e.preventDefault());   // a long press on a phone shouldn't open a menu
  mic.addEventListener('click', () => { if (held) { held = false; return; } toggleListening(); });
}

// ---------- idea bar ----------
input?.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;   // isComposing: Enter that confirms Japanese input
  e.preventDefault(); run(input.value);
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

// The Artifact runtime: Claude needs no key (hide 🔑), and the mic listens through dictation.
ready.then(() => {
  if (viaRuntime() && keyBtn) keyBtn.hidden = true;
  if (!RT.dictation) return;
  dict = RT.dictation; micLabel();
  dict.onPartial(({ text }) => narrate(`${heard} ${text}`.trim()));
  dict.onFinal(({ text }) => { heard = `${heard} ${text}`.trim(); narrate(heard); });
  dict.onState(({ state }) => {
    setListening(state === 'starting' || state === 'listening' || state === 'finishing');
    if (state === 'listening') narrate(lang === 'ja-JP' ? '聞いています…' : 'Listening…');
    if (state === 'idle' && heard.trim()) { const said = heard; heard = ''; run(said); }
  });
});

window.__idea = { run };
