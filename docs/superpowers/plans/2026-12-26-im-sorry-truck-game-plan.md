# I'M SORRRY! Truck: Small Earth Chase Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (or subagent-driven-development) to implement this plan task-by-task on clean git feature branches. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build, test, browser-verify, and containerize/deploy v1 of the 3D browser GTA-style arcade survival game starring the blue `I'M SORRRY!` skull semi-truck on a miniature spherical Small Earth (`R = 110m`).

**Architecture:** Vanilla Three.js (WebGL2 + ACES Filmic + selective UnrealBloom) + `@dimforge/rapier3d-compat` radial-gravity spherical physics + headless Blender 5.3.1 sculpted hero `.glb` with audio-driven articulated jaw + Web Audio API 4-stage vocal breakdown engine & procedural country chase groove + lightweight Node/Hono server serving static Vite dist and Firestore/local `/api/leaderboard` sized for Google Cloud Run Always-Free Tier.

**Tech Stack:** TypeScript, Vite, Three.js, `@dimforge/rapier3d-compat`, Hono (`@hono/node-server`), `@google-cloud/firestore`, Vitest, Blender 5.3.1 (`bpy`), FFmpeg.

**Spec:** `docs/superpowers/specs/2026-12-26-im-sorry-truck-game-design.md`

## Global Constraints

- Planet radius `R = 110.0` meters; radial inward gravity `g = 28.0 m/s^2`; zero global gravity `(0, 0, 0)`.
- Desktop 60fps + Mobile Touch (`390x844`) support; adaptive DPR cap (`<= 1.5` mobile, `<= 2.0` desktop) and `< 130` draw calls via `InstancedMesh`.
- Zero copyrighted Waylon Jennings audio in `public/assets/`; use our sliced MiniMax-H3 vocal arc + `imsorry.wav` + custom SFX + procedural royalty-free chase groove.
- Native accessible `<dialog>` via `showModal()` for BUSTED Apology Receipt and Leaderboard (`overscroll-behavior: contain`, Safari `closedby="any"` fallback, no redundant `role="dialog"` / `aria-modal`, `returnValue` reset).
- Google Cloud Always-Free guardrails: Cloud Run `--min-instances=0 --max-instances=2 --memory=256Mi --cpu=1`, 15s leaderboard read cache, per-IP rate limiting (`5/min`), local JSON fallback when GCP credentials are absent.
- Zero inline one-liners (`python3 -c`, `node -e`); keep all helper scripts in `blender/` or `scripts/`.
- Clean feature branches (`feat/...`) merged into `main` only after local typecheck, tests, and build pass.

## Review Focus

1. **Polar singularity / quaternion drift on the sphere:** Driving directly over the north or south pole (`lat = ±90°`) must never flip the camera, NaN the tangent basis, or lock steering. (Pinned by `tests/planetMath.test.ts`.)
2. **AudioContext autoplay lock & missing-audio resilience:** Clicking Play or pressing any key/touch unlocks Web Audio cleanly; if audio fails to decode or is muted, the jaw animation falls back smoothly to a synthetic envelope and gameplay never throws. (Pinned by `tests/gameState.test.ts` + live browser QA.)
3. **Anti-stuck / upside-down softlock recovery:** Colliding hard with a building or launching off a berm must never leave the truck inverted or wedged forever; upright torque + radial surface clamp keeps the truck drivable. (Pinned by `tests/planetMath.test.ts` + runtime browser QA.)
4. **Leaderboard abuse & NaN/negative/impossible score injection:** `POST /api/leaderboard` must reject negative, NaN, oversized, or physically impossible scores (`> survivalSec * 45000 + 50000`), strip HTML/control chars from player names, and enforce 5 submits/min per IP. (Pinned by `tests/leaderboardApi.test.ts`.)
5. **Safari `<dialog>` light-dismiss & mobile touch scroll bleed:** Clicking outside `<dialog closedby="any">` must work without native `closedBy` support, and holding mobile touch controls must not scroll or zoom the viewport (`touch-action: none`). (Pinned by browser QA at `390x844`.)

---

### Task 1: Project Scaffold & Real Audio Asset Slicing (`feat/scaffold-and-audio`)

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `index.html`, `src/styles.css`
- Create: `scripts/slice_game_audio.py`
- Output: `public/assets/audio/*.mp3` (4-tier vocal arc slices + defeated ditch loop + 6 stereo SFX stems)

