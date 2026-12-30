import * as THREE from 'three';
import type { BuildingStyle } from './BuildingDamageMath';

export interface FacadeTexturePair {
  map: THREE.Texture;
  emissiveMap: THREE.Texture;
}

export interface FacadePalette {
  base: string;
  mortar: string;
  altBricks: string[];
  pilaster: string;
  pilasterShade: string;
  frame: string;
  lit: string;
  litGlow: string;
  unlit: string;
  shopGlow: string;
  door: string;
  shutter?: string;
}

export interface FacadePbrMaps {
  bumpMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

export interface BuildingSharedGeometries {
  unitBox: THREE.BoxGeometry;
  unitCyl: THREE.CylinderGeometry;
  unitCone: THREE.ConeGeometry;
  gableRoof: THREE.BufferGeometry;
  decalPlane: THREE.PlaneGeometry;
  rubbleChunk: THREE.DodecahedronGeometry;
  rubbleMound: THREE.BufferGeometry;
}

export interface BuildingSharedMaterials {
  facades: Record<Exclude<BuildingStyle, 'house'>, THREE.MeshStandardMaterial>;
  houseFacades: THREE.MeshStandardMaterial[];
  trimVertex: THREE.MeshStandardMaterial;
  stage1Vertex: THREE.MeshStandardMaterial;
  stage2Vertex: THREE.MeshStandardMaterial;
  scorchDecal: THREE.MeshBasicMaterial;
  debris: THREE.MeshStandardMaterial;
  rubbleMound: THREE.MeshStandardMaterial;
}

export class VertexColorBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];

  private readonly _mat = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler();
  private readonly _scale = new THREE.Vector3();
  private readonly _normalMat = new THREE.Matrix3();
  private readonly _v = new THREE.Vector3();
  private readonly _n = new THREE.Vector3();
  private readonly _col = new THREE.Color();

  addPart(
    geo: THREE.BufferGeometry,
    colorHex: number,
    sx: number,
    sy: number,
    sz: number,
    px: number,
    py: number,
    pz: number,
    rx = 0,
    ry = 0,
    rz = 0,
    shadeBottom = 1.0,
  ): void {
    const posAttr = geo.getAttribute('position');
    const normAttr = geo.getAttribute('normal');
    const idx = geo.getIndex();
    if (!posAttr || !normAttr) return;

    this._pos.set(px, py, pz);
    this._euler.set(rx, ry, rz);
    this._quat.setFromEuler(this._euler);
    this._scale.set(sx, sy, sz);
    this._mat.compose(this._pos, this._quat, this._scale);
    this._normalMat.getNormalMatrix(this._mat);
    this._col.setHex(colorHex);

    const triCount = idx ? idx.count : posAttr.count;
    let minY = Infinity;
    let maxY = -Infinity;
    if (shadeBottom < 0.999) {
      for (let i = 0; i < posAttr.count; i++) {
        const y = posAttr.getY(i);
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    const ySpan = Math.max(1e-4, maxY - minY);

    for (let i = 0; i < triCount; i++) {
      const vi = idx ? idx.getX(i) : i;
      this._v.fromBufferAttribute(posAttr, vi).applyMatrix4(this._mat);
      this._n.fromBufferAttribute(normAttr, vi).applyMatrix3(this._normalMat).normalize();

      this.positions.push(this._v.x, this._v.y, this._v.z);
      this.normals.push(this._n.x, this._n.y, this._n.z);

      let f = 1.0;
      if (shadeBottom < 0.999) {
        const t = (posAttr.getY(vi) - minY) / ySpan;
        f = shadeBottom + (1.0 - shadeBottom) * t;
      }
      const topBoost = this._n.y > 0.5 ? 1.06 : this._n.y < -0.5 ? 0.78 : 1.0;
      const mult = f * topBoost;
      this.colors.push(
        Math.min(1, this._col.r * mult),
        Math.min(1, this._col.g * mult),
        Math.min(1, this._col.b * mult),
      );
    }
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.computeBoundingSphere();
    return geo;
  }
}

export function makeFallbackTexture(r: number, g: number, b: number, a = 255): THREE.DataTexture {
  const data = new Uint8Array([r, g, b, a]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

export function buildGableRoofGeometry(): THREE.BufferGeometry {
  const fl = [-0.5, 0, 0.5];
  const fr = [0.5, 0, 0.5];
  const bl = [-0.5, 0, -0.5];
  const br = [0.5, 0, -0.5];
  const rl = [-0.5, 1, 0];
  const rr = [0.5, 1, 0];

  const positions = new Float32Array([
    ...fl, ...fr, ...rr,
    ...fl, ...rr, ...rl,
    ...br, ...bl, ...rl,
    ...br, ...rl, ...rr,
    ...fr, ...br, ...rr,
    ...bl, ...fl, ...rl,
    ...fl, ...bl, ...br,
    ...fl, ...br, ...fr,
  ]);

  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 1,
    0, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1,
    0, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 0, 1, 1, 1,
    0, 0, 1, 1, 1, 0,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

export function buildRubbleMoundGeometry(
  unitBox: THREE.BoxGeometry,
  rubbleChunk: THREE.DodecahedronGeometry,
): THREE.BufferGeometry {
  const b = new VertexColorBuilder();

  b.addPart(rubbleChunk, 0x625a54, 1.85, 0.92, 1.78, 0, 0.08, 0, 0.14, 0.2, 0.08, 0.65);
  b.addPart(rubbleChunk, 0x736960, 1.18, 0.85, 1.15, -0.22, 0.18, 0.16, 0.35, 0.8, 0.12, 0.72);
  b.addPart(rubbleChunk, 0x5c534c, 1.24, 0.82, 1.1, 0.24, 0.16, -0.15, -0.2, 1.2, 0.3, 0.7);
  b.addPart(rubbleChunk, 0x80756b, 1.05, 0.62, 1.22, 0.16, 0.08, 0.24, 0.12, 0.5, -0.25, 0.68);
  b.addPart(rubbleChunk, 0x4f4742, 1.12, 0.58, 1.02, -0.24, 0.06, -0.24, -0.25, 1.6, 0.15, 0.65);

  b.addPart(unitBox, 0x4a433e, 0.96, 0.48, 0.94, 0, -0.06, 0, 0.02, 0.05, -0.02, 0.6);

  const slabs: Array<[number, number, number, number, number, number, number, number, number, number]> = [
    [0xc5bab0, 0.34, 0.12, 0.26, -0.14, 0.46, 0.08, 0.42, 0.35, -0.28],
    [0xa89d92, 0.28, 0.14, 0.32, 0.18, 0.44, 0.12, -0.35, 0.72, 0.48],
    [0x8f6b5c, 0.36, 0.11, 0.24, 0.04, 0.52, -0.12, 0.28, -0.55, 0.22],
    [0x6b645f, 0.26, 0.15, 0.26, -0.28, 0.30, -0.12, -0.45, 0.15, 0.62],
    [0xd2c7ba, 0.24, 0.09, 0.28, 0.28, 0.28, -0.22, 0.52, 0.9, -0.35],
    [0x3e454d, 0.56, 0.045, 0.055, -0.06, 0.56, 0.02, 0.34, 0.6, 0.22],
    [0x343a42, 0.48, 0.04, 0.05, 0.18, 0.50, -0.04, -0.26, -0.45, 0.48],
    [0x9a8f84, 0.22, 0.16, 0.18, -0.36, 0.18, 0.26, 0.2, 0.4, -0.5],
    [0x7d584b, 0.25, 0.12, 0.22, 0.35, 0.19, 0.22, -0.3, 0.85, 0.3],
    [0xb8afa3, 0.20, 0.14, 0.24, 0.02, 0.34, 0.32, 0.6, 0.2, -0.15],
  ];
  for (const [col, sx, sy, sz, px, py, pz, rx, ry, rz] of slabs) {
    b.addPart(unitBox, col, sx, sy, sz, px, py, pz, rx, ry, rz, 0.78);
  }

  return b.build();
}

export const STYLE_PALETTES: Record<Exclude<BuildingStyle, 'house'>, FacadePalette> = {
  brick: {
    base: '#7d362a',
    mortar: '#52231b',
    altBricks: ['#733126', '#8a3e30', '#692d23', '#924536'],
    pilaster: '#c9bba6',
    pilasterShade: '#968670',
    frame: '#261e1a',
    lit: '#ffdc91',
    litGlow: '#ffbc52',
    unlit: '#263447',
    shopGlow: '#ffd480',
    door: '#3b2118',
  },
  commercial: {
    base: '#c4b59d',
    mortar: '#9a8b74',
    altBricks: ['#bcb098', '#cbbda5', '#b5a68e', '#d1c4ad'],
    pilaster: '#dfd3be',
    pilasterShade: '#a69880',
    frame: '#2a241f',
    lit: '#ffe3a1',
    litGlow: '#ffc35c',
    unlit: '#2a3c50',
    shopGlow: '#ffd98c',
    door: '#26201c',
  },
  slate: {
    base: '#2e3a47',
    mortar: '#1d2630',
    altBricks: ['#293440', '#34414f', '#252f3a', '#394756'],
    pilaster: '#70523c',
    pilasterShade: '#4a3526',
    frame: '#161c24',
    lit: '#ffda91',
    litGlow: '#ffbb55',
    unlit: '#1d2938',
    shopGlow: '#ffd178',
    door: '#2a1d15',
  },
};

export const HOUSE_PALETTES: FacadePalette[] = [
  {
    base: '#b58b3d',
    mortar: '#8f6b2b',
    altBricks: ['#ad8438', '#be9444', '#a57c33', '#c49b4b'],
    pilaster: '#eae1ce',
    pilasterShade: '#b8ae99',
    frame: '#ede6d8',
    lit: '#ffe29c',
    litGlow: '#ffc057',
    unlit: '#263648',
    shopGlow: '#ffd784',
    door: '#5f2d22',
    shutter: '#2d4238',
  },
  {
    base: '#5c7260',
    mortar: '#425546',
    altBricks: ['#566b5a', '#647b68', '#4e6352', '#6b826f'],
    pilaster: '#e8e1d2',
    pilasterShade: '#b4ac9b',
    frame: '#ede7da',
    lit: '#ffe29c',
    litGlow: '#ffc057',
    unlit: '#263648',
    shopGlow: '#ffd784',
    door: '#7d3024',
    shutter: '#303b35',
  },
  {
    base: '#8e4732',
    mortar: '#683121',
    altBricks: ['#85412d', '#984e38', '#7d3b28', '#a0553e'],
    pilaster: '#ebe2d3',
    pilasterShade: '#b9af9d',
    frame: '#f0e9dc',
    lit: '#ffe29c',
    litGlow: '#ffc057',
    unlit: '#263648',
    shopGlow: '#ffd784',
    door: '#293a47',
    shutter: '#283644',
  },
];

export const STYLE_DEBRIS_COLORS: Record<BuildingStyle, number[]> = {
  brick: [0x7d362a, 0x5c261d, 0xb8382e, 0xc9bba6, 0x8d8278, 0x3b322d],
  commercial: [0xc4b59d, 0x9b8e7a, 0x2a3b52, 0xdfd3be, 0x95b8d1, 0x4b433c],
  slate: [0x2e3a47, 0x1f2833, 0x70523c, 0x8ec5e8, 0x5f6b78, 0x1c222a],
  house: [0xb58b3d, 0x5c7260, 0x8e4732, 0xebe2d3, 0x4a3b31, 0x90b9d4],
};

export const STYLE_RUBBLE_TINT: Record<BuildingStyle, number> = {
  brick: 0xd49684,
  commercial: 0xe6dcc8,
  slate: 0x9cb1c4,
  house: 0xd4bfa0,
};

export function makeFacadeTexturePair(style: BuildingStyle, palette: FacadePalette): FacadeTexturePair {
  if (typeof document === 'undefined') {
    return {
      map: makeFallbackTexture(142, 124, 108, 255),
      emissiveMap: makeFallbackTexture(255, 190, 90, 255),
    };
  }

  const size = 512;
  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const ctx = albedo.getContext('2d')!;

  const emCanvas = document.createElement('canvas');
  emCanvas.width = size;
  emCanvas.height = size;
  const em = emCanvas.getContext('2d')!;
  em.fillStyle = '#000000';
  em.fillRect(0, 0, size, size);

  ctx.fillStyle = palette.base;
  ctx.fillRect(0, 0, size, size);

  if (style === 'brick') {
    const rowH = 16;
    const brickW = 48;
    ctx.fillStyle = palette.mortar;
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += rowH) {
      const rowIdx = y / rowH;
      const offset = (rowIdx % 2) * (brickW / 2);
      for (let x = -offset; x < size; x += brickW) {
        const hash = Math.abs((rowIdx * 31 + Math.floor(x / brickW) * 17) % 4);
        ctx.fillStyle = palette.altBricks[hash];
        ctx.fillRect(x + 2, y + 2, brickW - 3, rowH - 3);
      }
    }
  } else if (style === 'commercial' || style === 'slate') {
    const panelH = 64;
    const panelW = 128;
    for (let y = 0; y < size; y += panelH) {
      for (let x = 0; x < size; x += panelW) {
        const hash = ((y / panelH) * 11 + (x / panelW) * 7) % 4;
        ctx.fillStyle = palette.altBricks[hash];
        ctx.fillRect(x, y, panelW, panelH);
        ctx.fillStyle = 'rgba(255,244,224,0.08)';
        ctx.fillRect(x + 2, y + 2, panelW - 4, 3);
        ctx.fillStyle = palette.mortar;
        ctx.fillRect(x, y + panelH - 3, panelW, 3);
        ctx.fillRect(x + panelW - 3, y, 3, panelH);
      }
    }
  } else {
    const boardH = 20;
    for (let y = 0; y < size; y += boardH) {
      const hash = (y / boardH) % 4;
      ctx.fillStyle = palette.altBricks[hash];
      ctx.fillRect(0, y, size, boardH);
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      ctx.fillRect(0, y + boardH - 3, size, 3);
      ctx.fillStyle = 'rgba(255,245,225,0.08)';
      ctx.fillRect(0, y, size, 2);
    }
  }

  const pilasterXs = style === 'house' ? [0, size - 24] : [0, 160, 336, size - 22];
  for (const px of pilasterXs) {
    const pw = style === 'house' ? 24 : 20;
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(px - 4, 0, pw + 8, size);
    ctx.fillStyle = palette.pilaster;
    ctx.fillRect(px, 0, pw, size);
    ctx.fillStyle = palette.pilasterShade;
    ctx.fillRect(px + pw - 5, 0, 5, size);
    ctx.fillStyle = 'rgba(255,248,232,0.18)';
    ctx.fillRect(px + 2, 0, 3, size);
  }

  if (style !== 'house') {
    for (const by of [14, 128, 250, 368]) {
      ctx.fillStyle = 'rgba(0,0,0,0.24)';
      ctx.fillRect(0, by + 10, size, 12);
      ctx.fillStyle = palette.pilaster;
      ctx.fillRect(0, by, size, 12);
      ctx.fillStyle = palette.pilasterShade;
      ctx.fillRect(0, by + 8, size, 4);
    }
  } else {
    ctx.fillStyle = '#625d56';
    ctx.fillRect(0, size - 68, size, 68);
    ctx.fillStyle = '#48443e';
    for (let y = size - 68; y < size; y += 17) {
      ctx.fillRect(0, y, size, 2);
      const off = (((y - (size - 68)) / 17) % 2) * 24;
      for (let x = off; x < size; x += 48) {
        ctx.fillRect(x, y, 2, 17);
      }
    }
  }

  const rows = style === 'house' ? 2 : 3;
  const cols = style === 'house' ? 3 : 4;
  const cellW = size / cols;
  const topStart = style === 'house' ? 54 : 34;
  const rowStep = style === 'house' ? 148 : 112;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (style === 'house' && r === 1 && c === 1) continue;

      const wx = Math.round(c * cellW + 30);
      const wy = Math.round(topStart + r * rowStep);
      const ww = Math.round(cellW - 60);
      const wh = style === 'house' ? 84 : 70;
      const lit = (r * 5 + c * 7 + (style === 'slate' ? 2 : 0)) % 4 !== 0;

      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.fillRect(wx - 4, wy + wh + 6, ww + 8, 16);
      ctx.fillStyle = 'rgba(0,0,0,0.20)';
      ctx.fillRect(wx - 7, wy - 7, ww + 14, wh + 14);

      ctx.fillStyle = palette.pilaster;
      ctx.fillRect(wx - 8, wy - 10, ww + 16, 10);
      ctx.fillRect(wx - 9, wy + wh + 2, ww + 18, 9);

      if (style === 'house') {
        ctx.fillStyle = palette.shutter ?? '#2d4238';
        ctx.fillRect(wx - 18, wy - 2, 14, wh + 4);
        ctx.fillRect(wx + ww + 4, wy - 2, 14, wh + 4);
      }

      ctx.fillStyle = palette.frame;
      ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);

      const grad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
      if (lit) {
        grad.addColorStop(0, '#fff0c2');
        grad.addColorStop(0.6, palette.lit);
        grad.addColorStop(1, '#d98f3a');
      } else {
        grad.addColorStop(0, '#1a2636');
        grad.addColorStop(1, palette.unlit);
      }
      ctx.fillStyle = grad;
      ctx.fillRect(wx, wy, ww, wh);

      if (lit && (r + c) % 2 === 0) {
        ctx.fillStyle = 'rgba(130,72,24,0.24)';
        ctx.fillRect(wx, wy, ww, Math.round(wh * 0.24));
      }

      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath();
      ctx.moveTo(wx, wy + wh * 0.45);
      ctx.lineTo(wx + ww * 0.65, wy);
      ctx.lineTo(wx + ww * 0.9, wy);
      ctx.lineTo(wx, wy + wh * 0.72);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = palette.frame;
      ctx.fillRect(wx + ww / 2 - 2, wy, 4, wh);
      ctx.fillRect(wx, wy + wh / 2 - 2, ww, 4);

      if (lit) {
        em.fillStyle = palette.litGlow;
        em.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
        em.fillStyle = '#000000';
        em.fillRect(wx + ww / 2 - 2, wy, 4, wh);
        em.fillRect(wx, wy + wh / 2 - 2, ww, 4);
      }
    }
  }

  if (style === 'house') {
    const dx = size / 2 - 36;
    const dy = 296;
    const dw = 72;
    const dh = 148;
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(dx - 10, dy - 8, dw + 20, dh + 12);
    ctx.fillStyle = palette.frame;
    ctx.fillRect(dx - 7, dy - 7, dw + 14, dh + 7);
    ctx.fillStyle = palette.door;
    ctx.fillRect(dx, dy + 28, dw, dh - 28);
    ctx.fillStyle = '#ffebad';
    ctx.fillRect(dx + 4, dy + 2, dw - 8, 24);
    em.fillStyle = palette.litGlow;
    em.fillRect(dx + 6, dy + 4, dw - 12, 20);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(dx + 12, dy + 42, dw - 24, 38);
    ctx.fillRect(dx + 12, dy + 92, dw - 24, 42);
    ctx.fillStyle = '#ecc054';
    ctx.beginPath();
    ctx.arc(dx + dw - 14, dy + 90, 5, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.fillRect(0, 380, size, 26);

    const bayXs = [28, 190, 366];
    const bayWs = [122, 134, 118];
    for (let i = 0; i < 3; i++) {
      const bx = bayXs[i];
      const bw = bayWs[i];
      const by = 402;
      const bh = 98;
      ctx.fillStyle = palette.frame;
      ctx.fillRect(bx - 5, by - 5, bw + 10, bh + 5);

      if (i === 1) {
        ctx.fillStyle = palette.shopGlow;
        ctx.fillRect(bx + 18, by + 10, bw - 36, bh - 10);
        em.fillStyle = palette.litGlow;
        em.fillRect(bx + 20, by + 12, bw - 40, bh - 16);
        ctx.fillStyle = palette.frame;
        ctx.fillRect(bx + bw / 2 - 3, by + 8, 6, bh - 8);
        ctx.fillStyle = '#d4d8dd';
        ctx.fillRect(bx + bw / 2 - 12, by + 56, 4, 22);
        ctx.fillRect(bx + bw / 2 + 8, by + 56, 4, 22);
      } else {
        const sGrad = ctx.createLinearGradient(bx, by, bx, by + bh);
        sGrad.addColorStop(0, '#fff3c9');
        sGrad.addColorStop(1, palette.shopGlow);
        ctx.fillStyle = sGrad;
        ctx.fillRect(bx, by, bw, bh);
        em.fillStyle = palette.litGlow;
        em.fillRect(bx + 4, by + 4, bw - 8, bh - 8);
        ctx.fillStyle = 'rgba(30,20,14,0.44)';
        ctx.fillRect(bx + 8, by + bh - 34, bw - 16, 34);
        em.fillStyle = '#18100a';
        em.fillRect(bx + 8, by + bh - 34, bw - 16, 34);
        ctx.fillStyle = palette.frame;
        ctx.fillRect(bx + bw / 2 - 2, by, 4, bh);
      }
    }
  }

  const grimeGrad = ctx.createLinearGradient(0, size - 78, 0, size);
  grimeGrad.addColorStop(0, 'rgba(18,14,12,0)');
  grimeGrad.addColorStop(1, 'rgba(18,14,12,0.50)');
  ctx.fillStyle = grimeGrad;
  ctx.fillRect(0, size - 78, size, 78);

  const map = new THREE.CanvasTexture(albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const emissiveMap = new THREE.CanvasTexture(emCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = 2;

  return { map, emissiveMap };
}

export function facadeHash(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Generates paired architectural bumpMap & roughnessMap for Ultra facades. */
export function makeFacadePbrMaps(style: BuildingStyle): FacadePbrMaps | null {
  if (typeof document === 'undefined') return null;
  const size = 512;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  bCtx.fillStyle = '#c4c4c4';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = style === 'slate' ? '#b8b8b8' : style === 'commercial' ? '#c8c8c8' : '#e2e2e2';
  rCtx.fillRect(0, 0, size, size);

  if (style === 'brick') {
    const rowH = 16;
    const brickW = 48;
    for (let y = 0; y < size; y += rowH) {
      const rowIdx = Math.floor(y / rowH);
      const offset = (rowIdx % 2) * (brickW / 2);
      for (let x = -offset; x < size; x += brickW) {
        const hVal = facadeHash(x + 17, rowIdx * 7);
        const bShade = Math.round(196 + hVal * 26);
        const rShade = Math.round(202 + hVal * 32);
        bCtx.fillStyle = `rgb(${bShade},${bShade},${bShade})`;
        bCtx.fillRect(x + 2, y + 2, brickW - 2, rowH - 2);
        rCtx.fillStyle = `rgb(${rShade},${rShade},${rShade})`;
        rCtx.fillRect(x + 2, y + 2, brickW - 2, rowH - 2);
      }
      bCtx.fillStyle = '#686868';
      bCtx.fillRect(0, y, size, 2);
      rCtx.fillStyle = '#f2f2f2';
      rCtx.fillRect(0, y, size, 2);
      for (let x = -offset; x < size; x += brickW) {
        bCtx.fillRect(x, y, 2, rowH);
        rCtx.fillRect(x, y, 2, rowH);
      }
    }
    bCtx.fillStyle = '#d8d8d8';
    bCtx.fillRect(0, Math.round(size * 0.88) - 4, size, 5);
    rCtx.fillStyle = '#a0a0a0';
    rCtx.fillRect(0, Math.round(size * 0.88), size, Math.round(size * 0.12));
  } else if (style === 'commercial' || style === 'slate') {
    for (let py = 0; py < size; py += 64) {
      for (let px = 0; px < size; px += 128) {
        const pHash = facadeHash(px * 0.13, py * 0.17);
        const bShade = Math.round(188 + pHash * 22);
        const rShade = Math.round((style === 'slate' ? 168 : 186) + pHash * 36);
        bCtx.fillStyle = `rgb(${bShade},${bShade},${bShade})`;
        bCtx.fillRect(px + 2, py + 2, 124, 60);
        rCtx.fillStyle = `rgb(${rShade},${rShade},${rShade})`;
        rCtx.fillRect(px + 2, py + 2, 124, 60);
        bCtx.fillStyle = '#707070';
        bCtx.fillRect(px + 14, py + 14, 4, 4);
        bCtx.fillRect(px + 110, py + 14, 4, 4);
        bCtx.fillRect(px + 14, py + 46, 4, 4);
        bCtx.fillRect(px + 110, py + 46, 4, 4);
      }
    }
    for (let i = 0; i < 600; i++) {
      const sx = Math.floor(facadeHash(i, 3.1) * size);
      const sy = Math.floor(facadeHash(i, 9.7) * size);
      const sp = facadeHash(i, 15.3) > 0.5 ? 216 : 162;
      bCtx.fillStyle = `rgba(${sp},${sp},${sp},0.35)`;
      bCtx.fillRect(sx, sy, 2, 2);
      rCtx.fillStyle = `rgba(${sp},${sp},${sp},0.28)`;
      rCtx.fillRect(sx, sy, 3, 2);
    }
    bCtx.fillStyle = '#6c6c6c';
    for (let y = 0; y < size; y += 64) bCtx.fillRect(0, y, size, 3);
    for (let x = 0; x < size; x += 128) bCtx.fillRect(x, 0, 3, size);
    rCtx.fillStyle = '#929292';
    rCtx.fillRect(0, Math.round(size * 0.90), size, Math.round(size * 0.10));
  } else {
    for (let y = 0; y < size - 68; y += 16) {
      const plankIdx = Math.floor(y / 16);
      const pHash = facadeHash(plankIdx * 1.9, 4.7);
      const rShade = Math.round(196 + pHash * 42);
      rCtx.fillStyle = `rgb(${rShade},${rShade},${rShade})`;
      rCtx.fillRect(0, y, size, 16);
      for (let f = 0; f < 3; f++) {
        const fy = y + 3 + f * 4;
        const gShade = Math.round(176 + facadeHash(plankIdx, f * 11.3) * 34);
        bCtx.fillStyle = `rgb(${gShade},${gShade},${gShade})`;
        bCtx.fillRect(0, fy, size, 1);
      }
      bCtx.fillStyle = '#7c7c7c';
      bCtx.fillRect(0, y, size, 3);
    }
    bCtx.fillStyle = '#d4d4d4';
    bCtx.fillRect(0, size - 72, size, 4);
    rCtx.fillStyle = '#a8a8a8';
    rCtx.fillRect(0, size - 68, size, 68);
  }

  const rows = style === 'house' ? 2 : 3;
  const cols = style === 'house' ? 3 : 4;
  const cellW = size / cols;
  const topStart = style === 'house' ? 54 : 34;
  const rowStep = style === 'house' ? 148 : 112;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (style === 'house' && r === 1 && c === 1) continue;
      const wx = Math.round(c * cellW + 30);
      const wy = Math.round(topStart + r * rowStep);
      const ww = Math.round(cellW - 60);
      const wh = style === 'house' ? 84 : 70;

      bCtx.fillStyle = '#f8f8f8';
      bCtx.fillRect(wx - 8, wy - 10, ww + 16, 10);
      bCtx.fillRect(wx - 9, wy + wh + 2, ww + 18, 9);

      bCtx.fillStyle = '#181818';
      bCtx.fillRect(wx, wy, ww, wh);
      bCtx.fillStyle = '#d8d8d8';
      bCtx.fillRect(wx + ww / 2 - 2, wy, 4, wh);
      bCtx.fillRect(wx, wy + wh / 2 - 2, ww, 4);

      rCtx.fillStyle = '#121212';
      rCtx.fillRect(wx, wy, ww, wh);
      rCtx.fillStyle = '#9e9e9e';
      rCtx.fillRect(wx + ww / 2 - 2, wy, 4, wh);
      rCtx.fillRect(wx, wy + wh / 2 - 2, ww, 4);
      if (style === 'commercial' || style === 'slate') {
        rCtx.fillStyle = 'rgba(130,130,130,0.35)';
        rCtx.fillRect(wx + 4, wy + wh + 10, ww - 8, 16);
      }
    }
  }

  if (style !== 'house') {
    const bayXs = [28, 190, 366];
    const bayWs = [122, 134, 118];
    for (let i = 0; i < 3; i++) {
      const bx = bayXs[i];
      const bw = bayWs[i];
      const by = 402;
      const bh = 98;
      bCtx.fillStyle = '#202020';
      bCtx.fillRect(bx, by, bw, bh);
      rCtx.fillStyle = '#161616';
      rCtx.fillRect(bx, by, bw, bh);
    }
  }

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = 4;

  return { bumpMap, roughnessMap };
}

export function makeScorchCrackTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    return makeFallbackTexture(24, 18, 16, 220);
  }
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 120);
  grad.addColorStop(0, 'rgba(12,9,7,0.95)');
  grad.addColorStop(0.42, 'rgba(30,22,18,0.78)');
  grad.addColorStop(0.74, 'rgba(42,32,26,0.38)');
  grad.addColorStop(1, 'rgba(20,16,14,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, 120, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(10,8,7,0.96)';
  ctx.beginPath();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const r = 26 + ((i * 19) % 20);
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(12,9,8,0.96)';
  ctx.lineCap = 'round';
  for (let k = 0; k < 10; k++) {
    const baseAngle = (k / 10) * Math.PI * 2 + 0.14;
    ctx.lineWidth = k % 2 === 0 ? 6.0 : 3.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let s = 1; s <= 4; s++) {
      const dist = s * 26;
      const jitter = ((k * 7 + s * 13) % 11) - 5;
      ctx.lineTo(
        cx + Math.cos(baseAngle) * dist + Math.sin(baseAngle) * jitter * 1.9,
        cy + Math.sin(baseAngle) * dist - Math.cos(baseAngle) * jitter * 1.9,
      );
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildDowntownDetails(
  geos: BuildingSharedGeometries,
  staticB: VertexColorBuilder,
  stage1B: VertexColorBuilder,
  stage2B: VertexColorBuilder,
  w: number,
  h: number,
  d: number,
  style: Exclude<BuildingStyle, 'house'>,
  buildingId: number,
): number {
  const awningColor = style === 'brick' ? 0xb8382e : style === 'slate' ? 0x215946 : 0x27476e;
  const pilasterColor = style === 'brick' ? 0x6f3126 : style === 'slate' ? 0x6e513b : 0xc9bba6;
  const stoneColor = 0xc9bba6;
  const roofTrimColor = 0x3b414a;
  const roofDarkColor = 0x252a30;
  const glassColor = 0x7cb9e0;
  const steelColor = 0x9ca6b2;
  const metalDarkColor = 0x22262d;
  const woodBarrelColor = 0x7c502e;

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      staticB.addPart(
        geos.unitBox,
        pilasterColor,
        0.38,
        h,
        0.38,
        sx * (w / 2 + 0.04),
        h / 2,
        sz * (d / 2 + 0.04),
        0,
        0,
        0,
        0.8,
      );
    }
  }

  staticB.addPart(geos.unitBox, 0x453e38, w + 0.24, 0.34, d + 0.24, 0, 0.17, 0);
  staticB.addPart(geos.unitBox, stoneColor, w + 0.52, 0.38, d + 0.52, 0, h + 0.14, 0);
  staticB.addPart(geos.unitBox, roofDarkColor, w - 0.1, 0.12, d - 0.1, 0, h + 0.38, 0);

  const awningW = w * 0.88;
  const awningY = Math.min(3.15, h * 0.42);
  for (const sz of [-1, 1]) {
    stage1B.addPart(
      geos.unitBox,
      awningColor,
      awningW,
      0.24,
      1.35,
      0,
      awningY,
      sz * (d / 2 + 0.62),
      sz * 0.28,
      0,
      0,
    );
    stage1B.addPart(
      geos.unitBox,
      stoneColor,
      awningW + 0.08,
      0.22,
      0.14,
      0,
      awningY - 0.24,
      sz * (d / 2 + 1.24),
    );
    const glassH = Math.max(1.4, awningY - 0.65);
    stage1B.addPart(
      geos.unitBox,
      glassColor,
      awningW * 0.86,
      glassH,
      0.12,
      0,
      glassH / 2 + 0.28,
      sz * (d / 2 + 0.08),
    );
    stage1B.addPart(
      geos.unitBox,
      metalDarkColor,
      awningW * 0.9,
      0.16,
      0.22,
      0,
      0.24,
      sz * (d / 2 + 0.11),
    );
    for (const sx of [-0.36, 0.36]) {
      stage1B.addPart(
        geos.unitBox,
        metalDarkColor,
        0.12,
        0.95,
        0.12,
        sx * awningW,
        awningY - 0.45,
        sz * (d / 2 + 0.45),
      );
    }
  }

  const parapetH = 0.74;
  const parapetT = 0.38;
  stage2B.addPart(geos.unitBox, roofTrimColor, w + 0.78, parapetH, parapetT, 0, h + 0.56, d / 2 + 0.16);
  stage2B.addPart(geos.unitBox, roofTrimColor, w + 0.78, parapetH, parapetT, 0, h + 0.56, -(d / 2 + 0.16));
  stage2B.addPart(geos.unitBox, roofTrimColor, parapetT, parapetH, d + 0.4, w / 2 + 0.16, h + 0.56, 0);
  stage2B.addPart(geos.unitBox, roofTrimColor, parapetT, parapetH, d + 0.4, -(w / 2 + 0.16), h + 0.56, 0);

  const roofY = h + 0.42;
  for (const offset of [-0.14, 0.16]) {
    const hx = w * offset;
    const hz = d * 0.16;
    stage2B.addPart(geos.unitBox, steelColor, 1.55, 0.85, 1.4, hx, roofY + 0.42, hz, 0, 0, 0, 0.85);
    stage2B.addPart(geos.unitCyl, metalDarkColor, 0.98, 0.08, 0.98, hx, roofY + 0.87, hz);
  }

  stage2B.addPart(geos.unitBox, roofTrimColor, 1.4, 1.05, 1.4, -w * 0.26, roofY + 0.52, -d * 0.22);
  stage2B.addPart(geos.unitBox, steelColor, 1.52, 0.12, 1.52, -w * 0.26, roofY + 1.08, -d * 0.22);

  stage2B.addPart(geos.unitCyl, steelColor, 0.28, 1.45, 0.28, w * 0.32, roofY + 0.72, -d * 0.24);
  stage2B.addPart(geos.unitCyl, steelColor, 0.22, 1.15, 0.22, w * 0.24, roofY + 0.58, -d * 0.28);

  let extraH = 1.6;
  if (style === 'brick' || buildingId % 2 === 0) {
    const bx = w * 0.22;
    const bz = -d * 0.02;
    for (const lx of [-0.46, 0.46]) {
      for (const lz of [-0.46, 0.46]) {
        stage2B.addPart(geos.unitBox, metalDarkColor, 0.14, 1.05, 0.14, bx + lx, roofY + 0.52, bz + lz);
      }
    }
    stage2B.addPart(geos.unitCyl, woodBarrelColor, 1.45, 1.65, 1.45, bx, roofY + 1.85, bz, 0, 0, 0, 0.82);
    stage2B.addPart(geos.unitCone, roofTrimColor, 1.62, 0.72, 1.62, bx, roofY + 3.03, bz);
    extraH = 3.8;
  }
  return extraH;
}

