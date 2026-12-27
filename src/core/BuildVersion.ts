declare const __BUILD_ID__: string | undefined;

export const BUILD_ID =
  typeof __BUILD_ID__ === 'string' && __BUILD_ID__.length > 0 ? __BUILD_ID__ : 'dev';

export function versionedAssetUrl(path: string, buildId = BUILD_ID): string {
  if (!buildId || buildId === 'dev') return path;
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}v=${encodeURIComponent(buildId)}`;
}

export interface VersionWatcherOptions {
  minCheckIntervalMs?: number;
  fetchFn?: typeof fetch;
  reloadFn?: () => void;
  nowFn?: () => number;
}

const DEFAULT_MIN_CHECK_INTERVAL_MS = 20_000;
const POLL_INTERVAL_MS = 90_000;

export class VersionWatcher {
  private readonly currentBuildId: string;
  private readonly minCheckIntervalMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly reloadFn: () => void;
  private readonly nowFn: () => number;

  private updateAvailable = false;
  private reloading = false;
  private lastCheckMs = -Infinity;
  private inFlight: Promise<boolean> | null = null;

  constructor(currentBuildId: string, opts: VersionWatcherOptions = {}) {
    this.currentBuildId = currentBuildId;
    this.minCheckIntervalMs = opts.minCheckIntervalMs ?? DEFAULT_MIN_CHECK_INTERVAL_MS;
    this.fetchFn = opts.fetchFn ?? ((input, init) => fetch(input, init));
    this.reloadFn = opts.reloadFn ?? (() => window.location.reload());
    this.nowFn = opts.nowFn ?? (() => Date.now());
  }

  isUpdateAvailable(): boolean {
    return this.updateAvailable;
  }

  async checkForUpdate(force = false): Promise<boolean> {
    if (this.currentBuildId === 'dev' || this.updateAvailable) {
      return this.updateAvailable;
    }
    const now = this.nowFn();
    if (!force && now - this.lastCheckMs < this.minCheckIntervalMs) {
      return false;
    }
    if (this.inFlight) return this.inFlight;

    this.lastCheckMs = now;
    this.inFlight = (async () => {
      try {
        const resp = await this.fetchFn(`/version.json?t=${now}`, { cache: 'no-store' });
        if (!resp.ok) return false;
        const data = (await resp.json()) as { buildId?: unknown };
        if (
          typeof data.buildId === 'string' &&
          data.buildId.length > 0 &&
          data.buildId !== this.currentBuildId
        ) {
          this.updateAvailable = true;
          return true;
        }
        return false;
      } catch {
        return false;
      } finally {
        this.inFlight = null;
      }
    })();

    return this.inFlight;
  }

  reloadIfUpdatePending(): boolean {
    if (!this.updateAvailable || this.reloading) return false;
    this.reloading = true;
    this.reloadFn();
    return true;
  }

  attachWindowListeners(isSafeToReloadNow: () => boolean): () => void {
    const checkAndMaybeReload = (force: boolean) => {
      void this.checkForUpdate(force).then((hasUpdate) => {
        if (hasUpdate && isSafeToReloadNow()) {
          this.reloadIfUpdatePending();
        }
      });
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkAndMaybeReload(false);
      }
    };

    const onPageShow = (ev: PageTransitionEvent) => {
      if (ev.persisted) {
        checkAndMaybeReload(true);
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible' && isSafeToReloadNow()) {
        checkAndMaybeReload(false);
      }
    }, POLL_INTERVAL_MS);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
      window.clearInterval(intervalId);
    };
  }
}
