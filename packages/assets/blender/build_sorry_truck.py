#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for upgraded, draw-call-optimized sorry_truck.glb and police_suv.glb.

Coordinate convention:
- Built in Blender with +Y = Forward, +Z = Up, +X = Right, ground at Z = 0.0.
- glTF export (export_yup=True) maps Blender (X, Y, Z) -> Three.js (X, Z, -Y),
  so in Three.js the exported models face -Z (standard forward), +Y up, ground at Y = 0.
"""
import math
import os
import sys
import tempfile
from pathlib import Path
import bmesh
import bpy

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common.uv_bake import (
    _pack_rgba_image,
    export_optimized_glb,
    make_amber_marker_mat,
    make_pbr_bone_mat,
    make_pbr_chrome_mat,
    make_pbr_metal_mat,
    make_pbr_paint_from_image,
    make_pbr_paint_mat,
    make_pbr_tire_mat,
    make_ruby_taillight_mat,
    render_turntable_sheet,
)

ROOT = Path(__file__).resolve().parent.parent
TEX_DIR = ROOT / "blender/textures"
OUT_DIR = ROOT / "public/assets/models"
PREVIEW_DIR = Path(os.environ.get("PREVIEW_DIR", tempfile.gettempdir()))


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(
    name: str,
    color: tuple[float, float, float, float],
    metallic: float = 0.0,
    roughness: float = 0.5,
    emission: tuple[float, float, float, float] | None = None,
    emission_strength: float = 0.0,
    image_path: Path | None = None,
    use_alpha: bool = False,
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
    if image_path is not None and image_path.exists():
        tex = nt.nodes.new("ShaderNodeTexImage")
        img = bpy.data.images.load(str(image_path), check_existing=True)
        img.pack()
        tex.image = img
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if use_alpha:
            nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
            if hasattr(mat, "blend_method"):
                mat.blend_method = "BLEND"
    return mat


def ensure_box_uvs(obj) -> None:
    """Assign clean cubic/box UV projection so procedural PBR albedo textures map crisply on every mesh."""
    if obj.type != "MESH" or not obj.data.polygons:
        return
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    else:
        mesh.uv_layers[0].name = "UVMap"
    uv_layer = mesh.uv_layers.active.data
    for poly in mesh.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            if ax >= ay and ax >= az:
                uv_layer[li].uv = (v.y * 0.45 + 0.5, v.z * 0.45 + 0.5)
            elif ay >= ax and ay >= az:
                uv_layer[li].uv = (v.x * 0.45 + 0.5, v.z * 0.45 + 0.5)
            else:
                uv_layer[li].uv = (v.x * 0.45 + 0.5, v.y * 0.45 + 0.5)


def normalize_uv_layer_name(obj) -> None:
    if obj.type != "MESH":
        return
    mesh = obj.data
    if mesh.uv_layers:
        mesh.uv_layers[0].name = "UVMap"


def add_box(name: str, loc, scale, mat, parent=None, rot=(0.0, 0.0, 0.0), bevel: float = 0.0, bevel_segs: int = 2, box_uv: bool = False):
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
    if box_uv:
        ensure_box_uvs(obj)
    else:
        normalize_uv_layer_name(obj)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def add_sphere(name: str, loc, scale, mat, parent=None, rot=(0.0, 0.0, 0.0), segs: int = 24, rings: int = 16, box_uv: bool = False):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for p in obj.data.polygons:
        p.use_smooth = True
    if box_uv:
        ensure_box_uvs(obj)
    else:
        normalize_uv_layer_name(obj)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def add_cyl(name: str, loc, radius: float, depth: float, mat, parent=None, rot=(0.0, 0.0, 0.0), verts: int = 20):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    for p in obj.data.polygons:
        p.use_smooth = True
    normalize_uv_layer_name(obj)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def add_torus(name: str, loc, major: float, minor: float, mat, parent=None, rot=(0.0, 0.0, 0.0), maj_segs: int = 20, min_segs: int = 10):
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
    normalize_uv_layer_name(obj)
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
    normalize_uv_layer_name(obj)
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
    normalize_uv_layer_name(obj)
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


def join_children_by_material(
    parent,
    exclude_names: set[str] | None = None,
    name_by_mat: dict[str, str] | None = None,
    prefix: str = "",
) -> list[bpy.types.Object]:
    """Join direct MESH children of `parent` sharing the exact same material into single draw-call meshes."""
    excluded = exclude_names or set()
    groups: dict[bpy.types.Material, list[bpy.types.Object]] = {}

    for obj in list(parent.children):
        if obj.type != "MESH" or obj.name in excluded or not obj.data.materials:
            continue
        mat = obj.data.materials[0]
        if mat is None:
            continue
        groups.setdefault(mat, []).append(obj)

    results: list[bpy.types.Object] = []
    for mat, objs in groups.items():
        if not objs:
            continue
        # Ensure consistent UV layer naming before joining so textured UVs never split
        any_uv = any(len(o.data.uv_layers) > 0 for o in objs)
        if any_uv:
            for o in objs:
                if len(o.data.uv_layers) == 0:
                    ensure_box_uvs(o)
                else:
                    o.data.uv_layers[0].name = "UVMap"

        bpy.ops.object.select_all(action="DESELECT")
        if len(objs) > 1:
            # Prefer a named target mesh as active if specified
            target_name = name_by_mat.get(mat.name) if name_by_mat else None
            active = next((o for o in objs if o.name == target_name), objs[0])
            for o in objs:
                o.select_set(True)
            bpy.context.view_layer.objects.active = active
            bpy.ops.object.join()
            joined = bpy.context.view_layer.objects.active
        else:
            joined = objs[0]

        joined.parent = parent
        if name_by_mat and mat.name in name_by_mat:
            joined.name = name_by_mat[mat.name]
        else:
            joined.name = f"{prefix}{mat.name}"
        joined.data.name = f"{joined.name}Mesh"
        results.append(joined)

    bpy.ops.object.select_all(action="DESELECT")
    return results


def join_specific_objects(objs: list[bpy.types.Object], active_obj: bpy.types.Object, parent) -> bpy.types.Object:
    """Join specific mesh objects into active_obj, preserving active_obj name, material, and parent."""
    mat = active_obj.data.materials[0]
    for o in objs:
        if len(o.data.materials) == 0:
            o.data.materials.append(mat)
        else:
            o.data.materials[0] = mat
        normalize_uv_layer_name(o)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active_obj
    bpy.ops.object.join()
    active_obj.parent = parent
    bpy.ops.object.select_all(action="DESELECT")
    return active_obj


def build_sorry_truck() -> None:
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    # Smooth cobalt metallic clearcoat sheet metal (ZERO repeating tile grid lines!)
    mat_blue = make_pbr_paint_mat(
        "TruckBlue",
        base_rgb=(0.030, 0.145, 0.48),
        flake_amp=0.055,
        roughness_range=(0.18, 0.28),
        metallic=0.80,
        panel_lines=False,
        wear=0.09,
        res=1024,
        seed=501,
    )
    mat_chrome = make_pbr_chrome_mat("Chrome", tint_rgb=(0.92, 0.94, 0.98), brush_amp=0.05, res=512, seed=509)
    mat_steel = make_pbr_metal_mat("DarkSteel", base_rgb=(0.12, 0.13, 0.16), metallic=0.82, scratch_amp=0.18, rust=0.06, res=512, seed=519)
    mat_hose_red = make_mat("BrakeHoseRed", (0.78, 0.09, 0.08, 1.0), metallic=0.05, roughness=0.52)
    mat_hose_blue = make_mat("BrakeHoseBlue", (0.08, 0.34, 0.84, 1.0), metallic=0.05, roughness=0.52)
    mat_tire = make_pbr_tire_mat("TireRubber", tread_style="knobby", res=512, seed=541)
    mat_rim_hot = make_pbr_chrome_mat("SteelRim", tint_rgb=(0.80, 0.83, 0.88), brush_amp=0.08, res=512, seed=547)
    mat_bone = make_pbr_bone_mat("SkullBone", base_albedo_path=TEX_DIR / "skull_bone_albedo.png", res=512, seed=557)
    mat_gum = make_mat("SkullGum", (0.46, 0.12, 0.14, 1.0), metallic=0.05, roughness=0.58)
    mat_cavity = make_mat("MouthCavity", (0.025, 0.01, 0.014, 1.0), metallic=0.0, roughness=0.95)
    mat_tongue = make_mat("PinkTongue", (0.86, 0.24, 0.34, 1.0), metallic=0.06, roughness=0.28)
    mat_tooth = make_mat("FangIvory", (0.97, 0.93, 0.82, 1.0), metallic=0.05, roughness=0.26)
    mat_shades = make_mat("NeonGreenFrame", (0.24, 0.98, 0.08, 1.0), metallic=0.10, roughness=0.18)
    mat_lens = make_mat(
        "SunglassesLens",
        (0.006, 0.095, 0.022, 1.0),
        metallic=0.72,
        roughness=0.05,
        emission=(0.008, 0.12, 0.020, 1.0),
        emission_strength=0.10,
    )
    mat_pupil = make_mat(
        "GlowingEyePupil",
        (0.10, 0.95, 0.14, 1.0),
        metallic=0.0,
        roughness=0.12,
        emission=(0.10, 0.98, 0.14, 1.0),
        emission_strength=4.2,
    )
    mat_glass = make_mat("CabGlass", (0.02, 0.038, 0.058, 1.0), metallic=0.68, roughness=0.05)
    if "Coat Weight" in mat_glass.node_tree.nodes["Principled BSDF"].inputs:
        mat_glass.node_tree.nodes["Principled BSDF"].inputs["Coat Weight"].default_value = 1.0
        mat_glass.node_tree.nodes["Principled BSDF"].inputs["Coat Roughness"].default_value = 0.03
    mat_bandana = make_pbr_paint_from_image(
        "BandanaBlack",
        TEX_DIR / "bandana_cloth.png",
        metallic=0.0,
        roughness_range=(0.76, 0.94),
        normal_strength=1.05,
        wear=0.08,
        seed=563,
        clearcoat=0.0,
    )
    mat_bandana_emblem = make_mat(
        "BandanaEmblem",
        (1.0, 1.0, 1.0, 1.0),
        metallic=0.0,
        roughness=0.76,
        image_path=TEX_DIR / "bandana_emblem.png",
        use_alpha=True,
    )
    mat_bumper = make_mat(
        "BumperImSorrry",
        (1.0, 1.0, 1.0, 1.0),
        metallic=0.45,
        roughness=0.34,
        image_path=TEX_DIR / "bumper_im_sorrry.png",
    )
    mat_mudflap = make_mat(
        "MudflapImSorrry",
        (1.0, 1.0, 1.0, 1.0),
        metallic=0.05,
        roughness=0.80,
        image_path=TEX_DIR / "mudflap_im_sorrry.png",
    )
    # Procedural crisp rear license plate reading "SORRRY!" (3 R's, ZERO "04"!)
    import numpy as np
    from build_the_pack_chopper import draw_text
    pl_arr = np.full((256, 512, 4), (242, 236, 222, 255), dtype=np.uint8)
    pl_arr[:14, :] = (20, 22, 28, 255)
    pl_arr[-14:, :] = (20, 22, 28, 255)
    pl_arr[:, :14] = (20, 22, 28, 255)
    pl_arr[:, -14:] = (20, 22, 28, 255)
    pl_arr[14:64, 14:-14] = (176, 24, 24, 255)
    draw_text(pl_arr, "SORRRY!", 256, 98, 10, 16, (18, 22, 34, 255), gap=2)
    plate_img = _pack_rgba_image("SorrryPlateTex", pl_arr.astype(np.float32) / 255.0, colorspace="sRGB", alpha=False)
    mat_plate = make_mat("LicensePlate", (1.0, 1.0, 1.0, 1.0), metallic=0.22, roughness=0.32)
    pl_nt = mat_plate.node_tree
    pl_tex = pl_nt.nodes.new("ShaderNodeTexImage")
    pl_tex.image = plate_img
    pl_nt.links.new(pl_tex.outputs["Color"], pl_nt.nodes["Principled BSDF"].inputs["Base Color"])
    mat_headlight = make_mat(
        "Headlight",
        (1.0, 0.96, 0.86, 1.0),
        metallic=0.1,
        roughness=0.08,
        emission=(1.0, 0.92, 0.72, 1.0),
        emission_strength=4.2,
    )
    mat_taillight = make_ruby_taillight_mat("Taillight")
    mat_amber = make_amber_marker_mat("AmberMarker")
    # Damage scuff / crack / scorch materials (unified dark soot/crack keeps mesh budget <= 42!)
    mat_scorch = make_mat("DamageScorch", (0.06, 0.048, 0.042, 1.0), metallic=0.14, roughness=0.93)
    mat_lens_crack = make_mat(
        "LensCrack",
        (0.92, 1.0, 0.86, 1.0),
        metallic=0.2,
        roughness=0.1,
        emission=(0.7, 1.0, 0.55, 1.0),
        emission_strength=3.2,
    )
    mat_headlight_broken = make_mat(
        "HeadlightBrokenGlass",
        (0.025, 0.032, 0.045, 1.0),
        metallic=0.72,
        roughness=0.14,
    )

    root = add_empty("TruckRoot", (0.0, 0.0, 0.0))

    # --- 1. CHASSIS & SLEEPER CAB ---
    add_box("ChassisRailL", (-0.52, -0.35, 0.62), (0.20, 5.45, 0.28), mat_steel, root, bevel=0.03)
    add_box("ChassisRailR", (0.52, -0.35, 0.62), (0.20, 5.45, 0.28), mat_steel, root, bevel=0.03)
    add_box("RearCrossmember", (0.0, -2.96, 0.72), (1.92, 0.16, 0.28), mat_steel, root, bevel=0.03)
    add_box("ChassisDeck", (0.0, -1.65, 0.78), (1.42, 2.55, 0.14), mat_steel, root, bevel=0.02)
    # Angled forged fifth wheel plate with rear horseshoe slot
    add_box("FifthWheel", (0.0, -1.75, 0.91), (0.94, 0.86, 0.10), mat_steel, root, rot=(0.06, 0.0, 0.0), bevel=0.03)
    add_box("FifthWheelForkL", (-0.28, -2.08, 0.89), (0.28, 0.34, 0.09), mat_steel, root, rot=(0.12, 0.0, 0.0), bevel=0.02)
    add_box("FifthWheelForkR", (0.28, -2.08, 0.89), (0.28, 0.34, 0.09), mat_steel, root, rot=(0.12, 0.0, 0.0), bevel=0.02)
    add_cyl("FifthWheelPin", (0.0, -1.72, 0.97), 0.12, 0.05, mat_chrome, root, verts=14)

    # Metallic blue sleeper cab with lowered clean aero roof fairing & headache rack (clear of bandana knot!)
    add_box("SleeperCab", (0.0, -0.45, 1.88), (2.28, 1.78, 2.02), mat_blue, root, bevel=0.14, bevel_segs=3, box_uv=True)
    add_box("SleeperRoofFairing", (0.0, -0.58, 2.94), (2.10, 1.44, 0.18), mat_blue, root, bevel=0.08, bevel_segs=3, box_uv=True)
    add_box("SleeperAeroCap", (0.0, -0.86, 3.04), (1.96, 0.86, 0.14), mat_blue, root, rot=(-0.18, 0.0, 0.0), bevel=0.05, bevel_segs=2, box_uv=True)
    # Chrome rear headache rack standing clear behind sleeper on L-brackets
    for rx in (-0.98, 0.98):
        add_cyl(f"HeadachePost_{rx}", (rx, -1.49, 1.94), 0.055, 2.16, mat_chrome, root, verts=12)
        add_box(f"HeadacheBracket_{rx}", (rx, -1.40, 1.06), (0.10, 0.22, 0.14), mat_steel, root, bevel=0.015)
        add_box(f"CabGrabHandle_{rx}", (rx * 1.12, -1.36, 1.86), (0.045, 0.06, 0.72), mat_chrome, root, bevel=0.012)
    add_box("HeadacheTopBar", (0.0, -1.49, 2.98), (2.06, 0.10, 0.10), mat_chrome, root, bevel=0.02)
    add_box("HeadacheMidBar", (0.0, -1.49, 2.02), (1.96, 0.08, 0.08), mat_chrome, root, bevel=0.015)
    add_box("HeadacheBotBar", (0.0, -1.49, 1.06), (1.96, 0.10, 0.10), mat_chrome, root, bevel=0.02)
    for lx in (-0.72, -0.48, -0.24, 0.0, 0.24, 0.48, 0.72):
        add_box(f"HeadacheLouver_{lx}", (lx, -1.49, 2.50), (0.032, 0.06, 0.92), mat_steel, root)
    for lx in (-0.86, 0.86):
        add_box(f"HeadacheLamp_{lx}", (lx, -1.55, 2.98), (0.14, 0.04, 0.07), mat_amber, root, bevel=0.01)
    add_box("HeadacheCenterLamp", (0.0, -1.55, 2.98), (0.20, 0.04, 0.07), mat_taillight, root, bevel=0.01)
    # Rear chassis tandem axles, differentials, air-ride bellows & chrome quarter-fenders
    for a_idx, ry in enumerate((-1.25, -2.35), 1):
        add_cyl(f"RearAxleTube_{a_idx}", (0.0, ry, 0.56), 0.10, 1.98, mat_steel, root, rot=(0.0, math.pi / 2, 0.0), verts=12)
        add_sphere(f"DiffPumpkin_{a_idx}", (0.0, ry, 0.56), (0.22, 0.24, 0.22), mat_steel, root, segs=14, rings=10)
        for sgn in (-1.0, 1.0):
            add_cyl(f"AirBag_{a_idx}_{sgn}", (sgn * 0.62, ry + 0.26, 0.58), 0.14, 0.26, mat_steel, root, verts=12)
    for sgn in (-1.0, 1.0):
        add_box(f"QuarterFenderTop_{sgn}", (sgn * 1.04, -0.78, 1.18), (0.64, 0.58, 0.05), mat_chrome, root, rot=(0.24, 0.0, 0.0), bevel=0.015)
        add_box(f"QuarterFenderDrop_{sgn}", (sgn * 1.04, -0.58, 0.90), (0.64, 0.05, 0.44), mat_chrome, root, rot=(-0.20, 0.0, 0.0), bevel=0.015)
        add_cyl(f"FifthWheelHandle_{sgn}", (sgn * 0.64, -1.75, 0.90), 0.025, 0.42, mat_chrome, root, rot=(0.0, math.pi / 2, 0.0), verts=8)
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        add_box(f"SideStorageHatch{side}", (sgn * 1.145, -0.96, 1.32), (0.03, 0.52, 0.46), mat_steel, root, bevel=0.015)
        add_box(f"SideStorageTLatch{side}", (sgn * 1.165, -0.96, 1.16), (0.025, 0.10, 0.035), mat_chrome, root, bevel=0.006)
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        add_box(f"VisorBracket{side}", (sgn * 0.96, -0.34, 3.04), (0.06, 0.24, 0.14), mat_chrome, root, bevel=0.015)
        add_box(f"SideRainVisor{side}", (sgn * 1.18, -0.14, 2.57), (0.10, 0.84, 0.08), mat_blue, root, rot=(0.0, sgn * 0.26, 0.0), bevel=0.02, box_uv=True)
        add_box(f"SideVisorTrim{side}", (sgn * 1.22, -0.14, 2.54), (0.03, 0.82, 0.025), mat_chrome, root)

    # Sleeper seam trim rails, reflective tinted windows with rubber gaskets, and bunk latches
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        add_box(f"CabWindow{side}", (sgn * 1.14, -0.15, 2.20), (0.05, 0.74, 0.66), mat_glass, root, bevel=0.015)
        add_box(f"CabWindowFrameT{side}", (sgn * 1.155, -0.15, 2.53), (0.042, 0.78, 0.045), mat_steel, root, bevel=0.008)
        add_box(f"CabWindowFrameB{side}", (sgn * 1.155, -0.15, 1.87), (0.042, 0.78, 0.045), mat_steel, root, bevel=0.008)
        add_box(f"SleeperBeltTrim{side}", (sgn * 1.155, -0.45, 1.62), (0.035, 1.72, 0.055), mat_chrome, root, bevel=0.01)
        add_box(f"SleeperUpperTrim{side}", (sgn * 1.155, -0.45, 2.74), (0.035, 1.66, 0.045), mat_chrome, root, bevel=0.01)
        add_box(f"SleeperLowerTrim{side}", (sgn * 1.155, -0.45, 1.02), (0.035, 1.68, 0.05), mat_chrome, root, bevel=0.01)
        add_box(f"SleeperCornerRear{side}", (sgn * 1.14, -1.32, 1.88), (0.05, 0.05, 1.84), mat_chrome, root, bevel=0.015)
        add_box(f"SleeperCornerSeam{side}", (sgn * 1.14, -0.68, 1.88), (0.04, 0.04, 1.74), mat_steel, root, bevel=0.01)
        add_box(f"BunkDoorHandle{side}", (sgn * 1.17, -0.96, 1.38), (0.04, 0.14, 0.05), mat_chrome, root, bevel=0.01)
        add_box(f"BunkStepLatch{side}", (sgn * 1.17, -0.02, 1.48), (0.04, 0.12, 0.06), mat_chrome, root, bevel=0.01)
    add_box("SleeperRearTrimTop", (0.0, -1.35, 2.74), (2.26, 0.04, 0.045), mat_chrome, root, bevel=0.01)
    add_box("SleeperRearTrimMid", (0.0, -1.35, 1.62), (2.26, 0.04, 0.055), mat_chrome, root, bevel=0.01)
    add_box("SleeperRearTrimBot", (0.0, -1.35, 1.02), (2.26, 0.04, 0.05), mat_chrome, root, bevel=0.01)
    add_box("SleeperRearWindow", (0.0, -1.35, 2.22), (0.86, 0.04, 0.42), mat_glass, root, bevel=0.015)
    add_box("SleeperRearWinFrame", (0.0, -1.365, 2.22), (0.94, 0.032, 0.48), mat_steel, root, bevel=0.01)

    # Rear cab spring-tender bracket + bulkhead fittings + anchored coiled red/blue air-brake hoses -> gladhand dock
    add_box("HoseTenderBar", (0.0, -1.49, 2.02), (0.88, 0.08, 0.06), mat_chrome, root, bevel=0.012)
    add_box("GladhandDock", (0.0, -1.52, 0.90), (0.86, 0.16, 0.12), mat_steel, root, bevel=0.018)
    for idx, (hx, hmat) in enumerate(((-0.30, mat_hose_red), (0.30, mat_hose_blue))):
        add_cyl(f"HoseBulkhead_{idx}", (hx, -1.49, 1.93), 0.042, 0.14, mat_chrome, root, verts=10)
        add_cyl(f"HoseTopLead_{idx}", (hx, -1.52, 1.84), 0.024, 0.14, hmat, root, verts=8)
        for k in range(5):
            add_torus(
                f"BrakeCoil_{idx}_{k}",
                (hx, -1.56, 1.24 + k * 0.115),
                0.072,
                0.022,
                hmat,
                root,
                rot=(0.28, 0.0, 0.0),
                maj_segs=18,
                min_segs=8,
            )
        add_cyl(f"HoseBotLead_{idx}", (hx, -1.54, 1.07), 0.024, 0.24, hmat, root, verts=8)
        add_cyl(f"GladhandPlug_{idx}", (hx, -1.52, 0.95), 0.045, 0.08, mat_chrome, root, verts=10)

    # Twin chrome air-cleaner drums flanking the hood
    for side, sx in (("L", -1.24), ("R", 1.24)):
        add_cyl(f"AirCleaner{side}", (sx, 0.56, 1.66), 0.21, 0.88, mat_chrome, root, verts=18)
        add_cyl(f"AirCleanerCap{side}", (sx, 0.56, 2.12), 0.23, 0.10, mat_steel, root, verts=18)
        add_cyl(f"AirCleanerStrp{side}", (sx, 0.56, 1.50), 0.225, 0.07, mat_steel, root, verts=18)

    # Twin chrome roof air horns on bolted mounting pedestals
    for side, sx in (("L", -0.88), ("R", 0.88)):
        add_box(f"AirHornMount_{side}", (sx, 0.16, 3.04), (0.08, 0.22, 0.14), mat_chrome, root, bevel=0.015)
        add_cyl(f"AirHorn{side}Body", (sx, 0.25, 3.12), 0.055, 0.82, mat_chrome, root, rot=(math.pi / 2, 0.0, 0.0), verts=14)
        add_cone(f"AirHorn{side}Bell", (sx, 0.72, 3.12), 0.11, 0.05, 0.20, mat_chrome, root, rot=(math.pi / 2, 0.0, 0.0), verts=14)

    # Blue front wheel fenders + curved wheel-arch flares flanking the skull grille
    headlight_intact_l = add_empty("HeadlightIntactL", (0.0, 0.0, 0.0), root)
    headlight_intact_r = add_empty("HeadlightIntactR", (0.0, 0.0, 0.0), root)
    headlight_broken_l = add_empty("HeadlightBrokenL", (0.0, 0.0, 0.0), root)
    headlight_broken_r = add_empty("HeadlightBrokenR", (0.0, 0.0, 0.0), root)
    for side, sx in (("L", -1.06), ("R", 1.06)):
        sgn = -1.0 if side == "L" else 1.0
        hl_intact_grp = headlight_intact_l if side == "L" else headlight_intact_r
        hl_broken_grp = headlight_broken_l if side == "L" else headlight_broken_r
        add_box(f"FenderF{side}", (sx, 1.48, 1.08), (0.64, 1.56, 0.72), mat_blue, root, bevel=0.11, box_uv=True)
        add_box(f"FenderFlare{side}", (sx * 1.24, 1.55, 1.18), (0.14, 1.38, 0.22), mat_steel, root, bevel=0.04)
        add_box(f"FenderTrim{side}", (sgn * 1.39, 1.48, 1.22), (0.04, 1.42, 0.04), mat_chrome, root, bevel=0.01)
        add_box(f"HeadlightBezel{side}", (sx * 1.02, 2.25, 1.05), (0.44, 0.08, 0.24), mat_chrome, root, bevel=0.02)
        # Intact glowing warm headlight lens pane (toggled independently per side L/R)
        add_box(f"Headlight{side}", (sx * 1.02, 2.29, 1.05), (0.36, 0.06, 0.18), mat_headlight, hl_intact_grp, bevel=0.02)
        # Broken headlight: dead dark shattered glass + sharp crack ribs + snapped dangling bar joined into 1 mesh
        bp = add_box(f"HeadlightBrokenPane{side}", (sx * 1.02, 2.285, 1.05), (0.36, 0.055, 0.18), mat_headlight_broken, hl_broken_grp, bevel=0.015)
        ca = add_box(f"HeadlightCrackA{side}", (sx * 1.02 + sgn * 0.04, 2.316, 1.06), (0.28, 0.012, 0.018), mat_headlight_broken, hl_broken_grp, rot=(0.0, sgn * 0.56, 0.0))
        cb = add_box(f"HeadlightCrackB{side}", (sx * 1.02 - sgn * 0.05, 2.316, 1.03), (0.20, 0.012, 0.016), mat_headlight_broken, hl_broken_grp, rot=(0.0, -sgn * 0.72, 0.0))
        tilt = 0.58 if side == "L" else -0.44
        dt = add_box(f"DanglingBezelTop{side}", (sx * 1.02 + sgn * 0.03, 2.33, 0.90), (0.44, 0.038, 0.040), mat_headlight_broken, hl_broken_grp, rot=(0.14, tilt, 0.10 * sgn), bevel=0.008)
        ds = add_box(f"DanglingBezelSide{side}", (sx * 1.02 + sgn * 0.19, 2.34, 0.80), (0.040, 0.038, 0.22), mat_headlight_broken, hl_broken_grp, rot=(0.16, tilt * 0.85, 0.14 * sgn), bevel=0.008)
        broken_joined = join_specific_objects([bp, ca, cb, dt, ds], bp, hl_broken_grp)
        broken_joined.name = f"HeadlightBroken{side}_Mesh"
        broken_joined.data.name = f"HeadlightBroken{side}_MeshData"
        add_box(f"TurnSignal{side}", (sx * 1.28, 2.24, 1.05), (0.10, 0.08, 0.16), mat_amber, root, bevel=0.01)

    # Side mirrors with twin chrome support bars
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        add_box(f"MirrorArmTop{side}", (sgn * 1.38, 0.35, 2.34), (0.46, 0.05, 0.05), mat_chrome, root)
        add_box(f"MirrorArmBot{side}", (sgn * 1.38, 0.35, 1.98), (0.46, 0.05, 0.05), mat_chrome, root)
        add_box(f"Mirror{side}", (sgn * 1.59, 0.32, 2.18), (0.08, 0.20, 0.50), mat_chrome, root, bevel=0.02)

    # Chrome fuel tanks with diamond-plate boarding steps & heavy-duty retention straps + frame hangers
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        add_cyl(f"FuelTank{side}", (sgn * 1.08, -0.40, 0.72), 0.34, 1.42, mat_chrome, root, rot=(math.pi / 2, 0.0, 0.0))
        add_cyl(f"FuelCap{side}", (sgn * 1.26, 0.14, 1.02), 0.065, 0.08, mat_chrome, root, verts=12)
        add_box(f"TankStepTop{side}", (sgn * 1.36, -0.40, 0.88), (0.20, 1.28, 0.06), mat_steel, root, bevel=0.01)
        add_box(f"TankStepBot{side}", (sgn * 1.42, -0.40, 0.52), (0.20, 1.28, 0.06), mat_steel, root, bevel=0.01)
        for idx, sy in enumerate((-0.88, -0.40, 0.08)):
            add_torus(f"TankStrap{side}_{idx}", (sgn * 1.08, sy, 0.72), 0.348, 0.036, mat_steel, root, rot=(math.pi / 2, 0.0, 0.0))
            add_box(f"TankStrapLug{side}_{idx}", (sgn * 1.43, sy, 0.72), (0.07, 0.08, 0.10), mat_chrome, root, bevel=0.012)
            add_box(f"TankHanger{side}_{idx}", (sgn * 0.78, sy, 0.68), (0.36, 0.07, 0.14), mat_steel, root, bevel=0.015)

    # Twin tall chrome vertical exhaust stacks with curved lower elbows & mounting clamps
    # Right stack pivots on StackRightPivot at the elbow so heavy side slams bend it outward cleanly!
    stack_right_pivot = add_empty("StackRightPivot", (1.18, -0.82, 1.08), root)
    for side, sx in (("L", -1.24), ("R", 1.24)):
        sgn = -1.0 if side == "L" else 1.0
        st_parent = stack_right_pivot if side == "R" else root
        ox, oy, oz = (1.18, -0.82, 1.08) if side == "R" else (0.0, 0.0, 0.0)
        add_cyl(f"StackPipe{side}", (sx - ox, -0.82 - oy, 2.52 - oz), 0.11, 2.95, mat_chrome, st_parent, verts=16)
        add_cyl(f"StackElbow{side}", (sx - sgn * 0.18 - ox, -0.82 - oy, 1.08 - oz), 0.10, 0.42, mat_chrome, st_parent, rot=(0.0, math.pi / 2, 0.0), verts=14)
        add_cyl(f"StackShield{side}", (sx - ox, -0.82 - oy, 2.05 - oz), 0.158, 1.38, mat_steel, st_parent, verts=16)
        for cz in (1.42, 2.08, 2.68):
            add_torus(f"StackClamp{side}_{cz}", (sx - ox, -0.82 - oy, cz - oz), 0.162, 0.024, mat_chrome, st_parent, maj_segs=14, min_segs=6)
        add_cyl(f"StackTip{side}Mesh", (sx - ox, -0.88 - oy, 4.02 - oz), 0.115, 0.28, mat_chrome, st_parent, rot=(0.35, 0.0, 0.0), verts=16)
        add_cyl(f"StackBaffle{side}", (sx - ox, -0.92 - oy, 4.11 - oz), 0.095, 0.08, mat_steel, st_parent, rot=(0.35, 0.0, 0.0), verts=14)
        add_empty(f"StackTip{side}", (sx - ox, -0.92 - oy, 4.15 - oz), st_parent)

    # --- 2. FRONT BUMPER ("I'M SORRRY!") hinged at left bolt anchor (-1.05, 2.48, 0.68) so right side droops ---
    bp_x, bp_y, bp_z = -1.05, 2.48, 0.68
    bumper_pivot = add_empty("FrontBumperPivot", (bp_x, bp_y, bp_z), root)
    fb_body = add_box("FrontBumperBody", (0.0 - bp_x, 2.48 - bp_y, 0.68 - bp_z), (2.74, 0.38, 0.58), mat_steel, bumper_pivot, bevel=0.045)
    fb_lip = add_box("FrontBumperChromeLip", (0.0 - bp_x, 2.66 - bp_y, 0.96 - bp_z), (2.76, 0.08, 0.045), mat_steel, bumper_pivot, bevel=0.015)
    fb_low = add_box("FrontBumperChromeLow", (0.0 - bp_x, 2.66 - bp_y, 0.40 - bp_z), (2.76, 0.08, 0.045), mat_steel, bumper_pivot, bevel=0.015)
    fb_parts = [fb_body, fb_lip, fb_low]
    for tx in (-0.98, 0.98):
        fb_parts.append(add_torus(f"FrontTowHook_{tx}", (tx - bp_x, 2.68 - bp_y, 0.49 - bp_z), 0.08, 0.026, mat_steel, bumper_pivot, rot=(0.0, math.pi / 2, 0.0), maj_segs=12, min_segs=6))
    for bx in (-1.28, -0.86, 0.86, 1.28):
        fb_parts.append(add_cyl(f"BumperBolt_{bx}", (bx - bp_x, 2.69 - bp_y, 0.96 - bp_z), 0.024, 0.03, mat_steel, bumper_pivot, rot=(math.pi / 2, 0.0, 0.0), verts=8))
    fb_frame = join_specific_objects(fb_parts, fb_body, bumper_pivot)
    fb_frame.name = "FrontBumper_Frame"
    fb_frame.data.name = "FrontBumper_FrameMesh"
    add_textured_plane(
        "FrontBumperSign",
        (0.0 - bp_x, 2.685 - bp_y, 0.68 - bp_z),
        2.64,
        0.52,
        mat_bumper,
        bumper_pivot,
        rot=(math.pi / 2, 0.0, math.pi),
    )

    # Rear license plate ("SORRRY!") + chrome frame + reverse pods
    add_box("RearPlateFrame", (0.0, -3.05, 0.72), (0.56, 0.04, 0.30), mat_chrome, root, bevel=0.01)
    add_textured_plane(
        "RearLicensePlate",
        (0.0, -3.076, 0.72),
        0.50,
        0.25,
        mat_plate,
        root,
        rot=(math.pi / 2, 0.0, 0.0),
    )
    for tx in (-0.38, 0.38):
        add_torus(f"RearTowShackle_{tx}", (tx, -3.06, 0.60), 0.07, 0.022, mat_steel, root, rot=(0.0, math.pi / 2, 0.0), maj_segs=10, min_segs=6)

    for side, sx in (("L", -0.82), ("R", 0.82)):
        sgn = -1.0 if side == "L" else 1.0
        # Mudflap hanger bar, chrome weight bar, gusset brace, bolts & frame mount
        add_box(f"MudflapHangerBar{side}", (sx, -2.99, 0.89), (0.76, 0.09, 0.08), mat_chrome, root, bevel=0.015)
        add_box(f"MudflapMount{side}", (sgn * 0.52, -2.94, 0.82), (0.14, 0.22, 0.22), mat_steel, root, bevel=0.02)
        add_cyl(f"MudflapBrace{side}", (sgn * 0.72, -2.84, 0.78), 0.026, 0.36, mat_steel, root, rot=(0.95, 0.0, sgn * 0.45), verts=10)
        add_box(f"MudflapWeight{side}", (sx, -3.05, 0.22), (0.64, 0.035, 0.06), mat_chrome, root, bevel=0.01)
        for rx in (-0.22, 0.0, 0.22):
            add_cyl(f"MudflapBolt{side}_{rx}", (sx + rx, -3.055, 0.89), 0.02, 0.03, mat_steel, root, rot=(math.pi / 2, 0.0, 0.0), verts=8)
        add_box(f"MudflapBack{side}", (sx, -3.02, 0.52), (0.64, 0.05, 0.68), mat_steel, root)
        add_textured_plane(
            f"MudflapSign{side}",
            (sx, -3.055, 0.52),
            0.60,
            0.64,
            mat_mudflap,
            root,
            rot=(math.pi / 2, 0.0, 0.0),
        )
        add_box(f"TaillightGrommet{side}", (sx, -2.99, 0.99), (0.48, 0.08, 0.24), mat_steel, root, bevel=0.025)
        add_box(f"TaillightBezel{side}", (sx, -3.01, 0.99), (0.42, 0.07, 0.19), mat_chrome, root, bevel=0.015)
        add_box(f"Taillight{side}", (sx, -3.045, 0.99), (0.36, 0.055, 0.13), mat_taillight, root, bevel=0.018)

    # --- 3. CC0 ANATOMICAL SCULPTED SKULL CAB (Khronos ScatteringSkull CC0 + articulated jaw + sculpted tongue) ---
    # Radiator grille tucked cleanly behind the lower jaw cavity (zero protrusion into open mouth sides!)
    add_box("ThroatCavity", (0.0, 1.38, 1.56), (0.88, 0.72, 0.92), mat_cavity, root)
    add_box("GrilleCrown", (0.0, 1.38, 1.66), (1.12, 0.10, 0.065), mat_chrome, root, bevel=0.014, bevel_segs=1)
    add_box("GrilleSill", (0.0, 1.38, 1.00), (1.12, 0.10, 0.065), mat_chrome, root, bevel=0.014, bevel_segs=1)
    for sgn in (-1.0, 1.0):
        add_box(f"GrilleCheek{sgn}", (sgn * 0.56, 1.38, 1.33), (0.075, 0.10, 0.72), mat_chrome, root, rot=(0.0, sgn * 0.06, 0.0), bevel=0.014, bevel_segs=1)
    for i in range(5):
        gx = -0.36 + i * 0.18
        add_box(f"GrilleSlat_{i}", (gx, 1.36, 1.33), (0.044, 0.06, 0.64), mat_chrome, root, bevel=0.010, bevel_segs=1)

    import mathutils

    skull_asset = ROOT / "blender/assets/skull_base_cc0.glb"
    existing_names = set(bpy.data.objects.keys())
    bpy.ops.import_scene.gltf(filepath=str(skull_asset))
    imported_objs = [o for o in bpy.data.objects if o.name not in existing_names]
    skull_upper = next(o for o in imported_objs if "Upper" in o.name)
    skull_mandible = next(o for o in imported_objs if "Mandible" in o.name)
    for o in imported_objs:
        if o not in (skull_upper, skull_mandible):
            bpy.data.objects.remove(o, do_unlink=True)

    # Clear transforms & preserve the exact UV-atlas baked AO coordinates (never overwrite with box/spherical UVs!)
    sk_scale = mathutils.Vector((2.66, 1.88, 2.08))
    sk_offset = mathutils.Vector((0.0, 1.28, 1.08))

    for sk_obj, sk_name in ((skull_upper, "SculptedSkullUpper"), (skull_mandible, "SculptedMandible")):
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
    bpy.context.view_layer.update()

    # Build BVH helper on SkullUpper so shades, bandana, emblem, & damage decals conform snugly with zero floating!
    skull_bvh = mathutils.bvhtree.BVHTree.FromObject(skull_upper, bpy.context.evaluated_depsgraph_get())

    def project_onto_skull(pt: tuple[float, float, float], offset: float = 0.0) -> tuple[mathutils.Vector, mathutils.Vector]:
        co = mathutils.Vector(pt)
        hit, norm, _idx, _dist = skull_bvh.find_nearest(co)
        if hit is None:
            return co, mathutils.Vector((0.0, 1.0, 0.0))
        return hit + norm * offset, norm

    # Dark inner orbital & nasal backing tucked deeply inside skull recesses so side view stays spotless
    add_sphere("OrbitBackingL", (-0.38, 1.88, 2.34), (0.26, 0.20, 0.22), mat_cavity, root)
    add_sphere("OrbitBackingR", (0.38, 1.88, 2.34), (0.26, 0.20, 0.22), mat_cavity, root)
    add_sphere("NasalBacking", (0.0, 2.08, 2.04), (0.20, 0.22, 0.26), mat_cavity, root)
    add_box("CraniumBacking", (0.0, 1.48, 2.04), (1.18, 0.72, 0.78), mat_cavity, root)

    # Compute exact TMJ condyle joint from the real imported mandible's posterior vertices
    condyle_vs = sorted(skull_mandible.data.vertices, key=lambda v: v.co.y)[:60]
    pivot_y = sum(v.co.y for v in condyle_vs) / len(condyle_vs)
    pivot_z = sum(v.co.z for v in condyle_vs) / len(condyle_vs)
    jaw_pivot = add_empty("JawPivot", (0.0, pivot_y, pivot_z), root)
    # Offset mandible verts into JawPivot local frame so rotation.x = 0 matches closed skull cleanly!
    piv_vec = mathutils.Vector((0.0, pivot_y, pivot_z))
    for v in skull_mandible.data.vertices:
        v.co -= piv_vec
    skull_mandible.data.update()
    skull_mandible.parent = jaw_pivot

    # Organic curved PinkTongue with subtle center groove nestled cleanly inside the lower jaw floor
    bm_t = bmesh.new()
    t_rings = []
    # Directly in JawPivot local coordinates, raised slightly so it reads vividly inside the screaming open mouth!
    t_stops = [
        (0.24, -0.04, 0.31, 0.088),
        (0.42, -0.06, 0.34, 0.112),
        (0.60, -0.11, 0.30, 0.102),
        (0.76, -0.17, 0.22, 0.078),
        (0.89, -0.23, 0.09, 0.042),
    ]
    t_segs = 14
    for ty, tz, rx, rz in t_stops:
        ring = []
        for k in range(t_segs):
            a = (k / t_segs) * math.tau
            cx = math.cos(a) * rx
            cz = math.sin(a) * rz
            # Subtle dorsal tongue midline furrow
            if math.sin(a) > 0.2:
                groove = math.exp(-((math.cos(a)) / 0.28) ** 2) * 0.036 * math.sin(a)
                cz -= groove
            ring.append(bm_t.verts.new((cx, ty, tz)))
        t_rings.append(ring)
    for ri in range(len(t_rings) - 1):
        r0, r1 = t_rings[ri], t_rings[ri + 1]
        for k in range(t_segs):
            kn = (k + 1) % t_segs
            bm_t.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
    bm_t.faces.new(list(reversed(t_rings[0])))
    bm_t.faces.new(t_rings[-1])
    bmesh.ops.recalc_face_normals(bm_t, faces=bm_t.faces)
    me_t = bpy.data.meshes.new("PinkTongueMesh")
    bm_t.to_mesh(me_t)
    bm_t.free()
    tongue_obj = bpy.data.objects.new("PinkTongue", me_t)
    bpy.context.collection.objects.link(tongue_obj)
    for p in tongue_obj.data.polygons:
        p.use_smooth = True
    ensure_box_uvs(tongue_obj)
    tongue_obj.data.materials.append(mat_tongue)
    tongue_obj.parent = jaw_pivot
    tongue_obj.location = (0.0, 0.0, 0.0)
    tongue_obj.scale = (1.0, 1.0, 1.0)

    # --- 4. SLEEK ROUNDED WAYFARER SUNGLASSES (28-pt superellipse contour, dark glossy emerald glass, piercing pinpoint glow eyes) ---
    # Hug the real skull brow snugly with sleek thin rims and zero boxy wing ears
    eye_hit_r, _ = project_onto_skull((0.46, 2.8, 2.34), 0.0)
    shades_y = eye_hit_r.y + 0.09
    shades_z = 2.34
    shades_root = add_empty("SunglassesRoot", (0.0, shades_y, shades_z), root)
    right_lens_socket = add_empty("RightLensSocket", (0.0, 0.0, 0.0), shades_root)

    def wayfarer_contour(sgn: float, scale_x: float, scale_z: float, n_pts: int = 28) -> list[tuple[float, float]]:
        """Smooth rounded iconic Wayfarer lens contour: gently flat brow flaring outward, soft rounded D-bottom."""
        pts: list[tuple[float, float]] = []
        for k in range(n_pts):
            a = (k / n_pts) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            # Rounded superellipse base (softer & curvier than boxy 4-pt polygon!)
            u = math.copysign(abs(ca) ** 0.78, ca)
            v = math.copysign(abs(sa) ** 0.72, sa)
            # Wayfarer silhouette: flatter gently arched brow bar, flared outer upper wing, tapered rounded bottom cheek
            if v > 0.0:
                v = v * 0.86 + 0.06 * (u * sgn)
                u += 0.12 * sgn * (max(0.0, v) ** 1.1)
            else:
                # Taper lower outer corner gently inward and round chin cheek
                u *= 1.0 - 0.16 * (-v)
                v *= 1.04
            pts.append((u * scale_x, v * scale_z))
        return pts

    def add_wayfarer_eye(side: str, sgn: float) -> None:
        eye_x = sgn * 0.54
        eye_y = -0.01
        wrap_yaw = -sgn * 0.14
        lens_rot = (0.04, 0.0, wrap_yaw)
        outer_2d = wayfarer_contour(sgn, 0.47, 0.34, 28)
        inner_2d = wayfarer_contour(sgn, 0.39, 0.27, 28)

        # Slim rounded neon-green Wayfarer rim extruded front-to-back with smooth bevel
        bm_f = bmesh.new()
        df, db = 0.065, -0.065
        fo = [bm_f.verts.new((px, df, pz)) for px, pz in outer_2d]
        bo = [bm_f.verts.new((px, db, pz)) for px, pz in outer_2d]
        fi = [bm_f.verts.new((px, df, pz)) for px, pz in inner_2d]
        bi = [bm_f.verts.new((px, db, pz)) for px, pz in inner_2d]
        n = len(outer_2d)
        for k in range(n):
            kn = (k + 1) % n
            bm_f.faces.new((fo[k], fo[kn], fi[kn], fi[k]))
            bm_f.faces.new((bi[k], bi[kn], bo[kn], bo[k]))
            bm_f.faces.new((bo[k], bo[kn], fo[kn], fo[k]))
            bm_f.faces.new((fi[k], fi[kn], bi[kn], bi[k]))
        bmesh.ops.recalc_face_normals(bm_f, faces=bm_f.faces)
        me_f = bpy.data.meshes.new(f"WayfarerRim{side}Mesh")
        bm_f.to_mesh(me_f)
        bm_f.free()
        obj_f = bpy.data.objects.new(f"WayfarerRim{side}", me_f)
        bpy.context.collection.objects.link(obj_f)
        obj_f.location = (eye_x, eye_y, 0.0)
        obj_f.rotation_euler = lens_rot
        bev = obj_f.modifiers.new("Bevel", "BEVEL")
        bev.width = 0.020
        bev.segments = 2
        bpy.ops.object.select_all(action="DESELECT")
        obj_f.select_set(True)
        bpy.context.view_layer.objects.active = obj_f
        bpy.ops.object.modifier_apply(modifier=bev.name)
        for p in obj_f.data.polygons:
            p.use_smooth = True
        normalize_uv_layer_name(obj_f)
        obj_f.data.materials.append(mat_shades)
        obj_f.parent = shades_root

        # Recessed glossy dark-emerald contoured lens (matches turnaround ref tinted dark glass!)
        bm_l = bmesh.new()
        l_pts = wayfarer_contour(sgn, 0.42, 0.29, 28)
        lf = [bm_l.verts.new((px, 0.036, pz)) for px, pz in l_pts]
        lb = [bm_l.verts.new((px, -0.020, pz)) for px, pz in l_pts]
        bm_l.faces.new(lf)
        bm_l.faces.new(list(reversed(lb)))
        for k in range(n):
            kn = (k + 1) % n
            bm_l.faces.new((lf[k], lf[kn], lb[kn], lb[k]))
        bmesh.ops.recalc_face_normals(bm_l, faces=bm_l.faces)
        me_l = bpy.data.meshes.new(f"SunglassesLens{side}Mesh")
        bm_l.to_mesh(me_l)
        bm_l.free()
        obj_l = bpy.data.objects.new(f"SunglassesLens{side}", me_l)
        bpy.context.collection.objects.link(obj_l)
        obj_l.location = (eye_x, eye_y, 0.0)
        obj_l.rotation_euler = lens_rot
        for p in obj_l.data.polygons:
            p.use_smooth = True
        ensure_box_uvs(obj_l)
        obj_l.data.materials.append(mat_lens)
        obj_l.parent = right_lens_socket if side == "R" else shades_root

        # Tucked Wayfarer hinge lug + twin tiny chrome rivets + sleek tapered arm hugging temple (zero air gap!)
        arm_x = eye_x + sgn * 0.43
        add_box(f"ShadesWing{side}", (eye_x + sgn * 0.40, eye_y - 0.05, 0.21), (0.14, 0.14, 0.105), mat_shades, shades_root, rot=(0.04, 0.0, wrap_yaw), bevel=0.024)
        for rx_off in (-0.028, 0.028):
            add_cyl(
                f"ShadesRivet{side}_{rx_off}",
                (eye_x + sgn * 0.40 + rx_off, eye_y + 0.022, 0.215),
                0.013,
                0.018,
                mat_shades,
                shades_root,
                rot=(math.pi / 2, 0.0, wrap_yaw),
                verts=8,
            )
        add_box(f"ShadesArm{side}", (arm_x, -0.78, 0.18), (0.068, 1.48, 0.112), mat_shades, shades_root, rot=(-0.05, 0.0, -sgn * 0.08), bevel=0.020)
        add_box(f"ShadesArmTip{side}", (arm_x - sgn * 0.07, -1.52, 0.11), (0.062, 0.26, 0.092), mat_shades, shades_root, rot=(-0.40, 0.0, -sgn * 0.12), bevel=0.018)

        # Subtle horizontal glowing emerald eye slit recessed BEHIND the mirror glass (zero white googly dots!)
        add_sphere(
            f"GlowPupil{side}",
            (eye_x - sgn * 0.02, eye_y - 0.016, 0.02),
            (0.088, 0.018, 0.036),
            mat_pupil,
            shades_root,
            rot=(0.04, 0.0, wrap_yaw),
            segs=14,
            rings=10,
        )

    # Smooth curved keyhole nose bridge hugging the real skull's nasal bridge
    add_box("ShadesBridgeTop", (0.0, 0.02, 0.19), (0.38, 0.11, 0.095), mat_shades, shades_root, bevel=0.026)
    add_box("ShadesBridgeArchL", (-0.16, 0.01, 0.11), (0.11, 0.11, 0.13), mat_shades, shades_root, rot=(0.0, -0.32, 0.0), bevel=0.022)
    add_box("ShadesBridgeArchR", (0.16, 0.01, 0.11), (0.11, 0.11, 0.13), mat_shades, shades_root, rot=(0.0, 0.32, 0.0), bevel=0.022)
    add_wayfarer_eye("L", -1.0)
    add_wayfarer_eye("R", 1.0)

    # --- 5. PROGRESSIVE FACE DAMAGE NODES (projected directly onto real skull surface!) ---
    def add_skull_scorch(name: str, approx_pt, scale, parent, rot=(0.0, 0.0, 0.0)) -> None:
        hit, norm = project_onto_skull(approx_pt, 0.014)
        obj = add_sphere(name, hit, scale, mat_scorch, parent, rot=rot, segs=10, rings=8)
        obj.rotation_euler = norm.to_track_quat("Y", "Z").to_euler()

    def add_skull_crack(name: str, approx_pt, scale, parent, roll: float = 0.0) -> None:
        hit, norm = project_onto_skull(approx_pt, 0.016)
        obj = add_box(name, hit, scale, mat_scorch, parent)
        q = norm.to_track_quat("Y", "Z")
        q_roll = mathutils.Quaternion(norm, roll)
        obj.rotation_euler = (q_roll @ q).to_euler()

    dmg1 = add_empty("DamageStage1", (0.0, 0.0, 0.0), root)
    add_skull_crack("Dmg1CheekCrackA", (-0.70, 2.35, 1.98), (0.28, 0.024, 0.032), dmg1, roll=0.52)
    add_skull_crack("Dmg1CheekCrackB", (-0.60, 2.35, 1.88), (0.18, 0.024, 0.026), dmg1, roll=-0.45)
    add_skull_crack("Dmg1BrowScuff", (0.44, 2.45, 2.66), (0.26, 0.028, 0.048), dmg1, roll=0.35)
    add_skull_scorch("Dmg1CheekBruise", (-0.74, 2.25, 2.02), (0.12, 0.026, 0.09), dmg1)

    dmg2 = add_empty("DamageStage2", (0.0, 0.0, 0.0), root)
    add_skull_scorch("Dmg2ScorchL", (-0.54, 2.38, 1.92), (0.16, 0.030, 0.11), dmg2)
    add_skull_scorch("Dmg2ScorchR", (0.58, 2.35, 1.98), (0.15, 0.030, 0.10), dmg2)
    add_skull_crack("Dmg2SnoutCrack", (0.14, 2.42, 1.86), (0.24, 0.024, 0.028), dmg2, roll=0.42)
    add_skull_crack("Dmg2ForeheadSoot", (-0.18, 2.45, 2.74), (0.30, 0.026, 0.06), dmg2, roll=-0.25)
    add_box("Dmg2LensCrackA", (0.56, shades_y + 0.060, shades_z), (0.62, 0.020, 0.024), mat_lens_crack, dmg2, rot=(0.0, 0.56, -0.14))
    add_box("Dmg2LensCrackB", (0.52, shades_y + 0.060, shades_z), (0.44, 0.020, 0.020), mat_lens_crack, dmg2, rot=(0.0, -0.66, -0.14))

    # --- 6. TIGHTLY WRAPPED PAISLEY BIKER BANDANA (taut brow wrap, swept temple tension pleats, gathered rear knot & tails) ---
    # Ray-cast inward onto SkullUpperBase so the wrap grips the cranium snugly with zero bonnet flare!
    bm_bd = bmesh.new()
    bd_u_segs, bd_v_segs = 52, 22
    uv_bd = bm_bd.loops.layers.uv.new("UVMap")
    bd_cx, bd_cy, bd_cz = 0.0, 1.24, 2.52
    skull_center = mathutils.Vector((0.0, 1.24, 2.38))
    bd_rings = []
    for iv in range(bd_v_segs + 1):
        vf = iv / bd_v_segs  # 0 = taut brow hem kissing glasses, 1 = top crown apex
        row = []
        for iu in range(bd_u_segs):
            uf = iu / bd_u_segs
            theta = uf * math.tau  # 0 = +Y front brow, pi = -Y rear knot
            front_cos = math.cos(theta)
            side_sin = abs(math.sin(theta))
            # Taut diagonal bandana wrap line: sits low across forehead (kissing Wayfarer brow!),
            # wraps smoothly past upper temples, and cinches straight back toward the rear knot!
            phi_min = 0.14 + 0.04 * max(0.0, front_cos) + 0.05 * side_sin - 0.10 * max(0.0, -front_cos)
            phi = phi_min + vf * (math.pi * 0.492 - phi_min)
            radial = mathutils.Vector((
                math.sin(theta) * math.cos(phi),
                math.cos(theta) * math.cos(phi),
                math.sin(phi),
            )).normalized()
            ray_orig = skull_center + radial * 3.0
            hit, norm, _, _ = skull_bvh.ray_cast(ray_orig, -radial)
            if hit is None:
                hit, norm, _, _ = skull_bvh.find_nearest(skull_center + radial * 1.45)
            if hit is not None:
                # Distinct folded headband wrap band (vf 0..0.38) stepped gently proud with 3 swept-back tension pleats!
                if vf < 0.38:
                    bt = vf / 0.38  # 0 at lower brow hem -> 1 at upper wrap tuck ridge
                    # Cinch bottom two rings super tightly against the bone cranium
                    cinch = min(1.0, vf / 0.09)
                    band_step = 0.018 * (0.35 + 0.65 * cinch)
                    # 3 taut horizontal pleats converging diagonally back toward the rear knot
                    pleat_phase = bt * math.tau * 3.0 - (1.0 - front_cos) * 1.15
                    pleats = 0.012 * (0.5 + 0.5 * math.sin(pleat_phase)) * (0.55 + 0.45 * side_sin)
                    # Crisp tuck edge groove right where upper crown tucks underneath wrapped brow band
                    tuck_lip = 0.010 * math.exp(-((bt - 0.88) / 0.10) ** 2)
                    # Slight lower brow roll kissing the Wayfarer top edge
                    hem_roll = 0.008 * math.exp(-(bt / 0.12) ** 2)
                    loft = 0.011 + band_step + pleats + tuck_lip + hem_roll
                else:
                    ct = (vf - 0.38) / 0.62
                    # Snug upper crown cloth pulled smoothly backward with subtle converging tension creases
                    crown_creases = 0.009 * math.sin(theta * 6.0 - ct * 3.0) * (1.0 - ct) * (0.35 + 0.65 * max(0.0, -front_cos))
                    loft = 0.015 + 0.010 * (1.0 - ct) + crown_creases
                co = hit + radial * loft
                # Keep front wrap slightly low to kiss the Wayfarer upper rim cleanly
                if front_cos > 0.35 and vf < 0.12:
                    co.z = max(2.55, co.z - 0.04 * (1.0 - vf / 0.12) * front_cos)
                # Keep rear wrap tightly above sleeper roof fairing
                if co.y < 0.14 and co.z < 2.84:
                    co.z = 2.84
            else:
                co = skull_center + radial * 1.05
            row.append((bm_bd.verts.new(co), uf, vf))
        bd_rings.append(row)

    for iv in range(bd_v_segs):
        for iu in range(bd_u_segs):
            iun = (iu + 1) % bd_u_segs
            v00, u00, w00 = bd_rings[iv][iu]
            v10, u10, w10 = bd_rings[iv][iun]
            v11, u11, w11 = bd_rings[iv + 1][iun]
            v01, u01, w01 = bd_rings[iv + 1][iu]
            u10_w = u10 if u10 > u00 else 1.0
            u11_w = u11 if u11 > u01 else 1.0
            f = bm_bd.faces.new((v00, v10, v11, v01))
            f.smooth = True
            # 3 horizontal wraps so paisley border runs dead-straight around the taut forehead wrap band!
            for loop, (lu, lv) in zip(f.loops, ((u00 * 3.0, w00 * 0.68), (u10_w * 3.0, w10 * 0.68), (u11_w * 3.0, w11 * 0.68), (u01 * 3.0, w01 * 0.68))):
                loop[uv_bd].uv = (lu, lv)

    # Cap crown apex cleanly
    top_ring = bd_rings[-1]
    apex_co = sum((v.co for v, _, _ in top_ring), mathutils.Vector((0.0, 0.0, 0.0))) / len(top_ring)
    apex_co.z += 0.014
    apex_v = bm_bd.verts.new(apex_co)
    for iu in range(bd_u_segs):
        iun = (iu + 1) % bd_u_segs
        v0, u0, _ = top_ring[iu]
        v1, u1, _ = top_ring[iun]
        f = bm_bd.faces.new((v0, v1, apex_v))
        f.smooth = True
        for loop, (lu, lv) in zip(f.loops, ((u0 * 3.0, 0.68), ((u1 if u1 > u0 else 1.0) * 3.0, 0.68), ((u0 + 0.015) * 3.0, 0.80))):
            loop[uv_bd].uv = (lu, lv)

    bmesh.ops.recalc_face_normals(bm_bd, faces=bm_bd.faces)
    me_bd = bpy.data.meshes.new("BandanaDomeMesh")
    bm_bd.to_mesh(me_bd)
    bm_bd.free()
    bandana_obj = bpy.data.objects.new("BandanaDome", me_bd)
    bpy.context.collection.objects.link(bandana_obj)
    sol = bandana_obj.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = 0.018
    sol.offset = 0.0
    bpy.ops.object.select_all(action="DESELECT")
    bandana_obj.select_set(True)
    bpy.context.view_layer.objects.active = bandana_obj
    bpy.ops.object.modifier_apply(modifier=sol.name)
    for p in bandana_obj.data.polygons:
        p.use_smooth = True
    bandana_obj.data.materials.append(mat_bandana)
    bandana_obj.parent = root
    bpy.context.view_layer.update()

    # Build BVH on the finished wrapped bandana so the forehead emblem & roof lamps hug every wrap pleat!
    bd_bvh = mathutils.bvhtree.BVHTree.FromObject(bandana_obj, bpy.context.evaluated_depsgraph_get())

    # Ray-cast from outside INWARD onto BandanaDome so we ALWAYS hit the outer face (never inner SOLIDIFY wall!),
    # keeping the skull-wrench emblem prominent dead-center on the taut lower forehead wrap!
    bm_em = bmesh.new()
    uv_layer = bm_em.loops.layers.uv.new("UVMap")
    segs_u, segs_v = 20, 14
    half_theta = 0.34
    phi_min_e, phi_max_e = 0.28, 0.88
    em_center = mathutils.Vector((bd_cx, bd_cy + 0.08, bd_cz - 0.14))
    em_grid = []
    for iv in range(segs_v + 1):
        vf = iv / segs_v
        phi = phi_min_e + vf * (phi_max_e - phi_min_e)
        row = []
        for iu in range(segs_u + 1):
            uf = iu / segs_u
            theta = half_theta - uf * (2.0 * half_theta)
            radial = mathutils.Vector((
                math.sin(theta) * math.cos(phi),
                math.cos(theta) * math.cos(phi),
                math.sin(phi),
            )).normalized()
            ray_orig = em_center + radial * 2.4
            hit, _norm, _idx, _dist = bd_bvh.ray_cast(ray_orig, -radial)
            if hit is not None:
                co = hit + radial * 0.018
            else:
                co = em_center + radial * 1.08
            row.append((bm_em.verts.new(co), uf, vf))
        em_grid.append(row)
    for iv in range(segs_v):
        for iu in range(segs_u):
            v00, u00, w00 = em_grid[iv][iu]
            v10, u10, w10 = em_grid[iv][iu + 1]
            v11, u11, w11 = em_grid[iv + 1][iu + 1]
            v01, u01, w01 = em_grid[iv + 1][iu]
            f = bm_em.faces.new((v00, v10, v11, v01))
            f.smooth = True
            for loop, (lu, lv) in zip(f.loops, ((u00, w00), (u10, w10), (u11, w11), (u01, w01))):
                loop[uv_layer].uv = (lu, lv)
    bmesh.ops.recalc_face_normals(bm_em, faces=bm_em.faces)
    mesh_em = bpy.data.meshes.new("BandanaEmblemPatchMesh")
    bm_em.to_mesh(mesh_em)
    bm_em.free()
    obj_em = bpy.data.objects.new("BandanaEmblemPatch", mesh_em)
    bpy.context.collection.objects.link(obj_em)
    obj_em.data.materials.append(mat_bandana_emblem)
    obj_em.parent = root

    # Sculpted rear cloth knot seated tightly on the bandana rear nape (CLEAR of chrome marker bar!)
    add_sphere("BandanaKnotCenter", (0.0, 0.16, 2.98), (0.15, 0.13, 0.11), mat_bandana, root, box_uv=True)
    for sgn in (-1.0, 1.0):
        add_sphere(f"BandanaKnotPinch{sgn}", (sgn * 0.13, 0.13, 2.99), (0.095, 0.085, 0.085), mat_bandana, root, rot=(0.0, sgn * 0.28, -sgn * 0.24), box_uv=True)
        bm_tail = bmesh.new()
        t_rows = []
        for s in range(8):
            sf = s / 7.0
            ty = 0.08 - sf * 0.58
            tz = 3.00 + math.sin(sf * 2.1) * 0.045 - (sf ** 1.4) * 0.05
            tx_c = sgn * (0.10 + sf * 0.22 + 0.02 * math.sin(sf * 5.2))
            half_w = 0.062 + 0.085 * math.sin(sf * 1.75) * (1.0 - 0.50 * sf)
            ruffle = 0.016 * math.sin(sf * 8.5 + sgn)
            v_l = bm_tail.verts.new((tx_c - half_w, ty, tz + ruffle))
            v_m = bm_tail.verts.new((tx_c, ty, tz - 0.020))
            v_r = bm_tail.verts.new((tx_c + half_w, ty, tz - ruffle))
            t_rows.append((v_l, v_m, v_r))
        for s in range(7):
            r0, r1 = t_rows[s], t_rows[s + 1]
            bm_tail.faces.new((r0[0], r0[1], r1[1], r1[0]))
            bm_tail.faces.new((r0[1], r0[2], r1[2], r1[1]))
        bmesh.ops.recalc_face_normals(bm_tail, faces=bm_tail.faces)
        me_tail = bpy.data.meshes.new(f"BandanaTail{sgn}Mesh")
        bm_tail.to_mesh(me_tail)
        bm_tail.free()
        obj_tail = bpy.data.objects.new(f"BandanaTail{sgn}", me_tail)
        bpy.context.collection.objects.link(obj_tail)
        sol_t = obj_tail.modifiers.new("Solidify", "SOLIDIFY")
        sol_t.thickness = 0.018
        bpy.ops.object.select_all(action="DESELECT")
        obj_tail.select_set(True)
        bpy.context.view_layer.objects.active = obj_tail
        bpy.ops.object.modifier_apply(modifier=sol_t.name)
        for p in obj_tail.data.polygons:
            p.use_smooth = True
        ensure_box_uvs(obj_tail)
        obj_tail.data.materials.append(mat_bandana)
        obj_tail.parent = root

    # Vintage chrome bullet/torpedo amber marker lamps mounted on a bolted roof brow strip behind bandana knot
    add_box("CabMarkerBar", (0.0, -0.52, 3.16), (1.76, 0.08, 0.045), mat_chrome, root, bevel=0.012)
    for sx in (-0.82, 0.82):
        add_cyl(f"CabMarkerStanchion_{sx}", (sx, -0.52, 3.09), 0.028, 0.14, mat_chrome, root, verts=10)
    for i, ax in enumerate((-0.68, -0.34, 0.0, 0.34, 0.68)):
        add_cyl(f"MarkerHousing_{i}", (ax, -0.54, 3.21), 0.042, 0.14, mat_chrome, root, rot=(math.pi / 2, 0.0, 0.0), verts=14)
        add_sphere(f"AmberRoof_{i}", (ax, -0.465, 3.21), (0.036, 0.045, 0.036), mat_amber, root, segs=12, rings=8)

    # --- 7. WHEELS (Front steering pivots WheelPivotFL/FR wrapping X-rolling WheelFL/FR + 4 rear wheels!) ---
    for side, sx in (("FL", -1.16), ("FR", 1.16)):
        sgn = -1.0 if side == "FL" else 1.0
        pivot = add_empty(f"WheelPivot{side}", (sx, 1.55, 0.56), root)
        w_grp = add_empty(f"Wheel{side}", (0.0, 0.0, 0.0), pivot)
        rim = add_cyl(f"Rim{side}", (0.0, 0.0, 0.0), 0.38, 0.36, mat_rim_hot, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=24)
        lug = add_torus(f"LugRing{side}", (sgn * 0.18, 0.0, 0.0), 0.26, 0.035, mat_rim_hot, w_grp, rot=(0.0, math.pi / 2, 0.0))
        hub = add_cyl(f"Hub{side}", (sgn * 0.18, 0.0, 0.0), 0.16, 0.08, mat_rim_hot, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=16)
        join_specific_objects([rim, lug, hub], rim, w_grp)
        add_cyl(f"Tire{side}", (0.0, 0.0, 0.0), 0.56, 0.34, mat_tire, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=24)

    for a_idx, ry in enumerate((-1.25, -2.35), 1):
        for side, sx in (("RL", -1.04), ("RR", 1.04)):
            sgn = -1.0 if side == "RL" else 1.0
            w_grp = add_empty(f"Wheel{side}{a_idx}", (sx, ry, 0.56), root)
            add_cyl(f"RearTireOut_{side}{a_idx}", (sgn * 0.18, 0.0, 0.0), 0.56, 0.30, mat_tire, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=24)
            add_cyl(f"RearTireIn_{side}{a_idx}", (-sgn * 0.18, 0.0, 0.0), 0.56, 0.30, mat_tire, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=24)
            add_cyl(f"RearRim_{side}{a_idx}", (sgn * 0.22, 0.0, 0.0), 0.32, 0.28, mat_chrome, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=14)
            add_torus(f"RearLug_{side}{a_idx}", (sgn * 0.35, 0.0, 0.0), 0.22, 0.025, mat_chrome, w_grp, rot=(0.0, math.pi / 2, 0.0))
            join_children_by_material(w_grp, prefix=f"Wheel{side}{a_idx}_")

    # --- 8. JOIN STATIC & SUB-RIG MESHES BY MATERIAL (<= 44 total / <= 39 visible at full health!) ---
    join_children_by_material(root, prefix="Truck_")
    join_children_by_material(jaw_pivot, prefix="Jaw_")
    join_children_by_material(shades_root, prefix="Shades_")
    join_children_by_material(bumper_pivot, name_by_mat={"DarkSteel": "FrontBumper_Frame", "BumperImSorrry": "FrontBumperSign"})
    join_children_by_material(stack_right_pivot, prefix="StackRight_")
    join_children_by_material(headlight_intact_l, name_by_mat={"Headlight": "HeadlightIntactL_Lens"})
    join_children_by_material(headlight_intact_r, name_by_mat={"Headlight": "HeadlightIntactR_Lens"})
    join_children_by_material(dmg1, prefix="Dmg1_")
    join_children_by_material(dmg2, prefix="Dmg2_")

    # Hide damage & broken headlight meshes in clean glTF default export (runtime toggles visibility by health01)
    for hidden_grp in (dmg1, dmg2, headlight_broken_l, headlight_broken_r):
        hidden_grp.hide_render = True
        for o in hidden_grp.children:
            o.hide_render = True

    total_meshes = sum(1 for o in bpy.data.objects if o.type == "MESH")
    glb_path = OUT_DIR / "sorry_truck.glb"
    size_b = export_optimized_glb(glb_path, use_draco=True, image_quality=85)
    print(f"Exported {glb_path} ({size_b / 1024:.1f} KB, meshes={total_meshes})")


def build_police_suv() -> None:
    """Build upgraded County Sheriff Interceptor SUV with sculpted wheel arches, 5-spoke alloys, recessed grille, spotlight & rear bumper trim."""
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    mat_white = make_mat("PoliceWhite", (0.89, 0.91, 0.94, 1.0), metallic=0.28, roughness=0.24)
    mat_door = make_mat(
        "PoliceDoorDecal",
        (1.0, 1.0, 1.0, 1.0),
        metallic=0.22,
        roughness=0.28,
        image_path=TEX_DIR / "police_door.png",
    )
    mat_black = make_mat("PoliceBlack", (0.045, 0.05, 0.06, 1.0), metallic=0.40, roughness=0.28)
    mat_glass = make_mat("DarkGlass", (0.03, 0.05, 0.08, 1.0), metallic=0.58, roughness=0.08)
    mat_tire = make_mat("Tire", (0.04, 0.04, 0.045, 1.0), metallic=0.05, roughness=0.86)
    mat_rim = make_mat("Rim", (0.72, 0.75, 0.80, 1.0), metallic=0.90, roughness=0.22)
    mat_head = make_mat("CopHeadlight", (1.0, 0.98, 0.92, 1.0), emission=(1.0, 0.96, 0.88, 1.0), emission_strength=4.5)
    mat_tail = make_mat("CopTaillight", (0.95, 0.08, 0.06, 1.0), emission=(1.0, 0.06, 0.04, 1.0), emission_strength=3.6)
    mat_red = make_mat("LightbarRed", (1.0, 0.05, 0.05, 1.0), emission=(1.0, 0.05, 0.05, 1.0), emission_strength=9.5)
    mat_blue = make_mat("LightbarBlue", (0.05, 0.25, 1.0, 1.0), emission=(0.06, 0.35, 1.0, 1.0), emission_strength=9.5)

    root = add_empty("PoliceSUVRoot", (0.0, 0.0, 0.0))

    # Hull body (black nose/rear + white mid/cabin)
    add_box("BodyFront", (0.0, 1.28, 0.72), (1.92, 1.66, 0.68), mat_black, root, bevel=0.10)
    add_box("BodyHoodSlope", (0.0, 1.48, 1.01), (1.76, 1.18, 0.16), mat_black, root, rot=(0.08, 0.0, 0.0), bevel=0.05)
    add_box("HoodPowerBulge", (0.0, 1.45, 1.09), (0.86, 0.92, 0.07), mat_black, root, rot=(0.08, 0.0, 0.0), bevel=0.03)
    add_box("BodyMid", (0.0, -0.10, 0.74), (1.96, 1.38, 0.72), mat_white, root, bevel=0.08)
    add_box("BodyRear", (0.0, -1.42, 0.76), (1.92, 1.36, 0.74), mat_black, root, bevel=0.10)
    add_box("RockerSkirtL", (-0.98, 0.0, 0.38), (0.12, 1.72, 0.12), mat_black, root, bevel=0.03)
    add_box("RockerSkirtR", (0.98, 0.0, 0.38), (0.12, 1.72, 0.12), mat_black, root, bevel=0.03)

    # Rear bumper trim, step pad, chrome scuff plate & dual exhaust tips
    add_box("RearBumperBase", (0.0, -2.14, 0.48), (2.00, 0.24, 0.26), mat_black, root, bevel=0.045)
    add_box("RearBumperTrim", (0.0, -2.24, 0.60), (1.68, 0.06, 0.05), mat_rim, root, bevel=0.015)
    add_box("RearBumperStep", (0.0, -2.17, 0.62), (1.50, 0.16, 0.03), mat_black, root, bevel=0.01)
    for ex in (-0.56, 0.56):
        add_cyl(f"ExhaustTip_{ex}", (ex, -2.24, 0.34), 0.052, 0.16, mat_rim, root, rot=(math.pi / 2, 0.0, 0.0), verts=12)

    # County Sheriff door panel decals on both flanks
    add_textured_plane("DoorDecalL", (-0.995, -0.10, 0.76), 1.32, 0.66, mat_door, root, rot=(math.pi / 2, 0.0, -math.pi / 2))
    add_textured_plane("DoorDecalR", (0.995, -0.10, 0.76), 1.32, 0.66, mat_door, root, rot=(math.pi / 2, 0.0, math.pi / 2))

    # Cabin greenhouse, roof rails, A-pillar spotlight, side mirrors & whip antenna
    add_box("Cabin", (0.0, -0.35, 1.38), (1.72, 2.38, 0.66), mat_white, root, bevel=0.10)
    add_box("RoofSpoiler", (0.0, -1.52, 1.69), (1.56, 0.22, 0.09), mat_black, root, bevel=0.025)
    add_box("Windshield", (0.0, 0.80, 1.36), (1.58, 0.16, 0.52), mat_glass, root, rot=(0.35, 0.0, 0.0))
    add_box("RearGlass", (0.0, -1.54, 1.38), (1.46, 0.10, 0.44), mat_glass, root)
    add_box("SideGlass", (0.0, -0.38, 1.38), (1.76, 2.02, 0.44), mat_glass, root)
    add_box("MirrorL", (-1.04, 0.58, 1.18), (0.20, 0.12, 0.14), mat_black, root, bevel=0.02)
    add_box("MirrorR", (1.04, 0.58, 1.18), (0.20, 0.12, 0.14), mat_black, root, bevel=0.02)
    add_cyl("RoofAntenna", (0.48, -1.18, 2.18), 0.015, 0.92, mat_black, root, rot=(-0.12, 0.0, 0.0), verts=8)
    for rx in (-0.68, 0.68):
        add_box(f"RoofRail_{rx}", (rx, -0.45, 1.73), (0.07, 1.88, 0.05), mat_black, root, bevel=0.015)

    # Driver-side A-pillar roof spotlight (mount + chrome housing + glowing lens)
    add_cyl("SpotStalk", (-0.82, 0.72, 1.48), 0.028, 0.30, mat_black, root, rot=(0.35, -0.35, 0.0), verts=10)
    add_cyl("SpotHousing", (-0.89, 0.84, 1.56), 0.105, 0.16, mat_rim, root, rot=(math.pi / 2, 0.0, 0.12), verts=14)
    add_cyl("SpotLens", (-0.90, 0.92, 1.56), 0.088, 0.03, mat_head, root, rot=(math.pi / 2, 0.0, 0.12), verts=14)

    # Sculpted flared wheel arches framing all 4 wheel wells
    for wx, wy in ((-0.94, 1.32), (0.94, 1.32), (-0.94, -1.28), (0.94, -1.28)):
        sgn = -1.0 if wx < 0 else 1.0
        for seg in range(5):
            ang = -1.05 + seg * 0.525
            ay = wy + math.sin(ang) * 0.49
            az = 0.40 + math.cos(ang) * 0.49
            add_box(
                f"Arch_{wx}_{wy}_{seg}",
                (sgn * 0.97, ay, az),
                (0.18, 0.28, 0.12),
                mat_black,
                root,
                rot=(-ang, 0.0, 0.0),
                bevel=0.024,
                bevel_segs=1,
            )

    # Deeper recessed front grille + horizontal chrome slats + wraparound pushbar + bullhorn + strobes
    add_box("GrillePocket", (0.0, 2.09, 0.74), (1.06, 0.08, 0.34), mat_glass, root, bevel=0.01, bevel_segs=1)
    add_box("GrilleFrameTop", (0.0, 2.13, 0.92), (1.12, 0.06, 0.05), mat_rim, root, bevel=0.01, bevel_segs=1)
    add_box("GrilleFrameBot", (0.0, 2.13, 0.56), (1.12, 0.06, 0.05), mat_rim, root, bevel=0.01, bevel_segs=1)
    for k in range(3):
        add_box(f"GrilleSlat_{k}", (0.0, 2.12, 0.65 + k * 0.09), (0.98, 0.04, 0.028), mat_rim, root, bevel=0.006, bevel_segs=1)
    add_box("FrontBumperLip", (0.0, 2.14, 0.46), (1.98, 0.20, 0.22), mat_black, root, bevel=0.035, bevel_segs=1)

    add_box("PushBarL", (-0.42, 2.26, 0.70), (0.10, 0.18, 0.62), mat_black, root, bevel=0.018, bevel_segs=1)
    add_box("PushBarR", (0.42, 2.26, 0.70), (0.10, 0.18, 0.62), mat_black, root, bevel=0.018, bevel_segs=1)
    add_box("PushBarTop", (0.0, 2.28, 0.90), (0.96, 0.10, 0.10), mat_black, root, bevel=0.018, bevel_segs=1)
    add_box("PushBarMid", (0.0, 2.28, 0.68), (0.94, 0.08, 0.065), mat_black, root, bevel=0.014, bevel_segs=1)
    add_box("PushBarBot", (0.0, 2.28, 0.50), (0.96, 0.10, 0.10), mat_black, root, bevel=0.018, bevel_segs=1)
    add_box("PushGuardL", (-0.70, 2.22, 0.72), (0.52, 0.07, 0.06), mat_black, root, rot=(0.0, 0.0, 0.18), bevel=0.014, bevel_segs=1)
    add_box("PushGuardR", (0.70, 2.22, 0.72), (0.52, 0.07, 0.06), mat_black, root, rot=(0.0, 0.0, -0.18), bevel=0.014, bevel_segs=1)
    add_cone("Bullhorn", (0.0, 2.31, 0.99), 0.095, 0.032, 0.20, mat_rim, root, rot=(math.pi / 2, 0.0, 0.0), verts=14)
    add_box("GrilleRed", (-0.23, 2.18, 0.79), (0.20, 0.06, 0.085), mat_red, root)
    add_box("GrilleBlue", (0.23, 2.18, 0.79), (0.20, 0.06, 0.085), mat_blue, root)

    add_box("HeadL", (-0.70, 2.11, 0.82), (0.36, 0.08, 0.18), mat_head, root, bevel=0.018, bevel_segs=1)
    add_box("HeadR", (0.70, 2.11, 0.82), (0.36, 0.08, 0.18), mat_head, root, bevel=0.018, bevel_segs=1)
    add_box("TailL", (-0.70, -2.10, 0.86), (0.36, 0.08, 0.20), mat_tail, root, bevel=0.018, bevel_segs=1)
    add_box("TailR", (0.70, -2.10, 0.86), (0.36, 0.08, 0.20), mat_tail, root, bevel=0.018, bevel_segs=1)
    add_box("ThirdBrake", (0.0, -1.63, 1.66), (0.56, 0.05, 0.05), mat_tail, root, bevel=0.01, bevel_segs=1)

    add_box("LightbarBase", (0.0, 0.05, 1.78), (1.28, 0.28, 0.08), mat_black, root, bevel=0.015, bevel_segs=1)
    add_box("LightbarRed", (-0.34, 0.05, 1.86), (0.52, 0.24, 0.14), mat_red, root, bevel=0.02, bevel_segs=1)
    add_box("LightbarBlue", (0.34, 0.05, 1.86), (0.52, 0.24, 0.14), mat_blue, root, bevel=0.02, bevel_segs=1)

    # Tires + sculpted 5-spoke alloy rims + raised center caps
    for wx, wy in ((-0.94, 1.32), (0.94, 1.32), (-0.94, -1.28), (0.94, -1.28)):
        sgn = -1.0 if wx < 0 else 1.0
        add_cyl(f"CopWheel_{wx}_{wy}", (wx, wy, 0.40), 0.40, 0.26, mat_tire, root, rot=(0.0, math.pi / 2, 0.0), verts=18)
        add_cyl(f"CopRimOuter_{wx}_{wy}", (wx + sgn * 0.05, wy, 0.40), 0.25, 0.18, mat_black, root, rot=(0.0, math.pi / 2, 0.0), verts=14)
        add_torus(f"CopRimLip_{wx}_{wy}", (wx + sgn * 0.135, wy, 0.40), 0.24, 0.032, mat_rim, root, rot=(0.0, math.pi / 2, 0.0), maj_segs=16, min_segs=6)
        add_cyl(f"CopHub_{wx}_{wy}", (wx + sgn * 0.145, wy, 0.40), 0.075, 0.06, mat_rim, root, rot=(0.0, math.pi / 2, 0.0), verts=10)
        for sp in range(5):
            sa = sp * (2.0 * math.pi / 5.0)
            sy = wy + math.sin(sa) * 0.12
            sz = 0.40 + math.cos(sa) * 0.12
            add_box(
                f"CopSpoke_{wx}_{wy}_{sp}",
                (wx + sgn * 0.14, sy, sz),
                (0.04, 0.048, 0.22),
                mat_rim,
                root,
                rot=(-sa, 0.0, 0.0),
                bevel=0.008,
                bevel_segs=1,
            )

    # Join static meshes by material while strictly preserving PoliceWhite, LightbarRed, LightbarBlue & hull names!
    join_children_by_material(
        root,
        name_by_mat={
            "PoliceBlack": "BodyFront",
            "PoliceWhite": "BodyMid",
            "LightbarRed": "LightbarRed",
            "LightbarBlue": "LightbarBlue",
            "PoliceDoorDecal": "DoorDecals",
            "DarkGlass": "Glass",
            "Tire": "Tires",
            "Rim": "AlloyRims",
            "CopHeadlight": "Headlights",
            "CopTaillight": "Taillights",
        },
    )

    total_meshes = sum(1 for o in bpy.data.objects if o.type == "MESH")
    glb_path = OUT_DIR / "police_suv.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
    )
    print(f"Exported {glb_path} ({glb_path.stat().st_size / 1024:.1f} KB, meshes={total_meshes})")


def render_lookdev_preview() -> None:
    """Re-import exported sorry_truck.glb into clean Cycles lookdev renders (3/4 full-health + steered damaged headlight closeup)."""
    import mathutils

    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    clear_scene()
    scene = bpy.context.scene

    bpy.ops.import_scene.gltf(filepath=str(OUT_DIR / "sorry_truck.glb"))
    jaw = bpy.data.objects.get("JawPivot")
    if jaw is not None:
        jaw.rotation_mode = "XYZ"
        jaw.rotation_euler = (-0.42, 0.0, 0.0)

    def set_group_visible(name: str, visible: bool) -> None:
        obj = bpy.data.objects.get(name)
        if obj is not None:
            obj.hide_render = not visible
            for c in obj.children:
                c.hide_render = not visible

    set_group_visible("DamageStage1", False)
    set_group_visible("DamageStage2", False)
    set_group_visible("HeadlightIntactL", True)
    set_group_visible("HeadlightIntactR", True)
    set_group_visible("HeadlightBrokenL", False)
    set_group_visible("HeadlightBrokenR", False)
    set_group_visible("RightLensSocket", True)

    mat_floor = make_mat("AsphaltFloor", (0.14, 0.15, 0.18, 1.0), metallic=0.06, roughness=0.42)
    add_box("PreviewGround", (0.0, 0.0, -0.05), (40.0, 40.0, 0.1), mat_floor)

    world = bpy.data.worlds.new("LookdevWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.48, 0.56, 0.66, 1.0)
    bg.inputs[1].default_value = 1.25

    bpy.ops.object.light_add(type="SUN", location=(8.0, 10.0, 12.0), rotation=(0.72, 0.25, -2.4))
    bpy.context.active_object.data.energy = 3.5

    bpy.ops.object.camera_add(location=(5.4, 7.6, 2.75))
    cam = bpy.context.active_object
    scene.camera = cam
    target = mathutils.Vector((0.0, 0.7, 1.65))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 36.0

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 28
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 640
    out_full = PREVIEW_DIR / "lookdev_sorry_truck.png"
    scene.render.filepath = str(out_full)
    bpy.ops.render.render(write_still=True)

    # Close-up: steer WheelPivotFL/FR around Blender vertical Z (= glTF Y!), show DamageStage1+2 & HeadlightsBroken
    for pv_name in ("WheelPivotFL", "WheelPivotFR"):
        pv = bpy.data.objects.get(pv_name)
        if pv is not None:
            pv.rotation_mode = "XYZ"
            pv.rotation_euler = (0.0, 0.0, 0.48)
    for w_name in ("WheelFL", "WheelFR"):
        w = bpy.data.objects.get(w_name)
        if w is not None:
            w.rotation_mode = "XYZ"
            w.rotation_euler = (0.6, 0.0, 0.0)
    set_group_visible("DamageStage1", True)
    set_group_visible("DamageStage2", True)
    set_group_visible("HeadlightIntactL", True)
    set_group_visible("HeadlightIntactR", False)
    set_group_visible("HeadlightBrokenL", False)
    set_group_visible("HeadlightBrokenR", True)
    set_group_visible("RightLensSocket", False)
    bp_obj = bpy.data.objects.get("FrontBumperPivot")
    if bp_obj is not None:
        bp_obj.rotation_mode = "XYZ"
        bp_obj.rotation_euler = (0.0, 0.16, 0.0)
    sp_obj = bpy.data.objects.get("StackRightPivot")
    if sp_obj is not None:
        sp_obj.rotation_mode = "XYZ"
        sp_obj.rotation_euler = (0.0, 0.30, 0.0)
    for tire_n in ("TireFL", "TireFR", "WheelRL1_TireRubber", "WheelRR1_TireRubber"):
        to = bpy.data.objects.get(tire_n)
        if to is not None:
            to.hide_render = True

    cam.location = mathutils.Vector((3.55, 5.45, 1.82))
    target_close = mathutils.Vector((0.25, 1.75, 1.48))
    cam.rotation_euler = (target_close - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 42.0
    scene.render.resolution_x = 960
    scene.render.resolution_y = 600
    out_close = PREVIEW_DIR / "lookdev_skull_damage.png"
    scene.render.filepath = str(out_close)
    bpy.ops.render.render(write_still=True)

    # Restore clean pose for rear/front/side shots
    set_group_visible("DamageStage1", False)
    set_group_visible("DamageStage2", False)
    set_group_visible("HeadlightIntactL", True)
    set_group_visible("HeadlightIntactR", True)
    set_group_visible("HeadlightBrokenL", False)
    set_group_visible("HeadlightBrokenR", False)
    set_group_visible("RightLensSocket", True)
    if bp_obj is not None:
        bp_obj.rotation_euler = (0.0, 0.0, 0.0)
    if sp_obj is not None:
        sp_obj.rotation_euler = (0.0, 0.0, 0.0)
    for tire_n in ("TireFL", "TireFR", "WheelRL1_TireRubber", "WheelRR1_TireRubber"):
        to = bpy.data.objects.get(tire_n)
        if to is not None:
            to.hide_render = False
    cam.location = mathutils.Vector((-4.8, -7.8, 3.1))
    target_rear = mathutils.Vector((0.0, -0.4, 1.65))
    cam.rotation_euler = (target_rear - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 36.0
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 640
    out_rear = PREVIEW_DIR / "lookdev_sorry_truck_rear.png"
    scene.render.filepath = str(out_rear)
    bpy.ops.render.render(write_still=True)

    # Dead-on front hero shot matching blue_im_sorrry_ref_sheet_1798331595051.jpg
    cam.location = mathutils.Vector((0.0, 8.2, 2.15))
    target_front = mathutils.Vector((0.0, 1.6, 1.95))
    cam.rotation_euler = (target_front - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 45.0
    scene.render.resolution_x = 960
    scene.render.resolution_y = 720
    out_front = PREVIEW_DIR / "lookdev_sorry_truck_front.png"
    scene.render.filepath = str(out_front)
    bpy.ops.render.render(write_still=True)

    # Side-profile render verifying taut wrapped bandana line sweeping back to rear knot & tails
    cam.location = mathutils.Vector((7.8, 0.65, 2.35))
    target_side = mathutils.Vector((0.0, 0.65, 2.15))
    cam.rotation_euler = (target_side - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 45.0
    scene.render.resolution_x = 960
    scene.render.resolution_y = 640
    out_side = PREVIEW_DIR / "lookdev_sorry_truck_side.png"
    scene.render.filepath = str(out_side)
    bpy.ops.render.render(write_still=True)
    print("Rendered lookdev previews:", out_full, out_close, out_rear, out_front, out_side)


def main() -> None:
    build_sorry_truck()
    render_turntable_sheet(
        OUT_DIR / "sorry_truck.glb",
        PREVIEW_DIR / "phase3_lookdev_sorry_truck.png",
        samples=20,
        distance_scale=1.06,
    )


if __name__ == "__main__":
    main()
