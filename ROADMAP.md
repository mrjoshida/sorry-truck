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
- **Collision-Reactive Audio (`MusicReactor.ts`):** Already implements cassette pitch-skip dips, demolition LPF beat-drops, ascending E-minor pentatonic streaks, airborne HPF shimmer, low-health tape flutter, and chaos overdrive/cowbell. Build on top of it (`P2-6`) rather than rebuilding it.

## Priority P0: Finish Immediately

### `P0-1`: Wave 4 Render Polish, Local Streetlamp Blackouts & Highlight GIF Craft

**Goal:** Smooth out sky and color-grade banding, add reactive streetlamp blackouts when wooden utility poles snap, upgrade rooftop shear debris, sharpen ticker headline swaps, and eliminate sunset banding in exported replay GIFs.

**Target files:**
- `src/render/ColorGradePass.ts`
- `src/render/SceneRenderer.ts`
- `src/render/DuskLightPools.ts`
- `src/ui/NewsTicker.ts`
- `src/core/HighlightRecorder.ts`
- `src/render/HighlightGifExporter.ts`
- `src/main.ts`
- `tests/highlightRecorder.test.ts`
- `tests/duskLightPools.test.ts`

**Scope:**
- `ColorGradePass.ts`: Add interleaved gradient noise (IGN) anti-banding dithering (`~1.35/255`) and a smoother twilight highlight roll-off for both `classic` and `ultra`.
- `SceneRenderer.ts`: Add an opposite-horizon twilight lavender-rose glow band (belt of Venus) plus sky dome anti-banding dither directly in the sky shader (`0` extra draw calls).
- `DuskLightPools.ts` + `src/main.ts`: Switch `lampMat` base color from `COLOR_SODIUM_AMBER` to white (`0xffffff`) with per-instance `COLOR_SODIUM_AMBER`, and add `triggerLocalBlackout(origin, radiusM = 34, durationSec = 3.8)` to flicker nearby streetlamps between arc-blue, off, and dimmed amber (`0` extra draw calls). Reset blackout timers and instance colors inside `reset()`. Call it from `handleUtilityPoleSnap` in `src/main.ts` alongside an electric-blue spark arc burst.
- `src/main.ts`: On `ROOFTOP SHEAR!!` impacts, emit two distinct hardware debris bursts (galvanized HVAC box palette + brushed dish/copper/warning vent palette) plus spark streaks.
- `NewsTicker.ts`: Raise `@keyframes newsHeadlinePop` starting opacity from `0.2` to `~0.78` so ticker text stays sharp during headline transitions.
- `HighlightRecorder.ts` + `HighlightGifExporter.ts`: Add optional `impactFlash` to `HighlightKeyframe` / `sample(...)` and `peakIdx` (highest `eventScore` frame index) to `HighlightClip`. In `HighlightGifExporter.ts`, apply 4x4 ordered Bayer dithering right before `gifenc` `quantize(..., 128)` to eliminate concentric orange sky bands, add a subtle peak-frame dolly-in zoom plus slight Dutch tilt around `peakIdx`, and stamp a warm radial impact-flash glow driven by `impactFlash`. Keep `scissorTest`, `viewport`, and `clearAlpha` save/restore intact in `finally`.

**Acceptance & QA:**
- Full static checks and Vitest suite pass (including tests for `impactFlash`/`peakIdx` and `triggerLocalBlackout`).
- `scripts/qa_perf_audit.mjs` passes with `peakDrawCalls < 520` and `maxFacecam <= 42`.
- `scripts/qa_e2e_screenshots.mjs` passes all 3 viewports; visually verify smooth sky gradients and confirm the `RIG KITS / 3 TREES: TIMBER` badge renders cleanly with zero HUD overlap.
- Visually inspect extracted GIF frames for both `skull` and `pit-viper` rigs (no black frames, smooth dithered sky, readable `CH.04 REPLAY` stamp, visible peak dolly-in and flash).

### `P0-2`: Restart Smoothness, Zero-Churn GIF Encoding & Multi-Run Soak Test

**Goal:** Eliminate the remaining `+14 MB/run` JS heap growth and ~`580ms` post-busted main-thread stall from synchronous highlight GIF encoding, tighten hot-loop allocations, and lock in a repeatable 3-run restart soak test.

**Target files:**
- `src/render/HighlightGifExporter.ts`
- `src/main.ts`
- `src/ui/LeaderboardModal.ts`
- `scripts/qa_restart_soak.mjs` (new)

