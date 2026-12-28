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

## Project Map

- `src/main.ts`: main simulation loop, setpiece wiring, input/HUD orchestration, and debug hooks (`window.__sorryTruck`).
- `src/world/`: Small Earth spherical math (`PlanetMath.ts`), road network (`RoadNetwork.ts`), districts and landmarks (`DistrictSpawner.ts`), destructible buildings (`BuildingArchitect.ts`), trees (`TreeForest.ts`), directional ramps (`RampPhysics.ts`), and interactive setpiece state machines (`WorldSetpieces.ts`, `WaterTowerCollapse.ts`, `CanopyCollapse.ts`).
- `src/entities/`: hero truck physics (`SorryTruck.ts`), police chase & wreck pool (`PoliceDirector.ts`), civilian traffic (`CivilianTraffic.ts`), News Chopper (`NewsChopper.ts`), and bystanders (`BystanderCrowd.ts`).
- `src/render/`: WebGL2 post-processing (`SceneRenderer.ts`, `ColorGradePass.ts`), wet-road planar reflections (`PlanarRoadReflector.ts`), Cab Cam inset (`FacecamRenderer.ts`), particles, and skid marks.
- `src/ui/`: HUD (`HudOverlay.ts`), native `<dialog>` modals (`LeaderboardModal.ts`), Photo Mode (`PhotoMode.ts`), touch controls (`TouchControls.ts`), and shareable postcards (`TicketPostcard.ts`).
- `src/audio/`: Web Audio voice arc, procedural engine/rim-scrape SFX, and reactive chase music (`AudioEngine.ts`, `MusicReactor.ts`).
- `worker/` & `server/`: Cloudflare Worker (D1 leaderboard) and local Hono dev server. Keep validation rules in `worker/index.ts` and `server/app.ts` in sync.
- `blender/`: headless Blender Python scripts that generate the `.glb` models in `public/assets/models/`.
- `tests/`: Vitest unit and regression tests.

## Important Guardrails

- **Keep roads clear:** `tests/roadClearance.test.ts` verifies that all 13 OBB footprint points of every building, barn, silo, billboard, container stack, and landmark stay off roads, shoulders, and roundabouts. Do not weaken this test; adjust placement logic instead.
- **Respect the draw-call budget:** Keep peak draw calls well under `520`. Merge static geometry, reuse `InstancedMesh` pools, avoid per-frame material cloning, and avoid adding unnecessary shadow casters.
- **Pure state machines:** Keep new gameplay mechanics and setpiece state machines headless-safe (no Three.js or DOM dependency where avoidable) so they are easy to unit-test in Vitest.
- **No secrets or local paths:** Never commit `.env` files, personal absolute paths, or generated `docs/qa/*.png` artifacts.

## Before Opening a Pull Request

Run the full local verification suite (the same checks run automatically in GitHub Actions CI):

```bash
pnpm run typecheck
pnpm run typecheck:worker
pnpm test
pnpm run build
```

If you changed rendering, HUD layout, or physics, test in a real browser on both desktop and mobile viewports (or run `pnpm start` and `node scripts/qa_e2e_screenshots.mjs`) and include a screenshot or short clip in your PR description.

## Deployment Note

Merges to `main` are deployed to [sorry.fwdbias.xyz](https://sorry.fwdbias.xyz) by the repository maintainer. Contributors do not need Cloudflare credentials.
