# I'M SORRRY! Truck: Small Earth Chase (Design Spec)

**Date:** 2026-12-26
**Status:** Approved for `/goal` v1 Implementation
**Repository:** `im-sorry-truck-game`
**Target Runtime:** Modern WebGL2 browsers (Desktop Keyboard + Gamepad, Mobile Touch)
**Deployment Target:** Google Cloud Run + Firestore Native (Always-Free Tier, `$0.00/mo` guardrails)

---

## 1. Concept & Core Identity

A modern stylized-PBR, browser-playable GTA-style arcade survival game where you play strictly as the iconic blue **`I'M SORRRY!`** skull semi-truck tearing all the way around a **miniature spherical Small Earth (`R = 110m`, circumference `~691m`)**.

There are zero invisible walls and zero map edges. You blast seamlessly across five iconic town districts wrapping the globe, smashing street props, civilian vehicles, gas pumps, and police roadblocks to rack up **`APOLOGIES OWED ($)`** and combo multipliers while a 1-to-5-star police convoy wraps halfway around the planet chasing you.

The signature mechanic is the dedicated **"I'M SORRRY!"** button (`Space` / Gamepad `A` / giant mobile red button), which flings the sculpted 3D skull jaw open in live audio lip-sync, awards **Polite Destruction** combo bonuses, briefly startles pursuing police, and drives the truck's **4-stage emotional breakdown vocal arc** all the way into the iconic **BUSTED** ditch aftermath quietly muttering *"I'm sorry... I'm sorry..."* on loop.

---

## 2. Visual Direction & Asset Strategy

### 2.1 Overcast Winter Arcade PBR
- **Art Style:** Modern stylized PBR (*Art of Rally* meets *Burnout* on a damp overcast winter afternoon).
- **Color Contrast:** Cool desaturated winter sky, damp reflective asphalt, muted concrete, and bare winter oaks form a grounded canvas so four HDR emissive elements pop via selective **UnrealBloomPass**:
  1. **Glowing neon-green wayfarer sunglasses** (bright when healthy, flickering and dimming as truck health drops).
  2. **Blazing orange bare-rim spark showers & wheel-well flames** (intensifying as front tires shred down to steel rims).
  3. **Strobing red/blue police lightbars** casting live colored point/spot reflections onto wet pavement.
  4. **Gas-pump chain-reaction fireballs** and billowing dark diesel exhaust smoke.
- **Rendering Stack:** Three.js (WebGL2), ACES Filmic tone mapping, PCFSoftShadowMap (`2048px` desktop / `1024px` mobile), atmospheric exponential fog, dynamic speed-linked camera FOV, and impact screen shake.

### 2.2 3D Asset Bootstrapping
- **Bespoke Hero Truck (`public/assets/models/sorry_truck.glb`, `< 1.5 MB`):**
  - Built headlessly in **Blender 5.3.1** (`blender/build_sorry_truck.py`) with crisp stylized-modern PBR shading matching our approved 3-view blue skull truck design:
    - Weathered metallic blue bobtail semi-truck tractor (sleeper cab, twin tall chrome vertical exhaust stacks, fuel tanks, rear dual wheels, riveted steel bumper reading **`I'M SORRRY!`** in distressed red paint, matching rear **`I'M SORRRY!`** mudflaps).
    - Giant 3D sculpted grinning fanged skull front grille/cab with separate articulated **`Jaw` pivot/node** (fanged lower mandible + pink tongue) rotated dynamically from `0°` to `34°` by live Web Audio amplitude.
    - Oversized neon-green wayfarer sunglasses with emissive glowing green lenses (`sunglasses_lens` material whose `emissiveIntensity` dims as health drops).
    - Black cloth gorilla-skull bandana tied in the back with amber cab roof marker lights.
    - Front tire/rim meshes (`tire_fl`, `tire_fr`, `rim_fl`, `rim_fr`) so front rubber visually shreds away at 50% health, exposing cherry-hot glowing steel rims!
