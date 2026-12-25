# Asset Credits & License Gate

Rule: **nothing ships in `novice-web` unless it is listed here with a verified,
redistributable license.** Any asset not listed is banned, including any
`.glb`/`.gltf`/texture/audio pulled from `r2-pub.rork.com` (terms unstated →
banned; remote fetches are disabled at build + CSP level).

## Current inventory

| Asset | Type | Source | License |
|---|---|---|---|
| All 3D figures, board, hub geometry | Procedural three.js geometry (`BoxGeometry`, `CylinderGeometry`, `SphereGeometry`, `LatheGeometry`) | Generated in-code at runtime (`components/`) | Original work, no third-party rights |
| Checker/marble surface textures | Procedural `CanvasTexture` (drawn in `components/textures.ts`) | Generated in-code at runtime | Original work, no third-party rights |
| Phase 2.5 world kit: sunset sky shader, fog, lamps, glow/beam sprites, skyline | Procedural GLSL `ShaderMaterial` + `InstancedMesh` (`components/world/WorldKit.tsx`) | Generated in-code at runtime | Original work, no third-party rights |
| Cobblestone / grass / concrete / asphalt / window / 1024px board textures | Procedural `CanvasTexture` (`components/world/proceduralTextures.ts`) | Generated in-code at runtime | Original work, no third-party rights |
| Roblox-style avatar rig, crown / knight helmet / neon aura, Fork Wraith rig, stone table, gold corona, yellow taxis, marble arch, fountain | Procedural three.js geometry (`components/AvatarFigure.tsx`, `components/world/ForkWraith.tsx`, `components/world/Taxis.tsx`, `components/ParkScene.tsx`) | Generated in-code at runtime | Original work, no third-party rights (blocky style only; no Roblox assets or trademarks used) |
| Locker item card art (crown, avatar, army set, clubhouse, emote, throne) | Procedural canvas drawing (`components/ItemArt.tsx`) | Generated in-code at runtime | Original work, replaces OS emoji |

## Approved external sources (verified CC0, add before use)

| Source | License | Verified |
|---|---|---|
| Kenney (kenney.nl) asset packs | CC0 1.0 | pack-by-pack re-verify required before import |
| Quaternius universal packs | CC0 1.0 | pack-by-pack re-verify required before import |
| Toytown `assets/models/generic` + `props` | CC0-1.0 | VERIFIED in-session: `LICENSES.md` per-file provenance table, procedural origin (`assets/generator/generate_models.py`), repo pushed 2026-12-16 |

## Data assets (Phase 4A)

| Asset | Type | Source | License |
|---|---|---|---|
| `db/seed/lichess_puzzles_2000.csv` — 2,000-puzzle slice (rated 400-1200, RatingDeviation ≤ 90, NbPlays ≥ 100, seven kid-safe motifs) | Puzzle database slice (tabular text) | [database.lichess.org](https://database.lichess.org) official puzzle dump, filtered by `scripts/../fastapi` Phase 4A pipeline | **CC0-1.0** (Lichess puzzle database is dedicated to the public domain; no attribution required) |
| Boss-calibration corpus — 2026-11 standard-rated game PGN subset (Rapid/Classical, Elo-bucketed via `scripts/filter_games_sub1100.py`) | Transient build-time corpus (not shipped; only fitted constants in `fastapi/models/boss_calibration.json`) | [database.lichess.org](https://database.lichess.org) standard-rated monthly dump | **CC0-1.0** (Open Database License CC0 for database contents; game data published under CC0 by Lichess) |

## Vendored third-party assets (shipped in public/models/toytown/)

| File | License | Provenance |
|---|---|---|
| bungalow.glb, cafe.glb, apartment.glb, church.glb, bank.glb, library.glb, shop.glb, pub.glb, tree.glb, manifest.json | CC0-1.0 (no attribution required) | bpowerie25/Toytown `assets/models/` — procedural generator output, ≤2,000 tris/model, Y-up metres |

## Code mechanics (MIT, attribution preserved)

| Mechanic in Novice | Derived from | License |
|---|---|---|
| GTA Minimap Radar HUD (round radar, building footprints, heading arrow) | mikenevermiss/midnight-grid `drawMap` + `buildingsInfo` | MIT — re-authored, not copied |
| Heat Streak Stars 1-5 HUD/state | midnight-grid wanted-stars (`setWanted`/`hudStars`) | MIT — re-authored; polarity INVERTED: stars are earned by beating Street Boss tables, never by misbehaving |
| Boss-win landmark-claim loop → turf_zones | willgdjones/grand-tech-auto-sf claim loop | MIT — re-authored server-side (Colyseus → FastAPI /internal/turf/claim → turf_zones.controlling_crew_id) |
| Perimeter taxi traffic loop (time-based lane following, rounded-rect lane) | mikenevermiss/midnight-grid traffic cars | MIT — re-authored (`components/world/Taxis.tsx`); no models or textures copied |
| Arc-lift piece move, capture shatter burst, short camera shake | alexngdev99/rork-medieval-3d-chess | MIT (per GitHub license record) — code mechanics only, re-authored (`ChessPiece.tsx` `arc` prop, `ChessTableScene.tsx` `ShatterBurst`/`TableCamera`); NO `r2-pub.rork.com` assets used |

## Banned

| Source | Reason |
|---|---|
| `r2-pub.rork.com` | Remote GLB host with unstated license terms; fetches disabled (fix 2) |
| Castle models by Jarlan Perez | CC-BY 3.0 requires attribution per-use; not CC0 — needs a CREDITS row per file before shipping |
| Any repo without a LICENSE file | All-rights-reserved; clean-room teardown only |
