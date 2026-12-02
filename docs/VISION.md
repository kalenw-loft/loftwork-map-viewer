# What this is for

A tool for **walking people through simulations together** and **building connections between
articles as case studies**. Two people, often Loftwork and a client, sit in front of it and go
from a loose idea to real precedents from Loftwork's and FabCafe's public work.

## The journey

1. **Start from an idea.** It can come from a client conversation or from yourself ("a
   community space for a university", "upcycling materials with local makers").
2. **Talk it through with Claude** by voice (EN / 日本語) or text. Claude asks or infers what
   matters (domain, scale, place, year range, people) and turns the idea into a query on the
   archive.
3. **See it as a dot map, or an early splat.** The relevant pieces light up as fine points
   in the current view (map, star river, galaxy, mycelium). Threads show how they connect:
   related pages, the same client, the same people, shared themes. This is a rough sketch of
   the idea's neighbourhood, not a finished render.
4. **Explore the case studies.** Ride or walk through the lit pieces together. The guide
   narrates each one and why it links to the last. Open a card and read the full case study
   on loftwork.com.
5. **Leave with ideas.** A short list of case studies and the connections between them, as
   material for the next conversation.

## Principles

- **Shared, not solo.** It's built to be driven in a room or on a call. It reads well on a
  big screen and works on a phone.
- **Fine points, not polish.** Fuzzy, early and explorable beats rendered and final. Dots
  and points are the language of the "sim".
- **Grounded in public content.** Every claim links back to a real page on loftwork.com.
  Claude connects and narrates; it does not invent projects.
- **Voice first, text always.** Everything that can be said can also be typed.
- **Keys stay with the user.** The Claude key is pasted at runtime and kept in the browser.

## Where things stand (Dec 2026)

| Step | Today |
|---|---|
| Idea → Claude | Voice and text go to Claude (`claude.js` `shape_world`). It can set a search, year, view, river, ride and mood. |
| Dot map / early splat | Search lights matching dots in every view, and link threads show connections on the star river. |
| Explore case studies | Ride (star river) or Walk (galaxy and others) passes pieces, opens their cards and narrates the links (`guide.js`). |
| Leave with ideas | **Not built yet.** No saved trail or exportable list of case studies. |

Gaps worth building next:
- **An idea session.** Claude turns a whole idea, not just one command, into a set of
  relevant pieces with a reason for each. Those pieces light up together as the idea's
  constellation.
- **A trail.** The pieces you visited and the threads between them, saved as a shareable
  list or page.

The viewer code is synced from the private `loftwork-map` repo ("Sync viewer from
loftwork-map …" commits). Build new features there, so a later sync doesn't overwrite them.
