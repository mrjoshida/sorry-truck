import { describe, expect, it, vi } from 'vitest';
import { VersionWatcher, versionedAssetUrl } from '../src/assets/BuildVersion';

describe('BuildVersion', () => {
  it('appends version query parameter only for non-dev build IDs', () => {
    expect(versionedAssetUrl('/assets/models/sorry_truck.glb', 'dev')).toBe(
      '/assets/models/sorry_truck.glb',
    );
    expect(versionedAssetUrl('/assets/models/sorry_truck.glb', '')).toBe(
      '/assets/models/sorry_truck.glb',
    );
    expect(versionedAssetUrl('/assets/models/sorry_truck.glb', 'abc123')).toBe(
      '/assets/models/sorry_truck.glb?v=abc123',
    );
    expect(versionedAssetUrl('/assets/audio/manifest.json?lang=en', 'abc 123')).toBe(
      '/assets/audio/manifest.json?lang=en&v=abc%20123',
    );
  });

  it('ignores dev builds without calling fetch', async () => {
    const fetchFn = vi.fn();
    const reloadFn = vi.fn();
    const watcher = new VersionWatcher('dev', { fetchFn, reloadFn });

    expect(await watcher.checkForUpdate(true)).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(watcher.reloadIfUpdatePending()).toBe(false);
    expect(reloadFn).not.toHaveBeenCalled();
  });

  it('throttles checks, handles failures safely, detects new buildId, and reloads at most once', async () => {
    let nowMs = 1_000;
    const reloadFn = vi.fn();
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('oops', { status: 503 }))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ buildId: 'build-1' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ buildId: 'build-2' }), { status: 200 }));

    const watcher = new VersionWatcher('build-1', {
      minCheckIntervalMs: 20_000,
      fetchFn,
      reloadFn,
      nowFn: () => nowMs,
    });

    // 503 response is ignored safely
    expect(await watcher.checkForUpdate()).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Throttled within 20s unless force=true
    nowMs += 5_000;
    expect(await watcher.checkForUpdate(false)).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Forced check handles network failure safely
    expect(await watcher.checkForUpdate(true)).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    // Matching buildId does not trigger update
    nowMs += 25_000;
    expect(await watcher.checkForUpdate()).toBe(false);
    expect(watcher.isUpdateAvailable()).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(3);

    // New buildId flags updateAvailable and reloadIfUpdatePending fires once
    nowMs += 25_000;
    expect(await watcher.checkForUpdate()).toBe(true);
    expect(watcher.isUpdateAvailable()).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(4);

    // Subsequent checks short-circuit once update is pending
    expect(await watcher.checkForUpdate(true)).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(4);

    expect(watcher.reloadIfUpdatePending()).toBe(true);
    expect(watcher.reloadIfUpdatePending()).toBe(false);
    expect(reloadFn).toHaveBeenCalledTimes(1);
  });
});
