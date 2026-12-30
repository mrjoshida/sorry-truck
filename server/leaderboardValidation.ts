export const MAX_COMBO = 10;
export const MAX_POWERUP_SCORE_MULTIPLIER = 3.0;
export const MAX_JOB_FORM_SCORE_MULTIPLIER = 1.5;
export const POLITE_DESTRUCTION_MULTIPLIER = 1.5;
export const PEAK_BASE_EVENT_DOLLARS = 75_000;
export const PEAK_SINGLE_EVENT_DOLLARS = Math.round(
  PEAK_BASE_EVENT_DOLLARS *
    MAX_COMBO *
    MAX_POWERUP_SCORE_MULTIPLIER *
    MAX_JOB_FORM_SCORE_MULTIPLIER *
    POLITE_DESTRUCTION_MULTIPLIER,
);
export const PEAK_EVENTS_PER_SEC = 1.0;
export const MAX_SCORE_PER_SEC = Math.round(PEAK_SINGLE_EVENT_DOLLARS * PEAK_EVENTS_PER_SEC);
export const INITIAL_BURST_BUFFER = 15_000_000;
export const HARD_SCORE_CAP = 2_000_000_000;
export const ZERO_ACTIVITY_SCORE_THRESHOLD = 1_000_000;
export const MIN_SCORE_FOR_STARS_CHECK = 250_000;

export const ALLOWED_GAME_IDS = ['sorry-world', 'hog-rash'] as const;
export type GameId = (typeof ALLOWED_GAME_IDS)[number];
export const DEFAULT_GAME_ID: GameId = 'sorry-world';

export const MAX_APOLOGIES_YELLED = 2000;
export const MAX_SURVIVAL_SEC = 3600;
export const MIN_SURVIVAL_SEC = 1;

const PLAYER_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export type LeaderboardValidationError =
  | 'invalid_json'
  | 'invalid_game_id'
  | 'invalid_name'
  | 'invalid_numbers'
  | 'out_of_range'
  | 'invalid_player_id'
  | 'implausible_score';

export interface ValidatedScoreSubmission {
  gameId: GameId;
  name: string;
  apologiesOwed: number;
  apologiesYelled: number;
  maxStars: number;
  survivalSec: number;
  playerId: string | null;
  propsSmashed: number | null;
  copsWrecked: number | null;
  midairSpins: number | null;
  buildId: string | null;
}

export interface RejectionLogMeta {
  reason: LeaderboardValidationError;
  gameId?: string;
  survivalSec?: number;
  apologiesOwed?: number;
  maxPlausibleScore?: number;
  propsSmashed?: number | null;
  copsWrecked?: number | null;
  midairSpins?: number | null;
  buildId?: string | null;
}

export type ValidationResult =
  | { ok: true; data: ValidatedScoreSubmission }
  | { ok: false; error: LeaderboardValidationError; meta: RejectionLogMeta };

export function sanitizePlayerName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[^A-Za-z0-9 _!.\-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12);
}

export function sanitizeBuildId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 48);
  return cleaned.length > 0 ? cleaned : null;
}

export function computeMaxPlausibleScore(survivalSec: number): number {
  const safeSec = Number.isFinite(survivalSec) ? Math.max(0, survivalSec) : 0;
  return Math.min(HARD_SCORE_CAP, Math.round(safeSec * MAX_SCORE_PER_SEC + INITIAL_BURST_BUFFER));
}

