import { describe, expect, it } from 'vitest';
import worker from './index';

interface FakeScoreRow {
  id: string;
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
          const limit = Number(args[0] ?? 25);
          const rows = [...scores]
            .sort(
              (a, b) =>
                b.apologies_owed - a.apologies_owed ||
                b.survival_sec - a.survival_sec ||
                a.created_at.localeCompare(b.created_at),
            )
            .slice(0, limit)
            .map(({ player_id_hash: _hidden, ...pub }) => pub);
          return { results: rows as T[] };
        }
        return { results: [] as T[] };
      },
      async first<T>() {
        if (normalized.startsWith('SELECT window_start_ms, hits FROM rate_limits')) {
          const ipHash = String(args[0]);
          return (rateLimits.get(ipHash) ?? null) as T | null;
        }
        if (normalized.includes('FROM scores WHERE player_id_hash = ?')) {
          const hash = String(args[0]);
          const found = scores.find((s) => s.player_id_hash === hash);
          if (!found) return null;
          const { player_id_hash: _hidden, ...pub } = found;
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
        if (normalized.startsWith('DELETE FROM scores')) {
          const keep = Number(args[0] ?? 100);
          scores.sort((a, b) => b.apologies_owed - a.apologies_owed || b.survival_sec - a.survival_sec);
          const before = scores.length;
          scores.length = Math.min(scores.length, keep);
          return { meta: { changes: before - scores.length } };
        }
        if (normalized.includes('ON CONFLICT(player_id_hash)')) {
          const [id, name, apologies_owed, apologies_yelled, max_stars, survival_sec, created_at, player_id_hash] =
            args as [string, string, number, number, number, number, string, string];
          const existing = scores.find((s) => s.player_id_hash === player_id_hash);
          if (!existing) {
            scores.push({
              id,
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
          const [id, name, apologies_owed, apologies_yelled, max_stars, survival_sec, created_at] =
            args as [string, string, number, number, number, number, string];
          scores.push({
            id,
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
    const j1 = (await r1.json()) as { updated: boolean; entry: Record<string, unknown> };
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
    const getJson = (await getRes.json()) as { scores: Array<Record<string, unknown>> };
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
});
