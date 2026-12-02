// Entry point: loads the data, builds the map and runs the render loop.
import { S, $, calm, RV, MY, GY } from './state.js';
import { scene, camera, renderer, controls, U, ease } from './scene.js';
import { select, setView, setFocus, setYear, loadThumbsInView, syncRide } from './ui.js';
import './search.js';
import './controls.js';
import { build } from './map.js';
import { glowing } from './state.js';
import { applyIdea } from './idea.js';

// The star river, the mycelium, the guide and voice are optional: loaded after everything above, and a
// failure in any of them only turns that feature off (its View button or the mic hides), never the map.
RV.ready = import('./river.js').then((m) => (RV.m = m)).catch((e) => {
  console.error('River mode unavailable:', e); document.body.classList.add('no-river'); return null;
});
MY.ready = import('./mycelium.js').then((m) => (MY.m = m)).catch((e) => {
  console.error('Mycelium view unavailable:', e); document.body.classList.add('no-mycelium'); return null;
});
GY.ready = import('./galaxy.js').then((m) => (GY.m = m)).catch((e) => {
  console.error('Galaxy view unavailable:', e); document.body.classList.add('no-galaxy'); return null;
});
import('./guide.js').catch((e) => console.error('Guide unavailable:', e));
import('./labels.js').catch((e) => console.error('Star labels unavailable:', e));
import('./constellation.js').catch((e) => { console.error('Idea sessions and the trail unavailable:', e); document.body.classList.add('no-ideas'); });
import('./voice.js').catch((e) => { console.error('Voice unavailable:', e); $('mic').hidden = true; });

const riding = () => { try { return !!(RV.built && RV.m.riding?.()); } catch { return false; } };
let frame = 0, wasRiding = false, warned = false;
renderer.setAnimationLoop((now) => {
  if (!calm) U.uTime.value = now / 1000;
  if (S.playing) {
    const yv = S.playing.from + (now - S.playing.t0) / 1000 * 1.1;     // about 18 seconds for the full span
    if (yv >= S.maxYear) { S.playing = null; $('play').textContent = '▶'; }
    $('year').value = Math.min(yv, S.maxYear); setYear(Math.min(yv, S.maxYear));
  }
  const ride = S.mode === 'river' && riding();   // while riding, river.js moves the camera itself
  if (ride !== wasRiding) { wasRiding = ride; syncRide(); }
  const tween = S.tween;
  if (tween && !ride) {
    const k = Math.min(1, (now - tween.t0) / tween.ms), e = ease(k);
    controls.target.lerpVectors(tween.fromT, tween.toT, e); camera.position.lerpVectors(tween.fromE, tween.toE, e);
    if (k >= 1) S.tween = null;
  }
  if (!ride) controls.update();
  try {
    if (S.mode === 'river' && RV.built) {
      RV.m.updateRiver(now / 1000, camera);
      const p = S.selected >= 0 && RV.m.rpos[S.selected];   // pieces may drift, so the ring follows
      if (p && S.ring?.visible) S.ring.position.copy(p);
    } else if (S.mode === 'mycelium' && MY.built) {
      MY.m.updateMycelium(now / 1000, camera);
      const p = S.selected >= 0 && MY.m.mpos[S.selected];
      if (p && S.ring?.visible) S.ring.position.copy(p);
    } else if (S.mode === 'galaxy' && GY.built) {
      GY.m.updateGalaxy(now / 1000, camera);
    }
  } catch (e) { if (!warned) { warned = true; console.error('River / mycelium update failed:', e); } }
  if (S.items && ++frame % 30 === 0) loadThumbsInView();   // about twice a second
  if (S.ring?.visible) S.ring.quaternion.copy(camera.quaternion);
  renderer.render(scene, camera);
});

fetch('data/items.json', { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then(build)
  .catch((e) => {
    console.error(e);
    $('sub').textContent = 'no data'; $('err').style.display = 'block';
    $('err').textContent = `Could not load the map (${e.message}). Run "python3 scripts/build_viewer.py" and open this page through a local server, not as a file.`;
  });

window.__map = { S, scene, camera, controls, U, select, setView, setFocus, applyIdea, get river() { return RV.m; }, get mycelium() { return MY.m; }, get galaxy() { return GY.m; }, get items() { return S.items; }, glowing };   // for the console (window.__constellation: idea sessions and the trail)