export function buildHouseDetails(
  geos: BuildingSharedGeometries,
  staticB: VertexColorBuilder,
  stage1B: VertexColorBuilder,
  stage2B: VertexColorBuilder,
  w: number,
  h: number,
  d: number,
): number {
  const shingleColor = 0x3f342d;
  const creamTrimColor = 0xe6dcc9;
  const foundationColor = 0x5c5750;
  const brickChimneyColor = 0x7d362a;
  const dormerRoofColor = 0x2a2623;
  const warmGlowColor = 0xffca63;

  const roofH = Math.max(2.3, d * 0.38);
  staticB.addPart(geos.gableRoof, shingleColor, w + 0.92, roofH, d + 1.0, 0, h - 0.02, 0, 0, 0, 0, 0.78);
  staticB.addPart(geos.unitBox, creamTrimColor, w + 0.98, 0.22, 0.16, 0, h + 0.02, d / 2 + 0.52);
  staticB.addPart(geos.unitBox, creamTrimColor, w + 0.98, 0.22, 0.16, 0, h + 0.02, -(d / 2 + 0.52));
  staticB.addPart(geos.unitBox, foundationColor, w + 0.18, 0.45, d + 0.18, 0, 0.22, 0);
  staticB.addPart(geos.unitBox, warmGlowColor, 1.02, 1.98, 0.12, 0, 1.15, d / 2 + 0.05);

  const porchW = w * 0.58;
  const porchD = 1.65;
  const porchZ = d / 2 + porchD / 2;
  stage1B.addPart(geos.unitBox, creamTrimColor, porchW, 0.28, porchD, 0, 0.14, porchZ);
  stage1B.addPart(geos.unitBox, shingleColor, porchW + 0.35, 0.22, porchD + 0.25, 0, 2.62, porchZ + 0.05, 0.16, 0, 0);
  for (const sx of [-1, 1]) {
    stage1B.addPart(
      geos.unitBox,
      creamTrimColor,
      0.22,
      2.42,
      0.22,
      sx * (porchW / 2 - 0.18),
      1.35,
      d / 2 + porchD - 0.18,
    );
  }

  const chX = w * 0.28;
  const chZ = -d * 0.12;
  stage2B.addPart(geos.unitBox, brickChimneyColor, 0.92, 2.8, 0.92, chX, h + roofH * 0.65, chZ, 0, 0, 0, 0.8);
  stage2B.addPart(geos.unitBox, creamTrimColor, 1.12, 0.22, 1.12, chX, h + roofH * 0.65 + 1.48, chZ);

  for (const dx of [-w * 0.22, w * 0.22]) {
    const dmZ = d * 0.25;
    const dmY = h + roofH * 0.42;
    stage2B.addPart(geos.unitBox, creamTrimColor, 1.25, 1.05, 1.35, dx, dmY, dmZ);
    stage2B.addPart(geos.unitBox, dormerRoofColor, 1.48, 0.24, 1.56, dx, dmY + 0.62, dmZ);
    stage2B.addPart(geos.unitBox, warmGlowColor, 0.68, 0.62, 0.12, dx, dmY - 0.02, dmZ + 0.68);
  }

  return roofH + 1.2;
}

