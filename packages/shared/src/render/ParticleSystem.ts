import * as THREE from 'three';

interface SpriteParticle {
  alive: boolean;
  age: number;
  life: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  sizeStart: number;
  sizeEnd: number;
  alphaMax: number;
  gravityScale: number;
  color: THREE.Color;
}

function createSoftPuffTexture(sharpCore = false): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  if (sharpCore) {
    grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    grad.addColorStop(0.22, 'rgba(255,248,220,0.92)');
    grad.addColorStop(0.55, 'rgba(255,200,120,0.34)');
    grad.addColorStop(1.0, 'rgba(255,140,40,0.0)');
  } else {
    grad.addColorStop(0.0, 'rgba(255,255,255,0.92)');
    grad.addColorStop(0.32, 'rgba(255,255,255,0.62)');
    grad.addColorStop(0.68, 'rgba(255,255,255,0.18)');
    grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

class SpriteParticlePool {
  readonly points: THREE.Points;
  private readonly particles: SpriteParticle[] = [];
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly maxCount: number;
  private cursor = 0;
  private readonly _up = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    maxCount: number,
    texture: THREE.CanvasTexture,
    additive: boolean,
  ) {
    this.maxCount = maxCount;
    this.positions = new Float32Array(maxCount * 3);
    this.colors = new Float32Array(maxCount * 3);
    this.sizes = new Float32Array(maxCount);
    this.alphas = new Float32Array(maxCount);

    for (let i = 0; i < maxCount; i++) {
      this.particles.push({
        alive: false,
        age: 0,
        life: 1,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        sizeStart: 0.4,
        sizeEnd: 0.0,
        alphaMax: 0.8,
        gravityScale: 1,
        color: new THREE.Color(0xffffff),
      });
    }

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: texture },
        uViewportHeight: { value: 720.0 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute vec3 aColor;
        attribute float aAlpha;
        uniform float uViewportHeight;
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * (uViewportHeight / max(0.5, -mvPos.z)), 2.0, 140.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          if (vAlpha <= 0.004) discard;
          vec4 tex = texture2D(uMap, gl_PointCoord);
          float a = tex.a * vAlpha;
          if (a <= 0.004) discard;
          gl_FragColor = vec4(vColor * tex.rgb, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
    scene.add(this.points);
  }

  spawn(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    life: number,
    sizeStart: number,
    sizeEnd: number,
    colorHex: number,
    gravityScale = 1,
    alphaMax = 0.85,
  ): void {
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxCount;
    const p = this.particles[idx];
    p.alive = true;
    p.age = 0;
    p.life = life;
    p.pos.copy(pos);
    p.vel.copy(vel);
    p.sizeStart = sizeStart;
    p.sizeEnd = sizeEnd;
    p.alphaMax = alphaMax;
    p.gravityScale = gravityScale;
    p.color.setHex(colorHex);

    this.colors[idx * 3] = p.color.r;
    this.colors[idx * 3 + 1] = p.color.g;
    this.colors[idx * 3 + 2] = p.color.b;
  }

  update(dt: number, viewportHeightPx = 720): void {
    this.mat.uniforms.uViewportHeight.value = viewportHeightPx;
    let dirty = false;

    for (let i = 0; i < this.maxCount; i++) {
      const p = this.particles[i];
      if (!p.alive) continue;
      dirty = true;
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        this.alphas[i] = 0;
        this.sizes[i] = 0;
        continue;
      }

      if (p.gravityScale !== 0) {
        this._up.copy(p.pos).normalize();
        p.vel.addScaledVector(this._up, -18.0 * p.gravityScale * dt);
      }
      p.pos.addScaledVector(p.vel, dt);
      const t = p.age / p.life;
      const fadeIn = Math.min(1, t / 0.12);
      const fadeOut = t <= 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
      this.positions[i * 3] = p.pos.x;
      this.positions[i * 3 + 1] = p.pos.y;
      this.positions[i * 3 + 2] = p.pos.z;
      this.sizes[i] = THREE.MathUtils.lerp(p.sizeStart, p.sizeEnd, t);
      this.alphas[i] = p.alphaMax * fadeIn * fadeOut;
    }

    if (dirty) {
      (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.geo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
      (this.geo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
      (this.geo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  clear(): void {
    this.cursor = 0;
    for (let i = 0; i < this.maxCount; i++) {
      this.particles[i].alive = false;
      this.alphas[i] = 0;
      this.sizes[i] = 0;
    }
    (this.geo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }
}

export class ParticleSystem {
  private readonly glowPool: SpriteParticlePool;
  private readonly smokePool: SpriteParticlePool;
  private readonly waterPool: SpriteParticlePool;

  // Reusable scratch vectors for zero-allocation particle & sleet stepping
  private readonly _right = new THREE.Vector3();
  private readonly _tmp = new THREE.Vector3();
  private readonly _dir = new THREE.Vector3();
  private readonly _spawn = new THREE.Vector3();

  // Lightweight winter sleet/snow flakes orbiting near the player
  private readonly sleetCount = 150;
  private readonly sleetOffsets: THREE.Vector3[] = [];
  private readonly sleetPos: Float32Array;
  private readonly sleetGeo: THREE.BufferGeometry;
  private readonly sleetMat: THREE.PointsMaterial;
  private readonly sleetPoints: THREE.Points;

  constructor(scene: THREE.Scene) {
    const softPuff = createSoftPuffTexture(false);
    const sparkCore = createSoftPuffTexture(true);

    // Additive glowing sparks, flames, and fireball cores
    this.glowPool = new SpriteParticlePool(scene, 420, sparkCore, true);
    // Soft translucent atmospheric exhaust smoke, radiator steam & dark blast soot
    this.smokePool = new SpriteParticlePool(scene, 260, softPuff, false);
    // Translucent cyan water spray droplets for smashed hydrants
    this.waterPool = new SpriteParticlePool(scene, 140, softPuff, false);

    // Ambient winter sleet around the active camera/truck hemisphere
    this.sleetPos = new Float32Array(this.sleetCount * 3);
    for (let i = 0; i < this.sleetCount; i++) {
      this.sleetOffsets.push(
        new THREE.Vector3(
          (Math.random() - 0.5) * 58,
          Math.random() * 20,
          (Math.random() - 0.5) * 58,
        ),
      );
    }
    this.sleetGeo = new THREE.BufferGeometry();
    this.sleetGeo.setAttribute('position', new THREE.BufferAttribute(this.sleetPos, 3));
    this.sleetMat = new THREE.PointsMaterial({
      map: softPuff,
      color: 0xe6f0fa,
      size: 0.34,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.sleetPoints = new THREE.Points(this.sleetGeo, this.sleetMat);
    this.sleetPoints.frustumCulled = false;
    scene.add(this.sleetPoints);
  }

  emitSparks(origin: THREE.Vector3, backwardDir: THREE.Vector3, upDir: THREE.Vector3, count = 4): void {
    for (let i = 0; i < count; i++) {
      const vel = backwardDir
        .clone()
        .multiplyScalar(6 + Math.random() * 14)
        .addScaledVector(upDir, 2.2 + Math.random() * 5.0)
        .add(new THREE.Vector3((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6));
      const color = Math.random() > 0.3 ? 0xff7a12 : 0xffe066;
      this.glowPool.spawn(origin, vel, 0.25 + Math.random() * 0.22, 0.58, 0.08, color, 1.05, 0.96);
    }
  }

  emitElectricArc(origin: THREE.Vector3, upDir: THREE.Vector3, count = 16): void {
    const palette = [0x38bdf8, 0x7dd3fc, 0xe0f2fe, 0x60a5fa];
    for (let i = 0; i < count; i++) {
      const vel = this._dir
        .set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
        .normalize()
        .multiplyScalar(8 + Math.random() * 14)
        .addScaledVector(upDir, 3.0 + Math.random() * 7.5);
      const color = palette[i % palette.length];
      this.glowPool.spawn(origin, vel, 0.16 + Math.random() * 0.22, 0.72, 0.08, color, 0.65, 1.0);
    }
  }

  emitFlame(origin: THREE.Vector3, backwardDir: THREE.Vector3, upDir: THREE.Vector3): void {
    const vel = backwardDir
      .clone()
      .multiplyScalar(4 + Math.random() * 6)
      .addScaledVector(upDir, 1.6 + Math.random() * 2.5);
    const col = Math.random() > 0.45 ? 0xff5500 : 0xffbb24;
    this.glowPool.spawn(origin, vel, 0.24 + Math.random() * 0.16, 1.45, 0.35, col, -0.35, 0.88);
  }

  emitBlueAfterburner(origin: THREE.Vector3, backwardDir: THREE.Vector3, upDir: THREE.Vector3): void {
    const palette = [0x38bdf8, 0x60a5fa, 0xe0f2fe];
    const vel = this._dir
      .copy(backwardDir)
      .multiplyScalar(7 + Math.random() * 8)
      .addScaledVector(upDir, 1.4 + Math.random() * 2.2);
    const col = palette[Math.floor(Math.random() * palette.length)];
    this.glowPool.spawn(origin, vel, 0.22 + Math.random() * 0.14, 1.55, 0.28, col, -0.25, 0.95);
  }

  emitExhaustSmoke(origin: THREE.Vector3, upDir: THREE.Vector3, dark = true): void {
    const vel = upDir
      .clone()
      .multiplyScalar(2.4 + Math.random() * 1.6)
      .add(new THREE.Vector3((Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 1.4));
    const col = dark ? 0x5d6673 : 0xeaf2fa;
    this.smokePool.spawn(origin, vel, 0.85 + Math.random() * 0.55, 0.72, 2.8, col, -0.18, dark ? 0.36 : 0.44);
  }

  emitExplosion(origin: THREE.Vector3, upDir: THREE.Vector3): void {
    for (let i = 0; i < 32; i++) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
        .normalize()
        .multiplyScalar(7 + Math.random() * 16)
        .addScaledVector(upDir, 5 + Math.random() * 9);
      const col = i % 3 === 0 ? 0xffe46b : i % 2 === 0 ? 0xff4500 : 0xff8c1a;
      this.glowPool.spawn(origin, dir, 0.42 + Math.random() * 0.42, 2.8, 0.5, col, 0.42, 0.92);
    }
    for (let i = 0; i < 20; i++) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
        .normalize()
        .multiplyScalar(3 + Math.random() * 7)
        .addScaledVector(upDir, 4 + Math.random() * 7);
      this.smokePool.spawn(origin, dir, 1.45 + Math.random() * 0.75, 2.4, 7.6, 0x2a2d34, -0.25, 0.56);
    }
  }

  emitWaterGeyser(origin: THREE.Vector3, upDir: THREE.Vector3): void {
    for (let i = 0; i < 22; i++) {
      const vel = upDir
        .clone()
        .multiplyScalar(11 + Math.random() * 10)
        .add(new THREE.Vector3((Math.random() - 0.5) * 4.5, (Math.random() - 0.5) * 4.5, (Math.random() - 0.5) * 4.5));
      this.waterPool.spawn(origin, vel, 0.65 + Math.random() * 0.35, 1.05, 0.35, 0x9be2ff, 1.25, 0.72);
    }
  }

  emitRepairBurst(origin: THREE.Vector3, upDir: THREE.Vector3): void {
    for (let i = 0; i < 22; i++) {
      const angle = (i / 22) * Math.PI * 2;
      const radial = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
      const vel = radial.multiplyScalar(5 + Math.random() * 4).addScaledVector(upDir, 5 + Math.random() * 6);
      this.glowPool.spawn(origin, vel, 0.45 + Math.random() * 0.3, 1.15, 0.2, i % 2 === 0 ? 0x39ff14 : 0x5eead4, 0.2, 0.92);
    }
  }

  /** Radial sonic-boom spark & ground dust ring for apology blasts (zero extra draw calls). */
  emitApologyWave(
    origin: THREE.Vector3,
    upDir: THREE.Vector3,
    radius: number,
    colorHex: number,
  ): void {
    if (Math.abs(upDir.y) < 0.9) this._right.set(0, 1, 0);
    else this._right.set(1, 0, 0);
    this._right.cross(upDir).normalize();
    this._tmp.crossVectors(upDir, this._right).normalize();

    const sparkSpeed = Math.max(16, radius * 1.15);
    const sparkCount = 26;
    for (let i = 0; i < sparkCount; i++) {
      const ang = (i / sparkCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.24;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const radialOff = 0.8 + Math.random() * 1.6;
      this._dir
        .copy(this._right)
        .multiplyScalar(ca)
        .addScaledVector(this._tmp, sa);
      this._spawn
        .copy(origin)
        .addScaledVector(this._dir, radialOff)
        .addScaledVector(upDir, 0.7 + Math.random() * 0.45);
      this._dir
        .multiplyScalar(sparkSpeed * (0.72 + Math.random() * 0.66))
        .addScaledVector(upDir, 1.8 + Math.random() * 2.8);
      this.glowPool.spawn(
        this._spawn,
        this._dir,
        0.30 + Math.random() * 0.16,
        0.55 + Math.random() * 0.50,
        0.14,
        i % 2 === 0 ? colorHex : 0xffffff,
        0.15,
        0.96,
      );
    }

    const dustCount = 14;
    for (let i = 0; i < dustCount; i++) {
      const ang = ((i + 0.5) / dustCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.24;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const radialOff = 0.8 + Math.random() * 1.6;
      this._dir
        .copy(this._right)
        .multiplyScalar(ca)
        .addScaledVector(this._tmp, sa);
      this._spawn
        .copy(origin)
        .addScaledVector(this._dir, radialOff)
        .addScaledVector(upDir, 0.35 + Math.random() * 0.2);
      this._dir
        .multiplyScalar(sparkSpeed * (0.58 + Math.random() * 0.42))
        .addScaledVector(upDir, 1.1 + Math.random() * 1.6);
      this.smokePool.spawn(
        this._spawn,
        this._dir,
        0.44 + Math.random() * 0.22,
        0.8 + Math.random() * 0.5,
        2.6 + Math.random() * 0.6,
        0xdbeafe,
        -0.08,
        0.42,
      );
    }
  }

  updateSleet(
    dt: number,
    anchorPos: THREE.Vector3,
    anchorUp: THREE.Vector3,
    anchorForward: THREE.Vector3,
    weather?: { rain01: number; fog01: number; night01: number },
  ): void {
    const clamp01 = (v: number): number =>
      Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
    const rain01 = weather ? clamp01(weather.rain01) : 0;
    const fog01 = weather ? clamp01(weather.fog01) : 0;
    const night01 = weather ? clamp01(weather.night01) : 0;
    const fallScale = 1 + rain01 * 1.45 - fog01 * 0.52;
    const slantX = 2.4 + rain01 * 3.8 + fog01 * 0.6;
    const slantZ = 4.0 + rain01 * 6.5 - fog01 * 1.2;

    this.sleetMat.size = 0.34 - rain01 * 0.08 + fog01 * 0.48;
    this.sleetMat.opacity = clamp01(0.42 + rain01 * 0.22 - fog01 * 0.14);
    this.sleetMat.opacity = Math.max(0.18, Math.min(0.68, this.sleetMat.opacity));
    this.sleetMat.color.setRGB(
      clamp01(0xe6 / 255 - rain01 * 0.18 - night01 * 0.08),
      clamp01(0xf0 / 255 - rain01 * 0.08 - night01 * 0.08),
      clamp01(0xfa / 255 + rain01 * 0.02 + night01 * 0.02),
      THREE.SRGBColorSpace,
    );

    this._right.crossVectors(anchorForward, anchorUp).normalize();
    for (let i = 0; i < this.sleetCount; i++) {
      const o = this.sleetOffsets[i];
      o.y -= (6.2 + (i % 5) * 0.7) * Math.max(0.35, fallScale) * dt;
      o.x -= slantX * dt;
      o.z -= slantZ * dt;
      if (o.y < 0.2) o.y += 20;
      if (o.x < -29) o.x += 58;
      if (o.z < -29) o.z += 58;
      this._tmp
        .copy(anchorPos)
        .addScaledVector(this._right, o.x)
        .addScaledVector(anchorUp, o.y)
        .addScaledVector(anchorForward, o.z);
      this.sleetPos[i * 3] = this._tmp.x;
      this.sleetPos[i * 3 + 1] = this._tmp.y;
      this.sleetPos[i * 3 + 2] = this._tmp.z;
    }
    (this.sleetGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  clear(): void {
    this.glowPool.clear();
    this.smokePool.clear();
    this.waterPool.clear();
    void this._dir;
  }

  update(dt: number, viewportHeightPx = 720): void {
    this.glowPool.update(dt, viewportHeightPx);
    this.smokePool.update(dt, viewportHeightPx);
    this.waterPool.update(dt, viewportHeightPx);
  }
}
