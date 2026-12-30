import type * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { versionedAssetUrl } from './BuildVersion';

export const DRACO_DECODER_PATH = '/assets/decoders/draco/';
export const BASIS_TRANSCODER_PATH = '/assets/decoders/basis/';

let sharedLoader: GLTFLoader | null = null;
let dracoLoader: DRACOLoader | null = null;
let ktx2Loader: KTX2Loader | null = null;

/**
 * Lazily initialize the shared GLTFLoader wired with self-hosted Draco and KTX2/Basis decoders.
 * Pass the active WebGLRenderer before loading KTX2-compressed GLBs so GPU format support is detected.
 */
export function initSharedAssetLoader(renderer?: THREE.WebGLRenderer): GLTFLoader {
  if (!sharedLoader) {
    sharedLoader = new GLTFLoader();
    dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath(DRACO_DECODER_PATH);
    sharedLoader.setDRACOLoader(dracoLoader);
  }
  if (renderer && !ktx2Loader) {
    ktx2Loader = new KTX2Loader();
    ktx2Loader.setTranscoderPath(BASIS_TRANSCODER_PATH);
    ktx2Loader.detectSupport(renderer);
    sharedLoader.setKTX2Loader(ktx2Loader);
  }
  return sharedLoader;
}

export function loadSharedGltf(assetPath: string, buildId?: string): Promise<GLTF> {
  const loader = initSharedAssetLoader();
  return loader.loadAsync(versionedAssetUrl(assetPath, buildId));
}

export function hasKtx2SupportInitialized(): boolean {
  return ktx2Loader !== null;
}

export function resetSharedAssetLoaderForTests(): void {
  dracoLoader?.dispose();
  ktx2Loader?.dispose();
  dracoLoader = null;
  ktx2Loader = null;
  sharedLoader = null;
}
