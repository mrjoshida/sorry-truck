#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for armored tactical SWAT van -> swat_van.glb.

Coordinate convention:
- Built in Blender with +Y = Forward, +Z = Up, +X = Right, ground at Z = 0.0.
- glTF export (export_yup=True) maps Blender (X, Y, Z) -> Three.js (X, Z, -Y),
  so in Three.js the exported model faces -Z (matching police_suv.glb & PlanetMath.surfaceBasis),
  +Y up, ground at Y = 0.

Budgets:
- < 600 KB GLB, <= 10 meshes.
- Hull shadow mesh names: BodyFront, BodyMid.
- Strobe emissive materials: LightRed, LightBlue.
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
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "C": ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    "W": ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
    "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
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


def make_swat_decal_image(name: str = "SwatDecalTex") -> bpy.types.Image:
    w, h = 512, 256
    arr = np.zeros((h, w, 4), dtype=np.uint8)
    # Matte tactical charcoal-navy armor plate base
    arr[:, :] = (20, 26, 36, 255)
    # Outer beveled border line
    arr[:8, :] = (52, 62, 78, 255)
    arr[-8:, :] = (52, 62, 78, 255)
    arr[:, :8] = (52, 62, 78, 255)
    arr[:, -8:] = (52, 62, 78, 255)
    # Tactical gold/amber stripe + dark header strip
    arr[20:64, 16:-16] = (14, 18, 26, 255)
    arr[66:78, 16:-16] = (232, 168, 28, 255)
    arr[198:212, 16:-16] = (232, 168, 28, 255)
    # Corner rivets
    for ry in (18, h - 22):
        for rx in (18, w - 22):
            arr[ry : ry + 6, rx : rx + 6] = (120, 130, 145, 255)

    # Header: "COUNTY TACTICAL"
    hdr = "COUNTY TACTICAL"
    hdr_w = len(hdr) * 6 * 4 - 4
    draw_text(arr, hdr, (w - hdr_w) // 2, 28, 4, (236, 240, 246, 255), gap=1)

    # Main stencil: "SWAT" (crisp wide margins on 512px canvas!)
    main_txt = "SWAT"
    main_scale = 16
    main_w = len(main_txt) * 6 * main_scale - main_scale
    draw_text(arr, main_txt, (w - main_w) // 2 + 5, 88 + 5, main_scale, (6, 8, 12, 255), gap=1)
    draw_text(arr, main_txt, (w - main_w) // 2, 88, main_scale, (244, 246, 250, 255), gap=1)

    # Bottom unit tag + subtle tactical amber hazard chevrons
    tag = "UNIT 04"
    tag_w = len(tag) * 6 * 3 - 3
    draw_text(arr, tag, (w - tag_w) // 2, 220, 3, (232, 236, 244, 255), gap=1)
    for x in range(16, w - 16, 28):
        arr[200:210, x : min(w - 16, x + 14)] = (242, 184, 30, 255)
        arr[200:210, min(w - 16, x + 14) : min(w - 16, x + 28)] = (24, 28, 36, 255)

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


def add_cyl(name: str, loc, radius: float, depth: float, mat, parent=None, rot=(0.0, 0.0, 0.0), verts: int = 18):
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


def add_torus(name: str, loc, major: float, minor: float, mat, parent=None, rot=(0.0, 0.0, 0.0), maj_segs: int = 16, min_segs: int = 8):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major,
        minor_radius=minor,
        major_segments=maj_segs,
        minor_segments=min_segs,
        location=loc,
        rotation=rot,
    )
    obj = bpy.context.active_object
    obj.name = name
    for p in obj.data.polygons:
        p.use_smooth = True
    normalize_uv(obj)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def add_wedge(name: str, loc, size_xyz, mat, parent=None, rot=(0.0, 0.0, 0.0), tip_ratio: float = 0.0):
    """Build a crisp angled V-ram plow wing wedge pointing forward (+Y)."""
    w, d, h = size_xyz
    mesh = bpy.data.meshes.new(name + "Mesh")
    # Classic triangular armored plow prism centered at loc
    verts = [
        (-w / 2, -d / 2, -h / 2),
        (w / 2, -d / 2, -h / 2),
        (tip_ratio * w / 2, d / 2, -h / 2),
        (-w / 2, -d / 2, h / 2),
        (w / 2, -d / 2, h / 2),
        (tip_ratio * w / 2, d / 2, h / 2),
    ]
    faces = [
        (0, 2, 1),
        (3, 4, 5),
        (0, 1, 4, 3),
        (1, 2, 5, 4),
        (2, 0, 3, 5),
    ]
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    obj.select_set(False)
    mesh.uv_layers.new(name="UVMap")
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
        for o in objs:
            if not o.data.uv_layers:
                o.data.uv_layers.new(name="UVMap")
            else:
                o.data.uv_layers[0].name = "UVMap"
        bpy.ops.object.select_all(action="DESELECT")
        if len(objs) > 1:
            for o in objs:
                o.select_set(True)
            bpy.context.view_layer.objects.active = objs[0]
            bpy.ops.object.join()
            joined = bpy.context.view_layer.objects.active
        else:
            joined = objs[0]
        joined.parent = parent
        joined.name = name_by_mat.get(mat.name, mat.name)
        joined.data.name = f"{joined.name}Mesh"
        results.append(joined)
    bpy.ops.object.select_all(action="DESELECT")
    return results


def build_swat_van() -> None:
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    decal_img = make_swat_decal_image()

    # Tactical matte charcoal & cool slate-navy armor palette
    mat_armor = make_mat("SwatArmor", (0.042, 0.052, 0.075, 1.0), metallic=0.34, roughness=0.54)
    mat_trim = make_mat("SwatNavyTrim", (0.088, 0.122, 0.184, 1.0), metallic=0.44, roughness=0.38)
    mat_steel = make_mat("HeavySteel", (0.20, 0.22, 0.26, 1.0), metallic=0.90, roughness=0.28)
    mat_glass = make_mat("DarkGlass", (0.018, 0.040, 0.074, 1.0), metallic=0.82, roughness=0.04)
    mat_decal = make_mat("SwatDecal", (1.0, 1.0, 1.0, 1.0), metallic=0.16, roughness=0.46, image=decal_img)
    mat_tire = make_mat("TireRubber", (0.035, 0.035, 0.040, 1.0), metallic=0.04, roughness=0.88)
    mat_rim = make_mat("WheelSteel", (0.44, 0.47, 0.52, 1.0), metallic=0.88, roughness=0.28)
    mat_head = make_mat("SwatHeadlight", (1.0, 0.96, 0.88, 1.0), emission=(1.0, 0.95, 0.85, 1.0), emission_strength=4.8)
    mat_red = make_mat("LightRed", (0.95, 0.02, 0.03, 1.0), emission=(1.0, 0.03, 0.03, 1.0), emission_strength=6.8)
    mat_blue = make_mat("LightBlue", (0.03, 0.22, 1.0, 1.0), emission=(0.04, 0.28, 1.0, 1.0), emission_strength=6.8)

    root = add_empty("SwatVanRoot", (0.0, 0.0, 0.0))

    # --- 1. CORE ARMORED HULL (BodyFront = SwatArmor, ~2.38m W x 2.55m H x 6.0m L) ---
    add_box("ChassisUndercarriage", (0.0, -0.05, 0.56), (1.82, 5.18, 0.36), mat_armor, root, bevel=0.04)
    add_box("ArmoredNose", (0.0, 1.72, 1.02), (2.22, 1.62, 0.86), mat_armor, root, bevel=0.08)
    add_box("HoodSlope", (0.0, 1.78, 1.48), (2.06, 1.38, 0.28), mat_armor, root, rot=(-0.20, 0.0, 0.0), bevel=0.06)
    add_box("MainBody", (0.0, -0.78, 1.48), (2.32, 3.84, 1.76), mat_armor, root, bevel=0.09)
    add_box("CabSlope", (0.0, 1.06, 1.94), (2.18, 0.72, 0.78), mat_armor, root, rot=(0.40, 0.0, 0.0), bevel=0.07)
    add_box("RoofDeck", (0.0, -0.68, 2.38), (2.10, 3.68, 0.14), mat_armor, root, bevel=0.04)
    # Rear armor door seams & side step rocker rails
    for sgn in (-1.0, 1.0):
        add_box(f"RockerSkirt_{sgn}", (sgn * 1.15, 0.06, 0.54), (0.14, 2.48, 0.22), mat_armor, root, bevel=0.03)
        add_box(f"MirrorArm_{sgn}", (sgn * 1.24, 1.18, 1.66), (0.28, 0.08, 0.08), mat_armor, root, bevel=0.01)
        add_box(f"MirrorHead_{sgn}", (sgn * 1.36, 1.14, 1.68), (0.10, 0.18, 0.36), mat_armor, root, bevel=0.02)

    # Flared angular armored wheel arches (front Y=+1.82, rear Y=-1.68)
    for wx, wy in ((-1.14, 1.82), (1.14, 1.82), (-1.14, -1.68), (1.14, -1.68)):
        sgn = -1.0 if wx < 0 else 1.0
        for seg in range(5):
            ang = -1.08 + seg * 0.54
            ay = wy + math.sin(ang) * 0.61
            az = 0.50 + math.cos(ang) * 0.61
            add_box(
                f"SwatArch_{wx}_{wy}_{seg}",
                (sgn * 1.18, ay, az),
                (0.24, 0.34, 0.14),
                mat_armor,
                root,
                rot=(-ang, 0.0, 0.0),
                bevel=0.025,
            )

    # --- 2. TACTICAL SLATE-NAVY ARMOR PLATING & TURRET (BodyMid = SwatNavyTrim) ---
    for sgn in (-1.0, 1.0):
        add_box(f"SideArmorUpper_{sgn}", (sgn * 1.19, -0.82, 1.92), (0.08, 3.24, 0.42), mat_trim, root, bevel=0.02)
        add_box(f"SideArmorLower_{sgn}", (sgn * 1.19, -0.20, 0.96), (0.09, 2.02, 0.46), mat_trim, root, bevel=0.02)
        add_box(f"CabDoorPlate_{sgn}", (sgn * 1.18, 0.72, 1.40), (0.08, 0.94, 0.88), mat_trim, root, bevel=0.02)
        add_box(f"ArchTrimTop_{sgn}_F", (sgn * 1.24, 1.82, 1.12), (0.14, 0.68, 0.08), mat_trim, root, bevel=0.015)
        add_box(f"ArchTrimTop_{sgn}_R", (sgn * 1.24, -1.68, 1.12), (0.14, 0.68, 0.08), mat_trim, root, bevel=0.015)
        add_box(f"RoofGrabRail_{sgn}", (sgn * 0.96, -0.82, 2.49), (0.08, 2.90, 0.07), mat_trim, root, bevel=0.015)
    # Hood armor plate + cowl vent
    add_box("HoodArmorPlate", (0.0, 1.76, 1.60), (1.42, 0.96, 0.10), mat_trim, root, rot=(-0.20, 0.0, 0.0), bevel=0.025)
    # Roof turret hatch cupola + directional shield flaps
    add_cyl("TurretRing", (0.0, -0.58, 2.48), 0.56, 0.18, mat_trim, root, verts=16)
    add_box("TurretHatchOpen", (0.0, -1.04, 2.66), (0.76, 0.62, 0.07), mat_trim, root, rot=(0.55, 0.0, 0.0), bevel=0.015)
    add_box("TurretShieldF", (0.0, -0.04, 2.62), (0.78, 0.08, 0.24), mat_trim, root, rot=(-0.24, 0.0, 0.0), bevel=0.015)
    add_box("RoofACPod", (0.0, -1.96, 2.50), (1.28, 0.88, 0.22), mat_trim, root, bevel=0.03)
    # Rear double armor doors
    add_box("RearDoorL", (-0.56, -2.71, 1.48), (1.02, 0.09, 1.56), mat_trim, root, bevel=0.02)
    add_box("RearDoorR", (0.56, -2.71, 1.48), (1.02, 0.09, 1.56), mat_trim, root, bevel=0.02)

    # --- 3. HEAVY STEEL V-RAM PLOW, BARRED WINDSHIELD SLITS & REAR STEP BUMPER ---
    add_wedge("FrontVRamPlow", (0.0, 2.86, 0.72), (2.46, 0.84, 0.72), mat_steel, root, tip_ratio=0.08)
    add_box("PlowSkidBlade", (0.0, 2.62, 0.42), (2.44, 0.28, 0.16), mat_steel, root, bevel=0.02)
    add_box("PlowPushFrame", (0.0, 2.52, 0.82), (2.18, 0.24, 0.34), mat_steel, root, bevel=0.02)
    for rx in (-0.82, 0.0, 0.82):
        add_box(f"PlowGusset_{rx}", (rx, 2.66, 0.96), (0.09, 0.42, 0.30), mat_steel, root, rot=(-0.38, 0.0, 0.0), bevel=0.01)
    for tx in (-0.64, 0.64):
        add_torus(f"TowShackle_{tx}", (tx, 2.68, 0.56), 0.09, 0.025, mat_steel, root, rot=(0.0, math.pi / 2, 0.0), maj_segs=10, min_segs=6)
    # Armored grille louvers between headlights
    for gz in (0.98, 1.12, 1.26):
        add_box(f"GrilleBar_{gz}", (0.0, 2.55, gz), (1.16, 0.08, 0.055), mat_steel, root, bevel=0.01)

    # Windshield armored guard bars (proud of CabSlope front face normal!)
    for bx in (-1.00, -0.50, 0.0, 0.50, 1.00):
        add_box(f"WindshieldBar_{bx}", (bx, 1.44, 2.06), (0.065, 0.09, 0.44), mat_steel, root, rot=(0.40, 0.0, 0.0), bevel=0.01)
    add_box("WindshieldBarTop", (0.0, 1.36, 2.25), (2.10, 0.10, 0.065), mat_steel, root, rot=(0.40, 0.0, 0.0), bevel=0.01)
    add_box("WindshieldBarBot", (0.0, 1.52, 1.87), (2.10, 0.10, 0.065), mat_steel, root, rot=(0.40, 0.0, 0.0), bevel=0.01)
    add_box("WindshieldSunVisor", (0.0, 1.24, 2.32), (2.18, 0.30, 0.07), mat_trim, root, rot=(-0.24, 0.0, 0.0), bevel=0.02)

    # Side running boards, louver strips, rear tactical step treads & door handles
    for sgn in (-1.0, 1.0):
        add_box(f"StepRail_{sgn}", (sgn * 1.28, 0.08, 0.46), (0.20, 2.28, 0.08), mat_steel, root, bevel=0.015)
        add_box(f"RearHandle_{sgn}", (sgn * 0.12, -2.79, 1.72), (0.055, 0.075, 0.22), mat_steel, root, bevel=0.01)
        add_box(f"RearGrabRail_{sgn}", (sgn * 1.08, -2.77, 1.56), (0.045, 0.055, 0.78), mat_steel, root, bevel=0.01)
        for rz in (1.22, 1.90):
            add_box(f"RearGrabBracket_{sgn}_{rz}", (sgn * 1.08, -2.725, rz), (0.045, 0.12, 0.05), mat_steel, root)
        add_box(f"SpotlightBezel_{sgn}", (sgn * 0.88, 1.01, 2.46), (0.25, 0.08, 0.17), mat_steel, root, bevel=0.015)
        for ly in (-0.36, -1.20, -2.02):
            add_box(f"TroopLouver_{sgn}_{ly}", (sgn * 1.245, ly, 1.92), (0.03, 0.46, 0.04), mat_steel, root)
        add_cyl(f"CommsWhip_{sgn}", (sgn * 0.72, -2.26, 2.74), 0.018, 0.62, mat_steel, root, rot=(-0.10, 0.0, 0.0), verts=8)
    add_box("RearStepBumper", (0.0, -2.86, 0.54), (2.38, 0.34, 0.20), mat_steel, root, bevel=0.025)
    for tx in (-0.75, -0.25, 0.25, 0.75):
        add_box(f"StepTread_{tx}", (tx, -2.88, 0.65), (0.34, 0.24, 0.025), mat_trim, root)
    add_box("RearBumperDropL", (-0.88, -2.76, 0.68), (0.14, 0.20, 0.22), mat_steel, root, bevel=0.015)
    add_box("RearBumperDropR", (0.88, -2.76, 0.68), (0.14, 0.20, 0.22), mat_steel, root, bevel=0.015)
    add_box("LightbarFrame", (0.0, 0.86, 2.48), (1.58, 0.30, 0.09), mat_steel, root, bevel=0.015)
    add_cyl("TurretRim", (0.0, -0.58, 2.57), 0.50, 0.06, mat_steel, root, verts=16)

    # --- 4. BALLISTIC GLASS SLITS (cleanly proud of CabSlope front face!) ---
    add_box("WindshieldSlitL", (-0.50, 1.40, 2.05), (0.90, 0.08, 0.34), mat_glass, root, rot=(0.40, 0.0, 0.0))
    add_box("WindshieldSlitR", (0.50, 1.40, 2.05), (0.90, 0.08, 0.34), mat_glass, root, rot=(0.40, 0.0, 0.0))
    for sgn in (-1.0, 1.0):
        add_box(f"CabSlit_{sgn}", (sgn * 1.20, 0.72, 1.88), (0.08, 0.76, 0.26), mat_glass, root)
        for py in (-0.36, -1.20, -2.02):
            add_box(f"TroopPort_{sgn}_{py}", (sgn * 1.22, py, 1.92), (0.06, 0.42, 0.18), mat_glass, root)
        add_box(f"RearSlit_{sgn}", (sgn * 0.56, -2.74, 1.86), (0.52, 0.07, 0.22), mat_glass, root)

    # --- 5. CRISP PACKED "SWAT" DECAL PLAQUES (flush proud of armor seams!) ---
    add_textured_plane("SwatDecalL", (-1.255, -0.82, 1.44), 1.88, 0.94, mat_decal, root, rot=(math.pi / 2, 0.0, -math.pi / 2))
    add_textured_plane("SwatDecalR", (1.255, -0.82, 1.44), 1.88, 0.94, mat_decal, root, rot=(math.pi / 2, 0.0, math.pi / 2))
    add_textured_plane("SwatDecalRear", (0.0, -2.775, 1.15), 1.56, 0.78, mat_decal, root, rot=(math.pi / 2, 0.0, 0.0))

    # --- 6. HEAVY TACTICAL TIRES & 8-LUG BEADLOCK RIMS (grounded at Z = 0.0!) ---
    for wx, wy in ((-1.06, 1.82), (1.06, 1.82), (-1.06, -1.68), (1.06, -1.68)):
        sgn = -1.0 if wx < 0 else 1.0
        add_cyl(f"SwatTire_{wx}_{wy}", (wx, wy, 0.50), 0.50, 0.36, mat_tire, root, rot=(0.0, math.pi / 2, 0.0), verts=20)
        add_cyl(f"SwatRimDish_{wx}_{wy}", (wx + sgn * 0.08, wy, 0.50), 0.28, 0.24, mat_rim, root, rot=(0.0, math.pi / 2, 0.0), verts=14)
        add_torus(f"SwatBeadlock_{wx}_{wy}", (wx + sgn * 0.17, wy, 0.50), 0.28, 0.042, mat_rim, root, rot=(0.0, math.pi / 2, 0.0), maj_segs=16, min_segs=6)
        add_cyl(f"SwatHub_{wx}_{wy}", (wx + sgn * 0.19, wy, 0.50), 0.11, 0.08, mat_rim, root, rot=(0.0, math.pi / 2, 0.0), verts=10)

    # --- 7. HEADLIGHTS & ROOF STROBE BAR (LightRed / LightBlue) ---
    for sgn in (-1.0, 1.0):
        add_box(f"Headlamp_{sgn}", (sgn * 0.82, 2.53, 1.18), (0.34, 0.08, 0.18), mat_head, root, bevel=0.015)
        add_box(f"RoofSpot_{sgn}", (sgn * 0.88, 1.04, 2.46), (0.20, 0.10, 0.12), mat_head, root, bevel=0.015)

    # Left half crimson strobes, right half cobalt strobes (roof + grille + rear top corners)
    add_box("StrobeRoofRed", (-0.42, 0.86, 2.58), (0.62, 0.24, 0.14), mat_red, root, bevel=0.02)
    add_box("StrobeGrilleRed", (-0.30, 2.57, 1.26), (0.24, 0.06, 0.09), mat_red, root)
    add_box("StrobeRearRed", (-0.86, -2.72, 2.26), (0.26, 0.08, 0.12), mat_red, root)
    add_box("TailRedL", (-0.98, -2.72, 0.96), (0.18, 0.08, 0.34), mat_red, root)

    add_box("StrobeRoofBlue", (0.42, 0.86, 2.58), (0.62, 0.24, 0.14), mat_blue, root, bevel=0.02)
    add_box("StrobeGrilleBlue", (0.30, 2.57, 1.26), (0.24, 0.06, 0.09), mat_blue, root)
    add_box("StrobeRearBlue", (0.86, -2.72, 2.26), (0.26, 0.08, 0.12), mat_blue, root)
    add_box("TailBlueR", (0.98, -2.72, 0.96), (0.18, 0.08, 0.34), mat_blue, root)

    # Join cleanly into exact 10 draw-call meshes (preserving BodyFront, BodyMid, LightRed, LightBlue!)
    join_children_by_material(
        root,
        name_by_mat={
            "SwatArmor": "BodyFront",
            "SwatNavyTrim": "BodyMid",
            "HeavySteel": "HeavySteel",
            "DarkGlass": "Glass",
            "SwatDecal": "SwatDecals",
            "TireRubber": "Tires",
            "WheelSteel": "AlloyRims",
            "SwatHeadlight": "Headlights",
            "LightRed": "LightRed",
            "LightBlue": "LightBlue",
        },
    )

    total_meshes = sum(1 for o in bpy.data.objects if o.type == "MESH")
    glb_path = OUT_DIR / "swat_van.glb"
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
    bpy.ops.import_scene.gltf(filepath=str(OUT_DIR / "swat_van.glb"))

    mat_floor = make_mat("Asphalt", (0.14, 0.15, 0.18, 1.0), metallic=0.05, roughness=0.45)
    add_box("Ground", (0.0, 0.0, -0.05), (32.0, 32.0, 0.1), mat_floor)

    world = bpy.data.worlds.new("LookdevWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.50, 0.58, 0.68, 1.0)
    bg.inputs[1].default_value = 1.35

    bpy.ops.object.light_add(type="SUN", location=(7.0, 9.0, 11.0), rotation=(0.72, 0.25, -2.4))
    bpy.context.active_object.data.energy = 3.6
    bpy.ops.object.light_add(type="AREA", location=(-6.0, -5.0, 5.0), rotation=(1.0, 0.0, -0.8))
    bpy.context.active_object.data.energy = 140.0
    bpy.context.active_object.data.size = 5.0

    bpy.ops.object.camera_add(location=(5.4, 7.0, 2.5))
    cam = bpy.context.active_object
    scene.camera = cam
    cam.rotation_euler = (mathutils.Vector((0.0, 0.0, 1.25)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 36.0

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 28
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 640
    out_front = PREVIEW_DIR / "lookdev_swat_van_front.png"
    scene.render.filepath = str(out_front)
    bpy.ops.render.render(write_still=True)

    cam.location = mathutils.Vector((-5.6, -6.8, 2.6))
    cam.rotation_euler = (mathutils.Vector((0.0, -0.2, 1.25)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    out_rear = PREVIEW_DIR / "lookdev_swat_van_rear.png"
    scene.render.filepath = str(out_rear)
    bpy.ops.render.render(write_still=True)
    print("Rendered SWAT van lookdev:", out_front, out_rear)


def main() -> None:
    build_swat_van()
    render_lookdev()


if __name__ == "__main__":
    main()
