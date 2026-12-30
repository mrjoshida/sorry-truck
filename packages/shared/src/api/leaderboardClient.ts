import type { GameId } from '../types/sharedTypes';

export type { GameId };

export interface LeaderboardScore {
  id: string;
  name: string;
  apologiesOwed: number;
  apologiesYelled: number;
  maxStars: number;
  survivalSec: number;
  createdAt: string;
}

export interface SubmitScorePayload {
  gameId?: GameId;
  name: string;
  apologiesOwed: number;
  apologiesYelled: number;
  maxStars: number;
  survivalSec: number;
  playerId?: string;
  propsSmashed?: number;
  copsWrecked?: number;
  midairSpins?: number;
  buildId?: string;
}

export interface SubmitScoreResult {
  ok: boolean;
  gameId?: GameId;
  updated?: boolean;
  entry?: LeaderboardScore;
  error?: string;
}

export async function fetchLeaderboard(
  opts: { gameId?: GameId; bustCache?: boolean } = {},
): Promise<LeaderboardScore[]> {
  try {
    const params = new URLSearchParams();
    if (opts.gameId) params.set('game', opts.gameId);
    if (opts.bustCache) params.set('t', String(Date.now()));
    const qs = params.toString();
    const url = qs ? `/api/leaderboard?${qs}` : '/api/leaderboard';
    const resp = await fetch(url, opts.bustCache ? { cache: 'no-store' } : undefined);
    if (!resp.ok) return [];
    const data = (await resp.json()) as { scores?: LeaderboardScore[] };
    return Array.isArray(data.scores) ? data.scores : [];
  } catch {
    return [];
  }
}

export async function submitScore(payload: SubmitScorePayload): Promise<SubmitScoreResult> {
  try {
    const resp = await fetch('/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (resp.ok) {
      const data = (await resp.json().catch(() => ({}))) as {
        gameId?: GameId;
        updated?: boolean;
        entry?: LeaderboardScore;
      };
      return {
        ok: true,
        gameId: data.gameId,
        updated: typeof data.updated === 'boolean' ? data.updated : resp.status === 201,
        entry: data.entry,
      };
    }
    const err = (await resp.json().catch(() => ({}))) as { message?: string; error?: string };
    return { ok: false, error: err.message || err.error || 'Submission failed' };
  } catch {
    return { ok: false, error: 'Network error' };
  }
}
