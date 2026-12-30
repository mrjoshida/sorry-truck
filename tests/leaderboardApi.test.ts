import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import { LocalFileLeaderboardStore, MemoryLeaderboardStore } from '../server/leaderboardStore.js';
import {
  computeMaxPlausibleScore,
  HARD_SCORE_CAP,
  INITIAL_BURST_BUFFER,
  MAX_SCORE_PER_SEC,
  validateScoreSubmission,
} from '../server/leaderboardValidation.js';

describe('Shared leaderboard validator', () => {
  it('computes formula-derived plausibility ceilings capped cleanly at HARD_SCORE_CAP', () => {
    expect(computeMaxPlausibleScore(5)).toBe(5 * MAX_SCORE_PER_SEC + INITIAL_BURST_BUFFER);
    expect(computeMaxPlausibleScore(5)).toBe(40_312_500);
    expect(computeMaxPlausibleScore(600)).toBe(HARD_SCORE_CAP);

    const legitBurst = validateScoreSubmission({
      name: 'BOOST',
      apologiesOwed: 14_500_000,
      apologiesYelled: 18,
      maxStars: 5,
      survivalSec: 12,
      propsSmashed: 42,
      copsWrecked: 9,
      buildId: '2026.12.28-abc',
    });
    expect(legitBurst.ok).toBe(true);

    const impossible = validateScoreSubmission({
      name: 'HACK',
      apologiesOwed: 99_999_999,
      apologiesYelled: 1,
      maxStars: 5,
      survivalSec: 5,
    });
    expect(impossible.ok).toBe(false);
    if (!impossible.ok) {
      expect(impossible.error).toBe('implausible_score');
      expect(impossible.meta.maxPlausibleScore).toBe(40_312_500);
    }

    // Reject type coercion on required and optional numeric fields
    for (const coerced of [
      { name: 'A', apologiesOwed: null, apologiesYelled: 0, maxStars: 0, survivalSec: 5 },
      { name: 'A', apologiesOwed: 100, apologiesYelled: '', maxStars: 0, survivalSec: 5 },
      { name: 'A', apologiesOwed: 100, apologiesYelled: 1, maxStars: false, survivalSec: 5 },
      { name: 'A', apologiesOwed: 100, apologiesYelled: 1, maxStars: 1, survivalSec: [5] },
      { name: 'A', apologiesOwed: 100, apologiesYelled: 1, maxStars: 1, survivalSec: 5, propsSmashed: true },
    ]) {
      const res = validateScoreSubmission(coerced);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error).toBe('invalid_numbers');
    }

    // Reject high score with zero wanted stars
    const zeroStars = validateScoreSubmission({
      name: 'ZEROSTAR',
      apologiesOwed: 500_000,
      apologiesYelled: 5,
      maxStars: 0,
      survivalSec: 30,
      propsSmashed: 10,
      copsWrecked: 2,
    });
    expect(zeroStars.ok).toBe(false);
    if (!zeroStars.ok) expect(zeroStars.error).toBe('implausible_score');

    // Allow legitimate ramp-only stunt runs when midairSpins > 0
    const rampOnly = validateScoreSubmission({
      name: 'SPINNER',
      apologiesOwed: 1_500_000,
      apologiesYelled: 8,
      maxStars: 5,
      survivalSec: 45,
      propsSmashed: 0,
      copsWrecked: 0,
      midairSpins: 3,
    });
    expect(rampOnly.ok).toBe(true);
    if (rampOnly.ok) expect(rampOnly.data.midairSpins).toBe(3);

    // Still reject zero props/cops/spins above threshold
    const zeroActivity = validateScoreSubmission({
      name: 'ZEROACT',
      apologiesOwed: 1_500_000,
      apologiesYelled: 8,
      maxStars: 5,
      survivalSec: 45,
      propsSmashed: 0,
      copsWrecked: 0,
      midairSpins: 0,
    });
    expect(zeroActivity.ok).toBe(false);
    if (!zeroActivity.ok) expect(zeroActivity.error).toBe('implausible_score');

    // Reject coerced midairSpins
    const badSpins = validateScoreSubmission({
      name: 'BADSPIN',
      apologiesOwed: 50_000,
      apologiesYelled: 2,
      maxStars: 2,
      survivalSec: 20,
      midairSpins: '3',
    });
    expect(badSpins.ok).toBe(false);
    if (!badSpins.ok) expect(badSpins.error).toBe('invalid_numbers');
  });
});