- **World, Vehicles, & Destructible Props (CC0 Bootstrap + Stylized Procedural Fallbacks):**
  - Clean modular stylized PBR meshes for police interceptor SUVs (animated red/blue emissive lightbars), heavy SWAT vans, civilian sedans/pickups, gas station canopies & explosive pumps, downtown buildings, bare winter oak trees, light poles, fire hydrants, mailboxes, traffic cones, dumpsters, and highway overpass arches.
  - Static city structures and foliage are batched/instanced (`THREE.InstancedMesh`) to keep total scene draw calls under `~130` for rock-solid 60fps on desktop and mobile.

---

## 3. Small Earth Globe & Districts (`R = 110m`)

- **Planet Radius:** `R = 110.0` meters (`circumference ≈ 691.15m`, ~25 to 30 seconds per full circumnavigation at top speed).
- **Road Network on Sphere:**
  - **Equatorial Highway Belt (`lat = 0°`):** Wide 4-lane divided highway with painted lane dashes, shoulders, and grassy ditch median wrapping continuously `360°` around the globe.
  - **Polar Cross-Town Loop (`lon = 0° / 180°`):** Intersects the Equatorial Highway at two major 4-way town intersections, linking the northern and southern hemispheres.
- **Five Iconic Landmarks & Districts Placed Along the Loops:**
  1. **Gas Station Corner (`lat 0°, lon 35°`):** Bright canopy, 6 explosive destructible gas pumps (`$25,000` chain bonus each), neon totem sign, strip-mall curb.
  2. **Downtown Main Street (`lat 0°, lon 125°`):** Dense commercial facades lined with smashable fire hydrants (spawn water geysers), mailboxes, streetlights, benches, and market stalls.
  3. **Oak Tree Plaza & Parking Lot (`lat 0°, lon 215°`):** Open drift plaza with giant winter oak trees, shopping-cart corrals, and launch ramps/berms for juking cops.
  4. **Suburban Cul-de-Sac (`lat 48°, lon 0°`):** Houses, picket fences, rows of mailboxes, parked pickups, and tight corners.
  5. **Highway Overpass & Ditch (`lat -42°, lon 180°` and outer shoulders):** Elevated overpass arches and grassy shoulders where police blockades set up.

---

## 4. Gameplay Loop, "I'M SORRRY!" Mechanic, & Police AI

### 4.1 Arcade Spherical Driving (`@dimforge/rapier3d-compat`)
- **Zero global gravity `(0, 0, 0)`:** Every fixed `60 Hz` step applies radial inward gravity `F = -g * m * normalize(pos)` (`g = 28 m/s²` for snappy arcade weight while letting smashed props fly in dramatic curved-horizon arcs).
- **Vehicle Controller:** Dynamic rigid body with spring-damped upright alignment locking local `+Y` to `normalize(pos)` (preventing upside-down softlocks while allowing visceral body roll), yaw steering around surface normal, lateral grip curve, and **`Shift` Handbrake Drift** throwing giant spark fans off the bare front rims.
- **Top speed:** `~34 m/s` (~76 mph) with subtle drift-boost burst when cleanly exiting a slide.

### 4.2 Signature **"I'M SORRRY!"** Button (`Space` / `A` / Big Red Touch Button)
- Opens the 3D skull jaw in real-time audio sync, triggers the current vocal-arc tier clip, and expands a crisp visual shockwave ring around the cab:
  - **Polite Destruction Window (`2.5s` after any smash):** Immediately awards a `+50%` Polite Bonus on the last smash and extends the active combo timer (`3.5s` window, up to `x10` multiplier).
  - **Police Startle Shockwave (`4.0s` cooldown):** Nearby police cruisers within `18m` briefly swerve/hesitate for `0.85s` and take an outward radial shove, giving the player a tactical escape from tight box-ins!
- **Reactive Auto-Apology:** High-impact collisions (`>= $4,000` hit) automatically trigger a frantic vocal clip if no voice clip is currently playing.

