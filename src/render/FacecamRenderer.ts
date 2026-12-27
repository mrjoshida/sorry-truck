import * as THREE from 'three';

/**
 * Zero-extra-WebGL-context, layer-scoped live 3D Star Fox / Doom-style Facecam renderer.
 * Only renders Layer 1 (hero truck + sky + lights) so it costs ~90% fewer draw calls
 * than re-rendering the entire planet, and caches DOM bounding rects via ResizeObserver
 * to avoid forced synchronous layout inside the animation loop.
 */
export class FacecamRenderer {
  private readonly cam: THREE.PerspectiveCamera;
  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly zoomDir = new THREE.Vector3();
  private readonly rightDir = new THREE.Vector3();
  private readonly savedSize = new THREE.Vector2();
  private readonly fillLight: THREE.PointLight;
  private readonly rimLight: THREE.PointLight;
  private lightsScene: THREE.Scene | null = null;

  private observedEl: HTMLElement | null = null;
  private observedCanvas: HTMLCanvasElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private cachedRect: { x: number; y: number; w: number; h: number } | null = null;
  private rectDirty = true;

  constructor() {
    this.cam = new THREE.PerspectiveCamera(42, 176 / 128, 0.25, 160);
    // Restrict Facecam to Layer 1 (hero truck, sky, main lights) + Layer 2 (facecam-only portrait fill)
    this.cam.layers.set(1);
    this.cam.layers.enable(2);
    this.fillLight = new THREE.PointLight(0xffe7cb, 24, 18, 1.5);
    this.fillLight.layers.set(2);
    this.rimLight = new THREE.PointLight(0x88c0ff, 14, 18, 1.5);
    this.rimLight.layers.set(2);
    window.addEventListener('resize', this.invalidateRect);
  }

  invalidateRect = (): void => {
    this.rectDirty = true;
  };

  private ensureObservers(viewportEl: HTMLElement, canvas: HTMLCanvasElement): void {
    if (this.observedEl === viewportEl && this.observedCanvas === canvas) return;
    this.resizeObserver?.disconnect();
    this.observedEl = viewportEl;
    this.observedCanvas = canvas;
    this.rectDirty = true;
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.rectDirty = true;
      });
      this.resizeObserver.observe(viewportEl);
      this.resizeObserver.observe(canvas);
    }
  }

  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    viewportEl: HTMLElement | null,
    getTransform: (outPos: THREE.Vector3, outLook: THREE.Vector3, outUp: THREE.Vector3) => void,
    jawOpen01: number,
  ): void {
    if (!viewportEl) return;
    const canvas = renderer.domElement;
    this.ensureObservers(viewportEl, canvas);

    if (this.rectDirty || !this.cachedRect) {
      const rect = viewportEl.getBoundingClientRect();
      const canvasRect = canvas.getBoundingClientRect();
      if (rect.width < 12 || rect.height < 12) return;
      this.cachedRect = {
        x: Math.round(rect.left - canvasRect.left),
        y: Math.round(canvasRect.bottom - rect.bottom),
        w: Math.round(rect.width),
        h: Math.round(rect.height),
      };
      this.rectDirty = false;
    }

    const { x, y, w, h } = this.cachedRect;
    if (w < 12 || h < 12) return;

    this.cam.aspect = w / Math.max(1, h);
    this.cam.updateProjectionMatrix();

    getTransform(this.pos, this.look, this.up);
    if (jawOpen01 > 0.08) {
      this.zoomDir.copy(this.look).sub(this.pos).normalize();
      this.pos.addScaledVector(this.zoomDir, jawOpen01 * 0.28);
    }
    this.cam.position.copy(this.pos);
    this.cam.up.copy(this.up);
    this.cam.lookAt(this.look);

    // Attach & track Layer-2-only portrait lights so skull contours and shades pop against twilight sky
    if (this.lightsScene !== scene) {
      this.lightsScene?.remove(this.fillLight, this.rimLight);
      scene.add(this.fillLight, this.rimLight);
      this.lightsScene = scene;
    }
    this.zoomDir.copy(this.look).sub(this.pos).normalize();
    this.rightDir.crossVectors(this.zoomDir, this.up).normalize();
    this.fillLight.position
      .copy(this.pos)
      .addScaledVector(this.rightDir, -1.6)
      .addScaledVector(this.up, 1.4);
    this.rimLight.position
      .copy(this.look)
      .addScaledVector(this.zoomDir, 1.8)
      .addScaledVector(this.rightDir, 2.4)
      .addScaledVector(this.up, 2.5);

    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevToneMapping = renderer.toneMapping;
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.getSize(this.savedSize);
    renderer.setScissorTest(true);
    renderer.setViewport(x, y, w, h);
    renderer.setScissor(x, y, w, h);
    renderer.clearDepth();
    renderer.render(scene, this.cam);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, this.savedSize.x, this.savedSize.y);
    renderer.toneMapping = prevToneMapping;
    renderer.shadowMap.autoUpdate = prevShadowAuto;
  }

  dispose(): void {
    this.lightsScene?.remove(this.fillLight, this.rimLight);
    this.lightsScene = null;
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.invalidateRect);
  }
}
