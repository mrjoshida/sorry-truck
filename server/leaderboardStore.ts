import { readFile, rename, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GAME_ID, type GameId } from './leaderboardValidation.js';

export interface ScoreEntry {
  id: string;
  name: string;
  apologiesOwed: number;
  apologiesYelled: number;
  maxStars: number;
  survivalSec: number;
  createdAt: string;
}

export interface UpsertScoreResult {
  entry: ScoreEntry;
  updated: boolean;
}

export interface LeaderboardStore {
  listTop(limit: number, gameId?: GameId): Promise<ScoreEntry[]>;
  addScore(entry: ScoreEntry, gameId?: GameId): Promise<void>;
  upsertScore(
    entry: ScoreEntry,
    playerIdHash?: string | null,
    gameId?: GameId,
  ): Promise<UpsertScoreResult>;
}

type StoredScoreRecord = ScoreEntry & {
  gameId?: GameId;
  playerIdHash?: string;
};

function recordGameId(record: StoredScoreRecord): GameId {
  return record.gameId ?? DEFAULT_GAME_ID;
}

function toPublicScore(record: StoredScoreRecord): ScoreEntry {
  return {
    id: record.id,
    name: record.name,
    apologiesOwed: record.apologiesOwed,
    apologiesYelled: record.apologiesYelled,
    maxStars: record.maxStars,
    survivalSec: record.survivalSec,
    createdAt: record.createdAt,
  };
}

function compareScores(a: ScoreEntry, b: ScoreEntry): number {
  return (
    b.apologiesOwed - a.apologiesOwed ||
    b.survivalSec - a.survivalSec ||
    a.createdAt.localeCompare(b.createdAt)
  );
}

function prunePerGame(entries: StoredScoreRecord[], maxPerGame = 100): StoredScoreRecord[] {
  const byGame = new Map<GameId, StoredScoreRecord[]>();
  for (const e of entries) {
    const gid = recordGameId(e);
    const list = byGame.get(gid) ?? [];
    list.push({ ...e, gameId: gid });
    byGame.set(gid, list);
  }
  const result: StoredScoreRecord[] = [];
  for (const list of byGame.values()) {
    list.sort(compareScores);
    result.push(...list.slice(0, maxPerGame));
  }
  return result;
}

export class MemoryLeaderboardStore implements LeaderboardStore {
  private entries: StoredScoreRecord[] = [];

  async listTop(limit: number, gameId: GameId = DEFAULT_GAME_ID): Promise<ScoreEntry[]> {
    return this.entries
      .filter((e) => recordGameId(e) === gameId)
      .sort(compareScores)
      .slice(0, limit)
      .map(toPublicScore);
  }

  async addScore(entry: ScoreEntry, gameId: GameId = DEFAULT_GAME_ID): Promise<void> {
    await this.upsertScore(entry, null, gameId);
  }

  async upsertScore(
    entry: ScoreEntry,
    playerIdHash?: string | null,
    gameId: GameId = DEFAULT_GAME_ID,
  ): Promise<UpsertScoreResult> {
    if (playerIdHash) {
      const existing = this.entries.find(
        (e) => recordGameId(e) === gameId && e.playerIdHash === playerIdHash,
      );
      if (existing) {
        if (entry.apologiesOwed <= existing.apologiesOwed) {
          return { entry: toPublicScore(existing), updated: false };
        }
        existing.name = entry.name;
        existing.apologiesOwed = entry.apologiesOwed;
        existing.apologiesYelled = entry.apologiesYelled;
        existing.maxStars = entry.maxStars;
        existing.survivalSec = entry.survivalSec;
        existing.createdAt = entry.createdAt;
        return { entry: toPublicScore(existing), updated: true };
      }
      this.entries.push({ ...toPublicScore(entry), gameId, playerIdHash });
    } else {
      this.entries.push({ ...toPublicScore(entry), gameId });
    }

    const gameCount = this.entries.filter((e) => recordGameId(e) === gameId).length;
    if (gameCount > 100) {
      this.entries = prunePerGame(this.entries, 100);
    }
    return { entry: toPublicScore(entry), updated: true };
  }
}

export class LocalFileLeaderboardStore implements LeaderboardStore {
  private readonly filePath: string;
  private loadPromise: Promise<void> | null = null;
  private writeQueue: Promise<void> = Promise.resolve();
  private entries: StoredScoreRecord[] = [];

  constructor(filePath = resolve(process.cwd(), '.local-leaderboard.json')) {
    this.filePath = filePath;
  }

