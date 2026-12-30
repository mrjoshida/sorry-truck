import { describe, expect, it } from 'vitest';
import worker from './index';

interface FakeScoreRow {
  id: string;
  game_id: string;
  name: string;
  apologies_owed: number;
  apologies_yelled: number;
  max_stars: number;
  survival_sec: number;
  created_at: string;
  player_id_hash: string | null;
}

function createFakeD1() {
  const scores: FakeScoreRow[] = [];
  const rateLimits = new Map<string, { window_start_ms: number; hits: number }>();

  const makeStatement = (sql: string) => {
    let args: unknown[] = [];
    const normalized = sql.replace(/\s+/g, ' ').trim();
    const stmt = {
      bind(...values: unknown[]) {
        args = values;
        return stmt;
      },
      async all<T>() {
        if (normalized.startsWith('SELECT id, name, apologies_owed')) {
          const [gameId, limitRaw] = args as [string, number];
          const limit = Number(limitRaw ?? 25);
          const rows = scores
            .filter((s) => s.game_id === gameId)
            .sort(
              (a, b) =>
                b.apologies_owed - a.apologies_owed ||
                b.survival_sec - a.survival_sec ||
                a.created_at.localeCompare(b.created_at),
            )
            .slice(0, limit)
            .map(({ player_id_hash: _hidden, game_id: _gid, ...pub }) => pub);
          return { results: rows as T[] };
        }
        return { results: [] as T[] };
      },
      async first<T>() {
        if (normalized.startsWith('SELECT window_start_ms, hits FROM rate_limits')) {
          const ipHash = String(args[0]);
          return (rateLimits.get(ipHash) ?? null) as T | null;
        }
        if (normalized.includes('FROM scores WHERE game_id = ? AND player_id_hash = ?')) {
          const gameId = String(args[0]);
          const hash = String(args[1]);
          const found = scores.find((s) => s.game_id === gameId && s.player_id_hash === hash);
          if (!found) return null;
          const { player_id_hash: _hidden, game_id: _gid, ...pub } = found;
          return pub as T;
        }
        return null;
      },
      async run() {
        if (normalized.startsWith('INSERT INTO rate_limits')) {
          const [ipHash, windowStartMs, nowMs, windowMs] = args as [
            string,
            number,
            number,
            number,
          ];
          const maxHits = Number(args[9] ?? 5);
          const existing = rateLimits.get(ipHash);
          if (!existing || nowMs - existing.window_start_ms >= windowMs) {
            rateLimits.set(ipHash, { window_start_ms: windowStartMs, hits: 1 });
            return { meta: { changes: 1 } };
          }
          if (existing.hits < maxHits) {
            existing.hits += 1;
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        }
        if (normalized.startsWith('DELETE FROM rate_limits')) {
          const cutoff = Number(args[0]);
          let changes = 0;
          for (const [key, val] of rateLimits.entries()) {
            if (val.window_start_ms < cutoff) {
              rateLimits.delete(key);
              changes += 1;
            }
          }
          return { meta: { changes } };
        }
        if (normalized.startsWith('DELETE FROM scores WHERE game_id = ?')) {
          const [gameId, _gameId2, keepRaw] = args as [string, string, number];
          const keep = Number(keepRaw ?? 100);
          const matching = scores
            .filter((s) => s.game_id === gameId)
            .sort(
              (a, b) =>
                b.apologies_owed - a.apologies_owed ||
                b.survival_sec - a.survival_sec ||
                a.created_at.localeCompare(b.created_at),
            );
          const keepIds = new Set(matching.slice(0, keep).map((s) => s.id));
          let changes = 0;
          for (let i = scores.length - 1; i >= 0; i--) {
            if (scores[i].game_id === gameId && !keepIds.has(scores[i].id)) {
              scores.splice(i, 1);
              changes += 1;
            }
          }
          return { meta: { changes } };
        }
        if (normalized.includes('ON CONFLICT(game_id, player_id_hash)')) {
          const [
            id,
            game_id,
            name,
            apologies_owed,
            apologies_yelled,
            max_stars,
            survival_sec,
            created_at,
            player_id_hash,
          ] = args as [
            string,
            string,
            string,
            number,
            number,
            number,
            number,
            string,
            string,
          ];
          const existing = scores.find(
            (s) => s.game_id === game_id && s.player_id_hash === player_id_hash,
          );
          if (!existing) {
            scores.push({
              id,
              game_id,
              name,
              apologies_owed,
              apologies_yelled,
              max_stars,
              survival_sec,
              created_at,
              player_id_hash,
            });
            return { meta: { changes: 1 } };
          }
          if (apologies_owed > existing.apologies_owed) {
            existing.name = name;
            existing.apologies_owed = apologies_owed;
            existing.apologies_yelled = apologies_yelled;
            existing.max_stars = max_stars;
            existing.survival_sec = survival_sec;
            existing.created_at = created_at;
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        }
        if (normalized.startsWith('INSERT INTO scores')) {
          const [
            id,
            game_id,
            name,
            apologies_owed,
            apologies_yelled,
            max_stars,
            survival_sec,
            created_at,
          ] = args as [string, string, string, number, number, number, number, string];
          scores.push({
            id,
            game_id,
            name,
            apologies_owed,
            apologies_yelled,
            max_stars,
            survival_sec,
            created_at,
            player_id_hash: null,
          });
          return { meta: { changes: 1 } };
        }
        return { meta: { changes: 0 } };
      },
    };
    return stmt;
  };

  return {
    scores,
    db: {
      prepare(sql: string) {
        return makeStatement(sql);
      },
    },
  };
}

describe('Cloudflare Worker leaderboard (/api/leaderboard)', () => {
  it('performs atomic PB upsert, preserves higher warrant, and hides player_id_hash', async () => {
    const fakeD1 = createFakeD1();
    const waitPromises: Array<Promise<unknown>> = [];
    const env = {
      DB: fakeD1.db,
      ASSETS: { fetch: async () => new Response('ok') },
    } as unknown as Env;
    const ctx = {
      waitUntil(promise: Promise<unknown>) {
        waitPromises.push(promise);
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext;

    const post = (body: Record<string, unknown>, ip = '192.0.2.10') =>
      worker.fetch(
        new Request('https://sorry.fwdbias.xyz/api/leaderboard', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
          body: JSON.stringify(body),
        }),
        env,
        ctx,
      );

    const r1 = await post({
      name: 'WORKER',
      apologiesOwed: 150_000,
      apologiesYelled: 9,
      maxStars: 3,
      survivalSec: 45,
      playerId: 'worker-player-0001',
    });
    expect(r1.status).toBe(201);
    const j1 = (await r1.json()) as {
      gameId: string;
      updated: boolean;
      entry: Record<string, unknown>;
    };
    expect(j1.gameId).toBe('sorry-world');
    expect(j1.updated).toBe(true);
    expect(j1.entry.player_id_hash).toBeUndefined();

    const r2 = await post({
      name: 'WORKERLOW',
      apologiesOwed: 40_000,
      apologiesYelled: 2,
      maxStars: 1,
      survivalSec: 12,
      playerId: 'worker-player-0001',
    });
    expect(r2.status).toBe(200);
    const j2 = (await r2.json()) as {
      updated: boolean;
      entry: { name: string; apologiesOwed: number };
    };
    expect(j2.updated).toBe(false);
    expect(j2.entry.name).toBe('WORKER');
    expect(j2.entry.apologiesOwed).toBe(150_000);

    const r3 = await post({
      name: 'WORKERPB',
      apologiesOwed: 300_000,
      apologiesYelled: 21,
      maxStars: 5,
      survivalSec: 90,
      playerId: 'worker-player-0001',
    });
    expect(r3.status).toBe(201);
    const j3 = (await r3.json()) as {
      updated: boolean;
      entry: { name: string; apologiesOwed: number };
    };
    expect(j3.updated).toBe(true);
    expect(j3.entry.name).toBe('WORKERPB');
    expect(j3.entry.apologiesOwed).toBe(300_000);
    expect(fakeD1.scores).toHaveLength(1);

    const getRes = await worker.fetch(
      new Request('https://sorry.fwdbias.xyz/api/leaderboard'),
      env,
      ctx,
    );
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as {
      gameId: string;
      scores: Array<Record<string, unknown>>;
    };
    expect(getJson.gameId).toBe('sorry-world');
    expect(getJson.scores).toHaveLength(1);
    expect(getJson.scores[0].name).toBe('WORKERPB');
    expect(getJson.scores[0].player_id_hash).toBeUndefined();

    // Oversized body (>2048 bytes) rejected before burning quota
    const hugeRes = await worker.fetch(
      new Request('https://sorry.fwdbias.xyz/api/leaderboard', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.50' },
        body: JSON.stringify({
          name: 'BIG',
          apologiesOwed: 1000,
          apologiesYelled: 1,
          maxStars: 1,
          survivalSec: 10,
          padding: 'x'.repeat(2500),
        }),
      }),
      env,
      ctx,
    );
    expect(hugeRes.status).toBe(400);
    await Promise.all(waitPromises);
  });

  it('isolates leaderboards, PB slots, validation, and pruning across games', async () => {
    const fakeD1 = createFakeD1();
    const waitPromises: Array<Promise<unknown>> = [];
    const env = {
      DB: fakeD1.db,
      ASSETS: { fetch: async () => new Response('ok') },
    } as unknown as Env;
    const ctx = {
      waitUntil(promise: Promise<unknown>) {
        waitPromises.push(promise);
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext;

    const post = (body: Record<string, unknown>, ip = '192.0.2.20') =>
      worker.fetch(
        new Request('https://sorry.fwdbias.xyz/api/leaderboard', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
          body: JSON.stringify(body),
        }),
        env,
        ctx,
      );

    // Same playerId holds independent PBs across sorry-world and hog-rash
    const se = await post({
      gameId: 'sorry-world',
      name: 'SE_ACE',
      apologiesOwed: 120_000,
      apologiesYelled: 5,
      maxStars: 3,
      survivalSec: 30,
      playerId: 'shared-player-0001',
    });
    expect(se.status).toBe(201);

    // Hog Rash score with 0 Small Earth stars stays valid
    const hr = await post({
      gameId: 'hog-rash',
      name: 'HOG_ACE',
      apologiesOwed: 450_000,
      apologiesYelled: 8,
      maxStars: 0,
      survivalSec: 65,
      playerId: 'shared-player-0001',
    });
    expect(hr.status).toBe(201);

    // Reject invalid game IDs on GET and POST
    const badGet = await worker.fetch(
      new Request('https://sorry.fwdbias.xyz/api/leaderboard?game=bogus'),
      env,
      ctx,
    );
    expect(badGet.status).toBe(400);
    expect(((await badGet.json()) as { error: string }).error).toBe('invalid_game_id');

    const badPost = await post({
      gameId: 'bogus',
      name: 'NOPE',
      apologiesOwed: 5000,
      apologiesYelled: 1,
      maxStars: 1,
      survivalSec: 10,
    });
    expect(badPost.status).toBe(400);
    expect(((await badPost.json()) as { error: string }).error).toBe('invalid_game_id');

    // Fill 105 distinct hog-rash entries and verify pruning never touches sorry-world
    for (let i = 0; i < 105; i++) {
      const ip = `198.51.100.${(i % 200) + 1}`;
      const res = await post(
        {
          gameId: 'hog-rash',
          name: `BIKER${i}`,
          apologiesOwed: 1000 + i * 100,
          apologiesYelled: 1,
          maxStars: 0,
          survivalSec: 20,
        },
        ip,
      );
      expect(res.status).toBe(201);
    }
    await Promise.all(waitPromises);

    const seList = (await (
      await worker.fetch(
        new Request('https://sorry.fwdbias.xyz/api/leaderboard'),
        env,
        ctx,
      )
    ).json()) as { gameId: string; scores: Array<{ name: string }> };
    expect(seList.gameId).toBe('sorry-world');
    expect(seList.scores).toHaveLength(1);
    expect(seList.scores[0].name).toBe('SE_ACE');

    const hrList = (await (
      await worker.fetch(
        new Request('https://sorry.fwdbias.xyz/api/leaderboard?game=hog-rash'),
        env,
        ctx,
      )
    ).json()) as { gameId: string; scores: Array<{ name: string }> };
    expect(hrList.gameId).toBe('hog-rash');
    expect(hrList.scores[0].name).toBe('HOG_ACE');
    expect(fakeD1.scores.filter((s) => s.game_id === 'hog-rash').length).toBe(100);
    expect(fakeD1.scores.filter((s) => s.game_id === 'sorry-world').length).toBe(1);
  });
});
