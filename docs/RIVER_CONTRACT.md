# Star river + Mycelium — module contract (v2)

> Since the Dec 2026 sync from `loftwork-map`, a third view, `js/galaxy.js` (`GY` in state.js), follows the same pattern. The Loftwork forest and the Languages view were removed. See [VISION.md](VISION.md) for what the tool is for.

The painterly splat river is replaced. Look: **fine points only** — tiny, crisp, additive
star points like the original map (same palette: `S.D.groups[].color`, FabCafe `#D81C19` /
`FAB_WHITE`, background `#07080c`). No big soft splats, no sky dome, no painted water.

Two new modes besides `map` and `forest`:

1. **`river`: a river of stars you ride through.** A 3D river of fine points flowing through
   time (oldest work upstream → newest at the mouth). There are **two rivers**: the Loftwork
   river and the FabCafe river (FabCafe = items with `d === S.FAB`; its lanes follow
   `fc` = city). `S.river = 'loftwork' | 'fabcafe'` picks one; the existing `#tabs`
   (Loftwork / FabCafe switch) changes it while in river mode. Each piece is a brighter star in
   its domain colour, lanes by domain (FabCafe: by city). Faint star-dust streams flow along the
   current. While riding, **link threads** (thin lines) light up from the piece you pass to
   the pieces it is linked to: `neighbours[i]` (related), `byPerson`, `byClient`, shared tags
   `it.g` — even if they're far up/downstream.
2. **`mycelium`: a fungal network as an alternate view of all groupings.** Every domain
   (Loftwork domains + FabCafe) is a colony; pieces are nodes; hyphae (branching filaments
   drawn as fine points/lines) grow between linked pieces and toward each colony's core, with
   a few long cords bridging colonies (`D.bridges.domains` = [a, b, count]). Slow nutrient
   pulses travel along hyphae. Grows in over time following the year slider.

Placement, like the forest: river at `x = RX = -4000`, mycelium at `z = MZ = -4000` (x = 0).

## js/river.js (star-river agent) — replaces the old file entirely

```js
export const RX = -4000;
export function buildRiver();                  // both rivers, once after data loads
export function setRiver(which);               // 'loftwork' | 'fabcafe'
export function refreshRiver(); export function recolorRiver();
export function updateRiver(timeSec, camera);  // every frame in river mode
export function setRiverVisible(on);
export function entryView(k = 1);              // -> [target, eye] at the source of the current river
export function pieceView(i, from, k = 1);
export const rpos = [];                        // rpos[i] for pieces in either river
export const riverFog;                         // FogExp2, dark #07080c
// riding
export function ride(on);                      // camera follows the river spline (gentle bank/sway)
export function setRideSpeed(x);               // 0..3, 1 = default (~60 s source→mouth)
export function riding();                      // bool
export function onPass(fn);                    // fn(i) called when the rider passes piece i (nearest, within ~6 units)
export function linkThreads(i, kinds);         // light threads from i; kinds: {related, people, client, tags}
// mood (kept small): { flow 0..2, twinkle 0..1, density 0..1, hue: '#rrggbb' tint, narration }
export function setMood(spec); export function getMood();
```
During a ride the river module moves the camera itself (main.js skips OrbitControls while
`riding()`); any user drag/scroll ends the ride (controls.js calls `ride(false)`).

## js/mycelium.js (mycelium agent)

```js
export const MZ = -4000;
export function buildMycelium(); export function refreshMycelium(); export function recolorMycelium();
export function updateMycelium(timeSec, camera); export function setMyceliumVisible(on);
export function entryView(k = 1); export function pieceView(i, from, k = 1); export function colonyView(d, k = 1);
export const mpos = [];
```

## Guide, voice, integration (guide agent)

- `js/guide.js`: hooks `onPass(i)` → shows the piece's card (existing `select(i, false)`), lights
  its link threads, and **talks**: a narration line built from data ("2015 · FabCafe Global
  website — 3 more with this client, 2 people in common with …"), and, when a Claude key is set,
  a short Claude-written line linking it to the previous pieces passed (`askAbout(piece, recent,
  links)` added to claude.js). Optional speech output via `speechSynthesis` (toggle).
- Voice commands: ride / stop / faster / slower, "tell me about this", "what's it linked to",
  "FabCafe river" / "Loftwork river", "mycelium" / "菌糸", plus existing year/search/view.
- UI: keep the original look. Views pills: Everything · Loftwork forest · FabCafe · Star river ·
  Mycelium · Languages · Walk. A small ride control (▶ Ride / speed) and a single quiet narration
  line; mic stays in the search bar. Drop the heavy idea bar styling (keep `#ideaInput` only as a
  slim optional field or remove it; ✨ and 🔑 can live in the menu).
```
