# Loftwork Map Viewer

A tool for walking people through Loftwork's public work together: start from an idea (with a client or on your own), talk it through with Claude by voice or text, see it become a map of related dots, then read the case studies those dots lead to. See [docs/VISION.md](docs/VISION.md).

An explorable 3D map of everything published on loftwork.com (projects, findings, events, news), organised by the part of society each piece touches.

Open the live site at GitHub Pages. Each dot is a page on loftwork.com; click one to see its links, related work, and the people credited.

This repository holds only the static viewer (`index.html`, `data/items.json`, `thumbs/`). Data was collected from public sitemaps and pages. Positions are placeholders and the map is an early prototype.

Trackpad: two fingers sideways orbit, up and down move through the years, pinch zooms toward the cursor, Shift + two fingers pans.

## Star river

"Star river" (in the menu under View, or open the page with `?view=river`) turns the archive into a river of fine star points flowing through time: oldest work upstream, newest at the mouth. Every piece is a brighter star in its domain's colour, in lanes by domain, with faint star dust streaming along the current. The year slider, type filters and search work there as on the map; click a star to open its card.

There are two rivers: the **Loftwork river** and the **FabCafe river** (lanes by city). On the river, the Loftwork / FabCafe switch at the top right picks one; `?view=fabcafe-river` opens the FabCafe river directly.

### Riding

Press **▶ Ride** in the timeline bar (or the space bar) to float down the river; the speed button cycles 0.5× / 1× / 2×. Any drag, scroll or touch hands the camera back to you. As you pass a piece:

- its card opens (without flying anywhere),
- thin threads light up from it to the work it is linked to — linked pages, the same client, the same people, shared themes — even far up- or downstream,
- the guide says one quiet line above the timeline, built from the data, e.g. “2015 · FabCafe Tokyo — Website renewal. Linked: 3 with the same client, 2 people in common with ‘…’”. Links to the pieces you just passed come first.

With a Claude key and **💬 Claude talks** on (the default), Claude replaces that line with one spoken-style sentence connecting the piece to the last few you passed (one request at a time, using a small, fast model; dropped if you have already moved on). **🔊 Speak** in the menu reads the lines aloud with the browser's own speech (off by default; Japanese lines in a Japanese voice).

## Galaxy

"Galaxy" (`?view=galaxy`) shows every piece as a star. Loftwork is a spiral galaxy with one arm per domain, and FabCafe is a small companion galaxy with one arm per city. The oldest work glows in the core and the newest sits on the rim. Zoom out to see it whole, or pick a domain to fly to its arm. Walk ▸ drifts from star to star.

## Mycelium

"Mycelium" (`?view=mycelium`) is an alternate view of all the groupings: every domain, and FabCafe, is a fungal colony; pieces are nodes, hyphae grow between linked work and toward each colony's core, and a few long cords join colonies that share work. It grows in with the year slider. Picking a domain flies to its colony.

## Voice and commands

Tap the mic in the search bar and speak (hold it to switch 日本語 ⇄ English), or type in the Guide field in the menu and press Enter:

- **Ride:** “ride”, “stop”, “faster”, “slower” (乗って, 止まって, 速く, 遅く)
- **Guide:** “tell me about this” (これは何), “what's it linked to” (何とつながってる)
- **Places:** “FabCafe river”, “Loftwork river”, “river”, “mycelium” / “fungi” (菌糸), “galaxy” (銀河), “map”
- **Time:** “show me 2016”, “year 2012”, “2015年”
- **Search:** “search FabCafe”, “take me to the FabCafe pieces”
- **Mood of the river:** “calmer”, “livelier”, “more stars”, “fewer stars”, “dusk”, “night”, or anything freer, like “a quiet misty morning”
- **✨ Surprise** in the menu asks for a surprise mood.

Short commands are understood in the browser. Anything else goes to Claude if you've added a key, or otherwise to a small offline idea generator, so it always does something.

### The Claude key

**🔑 Claude key** in the menu opens a dialog where you paste your own Anthropic API key at runtime. The key is stored only in this browser's `localStorage` and is sent only to `api.anthropic.com`, which the browser calls directly. It is never in this repository or on any other server. Use the same dialog to forget the key. Because the key is kept in the browser, use a key with a low spending limit, and don't add one on a shared computer.
