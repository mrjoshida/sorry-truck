import { readFile, rename, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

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
  listTop(limit: number): Promise<ScoreEntry[]>;
  addScore(entry: ScoreEntry): Promise<void>;
  upsertScore(entry: ScoreEntry, playerIdHash?: string | null): Promise<UpsertScoreResult>;
}

type StoredScoreRecord = ScoreEntry & { playerIdHash?: string };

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

export class MemoryLeaderboardStore implements LeaderboardStore {
  private entries: StoredScoreRecord[] = [];

  async listTop(limit: number): Promise<ScoreEntry[]> {
    return [...this.entries].sort(compareScores).slice(0, limit).map(toPublicScore);
  }

  async addScore(entry: ScoreEntry): Promise<void> {
    await this.upsertScore(entry, null);
  }

  async upsertScore(entry: ScoreEntry, playerIdHash?: string | null): Promise<UpsertScoreResult> {
    if (playerIdHash) {
      const existing = this.entries.find((e) => e.playerIdHash === playerIdHash);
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
      this.entries.push({ ...toPublicScore(entry), playerIdHash });
    } else {
      this.entries.push(toPublicScore(entry));
    }

    if (this.entries.length > 200) {
      this.entries.sort(compareScores);
      this.entries = this.entries.slice(0, 100);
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

  async listTop(limit: number): Promise<ScoreEntry[]> {
    await this.ensureLoaded();
    return [...this.entries].sort(compareScores).slice(0, limit).map(toPublicScore);
  }

  async addScore(entry: ScoreEntry): Promise<void> {
    await this.upsertScore(entry, null);
  }

  async upsertScore(entry: ScoreEntry, playerIdHash?: string | null): Promise<UpsertScoreResult> {
    let result: UpsertScoreResult = { entry: toPublicScore(entry), updated: true };

    const task = this.writeQueue.then(async () => {
      await this.ensureLoaded();
      const nextEntries = this.entries.map((e) => ({ ...e }));
      let resultEntry: ScoreEntry;

      if (playerIdHash) {
        const existing = nextEntries.find((e) => e.playerIdHash === playerIdHash);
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
          nextEntries.push({ ...toPublicScore(entry), playerIdHash });
          resultEntry = toPublicScore(entry);
        }
      } else {
        nextEntries.push(toPublicScore(entry));
        resultEntry = toPublicScore(entry);
      }

      nextEntries.sort(compareScores);
      const trimmed = nextEntries.slice(0, 100);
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

  async listTop(limit: number): Promise<ScoreEntry[]> {
    const db = await this.getDb();
    const snap = await db
      .collection(this.collectionName)
      .orderBy('apologiesOwed', 'desc')
      .limit(limit)
      .get();
    return snap.docs
      .map((d) => toPublicScore(d.data() as StoredScoreRecord))
      .sort(compareScores);
  }

  async addScore(entry: ScoreEntry): Promise<void> {
    await this.upsertScore(entry, null);
  }

  async upsertScore(entry: ScoreEntry, playerIdHash?: string | null): Promise<UpsertScoreResult> {
    const db = await this.getDb();
    const publicEntry = toPublicScore(entry);

    if (!playerIdHash) {
      await db.collection(this.collectionName).doc(publicEntry.id).set(publicEntry);
      return { entry: publicEntry, updated: true };
    }

    const docRef = db.collection(this.collectionName).doc(`player_${playerIdHash}`);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        tx.set(docRef, publicEntry);
        return { entry: publicEntry, updated: true };
      }
      const existing = toPublicScore(snap.data() as StoredScoreRecord);
      if (publicEntry.apologiesOwed <= existing.apologiesOwed) {
        return { entry: existing, updated: false };
      }
      const merged: ScoreEntry = { ...publicEntry, id: existing.id };
      tx.set(docRef, merged);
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