**Interfaces:**
- Produces: `public/assets/audio/manifest.json` mapping `{ tiers: { t1, t2, t3, t4, busted }, sfx: { whoosh_r2l, whoosh_l2r, flame_roar, sparks_grind, window_rattle, record_scratch, aftermath_bed } }`.

- [ ] **Step 1:** Create branch `feat/scaffold-and-audio`, write `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, and install dependencies (`three`, `@types/three`, `@dimforge/rapier3d-compat`, `hono`, `@hono/node-server`, `@google-cloud/firestore`, `vite`, `typescript`, `vitest`).
- [ ] **Step 2:** Write `scripts/slice_game_audio.py` to slice clean vocal takes from `$AUDIO_SRC_DIR/segments/minimax_v3/` and `imsorry.wav` plus encode the 7 custom stereo SFX stems into compact `128k` MP3s in `public/assets/audio/` with `manifest.json`.
- [ ] **Step 3:** Run `python3 scripts/slice_game_audio.py` and verify every generated MP3 exists, is non-empty, and total audio bundle `< 600 KB`.
- [ ] **Step 4:** Audition key sliced voice clips (`t1`, `t2`, `t3`, `t4`, `busted`) via `read_file` to verify crisp comedic delivery.
- [ ] **Step 5:** Commit on `feat/scaffold-and-audio` and merge to `main`.

---

### Task 2: Bespoke Blender 5.3.1 Hero Truck `.glb` & Stylized World Assets (`feat/blender-hero-truck`)

**Files:**
- Create: `blender/build_sorry_truck.py`
- Output: `public/assets/models/sorry_truck.glb`
- Output: `public/assets/models/preview_truck.png` (headless lookdev verification render)

**Interfaces:**
- Produces: `public/assets/models/sorry_truck.glb` with named scene nodes `TruckRoot`, `JawPivot` (rotates around local `+X` from `0` to `+0.60 rad` to open fanged mouth & reveal pink tongue), `SunglassesLens` (emissive green material), `TireFL`, `TireFR`, `RimFL`, `RimFR`, `WheelRL`, `WheelRR`, `StackTipL`, `StackTipR`.

- [ ] **Step 1:** Create branch `feat/blender-hero-truck`.
- [ ] **Step 2:** Write `blender/build_sorry_truck.py` (Blender 5.3.1 headless `bpy` script) sculpting the stylized-modern PBR blue `I'M SORRRY!` skull semi-truck (metallic blue cab, twin chrome stacks, skull cranium + teeth + separate `JawPivot` + pink tongue, neon-green wayfarer sunglasses with emissive lenses, black gorilla-skull bandana with PIL-painted emblem, riveted steel front bumper with PIL-painted red `I'M SORRRY!` texture + matching rear mudflaps, and separate front tire/rim meshes for progressive rim-shredding).
- [ ] **Step 3:** Execute `/Applications/Blender.app/Contents/MacOS/Blender --background --python blender/build_sorry_truck.py`, exporting `sorry_truck.glb` (`< 2 MB`) and rendering a 3/4 lookdev check `preview_truck.png`.
- [ ] **Step 4:** Visually inspect `preview_truck.png` via `read_file` to verify silhouette, `I'M SORRRY!` legibility, neon-green shades, bandana, and jaw structure. Fix and re-export if anything looks off.
- [ ] **Step 5:** Commit on `feat/blender-hero-truck` and merge to `main`.

---

### Task 3: Small Earth Math, Globe World, & Rapier3D Spherical Physics (`feat/small-earth-physics`)

**Files:**
- Create: `src/world/PlanetMath.ts`
- Create: `src/world/PlanetBuilder.ts`
- Create: `src/world/DistrictSpawner.ts`
- Create: `src/world/PropPhysicsPool.ts`
- Create: `src/render/SceneRenderer.ts`
- Create: `src/render/ChaseCamera.ts`
- Create: `src/render/ParticleSystem.ts`
- Create: `src/entities/SorryTruck.ts`
- Create: `tests/planetMath.test.ts`

**Interfaces:**
- `PlanetMath`: `PLANET_RADIUS = 110`, `surfacePoint(lat, lon, alt?)`, `surfaceBasis(pos, forwardHint)`, `parallelTransportForward(prevForward, newUp)`, `tangentSteer(pos, forward, targetPos)`, `greatCircleDistance(a, b)`, `localRadarCoords(playerPos, playerForward, targetPos, range)`.
- `SorryTruck`: `load(scene, world)`, `update(dt, input, jawOpen01, health01)`, `getPosition()`, `getForward()`, `getUp()`, `getSpeed()`, `applyShockwaveRecoil()`, `setBustedPose(pos, forward)`.

