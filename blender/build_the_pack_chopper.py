#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for sculpted THE_PACK Flame Skeleton Chopper (`the_pack_chopper.glb`).

Coordinate convention (matches sorry_truck.glb & pit_viper_truck.glb):
- Built in Blender with +Y = Forward, +Z = Up, +X = Right, ground at Z = 0.0.
- glTF export (export_yup=True) maps Blender (X, Y, Z) -> Three.js (X, Z, -Y),
  so in Three.js the chopper faces -Z, +Y up, ground at Y = 0.0.

Node contract (required by SorryTruck.ts & HOG CAM):
- JawPivot, SunglassesRoot, DamageStage1, DamageStage2
- TireFL, TireFR, RimFL, RimFR
- WheelPivotFL (owns HeadlightsIntact & HeadlightsBroken so headlamp pivots with fork!)
- WheelPivotFR, WheelFL, WheelFR
- StackTipL, StackTipR
- Materials: GlowingEyePupil (molten orange eyes), SunglassesLens (semi-transparent visor!)
"""
from __future__ import annotations

import math
import os
import sys
import tempfile
from pathlib import Path

import bmesh
import bpy
import mathutils
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from build_sorry_truck import (
    OUT_DIR,
    ROOT,
    add_box,
    add_cone,
    add_cyl,
    add_empty,
    add_sphere,
    add_textured_plane,
    add_torus,
    clear_scene,
    ensure_box_uvs,
    join_children_by_material,
    join_specific_objects,
    make_mat,
    normalize_uv_layer_name,
)

PREVIEW_DIR = Path(os.environ.get("PREVIEW_DIR", tempfile.gettempdir()))

# Clean 5x7 uppercase bitmap font for crisp packed biker textures (no external font deps)
FONT_5X7: dict[str, list[str]] = {
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "C": ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    "K": ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def draw_text(
    arr: np.ndarray,
    text: str,
    cx: int,
    y0: int,
    sx: int,
    sy: int,
    color: tuple[int, int, int, int],
    outline: tuple[int, int, int, int] | None = None,
    gap: int = 1,
) -> None:
    h, w, _ = arr.shape
    cw = 5 * sx
    sp = gap * sx
    total_w = len(text) * cw + max(0, len(text) - 1) * sp
    x_start = cx - total_w // 2
    offsets = [(-2, 0), (2, 0), (0, -2), (0, 2), (-2, -2), (2, -2), (-2, 2), (2, 2)] if outline else []
    for ox, oy in offsets:
        x = x_start
        for ch in text:
            for gy, row in enumerate(FONT_5X7.get(ch.upper(), FONT_5X7[" "])):
                for gx, bit in enumerate(row):
                    if bit == "1":
                        py0, py1 = max(0, y0 + gy * sy + oy), min(h, y0 + (gy + 1) * sy + oy)
                        px0, px1 = max(0, x + gx * sx + ox), min(w, x + (gx + 1) * sx + ox)
                        if py0 < py1 and px0 < px1:
                            arr[py0:py1, px0:px1] = outline
            x += cw + sp
    x = x_start
    for ch in text:
        for gy, row in enumerate(FONT_5X7.get(ch.upper(), FONT_5X7[" "])):
            for gx, bit in enumerate(row):
                if bit == "1":
                    py0, py1 = max(0, y0 + gy * sy), min(h, y0 + (gy + 1) * sy)
                    px0, px1 = max(0, x + gx * sx), min(w, x + (gx + 1) * sx)
                    if py0 < py1 and px0 < px1:
                        arr[py0:py1, px0:px1] = color
        x += cw + sp


def np_to_packed_image(name: str, arr_top_down: np.ndarray, alpha: bool = False) -> bpy.types.Image:
    h, w, _ = arr_top_down.shape
    img = bpy.data.images.new(name, width=w, height=h, alpha=alpha)
    img.colorspace_settings.name = "sRGB"
    flipped = np.flipud(arr_top_down).astype(np.float32) / 255.0
    img.pixels.foreach_set(flipped.ravel())
    img.pack()
    return img


def make_flame_tank_image() -> bpy.types.Image:
    """Airbrushed obsidian-black tank with bright yellow/orange/red heavy-metal flames."""
    w, h = 512, 256
    yy, xx = np.mgrid[:h, :w].astype(np.float32)
    u = xx / w
    v = yy / h

    arr = np.zeros((h, w, 4), dtype=np.uint8)
    # Glossy obsidian base with subtle warm underside reflection
    arr[..., 0] = np.clip(18 + 20 * v, 0, 255).astype(np.uint8)
    arr[..., 1] = np.clip(14 + 10 * v, 0, 255).astype(np.uint8)
    arr[..., 2] = np.clip(22 + 8 * (1.0 - v), 0, 255).astype(np.uint8)
    arr[..., 3] = 255

    # Sweeping flame tongues licking from u=0 (front) to u=0.92 (rear)
    for i in range(6):
        yc = 0.12 + i * 0.155
        phase = i * 1.4
        tongue_len = 0.62 + 0.28 * math.sin(i * 2.1 + 0.6)
        wave = 0.045 * np.sin(u * 14.0 + phase) * np.clip(u, 0.0, 1.0)
        half_thick = 0.082 * np.clip(1.0 - (u / tongue_len) ** 1.35, 0.0, 1.0)
        dy = np.abs(v - (yc + wave))
        outer = (u <= tongue_len) & (dy <= half_thick)
        mid = (u <= tongue_len * 0.78) & (dy <= half_thick * 0.68)
        core = (u <= tongue_len * 0.48) & (dy <= half_thick * 0.40)
        arr[outer] = (218, 32, 8, 255)
        arr[mid] = (255, 126, 0, 255)
        arr[core] = (255, 240, 118, 255)

    # Crisp chrome pinstripe running along center waist
    arr[h // 2 - 2 : h // 2 + 2, 18 : w - 18] = (232, 240, 248, 255)
    return np_to_packed_image("PackFlameTankTex", arr)


def make_kutte_vest_image() -> bpy.types.Image:
    """Black leather kutte vest back patch: THE PACK / flaming skull / AROOOOO!"""
    w, h = 256, 256
    arr = np.full((h, w, 4), (22, 18, 24, 255), dtype=np.uint8)
    # Dashed leather stitching border
    for x in range(12, w - 12, 14):
        arr[10:15, x : min(w - 12, x + 8)] = (66, 56, 68, 255)
        arr[h - 15 : h - 10, x : min(w - 12, x + 8)] = (66, 56, 68, 255)
    for y in range(12, h - 12, 14):
        arr[y : min(h - 12, y + 8), 10:15] = (66, 56, 68, 255)
        arr[y : min(h - 12, y + 8), w - 15 : w - 10] = (66, 56, 68, 255)

    # Top & bottom rockers
    draw_text(arr, "THE PACK", w // 2, 26, 4, 5, (255, 142, 18, 255), outline=(8, 6, 8, 255))
    draw_text(arr, "AROOOOO!", w // 2, 198, 4, 5, (236, 242, 248, 255), outline=(8, 6, 8, 255))

    # Center flaming skull patch emblem
    yy, xx = np.mgrid[:h, :w].astype(np.float32)
    dist = np.hypot(xx - 128.0, yy - 130.0)
    arr[dist <= 56] = (205, 34, 6, 255)
    arr[dist <= 45] = (255, 122, 10, 255)
    arr[dist <= 34] = (255, 232, 92, 255)
    # Skull cranium & jaw
    cranium = np.hypot((xx - 128.0) / 25.0, (yy - 124.0) / 26.0) <= 1.0
    jaw = (np.abs(xx - 128.0) <= 14) & (yy >= 140) & (yy <= 160)
    arr[cranium | jaw] = (238, 232, 218, 255)
    eye_l = np.hypot(xx - 118.0, yy - 125.0) <= 6.2
    eye_r = np.hypot(xx - 138.0, yy - 125.0) <= 6.2
    nose = (np.abs(xx - 128.0) <= 4.0) & (yy >= 133) & (yy <= 141)
    arr[eye_l | eye_r | nose] = (18, 12, 14, 255)
    for tx in (118, 124, 130, 136):
        arr[148:157, tx : tx + 2] = (28, 20, 22, 255)
    return np_to_packed_image("PackKutteVestTex", arr)


def make_visor_image() -> bpy.types.Image:
    """Semi-transparent tinted orange-gold flame aviator visor texture (alpha < 1)."""
    w, h = 256, 128
    yy, xx = np.mgrid[:h, :w].astype(np.float32)
    v = yy / max(1.0, h - 1.0)
    arr = np.zeros((h, w, 4), dtype=np.uint8)
    # Bright flame gold at brow transitioning to translucent deep ember so glowing eyes punch through
    arr[..., 0] = np.clip(255 - 140 * (v ** 1.4), 0, 255).astype(np.uint8)
    arr[..., 1] = np.clip(225 * (1.0 - v * 0.92), 0, 255).astype(np.uint8)
    arr[..., 2] = np.clip(95 * (1.0 - v * 1.6), 0, 255).astype(np.uint8)
    # Slightly clearer band directly across eye line (v ~ 0.42..0.68) so GlowingEyePupil pops clearly
    eye_window = np.exp(-((v - 0.54) / 0.18) ** 2)
    alpha_f = 0.62 - 0.24 * eye_window
    arr[..., 3] = np.clip(alpha_f * 255.0, 75, 190).astype(np.uint8)
    # Crisp subtle chrome specular streak across upper visor
    spec = (v >= 0.16) & (v <= 0.24)
    arr[spec, 0] = 255
    arr[spec, 1] = 248
    arr[spec, 2] = 228
    arr[spec, 3] = 195
    return np_to_packed_image("PackVisorTex", arr, alpha=True)


def make_plate_image() -> bpy.types.Image:
    """Rear sissy-bar license plate reading SORRRY! in high-contrast flame gold."""
    w, h = 256, 128
    arr = np.full((h, w, 4), (16, 12, 18, 255), dtype=np.uint8)
    arr[:8, :] = (255, 106, 0, 255)
    arr[-8:, :] = (255, 106, 0, 255)
    arr[:, :8] = (255, 106, 0, 255)
    arr[:, -8:] = (255, 106, 0, 255)
    arr[10:14, 10:-10] = (255, 224, 102, 255)
    arr[-14:-10, 10:-10] = (255, 224, 102, 255)
    draw_text(arr, "SORRRY!", w // 2, 34, 5, 9, (255, 178, 34, 255), outline=(8, 6, 8, 255), gap=1)
    return np_to_packed_image("PackPlateTex", arr)


def make_img_mat(
    name: str,
    image: bpy.types.Image,
    metallic: float = 0.25,
    roughness: float = 0.35,
    emission_strength: float = 0.0,
    blend_alpha: float = 1.0,
    use_img_alpha: bool = False,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, blend_alpha)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if emission_strength > 0.0:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if use_img_alpha:
        nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
        mat.use_backface_culling = True
    elif blend_alpha < 0.999:
        bsdf.inputs["Alpha"].default_value = blend_alpha
        mat.use_backface_culling = True
    return mat


def add_tube_between(
    name: str,
    p0: tuple[float, float, float],
    p1: tuple[float, float, float],
    radius: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
    verts: int = 10,
    radius_end: float | None = None,
) -> bpy.types.Object:
    """Create a cylinder or tapered limb tube connecting exact 3D points p0 -> p1."""
    v0 = mathutils.Vector(p0)
    v1 = mathutils.Vector(p1)
    diff = v1 - v0
    length = diff.length
    mid = (v0 + v1) * 0.5
    quat = diff.normalized().to_track_quat("Z", "Y")
    if radius_end is None or abs(radius_end - radius) < 1e-4:
        bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=length, location=mid)
    else:
        bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=radius, radius2=radius_end, depth=length, location=mid)
    obj = bpy.context.active_object
    obj.name = name
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = quat
    for p in obj.data.polygons:
        p.use_smooth = True
    normalize_uv_layer_name(obj)
    obj.data.materials.append(mat)
    obj.parent = parent
    return obj


def add_curved_visor(
    name: str,
    radius: float,
    arc: float,
    height: float,
    loc: tuple[float, float, float],
    mat: bpy.types.Material,
    parent: bpy.types.Object,
    segs: int = 24,
    tilt_x: float = 0.08,
) -> bpy.types.Object:
    """Wraparound curved biker visor facing +Y forward with clean 0..1 UVs."""
    mesh = bpy.data.meshes.new(name + "Mesh")
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    ring_bot = []
    ring_top = []
    for i in range(segs + 1):
        t = i / segs
        ang = (t - 0.5) * arc
        x = math.sin(ang) * radius
        y = math.cos(ang) * radius - radius
        ring_bot.append(bm.verts.new((x, y, -height * 0.5)))
        ring_top.append(bm.verts.new((x, y, height * 0.5)))
    for i in range(segs):
        t0 = 1.0 - (i / segs)
        t1 = 1.0 - ((i + 1) / segs)
        f = bm.faces.new((ring_bot[i], ring_bot[i + 1], ring_top[i + 1], ring_top[i]))
        f.smooth = True
        for loop, uv in zip(f.loops, ((t0, 0.0), (t1, 0.0), (t1, 1.0), (t0, 1.0))):
            loop[uv_layer].uv = uv
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = (tilt_x, 0.0, 0.0)
    obj.data.materials.append(mat)
    mod = obj.modifiers.new("Solidify", "SOLIDIFY")
    mod.thickness = 0.018
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.parent = parent
    return obj


def add_flame_tongue(
    name: str,
    base_loc: tuple[float, float, float],
    radius: float,
    height: float,
    sweep_back: float,
    bend_x: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
) -> bpy.types.Object:
    """Organic swept flame cone curling backward (-Y) off the skull crown."""
    bm = bmesh.new()
    rings = 6
    segs = 8
    ring_verts = []
    for r in range(rings):
        t = r / (rings - 1)
        rad = radius * ((1.0 - t) ** 0.78)
        cx = bend_x * (t ** 1.45) + math.sin(t * 4.5) * radius * 0.14
        cy = -sweep_back * (t ** 1.35)
        cz = height * t
        if r == rings - 1:
            ring_verts.append([bm.verts.new((cx, cy, cz))])
        else:
            row = []
            for s in range(segs):
                a = (s / segs) * math.tau
                row.append(bm.verts.new((cx + math.cos(a) * rad, cy + math.sin(a) * rad * 0.86, cz)))
            ring_verts.append(row)
    for r in range(rings - 2):
        r0, r1 = ring_verts[r], ring_verts[r + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.smooth = True
    tip = ring_verts[-1][0]
    pen = ring_verts[-2]
    for s in range(segs):
        sn = (s + 1) % segs
        f = bm.faces.new((pen[s], pen[sn], tip))
        f.smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = base_loc
    obj.data.materials.append(mat)
    normalize_uv_layer_name(obj)
    obj.parent = parent
    return obj


def build_the_pack_chopper() -> None:
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    tank_img = make_flame_tank_image()
    vest_img = make_kutte_vest_image()
    visor_img = make_visor_image()
    plate_img = make_plate_image()

    # Minimal PBR material set for tight draw-call batching (target <= 26 intact visible meshes)
    mat_chrome = make_mat("PackChrome", (0.93, 0.96, 1.0, 1.0), metallic=0.98, roughness=0.09)
    mat_iron = make_mat("PackDarkIron", (0.09, 0.08, 0.11, 1.0), metallic=0.66, roughness=0.42)
    mat_bone = make_mat("PackBoneIvory", (0.91, 0.87, 0.76, 1.0), metallic=0.04, roughness=0.58)
    mat_cavity = make_mat("PackSocketDark", (0.015, 0.012, 0.016, 1.0), metallic=0.0, roughness=0.95)
    mat_tank = make_img_mat("PackFlameTank", tank_img, metallic=0.60, roughness=0.22, emission_strength=0.18)
    mat_vest = make_img_mat("PackLeatherVest", vest_img, metallic=0.08, roughness=0.76, emission_strength=0.08)
    mat_plate = make_img_mat("PackLicensePlate", plate_img, metallic=0.18, roughness=0.34, emission_strength=0.75)
    mat_visor = make_img_mat(
        "SunglassesLens",
        visor_img,
        metallic=0.68,
        roughness=0.12,
        emission_strength=0.42,
        blend_alpha=0.56,
        use_img_alpha=True,
    )
    mat_eye = make_mat(
        "GlowingEyePupil",
        (1.0, 0.76, 0.18, 1.0),
        roughness=0.10,
        emission=(1.0, 0.42, 0.02, 1.0),
        emission_strength=4.6,
    )
    mat_flame_core = make_mat(
        "PackFlameCore",
        (1.0, 0.94, 0.48, 1.0),
        roughness=0.22,
        emission=(1.0, 0.68, 0.05, 1.0),
        emission_strength=3.4,
    )
    mat_flame_outer = make_mat(
        "PackFlameOuter",
        (1.0, 0.30, 0.02, 1.0),
        roughness=0.34,
        emission=(1.0, 0.22, 0.0, 1.0),
        emission_strength=2.4,
    )
    mat_head = make_mat(
        "Headlight",
        (1.0, 0.96, 0.84, 1.0),
        roughness=0.10,
        emission=(1.0, 0.90, 0.62, 1.0),
        emission_strength=4.8,
    )
    mat_head_broken = make_mat("PackHeadlightBroken", (0.08, 0.07, 0.09, 1.0), metallic=0.65, roughness=0.35)
    mat_tail = make_mat(
        "PackTailLight",
        (1.0, 0.10, 0.08, 1.0),
        roughness=0.16,
        emission=(1.0, 0.06, 0.04, 1.0),
        emission_strength=3.8,
    )
    mat_tire = make_mat("PackTire", (0.05, 0.05, 0.06, 1.0), metallic=0.05, roughness=0.88)
    mat_rim = make_mat("PackRim", (0.90, 0.93, 0.98, 1.0), metallic=0.96, roughness=0.14)
    mat_scorch = make_mat("PackDamageScorch", (0.07, 0.04, 0.03, 1.0), metallic=0.12, roughness=0.90, emission=(1.0, 0.20, 0.0, 1.0), emission_strength=0.45)
    mat_crack = make_mat("PackLensCrack", (1.0, 0.88, 0.42, 1.0), roughness=0.15, emission=(1.0, 0.36, 0.0, 1.0), emission_strength=2.8)

    root = add_empty("ThePackChopperRoot", (0.0, 0.0, 0.0))

    # =========================================================================
    # 1. CHOPPER CHASSIS, TEARDROP TANK, FINNED V-TWIN, PIPES & SISSY BAR
    # =========================================================================
    # Lower twin-cradle frame tubes + downtubes + arched backbone + steering neck headtube
    for sgn in (-1.0, 1.0):
        add_tube_between(f"FrameRail_{sgn}", (sgn * 0.27, -1.55, 0.56), (sgn * 0.27, 0.92, 0.56), 0.068, mat_iron, root, verts=10)
        add_tube_between(f"FrameDowntube_{sgn}", (sgn * 0.27, 0.92, 0.56), (sgn * 0.14, 1.32, 1.66), 0.058, mat_iron, root, verts=10)
        add_tube_between(f"FrameRearStay_{sgn}", (sgn * 0.27, -1.55, 0.56), (sgn * 0.36, -1.65, 0.64), 0.058, mat_iron, root, verts=10)
        add_tube_between(f"FrameSeatStay_{sgn}", (sgn * 0.24, -0.78, 1.12), (sgn * 0.36, -1.65, 0.64), 0.052, mat_iron, root, verts=10)
    add_tube_between("FrameBackbone", (0.0, -0.78, 1.12), (0.0, 1.32, 1.78), 0.088, mat_iron, root, verts=12)
    add_tube_between("SteeringNeck", (0.0, 1.44, 1.56), (0.0, 1.14, 2.02), 0.14, mat_chrome, root, verts=14)

    # Sculpted teardrop flame fuel tank with clean side-projected flame UVs (front -> back)
    tank = add_sphere("FlameTankBody", (0.0, 0.44, 1.58), (0.43, 0.88, 0.37), mat_tank, root, rot=(-0.22, 0.0, 0.0), segs=24, rings=16)
    for v in tank.data.vertices:
        if v.co.y < 0.0:
            t = min(1.0, abs(v.co.y) / 0.88)
            v.co.x *= 1.0 - 0.42 * t
            v.co.z *= 1.0 - 0.26 * t
    tank.data.update()
    if not tank.data.uv_layers:
        tank.data.uv_layers.new(name="UVMap")
    t_uv = tank.data.uv_layers[0].data
    for poly in tank.data.polygons:
        for li in poly.loop_indices:
            co = tank.data.vertices[tank.data.loops[li].vertex_index].co
            u = 1.0 - (co.y + 0.88) / 1.76
            v = (co.z + 0.37) / 0.74
            t_uv[li].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))
    add_cyl("TankGasCap", (0.0, 0.54, 1.94), 0.11, 0.08, mat_chrome, root, rot=(-0.20, 0.0, 0.0), verts=14)
    add_box("TankChromeStrap", (0.0, 0.40, 1.88), (0.08, 1.18, 0.04), mat_chrome, root, rot=(-0.22, 0.0, 0.0), bevel=0.01)

    # Detailed V-Twin engine block with stacked cooling fins & chrome valve covers + air cleaner
    add_box("EngineCrankcase", (0.0, 0.16, 0.78), (0.72, 0.94, 0.52), mat_iron, root, bevel=0.06, bevel_segs=2)
    add_cyl("EnginePrimaryCoverL", (-0.39, -0.02, 0.74), 0.24, 0.16, mat_chrome, root, rot=(0.0, math.pi / 2, 0.0), verts=16)
    add_cyl("EngineDerbyR", (0.39, -0.10, 0.72), 0.18, 0.14, mat_chrome, root, rot=(0.0, math.pi / 2, 0.0), verts=14)
    for cyl_name, cy, rot_x in (("Front", 0.42, 0.42), ("Rear", -0.06, -0.42)):
        add_cyl(f"VTwinCyl{cyl_name}", (0.0, cy, 1.14), 0.21, 0.66, mat_iron, root, rot=(rot_x, 0.0, 0.0), verts=14)
        for fi in range(5):
            off = -0.20 + fi * 0.10
            add_cyl(
                f"VTwinFin{cyl_name}_{fi}",
                (0.0, cy - math.sin(rot_x) * off, 1.14 + math.cos(rot_x) * off),
                0.285,
                0.026,
                mat_iron if fi % 2 == 0 else mat_chrome,
                root,
                rot=(rot_x, 0.0, 0.0),
                verts=14,
            )
        add_box(f"VTwinHead{cyl_name}", (0.0, cy - math.sin(rot_x) * 0.36, 1.14 + math.cos(rot_x) * 0.36), (0.50, 0.42, 0.16), mat_chrome, root, rot=(rot_x, 0.0, 0.0), bevel=0.04)
    add_cyl("AirCleaner", (0.43, 0.18, 1.16), 0.22, 0.18, mat_chrome, root, rot=(0.0, math.pi / 2, 0.0), verts=16)
    add_cyl("AirCleanerCap", (0.53, 0.18, 1.16), 0.14, 0.04, mat_iron, root, rot=(0.0, math.pi / 2, 0.0), verts=14)

    # Twin upswept chrome shotgun exhaust pipes with exact endpoint-connected rims & StackTipL/R
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        p_hdr = (sgn * 0.34, 0.30, 1.08)
        p_mid0 = (sgn * 0.56, -0.02, 0.66)
        p_mid1 = (sgn * 0.58, -1.68, 0.66)
        p_tip = (sgn * 0.64, -2.52, 1.24)
        add_tube_between(f"PipeHeader_{side}", p_hdr, p_mid0, 0.070, mat_chrome, root, verts=12)
        add_tube_between(f"PipeMid_{side}", p_mid0, p_mid1, 0.078, mat_chrome, root, verts=12)
        add_tube_between(f"PipeUpsweep_{side}", p_mid1, p_tip, 0.078, mat_chrome, root, verts=12, radius_end=0.095)
        up_dir = (mathutils.Vector(p_tip) - mathutils.Vector(p_mid1)).normalized()
        rim_rot = up_dir.to_track_quat("Z", "Y").to_euler()
        add_torus(f"PipeRim_{side}", p_tip, 0.088, 0.018, mat_chrome, root, rot=rim_rot, maj_segs=14, min_segs=6)
        add_empty(f"StackTip{side}", p_tip, root)

    # Rear swingarm, curved bobbed rear fender, low saddle, peaked sissy bar, tail light & plate
    add_box("RearSwingarm", (0.0, -1.32, 0.64), (0.96, 1.26, 0.16), mat_iron, root, bevel=0.03)
    bm_f = bmesh.new()
    segs_f = 18
    r_f = 0.74
    hw_f = 0.45
    for i in range(segs_f + 1):
        ang = math.radians(-10.0 + (i / segs_f) * 124.0)
        fy = -1.65 - math.sin(ang) * r_f
        fz = 0.64 + math.cos(ang) * r_f
        bm_f.verts.new((-hw_f, fy, fz))
        bm_f.verts.new((hw_f, fy, fz))
    bm_f.verts.ensure_lookup_table()
    for i in range(segs_f):
        v0, v1, v2, v3 = bm_f.verts[i * 2], bm_f.verts[i * 2 + 1], bm_f.verts[(i + 1) * 2 + 1], bm_f.verts[(i + 1) * 2]
        f = bm_f.faces.new((v0, v1, v2, v3))
        f.smooth = True
    f_mesh = bpy.data.meshes.new("RearFenderMesh")
    bm_f.to_mesh(f_mesh)
    bm_f.free()
    fender = bpy.data.objects.new("RearFender", f_mesh)
    bpy.context.collection.objects.link(fender)
    fender.data.materials.append(mat_tank)
    mod_f = fender.modifiers.new("Solidify", "SOLIDIFY")
    mod_f.thickness = 0.055
    bpy.context.view_layer.objects.active = fender
    bpy.ops.object.modifier_apply(modifier=mod_f.name)
    ensure_box_uvs(fender)
    fender.parent = root

    add_box("ChopperSaddle", (0.0, -0.68, 1.18), (0.68, 0.96, 0.22), mat_iron, root, rot=(0.14, 0.0, 0.0), bevel=0.07, bevel_segs=2)
    # Seamless peaked sissy bar uprights connected cleanly to rear swingarm & peak arch
    sissy_l_bot = (-0.31, -1.86, 1.02)
    sissy_r_bot = (0.31, -1.86, 1.02)
    sissy_l_top = (-0.31, -2.14, 2.72)
    sissy_r_top = (0.31, -2.14, 2.72)
    sissy_peak = (0.0, -2.20, 3.04)
    add_tube_between("SissyBarL", sissy_l_bot, sissy_l_top, 0.048, mat_chrome, root, verts=10)
    add_tube_between("SissyBarR", sissy_r_bot, sissy_r_top, 0.048, mat_chrome, root, verts=10)
    add_tube_between("SissyArchL", sissy_l_top, sissy_peak, 0.048, mat_chrome, root, verts=10)
    add_tube_between("SissyArchR", sissy_r_top, sissy_peak, 0.048, mat_chrome, root, verts=10)
    add_box("SissyCrossbar", (0.0, -1.96, 1.62), (0.66, 0.055, 0.07), mat_chrome, root, bevel=0.01)
    add_box("TailLightHousing", (0.0, -2.38, 1.24), (0.38, 0.14, 0.18), mat_tail, root, bevel=0.025)
    # Opaque steel backing plate directly behind RearLicensePlate so it never shows reversed from the front!
    add_box("RearPlateBacking", (0.0, -1.98, 1.62), (0.69, 0.036, 0.37), mat_iron, root, rot=(0.16, 0.0, 0.0), bevel=0.01)
    add_textured_plane("RearLicensePlate", (0.0, -2.012, 1.62), 0.65, 0.33, mat_plate, root, rot=(math.pi / 2 + 0.16, 0.0, 0.0))

    # =========================================================================
    # 2. SKELETON RIDER: KUTTE VEST, RIBS, CONNECTED LIMBS & SCULPTED SKULL
    # =========================================================================
    add_box("KutteTorso", (0.0, -0.56, 1.88), (0.86, 0.46, 0.98), mat_iron, root, rot=(0.16, 0.0, 0.0), bevel=0.09, bevel_segs=2)
    add_textured_plane("KutteBackPatch", (0.0, -0.80, 1.92), 0.78, 0.84, mat_vest, root, rot=(math.pi / 2 + 0.16, 0.0, 0.0))
    for ri in range(3):
        add_box(f"ChestRib_{ri}", (0.0, -0.31 + ri * 0.025, 1.66 + ri * 0.18), (0.54, 0.12, 0.075), mat_bone, root, rot=(0.16, 0.0, 0.0), bevel=0.02)
    add_tube_between("SpineNeck", (0.0, -0.46, 2.28), (0.0, -0.40, 2.58), 0.105, mat_bone, root, verts=10)

    for side, sgn in (("L", -1.0), ("R", 1.0)):
        shoulder = (sgn * 0.46, -0.48, 2.24)
        elbow = (sgn * 0.68, 0.16, 2.18)
        grip = (sgn * 0.88, 0.98, 2.38)
        add_sphere(f"ShoulderBall_{side}", shoulder, (0.14, 0.13, 0.13), mat_iron, root, segs=12, rings=8)
        add_tube_between(f"UpperArm_{side}", shoulder, elbow, 0.078, mat_bone, root, verts=10, radius_end=0.068)
        add_sphere(f"ElbowBall_{side}", elbow, (0.082, 0.082, 0.082), mat_bone, root, segs=10, rings=8)
        add_tube_between(f"ForeArm_{side}", elbow, grip, 0.068, mat_bone, root, verts=10, radius_end=0.058)
        add_sphere(f"BonyFist_{side}", grip, (0.115, 0.12, 0.105), mat_bone, root, segs=12, rings=8)

        hip = (sgn * 0.36, -0.58, 1.32)
        knee = (sgn * 0.56, 0.22, 1.12)
        ankle = (sgn * 0.58, 0.72, 0.64)
        add_tube_between(f"Thigh_{side}", hip, knee, 0.105, mat_iron, root, verts=10, radius_end=0.092)
        add_sphere(f"KneeCap_{side}", knee, (0.096, 0.096, 0.096), mat_iron, root, segs=10, rings=8)
        add_tube_between(f"Shin_{side}", knee, ankle, 0.088, mat_iron, root, verts=10, radius_end=0.078)
        add_box(f"BikerBoot_{side}", (sgn * 0.58, 0.82, 0.58), (0.22, 0.44, 0.20), mat_iron, root, bevel=0.04)
        add_tube_between(f"HighwayPeg_{side}", (sgn * 0.28, 0.72, 0.50), (sgn * 0.72, 0.72, 0.50), 0.042, mat_chrome, root, verts=10)

    # Import real CC0 sculpted skull asset for unmistakable biker silhouette & HOG CAM!
    skull_asset = ROOT / "blender/assets/skull_base_cc0.glb"
    existing_names = set(bpy.data.objects.keys())
    bpy.ops.import_scene.gltf(filepath=str(skull_asset))
    imported_objs = [o for o in bpy.data.objects if o.name not in existing_names]
    skull_upper = next(o for o in imported_objs if "Upper" in o.name)
    skull_mandible = next(o for o in imported_objs if "Mandible" in o.name)
    for o in imported_objs:
        if o not in (skull_upper, skull_mandible):
            bpy.data.objects.remove(o, do_unlink=True)

    # Measure skull bounds and scale cleanly to match rider head size (~0.80m tall)
    sk_scale = mathutils.Vector((1.06, 0.84, 0.90))
    sk_offset = mathutils.Vector((0.0, -0.36, 2.26))
    for sk_obj, sk_name in ((skull_upper, "PackSkullUpper"), (skull_mandible, "PackSkullMandible")):
        sk_obj.name = sk_name
        sk_obj.parent = None
        bpy.ops.object.select_all(action="DESELECT")
        sk_obj.select_set(True)
        bpy.context.view_layer.objects.active = sk_obj
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        for v in sk_obj.data.vertices:
            v.co = mathutils.Vector((
                v.co.x * sk_scale.x + sk_offset.x,
                v.co.y * sk_scale.y + sk_offset.y,
                v.co.z * sk_scale.z + sk_offset.z,
            ))
        sk_obj.data.update()
        for p in sk_obj.data.polygons:
            p.use_smooth = True
        normalize_uv_layer_name(sk_obj)
        sk_obj.data.materials.clear()
        sk_obj.data.materials.append(mat_bone)
    skull_upper.parent = root

    # Recessed dark eye socket backing + molten glowing eyes directly visible through semi-transparent visor!
    upper_zs = [v.co.z for v in skull_upper.data.vertices]
    upper_ys = [v.co.y for v in skull_upper.data.vertices]
    z_min, z_max = min(upper_zs), max(upper_zs)
    y_front = max(upper_ys)
    eye_z = z_min + (z_max - z_min) * 0.50
    eye_y = y_front - 0.14
    add_sphere("OrbitBackingL", (-0.15, eye_y - 0.05, eye_z), (0.105, 0.08, 0.10), mat_cavity, root, segs=12, rings=8)
    add_sphere("OrbitBackingR", (0.15, eye_y - 0.05, eye_z), (0.105, 0.08, 0.10), mat_cavity, root, segs=12, rings=8)
    add_sphere("EyePupilL", (-0.15, eye_y + 0.025, eye_z), (0.072, 0.062, 0.072), mat_eye, root, segs=12, rings=8)
    add_sphere("EyePupilR", (0.15, eye_y + 0.025, eye_z), (0.072, 0.062, 0.072), mat_eye, root, segs=12, rings=8)

    # Organic roaring flame crown deeply rooted inside the sculpted skull dome (no floating flat bases)
    crown_z = z_max - 0.22
    flame_specs = [
        (0.0, -0.34, crown_z + 0.02, 0.24, 0.78, 0.34, 0.0),
        (-0.20, -0.36, crown_z - 0.04, 0.17, 0.62, 0.30, -0.14),
        (0.20, -0.36, crown_z - 0.04, 0.17, 0.62, 0.30, 0.14),
        (0.0, -0.52, crown_z - 0.02, 0.19, 0.68, 0.38, 0.0),
        (-0.14, -0.18, crown_z - 0.06, 0.13, 0.48, 0.26, -0.08),
        (0.14, -0.18, crown_z - 0.06, 0.13, 0.48, 0.26, 0.08),
    ]
    for idx, (fx, fy, fz, rad, h, sweep, bend) in enumerate(flame_specs):
        add_flame_tongue(f"FlameOuter_{idx}", (fx, fy, fz), rad, h, sweep, bend, mat_flame_outer, root)
        add_flame_tongue(f"FlameCore_{idx}", (fx * 0.85, fy + 0.02, fz - 0.03), rad * 0.56, h * 0.66, sweep * 0.72, bend * 0.7, mat_flame_core, root)

    # JawPivot computed from real posterior condyles of imported mandible
    condyles = sorted(skull_mandible.data.vertices, key=lambda v: v.co.y)[:40]
    piv_y = sum(v.co.y for v in condyles) / len(condyles)
    piv_z = sum(v.co.z for v in condyles) / len(condyles)
    jaw_pivot = add_empty("JawPivot", (0.0, piv_y, piv_z), root)
    piv_vec = mathutils.Vector((0.0, piv_y, piv_z))
    for v in skull_mandible.data.vertices:
        v.co -= piv_vec
    skull_mandible.data.update()
    skull_mandible.parent = jaw_pivot
    add_sphere("VocalizerCore", (0.0, 0.24, -0.05), (0.14, 0.11, 0.08), mat_flame_core, jaw_pivot, segs=10, rings=8)

    # Semi-transparent wraparound biker visor under SunglassesRoot (GlowingEyePupil shines through!)
    shades_root = add_empty("SunglassesRoot", (0.0, eye_y + 0.10, eye_z + 0.01), root)
    add_curved_visor("PackVisorLens", 0.44, 1.88, 0.22, (0.0, 0.08, 0.0), mat_visor, shades_root, segs=24, tilt_x=0.06)
    add_box("VisorBrowBar", (0.0, 0.03, 0.115), (0.72, 0.05, 0.048), mat_chrome, shades_root, bevel=0.01)
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        add_box(f"VisorArm_{side}", (sgn * 0.36, -0.22, 0.04), (0.04, 0.52, 0.048), mat_chrome, shades_root, bevel=0.008)

    # =========================================================================
    # 3. STEERING FORK + CONNECTED APE-HANGERS + BULLET HEADLAMP (WheelPivotFL)
    # =========================================================================
    # World coordinates of grips match rider fists: (sgn * 0.88, 0.98, 2.38) -> local WheelPivotFL (0, 2.02, 0.68)
    wheel_pivot_fl = add_empty("WheelPivotFL", (0.0, 2.02, 0.68), root)
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        # Main raked springer leg from axle directly up to top triple tree
        add_tube_between(f"ForkMain_{side}", (sgn * 0.24, 0.0, 0.0), (sgn * 0.24, -0.84, 1.32), 0.058, mat_chrome, wheel_pivot_fl, verts=12)
        # Secondary front springer rod + lower rocker + coil spring
        add_tube_between(f"ForkSpringer_{side}", (sgn * 0.24, 0.08, 0.02), (sgn * 0.24, -0.68, 1.24), 0.036, mat_chrome, wheel_pivot_fl, verts=10)
        add_tube_between(f"ForkCoil_{side}", (sgn * 0.24, -0.54, 0.98), (sgn * 0.24, -0.68, 1.24), 0.058, mat_iron, wheel_pivot_fl, verts=12)
        # Continuous connected ape-hanger bar: clamp -> riser bend -> grip end (exact match to BonyFist!)
        clamp = (sgn * 0.20, -0.84, 1.32)
        elbow_bar = (sgn * 0.64, -0.96, 1.66)
        grip_in = (sgn * 0.78, -1.04, 1.70)
        grip_out = (sgn * 1.02, -1.04, 1.70)
        add_tube_between(f"ApeRiser_{side}", clamp, elbow_bar, 0.042, mat_chrome, wheel_pivot_fl, verts=10)
        add_tube_between(f"ApeCross_{side}", elbow_bar, grip_in, 0.042, mat_chrome, wheel_pivot_fl, verts=10)
        add_tube_between(f"ApeGrip_{side}", grip_in, grip_out, 0.058, mat_iron, wheel_pivot_fl, verts=10)
    add_box("TripleTreeTop", (0.0, -0.84, 1.32), (0.64, 0.22, 0.10), mat_chrome, wheel_pivot_fl, bevel=0.025)
    add_box("TripleTreeBot", (0.0, -0.46, 0.72), (0.64, 0.20, 0.09), mat_chrome, wheel_pivot_fl, bevel=0.025)
    # Bullet headlamp housing facing +Y forward
    add_cone("HeadlampHousing", (0.0, -0.40, 0.88), 0.22, 0.12, 0.36, mat_chrome, wheel_pivot_fl, rot=(math.pi / 2, 0.0, 0.0), verts=16)

    hl_intact = add_empty("HeadlightsIntact", (0.0, 0.0, 0.0), wheel_pivot_fl)
    add_cyl("HeadlampLensIntact", (0.0, -0.21, 0.88), 0.195, 0.06, mat_head, hl_intact, rot=(math.pi / 2, 0.0, 0.0), verts=16)

    hl_broken = add_empty("HeadlightsBroken", (0.0, 0.0, 0.0), wheel_pivot_fl)
    add_cyl("HeadlampLensBroken", (0.0, -0.21, 0.88), 0.19, 0.055, mat_head_broken, hl_broken, rot=(math.pi / 2, 0.0, 0.0), verts=12)

    wheel_fl = add_empty("WheelFL", (0.0, 0.0, 0.0), wheel_pivot_fl)
    add_torus("TireFL", (0.0, 0.0, 0.0), 0.54, 0.14, mat_tire, wheel_fl, rot=(0.0, math.pi / 2, 0.0), maj_segs=28, min_segs=10)
    # Spoked 21" front wheel joined into single RimFL mesh
    rim_fl_parts = [
        add_torus("RimFL_Hoop", (0.0, 0.0, 0.0), 0.42, 0.042, mat_rim, wheel_fl, rot=(0.0, math.pi / 2, 0.0), maj_segs=24, min_segs=8),
        add_cyl("RimFL_Hub", (0.0, 0.0, 0.0), 0.12, 0.22, mat_rim, wheel_fl, rot=(0.0, math.pi / 2, 0.0), verts=14),
    ]
    for si in range(6):
        ang = (si / 6.0) * math.pi
        rim_fl_parts.append(add_cyl(f"RimFL_Spoke_{si}", (0.0, 0.0, 0.0), 0.018, 0.82, mat_rim, wheel_fl, rot=(ang, 0.0, 0.0), verts=6))
    rim_fl = join_specific_objects(rim_fl_parts, rim_fl_parts[0], wheel_fl)
    rim_fl.name = "RimFL"

    # =========================================================================
    # 4. MASSIVE REAR DRAG SLICK (WheelPivotFR -> WheelFR -> TireFR + RimFR)
    # =========================================================================
    wheel_pivot_fr = add_empty("WheelPivotFR", (0.0, -1.65, 0.64), root)
    wheel_fr = add_empty("WheelFR", (0.0, 0.0, 0.0), wheel_pivot_fr)
    add_cyl("TireFR", (0.0, 0.0, 0.0), 0.64, 0.82, mat_tire, wheel_fr, rot=(0.0, math.pi / 2, 0.0), verts=26)
    rim_fr_parts = [
        add_cyl("RimFR_Core", (0.0, 0.0, 0.0), 0.36, 0.86, mat_rim, wheel_fr, rot=(0.0, math.pi / 2, 0.0), verts=20),
        add_torus("RimFR_LipL", (-0.42, 0.0, 0.0), 0.34, 0.036, mat_rim, wheel_fr, rot=(0.0, math.pi / 2, 0.0), maj_segs=20, min_segs=8),
        add_torus("RimFR_LipR", (0.42, 0.0, 0.0), 0.34, 0.036, mat_rim, wheel_fr, rot=(0.0, math.pi / 2, 0.0), maj_segs=20, min_segs=8),
    ]
    rim_fr = join_specific_objects(rim_fr_parts, rim_fr_parts[0], wheel_fr)
    rim_fr.name = "RimFR"

    # =========================================================================
    # 5. PROGRESSIVE DAMAGE GROUPS (hidden at 100% HP by SorryTruck.ts)
    # =========================================================================
    dmg1 = add_empty("DamageStage1", (0.0, 0.0, 0.0), root)
    add_box("Dmg1TankScorch", (0.18, 0.36, 1.72), (0.46, 0.58, 0.16), mat_scorch, dmg1, rot=(-0.22, 0.0, 0.18))
    add_box("Dmg1PipeScorch", (-0.62, -1.72, 0.92), (0.28, 0.46, 0.14), mat_scorch, dmg1, rot=(0.42, 0.0, 0.0))

    dmg2 = add_empty("DamageStage2", (0.0, 0.0, 0.0), root)
    add_box("Dmg2VisorCrack", (0.0, eye_y + 0.24, eye_z + 0.02), (0.56, 0.04, 0.038), mat_crack, dmg2, rot=(0.0, 0.28, 0.0))
    add_box("Dmg2EngineScorch", (0.0, 0.16, 1.24), (0.76, 0.52, 0.24), mat_scorch, dmg2, rot=(-0.10, 0.0, 0.20))

    # Join static & sub-rig children by material to hit strict <= 34 intact / <= 38 damaged budget
    join_children_by_material(root, prefix="Pack_")
    join_children_by_material(wheel_pivot_fl, prefix="PackFork_")
    join_children_by_material(jaw_pivot, prefix="PackJaw_")
    join_children_by_material(shades_root, prefix="PackVisor_")
    join_children_by_material(hl_intact, name_by_mat={"Headlight": "HeadlightsIntact_Lens"})
    join_children_by_material(hl_broken, name_by_mat={"PackHeadlightBroken": "HeadlightsBroken_Glass"})
    join_children_by_material(dmg1, prefix="PackDmg1_")
    join_children_by_material(dmg2, prefix="PackDmg2_")

    for hidden_grp in (dmg1, dmg2, hl_broken):
        hidden_grp.hide_render = True
        for o in hidden_grp.children:
            o.hide_render = True

    total_meshes = sum(1 for o in bpy.data.objects if o.type == "MESH")
    glb_path = OUT_DIR / "the_pack_chopper.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
    )
    print(f"Exported {glb_path} ({glb_path.stat().st_size / 1024:.1f} KB, meshes={total_meshes})")


def render_previews() -> None:
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    clear_scene()
    scene = bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=str(OUT_DIR / "the_pack_chopper.glb"))

    def set_group_vis(name: str, vis: bool) -> None:
        obj = bpy.data.objects.get(name)
        if obj is None:
            return
        obj.hide_render = not vis
        for c in obj.children:
            c.hide_render = not vis

    for hidden in ("DamageStage1", "DamageStage2", "HeadlightsBroken"):
        set_group_vis(hidden, False)

    mat_floor = make_mat("AsphaltFloor", (0.14, 0.15, 0.18, 1.0), metallic=0.06, roughness=0.40)
    add_box("PreviewGround", (0.0, 0.0, -0.05), (40.0, 40.0, 0.1), mat_floor)

    world = bpy.data.worlds.new("LookdevWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.28, 0.33, 0.48, 1.0)
    bg.inputs[1].default_value = 1.05

    bpy.ops.object.light_add(type="SUN", location=(7.0, 8.0, 10.0), rotation=(0.72, 0.22, -2.3))
    bpy.context.active_object.data.energy = 3.2
    bpy.ops.object.light_add(type="AREA", location=(-4.0, -6.0, 5.0))
    fill = bpy.context.active_object
    fill.data.energy = 140.0
    fill.data.size = 4.0
    fill.rotation_euler = (mathutils.Vector((0.0, 0.0, 1.6)) - fill.location).to_track_quat("-Z", "Y").to_euler()

    bpy.ops.object.camera_add(location=(4.2, 5.6, 2.35))
    cam = bpy.context.active_object
    scene.camera = cam
    cam.data.lens = 36.0
    cam.rotation_euler = (mathutils.Vector((0.0, 0.1, 1.55)) - cam.location).to_track_quat("-Z", "Y").to_euler()

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 960
    scene.render.resolution_y = 600

    out_front = PREVIEW_DIR / "lookdev_pack_front.png"
    scene.render.filepath = str(out_front)
    bpy.ops.render.render(write_still=True)

    cam.location = mathutils.Vector((-3.8, -5.8, 2.55))
    cam.rotation_euler = (mathutils.Vector((0.0, -0.35, 1.55)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    out_rear = PREVIEW_DIR / "lookdev_pack_rear.png"
    scene.render.filepath = str(out_rear)
    bpy.ops.render.render(write_still=True)

    # HOG CAM closeup checking GlowingEyePupil shining through semi-transparent visor!
    cam.location = mathutils.Vector((0.72, 2.15, 2.86))
    cam.rotation_euler = (mathutils.Vector((0.0, -0.25, 2.66)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    out_hog = PREVIEW_DIR / "lookdev_pack_hogcam.png"
    scene.render.filepath = str(out_hog)
    bpy.ops.render.render(write_still=True)

    # Damaged state shot: DamageStage1 + DamageStage2 + broken headlamp
    set_group_vis("DamageStage1", True)
    set_group_vis("DamageStage2", True)
    set_group_vis("HeadlightsIntact", False)
    set_group_vis("HeadlightsBroken", True)
    fork = bpy.data.objects.get("WheelPivotFL")
    if fork is not None:
        fork.rotation_mode = "XYZ"
        fork.rotation_euler = (0.0, 0.0, 0.25)
    cam.location = mathutils.Vector((4.0, 5.4, 2.25))
    cam.rotation_euler = (mathutils.Vector((0.0, 0.25, 1.55)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    out_dmg = PREVIEW_DIR / "lookdev_pack_damaged.png"
    scene.render.filepath = str(out_dmg)
    bpy.ops.render.render(write_still=True)
    print("Rendered THE_PACK previews:", out_front, out_rear, out_hog, out_dmg)


def main() -> None:
    build_the_pack_chopper()
    render_previews()


if __name__ == "__main__":
    main()
