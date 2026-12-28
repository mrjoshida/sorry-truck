import * as THREE from 'three';

function createCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  srgb = true,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Brushed aluminum panel texture with retro blue & orange-red swooping racing stripes. */
function makeAeroNoseTexture(): THREE.CanvasTexture | null {
  return createCanvasTexture(512, 512, (ctx, w, h) => {
    // Base brushed aluminum gradient
    const bg = ctx.createLinearGradient(0, 0, w, 0);
    bg.addColorStop(0.0, '#aeb6c2');
    bg.addColorStop(0.25, '#dce3ec');
    bg.addColorStop(0.5, '#f2f6fb');
    bg.addColorStop(0.75, '#d5dde7');
    bg.addColorStop(1.0, '#9ea7b4');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle brushed metal grain lines
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 4) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(40,52,68,0.10)';
    for (let x = 2; x < w; x += 6) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    // Swooping retro double-chevron blue + orange-red racing stripes on front nose
    // Left swoosh
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, h * 0.42);
    ctx.bezierCurveTo(w * 0.24, h * 0.34, w * 0.36, h * 0.48, w * 0.43, h * 0.72);
    ctx.lineTo(w * 0.36, h * 0.72);
    ctx.bezierCurveTo(w * 0.29, h * 0.52, w * 0.19, h * 0.44, 0, h * 0.54);
    ctx.closePath();
    ctx.fillStyle = '#0e69a8';
    ctx.fill();

    // Right swoosh (mirrored)
    ctx.beginPath();
    ctx.moveTo(w, h * 0.42);
    ctx.bezierCurveTo(w * 0.76, h * 0.34, w * 0.64, h * 0.48, w * 0.57, h * 0.72);
    ctx.lineTo(w * 0.64, h * 0.72);
    ctx.bezierCurveTo(w * 0.71, h * 0.52, w * 0.81, h * 0.44, w, h * 0.54);
    ctx.closePath();
    ctx.fillStyle = '#0e69a8';
    ctx.fill();

    // Crisp fiery orange-red accent pinstripes riding the upper curves
    ctx.lineWidth = 12;
    ctx.strokeStyle = '#e84a1b';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.41);
    ctx.bezierCurveTo(w * 0.24, h * 0.33, w * 0.37, h * 0.47, w * 0.44, h * 0.71);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(w, h * 0.41);
    ctx.bezierCurveTo(w * 0.76, h * 0.33, w * 0.63, h * 0.47, w * 0.56, h * 0.71);
    ctx.stroke();

    // Thin cream highlight beside orange stripe
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#f8f2e4';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.385);
    ctx.bezierCurveTo(w * 0.24, h * 0.305, w * 0.38, h * 0.45, w * 0.45, h * 0.69);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(w, h * 0.385);
    ctx.bezierCurveTo(w * 0.76, h * 0.305, w * 0.62, h * 0.45, w * 0.55, h * 0.69);
    ctx.stroke();

    // Subtle aluminum seam lines & rivets
    ctx.strokeStyle = 'rgba(30,40,55,0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, 0);
    ctx.lineTo(w * 0.5, h);
    ctx.stroke();
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.restore();
  });
}

/** Side cab brushed aluminum with horizontal retro blue + orange stripe & GP emblem. */
function makeAeroSideTexture(): THREE.CanvasTexture | null {
  return createCanvasTexture(512, 512, (ctx, w, h) => {
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0.0, '#dce3ec');
    bg.addColorStop(0.5, '#c6cfd9');
    bg.addColorStop(1.0, '#9ba5b3');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Brushed horizontal grain
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    for (let y = 0; y < h; y += 5) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Retro side stripe band (blue + orange-red + cream)
    ctx.fillStyle = '#0d5f99';
    ctx.fillRect(0, h * 0.56, w, h * 0.14);
    ctx.fillStyle = '#e84a1b';
    ctx.fillRect(0, h * 0.53, w, h * 0.032);
    ctx.fillStyle = '#f8f2e4';
    ctx.fillRect(0, h * 0.515, w, h * 0.015);

    // Vertical panel seam lines
    ctx.strokeStyle = 'rgba(32,42,56,0.28)';
    ctx.lineWidth = 2;
    for (const frac of [0.22, 0.48, 0.76]) {
      ctx.beginPath();
      ctx.moveTo(w * frac, 0);
      ctx.lineTo(w * frac, h);
      ctx.stroke();
    }

    // Retro dark "GP" emblem badge
    ctx.fillStyle = '#1b2638';
    ctx.font = 'bold 42px monospace';
    ctx.fillText('GP', w * 0.08, h * 0.80);
  });
}

