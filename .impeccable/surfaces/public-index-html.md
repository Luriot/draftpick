---
version: 1
slug: "public-index-html"
primary_target: "public/index.html"
related_targets: ["public/app.js","public/styles.css"]
---

# Surface brief — DraftPick desktop draft deck

## Scope and mode

- Primary target: public/index.html (desktop Tauri/WebView2 shell, 1200×720).
- Mode: Operate. The player is mid-champ-select and must decide fast.
- Related: public/app.js, public/styles.css, server.mjs, src/engine.mjs.

## Audience, task, proof, constraints

- EUW ranked player, client open, wants the best pick/ban for their role in seconds.
- Must see both teams, inferred enemy roles (adjustable), composition balance, and a shelf of pick options.
- Real content only: champion art, rank, patch, winrate/efficiency, readable reasons.
- Keep: full pick list/search, pre-selection, ban targeting, data refresh, demo, guide.
- No overlay, no always-on-top, no automated pick/ban, no mastery in pick ranking.
- Win probability is an explicitly labelled heuristic estimate, not a prediction.

## Chosen direction

Pinned by the user: strongly DPM-like. A dark draft command deck: left barre compacte, champion art as data, probability band, composition radar, and a bottom shelf of champion cards. DPM is a reference for density and hierarchy, never a source of assets.

## Memorable moment

The enemy role guesses visibly settle as champions lock; the player can pin a role manually and the whole deck (matchup, radar, bans, pick shelf) re-reads instantly.

## Direction contract

THESIS: DraftPick becomes a live command deck for champ select, not a stack of cards or a stats page. The screen answers “what do I pick, why, and what could go wrong” in one scan.

OWN-WORLD: Graphite-black ground, blue and red team fields, restrained gold accent, champion splash art cropped as structural plates, compact measured labels, a left barre compacte, and a red/blue probability band. DPM-like density, DraftPick’s own diamond identity and data language.

STORY: Scan both teams and the role guesses; read the composition balance and estimated odds; choose from the pick shelf; open the selected pick’s reasons; adjust an enemy role when the inference is wrong.

FIRST VIEWPORT: 1200×720. Left barre compacte 190px with brand, version, Draft/Guide/Releases/Data, account rank. Main: phase/timer header; five enemy portrait cards with role pills; ally five compact cards; a centered win-estimate bar and radar; selected-pick detail strip; a bottom shelf of eight large champion cards with efficiency deltas and “Tous les picks”.

FORM: Pinned reference, code-led. DPM-like dashboard, Operate mode. seed: none (pinned by user).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
