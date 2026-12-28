#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for upgraded, draw-call-optimized sorry_truck.glb and police_suv.glb.

Coordinate convention:
- Built in Blender with +Y = Forward, +Z = Up, +X = Right, ground at Z = 0.0.
- glTF export (export_yup=True) maps Blender (X, Y, Z) -> Three.js (X, Z, -Y),
  so in Three.js the exported models face -Z (standard forward), +Y up, ground at Y = 0.
"""
import math
import os
import tempfile
from pathlib import Path
import bmesh
import bpy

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

    # Upgraded Stylized-Modern PBR Materials with procedural baked albedo textures
    mat_blue = make_mat(
        "TruckBlue",
        (1.0, 1.0, 1.0, 1.0),
        metallic=0.70,
        roughness=0.24,
        image_path=TEX_DIR / "truck_paint_blue.png",
    )
    mat_chrome = make_mat("Chrome", (0.91, 0.93, 0.97, 1.0), metallic=0.98, roughness=0.10)
    mat_steel = make_mat("DarkSteel", (0.12, 0.13, 0.16, 1.0), metallic=0.80, roughness=0.40)
    mat_diamond = make_mat("DiamondPlate", (0.50, 0.53, 0.58, 1.0), metallic=0.90, roughness=0.32)
    mat_hose_red = make_mat("BrakeHoseRed", (0.78, 0.09, 0.08, 1.0), metallic=0.05, roughness=0.52)
    mat_hose_blue = make_mat("BrakeHoseBlue", (0.08, 0.34, 0.84, 1.0), metallic=0.05, roughness=0.52)
    mat_tire = make_mat("TireRubber", (0.042, 0.042, 0.048, 1.0), metallic=0.05, roughness=0.88)
    mat_rim_hot = make_mat("SteelRim", (0.76, 0.79, 0.84, 1.0), metallic=0.93, roughness=0.22)
    mat_bone = make_mat(
        "SkullBone",
        (1.0, 1.0, 1.0, 1.0),
        metallic=0.04,
        roughness=0.50,
        image_path=TEX_DIR / "skull_bone_albedo.png",
    )
    mat_gum = make_mat("SkullGum", (0.46, 0.12, 0.14, 1.0), metallic=0.05, roughness=0.58)
    mat_cavity = make_mat("MouthCavity", (0.03, 0.01, 0.015, 1.0), metallic=0.0, roughness=0.94)
    mat_tongue = make_mat("PinkTongue", (0.86, 0.22, 0.32, 1.0), metallic=0.06, roughness=0.32)
    mat_tooth = make_mat("FangIvory", (0.97, 0.93, 0.82, 1.0), metallic=0.05, roughness=0.26)
    mat_shades = make_mat("NeonGreenFrame", (0.20, 0.98, 0.06, 1.0), metallic=0.14, roughness=0.18)
    mat_lens = make_mat(
        "SunglassesLens",
        (0.004, 0.026, 0.012, 1.0),
        metallic=0.45,
        roughness=0.04,
        emission=(0.02, 0.30, 0.05, 1.0),
        emission_strength=0.82,
    )
    mat_pupil = make_mat(
        "GlowingEyePupil",
        (0.28, 1.0, 0.15, 1.0),
        metallic=0.0,
        roughness=0.1,
        emission=(0.28, 1.0, 0.14, 1.0),
        emission_strength=11.0,
    )
    mat_bandana = make_mat(
        "BandanaBlack",
        (1.0, 1.0, 1.0, 1.0),
        metallic=0.0,
        roughness=0.86,
        image_path=TEX_DIR / "bandana_cloth.png",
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
    mat_plate = make_mat(
        "LicensePlate",
        (1.0, 1.0, 1.0, 1.0),
        metallic=0.25,
        roughness=0.35,
        image_path=TEX_DIR / "sorry_plate.png",
    )
    mat_headlight = make_mat(
        "Headlight",
        (1.0, 0.98, 0.90, 1.0),
        metallic=0.1,
        roughness=0.12,
        emission=(1.0, 0.96, 0.85, 1.0),
        emission_strength=5.8,
    )
    mat_taillight = make_mat(
        "Taillight",
        (0.95, 0.06, 0.06, 1.0),
        metallic=0.1,
        roughness=0.18,
        emission=(1.0, 0.08, 0.04, 1.0),
        emission_strength=4.5,
    )
    mat_amber = make_mat(
        "AmberMarker",
        (1.0, 0.55, 0.04, 1.0),
        metallic=0.1,
        roughness=0.18,
        emission=(1.0, 0.55, 0.04, 1.0),
        emission_strength=4.2,
    )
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
    add_box("ChassisDeck", (0.0, -1.65, 0.78), (1.42, 2.55, 0.14), mat_diamond, root, bevel=0.02)
    add_cyl("FifthWheel", (0.0, -1.75, 0.92), 0.48, 0.14, mat_steel, root, verts=20)
    add_cyl("FifthWheelPin", (0.0, -1.75, 1.00), 0.14, 0.06, mat_chrome, root, verts=12)

    # Metallic blue sleeper cab with sculpted curved aero roof deflector, storage hatches & headache rack
    add_box("SleeperCab", (0.0, -0.45, 1.88), (2.28, 1.78, 2.02), mat_blue, root, bevel=0.14, bevel_segs=3, box_uv=True)
    add_box("SleeperRoofFairing", (0.0, -0.50, 2.95), (2.10, 1.54, 0.20), mat_blue, root, bevel=0.08, bevel_segs=3, box_uv=True)
    add_box("SleeperAeroCap", (0.0, -0.62, 3.08), (1.96, 1.06, 0.18), mat_blue, root, rot=(-0.22, 0.0, 0.0), bevel=0.06, bevel_segs=2, box_uv=True)
    # Beveled cab roof wind visor (clear of BandanaDome back edge) + side rain visors
    add_box("CabVisorTop", (0.0, -0.36, 3.16), (2.16, 0.56, 0.10), mat_blue, root, rot=(0.24, 0.0, 0.0), bevel=0.035, box_uv=True)
    add_box("CabVisorLip", (0.0, -0.62, 3.22), (2.18, 0.08, 0.11), mat_chrome, root, bevel=0.02)
    # Chrome rear headache rack protecting the sleeper (primary rear chase view focal detail!)
    for rx in (-0.98, 0.98):
        add_cyl(f"HeadachePost_{rx}", (rx, -1.43, 1.94), 0.055, 2.16, mat_chrome, root, verts=12)
        add_box(f"CabGrabHandle_{rx}", (rx * 1.12, -1.36, 1.86), (0.045, 0.06, 0.72), mat_chrome, root, bevel=0.012)
    add_box("HeadacheTopBar", (0.0, -1.43, 2.98), (2.06, 0.10, 0.10), mat_chrome, root, bevel=0.02)
    add_box("HeadacheMidBar", (0.0, -1.43, 2.02), (1.96, 0.08, 0.08), mat_chrome, root, bevel=0.015)
    add_box("HeadacheBotBar", (0.0, -1.43, 1.06), (1.96, 0.10, 0.10), mat_chrome, root, bevel=0.02)
    for lx in (-0.72, -0.48, -0.24, 0.0, 0.24, 0.48, 0.72):
        add_box(f"HeadacheLouver_{lx}", (lx, -1.43, 2.50), (0.032, 0.06, 0.92), mat_steel, root)
    for lx in (-0.86, 0.86):
        add_box(f"HeadacheLamp_{lx}", (lx, -1.49, 2.98), (0.14, 0.04, 0.07), mat_amber, root, bevel=0.01)
    add_box("HeadacheCenterLamp", (0.0, -1.49, 2.98), (0.20, 0.04, 0.07), mat_taillight, root, bevel=0.01)
    # Rear chassis tandem axles, differentials, air-ride bellows & chrome quarter-fenders
    for a_idx, ry in enumerate((-1.25, -2.35), 1):
        add_cyl(f"RearAxleTube_{a_idx}", (0.0, ry, 0.56), 0.10, 1.98, mat_steel, root, rot=(0.0, math.pi / 2, 0.0), verts=12)
        add_sphere(f"DiffPumpkin_{a_idx}", (0.0, ry, 0.56), (0.22, 0.24, 0.22), mat_steel, root, segs=14, rings=10)
        for sgn in (-1.0, 1.0):
            add_cyl(f"AirBag_{a_idx}_{sgn}", (sgn * 0.62, ry + 0.26, 0.58), 0.14, 0.26, mat_tire, root, verts=12)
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

    # Sleeper seam trim rails, corner seam bars, and recessed bunk doors with chrome latches
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        add_box(f"CabWindow{side}", (sgn * 1.14, -0.15, 2.20), (0.05, 0.74, 0.66), mat_steel, root, bevel=0.02)
        add_box(f"CabWindowFrameT{side}", (sgn * 1.155, -0.15, 2.53), (0.035, 0.78, 0.04), mat_chrome, root, bevel=0.008)
        add_box(f"CabWindowFrameB{side}", (sgn * 1.155, -0.15, 1.87), (0.035, 0.78, 0.04), mat_chrome, root, bevel=0.008)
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
    add_box("SleeperRearWindow", (0.0, -1.35, 2.22), (0.86, 0.04, 0.42), mat_steel, root, bevel=0.02)
    add_box("SleeperRearWinFrame", (0.0, -1.365, 2.22), (0.94, 0.025, 0.48), mat_chrome, root, bevel=0.01)

    # Rear cab coiled red & blue air-brake hoses
    for idx, (hx, hmat) in enumerate(((-0.32, mat_hose_red), (0.32, mat_hose_blue))):
        for k in range(5):
            add_torus(
                f"BrakeCoil_{idx}_{k}",
                (hx, -1.48, 1.38 + k * 0.11),
                0.08,
                0.022,
                hmat,
                root,
                rot=(0.4, 0.0, 0.0),
            )

    # Twin chrome air-cleaner drums flanking the hood
    for side, sx in (("L", -1.24), ("R", 1.24)):
        add_cyl(f"AirCleaner{side}", (sx, 0.56, 1.66), 0.21, 0.88, mat_chrome, root, verts=18)
        add_cyl(f"AirCleanerCap{side}", (sx, 0.56, 2.12), 0.23, 0.10, mat_steel, root, verts=18)
        add_cyl(f"AirCleanerStrp{side}", (sx, 0.56, 1.50), 0.225, 0.07, mat_steel, root, verts=18)

    # Twin chrome roof air horns
    for side, sx in (("L", -0.88), ("R", 0.88)):
        add_cyl(f"AirHorn{side}Body", (sx, 0.25, 3.12), 0.055, 0.82, mat_chrome, root, rot=(math.pi / 2, 0.0, 0.0), verts=14)
        add_cone(f"AirHorn{side}Bell", (sx, 0.72, 3.12), 0.11, 0.05, 0.20, mat_chrome, root, rot=(math.pi / 2, 0.0, 0.0), verts=14)

    # Blue front wheel fenders + curved wheel-arch flares flanking the skull grille
    headlights_intact = add_empty("HeadlightsIntact", (0.0, 0.0, 0.0), root)
    headlights_broken = add_empty("HeadlightsBroken", (0.0, 0.0, 0.0), root)
    for side, sx in (("L", -1.06), ("R", 1.06)):
        sgn = -1.0 if side == "L" else 1.0
        add_box(f"FenderF{side}", (sx, 1.48, 1.08), (0.64, 1.56, 0.72), mat_blue, root, bevel=0.11, box_uv=True)
        add_box(f"FenderFlare{side}", (sx * 1.24, 1.55, 1.18), (0.14, 1.38, 0.22), mat_steel, root, bevel=0.04)
        add_box(f"FenderTrim{side}", (sgn * 1.39, 1.48, 1.22), (0.04, 1.42, 0.04), mat_chrome, root, bevel=0.01)
        add_box(f"HeadlightBezel{side}", (sx * 1.02, 2.25, 1.05), (0.44, 0.08, 0.24), mat_chrome, root, bevel=0.02)
        # Intact glowing warm headlight lens panes (swapped/flickered below 40% health)
        add_box(f"Headlight{side}", (sx * 1.02, 2.29, 1.05), (0.36, 0.06, 0.18), mat_headlight, headlights_intact, bevel=0.02)
        # Broken headlight: dead dark shattered glass + sharp crack ribs + snapped dangling chrome bezel bar
        add_box(f"HeadlightBrokenPane{side}", (sx * 1.02, 2.285, 1.05), (0.36, 0.055, 0.18), mat_headlight_broken, headlights_broken, bevel=0.015)
        add_box(f"HeadlightCrackA{side}", (sx * 1.02 + sgn * 0.04, 2.316, 1.06), (0.28, 0.012, 0.018), mat_chrome, headlights_broken, rot=(0.0, sgn * 0.56, 0.0))
        add_box(f"HeadlightCrackB{side}", (sx * 1.02 - sgn * 0.05, 2.316, 1.03), (0.20, 0.012, 0.016), mat_chrome, headlights_broken, rot=(0.0, -sgn * 0.72, 0.0))
        tilt = 0.58 if side == "L" else -0.44
        add_box(f"DanglingBezelTop{side}", (sx * 1.02 + sgn * 0.03, 2.33, 0.90), (0.44, 0.038, 0.040), mat_chrome, headlights_broken, rot=(0.14, tilt, 0.10 * sgn), bevel=0.008)
        add_box(f"DanglingBezelSide{side}", (sx * 1.02 + sgn * 0.19, 2.34, 0.80), (0.040, 0.038, 0.22), mat_chrome, headlights_broken, rot=(0.16, tilt * 0.85, 0.14 * sgn), bevel=0.008)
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
        add_box(f"TankStepTop{side}", (sgn * 1.36, -0.40, 0.88), (0.20, 1.28, 0.06), mat_diamond, root, bevel=0.01)
        add_box(f"TankStepBot{side}", (sgn * 1.42, -0.40, 0.52), (0.20, 1.28, 0.06), mat_diamond, root, bevel=0.01)
        for idx, sy in enumerate((-0.88, -0.40, 0.08)):
            add_torus(f"TankStrap{side}_{idx}", (sgn * 1.08, sy, 0.72), 0.348, 0.036, mat_steel, root, rot=(math.pi / 2, 0.0, 0.0))
            add_box(f"TankStrapLug{side}_{idx}", (sgn * 1.43, sy, 0.72), (0.07, 0.08, 0.10), mat_chrome, root, bevel=0.012)
            add_box(f"TankHanger{side}_{idx}", (sgn * 0.78, sy, 0.68), (0.36, 0.07, 0.14), mat_steel, root, bevel=0.015)

    # Twin tall chrome vertical exhaust stacks with curved lower elbows & mounting clamps
    for side, sx in (("L", -1.24), ("R", 1.24)):
        sgn = -1.0 if side == "L" else 1.0
        add_cyl(f"StackPipe{side}", (sx, -0.82, 2.52), 0.11, 2.95, mat_chrome, root, verts=16)
        add_cyl(f"StackElbow{side}", (sx - sgn * 0.18, -0.82, 1.08), 0.10, 0.42, mat_chrome, root, rot=(0.0, math.pi / 2, 0.0), verts=14)
        add_cyl(f"StackShield{side}", (sx, -0.82, 2.05), 0.158, 1.38, mat_steel, root, verts=16)
        for cz in (1.42, 2.08, 2.68):
            add_torus(f"StackClamp{side}_{cz}", (sx, -0.82, cz), 0.162, 0.024, mat_chrome, root, maj_segs=14, min_segs=6)
        add_cyl(f"StackTip{side}Mesh", (sx, -0.88, 4.02), 0.115, 0.28, mat_chrome, root, rot=(0.35, 0.0, 0.0), verts=16)
        add_empty(f"StackTip{side}", (sx, -0.92, 4.15), root)

    # --- 2. FRONT BUMPER ("I'M SORRRY!") & REAR MUDFLAPS / LICENSE PLATE / TOW HOOKS ---
    add_box("FrontBumperBody", (0.0, 2.48, 0.68), (2.74, 0.38, 0.58), mat_steel, root, bevel=0.045)
    add_box("FrontBumperChromeLip", (0.0, 2.66, 0.96), (2.76, 0.08, 0.045), mat_chrome, root, bevel=0.015)
    add_box("FrontBumperChromeLow", (0.0, 2.66, 0.40), (2.76, 0.08, 0.045), mat_chrome, root, bevel=0.015)
    for tx in (-0.98, 0.98):
        add_torus(f"FrontTowHook_{tx}", (tx, 2.68, 0.49), 0.08, 0.026, mat_chrome, root, rot=(0.0, math.pi / 2, 0.0), maj_segs=12, min_segs=6)
    for bx in (-1.28, -0.86, 0.86, 1.28):
        add_cyl(f"BumperBolt_{bx}", (bx, 2.69, 0.96), 0.024, 0.03, mat_chrome, root, rot=(math.pi / 2, 0.0, 0.0), verts=8)
    add_textured_plane(
        "FrontBumperSign",
        (0.0, 2.685, 0.68),
        2.64,
        0.52,
        mat_bumper,
        root,
        rot=(math.pi / 2, 0.0, math.pi),
    )

    # Rear county license plate ("SORRY 04") + chrome frame + reverse pods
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
        add_box(f"TaillightBezel{side}", (sx, -3.00, 0.99), (0.44, 0.08, 0.20), mat_chrome, root, bevel=0.015)
        add_box(f"Taillight{side}", (sx, -3.04, 0.99), (0.38, 0.06, 0.14), mat_taillight, root, bevel=0.02)

    # --- 3. SEAMLESS HOT-ROD SCULPTED SKULL CAB (continuous bmesh cranium + mandible + sculpted teeth) ---
    add_box("ThroatCavity", (0.0, 1.24, 1.50), (0.94, 0.90, 1.12), mat_cavity, root)
    add_box("GrilleCrown", (0.0, 1.92, 1.62), (1.28, 0.12, 0.075), mat_chrome, root, bevel=0.016, bevel_segs=1)
    add_box("GrilleSill", (0.0, 1.92, 0.94), (1.28, 0.12, 0.075), mat_chrome, root, bevel=0.016, bevel_segs=1)
    for sgn in (-1.0, 1.0):
        add_box(f"GrilleCheek{sgn}", (sgn * 0.64, 1.92, 1.28), (0.085, 0.12, 0.72), mat_chrome, root, rot=(0.0, sgn * 0.08, 0.0), bevel=0.016, bevel_segs=1)
    for i in range(7):
        gx = -0.48 + i * 0.16
        add_box(f"GrilleSlat_{i}", (gx, 1.90, 1.26), (0.052, 0.08, 0.66), mat_chrome, root, bevel=0.012, bevel_segs=1)

    def gauss(val: float, center: float, sigma: float) -> float:
        d = (val - center) / sigma
        return math.exp(-d * d)

    def apply_spherical_uvs(obj) -> None:
        """Continuous spherical UV wrap (zero boxy seam patches across cheekbones/snout)."""
        mesh = obj.data
        if not mesh.uv_layers:
            mesh.uv_layers.new(name="UVMap")
        else:
            mesh.uv_layers[0].name = "UVMap"
        uv_layer = mesh.uv_layers.active.data
        xs = [v.co.x for v in mesh.vertices]
        ys = [v.co.y for v in mesh.vertices]
        zs = [v.co.z for v in mesh.vertices]
        cx = 0.5 * (min(xs) + max(xs))
        cy = 0.5 * (min(ys) + max(ys))
        cz = 0.5 * (min(zs) + max(zs))
        for poly in mesh.polygons:
            for li in poly.loop_indices:
                co = mesh.vertices[mesh.loops[li].vertex_index].co
                dx, dy, dz = co.x - cx, co.y - cy, co.z - cz
                u = (math.atan2(dx, dy) / math.tau) + 0.5
                r = max(1e-4, math.sqrt(dx * dx + dy * dy + dz * dz))
                v = 0.5 + math.asin(max(-1.0, min(1.0, dz / r))) / math.pi
                uv_layer[li].uv = (u, v)

    def add_sculpted_skull_upper() -> bpy.types.Object:
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=56, v_segments=40, radius=1.0)
        cx, cy, cz = 0.0, 1.38, 2.22
        for v in bm.verts:
            ux, uy, uz = v.co.x, v.co.y, v.co.z
            ax = abs(ux)
            sgn = 1.0 if ux >= 0.0 else -1.0

            # Sleek anatomical base cranium (taller & narrower than old balloon sphere)
            x = ux * 1.15
            y = uy * 1.24
            z = uz * 0.94

            # Occipital rear tuck toward sleeper cab
            rear_t = max(0.0, -uy - 0.10)
            x *= 1.0 - 0.16 * rear_t * (1.0 - max(0.0, uz) * 0.5)
            y += rear_t * 0.12

            # Hourglass temporal hollows behind brows & above cheekbones
            temple = gauss(uy, 0.24, 0.34) * gauss(uz, 0.16, 0.28) * max(0.0, ax - 0.45)
            x -= sgn * 0.20 * temple

            # Smooth lower cranial taper beneath cheekbones (continuous into upper maxilla, no flat shelf!)
            if uz < -0.10:
                t_low = min(1.0, (-uz - 0.10) / 0.85)
                x *= 1.0 - 0.30 * (t_low ** 1.15)
                if uy < 0.20:
                    y += 0.26 * t_low * min(1.0, (0.20 - uy) * 1.4)

            # Fierce supraorbital brow crest sweeping forward with V-dip at glabella
            brow_z = 0.26 - 0.09 * gauss(ax, 0.0, 0.22)
            brow_mask = gauss(uz, brow_z, 0.13) * max(0.0, uy - 0.28) * (1.0 - 0.42 * max(0.0, ax - 0.72))
            y += 0.22 * brow_mask
            z += 0.045 * brow_mask

            # Deeply carved concave orbital eye sockets
            eye_front = max(0.0, uy - 0.32)
            socket = gauss(ax, 0.44, 0.19) * gauss(uz, -0.01, 0.17) * min(1.0, eye_front * 2.2)
            y -= 0.30 * socket

            # Angular zygomatic cheekbones flaring out and forward smoothly into jawline
            cheek = gauss(ax, 0.74, 0.22) * gauss(uz, -0.25, 0.16) * gauss(uy, 0.48, 0.30)
            x += sgn * 0.14 * cheek
            y += 0.10 * cheek

            # Subtle sculpted sub-malar hollow beneath cheekbones (never cuts a hard cliff!)
            sub_malar = gauss(ax, 0.74, 0.24) * gauss(uz, -0.58, 0.18) * gauss(uy, 0.40, 0.34)
            x -= sgn * 0.11 * sub_malar
            y -= 0.05 * sub_malar

            # Crisp nasal bridge crest + deeply carved piriform nasal cavity
            nasal_bridge = gauss(ax, 0.0, 0.11) * gauss(uz, 0.05, 0.15) * max(0.0, uy - 0.55)
            y += 0.12 * nasal_bridge
            nose_hole = gauss(ax, 0.0, 0.15) * gauss(uz, -0.27, 0.16) * max(0.0, uy - 0.52)
            y -= 0.28 * nose_hole

            # Smooth tapered hot-rod maxilla & alveolar arch extending down right behind teeth!
            maxilla_mask = gauss(uz, -0.66, 0.28) * max(0.0, uy - 0.14)
            y += 0.22 * maxilla_mask * (1.0 - 0.40 * (ax ** 1.4))
            canine_flute = gauss(ax, 0.38, 0.11) * gauss(uz, -0.62, 0.22) * max(0.0, uy - 0.42)
            y += 0.065 * canine_flute
            x += sgn * 0.03 * canine_flute

            wz = cz + z
            if wz < 1.46:
                wz = 1.46 + (wz - 1.46) * 0.20
            v.co.x = cx + x
            v.co.y = cy + y
            v.co.z = wz

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new("SculptedSkullUpperMesh")
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new("SculptedSkullUpper", mesh)
        bpy.context.collection.objects.link(obj)
        for p in obj.data.polygons:
            p.use_smooth = True
        apply_spherical_uvs(obj)
        obj.data.materials.append(mat_bone)
        obj.parent = root
        return obj

    def add_tooth(name: str, loc, width: float, depth: float, height: float, rot, parent, pointed: bool = False) -> None:
        bm = bmesh.new()
        hw, hd, hh = width * 0.5, depth * 0.5, height * 0.5
        taper = 0.22 if pointed else 0.72
        top_verts = [
            bm.verts.new((-hw, -hd, hh)),
            bm.verts.new((hw, -hd, hh)),
            bm.verts.new((hw, hd, hh)),
            bm.verts.new((-hw, hd, hh)),
        ]
        bot_verts = [
            bm.verts.new((-hw * taper, -hd * taper, -hh)),
            bm.verts.new((hw * taper, -hd * taper, -hh)),
            bm.verts.new((hw * taper, hd * (taper * 0.85), -hh)),
            bm.verts.new((-hw * taper, hd * (taper * 0.85), -hh)),
        ]
        bm.faces.new(top_verts)
        bm.faces.new(list(reversed(bot_verts)))
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new((top_verts[k], bot_verts[k], bot_verts[kn], top_verts[kn]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(f"{name}Mesh")
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.location = loc
        obj.rotation_euler = rot
        bev = obj.modifiers.new("Bevel", "BEVEL")
        bev.width = min(width, depth) * 0.16
        bev.segments = 1
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=bev.name)
        for p in obj.data.polygons:
            p.use_smooth = True
        normalize_uv_layer_name(obj)
        obj.data.materials.append(mat_tooth)
        obj.parent = parent

    def add_sculpted_mandible(parent) -> bpy.types.Object:
        # Swept U-shaped horseshoe mandible with bold square chin, crisp gonial angles & ascending rami
        bm = bmesh.new()
        profile_stops = [
            # (center_xyz, width_x_or_rad, height_z, yaw_angle)
            ((-0.70, 0.04, 0.24), 0.11, 0.18, math.pi * 0.50),   # left ramus top
            ((-0.72, 0.12, -0.02), 0.12, 0.19, math.pi * 0.48),  # left ramus mid
            ((-0.68, 0.28, -0.17), 0.14, 0.20, math.pi * 0.42),  # left gonial jaw corner
            ((-0.56, 0.66, -0.18), 0.13, 0.19, math.pi * 0.30),  # left jawline
            ((-0.34, 1.00, -0.18), 0.13, 0.20, math.pi * 0.14),  # left chin flank
            ((0.00, 1.16, -0.18), 0.17, 0.24, 0.0),              # bold square chin boss (visible above bumper!)
            ((0.34, 1.00, -0.18), 0.13, 0.20, -math.pi * 0.14),  # right chin flank
            ((0.56, 0.66, -0.18), 0.13, 0.19, -math.pi * 0.30),  # right jawline
            ((0.68, 0.28, -0.17), 0.14, 0.20, -math.pi * 0.42),  # right gonial jaw corner
            ((0.72, 0.12, -0.02), 0.12, 0.19, -math.pi * 0.48),  # right ramus mid
            ((0.70, 0.04, 0.24), 0.11, 0.18, -math.pi * 0.50),   # right ramus top
        ]
        ring_segs = 10
        rings = []
        for idx, ((px, py, pz), rw, rh, yaw) in enumerate(profile_stops):
            # Build squared-off rounded cross-section in local (tangent, normal, z) plane
            nx, ny = math.sin(yaw), math.cos(yaw)
            ring = []
            for k in range(ring_segs):
                a = (k / ring_segs) * math.tau
                ca, sa = math.cos(a), math.sin(a)
                # Superellipse gives chiseled jaw facets instead of puffy sausage tube!
                u = math.copysign(abs(ca) ** 0.72, ca) * rw
                w = math.copysign(abs(sa) ** 0.72, sa) * rh
                # Slight mental cleft flat on chin center front
                if idx == 5 and ca > 0.45:
                    u -= 0.025 * (ca - 0.45)
                ring.append(bm.verts.new((px + nx * u, py + ny * u, pz + w)))
            rings.append(ring)

        for r_i in range(len(rings) - 1):
            r0, r1 = rings[r_i], rings[r_i + 1]
            for k in range(ring_segs):
                kn = (k + 1) % ring_segs
                bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new("SculptedMandibleMesh")
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new("SculptedMandible", mesh)
        bpy.context.collection.objects.link(obj)
        for p in obj.data.polygons:
            p.use_smooth = True
        ensure_box_uvs(obj)
        obj.data.materials.append(mat_bone)
        obj.parent = parent
        return obj

    add_sculpted_skull_upper()

    # Sleek swept zygomatic arch bridges tucked snugly into the cheekbones
    for sgn in (-1.0, 1.0):
        add_box(f"ZygomaticBridge_{sgn}", (sgn * 0.85, 1.50, 1.94), (0.10, 0.68, 0.11), mat_bone, root, rot=(0.06, sgn * 0.10, -sgn * 0.08), bevel=0.032, bevel_segs=2, box_uv=True)

    # Dark inner orbital & nasal recesses seated inside the carved skull sockets
    add_box("NasalSeptum", (0.0, 2.34, 1.95), (0.042, 0.22, 0.30), mat_bone, root, rot=(-0.18, 0.0, 0.0), bevel=0.01, bevel_segs=1, box_uv=True)
    add_cone("NoseCavity", (0.0, 2.32, 1.94), 0.19, 0.03, 0.28, mat_cavity, root, rot=(-0.22, 0.0, 0.0), verts=6)
    add_sphere("EyeSocketL", (-0.46, 2.08, 2.20), (0.31, 0.26, 0.26), mat_cavity, root)
    add_sphere("EyeSocketR", (0.46, 2.08, 2.20), (0.31, 0.26, 0.26), mat_cavity, root)
    add_sphere("UpperGumRidge", (0.0, 1.94, 1.50), (0.56, 0.34, 0.075), mat_gum, root)

    # Sculpted hot-rod upper teeth: chiseled beveled incisors, longer sharp canines, solid receding molars
    for i in range(10):
        t = (i - 4.5) / 4.5
        ang = t * 0.96
        tx = math.sin(ang) * 0.65
        ty = 1.92 + math.cos(ang) * 0.46
        is_canine = i in (2, 7)
        is_incisor = i in (3, 4, 5, 6)
        tw = 0.135 if is_incisor else (0.125 if is_canine else 0.13)
        td = 0.11 if is_incisor else 0.125
        th = 0.29 if is_canine else (0.23 if is_incisor else 0.18)
        add_tooth(
            f"UpperFang_{i}",
            (tx, ty, 1.44 - th * 0.26),
            tw,
            td,
            th,
            (-0.10 if is_canine else -0.05, 0.0, -ang * 0.85),
            root,
            pointed=is_canine,
        )

    # --- ARTICULATED JAW PIVOT (opens dynamically with live Web Audio RMS!) ---
    jaw_pivot = add_empty("JawPivot", (0.0, 1.25, 1.28), root)
    add_sculpted_mandible(jaw_pivot)
    add_sphere("LowerGumRidge", (0.0, 0.62, -0.09), (0.60, 0.44, 0.10), mat_gum, jaw_pivot)
    for sgn in (-1.0, 1.0):
        add_cyl(f"JawPiston_{sgn}", (sgn * 0.72, 0.08, 0.18), 0.052, 0.38, mat_chrome, jaw_pivot, rot=(0.45, 0.0, 0.0), verts=10)
    add_sphere("PinkTongue", (0.0, 0.56, -0.04), (0.44, 0.42, 0.14), mat_tongue, jaw_pivot)
    for i in range(8):
        t = (i - 3.5) / 3.5
        ang = t * 0.88
        tx = math.sin(ang) * 0.56
        ty = 0.56 + math.cos(ang) * 0.44
        is_canine = i in (1, 6)
        th = 0.23 if is_canine else 0.17
        add_tooth(
            f"LowerFang_{i}",
            (tx, ty, -0.01),
            0.12,
            0.105,
            th,
            (math.pi - 0.06, 0.0, -ang * 0.82),
            jaw_pivot,
            pointed=is_canine,
        )

    # --- 4. SCULPTED WAYFARER SUNGLASSES (swept flared corners, keyhole bridge, wrap-around cant, fierce glowing eyes) ---
    shades_root = add_empty("SunglassesRoot", (0.0, 2.48, 2.22), root)

    def add_wayfarer_eye(side: str, sgn: float) -> None:
        # Wrap slightly around the skull's curved brow & add iconic Wayfarer pantoscopic tilt
        eye_x = sgn * 0.63
        eye_y = -0.01
        wrap_yaw = -sgn * 0.14
        lens_rot = (0.06, 0.0, wrap_yaw)

        # Build crisp trapezoidal Wayfarer rim perimeter (tapered bottom, flared upper outer corner)
        # Coordinates in local eye frame centered near (eye_x, eye_y, 0.0)
        bm_frame = bmesh.new()
        outer_pts = [
            (-sgn * 0.44, 0.28),   # inner top
            (sgn * 0.56, 0.34),    # flared outer top wing corner
            (sgn * 0.46, -0.25),   # tapered outer bottom
            (-sgn * 0.40, -0.27),  # tapered inner bottom
        ]
        inner_pts = [
            (-sgn * 0.33, 0.18),   # inner top opening
            (sgn * 0.41, 0.22),    # outer top opening
            (sgn * 0.34, -0.17),   # outer bottom opening
            (-sgn * 0.31, -0.18),  # inner bottom opening
        ]
        depth_f = 0.095
        depth_b = -0.095
        f_out = [bm_frame.verts.new((px, depth_f, pz)) for px, pz in outer_pts]
        b_out = [bm_frame.verts.new((px, depth_b, pz)) for px, pz in outer_pts]
        f_in = [bm_frame.verts.new((px, depth_f, pz)) for px, pz in inner_pts]
        b_in = [bm_frame.verts.new((px, depth_b, pz)) for px, pz in inner_pts]
        for k in range(4):
            kn = (k + 1) % 4
            if sgn > 0:
                bm_frame.faces.new((f_out[k], f_out[kn], f_in[kn], f_in[k]))
                bm_frame.faces.new((b_in[k], b_in[kn], b_out[kn], b_out[k]))
                bm_frame.faces.new((b_out[k], b_out[kn], f_out[kn], f_out[k]))
                bm_frame.faces.new((f_in[k], f_in[kn], b_in[kn], b_in[k]))
            else:
                bm_frame.faces.new((f_in[k], f_in[kn], f_out[kn], f_out[k]))
                bm_frame.faces.new((b_out[k], b_out[kn], b_in[kn], b_in[k]))
                bm_frame.faces.new((f_out[k], f_out[kn], b_out[kn], b_out[k]))
                bm_frame.faces.new((b_in[k], b_in[kn], f_in[kn], f_in[k]))
        bmesh.ops.recalc_face_normals(bm_frame, faces=bm_frame.faces)
        mesh_f = bpy.data.meshes.new(f"WayfarerRim{side}Mesh")
        bm_frame.to_mesh(mesh_f)
        bm_frame.free()
        obj_f = bpy.data.objects.new(f"WayfarerRim{side}", mesh_f)
        bpy.context.collection.objects.link(obj_f)
        obj_f.location = (eye_x, eye_y, 0.0)
        obj_f.rotation_euler = lens_rot
        bev = obj_f.modifiers.new("Bevel", "BEVEL")
        bev.width = 0.022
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

        # Iconic flared outer Wayfarer temple wing + recessed dark emerald trapezoidal lens
        add_box(f"ShadesWing{side}", (eye_x + sgn * 0.56, eye_y - 0.05, 0.25), (0.20, 0.18, 0.16), mat_shades, shades_root, rot=(0.06, 0.0, wrap_yaw), bevel=0.028)
        bm_lens = bmesh.new()
        l_pts = [
            (-sgn * 0.35, 0.20),
            (sgn * 0.43, 0.24),
            (sgn * 0.36, -0.19),
            (-sgn * 0.33, -0.20),
        ]
        lf = [bm_lens.verts.new((px, 0.062, pz)) for px, pz in l_pts]
        lb = [bm_lens.verts.new((px, -0.025, pz)) for px, pz in l_pts]
        if sgn > 0:
            bm_lens.faces.new(lf)
            bm_lens.faces.new(list(reversed(lb)))
            for k in range(4):
                kn = (k + 1) % 4
                bm_lens.faces.new((lf[k], lf[kn], lb[kn], lb[k]))
        else:
            bm_lens.faces.new(list(reversed(lf)))
            bm_lens.faces.new(lb)
            for k in range(4):
                kn = (k + 1) % 4
                bm_lens.faces.new((lb[k], lb[kn], lf[kn], lf[k]))
        bmesh.ops.recalc_face_normals(bm_lens, faces=bm_lens.faces)
        mesh_l = bpy.data.meshes.new(f"SunglassesLens{side}Mesh")
        bm_lens.to_mesh(mesh_l)
        bm_lens.free()
        obj_l = bpy.data.objects.new(f"SunglassesLens{side}", mesh_l)
        bpy.context.collection.objects.link(obj_l)
        obj_l.location = (eye_x, eye_y, 0.0)
        obj_l.rotation_euler = lens_rot
        normalize_uv_layer_name(obj_l)
        obj_l.data.materials.append(mat_lens)
        obj_l.parent = shades_root

        # Sleek tapered Wayfarer temple arm + chrome hinge barrel + twin horizontal front rivets
        arm_x = eye_x + sgn * 0.62
        add_box(f"ShadesArm{side}", (arm_x, -0.82, 0.19), (0.095, 1.56, 0.15), mat_shades, shades_root, rot=(-0.05, 0.0, -sgn * 0.04), bevel=0.022)
        add_box(f"ShadesArmTip{side}", (arm_x - sgn * 0.04, -1.60, 0.12), (0.085, 0.24, 0.12), mat_shades, shades_root, rot=(-0.42, 0.0, -sgn * 0.08), bevel=0.02)
        add_cyl(f"ShadesHinge{side}", (arm_x - sgn * 0.03, -0.02, 0.24), 0.042, 0.17, mat_chrome, shades_root, verts=10)
        # Classic twin horizontal Wayfarer corner rivets on flared brow wing
        for rx_off in (-0.045, 0.045):
            add_cyl(
                f"ShadesRivet{side}_{rx_off}",
                (eye_x + sgn * 0.56 + rx_off, eye_y + 0.046, 0.275),
                0.022,
                0.025,
                mat_chrome,
                shades_root,
                rot=(math.pi / 2, 0.0, wrap_yaw),
                verts=8,
            )

        # Fierce slanted stylized glowing eye almond/wedge behind the emerald tint (replaces flat white dots)
        add_sphere(
            f"GlowPupil{side}",
            (eye_x + sgn * 0.01, eye_y + 0.088, 0.02),
            (0.19, 0.024, 0.085),
            mat_pupil,
            shades_root,
            rot=(0.06, -sgn * 0.24, wrap_yaw),
            segs=16,
            rings=10,
        )

    # Sculpted curved keyhole nose bridge linking both canted Wayfarer rims
    add_box("ShadesBridgeTop", (0.0, 0.04, 0.18), (0.48, 0.15, 0.12), mat_shades, shades_root, bevel=0.028)
    add_box("ShadesBridgeArchL", (-0.19, 0.03, 0.09), (0.14, 0.14, 0.16), mat_shades, shades_root, rot=(0.0, -0.28, 0.0), bevel=0.024)
    add_box("ShadesBridgeArchR", (0.19, 0.03, 0.09), (0.14, 0.14, 0.16), mat_shades, shades_root, rot=(0.0, 0.28, 0.0), bevel=0.024)
    add_wayfarer_eye("L", -1.0)
    add_wayfarer_eye("R", 1.0)

    # --- 5. PROGRESSIVE FACE DAMAGE NODES (toggled by SorryTruck based on health01!) ---
    dmg1 = add_empty("DamageStage1", (0.0, 0.0, 0.0), root)
    add_box("Dmg1CheekCrackA", (-0.66, 2.18, 1.90), (0.28, 0.05, 0.038), mat_scorch, dmg1, rot=(0.0, 0.52, -0.35))
    add_box("Dmg1CheekCrackB", (-0.58, 2.20, 1.78), (0.20, 0.04, 0.030), mat_scorch, dmg1, rot=(0.0, -0.45, -0.30))
    add_box("Dmg1BrowScuff", (0.42, 2.44, 2.46), (0.30, 0.06, 0.06), mat_scorch, dmg1, rot=(0.2, 0.35, 0.18))
    add_sphere("Dmg1CheekBruise", (-0.70, 2.14, 1.94), (0.14, 0.05, 0.10), mat_scorch, dmg1)

    dmg2 = add_empty("DamageStage2", (0.0, 0.0, 0.0), root)
    add_sphere("Dmg2ScorchL", (-0.52, 2.26, 1.82), (0.20, 0.06, 0.14), mat_scorch, dmg2)
    add_sphere("Dmg2ScorchR", (0.58, 2.22, 1.92), (0.18, 0.06, 0.13), mat_scorch, dmg2)
    add_box("Dmg2SnoutCrack", (0.14, 2.38, 1.74), (0.30, 0.04, 0.032), mat_scorch, dmg2, rot=(0.0, 0.42, 0.18))
    add_box("Dmg2ForeheadSoot", (-0.16, 2.36, 2.58), (0.36, 0.06, 0.09), mat_scorch, dmg2, rot=(0.35, -0.25, 0.0))
    add_box("Dmg2LensCrackA", (0.63, 2.58, 2.22), (0.68, 0.03, 0.028), mat_lens_crack, dmg2, rot=(0.0, 0.58, -0.14))
    add_box("Dmg2LensCrackB", (0.59, 2.58, 2.22), (0.48, 0.03, 0.024), mat_lens_crack, dmg2, rot=(0.0, -0.68, -0.14))

    # --- 6. FITTED PAISLEY BIKER BANDANA, FOLDED CUFF, CONFORMED SKULL-WRENCH EMBLEM & AMBER ROOF LIGHTS ---
    bd_cx, bd_cy, bd_cz = 0.0, 1.24, 2.58
    bd_rx, bd_ry, bd_rz = 1.22, 1.28, 0.68
    add_sphere("BandanaDome", (bd_cx, bd_cy, bd_cz), (bd_rx, bd_ry, bd_rz), mat_bandana, root, segs=32, rings=20, box_uv=True)

    # Folded lower brow headband cuff wrapping snugly above the Wayfarer brow line
    cuff = add_torus("BandanaCuff", (bd_cx, bd_cy, bd_cz - 0.08), 1.21, 0.105, mat_bandana, root, rot=(0.08, 0.0, 0.0), maj_segs=32, min_segs=10)
    cuff.scale = (1.01, 1.04, 1.20)
    bpy.ops.object.select_all(action="DESELECT")
    cuff.select_set(True)
    bpy.context.view_layer.objects.active = cuff
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    ensure_box_uvs(cuff)

    # Curved bmesh patch conformed directly onto the front forehead curvature of BandanaDome (zero floating edge!)
    bm_em = bmesh.new()
    uv_layer = bm_em.loops.layers.uv.new("UVMap")
    segs_u, segs_v = 12, 10
    half_theta = 0.42
    phi_min, phi_max = 0.30, 1.04
    em_off = 0.026
    grid = []
    for iv in range(segs_v + 1):
        v = iv / segs_v
        phi = phi_min + v * (phi_max - phi_min)
        row = []
        for iu in range(segs_u + 1):
            u = iu / segs_u
            # u=0 on viewer's left (+X), u=1 on viewer's right (-X) facing +Y front
            theta = half_theta - u * (2.0 * half_theta)
            px = bd_cx + (bd_rx + em_off) * math.sin(theta) * math.cos(phi)
            py = bd_cy + (bd_ry + em_off) * math.cos(theta) * math.cos(phi)
            pz = bd_cz + (bd_rz + em_off) * math.sin(phi)
            row.append((bm_em.verts.new((px, py, pz)), u, v))
        grid.append(row)
    for iv in range(segs_v):
        for iu in range(segs_u):
            v00, u00, w00 = grid[iv][iu]
            v10, u10, w10 = grid[iv][iu + 1]
            v11, u11, w11 = grid[iv + 1][iu + 1]
            v01, u01, w01 = grid[iv + 1][iu]
            f = bm_em.faces.new((v00, v10, v11, v01))
            f.smooth = True
            for loop, (lu, lv) in zip(f.loops, ((u00, w00), (u10, w10), (u11, w11), (u01, w01))):
                loop[uv_layer].uv = (lu, lv)
    mesh_em = bpy.data.meshes.new("BandanaEmblemPatchMesh")
    bm_em.to_mesh(mesh_em)
    bm_em.free()
    obj_em = bpy.data.objects.new("BandanaEmblemPatch", mesh_em)
    bpy.context.collection.objects.link(obj_em)
    obj_em.data.materials.append(mat_bandana_emblem)
    obj_em.parent = root

    # Fuller pinched multi-lobe rear knot & tapered cloth ribbon tails (clear of CabVisorTop)
    add_sphere("BandanaKnotCenter", (0.0, -0.27, 2.86), (0.24, 0.22, 0.20), mat_bandana, root, box_uv=True)
    add_sphere("BandanaKnotL", (-0.19, -0.32, 2.87), (0.16, 0.14, 0.15), mat_bandana, root, rot=(0.0, 0.35, 0.22), box_uv=True)
    add_sphere("BandanaKnotR", (0.19, -0.32, 2.87), (0.16, 0.14, 0.15), mat_bandana, root, rot=(0.0, -0.35, -0.22), box_uv=True)
    add_box("BandanaTailL", (-0.21, -0.50, 2.50), (0.24, 0.06, 0.72), mat_bandana, root, rot=(0.44, -0.22, -0.18), bevel=0.025, box_uv=True)
    add_box("BandanaTailR", (0.21, -0.50, 2.50), (0.24, 0.06, 0.72), mat_bandana, root, rot=(0.44, 0.22, 0.18), bevel=0.025, box_uv=True)

    # Flush-mounted amber clearance lamps curving cleanly across the reshaped bandanna crown
    for i, ax in enumerate((-0.72, -0.36, 0.0, 0.36, 0.72)):
        ay = 1.62
        nx = ax / bd_rx
        ny = (ay - bd_cy) / bd_ry
        dome_z = bd_cz + bd_rz * math.sqrt(max(0.05, 1.0 - nx * nx - ny * ny))
        add_box(f"AmberRoof_{i}", (ax, ay, dome_z + 0.02), (0.14, 0.12, 0.10), mat_amber, root, bevel=0.02)

    # --- 7. WHEELS (Front steering pivots WheelPivotFL/FR wrapping X-rolling WheelFL/FR + 4 rear wheels!) ---
    for side, sx in (("FL", -1.16), ("FR", 1.16)):
        sgn = -1.0 if side == "FL" else 1.0
        pivot = add_empty(f"WheelPivot{side}", (sx, 1.55, 0.56), root)
        w_grp = add_empty(f"Wheel{side}", (0.0, 0.0, 0.0), pivot)
        rim = add_cyl(f"Rim{side}", (0.0, 0.0, 0.0), 0.38, 0.36, mat_rim_hot, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=20)
        lug = add_torus(f"LugRing{side}", (sgn * 0.18, 0.0, 0.0), 0.26, 0.035, mat_rim_hot, w_grp, rot=(0.0, math.pi / 2, 0.0))
        hub = add_cyl(f"Hub{side}", (sgn * 0.18, 0.0, 0.0), 0.16, 0.08, mat_rim_hot, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=14)
        join_specific_objects([rim, lug, hub], rim, w_grp)
        add_cyl(f"Tire{side}", (0.0, 0.0, 0.0), 0.56, 0.34, mat_tire, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=22)

    for a_idx, ry in enumerate((-1.25, -2.35), 1):
        for side, sx in (("RL", -1.04), ("RR", 1.04)):
            sgn = -1.0 if side == "RL" else 1.0
            w_grp = add_empty(f"Wheel{side}{a_idx}", (sx, ry, 0.56), root)
            add_cyl(f"RearTireOut_{side}{a_idx}", (sgn * 0.18, 0.0, 0.0), 0.56, 0.30, mat_tire, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=18)
            add_cyl(f"RearTireIn_{side}{a_idx}", (-sgn * 0.18, 0.0, 0.0), 0.56, 0.30, mat_tire, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=18)
            add_cyl(f"RearRim_{side}{a_idx}", (sgn * 0.22, 0.0, 0.0), 0.32, 0.28, mat_chrome, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=14)
            add_torus(f"RearLug_{side}{a_idx}", (sgn * 0.35, 0.0, 0.0), 0.22, 0.025, mat_chrome, w_grp, rot=(0.0, math.pi / 2, 0.0))
            join_children_by_material(w_grp, prefix=f"Wheel{side}{a_idx}_")

    # --- 8. JOIN STATIC & SUB-RIG MESHES BY MATERIAL (<= 42 total / <= 38 visible at full health!) ---
    join_children_by_material(root, prefix="Truck_")
    join_children_by_material(jaw_pivot, prefix="Jaw_")
    join_children_by_material(shades_root, prefix="Shades_")
    join_children_by_material(
        headlights_intact,
        name_by_mat={"Headlight": "HeadlightsIntact_Lens"},
    )
    join_children_by_material(
        headlights_broken,
        name_by_mat={
            "HeadlightBrokenGlass": "HeadlightsBroken_Glass",
            "Chrome": "HeadlightsBroken_Bezel",
        },
    )
    join_children_by_material(dmg1, prefix="Dmg1_")
    join_children_by_material(dmg2, prefix="Dmg2_")

    # Hide damage & broken headlight meshes in clean glTF default export (runtime toggles visibility by health01)
    for hidden_grp in (dmg1, dmg2, headlights_broken):
        hidden_grp.hide_render = True
        for o in hidden_grp.children:
            o.hide_render = True

    total_meshes = sum(1 for o in bpy.data.objects if o.type == "MESH")
    glb_path = OUT_DIR / "sorry_truck.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
    )
    print(f"Exported {glb_path} ({glb_path.stat().st_size / 1024:.1f} KB, meshes={total_meshes})")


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
    set_group_visible("HeadlightsIntact", True)
    set_group_visible("HeadlightsBroken", False)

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
    set_group_visible("HeadlightsIntact", False)
    set_group_visible("HeadlightsBroken", True)

    cam.location = mathutils.Vector((3.25, 4.95, 1.48))
    target_close = mathutils.Vector((0.2, 1.95, 1.18))
    cam.rotation_euler = (target_close - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 42.0
    scene.render.resolution_x = 960
    scene.render.resolution_y = 600
    out_close = PREVIEW_DIR / "lookdev_sorry_truck_pivot_damage.png"
    scene.render.filepath = str(out_close)
    bpy.ops.render.render(write_still=True)

    # Rear 3/4 lookdev render (player's primary chase camera view!)
    set_group_visible("DamageStage1", False)
    set_group_visible("DamageStage2", False)
    set_group_visible("HeadlightsIntact", True)
    set_group_visible("HeadlightsBroken", False)
    cam.location = mathutils.Vector((-4.8, -7.8, 3.1))
    target_rear = mathutils.Vector((0.0, -0.4, 1.65))
    cam.rotation_euler = (target_rear - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 36.0
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 640
    out_rear = PREVIEW_DIR / "lookdev_sorry_truck_rear.png"
    scene.render.filepath = str(out_rear)
    bpy.ops.render.render(write_still=True)
    print("Rendered lookdev previews:", out_full, out_close, out_rear)


def main() -> None:
    build_sorry_truck()
    render_lookdev_preview()


if __name__ == "__main__":
    main()
