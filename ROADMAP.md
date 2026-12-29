# Roadmap & Open Work (`sorry-truck`)

This document tracks prioritized future features, lookdev upgrades, performance hardening, and code refactors for **I'm Sorrry!**. It is written so fresh agents and collaborator agents can claim and ship one self-contained PR at a time without overlapping edits or repeating shipped work.

## How to Pick Up a Task

1. Read [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md) first.
2. Run the pre-flight overlap check before creating a branch:
   ```bash
   git fetch origin && gh pr list --state open --json number,title,headRefName,files,labels && gh issue list --state open --label in-progress
   ```
3. Claim non-trivial work early with a Draft PR or an `in-progress` issue listing your target files.
4. Keep every PR scoped to one roadmap ID (for example `feat/p0-1-wave4-render-gif` or `feat/p1-1-timber-boss-trailer`) and honor all hard guardrails:
   - `tests/roadClearance.test.ts` stays green (adjust placement, never weaken the test).
   - Peak draw calls stay under `520` (`scripts/qa_perf_audit.mjs`).
   - Layer 1 / Cab Cam stays `<= 42` draw calls, and any playable rig test enforces `<= 38` visible intact draw calls.
   - All three viewport layout contracts pass (`1280x720`, `390x844`, `844x390`).
   - Heavy post-processing stays scoped to `ultra` (avoid multisampled `HalfFloatType` `EffectComposer` targets on macOS/Metal), and `classic` stays lightweight.
   - `refreshShadowMap` and `allowReflectRender` continue to honor adaptive `perfTier`.
   - Zero secrets, personal emails, local filesystem paths, or generated `docs/qa/*.png` files in commits or PR descriptions.
5. Run full checks before opening/marking a PR ready (`/ready`):
   ```bash
   pnpm run typecheck && pnpm run typecheck:worker && pnpm test && pnpm run build
   ```
   For rendering, HUD, rig, graphics, or physics changes, also run `scripts/qa_e2e_screenshots.mjs` and `scripts/qa_perf_audit.mjs` against local `pnpm start` and visually inspect all three viewport screenshots.

## Shipped Baseline on `main` (Do Not Re-Implement)

- **Wave 1 (`#10`):** Sculpted skull rig with wrapped bandana, 5 instanced PNW bystander archetypes (`BystanderCrowd.ts`), and 3 live broadcast shaders (`COMIC INK`, `FLIR CH.04`, `ARCADE CRT`).
- **Wave 2 (`#11`):** Granular 6-wheel + cab damage (`TruckDamageModel.ts`), 0.85s pit-stop repair bays, and 4 activity-driven Job Forms (`TIMBER HAULER`, `ROAD RAGER`, `FUEL RUNNER`, `CH.04 PIRATE` in `JobFormManager.ts` + `public/assets/models/truck_kits.glb`) with `RollingLogPool.ts`.
- **Wave 3 (`#12`):** Midair collisions (`MidairCollisionSystem.ts`), breakable utility poles, signs, and domino chains (`BreakableDebrisPool.ts`, `PropPhysicsPool.ts`), low-swoop `NewsChopper.ts` swat, and `CH.04 EVIDENCE TAPE` looping highlight GIF exporter (`HighlightRecorder.ts`, `HighlightGifExporter.ts`).
- **Code Health & Restart Pass (`#13`):** Extracted `src/game/SetpieceController.ts` and `src/game/DebugBridge.ts` from `src/main.ts`; fixed second-play restart cleanup (`ParticleSystem.clear()` plus zero-allocation particle tick, `CivilianTraffic.reset()`, `BystanderCrowd.reset()`, and `frameSamples` / `perfTier` reset inside `startNewRun()`); added procedural Pit Viper damage hooks (`HeadlightIntactL/R`, `HeadlightBrokenL/R`, `FrontBumperPivot`, `StackRightPivot` in `PitViperTruckModel.ts`); lowered `LOGGING_UNLOCK_TREES` to `3` with a `RIG KITS / 3 TREES: TIMBER` HUD hint.
- **Wave 4 Render Polish & GIF Craft (`#15`, `P0-1`):** IGN anti-banding dithering, opposite-horizon belt of Venus sky glow, local streetlamp blackout flicker on snapped poles, upgraded rooftop shear debris, sharper ticker transitions, and Bayer-dithered peak-zoom replay GIFs.
- **Restart Smoothness & Soak (`#16`, `P0-2`):** Zero-churn async chunked GIF encoding with cancellation, hot-loop allocation cleanup, hardened Web Share/download states, and `scripts/qa_restart_soak.mjs`.
- **Timber Boss & Tier-2 Job Forms (`#17`, `#21`, `#23`, `P1-1`):** 20-tree Timber Boss red/black flannel cab wrap, articulated tandem logging trailer with `TrailerHitchPhysics.ts`, breakaway tumble animation, shatter hero GIF camera, and Tier-2 evolutions for all 4 Job Forms.
- **Apology Shockwave & Deeper Ultra Lookdev (`#18`, `#20`, `P1-2`):** Fixed police knockback/cooldown FX, sonic-boom ring shaders, richer Ultra PBR materials, and reflector stability.
- **Starting Menu Render Styles (`#22`):** All 7 live broadcast render styles selectable on the title screen.
- **Police GLB Fleet & Overdrive Heat Curve (`#24`, `#25`):** Headless Blender 5.3.1 `state_interceptor.glb` and `heavy_enforcer.glb`, score-scaled overdrive escalation tiers past `$250k`, PIT yaw kicks, Enforcer roadblocks, no passive 5-star HP drain, and `bustedDetail`.
- **Leaderboard PB Upsert & Freshness (`#26`, `P2-7`):** Shared Web-standard validator (`server/leaderboardValidation.ts`), atomic single-slot `player_id_hash` PB upsert across D1 and Node stores, rate-limit/body hardening, non-PII `maxPlausibleScore` rejection logs, and `#rcpt-update-notice` reload banner. Deployed live to `sorry.fwdbias.xyz` after applying `worker/migrations/0002_player_id_hash.sql`.
- **THE_PACK Flame Skeleton Chopper (`#27`):** Selectable 3rd playable rig (`ThePackChopperModel.ts`, `ChopperMechanic.ts`, `VariantFlavor.ts`), wheelie pitch and Grass Clibbins wobble, V-twin engine cadence with continuous phase LFO, `motorcycle_rev` SFX, HOG CAM framing, and busted subtitle wiring.
- **Pit Viper GLB Damage Parity (`#28`, `P1-3`):** Split L/R headlights, centered `FrontBumperPivot` (zero ground clip at full droop), `StackRightPivot`, replay state preservation, and binary GLB contract test (`<= 38` intact visible draw calls).
- **Portable QA Scripts (`P2-1`, pending merge):** `scripts/qa_ultra_blackout.mjs` and `scripts/qa_replay_gif.mjs` (validating all 3 rigs across macOS/Linux/CI via `playwright-core` / `CHROMIUM_PATH`, cropped playfield luminance, HTTP/console/WebGL checks, and `os.tmpdir()` scratch handling).
- **Collision-Reactive Audio (`MusicReactor.ts`):** Already implements cassette pitch-skip dips, demolition LPF beat-drops, ascending E-minor pentatonic streaks, airborne HPF shimmer, low-health tape flutter, and chaos overdrive/cowbell. Build on top of it (`P2-6`) rather than rebuilding it.