- [ ] **Step 1:** Create branch `feat/small-earth-physics` and write failing `tests/planetMath.test.ts` covering radial surface placement, pole crossing (`(0, R, 0)` and `(0, -R, 0)` with zero NaN), parallel transport orthogonality, great-circle distance, and radar projection.
- [ ] **Step 2:** Run `pnpm test tests/planetMath.test.ts` to verify FAIL.
- [ ] **Step 3:** Implement `src/world/PlanetMath.ts` and verify `pnpm test tests/planetMath.test.ts` PASSES.
- [ ] **Step 4:** Implement `SceneRenderer.ts` (WebGL2, ACES Filmic, PCF soft shadows, selective UnrealBloomPass, overcast winter sky/fog), `PlanetBuilder.ts` (110m Small Earth sphere with equatorial + polar 4-lane asphalt road loops, grass medians, coastal ocean patches, dashed lane markings), `DistrictSpawner.ts` (instanced stylized PBR buildings, Gas Station Corner with explosive pumps, Downtown Main Street, Oak Tree Plaza, Suburban Cul-de-Sac, Highway Overpass, ~240 smashable props), `PropPhysicsPool.ts` (pooled Rapier spherical rigid bodies), `ParticleSystem.ts` (GPU instanced sparks, wheel flames, exhaust smoke, hydrant geysers, fireballs), `SorryTruck.ts`, and `ChaseCamera.ts` (Chase / Bumper / Orbital Chopper / BUSTED ditch zoom).
- [ ] **Step 5:** Verify `pnpm typecheck && pnpm test` pass and commit + merge `feat/small-earth-physics` to `main`.

---

### Task 4: Core Gameplay FSM, Police Director, Traffic, & Web Audio Engine (`feat/gameplay-police-audio`)

**Files:**
- Create: `src/core/GameState.ts`
- Create: `src/core/InputManager.ts`
- Create: `src/core/GameLoop.ts`
- Create: `src/entities/PoliceDirector.ts`
- Create: `src/entities/CivilianTraffic.ts`
- Create: `src/audio/AudioEngine.ts`
- Create: `src/audio/VoiceArcPlayer.ts`
- Create: `src/audio/SfxEngine.ts`
- Create: `tests/gameState.test.ts`

**Interfaces:**
- `GameState`: `registerSmash(baseDollars, label)`, `triggerApology()`, `update(dt, speed, nearbyCops)`, `getWantedStars()`, `getVocalTier()`, `getSnapshot()`, `reset()`.
- `PoliceDirector`: `update(dt, truckPos, truckForward, truckVel, wantedStars)`, `applyApologyShockwave(origin, radius)`, `arrangeBustedCircle(truckPos, truckForward)`, `getPolicePositions()`.
- `AudioEngine`: `unlock()`, `playApology(tier)`, `playSfx(name, gain?)`, `triggerBustedSequence()`, `updateDrivingAudio(speedRatio, driftRatio, bareRims, wantedStars)`, `getJawAmplitude01()`, `toggleMute()`.

- [ ] **Step 1:** Create branch `feat/gameplay-police-audio` and write failing `tests/gameState.test.ts` asserting prop scoring, `2.5s` Polite Destruction `+50%` bonus + combo chain up to `x10`, `4.0s` shockwave cooldown, 1-to-5-star thresholds (`$1k / $15k / $50k / $125k / $250k`), 4-tier vocal breakdown mapping, and BUSTED trigger via `health <= 0` or `3.0s` boxed-in pin.
- [ ] **Step 2:** Run `pnpm test tests/gameState.test.ts` to verify FAIL.
- [ ] **Step 3:** Implement `src/core/GameState.ts` and verify `pnpm test tests/gameState.test.ts` PASSES.
- [ ] **Step 4:** Implement `InputManager.ts` (Keyboard + Gamepad + Touch state), `PoliceDirector.ts` (1–15 cruiser & SWAT van pursuit with flashing red/blue strobes, PIT/flanking, roadblocks, shockwave recoil, BUSTED ditch ring), `CivilianTraffic.ts`, `AudioEngine.ts`, `VoiceArcPlayer.ts` (live AnalyserNode jaw sync + fallback envelope), `SfxEngine.ts` (procedural diesel + rim-scrape + royalty-free 142 BPM country chase groove + custom MP3 SFX stems), and `GameLoop.ts`.
- [ ] **Step 5:** Verify `pnpm typecheck && pnpm test` pass and commit + merge `feat/gameplay-police-audio` to `main`.

