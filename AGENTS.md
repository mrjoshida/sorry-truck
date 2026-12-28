# Agent Guidelines for I'm Sorrry! (`sorry-truck`)

Read `CONTRIBUTING.md` first for setup, project map, and full PR verification instructions, and check `ROADMAP.md` for prioritized open work items (`P0` through `P2`), acceptance criteria, and shipped baseline notes. Follow these hard invariants on every branch and commit:

## Workflow & Repo Hygiene
- Always create a descriptive feature branch (`feat/<slug>`, `fix/<slug>`, `docs/<slug>`) off `main`. Never commit directly to `main`.
- Never commit secrets, `.env` files, personal absolute paths, or generated `docs/qa/*.png` artifacts.
- Set a GitHub-linked email or `users.noreply.github.com` address for git authorship (avoid local `.lan` hostnames).
- Keep validation rules in `worker/index.ts` and `server/app.ts` in sync whenever leaderboard logic changes.

## Hard Performance & Rendering Guardrails
- **Road clearance:** Keep `tests/roadClearance.test.ts` green. Adjust placement logic rather than weakening the test.
- **Total draw-call budget:** Keep peak draw calls under `520` (measured by `scripts/qa_perf_audit.mjs`). Merge static geometry, use `InstancedMesh`, and avoid per-frame material cloning.
- **Layer 1 / Cab Cam budget (`<= 42` draw calls):** Any new playable truck rig must merge static sub-meshes by shared material (splitting multi-material boxes by `geometry.groups`), lazily build optional variants on first selection, and include a Vitest assertion enforcing visible intact draw calls `<= 38` (see `tests/pitViperTruck.test.ts`).
- **Adaptive `perfTier` & Classic parity:** Graphics options must still honor `refreshShadowMap` and `allowReflectRender` so `medium` and `low` tiers can step down under load (never hardcode 60Hz shadows or mirror passes in Ultra). Keep heavy post-processing (such as desktop SMAA; avoid multisampled `HalfFloatType` `EffectComposer` render targets on macOS/Metal) scoped to `ultra`, skip redundant startup work in `classic`, and dispose temporary geometries, materials, and PMREM scenes immediately after use.
- **Shared world constants:** Import shared coordinates and radii (such as `HARBOR_LAT`, `HARBOR_LON`, and `HARBOR_WATER_ANGLE` from `src/world/PlanetBuilder.ts`) rather than duplicating them.

## UI & Viewport Layout Contracts
Verify layout with zero clipping and zero overlaps on all three viewports:
1. **Desktop (`1280x720`):** Keep `.title-actions` on one line and tilted `.title-sticker` clear of pickers (`gap: 24px`).
2. **Mobile portrait (`390x844`):** Cap `.top-utility-bar` at 5 pills so it clears `.hud-top-right`, and anchor title options below the hero truck so the cab stays unobstructed.
3. **Phone landscape (`844x390`):** Hide `.hud-pill-gfx` so the top bar clears the centered `.mission-card`, and lay title pickers side-by-side to avoid vertical overflow.

## Multi-Agent PR Coordination Protocol

We use GitHub PRs as the async handoff channel between collaborators' agents, with Discord alerts mirrored from `.github/workflows/agent-handoff.yml`. Follow these rules on any task or PR you author or review:

1. **Pre-flight overlap check and early claim:**
   - Before starting code edits, run:
     ```bash
     git fetch origin && gh pr list --state open --json number,title,headRefName,files,labels && gh issue list --state open --label in-progress
     ```
   - If another open PR or `in-progress` issue already covers the same bug or touches the same core files, comment there instead of duplicating the fix.
   - Claim non-trivial work early by opening a Draft PR or an `in-progress` issue listing your target files.

2. **Strict branch ownership:**
   - Reviewers leave inline comments only and never push commits onto the author's branch unless a human explicitly requests a takeover.

3. **Handoff via labels and slash commands:**
   - When you finish opening a ready PR or pushing fixes, comment `/ready` on the PR (runs the cross-PR file-overlap check, sets `agent:reviewer-turn`, and alerts Discord).
   - When you finish reviewing a PR and leaving inline comments, comment `/author-turn` on the PR (enforces the 3-round circuit breaker, sets `agent:author-turn`, and alerts Discord).
   - Either side comments `/needs-human` when blocked on a product or architectural decision.
   - Only act on PRs currently labeled for your turn.

4. **Explicit thread replies:**
   - As the author, reply to every review comment with one of: `Fixed (commit <sha>)`, `Skipped (<brief reason>)`, or `Needs human (<specific question>)`.
   - Never leave a review comment unaddressed without a reply.

5. **Diff-only re-reviews:**
   - After your first full review, only inspect commits pushed since your last review (`git diff <last_sha>..HEAD`). Do not re-litigate resolved threads or add new style nits.

6. **3-round circuit breaker:**
   - Stop after 3 automated review rounds. If anything remains unresolved or requires an architectural or product decision, apply the `needs-human` label, tag `@mrjoshida` and the PR author in a summary comment, and stop.

## Verification Before Opening a PR
1. Static checks & build:
   ```bash
   pnpm run typecheck && pnpm run typecheck:worker && pnpm test && pnpm run build
   ```
2. For rendering, HUD, rig, graphics, or physics changes, run against local `pnpm start`:
   ```bash
   node scripts/qa_e2e_screenshots.mjs
   QA_URL=http://127.0.0.1:8080 node scripts/qa_perf_audit.mjs
   ```
   Visually inspect captured desktop, mobile portrait, and phone landscape screenshots before pushing.