export function createBuildingSharedGeometries(): BuildingSharedGeometries {
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const rubbleChunk = new THREE.DodecahedronGeometry(0.32, 0);
  return {
    unitBox,
    unitCyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
    unitCone: new THREE.ConeGeometry(0.5, 1, 10),
    gableRoof: buildGableRoofGeometry(),
    decalPlane: new THREE.PlaneGeometry(1, 1),
    rubbleChunk,
    rubbleMound: buildRubbleMoundGeometry(unitBox, rubbleChunk),
  };
}

export function createBuildingSharedMaterials(): BuildingSharedMaterials {
  const brickTex = makeFacadeTexturePair('brick', STYLE_PALETTES.brick);
  const commTex = makeFacadeTexturePair('commercial', STYLE_PALETTES.commercial);
  const slateTex = makeFacadeTexturePair('slate', STYLE_PALETTES.slate);
  const houseTexList = HOUSE_PALETTES.map((pal) => makeFacadeTexturePair('house', pal));

  return {
    facades: {
      brick: new THREE.MeshStandardMaterial({
        map: brickTex.map,
        emissive: 0xffbc52,
        emissiveMap: brickTex.emissiveMap,
        emissiveIntensity: 0.95,
        roughness: 0.86,
        metalness: 0.04,
      }),
      commercial: new THREE.MeshStandardMaterial({
        map: commTex.map,
        emissive: 0xffc663,
        emissiveMap: commTex.emissiveMap,
        emissiveIntensity: 0.95,
        roughness: 0.76,
        metalness: 0.1,
      }),
      slate: new THREE.MeshStandardMaterial({
        map: slateTex.map,
        emissive: 0xffbe59,
        emissiveMap: slateTex.emissiveMap,
        emissiveIntensity: 0.95,
        roughness: 0.66,
        metalness: 0.22,
      }),
    },
    houseFacades: houseTexList.map(
      (tex) =>
        new THREE.MeshStandardMaterial({
          map: tex.map,
          emissive: 0xffc25c,
          emissiveMap: tex.emissiveMap,
          emissiveIntensity: 0.95,
          roughness: 0.88,
          metalness: 0.02,
        }),
    ),
    trimVertex: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.12,
    }),
    stage1Vertex: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.44,
      metalness: 0.24,
    }),
    stage2Vertex: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.68,
      metalness: 0.26,
    }),
    scorchDecal: new THREE.MeshBasicMaterial({
      map: makeScorchCrackTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
    debris: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.76,
      metalness: 0.12,
    }),
    rubbleMound: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.1,
    }),
  };
}