---

### Task 5: GTA HUD, Mobile Touch Controls, Native `<dialog>` Receipt, & Cloud Run/Firestore Server (`feat/hud-server-deploy`)

**Files:**
- Create: `src/ui/HudOverlay.ts`
- Create: `src/ui/TouchControls.ts`
- Create: `src/ui/LeaderboardModal.ts`
- Create: `src/api/leaderboardClient.ts`
- Create: `src/main.ts`
- Create: `server/leaderboardStore.ts`
- Create: `server/app.ts`
- Create: `server/index.ts`
- Create: `Dockerfile`, `.dockerignore`, `scripts/deploy-cloudrun.sh`
- Create: `tests/leaderboardApi.test.ts`

**Interfaces:**
- `server/app.ts`: `createApp(store)` returning Hono app with `GET /api/health`, `GET /api/leaderboard` (15s cache), `POST /api/leaderboard` (validation + 5/min IP rate limit), and static `dist/` serving with immutable `/assets/*` cache headers.

- [ ] **Step 1:** Create branch `feat/hud-server-deploy` and write failing `tests/leaderboardApi.test.ts` testing `GET /api/leaderboard` sorting & caching, `POST /api/leaderboard` valid submission, rejection of NaN/negative/impossible scores (`> survivalSec * 45000 + 50000`), name sanitization, and per-IP rate limiting (`6th` request returns `429`).
- [ ] **Step 2:** Run `pnpm test tests/leaderboardApi.test.ts` to verify FAIL.
- [ ] **Step 3:** Implement `server/leaderboardStore.ts` (Firestore Native + local JSON/memory fallback), `server/app.ts`, and `server/index.ts`. Verify `pnpm test tests/leaderboardApi.test.ts` PASSES.
- [ ] **Step 4:** Implement `HudOverlay.ts` (title overlay, Wanted stars, rolling `APOLOGIES OWED ($)` counter, combo & polite callouts, circular spherical globe radar canvas, rim-health bar, boxed-in meter), `TouchControls.ts` (auto-detected mobile controls with giant pulsing red `I'M SORRRY!` button), `LeaderboardModal.ts` (accessible native `<dialog>` BUSTED Apology Receipt + leaderboard + Safari backdrop fallback), `leaderboardClient.ts`, and `src/main.ts` wiring everything cleanly.
- [ ] **Step 5:** Add `Dockerfile`, `.dockerignore`, and `scripts/deploy-cloudrun.sh` (with Cloud Run Always-Free flags `--min-instances=0 --max-instances=2 --memory=256Mi --cpu=1`).
- [ ] **Step 6:** Run `pnpm typecheck && pnpm test && pnpm build` and commit + merge `feat/hud-server-deploy` to `main`.

---

### Task 6: Live Browser QA (Desktop + Mobile), Bug Fixing, & Google Cloud Run Deploy (`feat/qa-and-deploy`)

- [ ] **Step 1:** Start the compiled production server locally (`PORT=8080 node dist-server/index.js` or `tsx server/index.ts`) serving the production Vite `dist/` + live `/api/leaderboard`.
- [ ] **Step 2:** Delegate full interactive visual & gameplay QA to the `browser` subagent at desktop (`1280x720`) and mobile (`390x844`):
  - Verify title screen -> Start Game -> 3D Small Earth + Blender `I'M SORRRY!` skull truck renders with zero console/WebGL errors.
  - Drive forward, steer, drift, hit `Space` ("I'M SORRRY!") verifying jaw opens, shockwave triggers, score/combo increases, police pursue.
  - Trigger BUSTED (or test debug/playthrough to BUSTED) verifying ditch aftermath, native `<dialog>` Apology Receipt, live leaderboard `POST` + `GET` persistence, and `PLAY AGAIN` reset.
  - Verify mobile touch layout (`390x844`) has no overflow, readable HUD, and responsive controls.
- [ ] **Step 3:** Fix any visual, layout, physics, or console issues caught in browser QA on `feat/qa-and-deploy`, re-verify cleanly, and merge to `main`.
- [ ] **Step 4:** Validate `gcloud` deploy readiness (check auth & project creation per `gcloud` skill; deploy directly if authenticated, or run `gcloud help` syntax validation + document the exact 2-step auth & deploy command in `README.md` if `gcloud auth login` requires interactive user sign-in).
