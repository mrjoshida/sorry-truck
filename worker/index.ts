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

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

function sanitizePlayerName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[^A-Za-z0-9 _!.\-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12);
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

async function handleGetLeaderboard(env: Env): Promise<Response> {
  try {
    const { results } = await env.DB.prepare(
      `SELECT id, name, apologies_owed, apologies_yelled, max_stars, survival_sec, created_at
       FROM scores
       ORDER BY apologies_owed DESC, survival_sec DESC
       LIMIT ?`,
    )
      .bind(LEADERBOARD_LIMIT)
      .all<ScoreRow>();

    const scores = (results ?? []).map(mapRow);
    return json(
      { scores },
      200,
      { 'Cache-Control': `public, max-age=${CACHE_TTL_SEC}, s-maxage=${CACHE_TTL_SEC}` },
    );
  } catch (err) {
    console.error(JSON.stringify({ event: 'leaderboard_read_failed', error: String(err) }));
    return json({ scores: [], error: 'store_unavailable' }, 503);
  }
}

async function checkAndBumpRateLimit(env: Env, ipHash: string, nowMs: number): Promise<boolean> {
  const existing = await env.DB.prepare(
    'SELECT window_start_ms, hits FROM rate_limits WHERE ip_hash = ?',
  )
    .bind(ipHash)
    .first<{ window_start_ms: number; hits: number }>();

  if (!existing || nowMs - existing.window_start_ms >= RATE_WINDOW_MS) {
    await env.DB.prepare(
      `INSERT INTO rate_limits (ip_hash, window_start_ms, hits)
       VALUES (?, ?, 1)
       ON CONFLICT(ip_hash) DO UPDATE SET window_start_ms = excluded.window_start_ms, hits = 1`,
    )
      .bind(ipHash, nowMs)
      .run();
    return true;
  }

  if (existing.hits >= RATE_LIMIT_MAX) {
    return false;
  }

  await env.DB.prepare('UPDATE rate_limits SET hits = hits + 1 WHERE ip_hash = ?')
    .bind(ipHash)
    .run();
  return true;
}

async function handlePostLeaderboard(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  // Parse and validate JSON BEFORE bumping rate limit so typos never burn a valid player's quota
  const body = await readBoundedJson(request);
  if (!body) {
    return json({ error: 'invalid_json' }, 400);
  }

  const name = sanitizePlayerName(body.name);
  const apologiesOwed = Number(body.apologiesOwed);
  const apologiesYelled = Number(body.apologiesYelled);
  const maxStars = Number(body.maxStars);
  const survivalSec = Number(body.survivalSec);

  if (!name || name.length < 1) {
    return json({ error: 'invalid_name' }, 400);
  }
  if (
    !Number.isFinite(apologiesOwed) ||
    !Number.isFinite(apologiesYelled) ||
    !Number.isFinite(maxStars) ||
    !Number.isFinite(survivalSec)
  ) {
    return json({ error: 'invalid_numbers' }, 400);
  }
  if (
    apologiesOwed < 0 ||
    apologiesYelled < 0 ||
    maxStars < 0 ||
    maxStars > 5 ||
    survivalSec < 1 ||
    survivalSec > 3600
  ) {
    return json({ error: 'out_of_range' }, 400);
  }

  const maxPlausibleScore = Math.round(survivalSec * 4_000_000 + 12_000_000);
  if (apologiesOwed > maxPlausibleScore) {
    return json({ error: 'implausible_score' }, 400);
  }

  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const ipHash = await hashClientIp(ip);
  const nowMs = Date.now();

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
  }

  const entry: ScoreEntry = {
    id: crypto.randomUUID(),
    name,
    apologiesOwed: Math.round(apologiesOwed),
    apologiesYelled: Math.min(2000, Math.round(apologiesYelled)),
    maxStars: Math.round(maxStars),
    survivalSec: Math.round(survivalSec),
    createdAt: new Date().toISOString(),
  };

  try {
    await env.DB.prepare(
      `INSERT INTO scores (id, name, apologies_owed, apologies_yelled, max_stars, survival_sec, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        entry.id,
        entry.name,
        entry.apologiesOwed,
        entry.apologiesYelled,
        entry.maxStars,
        entry.survivalSec,
        entry.createdAt,
      )
      .run();

    // Keep D1 storage tiny forever asynchronously
    ctx.waitUntil(
      Promise.all([
        env.DB.prepare(
          `DELETE FROM scores WHERE id NOT IN (
             SELECT id FROM scores ORDER BY apologies_owed DESC, survival_sec DESC LIMIT ?
           )`,
        )
          .bind(PRUNE_KEEP_ROWS)
          .run(),
        env.DB.prepare('DELETE FROM rate_limits WHERE window_start_ms < ?')
          .bind(nowMs - RATE_WINDOW_MS * 10)
          .run(),
      ]),
    );

    return json({ entry }, 201);
  } catch (err) {
    console.error(JSON.stringify({ event: 'leaderboard_write_failed', error: String(err) }));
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
        return handleGetLeaderboard(env);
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