### 4.3 Four-Stage Emotional Vocal Breakdown Arc
Sliced cleanly from our real MiniMax-H3 renders + `imsorry.wav` into `public/assets/audio/`:
1. **Tier 1 (0 to 2 Stars, Startled Panic):** Crisp echoing squeaky *"I'm sorry!"* / *"I'm sorry! Sorry!"*
2. **Tier 2 (3 Stars, Manic Chaos):** Peak sustained meltdown *"WAAAH I'M SOOOORRRYYY!!"*
3. **Tier 3 (4 Stars, Hyperventilating Spiral):** Rapid breathless *"I'm sorry, I'm sorry, OH GOD I'm sorry!!"*
4. **Tier 4 (5 Stars or `< 30%` Health, Exhausted Pleading):** Hoarse, cracking rapid-fire *"sorry-sorry-sorry-sorry!!"*
5. **BUSTED Tier (Defeated Ditch Loop):** Quiet, distant muffled *"I'm sorry... I'm sorry... I'm sorry..."* on loop.

### 4.4 Scoring, Wanted Stars, & Police Escalation
- **Prop & Target Values:**
  - Small props (cones, mailboxes, trash cans, fences): `$300` to `$750`
  - Medium props (benches, streetlights, fire hydrants, stalls): `$1,500` to `$4,000`
  - Traffic & Police hits (civilian cars, rammed/flipped police SUVs): `$8,000` to `$15,000`
  - Gas Station Pumps (explosive chain blast): `$25,000`
- **Wanted Star Thresholds (Total Apologies Owed `$`):**
  - `1 Star`: `$1,000` (2 cruisers pursuing)
  - `2 Stars`: `$15,000` (4 cruisers, aggressive flank/PIT)
  - `3 Stars`: `$50,000` (7 cruisers + highway roadblocks)
  - `4 Stars`: `$125,000` (11 cruisers + heavy SWAT vans)
  - `5 Stars`: `$250,000` (15 cruisers + constant pincer traps + faster rim wear)
- **Great-Circle AI Steering:** Police use quaternion parallel transport in the planet's tangent plane (zero polar singularities) to intercept slightly ahead of the truck or flank left/right to box the player in.

### 4.5 Iconic **BUSTED** Ditch Ending
- **Trigger:** Truck health hits `0%` OR police pin truck speed below `3.5 m/s` while `>= 2` cruisers are within `11m` for `3.0s` (with a pulsing `"GETTING BOXED IN!"` radial bar).
- **Cutscene Sequence:**
  1. Real **turntable needle record scratch** (`sfx_record_scratch.mp3`) rips the royalty-free country-twang chase groove to dead silence.
  2. Camera snaps to a slow orbiting/zooming handheld ditch view: the skull truck sits tilted crookedly, white hood steam rising, green shades dimmed, surrounded by parked flashing sheriff SUVs.
  3. `0.55s` of bleak winter ambience (`sfx_aftermath_bed.mp3`: cooling engine ticks, steam hiss, police radio squelch), followed by the quiet defeated *"I'm sorry... I'm sorry..."* muttering loop with subtle trembling jaw animation.
  4. Native `<dialog>` **Apology Receipt** (`BUSTED` stamp, Total Apologies Owed `$`, Apologies Yelled, Max Stars, Survival Time, Global Leaderboard submit form + Top 10 table, and instant **PLAY AGAIN**).

---

## 5. Audio Engine & Copyright Safety

- **Zero Copyrighted Music:** We do NOT ship the Reddit video's copyrighted Waylon Jennings audio on a public URL. Instead, `SfxEngine` includes an original procedural Web Audio country-chase twang/bass/train-beat synth groove (`142 BPM`) that scales intensity with Wanted Level and stops instantaneously on the turntable scratch!
- **Real-Time Audio Jaw Sync:** `VoiceArcPlayer` feeds all vocal clips through a Web Audio `AnalyserNode`; every frame computes smoothed RMS amplitude and drives `SorryTruck.setJawOpen(0..1)`.
- **Custom Stereo SFX Bank:** Reuses our verified custom SFX (`whoosh`, `flame_roar`, `sparks_grind`, `window_rattle`, `record_scratch`, `aftermath_bed`) encoded cleanly to lightweight `.mp3` (`< 350 KB` total) plus continuous Web Audio diesel rumble + rim-scrape synthesis.

