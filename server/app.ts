import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { Hono } from 'hono';
import {
  createDefaultStore,
  type LeaderboardStore,
  type ScoreEntry,
} from './leaderboardStore.js';
import {
  hashPlayerId,
  logLeaderboardRejection,
  parseGameId,
  sanitizePlayerName,
  type GameId,
  validateScoreSubmission,
} from './leaderboardValidation.js';

export { sanitizePlayerName };

export interface AppOptions {
  store?: LeaderboardStore;
  distDir?: string;
  serveStatic?: boolean;
  cacheTtlMs?: number;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ktx2': 'image/ktx2',
  '.bin': 'application/octet-stream',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
};

function cacheControlForPath(reqPath: string, ext: string): string {
  if (ext === '.html' || reqPath === '/version.json' || reqPath === '/manifest.webmanifest') {
    return 'no-cache, no-store, must-revalidate';
  }
  if (reqPath.startsWith('/assets/models/') || reqPath.startsWith('/assets/audio/')) {
    return 'public, max-age=0, must-revalidate';
  }
  if (
    reqPath.startsWith('/assets/decoders/') ||
    reqPath.startsWith('/assets/') ||
    /^\/[^/]+\/assets\//.test(reqPath)
  ) {
    return 'public, max-age=31536000, immutable';
  }
  return 'public, max-age=60';
}

const MAX_BODY_BYTES = 2048;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 5;
const REJECT_LIMIT_MAX = 20;
const MAX_BUCKETS = 500;

function pruneBuckets(buckets: Map<string, number[]>, now: number): void {
  if (buckets.size <= MAX_BUCKETS) return;
  for (const [key, timestamps] of buckets.entries()) {
    const active = timestamps.filter((ts) => now - ts < RATE_WINDOW_MS);
    if (active.length === 0) {
      buckets.delete(key);
    } else if (active.length !== timestamps.length) {
      buckets.set(key, active);
    }
  }
}

async function readBoundedJson(req: Request): Promise<Record<string, unknown> | null> {
  const contentLength = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return null;
  }
  const reader = req.body?.getReader();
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