describe('Leaderboard API (/api/leaderboard)', () => {
  it('accepts valid runs, sanitizes player names, sorts descending, and caches GET reads', async () => {
    const store = new MemoryLeaderboardStore();
    const listSpy = vi.spyOn(store, 'listTop');
    const app = createApp({ store, serveStatic: false });

    const r1 = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
      body: JSON.stringify({
        name: '  <b>Noah</b>!!  ',
        apologiesOwed: 42500,
        apologiesYelled: 14,
        maxStars: 3,
        survivalSec: 45,
      }),
    });
    expect(r1.status).toBe(201);
    const created = (await r1.json()) as {
      updated: boolean;
      entry: { name: string; apologiesOwed: number };
    };
    expect(created.updated).toBe(true);
    expect(created.entry.name).toBe('bNoahb!!');
    expect(created.entry.apologiesOwed).toBe(42500);

    const r2 = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.2' },
      body: JSON.stringify({
        name: 'JOSH',
        apologiesOwed: 120000,
        apologiesYelled: 28,
        maxStars: 4,
        survivalSec: 65,
      }),
    });
    expect(r2.status).toBe(201);

    // Two consecutive GETs within 15s should only read from the backing store once!
    const g1 = await app.request('/api/leaderboard');
    const g2 = await app.request('/api/leaderboard');
    expect(g1.status).toBe(200);
    expect(g2.status).toBe(200);
    const data = (await g1.json()) as { scores: Array<{ name: string; apologiesOwed: number }> };
    expect(data.scores[0].name).toBe('JOSH');
    expect(data.scores[1].apologiesOwed).toBe(42500);
    expect(listSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects NaN, negative, impossible, and zero-activity spoof scores with no-PII warning logs', async () => {
    const app = createApp({ store: new MemoryLeaderboardStore(), serveStatic: false });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const validHighCombo = await app.request('/api/leaderboard', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.8' },
        body: JSON.stringify({
          name: 'COMBO',
          apologiesOwed: 4_500_000,
          apologiesYelled: 10,
          maxStars: 5,
          survivalSec: 10,
          propsSmashed: 15,
          copsWrecked: 3,
        }),
      });
      expect(validHighCombo.status).toBe(201);

      const zeroActivitySpoof = await app.request('/api/leaderboard', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.77' },
        body: JSON.stringify({
          name: 'SPOOFNAME',
          apologiesOwed: 5_000_000,
          apologiesYelled: 5,
          maxStars: 4,
          survivalSec: 60,
          propsSmashed: 0,
          copsWrecked: 0,
          playerId: 'secret-player-id-1234',
          buildId: 'build-42',
        }),
      });
      expect(zeroActivitySpoof.status).toBe(400);
      const errBody = (await zeroActivitySpoof.json()) as { error: string };
      expect(errBody.error).toBe('implausible_score');

      expect(warnSpy).toHaveBeenCalledTimes(1);
      const logged = String(warnSpy.mock.calls[0]?.[0] ?? '');
      expect(logged).toContain('implausible_score');
      expect(logged).toContain('maxPlausibleScore');
      expect(logged).toContain('build-42');
      expect(logged).not.toContain('198.51.100.77');
      expect(logged).not.toContain('SPOOFNAME');
      expect(logged).not.toContain('secret-player-id-1234');

      for (const badBody of [
        { name: 'BAD', apologiesOwed: -100, apologiesYelled: 1, maxStars: 1, survivalSec: 20 },
        { name: 'HACK', apologiesOwed: 99_999_999, apologiesYelled: 1, maxStars: 5, survivalSec: 5 },
        { name: '   ', apologiesOwed: 5000, apologiesYelled: 2, maxStars: 1, survivalSec: 10 },
      ]) {
        const res = await app.request('/api/leaderboard', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.9' },
          body: JSON.stringify(badBody),
        });
        expect(res.status).toBe(400);
      }
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('keeps one PB slot per playerId, allows same handles from distinct players, and hides playerIdHash', async () => {
    const app = createApp({ store: new MemoryLeaderboardStore(), serveStatic: false });

    const first = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.1.1' },
      body: JSON.stringify({
        name: 'DAN',
        apologiesOwed: 100_000,
        apologiesYelled: 8,
        maxStars: 3,
        survivalSec: 40,
        playerId: 'player-alpha-1111',
      }),
    });
    expect(first.status).toBe(201);
    const firstJson = (await first.json()) as {
      updated: boolean;
      entry: Record<string, unknown>;
    };
    expect(firstJson.updated).toBe(true);
    expect(firstJson.entry.playerIdHash).toBeUndefined();

    // Higher PB overwrites in place
    const higher = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.1.1' },
      body: JSON.stringify({
        name: 'DANNY',
        apologiesOwed: 250_000,
        apologiesYelled: 16,
        maxStars: 4,
        survivalSec: 70,
        playerId: 'player-alpha-1111',
      }),
    });
    expect(higher.status).toBe(201);
    const higherJson = (await higher.json()) as {
      updated: boolean;
      entry: { name: string; apologiesOwed: number; playerIdHash?: string };
    };
    expect(higherJson.updated).toBe(true);
    expect(higherJson.entry.name).toBe('DANNY');
    expect(higherJson.entry.apologiesOwed).toBe(250_000);
    expect(higherJson.entry.playerIdHash).toBeUndefined();

    // Lower and equal repeat runs return 200 with updated: false and preserve higher warrant
    const lower = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.1.1' },
      body: JSON.stringify({
        name: 'DANLOW',
        apologiesOwed: 50_000,
        apologiesYelled: 4,
        maxStars: 2,
        survivalSec: 20,
        playerId: 'player-alpha-1111',
      }),
    });
    expect(lower.status).toBe(200);
    const lowerJson = (await lower.json()) as {
      updated: boolean;
      entry: { name: string; apologiesOwed: number; playerIdHash?: string };
    };
    expect(lowerJson.updated).toBe(false);
    expect(lowerJson.entry.name).toBe('DANNY');
    expect(lowerJson.entry.apologiesOwed).toBe(250_000);
    expect(lowerJson.entry.playerIdHash).toBeUndefined();

    // Distinct playerId with same name DANNY gets their own slot
    const otherDan = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.1.2' },
      body: JSON.stringify({
        name: 'DANNY',
        apologiesOwed: 180_000,
        apologiesYelled: 12,
        maxStars: 4,
        survivalSec: 55,
        playerId: 'player-beta-2222',
      }),
    });
    expect(otherDan.status).toBe(201);

    const listRes = await app.request('/api/leaderboard');
    const listData = (await listRes.json()) as {
      scores: Array<{ name: string; apologiesOwed: number; playerIdHash?: string }>;
    };
    expect(listData.scores).toHaveLength(2);
    expect(listData.scores[0].apologiesOwed).toBe(250_000);
    expect(listData.scores[1].apologiesOwed).toBe(180_000);
    expect(listData.scores[0].playerIdHash).toBeUndefined();
    expect(listData.scores[1].playerIdHash).toBeUndefined();
  });

  it('supports legacy clients without playerId and rejects invalid playerId without burning quota', async () => {
    const app = createApp({ store: new MemoryLeaderboardStore(), serveStatic: false });

    const invalid1 = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.2.5' },
      body: JSON.stringify({
        name: 'BADID',
        apologiesOwed: 5000,
        apologiesYelled: 2,
        maxStars: 1,
        survivalSec: 12,
        playerId: 'short',
      }),
    });
    expect(invalid1.status).toBe(400);
    expect(((await invalid1.json()) as { error: string }).error).toBe('invalid_player_id');

    const invalid2 = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.2.5' },
      body: JSON.stringify({
        name: 'BADID',
        apologiesOwed: 5000,
        apologiesYelled: 2,
        maxStars: 1,
        survivalSec: 12,
        playerId: 'bad spaces!',
      }),
    });
    expect(invalid2.status).toBe(400);

    // All 5 quota slots should still be available after validation errors
    for (let i = 0; i < 5; i++) {
      const legacy = await app.request('/api/leaderboard', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.2.5' },
        body: JSON.stringify({
          name: 'LEGACY',
          apologiesOwed: 1000 + i * 500,
          apologiesYelled: 2,
          maxStars: 1,
          survivalSec: 15,
        }),
      });
      expect(legacy.status).toBe(201);
    }

    const sixth = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.2.5' },
      body: JSON.stringify({
        name: 'LEGACY',
        apologiesOwed: 9000,
        apologiesYelled: 2,
        maxStars: 1,
        survivalSec: 15,
      }),
    });
    expect(sixth.status).toBe(429);
  });

  it('persists LocalFileLeaderboardStore PB upsert across reload and strips playerIdHash', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sorry-truck-lb-'));
    const filePath = join(dir, 'lb.json');
    try {
      const store1 = new LocalFileLeaderboardStore(filePath);
      const first = await store1.upsertScore(
        {
          id: 'id-1',
          name: 'TEX',
          apologiesOwed: 100_000,
          apologiesYelled: 5,
          maxStars: 3,
          survivalSec: 30,
          createdAt: '2026-12-28T00:00:00.000Z',
        },
        'hash-tex-1234',
      );
      expect(first.updated).toBe(true);

      const store2 = new LocalFileLeaderboardStore(filePath);
      const lower = await store2.upsertScore(
        {
          id: 'id-2',
          name: 'TEX',
          apologiesOwed: 80_000,
          apologiesYelled: 3,
          maxStars: 2,
          survivalSec: 20,
          createdAt: '2026-12-28T00:01:00.000Z',
        },
        'hash-tex-1234',
      );
      expect(lower.updated).toBe(false);
      expect(lower.entry.apologiesOwed).toBe(100_000);

      const higher = await store2.upsertScore(
        {
          id: 'id-3',
          name: 'TEX2',
          apologiesOwed: 200_000,
          apologiesYelled: 11,
          maxStars: 4,
          survivalSec: 50,
          createdAt: '2026-12-28T00:02:00.000Z',
        },
        'hash-tex-1234',
      );
      expect(higher.updated).toBe(true);

      const store3 = new LocalFileLeaderboardStore(filePath);
      const top = await store3.listTop(10);
      expect(top).toHaveLength(1);
      expect(top[0].name).toBe('TEX2');
      expect(top[0].apologiesOwed).toBe(200_000);
      expect('playerIdHash' in top[0]).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enforces per-IP rate limit (5 submissions per 60s, 6th returns 429)', async () => {
    const app = createApp({ store: new MemoryLeaderboardStore(), serveStatic: false });
    const payload = JSON.stringify({
      name: 'SPAMMER',
      apologiesOwed: 5000,
      apologiesYelled: 3,
      maxStars: 1,
      survivalSec: 15,
    });

    for (let i = 0; i < 5; i++) {
      const res = await app.request('/api/leaderboard', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.5' },
        body: payload,
      });
      expect(res.status).toBe(201);
    }

    const sixth = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.5' },
      body: payload,
    });
    expect(sixth.status).toBe(429);
  });

  it('rejects oversized JSON bodies in Hono before parsing', async () => {
    const app = createApp({ store: new MemoryLeaderboardStore(), serveStatic: false });
    const huge = JSON.stringify({
      name: 'BIG',
      apologiesOwed: 1000,
      apologiesYelled: 1,
      maxStars: 1,
      survivalSec: 10,
      padding: 'x'.repeat(2500),
    });
    const res = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' },
      body: huge,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('invalid_json');
  });
});

