import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as THREE from 'three';
import {
  BASIS_TRANSCODER_PATH,
  DRACO_DECODER_PATH,
  hasKtx2SupportInitialized,
  initSharedAssetLoader,
  loadSharedGltf,
  resetSharedAssetLoaderForTests,
} from '../src/assets/AssetLoader';

afterEach(() => {
  resetSharedAssetLoaderForTests();
  vi.restoreAllMocks();
});

describe('Shared AssetLoader (Draco + KTX2)', () => {
  it('lazily creates a singleton GLTFLoader with self-hosted Draco decoder path', () => {
    const loaderA = initSharedAssetLoader();
    const loaderB = initSharedAssetLoader();
    expect(loaderA).toBe(loaderB);
    expect(loaderA.dracoLoader).toBeTruthy();
    expect((loaderA.dracoLoader as { decoderPath?: string }).decoderPath).toBe(DRACO_DECODER_PATH);
    expect(hasKtx2SupportInitialized()).toBe(false);
  });

  it('attaches KTX2Loader with self-hosted Basis transcoder path when renderer is supplied', () => {
    const fakeRenderer = {
      extensions: {
        has: vi.fn(() => false),
      },
      capabilities: {
        isWebGL2: true,
      },
    } as unknown as THREE.WebGLRenderer;

    const loader = initSharedAssetLoader(fakeRenderer);
    expect(hasKtx2SupportInitialized()).toBe(true);
    expect(loader.ktx2Loader).toBeTruthy();
    expect((loader.ktx2Loader as { transcoderPath?: string }).transcoderPath).toBe(
      BASIS_TRANSCODER_PATH,
    );
  });

  it('routes loadSharedGltf through versionedAssetUrl on the singleton loader', async () => {
    const loader = initSharedAssetLoader();
    const fakeGltf = { scene: { name: 'mock' } } as unknown as Awaited<
      ReturnType<typeof loadSharedGltf>
    >;
    const spy = vi.spyOn(loader, 'loadAsync').mockResolvedValue(fakeGltf);

    const res = await loadSharedGltf('/assets/models/sorry_truck.glb', 'build-42');
    expect(res).toBe(fakeGltf);
    expect(spy).toHaveBeenCalledWith('/assets/models/sorry_truck.glb?v=build-42');
  });
});