export function createApp(opts: AppOptions = {}): Hono {
  const app = new Hono();
  const store = opts.store ?? createDefaultStore();
  const distDir = resolve(opts.distDir ?? resolve(process.cwd(), 'dist'));
  const serveStatic = opts.serveStatic ?? true;
  const cacheTtlMs = opts.cacheTtlMs ?? 15_000;

  const cachedByGame = new Map<GameId, { scores: ScoreEntry[]; at: number }>();

  // In-memory per-IP rate limiters: 5 valid submissions/min + 20 invalid/min throttle
  const rateBuckets = new Map<string, number[]>();
  const rejectBuckets = new Map<string, number[]>();

  const leaderboardCacheHeader = `public, max-age=${Math.max(0, Math.round(cacheTtlMs / 1000))}, s-maxage=${Math.max(0, Math.round(cacheTtlMs / 1000))}`;

  app.get('/api/health', (c) => c.json({ ok: true, service: 'im-sorry-truck-game' }));
  app.on('HEAD', '/api/health', (c) =>
    c.body(null, 200, { 'Content-Type': 'application/json; charset=utf-8' }),
  );

  app.on('HEAD', '/api/leaderboard', (c) =>
    c.body(null, 200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': leaderboardCacheHeader,
    }),
  );

  app.get('/api/leaderboard', async (c) => {
    const gameCheck = parseGameId(c.req.query('game'));
    if (!gameCheck.ok) {
      return c.json({ error: gameCheck.error }, 400);
    }
    const gameId = gameCheck.gameId;
    const now = Date.now();
    const cached = cachedByGame.get(gameId);
    if (cached && now - cached.at < cacheTtlMs) {
      return c.json({ gameId, scores: cached.scores, cached: true }, 200, {
        'Cache-Control': leaderboardCacheHeader,
      });
    }
    try {
      const scores = await store.listTop(25, gameId);
      cachedByGame.set(gameId, { scores, at: now });
      return c.json({ gameId, scores, cached: false }, 200, {
        'Cache-Control': leaderboardCacheHeader,
      });
    } catch (err) {
      console.error('Leaderboard read failed:', err);
      return c.json({ gameId, scores: cached?.scores ?? [], error: 'store_unavailable' }, 503);
    }
  });

  app.post('/api/leaderboard', async (c) => {
    const ip =
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      c.req.header('x-real-ip') ||
      'unknown';
    const now = Date.now();
    pruneBuckets(rateBuckets, now);
    pruneBuckets(rejectBuckets, now);

    const recordRejection = (
      error: Parameters<typeof logLeaderboardRejection>[1],
      meta: Parameters<typeof logLeaderboardRejection>[2],
    ) => {
      const recentRejects = (rejectBuckets.get(ip) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
      if (recentRejects.length >= REJECT_LIMIT_MAX) {
        return c.json({ error: 'rate_limited', message: 'Slow down! Too many invalid requests.' }, 429);
      }
      recentRejects.push(now);
      rejectBuckets.set(ip, recentRejects);
      logLeaderboardRejection('hono', error, meta);
      return c.json({ error }, 400);
    };

    const body = await readBoundedJson(c.req.raw);
    if (!body) {
      return recordRejection('invalid_json', { reason: 'invalid_json' });
    }

    // Validate before checking/bumping valid submission quota so typos never burn a player's 5/min quota
    const validation = validateScoreSubmission(body);
    if (!validation.ok) {
      return recordRejection(validation.error, validation.meta);
    }
    const validated = validation.data;

    // Reserve the slot synchronously before any async work to prevent concurrent TOCTOU bursts
    const recent = (rateBuckets.get(ip) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
    if (recent.length >= RATE_LIMIT_MAX) {
      return c.json({ error: 'rate_limited', message: 'Slow down! Max 5 submissions per minute.' }, 429);
    }
    recent.push(now);
    rateBuckets.set(ip, recent);

    const playerIdHash = validated.playerId ? await hashPlayerId(validated.playerId) : null;
    const entry: ScoreEntry = {
      id: randomUUID(),
      name: validated.name,
      apologiesOwed: validated.apologiesOwed,
      apologiesYelled: validated.apologiesYelled,
      maxStars: validated.maxStars,
      survivalSec: validated.survivalSec,
      createdAt: new Date().toISOString(),
    };

    try {
      const result = await store.upsertScore(entry, playerIdHash, validated.gameId);
      if (result.updated) {
        cachedByGame.delete(validated.gameId); // Invalidate only the affected game's read cache
      }
      return c.json(
        { gameId: validated.gameId, entry: result.entry, updated: result.updated },
        result.updated ? 201 : 200,
      );
    } catch (err) {
      // Roll back the reserved slot only if the store itself failed
      const idx = recent.indexOf(now);
      if (idx !== -1) recent.splice(idx, 1);
      rateBuckets.set(ip, recent);
      console.error('Leaderboard write failed:', err);
      return c.json({ error: 'store_write_failed' }, 503);
    }
  });

  if (serveStatic) {
    app.get('*', async (c) => {
      const reqPath = c.req.path;
      const normalizedPath = reqPath === '/' ? '/index.html' : reqPath;
      const safeRel = normalizedPath.replace(/^\/+/, '');
      const fullPath = resolve(distDir, safeRel);
      const isInsideDist = fullPath === distDir || fullPath.startsWith(distDir + sep);

      if (!isInsideDist) {
        return c.text('Not found', 404);
      }

      let targetFile: string | null = null;
      let servedPath = normalizedPath;
      try {
        const st = await stat(fullPath);
        if (st.isDirectory()) {
          const indexFile = resolve(fullPath, 'index.html');
          if (existsSync(indexFile)) {
            if (reqPath !== '/' && !reqPath.endsWith('/')) {
              const query = new URL(c.req.url).search;
              return c.redirect(`${reqPath}/${query}`, 308);
            }
            targetFile = indexFile;
            servedPath = `${reqPath.replace(/\/+$/, '')}/index.html`;
          }
        } else if (st.isFile()) {
          targetFile = fullPath;
        }
      } catch {
        targetFile = null;
      }

      if (!targetFile) {
        const hasExt = extname(reqPath).length > 0;
        const isAssetPath = reqPath.startsWith('/assets/');
        if (!hasExt && !isAssetPath) {
          const notFoundPage = resolve(distDir, '404.html');
          if (existsSync(notFoundPage)) {
            const bytes = await readFile(notFoundPage);
            return c.body(bytes, 404, {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-cache, no-store, must-revalidate',
            });
          }
        }
        if (!existsSync(resolve(distDir, 'index.html')) && !hasExt && !isAssetPath) {
          return c.text('Frontend build missing. Run pnpm build first.', 404);
        }
        return c.text('Not found', 404);
      }

      try {
        const bytes = await readFile(targetFile);
        const ext = extname(targetFile).toLowerCase();
        const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
        return c.body(bytes, 200, {
          'Content-Type': mime,
          'Cache-Control': cacheControlForPath(servedPath, ext),
        });
      } catch {
        return c.text('Not found', 404);
      }
    });
  }

  return app;
}
