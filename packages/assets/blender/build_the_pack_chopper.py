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
    TEX_DIR,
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
from common.uv_bake import (
    _tileable_fbm,
    add_hog_rash_anchors,
    build_pbr_material,
    export_optimized_glb,
    height_to_normal_rgba,
    make_brake_rotor,
    make_curved_fender,
    make_pbr_bone_mat,
    make_pbr_chrome_mat,
    make_pbr_leather_mat,
    make_pbr_metal_mat,
    make_pbr_paint_mat,
    make_pbr_tire_mat,
    make_ruby_taillight_mat,
    render_turntable_sheet,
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
    # Deep smoked amber-gold brow transitioning to translucent ember window so glowing eyes punch through
    arr[..., 0] = np.clip(185 - 115 * (v ** 1.3), 0, 255).astype(np.uint8)
    arr[..., 1] = np.clip(105 * (1.0 - v * 0.90), 0, 255).astype(np.uint8)
    arr[..., 2] = np.clip(26 * (1.0 - v * 1.4), 0, 255).astype(np.uint8)
    # Slightly clearer band directly across eye line (v ~ 0.42..0.68) so GlowingEyePupil pops clearly
    eye_window = np.exp(-((v - 0.54) / 0.18) ** 2)
    alpha_f = 0.68 - 0.30 * eye_window
    arr[..., 3] = np.clip(alpha_f * 255.0, 88, 200).astype(np.uint8)
    # Crisp subtle warm specular streak across upper visor
    spec = (v >= 0.16) & (v <= 0.22)
    arr[spec, 0] = 240
    arr[spec, 1] = 195
    arr[spec, 2] = 128
    arr[spec, 3] = 185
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


def make_flame_gradient_image() -> bpy.types.Image:
    """Blackbody vertical fire gradient: white-gold root -> saturated orange -> deep crimson ember tips."""
    w, h = 64, 256
    yy, xx = np.mgrid[:h, :w].astype(np.float32)
    # Top-down array: row 0 is v=1 (flame tip), row h-1 is v=0 (hot skull root)
    v = 1.0 - yy / max(1.0, h - 1.0)
    u = xx / max(1.0, w - 1.0)
    edge_cool = np.clip(np.abs(u - 0.5) * 1.4, 0.0, 1.0) * 0.25
    t = np.clip(v + edge_cool, 0.0, 1.0)
    # Piecewise linear stops: 0.0 white-gold -> 0.28 orange -> 0.68 deep crimson -> 1.0 ember soot
    r = np.interp(t, [0.0, 0.25, 0.65, 1.0], [1.0, 1.0, 0.78, 0.16])
    g = np.interp(t, [0.0, 0.22, 0.55, 0.85, 1.0], [0.84, 0.36, 0.04, 0.005, 0.0])
    b = np.interp(t, [0.0, 0.14, 0.40, 1.0], [0.22, 0.02, 0.0, 0.0])
    arr = np.empty((h, w, 4), dtype=np.uint8)
    arr[..., 0] = np.clip(r * 255.0, 0, 255).astype(np.uint8)
    arr[..., 1] = np.clip(g * 255.0, 0, 255).astype(np.uint8)
    arr[..., 2] = np.clip(b * 255.0, 0, 255).astype(np.uint8)
    arr[..., 3] = 255
    return np_to_packed_image("PackFlameGradTex", arr)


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
    """Sculpted curved S-twist flame wisp with vertical blackbody UVs (v=0 root -> v=1 tip)."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    rings = 12
    segs = 10
    ring_verts = []
    for r in range(rings):
        t = r / (rings - 1)
        rad = radius * ((1.0 - t) ** 1.08) * (1.0 + 0.22 * math.sin(t * math.pi))
        s_wave = math.sin(t * math.pi * 1.8) * radius * 0.34
        cx = bend_x * (t ** 1.45) + s_wave
        cy = -sweep_back * (t ** 1.25) - 0.08 * math.sin(t * math.pi * 2.1) * radius
        cz = height * (t ** 0.96)
        twist = t * 1.4 * (1.0 if bend_x >= 0.0 else -1.0)
        if r == rings - 1:
            ring_verts.append([(bm.verts.new((cx, cy, cz)), 0.5, 1.0)])
        else:
            row = []
            for s in range(segs):
                u = s / segs
                a = u * math.tau + twist
                lx = math.cos(a) * rad * 0.58
                ly = math.sin(a) * rad * 1.22
                row.append((bm.verts.new((cx + lx, cy + ly, cz)), abs(u - 0.5) * 2.0, t))
            ring_verts.append(row)
    for r in range(rings - 2):
        r0, r1 = ring_verts[r], ring_verts[r + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((r0[s][0], r0[sn][0], r1[sn][0], r1[s][0]))
            f.smooth = True
            for loop, (_v, lu, lv) in zip(f.loops, (r0[s], r0[sn], r1[sn], r1[s])):
                loop[uv_layer].uv = (lu, lv)
    tip_v, tip_u, tip_t = ring_verts[-1][0]
    pen = ring_verts[-2]
    for s in range(segs):
        sn = (s + 1) % segs
        f = bm.faces.new((pen[s][0], pen[sn][0], tip_v))
        f.smooth = True
        for loop, (_v, lu, lv) in zip(f.loops, (pen[s], pen[sn], (tip_v, tip_u, tip_t))):
            loop[uv_layer].uv = (lu, lv)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = base_loc
    obj.data.materials.append(mat)
    obj.parent = parent
    return obj


def _make_pbr_from_bpy_image(
    name: str,
    image: bpy.types.Image,
    metallic: float,
    rough_range: tuple[float, float],
    normal_strength: float = 0.85,
    emission_strength: float = 0.0,
    clearcoat: float = 0.0,
    seed: int = 19,
) -> bpy.types.Material:
    w, h = image.size[0], image.size[1]
    px = np.empty(w * h * 4, dtype=np.float32)
    image.pixels.foreach_get(px)
    base_rgba = np.flipud(px.reshape((h, w, 4))).copy()
    res = min(512, max(256, max(w, h)))
    fbm = _tileable_fbm(res, seed, (4, 8, 16, 32))
    r0, r1 = rough_range
    rough = r0 + fbm * (r1 - r0)
    metal = np.full((res, res), metallic, dtype=np.float32)
    ao = 0.88 + fbm * 0.12
    norm = height_to_normal_rgba(0.5 + fbm * 0.14, strength=2.0)
    mat = build_pbr_material(
        name,
        base_rgba,
        ao,
        rough,
        metal,
        normal_rgba=norm,
        normal_strength=normal_strength,
        clearcoat=clearcoat,
        clearcoat_rough=0.08,
    )
    if emission_strength > 0.0:
        nt = mat.node_tree
        bsdf = nt.nodes.get("Principled BSDF")
        tex_base = next(
            (n for n in nt.nodes if n.type == "TEX_IMAGE" and n.image and n.image.name.endswith("_BaseColor")),
            None,
        )
        if tex_base is not None:
            nt.links.new(tex_base.outputs["Color"], bsdf.inputs["Emission Color"])
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def build_the_pack_chopper() -> None:
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    tank_img = make_flame_tank_image()
    vest_img = make_kutte_vest_image()
    visor_img = make_visor_image()
    plate_img = make_plate_image()

    # Upgraded high-craft UV/PBR material set (tightly batched <= 34 intact visible meshes)
    mat_chrome = make_pbr_chrome_mat("PackChrome", tint_rgb=(0.94, 0.96, 1.0), brush_amp=0.05, heat_blue=False, res=512, seed=401)
    mat_exhaust = make_pbr_chrome_mat("PackHeatExhaust", tint_rgb=(0.92, 0.93, 0.97), brush_amp=0.08, heat_blue=True, res=512, seed=403)
    mat_iron = make_pbr_metal_mat("PackDarkIron", base_rgb=(0.10, 0.095, 0.12), metallic=0.78, scratch_amp=0.18, rust=0.08, res=512, seed=409)
    mat_bone = make_pbr_bone_mat("PackBoneIvory", base_albedo_path=TEX_DIR / "skull_bone_albedo.png", res=512, seed=419)
    # Clean un-patterned ivory for thin ribs, vertebrae, arms, and hands (no stretched skull PNG!)
    mat_bone_limb = make_pbr_bone_mat("PackBoneLimb", base_albedo_path=None, tint_rgb=(0.86, 0.80, 0.67), res=512, seed=423)
    mat_saddle = make_pbr_leather_mat("PackLeatherSaddle", base_rgb=(0.13, 0.085, 0.06), stitch=True, res=512, seed=421)
    mat_cavity = make_mat("PackSocketDark", (0.015, 0.012, 0.016, 1.0), metallic=0.0, roughness=0.95)
    mat_tank = _make_pbr_from_bpy_image("PackFlameTank", tank_img, metallic=0.64, rough_range=(0.14, 0.28), normal_strength=0.75, emission_strength=0.14, clearcoat=0.82, seed=431)
    mat_fender_black = make_pbr_paint_mat("PackFenderBlack", base_rgb=(0.032, 0.028, 0.038), flake_amp=0.04, roughness_range=(0.14, 0.26), metallic=0.72, panel_lines=False, wear=0.08, res=512, seed=435)
    mat_vest = _make_pbr_from_bpy_image("PackLeatherVest", vest_img, metallic=0.04, rough_range=(0.64, 0.84), normal_strength=0.95, emission_strength=0.04, clearcoat=0.0, seed=433)
    mat_plate = make_img_mat("PackLicensePlate", plate_img, metallic=0.18, roughness=0.34, emission_strength=0.35)
    mat_visor = make_img_mat(
        "SunglassesLens",
        visor_img,
        metallic=0.74,
        roughness=0.08,
        emission_strength=0.18,
        blend_alpha=0.52,
        use_img_alpha=True,
    )
    mat_eye = make_mat(
        "GlowingEyePupil",
        (1.0, 0.62, 0.06, 1.0),
        roughness=0.10,
        emission=(1.0, 0.34, 0.01, 1.0),
        emission_strength=3.6,
    )
    flame_grad_img = make_flame_gradient_image()
    mat_flame_core = make_img_mat("PackFlameCore", flame_grad_img, metallic=0.0, roughness=0.25, emission_strength=2.1)
    mat_flame_outer = make_img_mat("PackFlameOuter", flame_grad_img, metallic=0.0, roughness=0.35, emission_strength=1.45)
    mat_head = make_mat(
        "Headlight",
        (1.0, 0.94, 0.78, 1.0),
        roughness=0.08,
        emission=(1.0, 0.86, 0.54, 1.0),
        emission_strength=3.8,
    )
    mat_head_broken = make_mat("PackHeadlightBroken", (0.08, 0.07, 0.09, 1.0), metallic=0.65, roughness=0.35)
    mat_tail = make_ruby_taillight_mat("PackTailLight")
    mat_tire = make_pbr_tire_mat("PackTire", tread_style="slick", res=512, seed=443)
    mat_rim = make_pbr_chrome_mat("PackRim", tint_rgb=(0.90, 0.93, 0.98), brush_amp=0.06, res=512, seed=449)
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

    # Sculpted high-segment teardrop flame fuel tank with clean side-projected flame UVs (front -> back)
    tank = add_sphere("FlameTankBody", (0.0, 0.44, 1.58), (0.43, 0.88, 0.37), mat_tank, root, rot=(-0.22, 0.0, 0.0), segs=36, rings=24)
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

    # Twin upswept chrome shotgun exhaust pipes with port flanges, clamps, dark inner baffles & StackTipL/R
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        p_hdr = (sgn * 0.26, 0.34, 1.14)
        p_mid0 = (sgn * 0.56, -0.02, 0.66)
        p_mid1 = (sgn * 0.58, -1.68, 0.66)
        p_tip = (sgn * 0.64, -2.52, 1.24)
        add_torus(f"PipeFlange_{side}", p_hdr, 0.082, 0.022, mat_chrome, root, rot=(0.45, sgn * 0.35, 0.0), maj_segs=14, min_segs=6)
        add_tube_between(f"PipeHeader_{side}", p_hdr, p_mid0, 0.070, mat_exhaust, root, verts=16)
        add_tube_between(f"PipeMid_{side}", p_mid0, p_mid1, 0.078, mat_exhaust, root, verts=16)
        add_tube_between(f"PipeUpsweep_{side}", p_mid1, p_tip, 0.078, mat_exhaust, root, verts=16, radius_end=0.098)
        for ci, cp in enumerate(((sgn * 0.57, -0.58, 0.66), (sgn * 0.58, -1.28, 0.66))):
            add_torus(f"PipeClamp_{side}_{ci}", cp, 0.088, 0.015, mat_chrome, root, rot=(math.pi / 2, 0.0, 0.0), maj_segs=14, min_segs=6)
        up_dir = (mathutils.Vector(p_tip) - mathutils.Vector(p_mid1)).normalized()
        rim_rot = up_dir.to_track_quat("Z", "Y").to_euler()
        add_torus(f"PipeRim_{side}", p_tip, 0.090, 0.018, mat_chrome, root, rot=rim_rot, maj_segs=18, min_segs=8)
        add_cyl(f"PipeBaffle_{side}", tuple(mathutils.Vector(p_tip) - up_dir * 0.045), 0.076, 0.08, mat_cavity, root, rot=rim_rot, verts=14)
        add_empty(f"StackTip{side}", p_tip, root)

    # Rear swingarm, contoured rolled-edge bobbed rear fender above axle, low saddle, tapered sissy bar, ruby taillight & bolted plate
    for sgn in (-1.0, 1.0):
        add_tube_between(f"RearSwingLeg_{sgn}", (sgn * 0.34, -0.68, 0.64), (sgn * 0.50, -1.65, 0.64), 0.068, mat_iron, root, verts=12)
        add_box(f"FenderStrut_{sgn}", (sgn * 0.44, -1.62, 1.08), (0.045, 0.72, 0.065), mat_chrome, root, rot=(0.24, 0.0, 0.0), bevel=0.012)
    make_curved_fender("RearFender", (0.0, -1.65, 0.64), 0.685, 0.80, -68.0, 48.0, 0.048, mat_fender_black, root, segs=24)

    # Rear brake caliper & left-side drive sprocket/chain connected to engine block
    add_box("RearBrakeCaliper", (0.43, -1.42, 0.88), (0.085, 0.14, 0.15), mat_iron, root, bevel=0.018, box_uv=True)
    add_tube_between("DriveChainTop", (-0.43, -0.10, 0.86), (-0.43, -1.65, 0.84), 0.022, mat_iron, root, verts=8)
    add_tube_between("DriveChainBot", (-0.43, -0.10, 0.60), (-0.43, -1.65, 0.44), 0.022, mat_iron, root, verts=8)

    add_box("ChopperSaddle", (0.0, -0.68, 1.18), (0.66, 0.92, 0.20), mat_saddle, root, rot=(0.14, 0.0, 0.0), bevel=0.075, bevel_segs=3, box_uv=True)
    # Tapered spear-tipped sissy bar with fender gussets
    sissy_l_bot = (-0.33, -1.86, 1.04)
    sissy_r_bot = (0.33, -1.86, 1.04)
    sissy_l_top = (-0.28, -2.14, 2.74)
    sissy_r_top = (0.28, -2.14, 2.74)
    sissy_peak = (0.0, -2.20, 3.08)
    add_tube_between("SissyBarL", sissy_l_bot, sissy_l_top, 0.050, mat_chrome, root, verts=10, radius_end=0.036)
    add_tube_between("SissyBarR", sissy_r_bot, sissy_r_top, 0.050, mat_chrome, root, verts=10, radius_end=0.036)
    add_tube_between("SissyArchL", sissy_l_top, sissy_peak, 0.036, mat_chrome, root, verts=10, radius_end=0.018)
    add_tube_between("SissyArchR", sissy_r_top, sissy_peak, 0.036, mat_chrome, root, verts=10, radius_end=0.018)
    add_box("SissyCrossbar", (0.0, -1.96, 1.62), (0.64, 0.055, 0.07), mat_chrome, root, bevel=0.01)
    # Beveled chrome taillight housing + deep ruby lens mounted cleanly onto curved fender tail
    add_box("TailLightBezel", (0.0, -2.31, 1.12), (0.36, 0.14, 0.17), mat_chrome, root, rot=(0.42, 0.0, 0.0), bevel=0.025)
    add_box("TailLightHousing", (0.0, -2.36, 1.10), (0.29, 0.10, 0.12), mat_tail, root, rot=(0.42, 0.0, 0.0), bevel=0.02)
    # Opaque bolted steel backing plate directly behind RearLicensePlate
    add_box("RearPlateBacking", (0.0, -1.98, 1.62), (0.69, 0.036, 0.37), mat_iron, root, rot=(0.16, 0.0, 0.0), bevel=0.01)
    for bx in (-0.26, 0.26):
        add_cyl(f"PlateBolt_{bx}", (bx, -2.018, 1.73), 0.018, 0.025, mat_chrome, root, rot=(math.pi / 2 + 0.16, 0.0, 0.0), verts=8)
    add_textured_plane("RearLicensePlate", (0.0, -2.012, 1.62), 0.65, 0.33, mat_plate, root, rot=(math.pi / 2 + 0.16, 0.0, 0.0))

    # =========================================================================
    # 2. SKELETON RIDER: CONTOURED KUTTE VEST, 3D RIBS, VERTEBRAE, CLEAN BONE LIMBS & SCULPTED SKULL
    # =========================================================================
    # Sculpted tapered torso vest (narrow waist -> broad rounded shoulders -> open collar)
    bm_v = bmesh.new()
    v_levels = [
        (1.36, 0.30, 0.17, -0.62),
        (1.62, 0.34, 0.20, -0.59),
        (1.94, 0.42, 0.23, -0.55),
        (2.22, 0.47, 0.21, -0.52),
        (2.36, 0.32, 0.16, -0.50),
    ]
    v_rings = []
    v_segs = 18
    for lz, rx, ry, cy in v_levels:
        row = []
        for s in range(v_segs):
            a = (s / v_segs) * math.tau
            x = math.sin(a) * rx
            y = cy + math.cos(a) * ry
            # Flatten front V-opening gently so 3D ribs recess cleanly inside lapels
            if math.cos(a) > 0.35 and lz > 1.55:
                y -= 0.035 * (math.cos(a) - 0.35)
            row.append(bm_v.verts.new((x, y, lz)))
        v_rings.append(row)
    for r in range(len(v_rings) - 1):
        r0, r1 = v_rings[r], v_rings[r + 1]
        for s in range(v_segs):
            sn = (s + 1) % v_segs
            f = bm_v.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.smooth = True
    bm_v.faces.new(list(reversed(v_rings[0]))).smooth = True
    bm_v.faces.new(v_rings[-1]).smooth = True
    bmesh.ops.recalc_face_normals(bm_v, faces=bm_v.faces)
    me_v = bpy.data.meshes.new("KutteTorsoMesh")
    bm_v.to_mesh(me_v)
    bm_v.free()
    vest_obj = bpy.data.objects.new("KutteTorso", me_v)
    bpy.context.collection.objects.link(vest_obj)
    vest_obj.data.materials.append(mat_saddle)
    ensure_box_uvs(vest_obj)
    vest_obj.parent = root
    add_torus("KutteCollar", (0.0, -0.50, 2.34), 0.19, 0.038, mat_saddle, root, rot=(0.14, 0.0, 0.0), maj_segs=18, min_segs=8)
    add_textured_plane("KutteBackPatch", (0.0, -0.822, 1.94), 0.64, 0.68, mat_vest, root, rot=(math.pi / 2 + 0.06, 0.0, 0.0))
    # 3D curved bone ribcage arcs inside vest opening + sternum
    for ri in range(4):
        rz = 1.62 + ri * 0.145
        rw = 0.20 + ri * 0.022
        add_torus(f"ChestRib_{ri}", (0.0, -0.45 + ri * 0.015, rz), rw, 0.028, mat_bone_limb, root, rot=(0.12, 0.0, 0.0), maj_segs=18, min_segs=6)
    add_tube_between("Sternum", (0.0, -0.31, 1.62), (0.0, -0.30, 2.12), 0.032, mat_bone_limb, root, verts=8)
    # Articulated cervical spine vertebrae bridging torso collar into skull base
    for vi in range(5):
        vt = vi / 4.0
        vz = 2.30 + vt * 0.30
        vy = -0.48 + vt * 0.08
        add_cyl(f"NeckVertebra_{vi}", (0.0, vy, vz), 0.082 - vt * 0.01, 0.042, mat_bone_limb, root, rot=(0.14, 0.0, 0.0), verts=12)

    def rel(p: tuple[float, float, float], origin: tuple[float, float, float]) -> tuple[float, float, float]:
        return (p[0] - origin[0], p[1] - origin[1], p[2] - origin[2])

    arm_pivots: list[tuple[str, bpy.types.Object]] = []
    leg_pivots: list[tuple[str, bpy.types.Object]] = []
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        shoulder = (sgn * 0.45, -0.48, 2.22)
        elbow = (sgn * 0.68, 0.16, 2.18)
        grip = (sgn * 0.88, 0.98, 2.38)
        add_sphere(f"ShoulderBall_{side}", shoulder, (0.145, 0.135, 0.135), mat_saddle, root, segs=14, rings=10)

        arm_pivot = add_empty(f"ArmPivot{side}", shoulder, root)
        arm_pivots.append((side, arm_pivot))
        s_elbow = rel(elbow, shoulder)
        s_grip = rel(grip, shoulder)
        add_tube_between(f"UpperArm_{side}", (0.0, 0.0, 0.0), s_elbow, 0.072, mat_bone_limb, arm_pivot, verts=12, radius_end=0.060)
        add_sphere(f"ElbowBall_{side}", s_elbow, (0.078, 0.078, 0.078), mat_bone_limb, arm_pivot, segs=12, rings=8)
        # Paired radius/ulna forearm bone silhouette + wrist cuff + sculpted grasping bony hand
        add_tube_between(f"ForeArmA_{side}", (s_elbow[0] - sgn * 0.02, s_elbow[1], s_elbow[2] + 0.015), (s_grip[0], s_grip[1] - 0.04, s_grip[2] + 0.015), 0.034, mat_bone_limb, arm_pivot, verts=10, radius_end=0.028)
        add_tube_between(f"ForeArmB_{side}", (s_elbow[0] + sgn * 0.02, s_elbow[1], s_elbow[2] - 0.015), (s_grip[0], s_grip[1] - 0.04, s_grip[2] - 0.015), 0.034, mat_bone_limb, arm_pivot, verts=10, radius_end=0.028)
        add_torus(f"WristCuff_{side}", (s_grip[0] - sgn * 0.02, s_grip[1] - 0.06, s_grip[2]), 0.056, 0.018, mat_bone_limb, arm_pivot, rot=(math.pi / 2, 0.0, 0.0), maj_segs=12, min_segs=6)
        add_box(f"BonyPalm_{side}", (s_grip[0], s_grip[1], s_grip[2] + 0.02), (0.16, 0.11, 0.095), mat_bone_limb, arm_pivot, rot=(0.18, 0.0, 0.0), bevel=0.025)
        for fi, fx_off in enumerate((-0.055, -0.018, 0.018, 0.055)):
            add_torus(f"FingerWrap_{side}_{fi}", (s_grip[0] + fx_off, s_grip[1], s_grip[2]), 0.064, 0.014, mat_bone_limb, arm_pivot, rot=(0.0, math.pi / 2, 0.0), maj_segs=10, min_segs=6)
        add_empty(f"PackWeaponSocket_{side}", s_grip, arm_pivot)

        hip = (sgn * 0.30, -0.60, 1.32)
        knee = (sgn * 0.54, 0.22, 1.12)
        ankle = (sgn * 0.56, 0.72, 0.62)
        leg_pivot = add_empty(f"LegPivot{side}", hip, root)
        leg_pivots.append((side, leg_pivot))
        h_knee = rel(knee, hip)
        h_ankle = rel(ankle, hip)
        add_tube_between(f"Thigh_{side}", (0.0, 0.0, 0.0), h_knee, 0.112, mat_iron, leg_pivot, verts=12, radius_end=0.094)
        add_sphere(f"KneeCap_{side}", h_knee, (0.098, 0.098, 0.098), mat_saddle, leg_pivot, segs=12, rings=8)
        add_tube_between(f"Shin_{side}", h_knee, h_ankle, 0.090, mat_iron, leg_pivot, verts=12, radius_end=0.078)
        # Sculpted leather biker boot resting cleanly on HighwayPeg at z=0.50
        add_box(f"BootSole_{side}", rel((sgn * 0.56, 0.78, 0.525), hip), (0.20, 0.42, 0.05), mat_iron, leg_pivot, bevel=0.015)
        add_box(f"BootUpper_{side}", rel((sgn * 0.56, 0.76, 0.60), hip), (0.18, 0.36, 0.12), mat_saddle, leg_pivot, bevel=0.04)
        add_sphere(f"BootToe_{side}", rel((sgn * 0.56, 0.94, 0.575), hip), (0.095, 0.11, 0.068), mat_saddle, leg_pivot, segs=12, rings=8)
        add_tube_between(f"HighwayPeg_{side}", (sgn * 0.28, 0.72, 0.50), (sgn * 0.74, 0.72, 0.50), 0.040, mat_chrome, root, verts=10)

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

    # Seated wraparound smoked-amber visor tucked snugly against skull brow & temples (slim dark frame!)
    shades_root = add_empty("SunglassesRoot", (0.0, eye_y + 0.068, eye_z + 0.005), root)
    add_curved_visor("PackVisorLens", 0.34, 1.56, 0.18, (0.0, 0.04, 0.0), mat_visor, shades_root, segs=24, tilt_x=0.06)
    add_curved_visor("VisorBrowBar", 0.345, 1.58, 0.028, (0.0, 0.042, 0.092), mat_iron, shades_root, segs=20, tilt_x=0.06)
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        add_tube_between(f"VisorArm_{side}", (sgn * 0.24, -0.02, 0.03), (sgn * 0.32, -0.32, 0.02), 0.015, mat_iron, shades_root, verts=8)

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
    # Bullet headlamp housing facing +Y forward with deep bezel & reflector ring
    add_cone("HeadlampHousing", (0.0, -0.40, 0.88), 0.22, 0.12, 0.36, mat_chrome, wheel_pivot_fl, rot=(math.pi / 2, 0.0, 0.0), verts=20)
    add_torus("HeadlampBezel", (0.0, -0.22, 0.88), 0.205, 0.028, mat_chrome, wheel_pivot_fl, rot=(math.pi / 2, 0.0, 0.0), maj_segs=24, min_segs=10)
    add_torus("HeadlampReflector", (0.0, -0.24, 0.88), 0.155, 0.020, mat_iron, wheel_pivot_fl, rot=(math.pi / 2, 0.0, 0.0), maj_segs=20, min_segs=8)

    hl_intact = add_empty("HeadlightsIntact", (0.0, 0.0, 0.0), wheel_pivot_fl)
    add_sphere("HeadlampLensIntact", (0.0, -0.23, 0.88), (0.185, 0.055, 0.185), mat_head, hl_intact, segs=20, rings=12)

    hl_broken = add_empty("HeadlightsBroken", (0.0, 0.0, 0.0), wheel_pivot_fl)
    add_cyl("HeadlampLensBroken", (0.0, -0.21, 0.88), 0.185, 0.055, mat_head_broken, hl_broken, rot=(math.pi / 2, 0.0, 0.0), verts=14)

    # Hollow drilled front brake rotor + caliper attached to steering fork so spokes shine through
    make_brake_rotor("FrontBrakeDisc", (-0.17, 0.0, 0.0), 0.33, 0.21, 0.022, mat_chrome, wheel_pivot_fl, verts=32)
    add_box("FrontBrakeCaliper", (-0.18, -0.26, 0.14), (0.09, 0.14, 0.16), mat_iron, wheel_pivot_fl, bevel=0.018, box_uv=True)

    wheel_fl = add_empty("WheelFL", (0.0, 0.0, 0.0), wheel_pivot_fl)
    add_torus("TireFL", (0.0, 0.0, 0.0), 0.54, 0.14, mat_tire, wheel_fl, rot=(0.0, math.pi / 2, 0.0), maj_segs=40, min_segs=16)
    # Spoked 21" front wheel joined into single RimFL mesh
    rim_fl_parts = [
        add_torus("RimFL_Hoop", (0.0, 0.0, 0.0), 0.42, 0.042, mat_rim, wheel_fl, rot=(0.0, math.pi / 2, 0.0), maj_segs=28, min_segs=10),
        add_cyl("RimFL_Hub", (0.0, 0.0, 0.0), 0.105, 0.22, mat_rim, wheel_fl, rot=(0.0, math.pi / 2, 0.0), verts=16),
    ]
    for si in range(8):
        ang = (si / 8.0) * math.pi
        rim_fl_parts.append(add_cyl(f"RimFL_Spoke_{si}", (0.0, 0.0, 0.0), 0.015, 0.82, mat_rim, wheel_fl, rot=(ang, 0.0, 0.0), verts=6))
    rim_fl = join_specific_objects(rim_fl_parts, rim_fl_parts[0], wheel_fl)
    rim_fl.name = "RimFL"

    # =========================================================================
    # 4. AIRY OPEN SPOKED REAR WHEEL (WheelPivotFR -> WheelFR -> TireFR + RimFR)
    # =========================================================================
    wheel_pivot_fr = add_empty("WheelPivotFR", (0.0, -1.65, 0.64), root)
    wheel_fr = add_empty("WheelFR", (0.0, 0.0, 0.0), wheel_pivot_fr)
    add_torus("TireFR", (0.0, 0.0, 0.0), 0.44, 0.20, mat_tire, wheel_fr, rot=(0.0, math.pi / 2, 0.0), maj_segs=40, min_segs=16)
    rim_fr_parts = [
        add_torus("RimFR_LipL", (-0.18, 0.0, 0.0), 0.31, 0.040, mat_rim, wheel_fr, rot=(0.0, math.pi / 2, 0.0), maj_segs=28, min_segs=10),
        add_torus("RimFR_LipR", (0.18, 0.0, 0.0), 0.31, 0.040, mat_rim, wheel_fr, rot=(0.0, math.pi / 2, 0.0), maj_segs=28, min_segs=10),
        add_cyl("RimFR_Hub", (0.0, 0.0, 0.0), 0.072, 0.38, mat_rim, wheel_fr, rot=(0.0, math.pi / 2, 0.0), verts=16),
        make_brake_rotor("RearBrakeRotor", (0.36, 0.0, 0.0), 0.25, 0.20, 0.018, mat_rim, wheel_fr, verts=28),
        make_brake_rotor("RearSprocket", (-0.37, 0.0, 0.0), 0.19, 0.135, 0.020, mat_rim, wheel_fr, verts=24),
    ]
    for si in range(6):
        ang = (si / 6.0) * math.pi
        rim_fr_parts.append(add_cyl(f"RimFR_Spoke_{si}", (0.0, 0.0, 0.0), 0.015, 0.60, mat_rim, wheel_fr, rot=(ang, 0.0, 0.0), verts=6))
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

    # Canonical Hog Rash bike anchors (empty nodes, zero draw calls)
    add_hog_rash_anchors(
        root=root,
        wheel_pivot_fl=wheel_pivot_fl,
        seat_loc=(0.0, -0.68, 1.28),
        grip_l_local=(-0.88, -1.04, 1.70),
        grip_r_local=(0.88, -1.04, 1.70),
        footpeg_l_loc=(-0.58, 0.72, 0.50),
        footpeg_r_loc=(0.58, 0.72, 0.50),
        holster_l_loc=(-0.42, -1.36, 1.32),
        holster_r_loc=(0.42, -1.36, 1.32),
        exhaust_l_loc=(-0.64, -2.52, 1.24),
        exhaust_r_loc=(0.64, -2.52, 1.24),
    )

    # Join static & sub-rig children by material to hit strict <= 34 intact / <= 38 damaged budget
    join_children_by_material(root, prefix="Pack_")
    for side, ap in arm_pivots:
        join_children_by_material(ap, prefix=f"PackArm{side}_")
    for side, lp in leg_pivots:
        join_children_by_material(lp, prefix=f"PackLeg{side}_")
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
    size_b = export_optimized_glb(glb_path, use_draco=True, image_quality=85)
    print(f"Exported {glb_path} ({size_b / 1024:.1f} KB, meshes={total_meshes})")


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
    render_turntable_sheet(
        OUT_DIR / "the_pack_chopper.glb",
        PREVIEW_DIR / "phase3_lookdev_the_pack.png",
        samples=20,
        distance_scale=1.06,
    )


if __name__ == "__main__":
    main()