**Scope:**
- Reuse a single pre-allocated RGBA `Uint8ClampedArray` / `ImageData` scratch buffer in `HighlightGifExporter.ts` instead of calling `ctx.getImageData()` 28 times per run.
- Move `gifenc` quantization and frame writes into an async chunked loop (yielding between small frame batches) gated by run generation cancellation so clicking `PLAY AGAIN` early cancels cleanly without leaking buffers or stalling Play 2.
- Audit hot per-frame loops in `src/main.ts`, `src/entities/PoliceDirector.ts`, and `src/entities/CivilianTraffic.ts` for avoidable per-frame `THREE.Vector3`, array, or object allocations.
- Harden `shareOrSaveHighlightGif` (`HighlightGifExporter.ts`) and `CH.04 EVIDENCE TAPE` UI states (`LeaderboardModal.ts`) for desktop downloads and mobile Web Share API with clean fallback messaging.
- Add a repo-portable `scripts/qa_restart_soak.mjs` that plays 3 full consecutive runs (including `BUSTED`, GIF export, and `PLAY AGAIN`) and asserts flat draw calls (`delta <= 2`), flat GPU geometry/texture counts, bounded JS heap growth, and `perfTier === 'high'` across all 3 runs.

**Acceptance & QA:**
- `scripts/qa_restart_soak.mjs` runs cleanly against `pnpm start` with no hardcoded machine paths and confirms materially reduced per-run heap delta and zero lingering frame-time spikes on Play 2/3.
- Early restart mid-encode cancels cleanly with zero console errors and accurate `modal.clearReplay()` state.

## Priority P1: Major Features & Lookdev

### `P1-1`: 20-Tree "Timber Boss" Upgrade (Flannel Wrap + Articulated Logging Trailer) & Tier-2 Job Form Evolutions

**Goal:** Reward deep commitment to each Job Form playstyle with dramatic Tier-2 visual and mechanical evolutions, headlined by the 20-tree **Timber Boss** upgrade featuring a flannel rig wrap and a functional articulated logging trailer on Small Earth.

**Target files:**
- `src/core/JobFormManager.ts`
- `src/world/TrailerHitchPhysics.ts` (new, pure headless)
- `src/entities/LoggingTrailer.ts` (new)
- `src/entities/SorryTruck.ts`
- `src/entities/RollingLogPool.ts`
- `src/entities/PoliceDirector.ts`
- `src/core/HighlightRecorder.ts`
- `src/ui/HudOverlay.ts`
- `blender/build_truck_kits.py`
- `public/assets/models/truck_kits.glb`
- `tests/jobFormManager.test.ts`
- `tests/trailerHitchPhysics.test.ts` (new)

**Scope:**
- **Timber Boss (`20` trees felled):**
  - Apply a bold red/black PNW lumberjack flannel wrap/livery onto the truck cab, hood, and kit (via procedural canvas texture or material swap, staying within Layer 1 Cab Cam `<= 42` draw calls).
  - Hitch a functional tandem-axle articulated logging trailer stacked with heavy timber behind the rig.
  - Implement `TrailerHitchPhysics.ts` as a pure, headless-safe spherical tangent-plane hitch solver anchored to the truck's rear hitch point on Small Earth (`R = 110m`) with damped jackknife angle clamping (no NaN, divergence, or pole-flip).
  - Drifting swings the trailer tail wide: sweeping the trailer into chasing cruisers wrecks them for a `TRAILER WHIP!!` bonus and sheds extra heavy rolling logs into `RollingLogPool.ts`.
  - Reset cleanly on `startNewRun()`, detach/hide when another form is active, and record trailer pose inside `HighlightRecorder` replay keyframes.
- **Tier-2 escalations for all other Job Forms (with compact HUD progress counters such as `TIMBER 12/20: FLANNEL RIG`):**
  - `ROAD RAGER` Tier 2 (target `6` buildings smashed): twin-blade mega plow + reinforced roll cage, stronger chain-demolition impulse, and heavier building-impact armor.
  - `FUEL RUNNER` Tier 2 (target `2` canopies or `10` gas pump blasts): dual chrome tanks + blue afterburner plumes, wider chain-ignition shockwaves.
  - `CH.04 PIRATE` Tier 2 (target chopper swatted or `5` stars + `8` cop wrecks): dual dish array + rooftop strobe beacon, extended combo window, and higher ratings multiplier.

**Acceptance & QA:**
- Unit tests cover all Tier-2 unlock transitions in `JobFormManager.ts` plus hitch convergence, drift swing, jackknife clamping, and Small Earth stability in `TrailerHitchPhysics.ts`.
- `peakDrawCalls < 520` and `maxFacecam <= 42` with the flannel rig and trailer attached.
- Visual screenshots on all 3 viewports show readable flannel livery, grounded tandem trailer wheels following road curvature, drift whip action, and clean HUD progression copy.

### `P1-2`: Deeper Ultra Lookdev Pass

**Goal:** Make `ULTRA` look unmistakably next-tier above `CLASSIC` while staying smooth and NaN-safe on Apple Metal/ANGLE.

