import {
  hashPlayerId,
  logLeaderboardRejection,
  parseGameId,
  type GameId,
  validateScoreSubmission,
} from '../server/leaderboardValidation';

interface ScoreRow {
  id: string;
  name: string;
  apologies_owed: number;
  apologies_yelled: number;
  max_stars: number;
  survival_sec: number;
  created_at: string;
}

interface ScoreEntry {
  id: string;
  name: string;
  apologiesOwed: number;
  apologiesYelled: number;
  maxStars: number;
  survivalSec: number;
  createdAt: string;
}

const MAX_BODY_BYTES = 2048;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 5;
const LEADERBOARD_LIMIT = 25;
const PRUNE_KEEP_ROWS = 100;
const CACHE_TTL_SEC = 15;
const REJECT_LOG_COOLDOWN_MS = 10_000;
const MAX_REJECT_LOG_KEYS = 500;
const lastRejectLogByReason = new Map<string, number>();

function maybeLogWorkerRejection(
  error: Parameters<typeof logLeaderboardRejection>[1],
  meta: Parameters<typeof logLeaderboardRejection>[2],
  nowMs: number,
): void {
  const key = `${error}:${meta.buildId ?? 'none'}`;
  const last = lastRejectLogByReason.get(key) ?? 0;
  if (nowMs - last < REJECT_LOG_COOLDOWN_MS) return;
  if (lastRejectLogByReason.size >= MAX_REJECT_LOG_KEYS) {
    lastRejectLogByReason.clear();
  }
  lastRejectLogByReason.set(key, nowMs);
  logLeaderboardRejection('worker', error, meta);
}

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