  private async ensureLoaded(): Promise<void> {
    if (!this.loadPromise) {
      this.loadPromise = (async () => {
        if (existsSync(this.filePath)) {
          try {
            const raw = await readFile(this.filePath, 'utf-8');
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) this.entries = parsed;
          } catch {
            this.entries = [];
          }
        }
      })();
    }
    return this.loadPromise;
  }

  async listTop(limit: number, gameId: GameId = DEFAULT_GAME_ID): Promise<ScoreEntry[]> {
    await this.ensureLoaded();
    return this.entries
      .filter((e) => recordGameId(e) === gameId)
      .sort(compareScores)
      .slice(0, limit)
      .map(toPublicScore);
  }

  async addScore(entry: ScoreEntry, gameId: GameId = DEFAULT_GAME_ID): Promise<void> {
    await this.upsertScore(entry, null, gameId);
  }

  async upsertScore(
    entry: ScoreEntry,
    playerIdHash?: string | null,
    gameId: GameId = DEFAULT_GAME_ID,
  ): Promise<UpsertScoreResult> {
    let result: UpsertScoreResult = { entry: toPublicScore(entry), updated: true };

    const task = this.writeQueue.then(async () => {
      await this.ensureLoaded();
      const nextEntries = this.entries.map((e) => ({ ...e }));
      let resultEntry: ScoreEntry;

      if (playerIdHash) {
        const existing = nextEntries.find(
          (e) => recordGameId(e) === gameId && e.playerIdHash === playerIdHash,
        );
        if (existing) {
          if (entry.apologiesOwed <= existing.apologiesOwed) {
            result = { entry: toPublicScore(existing), updated: false };
            return;
          }
          existing.name = entry.name;
          existing.apologiesOwed = entry.apologiesOwed;
          existing.apologiesYelled = entry.apologiesYelled;
          existing.maxStars = entry.maxStars;
          existing.survivalSec = entry.survivalSec;
          existing.createdAt = entry.createdAt;
          resultEntry = toPublicScore(existing);
        } else {
          nextEntries.push({ ...toPublicScore(entry), gameId, playerIdHash });
          resultEntry = toPublicScore(entry);
        }
      } else {
        nextEntries.push({ ...toPublicScore(entry), gameId });
        resultEntry = toPublicScore(entry);
      }

      const trimmed = prunePerGame(nextEntries, 100);
      const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(tmpPath, JSON.stringify(trimmed, null, 2), 'utf-8');
      await rename(tmpPath, this.filePath);
      this.entries = trimmed;
      result = { entry: resultEntry, updated: true };
    });

    this.writeQueue = task.catch(() => {});
    await task;
    return result;
  }
}

export class FirestoreLeaderboardStore implements LeaderboardStore {
  private readonly collectionName = 'scores';
  private dbPromise: Promise<import('@google-cloud/firestore').Firestore> | null = null;

  private async getDb(): Promise<import('@google-cloud/firestore').Firestore> {
    if (!this.dbPromise) {
      this.dbPromise = import('@google-cloud/firestore').then(({ Firestore }) => new Firestore());
    }
    return this.dbPromise;
  }

  async listTop(limit: number, gameId: GameId = DEFAULT_GAME_ID): Promise<ScoreEntry[]> {
    const db = await this.getDb();
    const snap = await db
      .collection(this.collectionName)
      .where('gameId', '==', gameId)
      .orderBy('apologiesOwed', 'desc')
      .limit(limit)
      .get();
    return snap.docs
      .map((d) => toPublicScore(d.data() as StoredScoreRecord))
      .sort(compareScores);
  }

  async addScore(entry: ScoreEntry, gameId: GameId = DEFAULT_GAME_ID): Promise<void> {
    await this.upsertScore(entry, null, gameId);
  }

  async upsertScore(
    entry: ScoreEntry,
    playerIdHash?: string | null,
    gameId: GameId = DEFAULT_GAME_ID,
  ): Promise<UpsertScoreResult> {
    const db = await this.getDb();
    const publicEntry = toPublicScore(entry);

    if (!playerIdHash) {
      await db.collection(this.collectionName).doc(publicEntry.id).set({ ...publicEntry, gameId });
      return { entry: publicEntry, updated: true };
    }

    const docRef = db.collection(this.collectionName).doc(`player_${gameId}_${playerIdHash}`);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        tx.set(docRef, { ...publicEntry, gameId });
        return { entry: publicEntry, updated: true };
      }
      const existing = toPublicScore(snap.data() as StoredScoreRecord);
      if (publicEntry.apologiesOwed <= existing.apologiesOwed) {
        return { entry: existing, updated: false };
      }
      const merged: ScoreEntry = { ...publicEntry, id: existing.id };
      tx.set(docRef, { ...merged, gameId });
      return { entry: merged, updated: true };
    });
  }
}

export function createDefaultStore(): LeaderboardStore {
  const useFirestore =
    process.env.USE_FIRESTORE === 'true' || Boolean(process.env.K_SERVICE);
  if (useFirestore) {
    return new FirestoreLeaderboardStore();
  }
  return new LocalFileLeaderboardStore();
}