describe('MPA static file serving', () => {
  it('redirects directory routes to trailing slash, serves index.html, sets ktx2 MIME, and 404s missing assets', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sorry-truck-static-'));
    try {
      mkdirSync(join(dir, 'subapp'), { recursive: true });
      mkdirSync(join(dir, 'assets/models'), { recursive: true });
      mkdirSync(join(dir, 'assets/decoders/basis'), { recursive: true });
      writeFileSync(join(dir, 'index.html'), '<h1>Root</h1>');
      writeFileSync(join(dir, '404.html'), '<h1>404 Page</h1>');
      writeFileSync(join(dir, 'subapp/index.html'), '<h1>Subapp</h1>');
      writeFileSync(join(dir, 'assets/models/test.ktx2'), 'ktx2bytes');
      writeFileSync(join(dir, 'assets/decoders/basis/basis_transcoder.wasm'), 'wasm');

      const app = createApp({
        store: new MemoryLeaderboardStore(),
        distDir: dir,
        serveStatic: true,
      });

      const redir = await app.request('/subapp?x=1');
      expect(redir.status).toBe(308);
      expect(redir.headers.get('location')).toBe('/subapp/?x=1');

      const sub = await app.request('/subapp/');
      expect(sub.status).toBe(200);
      expect(await sub.text()).toContain('Subapp');
      expect(sub.headers.get('cache-control')).toContain('no-store');

      const missingAsset = await app.request('/assets/models/does-not-exist.glb');
      expect(missingAsset.status).toBe(404);

      const missingPage = await app.request('/nonexistent-route');
      expect(missingPage.status).toBe(404);
      expect(await missingPage.text()).toContain('404 Page');

      const ktx2 = await app.request('/assets/models/test.ktx2');
      expect(ktx2.status).toBe(200);
      expect(ktx2.headers.get('content-type')).toBe('image/ktx2');
      expect(ktx2.headers.get('cache-control')).toContain('max-age=0');

      const wasm = await app.request('/assets/decoders/basis/basis_transcoder.wasm');
      expect(wasm.status).toBe(200);
      expect(wasm.headers.get('content-type')).toBe('application/wasm');
      expect(wasm.headers.get('cache-control')).toContain('immutable');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Multi-game leaderboard isolation', () => {
  it('keeps independent PBs, caches, validation, and top-100 pruning per gameId', async () => {
    const app = createApp({ store: new MemoryLeaderboardStore(), serveStatic: false });

    const se = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.1.0.1' },
      body: JSON.stringify({
        gameId: 'sorry-world',
        name: 'SE_DRIVER',
        apologiesOwed: 180_000,
        apologiesYelled: 7,
        maxStars: 3,
        survivalSec: 40,
        playerId: 'shared-hono-player-1',
      }),
    });
    expect(se.status).toBe(201);

    const hr = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.1.0.1' },
      body: JSON.stringify({
        gameId: 'hog-rash',
        name: 'HOG_RIDER',
        apologiesOwed: 320_000,
        apologiesYelled: 4,
        maxStars: 0,
        survivalSec: 55,
        playerId: 'shared-hono-player-1',
      }),
    });
    expect(hr.status).toBe(201);

    const badGet = await app.request('/api/leaderboard?game=bogus');
    expect(badGet.status).toBe(400);
    expect(((await badGet.json()) as { error: string }).error).toBe('invalid_game_id');

    const badPost = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.1.0.2' },
      body: JSON.stringify({
        gameId: 'bogus',
        name: 'NOPE',
        apologiesOwed: 5000,
        apologiesYelled: 1,
        maxStars: 1,
        survivalSec: 12,
      }),
    });
    expect(badPost.status).toBe(400);
    expect(((await badPost.json()) as { error: string }).error).toBe('invalid_game_id');

    const seRes = (await (await app.request('/api/leaderboard')).json()) as {
      gameId: string;
      scores: Array<{ name: string }>;
    };
    expect(seRes.gameId).toBe('sorry-world');
    expect(seRes.scores.map((s) => s.name)).toEqual(['SE_DRIVER']);

    const hrRes = (await (await app.request('/api/leaderboard?game=hog-rash')).json()) as {
      gameId: string;
      scores: Array<{ name: string }>;
    };
    expect(hrRes.gameId).toBe('hog-rash');
    expect(hrRes.scores.map((s) => s.name)).toEqual(['HOG_RIDER']);

    // Verify per-game pruning on LocalFileLeaderboardStore preserves sorry-world entries
    const dir = mkdtempSync(join(tmpdir(), 'sorry-truck-multigame-'));
    try {
      const fileStore = new LocalFileLeaderboardStore(join(dir, 'lb.json'));
      await fileStore.upsertScore(
        {
          id: 'se-keep',
          name: 'SE_KEEP',
          apologiesOwed: 5000,
          apologiesYelled: 1,
          maxStars: 1,
          survivalSec: 10,
          createdAt: '2026-12-29T00:00:00.000Z',
        },
        null,
        'sorry-world',
      );
      for (let i = 0; i < 105; i++) {
        await fileStore.upsertScore(
          {
            id: `hr-${i}`,
            name: `HR_${i}`,
            apologiesOwed: 1000 + i,
            apologiesYelled: 1,
            maxStars: 0,
            survivalSec: 10,
            createdAt: '2026-12-29T00:00:01.000Z',
          },
          null,
          'hog-rash',
        );
      }
      expect((await fileStore.listTop(25, 'sorry-world')).map((s) => s.name)).toEqual(['SE_KEEP']);
      expect((await fileStore.listTop(100, 'hog-rash')).length).toBe(100);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