## Priority P0 / P1 Status

`P0-1`, `P0-2`, `P1-1`, `P1-2`, `P1-3`, and `P2-7` are shipped on `main`; `P2-1` lands with this PR. Remaining open work is tracked under Priority P2 below.

*(Optional future modeling upgrade: sculpt a Blender 5.3.1 GLB replacement for procedural `ThePackChopperModel.ts`, wire the remaining `VariantFlavor.ts` horn/busted/stunt labels, and make the chopper visor transparent so `GlowingEyePupil` shows through.)*

## Priority P2: Architecture, World & Audio

### `P2-2`: Targeted Monolith Splits

**Goal:** Split the three highest-churn large files into focused, testable modules with zero gameplay behavior change.

**Target files:**
- `src/main.ts` (~2,392 lines): Extract collision/damage orchestration (`src/game/CollisionDirector.ts`) and run-lifecycle/HUD sync (`src/game/RunController.ts`), targeting `< 1,000` lines in `src/main.ts`.
- `src/world/DistrictSpawner.ts` (~2,634 lines): Split landmark mesh factories and district placement rules into `src/world/districts/`, keeping `tests/roadClearance.test.ts` green.
- `src/world/BuildingArchitect.ts` (~2,198 lines): Separate procedural facade/material builders from runtime damage and collapse simulation.

**Acceptance & QA:** Complete as separate behavior-preserving PRs (one file per PR). Static checks, full Vitest suite, `qa_perf_audit.mjs`, and `qa_e2e_screenshots.mjs` all pass unchanged.

### `P2-3`: Destruction & Midair Chaos Polish

**Goal:** Deepen setpiece chain reactions and civilian/crowd reactions without raising draw calls.

**Target files:** `src/game/SetpieceController.ts`, `src/world/PropPhysicsPool.ts`, `src/world/BreakableDebrisPool.ts`, `src/entities/BystanderCrowd.ts`, `src/entities/CivilianTraffic.ts`.

**Scope:** Let snapped utility poles ignite or knock nearby props, make collapsed roofs/towers trap or slow chasing cruisers, and add richer panic scatter/swerve states for bystanders and civilian cars.

### `P2-4`: Extra Zone/Chaos Shaders & Dynamic Weather Shifts

**Goal:** Introduce mid-run visual atmosphere shifts tied to biome zones or wanted level.

**Target files:** `src/render/ColorGradePass.ts`, `src/render/SceneRenderer.ts`, `src/render/ParticleSystem.ts`, `src/ui/HudOverlay.ts`.

**Scope:** Prototype coastal rainstorm, harbor fogbank, or neon nightfall shifts plus optional extra broadcast shader modes. Keep heavy effects gated to `ultra` with clean `classic` fallback and zero blackout/NaN regressions.

### `P2-5`: World Prop, Civilian & Police Model Refinement Pass

**Goal:** Elevate silhouette detail, glass/chrome separation, and material merging across non-hero assets.

**Target files:** `blender/build_civilian_cars.py`, `blender/build_swat_van.py`, `blender/build_world_props.py`, matching `.glb` exports in `public/assets/models/`.

**Scope:** Refine bevels, glazing, trim, and texture contrast while keeping `peakDrawCalls < 520` and verifying re-imported lookdev frames cleanly.

### `P2-6`: Expanded Collision-Reactive Audio

**Goal:** Build job-form identity and climax stingers on top of the existing `MusicReactor.ts`.

**Target files:** `src/audio/MusicReactor.ts`, `src/audio/SfxEngine.ts`, `src/audio/AudioEngine.ts`, `tests/musicReactor.test.ts`.

**Scope:** Add subtle per-Job-Form texture accents (for example twangy slide accents for `TIMBER HAULER`, heavy distorted bass chug for `ROAD RAGER`, broadcast siren synth lead for `CH.04 PIRATE`) plus multi-hit combo and chopper-swat musical stingers. Keep `MusicReactor.ts` pure, headless-safe, and allocation-free.
