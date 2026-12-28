# I'm Sorrry!

A stylized-PBR, browser-playable GTA-style arcade chase where you drive the blue **`I'm Sorrry!`** skull semi-truck around a miniature spherical **Small Earth (`R = 110m`)**, smashing pun-ridden Midwest landmarks, launching off stunt ramps, dodging spike strips, refreshing tires at drive-thru repair bays, outrunning a 1-to-5-star police convoy, and slamming **`SPACE`** to yell *"I'm sorry!"* through a 4-stage emotional breakdown arc.

## Live Deployment (Cloudflare Free Tier)

- **URL:** https://sorry.fwdbias.xyz
- **Architecture:** Cloudflare Workers Static Assets (`dist/` with immutable 1-year `/assets/*` caching via `public/_headers`, zero egress fees) + tiny API Worker (`worker/index.ts`, `run_worker_first: ["/api/*"]`) + D1 SQLite database (`im-sorry-truck-lb`, indexed top-25 reads, SHA-256 IP rate limiting, top-100 pruning).

```bash
pnpm cf:types         # Regenerate worker/worker-configuration.d.ts
pnpm typecheck:worker # Typecheck Cloudflare Worker
pnpm deploy:cf        # Build dist/ and deploy live via Wrangler
```

## Quick Start (Local)

```bash
pnpm install
pnpm dev          # Vite dev server (proxies /api to :8080)
pnpm dev:server   # Local Hono API server (:8080, local JSON leaderboard fallback)
```

Or build, serve, and run automated QA + 5-star perf soak checks locally:

```bash
pnpm build
pnpm start
node scripts/qa_perf_audit.mjs
node scripts/qa_e2e_screenshots.mjs
```

## Controls & Gameplay Features

- **Drive / Steer:** `W A S D` or Arrow Keys (Gamepad left stick + `RT`/`LT`, or Mobile Touch pad)
- **Handbrake Spark-Drift:** `Shift` (Gamepad `B`/`X`), leaving rubber skid marks (or ember scorch marks on bare steel rims)
- **"I'm Sorrry!" Scream & Shockwave:** `Space` (Gamepad `A` or red Mobile button) for Polite Destruction `+50%` bonuses, shoving cruisers, and disarming spike strips
- **Drive-Thru Tire Swap Bays:** Hit glowing teal `+` arches (`TREAD LIGHTLY TIRE SWAP`, `WHEEL BE SORRY AUTO SPA`) for fresh rubber (`+35%` rig)
- **Stunt Jump Ramps & Spike Strips:** Launch off yellow/black ramps to clear police convoys and 3+ star spike strips for `+$5,000 BIG AIR!`
- **Near Misses & Personal Best:** Thread past cruisers at speed for `+$1,500 NEAR MISS!`; local Personal Best (`BEST RUN`) stamps onto the thermal paper County Citation
- **Air Horn:** `H`
- **Cycle Camera:** `C` (Chase / Low Bumper / Orbital News Chopper)
- **Photo Mode:** `P` (`WASD` / `Q E` / `Z X` orbit, `1-4` filters)
- **Cab Manual (Controls & Briefing):** `?` or `I`
- **Mute Audio (persisted):** `M`
- **Instant Restart:** `R`

## Contributing

Pull requests are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup (no Cloudflare account required), project layout, and testing guidelines.

## License

MIT. See [LICENSE](LICENSE).

## Documentation

- Roadmap & Backlog: `ROADMAP.md`
- Blender Asset Pipeline: `blender/README.md`
- Design Spec: `docs/superpowers/specs/2026-12-26-im-sorry-truck-game-design.md`
- Implementation Plan: `docs/superpowers/plans/2026-12-26-im-sorry-truck-game-plan.md`
