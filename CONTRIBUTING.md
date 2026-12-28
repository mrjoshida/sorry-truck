# Contributing to I'm Sorrry!

Pull requests, new world setpieces, vehicles, powerups, audio ideas, and bug fixes are welcome.

## Quick Local Setup

You do **not** need a Cloudflare account, Wrangler login, or D1 database to develop locally. The local API server automatically stores leaderboard entries in a gitignored `.local-leaderboard.json` file.

1. Fork [mrjoshida/sorry-truck](https://github.com/mrjoshida/sorry-truck) and clone your fork.
2. Install dependencies (Node 20+ and pnpm 9+):

```bash
pnpm install
```

3. Run the local API server and Vite dev server in two terminals:

```bash
pnpm dev:server   # Local Hono API on http://127.0.0.1:8080
pnpm dev          # Vite frontend on http://127.0.0.1:5173 (proxies /api to :8080)
```

4. Create a descriptive feature branch off `main`:

```bash
git checkout -b feat/my-cool-setpiece
```

See [ROADMAP.md](ROADMAP.md) for prioritized open features, lookdev upgrades, and code refinement tasks (plus what is already shipped on `main`).

## Project Map

- `src/main.ts`: main simulation loop, input/HUD orchestration, and run lifecycle.
- `src/game/`: extracted setpiece orchestration (`SetpieceController.ts`) and QA/test debug bridge (`DebugBridge.ts`, `window.__sorryTruck`).
- `src/core/`: game state, mission/stunt/powerup logic, Job Forms (`JobFormManager.ts`), granular 6-wheel/cab damage (`TruckDamageModel.ts`), rolling highlight capture (`HighlightRecorder.ts`), build versioning (`BuildVersion.ts`), and graphics quality (`GraphicsQuality.ts`).
- `src/world/`: Small Earth spherical math (`PlanetMath.ts`), terrain & Harbor Bay constants (`PlanetBuilder.ts`), animated Ultra water dome (`HarborWater.ts`), road network (`RoadNetwork.ts`), districts and landmarks (`DistrictSpawner.ts`), destructible buildings (`BuildingArchitect.ts`), trees (`TreeForest.ts`), directional ramps (`RampPhysics.ts`), midair collisions (`MidairCollisionSystem.ts`), breakable props and debris (`PropPhysicsPool.ts`, `BreakableDebrisPool.ts`), and interactive setpiece state machines (`WorldSetpieces.ts`, `WaterTowerCollapse.ts`, `CanopyCollapse.ts`).
- `src/entities/`: hero truck physics (`SorryTruck.ts`), procedural Pit Viper rig (`PitViperTruckModel.ts`), rolling timber logs (`RollingLogPool.ts`), police chase & wreck pool (`PoliceDirector.ts`), civilian traffic (`CivilianTraffic.ts`), News Chopper (`NewsChopper.ts`), and instanced bystanders (`BystanderCrowd.ts`).
- `src/render/`: WebGL2 post-processing (`SceneRenderer.ts`, `ColorGradePass.ts`), wet-road planar reflections (`PlanarRoadReflector.ts`), zero-point-light glow pools (`DuskLightPools.ts`), Cab Cam inset (`FacecamRenderer.ts`), highlight replay GIF encoder (`HighlightGifExporter.ts`), particles, and skid marks.
- `src/ui/`: HUD (`HudOverlay.ts`), native `<dialog>` modals (`LeaderboardModal.ts`), Photo Mode (`PhotoMode.ts`), touch controls (`TouchControls.ts`), and shareable postcards (`TicketPostcard.ts`).
- `src/audio/`: Web Audio voice arc, procedural engine/rim-scrape SFX, and reactive chase music (`AudioEngine.ts`, `MusicReactor.ts`).
- `worker/` & `server/`: Cloudflare Worker (D1 leaderboard) and local Hono dev server. Keep validation rules in `worker/index.ts` and `server/app.ts` in sync.
- `blender/`: headless Blender Python scripts that generate the `.glb` models in `public/assets/models/` (see `blender/README.md`).
- `tests/`: Vitest unit and regression tests.

## Important Guardrails

- **Keep roads clear:** `tests/roadClearance.test.ts` verifies that all 13 OBB footprint points of every building, barn, silo, billboard, container stack, and landmark stay off roads, shoulders, and roundabouts. Do not weaken this test; adjust placement logic instead.
- **Respect total draw-call budget (`< 520` peak):** Merge static geometry, reuse `InstancedMesh` pools, avoid per-frame material cloning, and avoid adding unnecessary shadow casters.
- **Respect Layer 1 / Cab Cam draw-call budget (`<= 42`):** New playable truck rigs must merge static sub-meshes by shared material (including splitting multi-material boxes by `geometry.groups`), lazily build optional variants on first selection instead of during initial boot, and include a Vitest assertion enforcing visible intact draw calls `<= 38` (see `tests/pitViperTruck.test.ts`).
- **Verify all three viewport layout contracts:**
  - Desktop (`1280x720`): keep `.title-actions` on one line and keep tilted `.title-sticker` clear of pickers (`gap: 24px`).
  - Mobile portrait (`390x844`): keep `.top-utility-bar` at 5 pills so it never collides with `.hud-top-right` wanted stars or `$OWED`, and anchor title options below the hero truck so the cab stays unobstructed.
  - Phone landscape (`844x390`): hide `.hud-pill-gfx` so the top bar clears the centered `.mission-card`, and lay title pickers side-by-side so nothing overflows vertically.
- **Honor adaptive `perfTier` & GPU hygiene:** New graphics modes must respect `refreshShadowMap` and `allowReflectRender` (never force hardcoded 60Hz shadow or reflector overrides when `perfTier` steps down to `medium` or `low`). Scope heavy post-processing (such as desktop SMAA; avoid multisampled `HalfFloatType` `EffectComposer` render targets on macOS/Metal) to `ultra` so `classic` stays lightweight, skip redundant startup texture/material work when `classic` is active, and dispose temporary geometries, materials, and PMREM scenes immediately after use.
- **Share world constants:** Import shared coordinates and radii (such as `HARBOR_LAT`, `HARBOR_LON`, and `HARBOR_WATER_ANGLE` from `src/world/PlanetBuilder.ts`) instead of duplicating magic numbers across modules.
- **Pure state machines:** Keep new gameplay mechanics and setpiece state machines headless-safe (no Three.js or DOM dependency where avoidable) so they are easy to unit-test in Vitest.
- **No secrets or local paths:** Never commit `.env` files, personal absolute paths, or generated `docs/qa/*.png` artifacts.

## Multi-Agent PR Coordination

Read the **Multi-Agent PR Coordination Protocol** in `AGENTS.md` before opening or reviewing a PR. In short: run the pre-flight open-PR check so work never overlaps, claim non-trivial work early with a Draft PR or `in-progress` issue, leave branch edits strictly to the PR author, comment `/ready` when opening a PR or pushing fixes (runs overlap check, flips to `agent:reviewer-turn`, and alerts Discord), and comment `/author-turn` after reviewing (flips to `agent:author-turn`, enforces the 3-round limit, and alerts Discord).

## Before Opening a Pull Request

Run the full local verification suite (the same checks run automatically in GitHub Actions CI):

```bash
pnpm run typecheck
pnpm run typecheck:worker
pnpm test
pnpm run build
```

If you changed rendering, HUD layout, graphics modes, rigs, or physics, start the local production server (`pnpm start`) and run both automated browser suites on desktop, mobile portrait, and phone landscape before opening your PR:

```bash
node scripts/qa_e2e_screenshots.mjs
QA_URL=http://127.0.0.1:8080 node scripts/qa_perf_audit.mjs
```

Visually inspect screenshots on `1280x720`, `390x844`, and `844x390` (checking zero clipping/overlaps and Cab Cam framing), and include a screenshot or short clip in your PR description. Make sure you do not commit newly generated `docs/qa/*.png` files.

### Git Author Identity

Before committing, configure your git email to your GitHub email or your GitHub `users.noreply.github.com` address (not a local `.lan` hostname) so commits link cleanly to your GitHub profile:

```bash
git config user.email "<id>+<username>@users.noreply.github.com"
```

## Deployment Note

Merges to `main` are deployed to [sorry.fwdbias.xyz](https://sorry.fwdbias.xyz) by the repository maintainer. Contributors do not need Cloudflare credentials.