/** Rainbow iridescent polarized Pit Viper shield lens with PIT / VIPER logos. */
function makePitViperLensTexture(): THREE.CanvasTexture | null {
  return createCanvasTexture(1024, 384, (ctx, w, h) => {
    // Vibrant Pit Viper rainbow polarized gradient (left cyan -> green -> yellow -> orange -> hot red -> magenta -> right blue/cyan)
    const grad = ctx.createLinearGradient(0, h * 0.1, w, h * 0.9);
    grad.addColorStop(0.0, '#00e5ff');
    grad.addColorStop(0.14, '#5dff3b');
    grad.addColorStop(0.28, '#ffe600');
    grad.addColorStop(0.42, '#ff6a00');
    grad.addColorStop(0.55, '#ff0062');
    grad.addColorStop(0.70, '#ff7300');
    grad.addColorStop(0.84, '#f2ff00');
    grad.addColorStop(0.94, '#14f195');
    grad.addColorStop(1.0, '#2b6cff');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Diagonal glossy specular sheen sweep across the shield
    const sheen = ctx.createLinearGradient(0, 0, w * 0.6, h);
    sheen.addColorStop(0.0, 'rgba(255,255,255,0.34)');
    sheen.addColorStop(0.25, 'rgba(255,255,255,0.06)');
    sheen.addColorStop(0.5, 'rgba(255,255,255,0.22)');
    sheen.addColorStop(0.75, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, w, h);

    // Subtle dark vignette at very bottom edge
    const vig = ctx.createLinearGradient(0, h * 0.75, 0, h);
    vig.addColorStop(0, 'rgba(18, 6, 36, 0)');
    vig.addColorStop(1, 'rgba(18, 6, 36, 0.35)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, h * 0.75, w, h * 0.25);

    // Iconic purple "PIT" on upper-left & "VIPER" on upper-right
    ctx.save();
    ctx.fillStyle = '#2c0766';
    ctx.strokeStyle = '#ff2bd6';
    ctx.lineWidth = 6;
    ctx.font = 'italic 900 84px Impact, Arial Black, sans-serif';
    ctx.textBaseline = 'top';
    ctx.strokeText('PIT', 48, 22);
    ctx.fillText('PIT', 48, 22);

    ctx.textAlign = 'right';
    ctx.strokeText('VIPER', w - 44, 22);
    ctx.fillText('VIPER', w - 44, 22);
    ctx.restore();

    // Central dark nose bridge notch silhouette
    ctx.beginPath();
    ctx.moveTo(w * 0.42, h);
    ctx.quadraticCurveTo(w * 0.46, h * 0.44, w * 0.5, h * 0.42);
    ctx.quadraticCurveTo(w * 0.54, h * 0.44, w * 0.58, h);
    ctx.closePath();
    ctx.fillStyle = '#1b1626';
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#3b2459';
    ctx.stroke();
  });
}

/** Hot-pink & electric-purple 90s splatter frame texture for Pit Viper brow & arms. */
function makePinkSplatterTexture(): THREE.CanvasTexture | null {
  return createCanvasTexture(256, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#ff2fb2');
    grad.addColorStop(0.55, '#d91ec9');
    grad.addColorStop(1, '#7a1be0');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Deterministic retro paint splatters (purple, cyan, hot magenta)
    const dots: Array<[number, number, number, string]> = [
      [24, 38, 12, '#3c0b7a'],
      [78, 22, 8, '#00e5ff'],
      [130, 56, 14, '#4c0d99'],
      [196, 30, 10, '#22d3ee'],
      [230, 88, 15, '#3b0764'],
      [48, 112, 11, '#1e0b42'],
      [110, 140, 16, '#00f0ff'],
      [168, 120, 9, '#3b0764'],
      [215, 172, 13, '#00e5ff'],
      [34, 198, 15, '#4c0d99'],
      [96, 224, 10, '#ff85e2'],
      [154, 206, 14, '#2a0854'],
      [224, 232, 9, '#38bdf8'],
      [68, 72, 6, '#ffffff'],
      [182, 74, 7, '#ff99e8'],
    ];
    for (const [x, y, r, col] of dots) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

/** Glowing neon pink cursive "I'm sorry" front bumper & mudflap texture. */
function makeNeonSorryTexture(width = 1024, height = 256, darkBack = false): THREE.CanvasTexture | null {
  return createCanvasTexture(width, height, (ctx, w, h) => {
    if (darkBack) {
      ctx.fillStyle = '#11141c';
      ctx.fillRect(0, 0, w, h);
    } else {
      // Dark brushed chrome bumper plate so the neon pink cursive pops with crisp contrast
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#363e4a');
      bg.addColorStop(0.45, '#525c6b');
      bg.addColorStop(0.55, '#2b323d');
      bg.addColorStop(1, '#3c4554');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Subtle chrome horizontal trim rails
      ctx.fillStyle = 'rgba(220,232,248,0.35)';
      ctx.fillRect(0, h * 0.10, w, 6);
      ctx.fillRect(0, h * 0.86, w, 6);
    }

    // Glowing neon pink/purple cursive "I'm sorry"
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fontSize = Math.round(h * 0.62);
    ctx.font = `italic 700 ${fontSize}px "Brush Script MT", "Segoe Script", "Permanent Marker", cursive`;

    // Outer purple-magenta neon halo
    ctx.shadowColor = '#ff1ce6';
    ctx.shadowBlur = 32;
    ctx.strokeStyle = '#c026d3';
    ctx.lineWidth = Math.max(8, Math.round(h * 0.055));
    ctx.strokeText("I'm sorry", w * 0.5, h * 0.54);

    // Mid hot-pink glow
    ctx.shadowColor = '#ff47f0';
    ctx.shadowBlur = 16;
    ctx.strokeStyle = '#ff5ce8';
    ctx.lineWidth = Math.max(4, Math.round(h * 0.025));
    ctx.strokeText("I'm sorry", w * 0.5, h * 0.54);

    // White-pink hot neon tube core
    ctx.shadowBlur = 6;
    ctx.fillStyle = '#ffe8fb';
    ctx.fillText("I'm sorry", w * 0.5, h * 0.54);
    ctx.restore();
  });
}

function addMesh(
  name: string,
  geo: THREE.BufferGeometry,
  mat: THREE.Material | THREE.Material[],
  parent: THREE.Object3D,
  pos: [number, number, number] = [0, 0, 0],
  rot: [number, number, number] = [0, 0, 0],
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.name = name;
  m.position.set(pos[0], pos[1], pos[2]);
  m.rotation.set(rot[0], rot[1], rot[2]);
  parent.add(m);
  return m;
}

/**
 * Builds the procedural 3D Pit Viper Chrome Aero Semi-Truck matching the exact
 * coordinate frame and node naming contract of `sorry_truck.glb`:
 * - Forward = -Z, Up = +Y, Right = +X, ground at Y = 0
 * - Named nodes: JawPivot, SunglassesRoot, DamageStage1, DamageStage2,
 *   TireFL/FR, RimFL/FR, WheelPivotFL/FR, Wheel*, HeadlightsIntact/Broken, StackTipL/R
 * - Named glowing materials: SunglassesLens (health-linked bloom!)
 */
export function buildPitViperTruckModel(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'PitViperTruckRoot';

  const noseTex = makeAeroNoseTexture();
  const sideTex = makeAeroSideTexture();
  const lensTex = makePitViperLensTexture();
  const splatterTex = makePinkSplatterTexture();
  const bumperNeonTex = makeNeonSorryTexture(1024, 256, false);
  const mudflapNeonTex = makeNeonSorryTexture(256, 256, true);

  // Materials
  const matBrushedNose = new THREE.MeshStandardMaterial({
    name: 'AeroBrushedNose',
    color: 0xffffff,
    map: noseTex,
    metalness: 0.78,
    roughness: 0.22,
  });

  const matBrushedSide = new THREE.MeshStandardMaterial({
    name: 'AeroBrushedSide',
    color: 0xffffff,
    map: sideTex,
    metalness: 0.78,
    roughness: 0.24,
  });

  const matChrome = new THREE.MeshStandardMaterial({
    name: 'AeroChrome',
    color: 0xecf2fa,
    metalness: 0.96,
    roughness: 0.10,
  });

  const matBrushedPlain = new THREE.MeshStandardMaterial({
    name: 'AeroAluminum',
    color: 0xd4dce6,
    metalness: 0.82,
    roughness: 0.24,
  });

  const matDarkSteel = new THREE.MeshStandardMaterial({
    name: 'AeroDarkSteel',
    color: 0x1e222b,
    metalness: 0.80,
    roughness: 0.42,
  });

  const matOrangeAccent = new THREE.MeshStandardMaterial({
    name: 'AeroOrangeAccent',
    color: 0xe84a1b,
    metalness: 0.35,
    roughness: 0.32,
  });

  const matBlueStripe = new THREE.MeshStandardMaterial({
    name: 'AeroBlueStripe',
    color: 0x0e69a8,
    metalness: 0.55,
    roughness: 0.28,
  });

  const matTire = new THREE.MeshStandardMaterial({
    name: 'TireRubber',
    color: 0x15161a,
    metalness: 0.05,
    roughness: 0.88,
  });

  const matRimFL = new THREE.MeshStandardMaterial({
    name: 'SteelRimFL',
    color: 0xd0d8e4,
    metalness: 0.94,
    roughness: 0.20,
  });
  const matRimFR = matRimFL.clone();
  matRimFR.name = 'SteelRimFR';

  // Pit Viper pink-splatter frame
  const matPitFrame = new THREE.MeshStandardMaterial({
    name: 'PitViperFrame',
    color: 0xffffff,
    map: splatterTex,
    emissive: new THREE.Color(0xc01898),
    emissiveIntensity: 0.28,
    metalness: 0.18,
    roughness: 0.24,
  });

  // Pit Viper rainbow polarized lens (named SunglassesLens so SorryTruck dims it with health!)
  const matPitLens = new THREE.MeshStandardMaterial({
    name: 'SunglassesLens',
    color: 0xffffff,
    map: lensTex,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: lensTex,
    emissiveIntensity: 0.58,
    metalness: 0.42,
    roughness: 0.08,
  });

  // Neon pink cursive "I'm sorry" bumper plate (emissive glow!)
  const matNeonBumper = new THREE.MeshStandardMaterial({
    name: 'NeonBumperSign',
    color: 0xffffff,
    map: bumperNeonTex,
    emissive: new THREE.Color(0xff3ce2),
    emissiveMap: bumperNeonTex,
    emissiveIntensity: 1.45,
    metalness: 0.45,
    roughness: 0.25,
  });

  const matMudflap = new THREE.MeshStandardMaterial({
    name: 'MudflapNeonSorry',
    color: 0xffffff,
    map: mudflapNeonTex,
    emissive: new THREE.Color(0xff3ce2),
    emissiveMap: mudflapNeonTex,
    emissiveIntensity: 1.1,
    metalness: 0.1,
    roughness: 0.72,
  });

  const matVocalizerCore = new THREE.MeshStandardMaterial({
    name: 'VocalizerNeonCore',
    color: 0xff42e8,
    emissive: new THREE.Color(0xff2bd6),
    emissiveIntensity: 3.2,
    metalness: 0.2,
    roughness: 0.15,
  });

  const matHeadlight = new THREE.MeshStandardMaterial({
    name: 'Headlight',
    color: 0xfff6dc,
    emissive: new THREE.Color(0xffebb8),
    emissiveIntensity: 4.5,
    roughness: 0.12,
  });

  const matHeadlightBroken = new THREE.MeshStandardMaterial({
    name: 'HeadlightBrokenGlass',
    color: 0x10141c,
    metalness: 0.7,
    roughness: 0.18,
  });

  const matAmber = new THREE.MeshStandardMaterial({
    name: 'AmberMarker',
    color: 0xff8c1a,
    emissive: new THREE.Color(0xff7b00),
    emissiveIntensity: 3.6,
    roughness: 0.18,
  });

  const matTaillight = new THREE.MeshStandardMaterial({
    name: 'Taillight',
    color: 0xff1e2c,
    emissive: new THREE.Color(0xff1822),
    emissiveIntensity: 4.0,
    roughness: 0.18,
  });

  const matScorch = new THREE.MeshStandardMaterial({
    name: 'DamageScorch',
    color: 0x141010,
    metalness: 0.15,
    roughness: 0.92,
  });

  const matLensCrack = new THREE.MeshStandardMaterial({
    name: 'LensCrack',
    color: 0xffe6fb,
    emissive: new THREE.Color(0xff5ce8),
    emissiveIntensity: 3.0,
    roughness: 0.1,
  });

  // =========================================================================
  // 1. CHASSIS & SLEEK AERO SLEEPER CAB (Tall brushed-aluminum Colani body)
  // =========================================================================
  addMesh('ChassisRailL', new THREE.BoxGeometry(0.22, 0.26, 5.55), matDarkSteel, root, [-0.54, 0.56, 0.28]);
  addMesh('ChassisRailR', new THREE.BoxGeometry(0.22, 0.26, 5.55), matDarkSteel, root, [0.54, 0.56, 0.28]);
  addMesh('ChassisDeck', new THREE.BoxGeometry(1.75, 0.14, 2.7), matDarkSteel, root, [0, 0.72, 1.55]);

  // Tall aero sleeper box & rear fairing with side racing stripes
  const cabMaterials = [
    matBrushedSide, // +X right
    matBrushedSide, // -X left
    matBrushedPlain, // +Y top
    matDarkSteel, // -Y bottom
    matBrushedPlain, // +Z back
    matBrushedPlain, // -Z front
  ];
  addMesh('AeroSleeperCab', new THREE.BoxGeometry(2.26, 2.52, 2.55), cabMaterials, root, [0, 2.02, 0.42]);

  // Rear aerodynamic tapered tail fairing (sits over rear axles like the reference semi)
  addMesh('AeroRearFairing', new THREE.BoxGeometry(2.14, 1.78, 1.48), cabMaterials, root, [0, 1.66, 2.22]);

  // Rear stripe wrap across back face
  addMesh('RearStripeBlue', new THREE.BoxGeometry(2.16, 0.30, 0.04), matBlueStripe, root, [0, 1.44, 2.97]);
  addMesh('RearStripeOrange', new THREE.BoxGeometry(2.16, 0.08, 0.04), matOrangeAccent, root, [0, 1.64, 2.97]);

  // Sleek tapered rounded brushed-aluminum aero NOSE (the iconic wedge-cylinder front!)
  // Cylinder tapered from wider bottom (r=1.12) to narrower top (r=0.76), flattened slightly along Z
  const noseGeo = new THREE.CylinderGeometry(0.76, 1.12, 1.64, 28, 1, false);
  const noseMesh = addMesh('AeroFrontNose', noseGeo, matBrushedNose, root, [0, 1.40, -1.48]);
  noseMesh.scale.set(1.02, 1.0, 0.88);
  // Rotate so the center of the swooping racing stripes faces forward (-Z)
  noseMesh.rotation.y = Math.PI;

  // Sloped upper hood cowl blending nose into cab beneath Pit Vipers
  const cowlGeo = new THREE.CylinderGeometry(0.86, 0.78, 0.42, 24);
  const cowlMesh = addMesh('AeroUpperCowl', cowlGeo, matBrushedPlain, root, [0, 2.38, -1.24]);
  cowlMesh.scale.set(1.16, 1.0, 0.86);

  // Side aero lower skirts along chassis
  for (const sgn of [-1, 1]) {
    addMesh(
      `AeroSkirt_${sgn < 0 ? 'L' : 'R'}`,
      new THREE.BoxGeometry(0.14, 0.56, 2.85),
      matBrushedSide,
      root,
      [sgn * 1.18, 0.68, 0.65],
    );
    // Retro blue trim rail running along side fender/skirt
    addMesh(
      `SideStripeTrim_${sgn < 0 ? 'L' : 'R'}`,
      new THREE.BoxGeometry(0.06, 0.18, 3.6),
      matBlueStripe,
      root,
      [sgn * 1.21, 1.12, 0.15],
    );
  }

  // =========================================================================
  // 2. AERODYNAMIC ROOF WING / SPOILER (silver top + orange underside!)
  // =========================================================================
  addMesh('RoofWingTop', new THREE.BoxGeometry(2.38, 0.11, 0.88), matBrushedPlain, root, [0, 3.56, -0.35], [0.16, 0, 0]);
  addMesh('RoofWingUnder', new THREE.BoxGeometry(2.26, 0.05, 0.80), matOrangeAccent, root, [0, 3.50, -0.35], [0.16, 0, 0]);
  addMesh('RoofWingScoop', new THREE.CylinderGeometry(0.22, 0.30, 0.72, 16), matChrome, root, [0, 3.66, -0.42], [Math.PI / 2, 0, 0]);
  for (const sgn of [-1, 1]) {
    addMesh(`RoofWingStrut_${sgn < 0 ? 'L' : 'R'}`, new THREE.BoxGeometry(0.10, 0.36, 0.44), matDarkSteel, root, [sgn * 0.86, 3.36, -0.36]);
    addMesh(`RoofWingTip_${sgn < 0 ? 'L' : 'R'}`, new THREE.BoxGeometry(0.08, 0.24, 0.92), matOrangeAccent, root, [sgn * 1.20, 3.54, -0.35], [0.16, 0, 0]);
  }

  // =========================================================================
  // 3. EXPOSED TWIN CHROME JET-TURBINE INTAKES & REAR EXHAUST STACKS
  // =========================================================================
  for (const [side, sgn] of [
    ['L', -1],
    ['R', 1],
  ] as const) {
    const turbineGrp = new THREE.Group();
    turbineGrp.name = `TurbinePod${side}`;
    turbineGrp.position.set(sgn * 1.06, 2.12, -1.32);
    turbineGrp.rotation.set(0.18, sgn * -0.22, 0);
    root.add(turbineGrp);

    // Main ribbed chrome turbine barrel
    addMesh(`TurbineBarrel${side}`, new THREE.CylinderGeometry(0.26, 0.29, 1.05, 18), matChrome, turbineGrp, [0, 0, 0], [Math.PI / 2, 0, 0]);
    // Dark intake throat
    addMesh(`TurbineThroat${side}`, new THREE.CylinderGeometry(0.21, 0.21, 0.14, 16), matDarkSteel, turbineGrp, [0, 0, -0.50], [Math.PI / 2, 0, 0]);
    // 4 chrome cooling ribs around turbine
    for (let r = 0; r < 4; r++) {
      addMesh(
        `TurbineRib${side}_${r}`,
        new THREE.TorusGeometry(0.285, 0.028, 8, 18),
        matDarkSteel,
        turbineGrp,
        [0, 0, -0.34 + r * 0.22],
      );
    }

    // Rear tall chrome exhaust stacks (StackTipL/R for smoke & backfire flames!)
    addMesh(`StackPipe${side}`, new THREE.CylinderGeometry(0.11, 0.11, 2.75, 16), matChrome, root, [sgn * 1.24, 2.42, 0.92]);
    addMesh(`StackShield${side}`, new THREE.CylinderGeometry(0.155, 0.155, 1.28, 16), matDarkSteel, root, [sgn * 1.24, 1.98, 0.92]);
    addMesh(`StackTipMesh${side}`, new THREE.CylinderGeometry(0.115, 0.115, 0.26, 16), matChrome, root, [sgn * 1.24, 3.84, 0.98], [-0.32, 0, 0]);
    const tip = new THREE.Object3D();
    tip.name = `StackTip${side}`;
    tip.position.set(sgn * 1.24, 3.96, 1.02);
    root.add(tip);
  }

  // =========================================================================
  // 4. ARTICULATED RIBBED CHROME GRILLE / VOCALIZER MOUTH (JawPivot)
  // =========================================================================
  // Static upper chrome grille housing directly under the Pit Viper nose bridge
  addMesh('UpperGrilleBacking', new THREE.BoxGeometry(1.18, 0.32, 0.22), matDarkSteel, root, [0, 2.18, -2.02]);
  for (let i = 0; i < 9; i++) {
    const gx = -0.48 + i * 0.12;
    addMesh(`UpperGrilleTooth_${i}`, new THREE.BoxGeometry(0.055, 0.26, 0.08), matChrome, root, [gx, 2.18, -2.14]);
  }

  // Articulated JawPivot: pops open on "I'M SORRRY!" scream revealing glowing neon-pink vocalizer core!
  const jawPivot = new THREE.Group();
  jawPivot.name = 'JawPivot';
  jawPivot.position.set(0, 2.02, -1.90);
  root.add(jawPivot);

  addMesh('JawChromeLip', new THREE.BoxGeometry(1.24, 0.16, 0.34), matChrome, jawPivot, [0, -0.06, -0.18]);
  addMesh('JawVocalizerBar', new THREE.BoxGeometry(0.96, 0.10, 0.10), matVocalizerCore, jawPivot, [0, 0.02, -0.24]);
  for (let i = 0; i < 7; i++) {
    const gx = -0.39 + i * 0.13;
    addMesh(`JawRib_${i}`, new THREE.BoxGeometry(0.05, 0.12, 0.06), matDarkSteel, jawPivot, [gx, -0.06, -0.35]);
  }

  // =========================================================================
  // 5. GIANT CURVED PIT VIPER SUNGLASSES (SunglassesRoot)
  // =========================================================================
  const shadesRoot = new THREE.Group();
  shadesRoot.name = 'SunglassesRoot';
  shadesRoot.position.set(0, 2.62, -2.16);
  root.add(shadesRoot);

  // Gently curved panoramic shield lens (cylinder arc facing forward -Z)
  // CylinderGeometry thetaStart=Math.PI - arc/2 puts the curved surface facing -Z!
  const shieldRadius = 2.45;
  const shieldArc = 1.06; // ~61 degrees wraparound
  const lensGeo = new THREE.CylinderGeometry(
    shieldRadius,
    shieldRadius,
    0.84,
    32,
    1,
    true,
    Math.PI - shieldArc / 2,
    shieldArc,
  );
  const lensMatDouble = matPitLens;
  lensMatDouble.side = THREE.DoubleSide;
  const lensMesh = addMesh('PitViperShieldLens', lensGeo, lensMatDouble, shadesRoot, [0, 0, shieldRadius - 0.18]);
  lensMesh.rotation.x = -0.06;

  // Hot-pink splatter top brow bar curving above the shield
  const browGeo = new THREE.CylinderGeometry(
    shieldRadius + 0.04,
    shieldRadius + 0.04,
    0.16,
    28,
    1,
    true,
    Math.PI - (shieldArc + 0.06) / 2,
    shieldArc + 0.06,
  );
  addMesh('PitViperBrowBar', browGeo, matPitFrame, shadesRoot, [0, 0.45, shieldRadius - 0.18], [-0.06, 0, 0]);
  // Solid cap behind brow bar so it has chunky 3D thickness from all angles
  addMesh('PitViperBrowThickness', new THREE.BoxGeometry(2.58, 0.16, 0.16), matPitFrame, shadesRoot, [0, 0.44, 0.08]);

  // Chunky hot-pink/purple splatter temple arms wrapping back along both sides of the cab
  for (const [side, sgn] of [
    ['L', -1],
    ['R', 1],
  ] as const) {
    // Hinge block at outer edge of shield
    addMesh(`PitViperHinge${side}`, new THREE.BoxGeometry(0.18, 0.30, 0.24), matPitFrame, shadesRoot, [sgn * 1.26, 0.26, 0.14]);
    // Sweeping thick temple arm running back along the cab side
    addMesh(
      `PitViperArm${side}`,
      new THREE.BoxGeometry(0.12, 0.22, 1.95),
      matPitFrame,
      shadesRoot,
      [sgn * 1.27, 0.16, 1.12],
      [-0.14, 0, 0],
    );
    // Ear hook curving down at back of cab
    addMesh(
      `PitViperHook${side}`,
      new THREE.BoxGeometry(0.11, 0.46, 0.18),
      matPitFrame,
      shadesRoot,
      [sgn * 1.27, -0.14, 2.02],
      [0.24, 0, 0],
    );
  }

  // =========================================================================
  // 6. FRONT AERO FENDERS, HEADLIGHTS & NEON PINK "I'm sorry" BUMPER
  // =========================================================================
  const headlightsIntact = new THREE.Group();
  headlightsIntact.name = 'HeadlightsIntact';
  root.add(headlightsIntact);

  const headlightsBroken = new THREE.Group();
  headlightsBroken.name = 'HeadlightsBroken';
  headlightsBroken.visible = false;
  root.add(headlightsBroken);

  // Sleek horizontal aero fender wings over the front wheels
  for (const [side, sgn] of [
    ['L', -1],
    ['R', 1],
  ] as const) {
    addMesh(`AeroFenderWing${side}`, new THREE.BoxGeometry(0.76, 0.22, 1.42), matBrushedPlain, root, [sgn * 1.16, 1.06, -1.48], [0.06, 0, sgn * -0.14]);
    addMesh(`AeroFenderFlap${side}`, new THREE.BoxGeometry(0.70, 0.08, 0.42), matChrome, root, [sgn * 1.20, 0.94, -2.14], [0.22, 0, sgn * -0.12]);
    // Twin amber/orange marker lamps + headlights recessed into bumper ends
    addMesh(`BumperAmber${side}`, new THREE.BoxGeometry(0.24, 0.14, 0.08), matAmber, root, [sgn * 1.16, 0.50, -2.68]);
    addMesh(`Headlight${side}`, new THREE.BoxGeometry(0.32, 0.16, 0.08), matHeadlight, headlightsIntact, [sgn * 0.84, 0.52, -2.69]);
    addMesh(`HeadlightBroken${side}`, new THREE.BoxGeometry(0.32, 0.16, 0.08), matHeadlightBroken, headlightsBroken, [sgn * 0.84, 0.52, -2.69]);
  }

  // Wide low chrome front bumper + GLOWING NEON PINK "I'm sorry" SIGN!
  addMesh('FrontBumperBody', new THREE.BoxGeometry(2.76, 0.46, 0.36), matChrome, root, [0, 0.52, -2.48]);
  addMesh('FrontBumperTopLip', new THREE.BoxGeometry(2.80, 0.05, 0.40), matBrushedPlain, root, [0, 0.76, -2.48]);
  addMesh('FrontBumperBotLip', new THREE.BoxGeometry(2.80, 0.05, 0.40), matDarkSteel, root, [0, 0.28, -2.48]);

  // Glowing neon pink cursive "I'm sorry" front plate (facing -Z)
  const bumperSignGeo = new THREE.PlaneGeometry(1.76, 0.44);
  addMesh('FrontBumperNeonSign', bumperSignGeo, matNeonBumper, root, [0, 0.52, -2.675], [0, Math.PI, 0]);

  // Rear chrome bumper, taillights, & neon-pink "I'm sorry" mudflaps
  addMesh('RearCrossmember', new THREE.BoxGeometry(2.18, 0.28, 0.20), matChrome, root, [0, 0.68, 2.98]);
  for (const [side, sgn] of [
    ['L', -1],
    ['R', 1],
  ] as const) {
    addMesh(`Taillight${side}`, new THREE.BoxGeometry(0.42, 0.16, 0.08), matTaillight, root, [sgn * 0.78, 0.96, 3.00]);
    addMesh(`MudflapBack${side}`, new THREE.BoxGeometry(0.66, 0.64, 0.05), matDarkSteel, root, [sgn * 0.78, 0.48, 3.02]);
    addMesh(`MudflapSign${side}`, new THREE.PlaneGeometry(0.62, 0.60), matMudflap, root, [sgn * 0.78, 0.48, 3.052]);
  }

  // =========================================================================
  // 7. PROGRESSIVE DAMAGE STAGES (DamageStage1 / DamageStage2)
  // =========================================================================
  const dmg1 = new THREE.Group();
  dmg1.name = 'DamageStage1';
  dmg1.visible = false;
  root.add(dmg1);
  addMesh('Dmg1NoseScuffL', new THREE.BoxGeometry(0.42, 0.08, 0.06), matScorch, dmg1, [-0.62, 1.56, -2.26], [0, 0.35, -0.32]);
  addMesh('Dmg1NoseScuffR', new THREE.BoxGeometry(0.36, 0.07, 0.06), matScorch, dmg1, [0.58, 1.24, -2.38], [0, -0.35, 0.24]);

  const dmg2 = new THREE.Group();
  dmg2.name = 'DamageStage2';
  dmg2.visible = false;
  root.add(dmg2);
  addMesh('Dmg2ScorchNose', new THREE.SphereGeometry(0.26, 12, 8), matScorch, dmg2, [-0.42, 1.48, -2.28]);
  addMesh('Dmg2LensCrackA', new THREE.BoxGeometry(0.74, 0.035, 0.04), matLensCrack, dmg2, [0.56, 2.66, -2.36], [0, 0.15, 0.52]);
  addMesh('Dmg2LensCrackB', new THREE.BoxGeometry(0.54, 0.03, 0.04), matLensCrack, dmg2, [0.52, 2.60, -2.36], [0, 0.15, -0.62]);

  // =========================================================================
  // 8. WIDE RACING FRONT WHEELS & TRIPLE REAR AXLES
  // =========================================================================
  // Front steering wheels (WheelPivotFL/FR -> WheelFL/FR -> RimFL/FR + TireFL/FR)
  for (const [side, sx, rimMat] of [
    ['FL', -1.16, matRimFL],
    ['FR', 1.16, matRimFR],
  ] as const) {
    const pivot = new THREE.Group();
    pivot.name = `WheelPivot${side}`;
    pivot.position.set(sx, 0.56, -1.55);
    root.add(pivot);

    const wheelGrp = new THREE.Group();
    wheelGrp.name = `Wheel${side}`;
    pivot.add(wheelGrp);

    // Steel rim (glows cherry-red when bareRims = true!)
    addMesh(`Rim${side}`, new THREE.CylinderGeometry(0.38, 0.38, 0.42, 20), rimMat, wheelGrp, [0, 0, 0], [0, 0, Math.PI / 2]);
    // Wide low-slung racing slick tire (hidden when bareRims = true!)
    addMesh(`Tire${side}`, new THREE.CylinderGeometry(0.56, 0.56, 0.40, 22), matTire, wheelGrp, [0, 0, 0], [0, 0, Math.PI / 2]);
  }

  // Rear triple-axle heavy semi wheels (matching the multi-wheel silhouette in the photo!)
  const rearAxleZ = [0.78, 1.66, 2.48];
  rearAxleZ.forEach((rz, idx) => {
    for (const [side, sx, sgn] of [
      ['RL', -1.06, -1],
      ['RR', 1.06, 1],
    ] as const) {
      const wheelGrp = new THREE.Group();
      wheelGrp.name = `Wheel${side}${idx + 1}`;
      wheelGrp.position.set(sx, 0.54, rz);
      root.add(wheelGrp);

      addMesh(`RearTireOut_${side}${idx + 1}`, new THREE.CylinderGeometry(0.54, 0.54, 0.32, 18), matTire, wheelGrp, [sgn * 0.14, 0, 0], [0, 0, Math.PI / 2]);
      addMesh(`RearTireIn_${side}${idx + 1}`, new THREE.CylinderGeometry(0.54, 0.54, 0.32, 18), matTire, wheelGrp, [-sgn * 0.18, 0, 0], [0, 0, Math.PI / 2]);
      addMesh(`RearRim_${side}${idx + 1}`, new THREE.CylinderGeometry(0.32, 0.32, 0.34, 14), matChrome, wheelGrp, [sgn * 0.16, 0, 0], [0, 0, Math.PI / 2]);
    }
  });

  return root;
}
