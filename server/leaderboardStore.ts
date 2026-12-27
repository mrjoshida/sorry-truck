import { readFile, writeFile } from 'node:fs/promises';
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

export interface LeaderboardStore {
  listTop(limit: number): Promise<ScoreEntry[]>;
  addScore(entry: ScoreEntry): Promise<void>;
}

export class MemoryLeaderboardStore implements LeaderboardStore {
  private entries: ScoreEntry[] = [];

  async listTop(limit: number): Promise<ScoreEntry[]> {
    return [...this.entries]
      .sort((a, b) => b.apologiesOwed - a.apologiesOwed || a.createdAt.localeCompare(b.createdAt))
      .slice(0, limit);
  }

  async addScore(entry: ScoreEntry): Promise<void> {
    this.entries.push(entry);
    if (this.entries.length > 200) {
      this.entries.sort((a, b) => b.apologiesOwed - a.apologiesOwed);
      this.entries = this.entries.slice(0, 100);
    }
  }
}

export class LocalFileLeaderboardStore implements LeaderboardStore {
  private readonly filePath: string;
  private loaded = false;
  private entries: ScoreEntry[] = [];

  constructor(filePath = resolve(process.cwd(), '.local-leaderboard.json')) {
    this.filePath = filePath;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    if (existsSync(this.filePath)) {
      try {
        const raw = await readFile(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) this.entries = parsed;
      } catch {
        this.entries = [];
      }
    }
  }

  async listTop(limit: number): Promise<ScoreEntry[]> {
    await this.ensureLoaded();
    return [...this.entries]
      .sort((a, b) => b.apologiesOwed - a.apologiesOwed)
      .slice(0, limit);
  }

  async addScore(entry: ScoreEntry): Promise<void> {
    await this.ensureLoaded();
    this.entries.push(entry);
    this.entries.sort((a, b) => b.apologiesOwed - a.apologiesOwed);
    this.entries = this.entries.slice(0, 100);
    await writeFile(this.filePath, JSON.stringify(this.entries, null, 2), 'utf-8');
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
    return snap.docs.map((d) => d.data() as ScoreEntry);
  }

  async addScore(entry: ScoreEntry): Promise<void> {
    const db = await this.getDb();
    await db.collection(this.collectionName).doc(entry.id).set(entry);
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