**Target files:**
- `src/render/SceneRenderer.ts`
- `src/render/ColorGradePass.ts`
- `src/render/DuskLightPools.ts`
- `src/world/PlanetBuilder.ts`
- `src/world/RoadNetwork.ts`
- `src/world/BuildingArchitect.ts`

**Scope:**
- Enrich wet-asphalt, concrete, and timber roughness/micro-detail maps (scoped to `ultra` startup work so `classic` stays fast).
- Strengthen sunset rim lighting, grounded contact contrast, and atmospheric fog depth cues.
- Honor `refreshShadowMap` and `allowReflectRender` under adaptive `perfTier`, and avoid multisampled `HalfFloatType` `EffectComposer` render targets on macOS/Metal.

**Acceptance & QA:**
- Side-by-side `classic` vs `ultra` desktop and mobile screenshots show clear visual separation with zero clipping or blackout regressions.
- `scripts/qa_perf_audit.mjs` stays within budget (`peakDrawCalls < 520`, healthy FPS).

### `P1-3`: Pit Viper GLB Damage Parity

**Goal:** Bring `public/assets/models/pit_viper_truck.glb` into full structural parity with `sorry_truck.glb` and the procedural `PitViperTruckModel.ts` fallback so every granular damage effect works on the GLB mesh.

**Target files:**
- `blender/build_pit_viper_truck.py`
- `public/assets/models/pit_viper_truck.glb`
- `tests/pitViperTruck.test.ts`

**Scope:**
- Split headlights into `HeadlightIntactL`, `HeadlightIntactR`, `HeadlightBrokenL`, and `HeadlightBrokenR` (replacing merged `HeadlightsIntact_Lens` / `HeadlightsBroken_Glass`).
- Parent front bumper geometry (including neon bumper sign and bezels) under `FrontBumperPivot`.
- Parent right exhaust stack geometry (including `StackTipR`) under `StackRightPivot`.
- Re-export `public/assets/models/pit_viper_truck.glb` with `blender --background --python blender/build_pit_viper_truck.py` (see `blender/README.md`).

**Acceptance & QA:**
- `tests/pitViperTruck.test.ts` stays green with visible intact draw calls `<= 38`.
- Visually verify broken single headlight, crooked bumper, and bent right exhaust stack on the live Pit Viper GLB rig.

## Priority P2: QA Automation, Architecture, World & Audio

### `P2-1`: Repo-Portable Playwright QA Scripts

**Goal:** Move ad-hoc regression scripts into `scripts/` so any agent or contributor can run them portably with zero machine-specific paths.

**Target files:**
- `scripts/qa_ultra_blackout.mjs` (new)
- `scripts/qa_replay_gif.mjs` (new)

**Scope:**
- `qa_ultra_blackout.mjs`: Boot both `skull` and `pit-viper` in Ultra via `QA_URL`, drive high-speed impacts, and assert `blackFrames === 0`, zero JS/WebGL errors, and healthy FPS.
- `qa_replay_gif.mjs`: Trigger highlight excitement and `BUSTED` on both rigs, assert valid `GIF89a` output bytes, extract frames if `ffmpeg` is available, and verify non-black frames.
- Resolve Chromium portably through `playwright-core` (no hardcoded user paths) and write temporary outputs to an OS temp or gitignored directory (never `docs/qa/*.png`).

### `P2-2`: Targeted Monolith Splits

**Goal:** Split the three highest-churn large files into focused, testable modules with zero gameplay behavior change.

**Target files:**
- `src/main.ts` (~1,944 lines): Extract collision/damage orchestration (`src/game/CollisionDirector.ts`) and run-lifecycle/HUD sync (`src/game/RunController.ts`), targeting `< 1,000` lines in `src/main.ts`.
- `src/world/DistrictSpawner.ts` (~2,634 lines): Split landmark mesh factories and district placement rules into `src/world/districts/`, keeping `tests/roadClearance.test.ts` green.
- `src/world/BuildingArchitect.ts` (~2,120 lines): Separate procedural facade/material builders from runtime damage and collapse simulation.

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

### `P2-7`: Leaderboard & Stale-Client Freshness Hardening

**Goal:** Prevent stale open browser tabs from showing outdated submission errors and improve production rejection diagnostics with zero PII.

**Target files:** `src/ui/LeaderboardModal.ts`, `src/core/BuildVersion.ts`, `worker/index.ts`, `server/app.ts`, `tests/leaderboardApi.test.ts`.

**Scope:**
- When `VersionWatcher.isUpdateAvailable()` is true on the `BUSTED` receipt, display an in-theme update notice with a one-click reload button.
- Add a structured, no-PII console log in both `worker/index.ts` and `server/app.ts` whenever `implausible_score` rejects a submission (`{ event: 'leaderboard_rejected', reason: 'implausible_score', apologiesOwed, survivalSec, maxPlausibleScore }`). Never log player IPs or names. Keep validation rules in `worker/index.ts` and `server/app.ts` strictly in sync.