export async function hashPlayerId(playerId: string): Promise<string> {
  const bytes = new TextEncoder().encode(`im-sorry-truck-player:${playerId}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest).slice(0, 12), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

export function parseGameId(
  raw: unknown,
): { ok: true; gameId: GameId } | { ok: false; error: 'invalid_game_id' } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, gameId: DEFAULT_GAME_ID };
  }
  if (typeof raw === 'string' && (ALLOWED_GAME_IDS as readonly string[]).includes(raw)) {
    return { ok: true, gameId: raw as GameId };
  }
  return { ok: false, error: 'invalid_game_id' };
}

export function validatePlayerId(
  raw: unknown,
): { ok: true; playerId: string | null } | { ok: false; error: 'invalid_player_id' } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, playerId: null };
  }
  if (typeof raw !== 'string' || !PLAYER_ID_PATTERN.test(raw)) {
    return { ok: false, error: 'invalid_player_id' };
  }
  return { ok: true, playerId: raw };
}

function parseOptionalCount(
  raw: unknown,
): { ok: true; value: number | null } | { ok: false; error: 'invalid_numbers' | 'out_of_range' } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return { ok: false, error: 'invalid_numbers' };
  }
  if (raw < 0 || raw > 1_000_000) {
    return { ok: false, error: 'out_of_range' };
  }
  return { ok: true, value: Math.round(raw) };
}

export function validateScoreSubmission(body: Record<string, unknown>): ValidationResult {
  const buildId = sanitizeBuildId(body.buildId);
  const gameCheck = parseGameId(body.gameId);
  if (!gameCheck.ok) {
    return {
      ok: false,
      error: gameCheck.error,
      meta: { reason: gameCheck.error, buildId },
    };
  }
  const gameId = gameCheck.gameId;
  const name = sanitizePlayerName(body.name);
  if (!name || name.length < 1) {
    return { ok: false, error: 'invalid_name', meta: { reason: 'invalid_name', gameId, buildId } };
  }

  const apologiesOwed = body.apologiesOwed;
  const apologiesYelled = body.apologiesYelled;
  const maxStars = body.maxStars;
  const survivalSec = body.survivalSec;

  if (
    typeof apologiesOwed !== 'number' ||
    typeof apologiesYelled !== 'number' ||
    typeof maxStars !== 'number' ||
    typeof survivalSec !== 'number' ||
    !Number.isFinite(apologiesOwed) ||
    !Number.isFinite(apologiesYelled) ||
    !Number.isFinite(maxStars) ||
    !Number.isFinite(survivalSec)
  ) {
    return {
      ok: false,
      error: 'invalid_numbers',
      meta: { reason: 'invalid_numbers', buildId },
    };
  }

  if (
    apologiesOwed < 0 ||
    apologiesYelled < 0 ||
    maxStars < 0 ||
    maxStars > 5 ||
    survivalSec < MIN_SURVIVAL_SEC ||
    survivalSec > MAX_SURVIVAL_SEC
  ) {
    return {
      ok: false,
      error: 'out_of_range',
      meta: {
        reason: 'out_of_range',
        survivalSec: Math.round(survivalSec),
        apologiesOwed: Math.round(apologiesOwed),
        buildId,
      },
    };
  }

  const playerIdCheck = validatePlayerId(body.playerId);
  if (!playerIdCheck.ok) {
    return {
      ok: false,
      error: playerIdCheck.error,
      meta: {
        reason: playerIdCheck.error,
        survivalSec: Math.round(survivalSec),
        apologiesOwed: Math.round(apologiesOwed),
        buildId,
      },
    };
  }

  const propsCheck = parseOptionalCount(body.propsSmashed);
  if (!propsCheck.ok) {
    return {
      ok: false,
      error: propsCheck.error,
      meta: {
        reason: propsCheck.error,
        survivalSec: Math.round(survivalSec),
        apologiesOwed: Math.round(apologiesOwed),
        buildId,
      },
    };
  }

  const copsCheck = parseOptionalCount(body.copsWrecked);
  if (!copsCheck.ok) {
    return {
      ok: false,
      error: copsCheck.error,
      meta: {
        reason: copsCheck.error,
        survivalSec: Math.round(survivalSec),
        apologiesOwed: Math.round(apologiesOwed),
        buildId,
      },
    };
  }

  const midairSpinsCheck = parseOptionalCount(body.midairSpins);
  if (!midairSpinsCheck.ok) {
    return {
      ok: false,
      error: midairSpinsCheck.error,
      meta: {
        reason: midairSpinsCheck.error,
        survivalSec: Math.round(survivalSec),
        apologiesOwed: Math.round(apologiesOwed),
        buildId,
      },
    };
  }

  const roundedOwed = Math.round(apologiesOwed);
  const roundedSurvival = Math.round(survivalSec);
  const roundedStars = Math.round(maxStars);
  const maxPlausibleScore = computeMaxPlausibleScore(roundedSurvival);
  if (roundedOwed > maxPlausibleScore) {
    return {
      ok: false,
      error: 'implausible_score',
      meta: {
        reason: 'implausible_score',
        survivalSec: roundedSurvival,
        apologiesOwed: roundedOwed,
        maxPlausibleScore,
        propsSmashed: propsCheck.value,
        copsWrecked: copsCheck.value,
        midairSpins: midairSpinsCheck.value,
        buildId,
      },
    };
  }

  if (gameId === 'sorry-world' && roundedStars === 0 && roundedOwed >= MIN_SCORE_FOR_STARS_CHECK) {
    return {
      ok: false,
      error: 'implausible_score',
      meta: {
        reason: 'implausible_score',
        gameId,
        survivalSec: roundedSurvival,
        apologiesOwed: roundedOwed,
        maxPlausibleScore,
        propsSmashed: propsCheck.value,
        copsWrecked: copsCheck.value,
        midairSpins: midairSpinsCheck.value,
        buildId,
      },
    };
  }

  const noSpins = midairSpinsCheck.value === null || midairSpinsCheck.value === 0;
  if (
    gameId === 'sorry-world' &&
    propsCheck.value !== null &&
    copsCheck.value !== null &&
    propsCheck.value === 0 &&
    copsCheck.value === 0 &&
    noSpins &&
    roundedOwed > ZERO_ACTIVITY_SCORE_THRESHOLD
  ) {
    return {
      ok: false,
      error: 'implausible_score',
      meta: {
        reason: 'implausible_score',
        gameId,
        survivalSec: roundedSurvival,
        apologiesOwed: roundedOwed,
        maxPlausibleScore,
        propsSmashed: propsCheck.value,
        copsWrecked: copsCheck.value,
        midairSpins: midairSpinsCheck.value,
        buildId,
      },
    };
  }

  return {
    ok: true,
    data: {
      gameId,
      name,
      apologiesOwed: roundedOwed,
      apologiesYelled: Math.min(MAX_APOLOGIES_YELLED, Math.round(apologiesYelled)),
      maxStars: roundedStars,
      survivalSec: roundedSurvival,
      playerId: playerIdCheck.playerId,
      propsSmashed: propsCheck.value,
      copsWrecked: copsCheck.value,
      midairSpins: midairSpinsCheck.value,
      buildId,
    },
  };
}

export function logLeaderboardRejection(
  runtime: 'worker' | 'hono',
  error: LeaderboardValidationError,
  meta: RejectionLogMeta,
): void {
  const safeMeta: Record<string, unknown> = {
    event: 'leaderboard_rejected',
    runtime,
    error,
    reason: meta.reason,
  };
  if (meta.gameId !== undefined) safeMeta.gameId = meta.gameId;
  if (meta.survivalSec !== undefined) safeMeta.survivalSec = meta.survivalSec;
  if (meta.apologiesOwed !== undefined) safeMeta.apologiesOwed = meta.apologiesOwed;
  if (meta.maxPlausibleScore !== undefined) safeMeta.maxPlausibleScore = meta.maxPlausibleScore;
  if (meta.propsSmashed !== undefined) safeMeta.propsSmashed = meta.propsSmashed;
  if (meta.copsWrecked !== undefined) safeMeta.copsWrecked = meta.copsWrecked;
  if (meta.midairSpins !== undefined) safeMeta.midairSpins = meta.midairSpins;
  if (meta.buildId !== undefined) safeMeta.buildId = meta.buildId;
  console.warn(JSON.stringify(safeMeta));
}
