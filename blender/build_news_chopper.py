#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for CH.04 broadcast news helicopter -> news_chopper.glb.

Coordinate convention:
- Built in Blender with +Y = Forward, +Z = Up, +X = Right, skids grounded at Z = 0.0.
- glTF export (export_yup=True) maps Blender (X, Y, Z) -> Three.js (X, Z, -Y),
  so in Three.js the exported model faces -Z (matching NewsChopper.ts & PlanetMath.surfaceBasis),
  +Y up, ground at Y = 0.

Budgets:
- < 500 KB GLB, <= 10 meshes.
- Named animated parts: GimbalPivot, MainRotor, TailRotor, NavBeacon.
"""
import math
import os
import tempfile
from pathlib import Path
import numpy as np
import bpy
import mathutils

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public/assets/models"
PREVIEW_DIR = Path(os.environ.get("PREVIEW_DIR", tempfile.gettempdir()))

FONT_5X7 = {
    "C": ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "V": ["10001", "10001", "10001", "10001", "01010", "01010", "00100"],
    "W": ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
    "0": ["01110", "10011", "10101", "10101", "11001", "10001", "01110"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
    ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def draw_text(canvas: np.ndarray, text: str, x0: int, y0: int, scale: int, color: tuple[int, int, int, int], gap: int = 1) -> None:
    h, w, _ = canvas.shape
    cx = x0
    for ch in text:
        glyph = FONT_5X7.get(ch.upper(), FONT_5X7[" "])
        for gy, row in enumerate(glyph):
            for gx, bit in enumerate(row):
                if bit == "1":
                    py0 = max(0, y0 + gy * scale)
                    py1 = min(h, y0 + (gy + 1) * scale)
                    px0 = max(0, cx + gx * scale)
                    px1 = min(w, cx + (gx + 1) * scale)
                    if py0 < py1 and px0 < px1:
                        canvas[py0:py1, px0:px1] = color
        cx += (5 + gap) * scale


def make_chopper_decal_image(name: str = "Ch04DecalTex") -> bpy.types.Image:
    w, h = 512, 256
    arr = np.zeros((h, w, 4), dtype=np.uint8)
    # Crisp cream background matching ChopperCream
    arr[:, :] = (244, 240, 226, 255)
    # Hard dark ink border
    ink = (18, 22, 30, 255)
    arr[:12, :] = ink
    arr[-12:, :] = ink
    arr[:, :12] = ink
    arr[:, -12:] = ink
    # Red broadcast header banner
    red = (217, 30, 38, 255)
    arr[16:84, 16:-16] = red
    # Bottom black racing trim stripe
    arr[218:240, 16:-16] = ink

    hdr = "NEWS LIVE"
    hdr_s = 6
    hdr_w = len(hdr) * 6 * hdr_s - hdr_s
    draw_text(arr, hdr, (w - hdr_w) // 2, 29, hdr_s, (248, 245, 236, 255), gap=1)

    main_txt = "CH.04"
    main_s = 16
    main_w = len(main_txt) * 6 * main_s - main_s
    draw_text(arr, main_txt, (w - main_w) // 2 + 5, 99 + 5, main_s, red, gap=1)
    draw_text(arr, main_txt, (w - main_w) // 2, 99, main_s, ink, gap=1)

    img = bpy.data.images.new(name, width=w, height=h, alpha=False)
    flipped = np.flipud(arr).astype(np.float32) / 255.0
    img.pixels.foreach_set(flipped.ravel())
    img.pack()
    return img


def make_mat(
    name: str,
    color: tuple[float, float, float, float],
    metallic: float = 0.0,
    roughness: float = 0.5,
    emission: tuple[float, float, float, float] | None = None,
    emission_strength: float = 0.0,
    image: bpy.types.Image | None = None,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission is not None and emission_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if image is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def normalize_uv(obj) -> None:
    if obj.type == "MESH" and obj.data.uv_layers:
        obj.data.uv_layers[0].name = "UVMap"


def add_box(name: str, loc, scale, mat, parent=None, rot=(0.0, 0.0, 0.0), bevel: float = 0.0, bevel_segs: int = 1):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0.0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = bevel_segs
        bpy.ops.object.modifier_apply(modifier=mod.name)
    normalize_uv(obj)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def add_sphere(name: str, loc, scale, mat, parent=None, rot=(0.0, 0.0, 0.0), segs: int = 20, rings: int = 14):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for p in obj.data.polygons:
        p.use_smooth = True
    normalize_uv(obj)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def add_cyl(name: str, loc, radius: float, depth: float, mat, parent=None, rot=(0.0, 0.0, 0.0), verts: int = 14):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    for p in obj.data.polygons:
        p.use_smooth = True
    normalize_uv(obj)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def add_cone(name: str, loc, r1: float, r2: float, depth: float, mat, parent=None, rot=(0.0, 0.0, 0.0), verts: int = 12):
    bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r1, radius2=r2, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    for p in obj.data.polygons:
        p.use_smooth = True
    normalize_uv(obj)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def add_textured_plane(name: str, loc, width: float, height: float, mat, parent=None, rot=(0.0, 0.0, 0.0)):
    bpy.ops.mesh.primitive_plane_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (width, height, 1.0)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    normalize_uv(obj)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def add_empty(name: str, loc, parent=None):
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=loc)
    obj = bpy.context.active_object
    obj.name = name
    if parent is not None:
        obj.parent = parent
    return obj


def join_objects(objs: list[bpy.types.Object], name: str, parent) -> bpy.types.Object:
    for o in objs:
        if not o.data.uv_layers:
            o.data.uv_layers.new(name="UVMap")
        else:
            o.data.uv_layers[0].name = "UVMap"
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    joined.data.name = f"{name}Mesh"
    joined.parent = parent
    bpy.ops.object.select_all(action="DESELECT")
    return joined


def join_children_by_material(parent, name_by_mat: dict[str, str]) -> list[bpy.types.Object]:
    groups: dict[bpy.types.Material, list[bpy.types.Object]] = {}
    for obj in list(parent.children):
        if obj.type != "MESH" or not obj.data.materials:
            continue
        groups.setdefault(obj.data.materials[0], []).append(obj)

    results = []
    for mat, objs in groups.items():
        if not objs:
            continue
        target_name = name_by_mat.get(mat.name, mat.name)
        results.append(join_objects(objs, target_name, parent))
    return results


def build_news_chopper() -> None:
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    decal_img = make_chopper_decal_image()

    # Crisp broadcast CH.04 cream / red / black stylized-PBR livery
    mat_cream = make_mat("ChopperCream", (0.94, 0.91, 0.84, 1.0), metallic=0.18, roughness=0.28)
    mat_red = make_mat("ChopperRed", (0.76, 0.05, 0.07, 1.0), metallic=0.20, roughness=0.28)
    mat_black = make_mat("ChopperBlack", (0.09, 0.11, 0.14, 1.0), metallic=0.62, roughness=0.40)
    mat_glass = make_mat("ChopperGlass", (0.03, 0.10, 0.17, 1.0), metallic=0.88, roughness=0.06, emission=(0.02, 0.08, 0.13, 1.0), emission_strength=0.40)
    mat_decal = make_mat("ChopperDecal", (1.0, 1.0, 1.0, 1.0), metallic=0.12, roughness=0.34, image=decal_img)
    mat_rotor = make_mat("ChopperRotorDark", (0.07, 0.08, 0.10, 1.0), metallic=0.48, roughness=0.38)
    mat_lens = make_mat("ChopperSearchLens", (1.0, 0.96, 0.84, 1.0), emission=(1.0, 0.95, 0.80, 1.0), emission_strength=6.5)
    mat_beacon = make_mat("NavBeaconMat", (0.96, 0.06, 0.08, 1.0), emission=(1.0, 0.08, 0.10, 1.0), emission_strength=7.0)

    root = add_empty("NewsChopperRoot", (0.0, 0.0, 0.0))

    # --- 1. SCULPTED FUSELAGE, COWLING & TAIL BOOM (~7.2m length: Y=+2.35 nose to Y=-4.85 fin) ---
    add_sphere("FuselagePod", (0.0, 0.05, 1.38), (0.98, 1.98, 0.88), mat_cream, root, segs=22, rings=14)
    add_sphere("FuselageNose", (0.0, 1.32, 1.20), (0.80, 1.04, 0.60), mat_cream, root, segs=20, rings=12)
    add_box("FuselageFlatBelly", (0.0, 0.12, 0.66), (1.36, 2.38, 0.30), mat_cream, root, bevel=0.10)
    # Sculpted turbine doghouse fairing on roof
    add_cyl("TurbineCowl", (0.0, -0.26, 2.08), 0.56, 2.15, mat_cream, root, rot=(math.pi / 2, 0.0, 0.0), verts=14)
    add_sphere("TurbineFrontCap", (0.0, 0.78, 2.06), (0.52, 0.44, 0.44), mat_cream, root, segs=14, rings=10)
    add_cone("TurbineRearTaper", (0.0, -1.62, 2.02), 0.52, 0.24, 0.84, mat_cream, root, rot=(math.pi / 2, 0.0, 0.0), verts=14)
    # Tapered tail boom + swept vertical stabilizer fin + small lower ventral fin
    add_cone("TailBoom", (0.0, -2.86, 1.66), 0.48, 0.19, 3.36, mat_cream, root, rot=(math.pi / 2 - 0.07, 0.0, 0.0), verts=14)
    add_box("TailFin", (0.0, -4.46, 2.06), (0.18, 0.86, 1.34), mat_cream, root, rot=(0.34, 0.0, 0.0), bevel=0.04)
    add_box("VentralFin", (0.0, -4.34, 1.18), (0.12, 0.58, 0.56), mat_cream, root, rot=(-0.38, 0.0, 0.0), bevel=0.025)

    # --- 2. RED BROADCAST LIVERY STRIPES, HORIZONTAL STABILIZER & FIN CAP ---
    for sgn in (-1.0, 1.0):
        add_box(f"SideStripe_{sgn}", (sgn * 0.92, 0.08, 0.96), (0.14, 2.38, 0.18), mat_red, root, rot=(-0.03, 0.0, 0.0), bevel=0.03)
        add_box(f"TailWinglet_{sgn}", (sgn * 1.14, -3.76, 1.78), (0.08, 0.44, 0.46), mat_red, root, bevel=0.015)
        add_box(f"BoomStripe_{sgn}", (sgn * 0.28, -2.62, 1.64), (0.12, 2.38, 0.16), mat_red, root, rot=(-0.07, 0.0, 0.0), bevel=0.02)
    add_box("HorizStabilizer", (0.0, -3.72, 1.72), (2.26, 0.48, 0.09), mat_red, root, bevel=0.02)
    add_box("TailFinCap", (0.0, -4.64, 2.66), (0.21, 0.78, 0.28), mat_red, root, rot=(0.34, 0.0, 0.0), bevel=0.03)
    add_box("CowlingAccent", (0.0, -0.32, 2.58), (0.46, 1.34, 0.12), mat_red, root, bevel=0.03)

    # --- 3. LANDING SKIDS (bottoms strictly grounded at Z = 0.00!), STRUTS, EXHAUSTS & MAST ---
    for sgn in (-1.0, 1.0):
        add_cyl(f"SkidTube_{sgn}", (sgn * 1.02, 0.06, 0.085), 0.085, 3.62, mat_black, root, rot=(math.pi / 2, 0.0, 0.0), verts=10)
        add_cyl(f"SkidTip_{sgn}", (sgn * 1.02, 2.02, 0.24), 0.075, 0.56, mat_black, root, rot=(math.pi / 2 + 0.62, 0.0, 0.0), verts=10)
        add_box(f"SkidStep_{sgn}", (sgn * 1.08, 0.22, 0.28), (0.16, 1.48, 0.05), mat_black, root, bevel=0.01)
        for sy in (-0.82, 0.88):
            add_cyl(f"SkidStrut_{sgn}_{sy}", (sgn * 0.82, sy, 0.44), 0.058, 0.88, mat_black, root, rot=(0.0, -sgn * 0.42, 0.0), verts=8)
        # Twin turbine exhaust nozzles
        add_cyl(f"Exhaust_{sgn}", (sgn * 0.34, -1.26, 2.18), 0.15, 0.46, mat_black, root, rot=(math.pi / 2 - 0.12, 0.0, sgn * 0.18), verts=10)
        # Skid rear cap
        add_sphere(f"SkidCap_{sgn}", (sgn * 1.02, -1.75, 0.085), (0.09, 0.09, 0.09), mat_black, root, segs=8, rings=6)

    # Rotor mast collar + tail gearbox + stinger bumper + chin gimbal mount
    add_cyl("RotorMast", (0.0, 0.08, 2.52), 0.16, 0.52, mat_black, root, verts=10)
    add_cyl("MastCollar", (0.0, 0.08, 2.40), 0.24, 0.14, mat_black, root, verts=10)
    add_cyl("TailGearbox", (0.12, -4.45, 2.08), 0.16, 0.26, mat_black, root, rot=(0.0, math.pi / 2, 0.0), verts=10)
    add_cyl("TailStinger", (0.0, -4.34, 0.80), 0.045, 0.72, mat_black, root, rot=(-0.48, 0.0, 0.0), verts=8)
    add_box("GimbalMount", (0.0, 1.88, 0.74), (0.28, 0.32, 0.24), mat_black, root, bevel=0.02)
    add_cyl("BellyAntenna", (0.0, -1.22, 0.56), 0.022, 0.34, mat_black, root, rot=(-0.22, 0.0, 0.0), verts=6)

    # --- 4. WRAP-AROUND TINTED COCKPIT CANOPY (cleanly proud of nose hull, zero z-fighting!) ---
    add_sphere("MainCanopy", (0.0, 1.50, 1.44), (0.86, 1.04, 0.66), mat_glass, root, rot=(-0.22, 0.0, 0.0), segs=22, rings=14)
    for sgn in (-1.0, 1.0):
        add_box(f"SideDoorGlass_{sgn}", (sgn * 0.92, 0.78, 1.54), (0.12, 0.62, 0.40), mat_glass, root, bevel=0.03)
    add_box("ChinGlass", (0.0, 2.02, 0.94), (0.72, 0.34, 0.18), mat_glass, root, rot=(0.45, 0.0, 0.0), bevel=0.03)

    # --- 5. CRISP PACKED "CH.04 / NEWS LIVE" BROADCAST LIVERY DECALS (clear of red stripe & door glass!) ---
    add_textured_plane("Ch04DecalL", (-1.015, -0.34, 1.52), 1.36, 0.68, mat_decal, root, rot=(math.pi / 2, 0.0, -math.pi / 2))
    add_textured_plane("Ch04DecalR", (1.015, -0.34, 1.52), 1.36, 0.68, mat_decal, root, rot=(math.pi / 2, 0.0, math.pi / 2))

    # Join static fuselage groups (5 meshes)
    join_children_by_material(
        root,
        name_by_mat={
            "ChopperCream": "ChopperHull",
            "ChopperRed": "ChopperLiveryRed",
            "ChopperBlack": "ChopperTrimBlack",
            "ChopperGlass": "ChopperCanopy",
            "ChopperDecal": "ChopperDecal",
        },
    )

    # --- 6. ANIMATED NOSE CAMERA TURRET: GimbalPivot (centered at turret ball, facing down-forward!) ---
    gimbal_pivot = add_empty("GimbalPivot", (0.0, 1.98, 0.56), root)
    g_ball = add_sphere("GimbalHousing", (0.0, 0.0, 0.0), (0.31, 0.31, 0.29), mat_black, gimbal_pivot, segs=14, rings=10)
    g_barrel = add_cyl("GimbalBarrel", (0.0, 0.24, -0.10), 0.17, 0.32, mat_black, gimbal_pivot, rot=(-math.pi / 2 - 0.44, 0.0, 0.0), verts=12)
    g_hood = add_cyl("GimbalHood", (0.0, 0.36, -0.16), 0.185, 0.07, mat_black, gimbal_pivot, rot=(-math.pi / 2 - 0.44, 0.0, 0.0), verts=12)
    join_objects([g_ball, g_barrel, g_hood], "GimbalTurret", gimbal_pivot)
    add_cyl("GimbalLensGlass", (0.0, 0.39, -0.175), 0.14, 0.04, mat_lens, gimbal_pivot, rot=(-math.pi / 2 - 0.44, 0.0, 0.0), verts=12)
    # 5 hull + 2 gimbal + MainRotor + TailRotor + NavBeacon = exact 10 meshes!

    # --- 7. ANIMATED 4-BLADE MAIN ROTOR: MainRotor (origin centered strictly at rotor mast top!) ---
    main_rotor_parts = []
    main_rotor_parts.append(add_cyl("MainRotorHub", (0.0, 0.08, 2.74), 0.28, 0.22, mat_rotor, verts=12))
    main_rotor_parts.append(add_sphere("MainRotorCap", (0.0, 0.08, 2.86), (0.20, 0.20, 0.10), mat_rotor, segs=12, rings=6))
    for i in range(4):
        ang = i * (math.pi / 2.0)
        bx = -math.sin(ang) * 2.15
        by = 0.08 + math.cos(ang) * 2.15
        main_rotor_parts.append(add_box(f"MainBlade_{i}", (bx, by, 2.76), (0.26, 4.10, 0.045), mat_rotor, rot=(0.0, 0.0, ang), bevel=0.01))
    main_rotor = join_objects(main_rotor_parts, "MainRotor", root)
    # Shift object origin to exact rotor mast center (0.0, 0.08, 2.74)
    bpy.context.scene.cursor.location = (0.0, 0.08, 2.74)
    bpy.ops.object.select_all(action="DESELECT")
    main_rotor.select_set(True)
    bpy.context.view_layer.objects.active = main_rotor
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
    bpy.ops.object.select_all(action="DESELECT")

    # --- 8. ANIMATED 2-BLADE TAIL ROTOR: TailRotor (origin centered strictly at tail shaft!) ---
    tail_rotor_parts = []
    tail_rotor_parts.append(add_cyl("TailRotorHub", (0.24, -4.45, 2.08), 0.11, 0.14, mat_rotor, rot=(0.0, math.pi / 2, 0.0), verts=10))
    for i in range(2):
        ang = i * (math.pi / 2.0)
        tail_rotor_parts.append(add_box(f"TailBlade_{i}", (0.27, -4.45, 2.08), (0.04, 0.15, 1.38), mat_rotor, rot=(ang, 0.0, 0.0), bevel=0.008))
    tail_rotor = join_objects(tail_rotor_parts, "TailRotor", root)
    bpy.context.scene.cursor.location = (0.24, -4.45, 2.08)
    bpy.ops.object.select_all(action="DESELECT")
    tail_rotor.select_set(True)
    bpy.context.view_layer.objects.active = tail_rotor
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
    bpy.ops.object.select_all(action="DESELECT")

    # --- 9. PULSING NAV BEACONS: NavBeacon (tail fin peak + belly beacon) ---
    b_tail = add_sphere("BeaconTail", (0.0, -4.74, 2.86), (0.14, 0.14, 0.14), mat_beacon, segs=10, rings=8)
    b_belly = add_sphere("BeaconBelly", (0.0, -0.52, 0.56), (0.10, 0.10, 0.10), mat_beacon, segs=10, rings=8)
    nav_beacon = join_objects([b_tail, b_belly], "NavBeacon", root)
    bpy.context.scene.cursor.location = (0.0, -4.74, 2.86)
    bpy.ops.object.select_all(action="DESELECT")
    nav_beacon.select_set(True)
    bpy.context.view_layer.objects.active = nav_beacon
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
    bpy.ops.object.select_all(action="DESELECT")

    total_meshes = sum(1 for o in bpy.data.objects if o.type == "MESH")
    glb_path = OUT_DIR / "news_chopper.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
    )
    print(f"Exported {glb_path} ({glb_path.stat().st_size / 1024:.1f} KB, meshes={total_meshes})")


def render_lookdev() -> None:
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    clear_scene()
    scene = bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=str(OUT_DIR / "news_chopper.glb"))

    # Give rotors a slight mid-spin angle to verify clean origin centering!
    mr = bpy.data.objects.get("MainRotor")
    if mr is not None:
        mr.rotation_mode = "XYZ"
        mr.rotation_euler = (0.0, 0.0, 0.42)
    tr = bpy.data.objects.get("TailRotor")
    if tr is not None:
        tr.rotation_mode = "XYZ"
        tr.rotation_euler = (0.55, 0.0, 0.0)

    mat_floor = make_mat("Helipad", (0.16, 0.17, 0.20, 1.0), metallic=0.05, roughness=0.45)
    add_box("Ground", (0.0, -1.0, -0.05), (36.0, 36.0, 0.1), mat_floor)

    world = bpy.data.worlds.new("LookdevWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.48, 0.56, 0.68, 1.0)
    bg.inputs[1].default_value = 1.35

    bpy.ops.object.light_add(type="SUN", location=(8.0, 10.0, 12.0), rotation=(0.72, 0.25, -2.4))
    bpy.context.active_object.data.energy = 3.5

    bpy.ops.object.camera_add(location=(6.6, 5.4, 3.0))
    cam = bpy.context.active_object
    scene.camera = cam
    cam.rotation_euler = (mathutils.Vector((0.0, -0.9, 1.35)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 34.0

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 28
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 640
    out_34 = PREVIEW_DIR / "lookdev_news_chopper_34.png"
    scene.render.filepath = str(out_34)
    bpy.ops.render.render(write_still=True)

    cam.location = mathutils.Vector((-10.2, -1.2, 2.2))
    cam.rotation_euler = (mathutils.Vector((0.0, -1.2, 1.35)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    out_side = PREVIEW_DIR / "lookdev_news_chopper_side.png"
    scene.render.filepath = str(out_side)
    bpy.ops.render.render(write_still=True)
    print("Rendered news chopper lookdev:", out_34, out_side)


def main() -> None:
    build_news_chopper()
    render_lookdev()


if __name__ == "__main__":
    main()
