# Loftwork Map Viewer

An explorable 3D map of everything published on loftwork.com (projects, findings, events, news), organised by the part of society each piece touches.

Open the live site at GitHub Pages. Each dot is a page on loftwork.com; click one to see its links, related work, and the people credited.

This repository holds only the static viewer (`index.html`, `data/items.json`, `thumbs/`). Data was collected from public sitemaps and pages. Positions are placeholders and the map is an early prototype.

Trackpad: two fingers sideways orbit, up and down move through the years, pinch zooms toward the cursor, Shift + two fingers pans.

## River mode

"River" (in the menu under View, or open the page with `?view=river`) turns the archive into the Loftwork river: every piece is a cluster of Gaussian splats drifting downstream through time, oldest upstream, newest at the mouth, where the river opens into the ocean. The year slider, type filters and search work there as on the map; click a cluster to open its card.

The idea bar at the bottom (river mode only) reshapes the scene. Speak with the mic button in the search bar, or type and press Enter:

- **Places:** "go to the river", "ocean", "forest", "map" (also 川へ, 海, 森, 地図)
- **Time:** "show me 2016", "year 2012", "2015年"
- **Search:** "search FabCafe", "take me to the FabCafe pieces"
- **Mood:** "calmer", "stormier", "dawn", "dusk", "night", "noon", or anything freer, like "stormy night ocean" or "a quiet misty morning"
- **✨** asks for a surprise mood.

Short commands are understood in the browser. Anything else goes to Claude if you've added a key, or otherwise to a small offline idea generator, so the bar always does something.

### The Claude key

The key button (🔑) in the idea bar opens a dialog where you paste your own Anthropic API key at runtime. The key is stored only in this browser's `localStorage` and is sent only to `api.anthropic.com`, which the browser calls directly. It is never in this repository or on any other server. Use the same dialog to forget the key. Because the key is kept in the browser, use a key with a low spending limit, and don't add one on a shared computer.
