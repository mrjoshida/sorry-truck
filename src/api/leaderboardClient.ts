export interface LeaderboardScore {
  id: string;
  name: string;
  apologiesOwed: number;
  apologiesYelled: number;
  maxStars: number;
  survivalSec: number;
  createdAt: string;
}

export async function fetchLeaderboard(): Promise<LeaderboardScore[]> {
  try {
    const resp = await fetch('/api/leaderboard');
    if (!resp.ok) return [];
    const data = (await resp.json()) as { scores?: LeaderboardScore[] };
    return Array.isArray(data.scores) ? data.scores : [];
  } catch {
    return [];
  }
}

export async function submitScore(payload: {
  name: string;
  apologiesOwed: number;
  apologiesYelled: number;
  maxStars: number;
  survivalSec: number;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const resp = await fetch('/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (resp.ok) return { ok: true };
    const err = (await resp.json().catch(() => ({}))) as { message?: string; error?: string };
    return { ok: false, error: err.message || err.error || 'Submission failed' };
  } catch {
    return { ok: false, error: 'Network error' };
  }
}