---

## 6. Controls, HUD, & Modern Web Standards

- **Controls:**
  - Desktop: `WASD`/`Arrows` drive, `Shift` handbrake drift, `Space` **"I'M SORRRY!"**, `C` camera cycle (*Chase* / *Low Bumper* / *Orbital Chopper*), `M` mute, `R` restart.
  - Gamepad API: Left stick steer, `RT/LT` gas/brake, `B/X` drift, `A` scream.
  - Mobile Touch (`pointer: coarse` or touchstart detected): Left steer pad, right gas/brake + drift + giant red **`I'M SORRRY!`** button with `touch-action: none`.
- **Modern HTML/CSS Practices:**
  - Accessible native `<dialog>` with `showModal()` for Leaderboard & BUSTED Apology Receipt (`overscroll-behavior: contain`, `closedby="any"` with Safari backdrop pointer fallback, no redundant `role="dialog"` / `aria-modal`, `dialog[open]` scoped display, `returnValue` reset).
  - Clean high-contrast GTA-inspired HUD (no generic AI purple gradients or clutter).
  - Spherical tangent-plane circular minimap canvas rendering player heading, flashing police dots, and pulsing gas-station landmarks.

---

## 7. Google Cloud Always-Free Architecture

- **Runtime:** Single Node.js + **Hono** server (`server/index.ts`) packaged in a multi-stage Alpine `Dockerfile` (`node:22-alpine`), serving both static hashed Vite builds (`dist/`) and `/api/leaderboard`.
- **Cloud Run Free-Tier Guardrails:**
  - `--min-instances=0 --max-instances=2 --memory=256Mi --cpu=1 --region=us-west1`
  - Immutable `Cache-Control` headers on `/assets/*` so repeat plays cost zero bandwidth.
- **Firestore Native Free Tier (`50k reads/day`, `20k writes/day`, `1 GiB`):**
  - `GET /api/leaderboard`: Returns Top 25 runs, cached in server memory for `15s` (at most ~4 Firestore reads/min per instance).
  - `POST /api/leaderboard`: Validates payload (`name` 1–12 printable chars, `apologiesOwed` integer `>= 0` and `<= survivalSec * 45000 + 50000`, `maxStars` 0–5, `survivalSec` 1–3600), rate-limits per IP (`5 req / 60s`), and invalidates cache.
  - **Local Fallback:** Automatically persists to `.local-leaderboard.json` (or in-memory during tests) when `GOOGLE_CLOUD_PROJECT` / Firestore credentials are absent, so local development and automated tests work with zero cloud dependencies.

---

## 8. Global Constraints & Verification Gates

1. **Zero inline code execution** (`python3 -c`, `node -e`) in build/asset scripts; all Blender/audio scripts live cleanly in `blender/` and `scripts/`.
2. **Clean Git Feature Branches:** Work iteratively across descriptive feature branches (`feat/scaffold-and-audio`, `feat/blender-hero-truck`, `feat/small-earth-physics`, `feat/gameplay-police-audio`, `feat/hud-server-deploy`), running tests before merging into `main`.
3. **Hard Verification Gates Before Completion:**
   - `pnpm typecheck` exits `0`.
   - `pnpm test` (`vitest`) exits `0` covering `PlanetMath`, `GameState`, `PoliceAI` math, and `server` leaderboard API validation/caching/rate limits.
   - `pnpm build` exits `0` with total asset bundle budget verified (`< 10 MB`).
   - Live browser QA via Chrome DevTools (`browser` subagent) at both desktop (`1280x720`) and mobile (`390x844`) viewports confirming: zero console/page errors, WebGL2 Small Earth + Blender skull truck rendering, driving + **"I'M SORRRY!"** jaw animation + scoring, BUSTED ditch ending + Apology Receipt `<dialog>`, and live `/api/leaderboard` `GET`/`POST` persistence against the running production server.
   - Google Cloud Run deploy executed if `gcloud` credentials are active, or pre-flight validated with exact reproducible `scripts/deploy-cloudrun.sh` if interactive `gcloud auth login` is required from the user.