async function hashClientIp(ip: string): Promise<string> {
  const bytes = new TextEncoder().encode(`im-sorry-truck:${ip}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function readBoundedJson(request: Request): Promise<Record<string, unknown> | null> {
  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return null;
  }
  const reader = request.body?.getReader();
  if (!reader) return null;

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(merged)) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function mapRow(row: ScoreRow): ScoreEntry {
  return {
    id: row.id,
    name: row.name,
    apologiesOwed: row.apologies_owed,
    apologiesYelled: row.apologies_yelled,
    maxStars: row.max_stars,
    survivalSec: row.survival_sec,
    createdAt: row.created_at,
  };
}

async function handleGetLeaderboard(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const gameCheck = parseGameId(url.searchParams.get('game'));
  if (!gameCheck.ok) {
    return json({ error: gameCheck.error }, 400);
  }
  const gameId = gameCheck.gameId;
  try {
    const { results } = await env.DB.prepare(
      `SELECT id, name, apologies_owed, apologies_yelled, max_stars, survival_sec, created_at
       FROM scores
       WHERE game_id = ?
       ORDER BY apologies_owed DESC, survival_sec DESC, created_at ASC
       LIMIT ?`,
    )
      .bind(gameId, LEADERBOARD_LIMIT)
      .all<ScoreRow>();

    const scores = (results ?? []).map(mapRow);
    return json(
      { gameId, scores },
      200,
      { 'Cache-Control': `public, max-age=${CACHE_TTL_SEC}, s-maxage=${CACHE_TTL_SEC}` },
    );
  } catch (err) {
    console.error(JSON.stringify({ event: 'leaderboard_read_failed', gameId, error: String(err) }));
    return json({ gameId, scores: [], error: 'store_unavailable' }, 503);
  }
}

async function checkAndBumpRateLimit(env: Env, ipHash: string, nowMs: number): Promise<boolean> {
  const result = await env.DB.prepare(
    `INSERT INTO rate_limits (ip_hash, window_start_ms, hits)
     VALUES (?, ?, 1)
     ON CONFLICT(ip_hash) DO UPDATE SET
       window_start_ms = CASE WHEN (? - rate_limits.window_start_ms) >= ? THEN ? ELSE rate_limits.window_start_ms END,
       hits = CASE WHEN (? - rate_limits.window_start_ms) >= ? THEN 1 ELSE rate_limits.hits + 1 END
     WHERE (? - rate_limits.window_start_ms) >= ? OR rate_limits.hits < ?`,
  )
    .bind(
      ipHash,
      nowMs,
      nowMs,
      RATE_WINDOW_MS,
      nowMs,
      nowMs,
      RATE_WINDOW_MS,
      nowMs,
      RATE_WINDOW_MS,
      RATE_LIMIT_MAX,
    )
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

async function handlePostLeaderboard(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const nowMs = Date.now();
  // Parse and validate JSON BEFORE bumping rate limit so typos never burn a valid player's quota
  const body = await readBoundedJson(request);
  if (!body) {
    maybeLogWorkerRejection('invalid_json', { reason: 'invalid_json' }, nowMs);
    return json({ error: 'invalid_json' }, 400);
  }

  const validation = validateScoreSubmission(body);
  if (!validation.ok) {
    maybeLogWorkerRejection(validation.error, validation.meta, nowMs);
    return json({ error: validation.error }, 400);
  }
  const validated = validation.data;

  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const ipHash = await hashClientIp(ip);

  try {
    const allowed = await checkAndBumpRateLimit(env, ipHash, nowMs);
    if (!allowed) {
      return json(
        { error: 'rate_limited', message: 'Slow down! Max 5 submissions per minute.' },
        429,
      );
    }
  } catch (err) {
    console.error(JSON.stringify({ event: 'rate_limit_check_failed', error: String(err) }));
    return json({ error: 'store_unavailable' }, 503);
  }

  const gameId: GameId = validated.gameId;
  const playerIdHash = validated.playerId ? await hashPlayerId(validated.playerId) : null;
  const entry: ScoreEntry = {
    id: crypto.randomUUID(),
    name: validated.name,
    apologiesOwed: validated.apologiesOwed,
    apologiesYelled: validated.apologiesYelled,
    maxStars: validated.maxStars,
    survivalSec: validated.survivalSec,
    createdAt: new Date().toISOString(),
  };

  try {
    let canonicalEntry: ScoreEntry | null = entry;
    let updated = true;

    if (playerIdHash) {
      const writeResult = await env.DB.prepare(
        `INSERT INTO scores (id, game_id, name, apologies_owed, apologies_yelled, max_stars, survival_sec, created_at, player_id_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(game_id, player_id_hash) WHERE player_id_hash IS NOT NULL DO UPDATE SET
           name = excluded.name,
           apologies_owed = excluded.apologies_owed,
           apologies_yelled = excluded.apologies_yelled,
           max_stars = excluded.max_stars,
           survival_sec = excluded.survival_sec,
           created_at = excluded.created_at
         WHERE excluded.apologies_owed > scores.apologies_owed`,
      )
        .bind(
          entry.id,
          gameId,
          entry.name,
          entry.apologiesOwed,
          entry.apologiesYelled,
          entry.maxStars,
          entry.survivalSec,
          entry.createdAt,
          playerIdHash,
        )
        .run();

      updated = (writeResult.meta?.changes ?? 0) > 0;
      const stored = await env.DB.prepare(
        `SELECT id, name, apologies_owed, apologies_yelled, max_stars, survival_sec, created_at
         FROM scores
         WHERE game_id = ? AND player_id_hash = ?`,
      )
        .bind(gameId, playerIdHash)
        .first<ScoreRow>();
      canonicalEntry = stored ? mapRow(stored) : updated ? entry : null;
    } else {
      await env.DB.prepare(
        `INSERT INTO scores (id, game_id, name, apologies_owed, apologies_yelled, max_stars, survival_sec, created_at, player_id_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
        .bind(
          entry.id,
          gameId,
          entry.name,
          entry.apologiesOwed,
          entry.apologiesYelled,
          entry.maxStars,
          entry.survivalSec,
          entry.createdAt,
        )
        .run();
    }

    // Keep D1 storage tiny forever asynchronously, pruning strictly per game
    const cleanupTasks: Array<Promise<unknown>> = [
      env.DB.prepare('DELETE FROM rate_limits WHERE window_start_ms < ?')
        .bind(nowMs - RATE_WINDOW_MS * 10)
        .run(),
    ];
    if (updated) {
      cleanupTasks.push(
        env.DB.prepare(
          `DELETE FROM scores WHERE game_id = ? AND id NOT IN (
             SELECT id FROM scores WHERE game_id = ? ORDER BY apologies_owed DESC, survival_sec DESC, created_at ASC LIMIT ?
           )`,
        )
          .bind(gameId, gameId, PRUNE_KEEP_ROWS)
          .run(),
      );
    }
    ctx.waitUntil(Promise.all(cleanupTasks));

    return json({ gameId, entry: canonicalEntry, updated }, updated ? 201 : 200);
  } catch (err) {
    console.error(JSON.stringify({ event: 'leaderboard_write_failed', gameId, error: String(err) }));
    return json({ error: 'store_write_failed' }, 503);
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      if (request.method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
      if (request.method === 'GET') {
        return json({ ok: true, service: 'im-sorry-truck-game', runtime: 'cloudflare-workers' });
      }
      return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, HEAD' });
    }

    if (url.pathname === '/api/leaderboard') {
      if (request.method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': `public, max-age=${CACHE_TTL_SEC}, s-maxage=${CACHE_TTL_SEC}`,
          },
        });
      }
      if (request.method === 'GET') {
        return handleGetLeaderboard(request, env);
      }
      if (request.method === 'POST') {
        return handlePostLeaderboard(request, env, ctx);
      }
      return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, HEAD, POST' });
    }

    if (url.pathname.startsWith('/api/')) {
      return json({ error: 'not_found' }, 404);
    }

    // All non-API traffic goes straight to free Cloudflare Workers Static Assets
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
