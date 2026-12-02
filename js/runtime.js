// The claude.ai Artifact runtime, when the viewer is published as an Artifact: Claude (sample), the mic
// (dictation), saving files (downloads) and a spoken voice (tts), all on the viewer's own Claude account.
// Also db + user: the team's shared keep / dismiss verdicts (feedback.js).
// Elsewhere (GitHub Pages, a local server) window.claude does not exist, every entry stays null, and the page
// uses the pasted API key, the browser's speech APIs and plain downloads instead.
const has = typeof window !== 'undefined' && typeof window.claude?.use === 'function';
export const inArtifact = has;
export const RT = { sample: null, dictation: null, downloads: null, tts: null, db: null, user: null };
const use = (name) => (has ? Promise.resolve(window.claude.use(name)).catch(() => null) : Promise.resolve(null));
// Resolves once every capability has answered (null = not offered here; decided within about ten seconds).
export const ready = Promise.all(Object.keys(RT).map((k) => use(k).then((v) => { RT[k] = v || null; }))).then(() => RT);
