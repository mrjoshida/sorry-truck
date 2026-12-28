import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import { MemoryLeaderboardStore } from '../server/leaderboardStore.js';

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
    const created = (await r1.json()) as { entry: { name: string; apologiesOwed: number } };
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

  it('rejects NaN, negative, or physically impossible scores while allowing high-combo setpiece runs', async () => {
    const app = createApp({ store: new MemoryLeaderboardStore(), serveStatic: false });

    const validHighCombo = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.8' },
      body: JSON.stringify({
        name: 'COMBO',
        apologiesOwed: 4_500_000,
        apologiesYelled: 10,
        maxStars: 5,
        survivalSec: 10,
      }),
    });
    expect(validHighCombo.status).toBe(201);

    const validBurstRun = await app.request('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.8' },
      body: JSON.stringify({
        name: 'BURST',
        apologiesOwed: 14_500_000,
        apologiesYelled: 18,
        maxStars: 5,
        survivalSec: 12,
      }),
    });
    expect(validBurstRun.status).toBe(201);

    for (const badBody of [
      { name: 'BAD', apologiesOwed: -100, apologiesYelled: 1, maxStars: 1, survivalSec: 20 },
      { name: 'HACK', apologiesOwed: 99999999, apologiesYelled: 1, maxStars: 5, survivalSec: 5 },
      { name: '   ', apologiesOwed: 5000, apologiesYelled: 2, maxStars: 1, survivalSec: 10 },
    ]) {
      const res = await app.request('/api/leaderboard', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.9' },
        body: JSON.stringify(badBody),
      });
      expect(res.status).toBe(400);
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
});
