#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for PNW State Patrol Interceptor -> state_interceptor.glb.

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
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "C": ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "0": ["01110", "10011", "10101", "10101", "11001", "10001", "01110"],
    "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
    "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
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


def make_interceptor_decal_image(name: str = "InterceptorDecalTex") -> bpy.types.Image:
    w, h = 512, 256
    arr = np.zeros((h, w, 4), dtype=np.uint8)
    # Matte midnight-navy base plate
    arr[:, :] = (16, 28, 52, 255)
    # Crisp gold top and bottom highway-patrol pinstripes
    arr[10:20, :] = (232, 184, 52, 255)
    arr[236:246, :] = (232, 184, 52, 255)
    # Deep racing band behind main lettering
    arr[80:194, 18:-18] = (10, 17, 34, 255)
    arr[74:80, 18:-18] = (232, 184, 52, 255)
    arr[194:200, 18:-18] = (232, 184, 52, 255)

    # Gold highway-patrol chevron shield on left side
    cx, cy = 74, 137
    for dy in range(-38, 40):
        half_w = int(34 * (1.0 - max(0, dy - 6) / 40.0)) if dy > 6 else 34
        y = cy + dy
        if 0 <= y < h:
            arr[y, max(0, cx - half_w) : min(w, cx + half_w)] = (232, 184, 52, 255)
            inner = max(0, half_w - 6)
            if -32 < dy < 32 and inner > 0:
                arr[y, cx - inner : cx + inner] = (16, 28, 52, 255)
    # Gold chevron bars inside shield
    for off in (-12, 4):
        for t in range(-18, 19):
            yy = cy + off + abs(t) // 2
            xx = cx + t
            if 0 <= yy < h - 6 and 0 <= xx < w:
                arr[yy : yy + 6, xx] = (232, 184, 52, 255)

    # Header: "STATE PATROL"
    hdr = "STATE PATROL"
    hdr_scale = 5
    hdr_w = len(hdr) * 6 * hdr_scale - hdr_scale
    draw_text(arr, hdr, (w - hdr_w) // 2, 30, hdr_scale, (242, 245, 250, 255), gap=1)

    # Main stencil: "INTERCEPTOR" shifted right of shield
    main_txt = "INTERCEPTOR"
    main_scale = 5
    main_w = len(main_txt) * 6 * main_scale - main_scale
    main_x = 122 + (366 - main_w) // 2
    draw_text(arr, main_txt, main_x + 3, 120 + 3, main_scale, (4, 8, 16, 255), gap=1)
    draw_text(arr, main_txt, main_x, 120, main_scale, (244, 198, 68, 255), gap=1)

    # Bottom unit tag: "UNIT 07"
    tag = "UNIT 07"
    tag_scale = 3
    tag_w = len(tag) * 6 * tag_scale - tag_scale
    draw_text(arr, tag, (w - tag_w) // 2, 208, tag_scale, (218, 224, 236, 255), gap=1)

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


def build_state_interceptor() -> None:
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    decal_img = make_interceptor_decal_image()

    # PNW highway-patrol midnight navy + metallic gold accent palette
    mat_navy = make_mat("InterceptorNavy", (0.025, 0.048, 0.115, 1.0), metallic=0.58, roughness=0.22)
    mat_trim = make_mat("InterceptorTrim", (0.82, 0.62, 0.18, 1.0), metallic=0.80, roughness=0.28)
    mat_steel = make_mat("HeavySteel", (0.14, 0.16, 0.19, 1.0), metallic=0.88, roughness=0.32)
    mat_glass = make_mat("DarkGlass", (0.015, 0.028, 0.052, 1.0), metallic=0.78, roughness=0.05)
    mat_decal = make_mat("InterceptorDecal", (1.0, 1.0, 1.0, 1.0), metallic=0.22, roughness=0.34, image=decal_img)
    mat_tire = make_mat("TireRubber", (0.032, 0.032, 0.036, 1.0), metallic=0.04, roughness=0.88)
    mat_rim = make_mat("WheelSteel", (0.58, 0.62, 0.68, 1.0), metallic=0.92, roughness=0.22)
    mat_head = make_mat(
        "InterceptorHeadlight",
        (1.0, 0.96, 0.88, 1.0),
        emission=(1.0, 0.95, 0.84, 1.0),
        emission_strength=5.2,
    )
    mat_red = make_mat("LightRed", (0.95, 0.02, 0.03, 1.0), emission=(1.0, 0.03, 0.03, 1.0), emission_strength=7.2)
    mat_blue = make_mat("LightBlue", (0.03, 0.22, 1.0, 1.0), emission=(0.04, 0.28, 1.0, 1.0), emission_strength=7.2)

    root = add_empty("StateInterceptorRoot", (0.0, 0.0, 0.0))

    # --- 1. LOW-SLUNG MUSCLE FASTBACK HULL (BodyFront = InterceptorNavy, ~2.04m W x 1.42m H x 4.85m L) ---
    add_box("Underbody", (0.0, 0.0, 0.34), (1.76, 4.46, 0.22), mat_navy, root, bevel=0.04)
    # Aggressive lower body tub (wide muscular haunches)
    add_box("FrontClip", (0.0, 1.56, 0.56), (1.92, 1.58, 0.44), mat_navy, root, bevel=0.08)
    add_box("MidTub", (0.0, 0.0, 0.60), (1.98, 1.96, 0.48), mat_navy, root, bevel=0.07)
    add_box("RearQuarter", (0.0, -1.52, 0.64), (2.02, 1.54, 0.52), mat_navy, root, bevel=0.09)
    # Raked nose brow + long fastback hood + power bulge
    add_box("HoodMain", (0.0, 1.42, 0.78), (1.78, 1.54, 0.16), mat_navy, root, rot=(-0.09, 0.0, 0.0), bevel=0.05)
    add_box("NoseBrow", (0.0, 2.24, 0.66), (1.84, 0.24, 0.20), mat_navy, root, rot=(0.14, 0.0, 0.0), bevel=0.04)
    # Fastback greenhouse roof, pillars, and sloping rear deck (matching +Y fwd / +Z up right-hand rule!)
    add_box("RoofCap", (0.0, -0.22, 1.29), (1.42, 1.16, 0.11), mat_navy, root, bevel=0.05)
    add_box("FastbackDeck", (0.0, -1.24, 1.07), (1.50, 0.96, 0.11), mat_navy, root, rot=(0.43, 0.0, 0.0), bevel=0.03)
    add_box("TrunkLid", (0.0, -1.96, 0.88), (1.78, 0.78, 0.14), mat_navy, root, rot=(0.04, 0.0, 0.0), bevel=0.04)
    add_box("RearFascia", (0.0, -2.30, 0.62), (1.92, 0.18, 0.46), mat_navy, root, bevel=0.04)
    for sgn in (-1.0, 1.0):
        # Wide muscular fender flares & properly raked A/B/C pillars
        add_box(f"APillar_{sgn}", (sgn * 0.70, 0.54, 1.06), (0.09, 0.64, 0.09), mat_navy, root, rot=(-0.68, 0.0, 0.0), bevel=0.018)
        add_box(f"BPillar_{sgn}", (sgn * 0.73, -0.22, 1.06), (0.08, 0.10, 0.44), mat_navy, root, bevel=0.015)
        add_box(f"CPillar_{sgn}", (sgn * 0.72, -1.16, 1.07), (0.14, 0.98, 0.12), mat_navy, root, rot=(0.43, 0.0, 0.0), bevel=0.025)
        add_box(f"SideMirrorArm_{sgn}", (sgn * 0.94, 0.56, 0.86), (0.16, 0.07, 0.05), mat_navy, root, bevel=0.01)
        add_box(f"SideMirrorCap_{sgn}", (sgn * 1.02, 0.54, 0.89), (0.14, 0.16, 0.11), mat_navy, root, bevel=0.025)
        add_box(f"RockerFlare_{sgn}", (sgn * 0.99, 0.0, 0.34), (0.12, 1.98, 0.16), mat_navy, root, bevel=0.03)
        # Sculpted wheel arch lips (front Y=+1.46, rear Y=-1.44)
        for wy, arch_r in ((1.46, 0.45), (-1.44, 0.46)):
            for seg in range(5):
                ang = -1.06 + seg * 0.53
                ay = wy + math.sin(ang) * arch_r
                az = 0.37 + math.cos(ang) * arch_r
                add_box(
                    f"Arch_{sgn}_{wy}_{seg}",
                    (sgn * 0.99, ay, az),
                    (0.14, 0.25, 0.10),
                    mat_navy,
                    root,
                    rot=(-ang, 0.0, 0.0),
                    bevel=0.02,
                )

    # --- 2. GOLD RACING STRIPES, HOOD BULGE & BELTLINE TRIM (BodyMid = InterceptorTrim, shadow caster) ---
    add_box("HoodPowerBulge", (0.0, 1.44, 0.845), (0.72, 1.18, 0.055), mat_trim, root, rot=(-0.09, 0.0, 0.0), bevel=0.022)
    add_box("RoofSpineStripe", (0.0, -0.22, 1.352), (0.26, 1.10, 0.022), mat_trim, root, bevel=0.008)
    add_box("TrunkTrimBar", (0.0, -1.96, 0.955), (0.26, 0.72, 0.022), mat_trim, root, rot=(0.04, 0.0, 0.0), bevel=0.008)
    for sgn in (-1.0, 1.0):
        # Strictly flush with the center door tub (avoid poking past curved fender ends)
        add_box(f"BeltStripeMid_{sgn}", (sgn * 1.00, 0.0, 0.795), (0.035, 1.90, 0.038), mat_trim, root, bevel=0.008)
        add_box(f"BeltStripeRear_{sgn}", (sgn * 1.02, -1.92, 0.795), (0.03, 0.68, 0.038), mat_trim, root, bevel=0.008)
        add_box(f"RockerAccent_{sgn}", (sgn * 1.052, 0.0, 0.31), (0.028, 1.84, 0.042), mat_trim, root, bevel=0.008)

    # --- 3. WRAPAROUND PIT PUSH-BAR, SPLITTER, SPOILER & TWIN EXHAUST (HeavySteel) ---
    # Front chin splitter
    add_box("FrontSplitter", (0.0, 2.34, 0.26), (1.96, 0.34, 0.06), mat_steel, root, bevel=0.015)
    # Recessed black grille frame
    add_box("GrilleMesh", (0.0, 2.31, 0.52), (1.10, 0.08, 0.22), mat_steel, root, bevel=0.015)
    # Aggressive PIT push-bar (dual uprights + wraparound corner guard wings)
    for sgn in (-1.0, 1.0):
        add_box(f"PitUpright_{sgn}", (sgn * 0.42, 2.47, 0.54), (0.10, 0.16, 0.56), mat_steel, root, rot=(0.10, 0.0, 0.0), bevel=0.02)
        add_box(f"PitWingBar_{sgn}", (sgn * 0.72, 2.38, 0.50), (0.58, 0.075, 0.08), mat_steel, root, rot=(0.0, 0.0, -sgn * 0.24), bevel=0.015)
        add_box(f"PitLowerWing_{sgn}", (sgn * 0.70, 2.38, 0.36), (0.54, 0.07, 0.065), mat_steel, root, rot=(0.0, 0.0, -sgn * 0.24), bevel=0.015)
        add_box(f"PitBrace_{sgn}", (sgn * 0.42, 2.34, 0.44), (0.07, 0.26, 0.07), mat_steel, root, bevel=0.01)
    add_box("PitCrossTop", (0.0, 2.49, 0.74), (0.94, 0.08, 0.08), mat_steel, root, bevel=0.015)
    add_box("PitCrossMid", (0.0, 2.50, 0.52), (0.96, 0.09, 0.08), mat_steel, root, bevel=0.015)
    add_box("PitCrossBot", (0.0, 2.47, 0.32), (0.92, 0.08, 0.07), mat_steel, root, bevel=0.015)

    # Rear wing spoiler + uprights + diffuser + twin dual exhaust tips
    add_box("RearSpoilerWing", (0.0, -2.18, 1.11), (1.88, 0.30, 0.06), mat_steel, root, rot=(-0.16, 0.0, 0.0), bevel=0.015)
    for sgn in (-1.0, 1.0):
        add_box(f"SpoilerEndplate_{sgn}", (sgn * 0.94, -2.18, 1.12), (0.04, 0.34, 0.14), mat_steel, root, bevel=0.01)
        add_box(f"SpoilerStrut_{sgn}", (sgn * 0.58, -2.14, 0.98), (0.07, 0.18, 0.22), mat_steel, root, rot=(-0.14, 0.0, 0.0), bevel=0.01)
        for ex_off in (-0.09, 0.09):
            add_cyl(
                f"ExhaustTip_{sgn}_{ex_off}",
                (sgn * 0.62 + ex_off, -2.42, 0.31),
                0.055,
                0.18,
                mat_steel,
                root,
                rot=(math.pi / 2, 0.0, 0.0),
                verts=12,
            )
    add_box("RearDiffuser", (0.0, -2.35, 0.30), (1.72, 0.18, 0.14), mat_steel, root, bevel=0.02)
    # Low-profile roof lightbar mount rail + trunk whip antenna
    add_box("LightbarRail", (0.0, 0.02, 1.38), (1.28, 0.22, 0.05), mat_steel, root, bevel=0.01)
    add_cyl("PatrolAntenna", (0.48, -1.78, 1.24), 0.012, 0.64, mat_steel, root, rot=(-0.14, 0.0, 0.0), verts=8)

    # --- 4. RAKED FASTBACK GLASS (DarkGlass, matching A/C pillar slopes!) ---
    add_box("Windshield", (0.0, 0.56, 1.06), (1.32, 0.64, 0.06), mat_glass, root, rot=(-0.68, 0.0, 0.0))
    add_box("RearFastbackGlass", (0.0, -1.16, 1.125), (1.24, 0.86, 0.045), mat_glass, root, rot=(0.43, 0.0, 0.0))
    # Inner greenhouse block keeps side silhouette watertight behind angled A/C pillars
    add_box("GreenhouseCore", (0.0, -0.22, 1.05), (1.38, 0.92, 0.42), mat_glass, root)
    for sgn in (-1.0, 1.0):
        add_box(f"QuarterGlass_{sgn}", (sgn * 0.70, -0.86, 1.02), (0.08, 0.44, 0.28), mat_glass, root, rot=(0.30, 0.0, 0.0))

    # --- 5. CRISP "STATE PATROL / INTERCEPTOR" DECAL PLAQUES (flush proud, zero clipping) ---
    add_textured_plane(
        "InterceptorDecalL",
        (-1.005, 0.0, 0.575),
        1.52,
        0.38,
        mat_decal,
        root,
        rot=(math.pi / 2, 0.0, -math.pi / 2),
    )
    add_textured_plane(
        "InterceptorDecalR",
        (1.005, 0.0, 0.575),
        1.52,
        0.38,
        mat_decal,
        root,
        rot=(math.pi / 2, 0.0, math.pi / 2),
    )
    add_textured_plane(
        "InterceptorDecalRear",
        (0.0, -2.405, 0.58),
        0.96,
        0.28,
        mat_decal,
        root,
        rot=(math.pi / 2, 0.0, 0.0),
    )

    # --- 6. WIDE PERFORMANCE TIRES & DEEP-DISH RIMS (r=0.37, grounded at Z = 0.0!) ---
    for wx, wy in ((-0.94, 1.46), (0.94, 1.46), (-0.94, -1.44), (0.94, -1.44)):
        sgn = -1.0 if wx < 0 else 1.0
        add_cyl(
            f"Tire_{wx}_{wy}",
            (wx, wy, 0.37),
            0.37,
            0.30,
            mat_tire,
            root,
            rot=(0.0, math.pi / 2, 0.0),
            verts=22,
        )
        add_cyl(
            f"RimDish_{wx}_{wy}",
            (wx + sgn * 0.07, wy, 0.37),
            0.23,
            0.18,
            mat_rim,
            root,
            rot=(0.0, math.pi / 2, 0.0),
            verts=16,
        )
        add_torus(
            f"RimLip_{wx}_{wy}",
            (wx + sgn * 0.145, wy, 0.37),
            0.23,
            0.032,
            mat_rim,
            root,
            rot=(0.0, math.pi / 2, 0.0),
            maj_segs=16,
            min_segs=6,
        )
        add_cyl(
            f"RimCap_{wx}_{wy}",
            (wx + sgn * 0.16, wy, 0.37),
            0.09,
            0.06,
            mat_rim,
            root,
            rot=(0.0, math.pi / 2, 0.0),
            verts=10,
        )

    # --- 7. AGGRESSIVE LED HEADLIGHTS & LOW-PROFILE V-CHEVRON STROBES (LightRed / LightBlue) ---
    for sgn in (-1.0, 1.0):
        add_box(f"HeadlampMain_{sgn}", (sgn * 0.72, 2.34, 0.56), (0.34, 0.08, 0.12), mat_head, root, bevel=0.015)
        add_box(f"FogLight_{sgn}", (sgn * 0.74, 2.33, 0.38), (0.18, 0.07, 0.07), mat_head, root, bevel=0.01)

    # Left crimson V-chevron roof bar, wig-wag grille, rear trunk deck & wide muscle taillight
    add_box("StrobeRoofRed", (-0.34, 0.02, 1.435), (0.56, 0.16, 0.085), mat_red, root, rot=(0.0, 0.0, 0.16), bevel=0.015)
    add_box("StrobeGrilleRed", (-0.24, 2.36, 0.54), (0.18, 0.05, 0.065), mat_red, root)
    add_box("StrobeDeckRed", (-0.38, -1.78, 0.99), (0.28, 0.08, 0.06), mat_red, root)
    add_box("TailBarRedL", (-0.70, -2.40, 0.70), (0.44, 0.06, 0.11), mat_red, root, bevel=0.012)

    # Right cobalt V-chevron roof bar, wig-wag grille, rear trunk deck & wide muscle taillight
    add_box("StrobeRoofBlue", (0.34, 0.02, 1.435), (0.56, 0.16, 0.085), mat_blue, root, rot=(0.0, 0.0, -0.16), bevel=0.015)
    add_box("StrobeGrilleBlue", (0.24, 2.36, 0.54), (0.18, 0.05, 0.065), mat_blue, root)
    add_box("StrobeDeckBlue", (0.38, -1.78, 0.99), (0.28, 0.08, 0.06), mat_blue, root)
    add_box("TailBarBlueR", (0.70, -2.40, 0.70), (0.44, 0.06, 0.11), mat_blue, root, bevel=0.012)

    # Join cleanly into exact 10 draw-call meshes (preserving BodyFront, BodyMid, LightRed, LightBlue!)
    join_children_by_material(
        root,
        name_by_mat={
            "InterceptorNavy": "BodyFront",
            "InterceptorTrim": "BodyMid",
            "HeavySteel": "HeavySteel",
            "DarkGlass": "Glass",
            "InterceptorDecal": "InterceptorDecals",
            "TireRubber": "Tires",
            "WheelSteel": "AlloyRims",
            "InterceptorHeadlight": "Headlights",
            "LightRed": "LightRed",
            "LightBlue": "LightBlue",
        },
    )

    total_meshes = sum(1 for o in bpy.data.objects if o.type == "MESH")
    glb_path = OUT_DIR / "state_interceptor.glb"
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
    bpy.ops.import_scene.gltf(filepath=str(OUT_DIR / "state_interceptor.glb"))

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
    bpy.context.active_object.data.energy = 140.0
    bpy.context.active_object.data.size = 5.0

    bpy.ops.object.camera_add(location=(4.6, 5.8, 1.85))
    cam = bpy.context.active_object
    scene.camera = cam
    cam.rotation_euler = (mathutils.Vector((0.0, 0.0, 0.72)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 38.0

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 28
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 640
    out_front = PREVIEW_DIR / "lookdev_state_interceptor_front.png"
    scene.render.filepath = str(out_front)
    bpy.ops.render.render(write_still=True)

    cam.location = mathutils.Vector((-4.8, -5.8, 1.95))
    cam.rotation_euler = (mathutils.Vector((0.0, -0.1, 0.72)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    out_rear = PREVIEW_DIR / "lookdev_state_interceptor_rear.png"
    scene.render.filepath = str(out_rear)
    bpy.ops.render.render(write_still=True)
    print("Rendered State Interceptor lookdev:", out_front, out_rear)


def main() -> None:
    build_state_interceptor()
    render_lookdev()


if __name__ == "__main__":
    main()
