#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for County Heavy Enforcer 6x6 -> heavy_enforcer.glb.

Coordinate convention:
- Built in Blender with +Y = Forward, +Z = Up, +X = Right, tires strictly at Z = 0.0.
- glTF export (export_yup=True) maps Blender (X, Y, Z) -> Three.js (X, Z, -Y),
  so in Three.js the exported model faces -Z (matching police_suv.glb & swat_van.glb),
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
import bpy
import mathutils
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public/assets/models"
PREVIEW_DIR = Path(os.environ.get("PREVIEW_DIR", tempfile.gettempdir()))

FONT_5X7 = {
    "C": ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "F": ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
    "G": ["01111", "10000", "10000", "10111", "10001", "10001", "01111"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    "X": ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
    "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    "6": ["01110", "10000", "10000", "11110", "10001", "10001", "01110"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def draw_text(
    canvas: np.ndarray,
    text: str,
    x0: int,
    y0: int,
    scale: int,
    color: tuple[int, int, int, int],
    gap: int = 1,
) -> None:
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


def make_enforcer_decal_image(name: str = "EnforcerDecalTex") -> bpy.types.Image:
    w, h = 512, 256
    arr = np.zeros((h, w, 4), dtype=np.uint8)
    # Matte olive-slate tactical plate
    arr[:, :] = (46, 54, 48, 255)
    # Dark steel outer bezel
    arr[:8, :] = (22, 26, 28, 255)
    arr[-8:, :] = (22, 26, 28, 255)
    arr[:, :8] = (22, 26, 28, 255)
    arr[:, -8:] = (22, 26, 28, 255)

    # Diagonal yellow/black hazard bands across top and bottom
    yy, xx = np.indices((h, w))
    stripe_mask = ((xx + yy) // 22) % 2 == 0
    for y0, y1 in ((14, 52), (204, 242)):
        band = arr[y0:y1, 16:-16]
        sm = stripe_mask[y0:y1, 16:-16]
        band[sm] = (232, 178, 24, 255)
        band[~sm] = (18, 20, 22, 255)

    # Center stencil plaque
    arr[58:198, 20:-20] = (26, 30, 32, 255)
    # Corner rivets
    for ry in (66, 184):
        for rx in (28, w - 34):
            arr[ry : ry + 6, rx : rx + 6] = (130, 138, 144, 255)

    # Header: "COUNTY SIEGE"
    hdr = "COUNTY SIEGE"
    hdr_scale = 4
    hdr_w = len(hdr) * 6 * hdr_scale - hdr_scale
    draw_text(arr, hdr, (w - hdr_w) // 2, 74, hdr_scale, (238, 188, 38, 255), gap=1)

    # Main stencil: "ENFORCER 6X6"
    main_txt = "ENFORCER 6X6"
    main_scale = 6
    main_w = len(main_txt) * 6 * main_scale - main_scale
    draw_text(arr, main_txt, (w - main_w) // 2 + 4, 122 + 4, main_scale, (8, 10, 12, 255), gap=1)
    draw_text(arr, main_txt, (w - main_w) // 2, 122, main_scale, (242, 244, 240, 255), gap=1)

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


def add_box(
    name: str,
    loc,
    scale,
    mat,
    parent=None,
    rot=(0.0, 0.0, 0.0),
    bevel: float = 0.0,
    bevel_segs: int = 1,
):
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


def add_cyl(
    name: str,
    loc,
    radius: float,
    depth: float,
    mat,
    parent=None,
    rot=(0.0, 0.0, 0.0),
    verts: int = 20,
):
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


def add_torus(
    name: str,
    loc,
    major: float,
    minor: float,
    mat,
    parent=None,
    rot=(0.0, 0.0, 0.0),
    maj_segs: int = 16,
    min_segs: int = 8,
):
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
    """Build a massive angled V-dozer cowcatcher ram prism pointing forward (+Y)."""
    w, d, h = size_xyz
    mesh = bpy.data.meshes.new(name + "Mesh")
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


def build_heavy_enforcer() -> None:
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    decal_img = make_enforcer_decal_image()

    # Olive-slate tactical BearCat armor + bolted dark-gunmetal applique palette
    mat_olive = make_mat("EnforcerOlive", (0.12, 0.145, 0.115, 1.0), metallic=0.28, roughness=0.60)
    mat_armor = make_mat("EnforcerArmor", (0.068, 0.078, 0.088, 1.0), metallic=0.45, roughness=0.48)
    mat_steel = make_mat("HeavySteel", (0.20, 0.22, 0.25, 1.0), metallic=0.88, roughness=0.34)
    mat_glass = make_mat("DarkGlass", (0.020, 0.036, 0.056, 1.0), metallic=0.72, roughness=0.06)
    mat_decal = make_mat("EnforcerDecal", (1.0, 1.0, 1.0, 1.0), metallic=0.14, roughness=0.50, image=decal_img)
    mat_tire = make_mat("TireRubber", (0.035, 0.035, 0.040, 1.0), metallic=0.04, roughness=0.90)
    mat_rim = make_mat("WheelSteel", (0.42, 0.45, 0.49, 1.0), metallic=0.88, roughness=0.30)
    mat_head = make_mat(
        "EnforcerHeadlight",
        (1.0, 0.96, 0.86, 1.0),
        emission=(1.0, 0.94, 0.82, 1.0),
        emission_strength=5.2,
    )
    mat_red = make_mat("LightRed", (0.95, 0.02, 0.03, 1.0), emission=(1.0, 0.03, 0.03, 1.0), emission_strength=7.0)
    mat_blue = make_mat("LightBlue", (0.03, 0.22, 1.0, 1.0), emission=(0.04, 0.28, 1.0, 1.0), emission_strength=7.0)

    root = add_empty("HeavyEnforcerRoot", (0.0, 0.0, 0.0))

    # --- 1. CORE 6X6 ARMORED HULL (BodyFront = EnforcerOlive, ~2.56m W x 2.76m H x 6.65m L) ---
    add_box("ChassisRailFrame", (0.0, -0.15, 0.62), (1.88, 5.92, 0.42), mat_olive, root, bevel=0.04)
    add_box("ArmoredNose", (0.0, 2.02, 1.18), (2.34, 1.72, 0.98), mat_olive, root, bevel=0.08)
    add_box("HoodSloped", (0.0, 2.04, 1.70), (2.18, 1.48, 0.30), mat_olive, root, rot=(-0.22, 0.0, 0.0), bevel=0.06)
    add_box("MainHull", (0.0, -0.88, 1.66), (2.48, 4.48, 1.94), mat_olive, root, bevel=0.09)
    add_box("CabSlope", (0.0, 1.32, 2.14), (2.34, 0.80, 0.82), mat_olive, root, rot=(0.42, 0.0, 0.0), bevel=0.07)
    add_box("RoofDeck", (0.0, -0.86, 2.62), (2.26, 4.26, 0.16), mat_olive, root, bevel=0.05)

    # Flared angular armored arches for all 3 axles (front Y=+2.12, rear tandem Y=-1.18 & Y=-2.46)
    for sgn in (-1.0, 1.0):
        add_box(f"RockerPlate_{sgn}", (sgn * 1.24, 0.48, 0.62), (0.16, 2.28, 0.24), mat_olive, root, bevel=0.03)
        add_box(f"MirrorArm_{sgn}", (sgn * 1.34, 1.48, 1.88), (0.30, 0.09, 0.09), mat_olive, root, bevel=0.015)
        add_box(f"MirrorPod_{sgn}", (sgn * 1.48, 1.44, 1.90), (0.12, 0.20, 0.42), mat_olive, root, bevel=0.02)
        # Front wheel arch
        for seg in range(5):
            ang = -1.08 + seg * 0.54
            ay = 2.12 + math.sin(ang) * 0.69
            az = 0.56 + math.cos(ang) * 0.69
            add_box(
                f"ArchF_{sgn}_{seg}",
                (sgn * 1.27, ay, az),
                (0.26, 0.38, 0.15),
                mat_olive,
                root,
                rot=(-ang, 0.0, 0.0),
                bevel=0.025,
            )
        # Tandem rear fender skirt bridging axles Y=-1.18 and Y=-2.46
        add_box(f"TandemArchTop_{sgn}", (sgn * 1.28, -1.82, 1.26), (0.28, 2.52, 0.15), mat_olive, root, bevel=0.03)
        add_box(f"TandemArchFront_{sgn}", (sgn * 1.28, -0.52, 0.94), (0.28, 0.30, 0.66), mat_olive, root, rot=(0.35, 0.0, 0.0), bevel=0.025)
        add_box(f"TandemArchRear_{sgn}", (sgn * 1.28, -3.08, 0.94), (0.28, 0.30, 0.66), mat_olive, root, rot=(-0.35, 0.0, 0.0), bevel=0.025)

    # --- 2. BOLTED DARK-GUNMETAL APPLIQUE ARMOR & SIEGE CUPOLA (BodyMid = EnforcerArmor, shadow caster) ---
    for sgn in (-1.0, 1.0):
        add_box(f"SideArmorTop_{sgn}", (sgn * 1.27, -0.88, 2.16), (0.10, 3.84, 0.44), mat_armor, root, bevel=0.025)
        add_box(f"SideArmorMid_{sgn}", (sgn * 1.27, 0.58, 1.48), (0.10, 1.18, 1.02), mat_armor, root, bevel=0.025)
        add_box(f"SideArmorLow_{sgn}", (sgn * 1.27, 0.46, 0.94), (0.11, 2.14, 0.42), mat_armor, root, bevel=0.025)
        add_box(f"RoofArmorEdge_{sgn}", (sgn * 1.06, -0.92, 2.74), (0.12, 3.68, 0.10), mat_armor, root, bevel=0.02)
    add_box("HoodArmorSlab", (0.0, 2.02, 1.84), (1.58, 1.08, 0.12), mat_armor, root, rot=(-0.22, 0.0, 0.0), bevel=0.025)
    # Armored siege cupola + comms pod + rear armored bulkhead doors
    add_cyl("SiegeCupola", (0.0, -0.46, 2.78), 0.66, 0.24, mat_armor, root, verts=16)
    add_box("CupolaShieldF", (0.0, 0.14, 2.94), (0.94, 0.10, 0.30), mat_armor, root, rot=(-0.22, 0.0, 0.0), bevel=0.02)
    add_box("CupolaHatch", (0.0, -1.04, 2.94), (0.86, 0.68, 0.08), mat_armor, root, rot=(0.48, 0.0, 0.0), bevel=0.02)
    add_box("RoofCommsPod", (0.0, -2.26, 2.78), (1.46, 1.04, 0.28), mat_armor, root, bevel=0.03)
    add_box("RearBulkheadL", (-0.60, -3.14, 1.66), (1.10, 0.12, 1.72), mat_armor, root, bevel=0.025)
    add_box("RearBulkheadR", (0.60, -3.14, 1.66), (1.10, 0.12, 1.72), mat_armor, root, bevel=0.025)

    # --- 3. MASSIVE V-DOZER COWCATCHER, WRECKER FRAME, EXHAUST STACKS & CAGE BARS (HeavySteel) ---
    add_wedge("FrontDozerPlow", (0.0, 3.30, 0.80), (2.72, 1.06, 0.90), mat_steel, root, tip_ratio=0.10)
    add_box("DozerSkidBase", (0.0, 2.98, 0.38), (2.68, 0.38, 0.18), mat_steel, root, bevel=0.025)
    add_box("DozerPushBeam", (0.0, 2.86, 0.92), (2.40, 0.28, 0.38), mat_steel, root, bevel=0.025)
    for rx in (-0.92, -0.32, 0.32, 0.92):
        # Compute exact angled plow face Y so teeth & gussets sit flush on the V-wedge with zero floating gaps!
        t_center = 1.0 - max(0.0, (abs(rx) - 0.136) / (1.36 - 0.136))
        plow_face_y = 2.77 + t_center * 1.06
        add_box(f"DozerGusset_{rx}", (rx, 2.88, 1.12), (0.10, 0.36, 0.30), mat_steel, root, rot=(0.40, 0.0, 0.0), bevel=0.015)
        add_box(f"DozerTooth_{rx}", (rx, plow_face_y - 0.10, 0.38), (0.12, 0.24, 0.16), mat_steel, root, bevel=0.015)
    for gz in (1.12, 1.28, 1.44):
        add_box(f"NoseGrilleBar_{gz}", (0.0, 2.90, gz), (1.32, 0.09, 0.06), mat_steel, root, bevel=0.01)

    # Windshield armor cage bars (proud of CabSlope front face normal)
    for bx in (-1.08, -0.54, 0.0, 0.54, 1.08):
        add_box(f"CageBar_{bx}", (bx, 1.72, 2.26), (0.075, 0.10, 0.48), mat_steel, root, rot=(0.42, 0.0, 0.0), bevel=0.01)
    add_box("CageBarTop", (0.0, 1.62, 2.47), (2.26, 0.11, 0.07), mat_steel, root, rot=(0.42, 0.0, 0.0), bevel=0.01)
    add_box("CageBarBot", (0.0, 1.80, 2.05), (2.26, 0.11, 0.07), mat_steel, root, rot=(0.42, 0.0, 0.0), bevel=0.01)

    # Twin vertical rear exhaust stacks
    for sgn in (-1.0, 1.0):
        add_cyl(f"ExhaustStack_{sgn}", (sgn * 1.16, -2.96, 2.20), 0.095, 1.62, mat_steel, root, verts=12)
        add_cyl(f"ExhaustFlap_{sgn}", (sgn * 1.16, -2.96, 3.04), 0.11, 0.06, mat_steel, root, rot=(0.25, 0.0, 0.0), verts=12)
        add_box(f"SideStep_{sgn}", (sgn * 1.38, 0.48, 0.52), (0.22, 2.18, 0.09), mat_steel, root, bevel=0.015)

    # Heavy rear tactical wrecker recovery frame, winch drum & bumper
    add_box("RearBumperBeam", (0.0, -3.28, 0.62), (2.56, 0.38, 0.24), mat_steel, root, bevel=0.03)
    add_cyl("RearWinchDrum", (0.0, -3.32, 0.84), 0.18, 0.72, mat_steel, root, rot=(0.0, math.pi / 2, 0.0), verts=14)
    for tx in (-0.90, 0.90):
        add_torus(f"RearShackle_{tx}", (tx, -3.44, 0.62), 0.10, 0.03, mat_steel, root, rot=(0.0, math.pi / 2, 0.0), maj_segs=10, min_segs=6)
        add_box(f"WreckerBoomArm_{tx}", (tx, -3.22, 1.28), (0.14, 0.24, 1.14), mat_steel, root, rot=(-0.12, 0.0, 0.0), bevel=0.02)
    add_box("WreckerCrossBar", (0.0, -3.28, 1.80), (1.92, 0.16, 0.14), mat_steel, root, bevel=0.02)

    # High-roof siege strobe frame + antenna whip
    add_box("SiegeBarFrame", (0.0, 1.06, 2.74), (1.92, 0.34, 0.10), mat_steel, root, bevel=0.015)
    add_cyl("SiegeWhip", (0.86, -2.62, 3.08), 0.022, 0.78, mat_steel, root, rot=(-0.08, 0.0, 0.0), verts=8)

    # --- 4. BALLISTIC GLASS SLITS (DarkGlass) ---
    add_box("WindshieldSlitL", (-0.54, 1.68, 2.25), (0.98, 0.09, 0.36), mat_glass, root, rot=(0.42, 0.0, 0.0))
    add_box("WindshieldSlitR", (0.54, 1.68, 2.25), (0.98, 0.09, 0.36), mat_glass, root, rot=(0.42, 0.0, 0.0))
    for sgn in (-1.0, 1.0):
        add_box(f"CabViewport_{sgn}", (sgn * 1.29, 0.58, 2.12), (0.08, 0.86, 0.26), mat_glass, root)
        for py in (-0.42, -1.42, -2.42):
            add_box(f"SiegePort_{sgn}_{py}", (sgn * 1.31, py, 2.16), (0.06, 0.44, 0.18), mat_glass, root)
        add_box(f"RearSlit_{sgn}", (sgn * 0.60, -3.19, 2.08), (0.56, 0.08, 0.22), mat_glass, root)

    # --- 5. CRISP HAZARD-STRIPED "COUNTY SIEGE / ENFORCER 6X6" DECALS (framed between armor & arch) ---
    add_textured_plane(
        "EnforcerDecalL",
        (-1.26, -1.42, 1.64),
        2.32,
        0.58,
        mat_decal,
        root,
        rot=(math.pi / 2, 0.0, -math.pi / 2),
    )
    add_textured_plane(
        "EnforcerDecalR",
        (1.26, -1.42, 1.64),
        2.32,
        0.58,
        mat_decal,
        root,
        rot=(math.pi / 2, 0.0, math.pi / 2),
    )
    add_textured_plane(
        "EnforcerDecalRear",
        (0.0, -3.22, 1.38),
        1.52,
        0.58,
        mat_decal,
        root,
        rot=(math.pi / 2, 0.0, 0.0),
    )

    # --- 6. 6X6 OVERSIZED OFF-ROAD TIRES & BEADLOCK RIMS (r=0.56, grounded at Z = 0.0!) ---
    for wx, wy in (
        (-1.14, 2.12),
        (1.14, 2.12),
        (-1.14, -1.18),
        (1.14, -1.18),
        (-1.14, -2.46),
        (1.14, -2.46),
    ):
        sgn = -1.0 if wx < 0 else 1.0
        add_cyl(
            f"EnfTire_{wx}_{wy}",
            (wx, wy, 0.56),
            0.56,
            0.40,
            mat_tire,
            root,
            rot=(0.0, math.pi / 2, 0.0),
            verts=20,
        )
        add_cyl(
            f"EnfRim_{wx}_{wy}",
            (wx + sgn * 0.09, wy, 0.56),
            0.31,
            0.26,
            mat_rim,
            root,
            rot=(0.0, math.pi / 2, 0.0),
            verts=14,
        )
        add_torus(
            f"EnfBeadlock_{wx}_{wy}",
            (wx + sgn * 0.195, wy, 0.56),
            0.31,
            0.048,
            mat_rim,
            root,
            rot=(0.0, math.pi / 2, 0.0),
            maj_segs=16,
            min_segs=6,
        )
        add_cyl(
            f"EnfHub_{wx}_{wy}",
            (wx + sgn * 0.22, wy, 0.56),
            0.13,
            0.09,
            mat_rim,
            root,
            rot=(0.0, math.pi / 2, 0.0),
            verts=10,
        )

    # --- 7. QUAD HEADLAMPS, ROOF FLOODS & HIGH-ROOF SIEGE STROBES (LightRed / LightBlue) ---
    for sgn in (-1.0, 1.0):
        add_box(f"HeadlampOut_{sgn}", (sgn * 0.90, 2.89, 1.38), (0.28, 0.08, 0.18), mat_head, root, bevel=0.015)
        add_box(f"HeadlampIn_{sgn}", (sgn * 0.90, 2.89, 1.14), (0.28, 0.08, 0.14), mat_head, root, bevel=0.015)
        add_box(f"RoofFlood_{sgn}", (sgn * 1.02, 1.24, 2.74), (0.24, 0.12, 0.14), mat_head, root, bevel=0.015)

    # Left crimson siege strobes
    add_box("StrobeRoofRed", (-0.52, 1.06, 2.86), (0.76, 0.28, 0.16), mat_red, root, bevel=0.02)
    add_box("StrobePlowRed", (-0.36, 2.94, 1.44), (0.28, 0.07, 0.10), mat_red, root)
    add_box("StrobeRearRed", (-0.98, -3.14, 2.52), (0.30, 0.10, 0.14), mat_red, root)
    add_box("TailRedL", (-1.08, -3.18, 1.08), (0.20, 0.09, 0.38), mat_red, root)

    # Right cobalt siege strobes
    add_box("StrobeRoofBlue", (0.52, 1.06, 2.86), (0.76, 0.28, 0.16), mat_blue, root, bevel=0.02)
    add_box("StrobePlowBlue", (0.36, 2.94, 1.44), (0.28, 0.07, 0.10), mat_blue, root)
    add_box("StrobeRearBlue", (0.98, -3.14, 2.52), (0.30, 0.10, 0.14), mat_blue, root)
    add_box("TailBlueR", (1.08, -3.18, 1.08), (0.20, 0.09, 0.38), mat_blue, root)

    # Join cleanly into exact 10 draw-call meshes (preserving BodyFront, BodyMid, LightRed, LightBlue!)
    join_children_by_material(
        root,
        name_by_mat={
            "EnforcerOlive": "BodyFront",
            "EnforcerArmor": "BodyMid",
            "HeavySteel": "HeavySteel",
            "DarkGlass": "Glass",
            "EnforcerDecal": "EnforcerDecals",
            "TireRubber": "Tires",
            "WheelSteel": "AlloyRims",
            "EnforcerHeadlight": "Headlights",
            "LightRed": "LightRed",
            "LightBlue": "LightBlue",
        },
    )

    total_meshes = sum(1 for o in bpy.data.objects if o.type == "MESH")
    glb_path = OUT_DIR / "heavy_enforcer.glb"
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
    bpy.ops.import_scene.gltf(filepath=str(OUT_DIR / "heavy_enforcer.glb"))

    mat_floor = make_mat("Asphalt", (0.14, 0.15, 0.18, 1.0), metallic=0.05, roughness=0.45)
    add_box("Ground", (0.0, 0.0, -0.05), (32.0, 32.0, 0.1), mat_floor)

    world = bpy.data.worlds.new("LookdevWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.50, 0.58, 0.68, 1.0)
    bg.inputs[1].default_value = 1.35

    bpy.ops.object.light_add(type="SUN", location=(7.0, 9.0, 11.0), rotation=(0.72, 0.25, -2.4))
    bpy.context.active_object.data.energy = 3.8
    bpy.ops.object.light_add(type="AREA", location=(-6.0, -5.0, 5.0), rotation=(1.0, 0.0, -0.8))
    bpy.context.active_object.data.energy = 150.0
    bpy.context.active_object.data.size = 5.0

    bpy.ops.object.camera_add(location=(6.2, 7.8, 2.8))
    cam = bpy.context.active_object
    scene.camera = cam
    cam.rotation_euler = (mathutils.Vector((0.0, 0.0, 1.35)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 35.0

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 28
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 640
    out_front = PREVIEW_DIR / "lookdev_heavy_enforcer_front.png"
    scene.render.filepath = str(out_front)
    bpy.ops.render.render(write_still=True)

    cam.location = mathutils.Vector((-6.2, -7.8, 2.9))
    cam.rotation_euler = (mathutils.Vector((0.0, -0.3, 1.35)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    out_rear = PREVIEW_DIR / "lookdev_heavy_enforcer_rear.png"
    scene.render.filepath = str(out_rear)
    bpy.ops.render.render(write_still=True)
    print("Rendered Heavy Enforcer lookdev:", out_front, out_rear)


def main() -> None:
    build_heavy_enforcer()
    render_lookdev()


if __name__ == "__main__":
    main()
