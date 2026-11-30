# River / Ocean splat mode — module contract

A third mode next to `map` and `forest`: **the Loftwork river**, rendered as Gaussian splats.
Every Loftwork/FabCafe piece is a cluster of splats drifting on a river that flows through
time (oldest upstream, newest at the river mouth), which opens into an ocean. Voice and
Claude reshape the environment ("make it dusk", "turn the river into open ocean",
"show me 2016", "take me to the FabCafe pieces").

Same pattern as the forest: the river lives in the same scene, far from the overview, at
`RX = -4000` on x (the forest is at +4000). `S.mode === 'river'` while there.

## js/river.js (owned by the splat agent)

```js
export const RX = -4000;
export function buildRiver();                 // called once after data loads (from map.js build, like buildForest)
export function refreshRiver();               // year slider / type filters / search changed
export function recolorRiver();               // language view toggled
export function updateRiver(timeSec, camera); // every frame while S.mode === 'river' (sorting, waves, flow)
export function entryView(k = 1);             // -> [target: Vector3, eye: Vector3]
export function pieceView(i, from, k = 1);    // -> [target, eye] next to piece i
export const rpos = [];                       // rpos[i]: Vector3 of piece i in the river (for selection ring, flyTo)
export function setMood(spec);                // apply a (partial) Mood, animated over ~2 s
export function getMood();                    // current Mood (plain object)
export const riverFog;                        // THREE.Fog / FogExp2 used while in river mode
```

### Mood (shared by river.js, voice.js, claude.js)

```js
{
  form: 'river' | 'ocean' | 'delta',   // shape of the water body
  timeOfDay: 0..1,                     // 0 midnight, .25 dawn, .5 noon, .75 dusk
  water: '#rrggbb',                    // base water tint
  sky: '#rrggbb',                      // horizon / fog tint
  waveHeight: 0..2,                    // 0 glassy, 1 normal, 2 stormy
  flow: 0..2,                          // speed pieces drift downstream (0 = still)
  mist: 0..1,                          // fog density
  sparkle: 0..1,                       // specular glints / bioluminescence on splats
  narration: string                    // one short line shown on screen (optional)
}
```
Unknown keys are ignored; missing keys keep their current value.

## js/voice.js + js/claude.js (owned by the voice agent)

- `voice.js`: wires the existing `#mic` button (currently disabled) with the Web Speech API
  (`SpeechRecognition || webkitSpeechRecognition`, lang `ja-JP` or `en-US` toggle). Hides the
  button if unsupported. Parses quick local commands first (go to river/ocean/forest/map,
  year N, search X, calmer/stormier, dawn/dusk/night/noon); anything else goes to Claude.
  Also a text input fallback (`#ideaInput`) so it works without a microphone.
- `claude.js`: `export async function askClaude(text, context) -> { mood?: Mood, search?: string, year?: number, view?: 'river'|'forest'|'map', say?: string }`.
  Calls `https://api.anthropic.com/v1/messages` directly from the browser with the
  `anthropic-dangerous-direct-browser-access: true` header and a key the **user pastes at
  runtime** (stored only in `localStorage`, never in the repo). Without a key, falls back
  to `localIdea(text)`, a small offline idea generator, so the feature always works.
  `export function surprise()` — "Claude, give me an idea" button: asks for a new mood.

Dispatch target for both: `import { applyIdea } from './idea.js'` — applyIdea(result)
calls setMood / setView('river') / setYear / search. `idea.js` is owned by the integration agent.

## Integration (owned by the integration agent)

- `index.html`: "River" button in `#views` (data-view="river"), enable `#mic`, an idea bar
  (`#idea`: text input `#ideaInput`, ✨ surprise button `#surprise`, narration line `#narration`,
  key button `#claudeKey`), responsive CSS for phones (≤ 760 px, safe-area insets, 44 px
  touch targets) and big screens (≥ 1600 px, larger type).
- `js/ui.js`: `setMode('river')` / `setView('river')`, fog swap, controls limits (stay above the
  water), selection ring uses `rpos` in river mode.
- `js/state.js`: `at()` / `shownHere()` know about river mode.
- `js/main.js`: call `updateRiver` each frame in river mode.
- `js/map.js`: call `buildRiver()` next to `buildForest()`.
- `js/idea.js`: `applyIdea(result)`.
