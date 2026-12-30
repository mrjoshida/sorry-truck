#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for sculpted Colani-style Pit Viper Aero Semi (`pit_viper_truck.glb`).

Coordinate convention (matches sorry_truck.glb):
- Built in Blender with +Y = Forward, +Z = Up, +X = Right, ground at Z = 0.0.
- glTF export (export_yup=True) maps Blender (X, Y, Z) -> Three.js (X, Z, -Y), facing -Z, +Y up.
"""
import math
import os
import sys
import tempfile
from pathlib import Path
import bpy

sys.path.insert(0, str(Path(__file__).resolve().parent))

from build_sorry_truck import (
    OUT_DIR,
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

PREVIEW_DIR = Path(os.environ.get("PREVIEW_DIR", tempfile.gettempdir()))


def make_emissive_tex_mat(
    name: str,
    image_path: Path,
    metallic: float = 0.25,
    roughness: float = 0.22,
    emission_strength: float = 1.0,
) -> bpy.types.Material:
    mat = make_mat(name, (1.0, 1.0, 1.0, 1.0), metallic=metallic, roughness=roughness, image_path=image_path)
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex_node = next((n for n in nt.nodes if n.type == "TEX_IMAGE"), None)
    if tex_node is not None and emission_strength > 0.0:
        nt.links.new(tex_node.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_curved_shield(
    name: str,
    radius: float,
    arc: float,
    height: float,
    loc,
    mat,
    parent,
    segs: int = 32,
    tilt_x: float = 0.06,
):
    """Build a wraparound curved visor lens facing +Y with clean 0..1 UVs across width and height."""
    import bmesh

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
        uvs = ((t0, 0.0), (t1, 0.0), (t1, 1.0), (t0, 1.0))
        for loop, uv in zip(f.loops, uvs):
            loop[uv_layer].uv = uv
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = (tilt_x, 0.0, 0.0)
    obj.data.materials.append(mat)
    # Give slight thickness with Solidify so both front and back read cleanly without DoubleSide z-fight
    mod = obj.modifiers.new("Solidify", "SOLIDIFY")
    mod.thickness = 0.045
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.parent = parent
    return obj


def build_pit_viper_truck() -> None:
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    mat_nose = make_mat(
        "AeroBrushedNose",
        (1.0, 1.0, 1.0, 1.0),
        metallic=0.84,
        roughness=0.18,
        image_path=TEX_DIR / "pit_viper_nose.png",
    )
    mat_side = make_mat(
        "AeroBrushedSide",
        (1.0, 1.0, 1.0, 1.0),
        metallic=0.82,
        roughness=0.20,
        image_path=TEX_DIR / "pit_viper_side.png",
    )
    mat_alu = make_mat("AeroAluminum", (0.82, 0.86, 0.91, 1.0), metallic=0.86, roughness=0.20)
    mat_chrome = make_mat("AeroChrome", (0.94, 0.96, 0.99, 1.0), metallic=0.98, roughness=0.08)
    mat_steel = make_mat("AeroDarkSteel", (0.10, 0.12, 0.16, 1.0), metallic=0.82, roughness=0.38)
    mat_glass = make_mat("AeroGlass", (0.04, 0.06, 0.11, 1.0), metallic=0.65, roughness=0.06)
    mat_blue = make_mat("AeroBlueStripe", (0.055, 0.41, 0.66, 1.0), metallic=0.62, roughness=0.22)
    mat_orange = make_mat("AeroOrangeAccent", (0.91, 0.29, 0.11, 1.0), metallic=0.40, roughness=0.24)
    mat_tire = make_mat("TireRubber", (0.045, 0.046, 0.055, 1.0), metallic=0.05, roughness=0.86)
    mat_rim_fl = make_mat("SteelRimFL", (0.82, 0.86, 0.92, 1.0), metallic=0.96, roughness=0.16)
    mat_rim_fr = make_mat("SteelRimFR", (0.82, 0.86, 0.92, 1.0), metallic=0.96, roughness=0.16)

    mat_frame = make_emissive_tex_mat(
        "PitViperFrame",
        TEX_DIR / "pit_viper_splatter.png",
        metallic=0.20,
        roughness=0.18,
        emission_strength=0.32,
    )
    mat_lens = make_emissive_tex_mat(
        "SunglassesLens",
        TEX_DIR / "pit_viper_lens.png",
        metallic=0.46,
        roughness=0.06,
        emission_strength=0.68,
    )
    mat_bumper = make_emissive_tex_mat(
        "NeonBumperSign",
        TEX_DIR / "pit_viper_bumper.png",
        metallic=0.45,
        roughness=0.20,
        emission_strength=1.45,
    )
    mat_mudflap = make_emissive_tex_mat(
        "MudflapNeonSorry",
        TEX_DIR / "pit_viper_mudflap.png",
        metallic=0.08,
        roughness=0.65,
        emission_strength=1.15,
    )
    mat_vocal = make_mat(
        "VocalizerNeonCore",
        (1.0, 0.26, 0.91, 1.0),
        metallic=0.15,
        roughness=0.12,
        emission=(1.0, 0.17, 0.84, 1.0),
        emission_strength=3.6,
    )
    mat_head = make_mat(
        "Headlight",
        (1.0, 0.97, 0.88, 1.0),
        roughness=0.1,
        emission=(1.0, 0.93, 0.74, 1.0),
        emission_strength=5.2,
    )
    mat_head_broken = make_mat("HeadlightBrokenGlass", (0.04, 0.05, 0.08, 1.0), metallic=0.76, roughness=0.14)
    mat_amber = make_mat(
        "AmberMarker",
        (1.0, 0.56, 0.08, 1.0),
        roughness=0.15,
        emission=(1.0, 0.48, 0.02, 1.0),
        emission_strength=4.0,
    )
    mat_tail = make_mat(
        "Taillight",
        (1.0, 0.08, 0.14, 1.0),
        roughness=0.14,
        emission=(1.0, 0.06, 0.10, 1.0),
        emission_strength=4.6,
    )
    mat_scorch = make_mat("DamageScorch", (0.05, 0.045, 0.045, 1.0), metallic=0.15, roughness=0.92)
    mat_crack = make_mat(
        "LensCrack",
        (1.0, 0.90, 0.98, 1.0),
        roughness=0.1,
        emission=(1.0, 0.36, 0.91, 1.0),
        emission_strength=3.4,
    )

    root = add_empty("PitViperTruckRoot", (0.0, 0.0, 0.0))

    # --- 1. CHASSIS & SCULPTED COLANI AERO SLEEPER ---
    add_box("ChassisRailL", (-0.54, -0.28, 0.56), (0.22, 5.55, 0.26), mat_steel, root, bevel=0.03)
    add_box("ChassisRailR", (0.54, -0.28, 0.56), (0.22, 5.55, 0.26), mat_steel, root, bevel=0.03)
    add_box("ChassisDeck", (0.0, -1.55, 0.72), (1.76, 2.75, 0.14), mat_steel, root, bevel=0.02)

    # Sculpted beveled aero sleeper body with side racing-stripe panels
    add_box("SleeperCore", (0.0, -0.42, 1.98), (2.22, 2.48, 2.48), mat_alu, root, bevel=0.22, bevel_segs=3, box_uv=True)
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        add_textured_plane(
            f"SleeperSidePanel{side}",
            (sgn * 1.125, -0.44, 1.98),
            2.12,
            2.10,
            mat_side,
            root,
            rot=(math.pi / 2, 0.0, -math.pi / 2 if sgn < 0 else math.pi / 2),
        )
        # Flush recessed smoked side cab window + chrome surround + door handle
        add_box(f"CabWinFrame{side}", (sgn * 1.13, 0.22, 2.42), (0.03, 0.88, 0.62), mat_chrome, root, bevel=0.012)
        add_box(f"CabWin{side}", (sgn * 1.142, 0.22, 2.42), (0.025, 0.80, 0.54), mat_glass, root, bevel=0.01)
        add_box(f"CabDoorHandle{side}", (sgn * 1.14, -0.18, 1.56), (0.04, 0.18, 0.045), mat_chrome, root, bevel=0.01)
        # Aerodynamic swept side mirror pods on twin chrome stalks
        add_cyl(f"MirrorStalkTop{side}", (sgn * 1.32, 0.54, 2.52), 0.026, 0.42, mat_chrome, root, rot=(0.0, math.pi / 2, sgn * -0.18), verts=10)
        add_cyl(f"MirrorStalkBot{side}", (sgn * 1.32, 0.54, 2.24), 0.026, 0.42, mat_chrome, root, rot=(0.0, math.pi / 2, sgn * -0.18), verts=10)
        add_box(f"AeroMirrorPod{side}", (sgn * 1.54, 0.52, 2.38), (0.14, 0.22, 0.44), mat_alu, root, rot=(0.0, 0.0, sgn * -0.14), bevel=0.05)

    # Sloped tapered rear aero deck fairing (primary chase-camera hero silhouette!)
    add_box("RearFairingBase", (0.0, -2.18, 1.56), (2.14, 1.62, 1.58), mat_alu, root, bevel=0.22, bevel_segs=3, box_uv=True)
    add_box("RearSlopeCap", (0.0, -1.96, 2.50), (1.94, 1.52, 0.44), mat_alu, root, rot=(0.48, 0.0, 0.0), bevel=0.14, bevel_segs=3)
    # Louvered engine-bay vents on rear sloped deck (facing rear chase cam!)
    for i in range(5):
        ly = -1.62 - i * 0.22
        lz = 2.98 - i * 0.115
        add_box(f"RearLouver_{i}", (0.0, ly, lz), (1.36, 0.10, 0.05), mat_steel, root, rot=(0.48, 0.0, 0.0), bevel=0.01)
    # Rear glowing neon marquee + retro tri-stripe across back face
    add_textured_plane("RearNeonMarquee", (0.0, -3.00, 1.98), 1.68, 0.42, mat_bumper, root, rot=(math.pi / 2, 0.0, 0.0))
    add_box("RearStripeBlue", (0.0, -2.99, 1.44), (2.12, 0.05, 0.30), mat_blue, root, bevel=0.012)
    add_box("RearStripeOrange", (0.0, -2.99, 1.64), (2.12, 0.05, 0.09), mat_orange, root, bevel=0.01)
    # Rear aero diffuser + twin center-mounted under-bumper exhaust tips (clear of mudflaps!)
    add_box("RearDiffuser", (0.0, -2.98, 0.48), (0.86, 0.22, 0.26), mat_steel, root, bevel=0.03)
    for fx in (-0.28, 0.0, 0.28):
        add_box(f"DiffuserFin_{fx}", (fx, -3.08, 0.48), (0.04, 0.14, 0.24), mat_alu, root)
    for ex in (-0.16, 0.16):
        add_cyl(f"UnderExhaust_{ex}", (ex, -3.05, 0.34), 0.062, 0.24, mat_chrome, root, rot=(math.pi / 2, 0.0, 0.0), verts=14)

    # Sculpted rounded wedge-cylinder aero nose with textured chevron stripes
    nose = add_cyl("AeroFrontNose", (0.0, 1.42, 1.38), 1.06, 1.62, mat_nose, root, verts=32)
    nose.scale = (1.06, 0.90, 1.0)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    # Shift vertices to taper cone top smoothly for Colani silhouette
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    bpy.ops.object.mode_set(mode="OBJECT")
    for v in nose.data.vertices:
        if v.co.z > 0.1:
            v.co.x *= 0.74
            v.co.y *= 0.80
    # Reproject front nose UVs cleanly along Y
    mesh = nose.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers[0].data
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            co = mesh.vertices[mesh.loops[li].vertex_index].co
            ang = math.atan2(co.x, max(1e-4, co.y))
            u = 0.5 + (ang / (math.pi * 1.15))
            v = (co.z + 0.81) / 1.62
            uv_layer[li].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))
    add_sphere("AeroUpperCowl", (0.0, 1.18, 2.34), (1.06, 0.76, 0.36), mat_alu, root, segs=24, rings=14)

    # Ground-effect aero skirts with cooling vent cutouts
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        add_box(f"AeroSkirt{side}", (sgn * 1.18, -0.58, 0.68), (0.14, 2.86, 0.54), mat_alu, root, bevel=0.04)
        add_box(f"SkirtBlueRail{side}", (sgn * 1.24, -0.18, 1.10), (0.055, 3.60, 0.16), mat_blue, root, bevel=0.015)
        for v_idx in range(3):
            add_box(f"SkirtVent{side}_{v_idx}", (sgn * 1.255, 0.12 - v_idx * 0.22, 0.68), (0.03, 0.12, 0.28), mat_steel, root)
        add_box(f"AeroRearArchTrim{side}", (sgn * 1.14, -1.68, 1.06), (0.14, 2.58, 0.18), mat_chrome, root, bevel=0.04)

    # --- 2. SCULPTED AIRFOIL ROOF WING / SPOILER ---
    add_box("RoofWingTop", (0.0, 0.32, 3.56), (2.42, 0.90, 0.12), mat_alu, root, rot=(-0.18, 0.0, 0.0), bevel=0.04, bevel_segs=2)
    add_box("RoofWingUnder", (0.0, 0.32, 3.49), (2.30, 0.80, 0.05), mat_orange, root, rot=(-0.18, 0.0, 0.0), bevel=0.02)
    add_cyl("RoofWingScoop", (0.0, 0.38, 3.68), 0.25, 0.78, mat_chrome, root, rot=(math.pi / 2, 0.0, 0.0), verts=18)
    add_cone("RoofWingScoopCap", (0.0, 0.76, 3.68), 0.24, 0.08, 0.14, mat_steel, root, rot=(-math.pi / 2, 0.0, 0.0), verts=16)
    for sgn in (-1.0, 1.0):
        add_box(f"RoofWingStrut_{sgn}", (sgn * 0.86, 0.32, 3.34), (0.10, 0.44, 0.38), mat_steel, root, bevel=0.02)
        add_box(f"RoofWingTip_{sgn}", (sgn * 1.22, 0.32, 3.55), (0.08, 0.94, 0.28), mat_orange, root, rot=(-0.18, 0.0, 0.0), bevel=0.02)
        add_box(f"RoofWingStrake_{sgn}", (sgn * 0.46, 0.32, 3.46), (0.04, 0.72, 0.08), mat_blue, root, rot=(-0.18, 0.0, 0.0))

    # Right stack pivots on StackRightPivot at the elbow so heavy side slams bend it outward cleanly!
    stack_right_pivot = add_empty("StackRightPivot", (1.18, -0.92, 1.06), root)
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        t_grp = add_empty(f"TurbinePod{side}", (sgn * 1.06, 1.28, 2.08), root)
        t_grp.rotation_euler = (-0.18, 0.0, sgn * 0.20)
        add_cyl(f"TurbineBarrel{side}", (0.0, 0.0, 0.0), 0.27, 1.08, mat_chrome, t_grp, rot=(math.pi / 2, 0.0, 0.0), verts=22)
        add_torus(f"TurbineIntakeLip{side}", (0.0, 0.54, 0.0), 0.26, 0.04, mat_chrome, t_grp, rot=(math.pi / 2, 0.0, 0.0), maj_segs=20, min_segs=8)
        add_cyl(f"TurbineThroat{side}", (0.0, 0.49, 0.0), 0.22, 0.14, mat_steel, t_grp, rot=(math.pi / 2, 0.0, 0.0), verts=18)
        add_cone(f"TurbineSpinner{side}", (0.0, 0.54, 0.0), 0.09, 0.015, 0.18, mat_chrome, t_grp, rot=(math.pi / 2, 0.0, 0.0), verts=14)
        for r in range(4):
            add_torus(f"TurbineRib{side}_{r}", (0.0, 0.34 - r * 0.22, 0.0), 0.285, 0.028, mat_steel, t_grp, rot=(math.pi / 2, 0.0, 0.0), maj_segs=18, min_segs=8)
        add_box(f"TurbinePylon{side}", (sgn * -0.18, -0.05, 0.0), (0.28, 0.52, 0.14), mat_steel, t_grp, bevel=0.02)
        # Merge turbine parts directly into root (reduces Facecam draw calls by 4!)
        bpy.context.view_layer.update()
        for child in list(t_grp.children):
            mw = child.matrix_world.copy()
            child.parent = root
            child.matrix_world = mw
        bpy.data.objects.remove(t_grp, do_unlink=True)

        # Tall rear stacks + lower curved elbow + chrome clamps
        st_parent = stack_right_pivot if side == "R" else root
        ox, oy, oz = (1.18, -0.92, 1.06) if side == "R" else (0.0, 0.0, 0.0)
        add_cyl(f"StackPipe{side}", (sgn * 1.24 - ox, -0.92 - oy, 2.42 - oz), 0.11, 2.75, mat_chrome, st_parent, verts=16)
        add_cyl(f"StackElbow{side}", (sgn * 1.06 - ox, -0.92 - oy, 1.06 - oz), 0.095, 0.42, mat_chrome, st_parent, rot=(0.0, math.pi / 2, 0.0), verts=14)
        add_cyl(f"StackShield{side}", (sgn * 1.24 - ox, -0.92 - oy, 1.98 - oz), 0.155, 1.28, mat_steel, st_parent, verts=16)
        for cz in (1.40, 2.02, 2.58):
            add_torus(f"StackClamp{side}_{cz}", (sgn * 1.24 - ox, -0.92 - oy, cz - oz), 0.16, 0.022, mat_chrome, st_parent, maj_segs=14, min_segs=6)
        add_cyl(f"StackTipMesh{side}", (sgn * 1.24 - ox, -0.98 - oy, 3.84 - oz), 0.115, 0.26, mat_chrome, st_parent, rot=(0.32, 0.0, 0.0), verts=16)
        add_empty(f"StackTip{side}", (sgn * 1.24 - ox, -1.02 - oy, 3.96 - oz), st_parent)

    # --- 4. ARTICULATED VOCALIZER GRILLE / JAW (JawPivot) ---
    add_box("UpperGrilleBacking", (0.0, 2.00, 2.18), (1.18, 0.22, 0.30), mat_steel, root, bevel=0.02)
    for i in range(9):
        gx = -0.48 + i * 0.12
        add_box(f"UpperGrilleTooth_{i}", (gx, 2.12, 2.18), (0.052, 0.08, 0.24), mat_chrome, root, bevel=0.01)

    jaw_pivot = add_empty("JawPivot", (0.0, 1.88, 2.02), root)
    add_box("JawChromeLip", (0.0, 0.18, -0.06), (1.26, 0.34, 0.16), mat_chrome, jaw_pivot, bevel=0.03)
    add_box("JawVocalizerBar", (0.0, 0.24, 0.02), (0.98, 0.10, 0.10), mat_vocal, jaw_pivot, bevel=0.015)
    for i in range(7):
        gx = -0.39 + i * 0.13
        add_box(f"JawRib_{i}", (gx, 0.35, -0.06), (0.05, 0.06, 0.12), mat_chrome, jaw_pivot)
    for sgn in (-1.0, 1.0):
        add_cyl(f"JawHinge_{sgn}", (sgn * 0.64, 0.08, -0.02), 0.05, 0.22, mat_chrome, jaw_pivot, rot=(0.45, 0.0, 0.0), verts=10)

    # --- 5. CURVED PIT VIPER SUNGLASSES (SunglassesRoot) ---
    shades_root = add_empty("SunglassesRoot", (0.0, 2.16, 2.62), root)
    add_curved_shield("PitViperShieldLens", 2.45, 1.08, 0.84, (0.0, 0.16, 0.0), mat_lens, shades_root, segs=32, tilt_x=0.06)
    add_curved_shield("PitViperBrowBar", 2.49, 1.14, 0.17, (0.0, 0.16, 0.45), mat_frame, shades_root, segs=28, tilt_x=0.06)
    add_box("PitViperBrowCap", (0.0, -0.08, 0.44), (2.56, 0.18, 0.16), mat_frame, shades_root, bevel=0.035)
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        add_box(f"PitViperHinge{side}", (sgn * 1.26, -0.14, 0.26), (0.18, 0.26, 0.30), mat_frame, shades_root, bevel=0.03)
        add_cyl(f"PitViperPin{side}", (sgn * 1.32, -0.14, 0.26), 0.04, 0.18, mat_frame, shades_root, verts=10)
        add_box(f"PitViperArm{side}", (sgn * 1.27, -1.12, 0.16), (0.12, 1.98, 0.22), mat_frame, shades_root, rot=(0.14, 0.0, 0.0), bevel=0.03)
        add_box(f"PitViperHook{side}", (sgn * 1.27, -2.04, -0.14), (0.11, 0.18, 0.48), mat_frame, shades_root, rot=(-0.24, 0.0, 0.0), bevel=0.03)

    # --- 6. AERO FENDERS, HINGED FRONT BUMPER (FrontBumperPivot) & SPLIT L/R HEADLIGHTS ---
    # Centered at x = 0.0 so the low-slung aero chin splitter stays above ground (Y >= 0.008m) at full -0.17 rad droop
    bp_x, bp_y, bp_z = 0.0, 2.48, 0.52
    bumper_pivot = add_empty("FrontBumperPivot", (bp_x, bp_y, bp_z), root)
    headlight_intact_l = add_empty("HeadlightIntactL", (0.0, 0.0, 0.0), bumper_pivot)
    headlight_intact_r = add_empty("HeadlightIntactR", (0.0, 0.0, 0.0), bumper_pivot)
    headlight_broken_l = add_empty("HeadlightBrokenL", (0.0, 0.0, 0.0), bumper_pivot)
    headlight_broken_r = add_empty("HeadlightBrokenR", (0.0, 0.0, 0.0), bumper_pivot)

    for side, sgn in (("L", -1.0), ("R", 1.0)):
        add_box(f"AeroFenderWing{side}", (sgn * 1.18, 1.48, 1.05), (0.78, 1.48, 0.22), mat_alu, root, rot=(-0.06, sgn * 0.14, 0.0), bevel=0.06)
        add_box(f"AeroFenderFlap{side}", (sgn * 1.22, 2.16, 0.92), (0.70, 0.42, 0.08), mat_chrome, root, rot=(-0.22, sgn * 0.12, 0.0), bevel=0.025)
        add_box(f"BumperAmber{side}", (sgn * 1.18 - bp_x, 2.68 - bp_y, 0.50 - bp_z), (0.24, 0.08, 0.14), mat_amber, bumper_pivot, bevel=0.015)
        add_box(f"HeadlightBezel{side}", (sgn * 0.86 - bp_x, 2.66 - bp_y, 0.52 - bp_z), (0.38, 0.08, 0.21), mat_chrome, bumper_pivot, bevel=0.02)

        hl_intact_grp = headlight_intact_l if side == "L" else headlight_intact_r
        hl_broken_grp = headlight_broken_l if side == "L" else headlight_broken_r
        add_box(f"Headlight{side}", (sgn * 0.86 - bp_x, 2.70 - bp_y, 0.52 - bp_z), (0.32, 0.07, 0.15), mat_head, hl_intact_grp, bevel=0.015)
        # Broken headlight: shattered dark glass + crack ribs matching sorry_truck.glb parity
        add_box(f"HeadlightBrokenPane{side}", (sgn * 0.86 - bp_x, 2.695 - bp_y, 0.52 - bp_z), (0.32, 0.06, 0.15), mat_head_broken, hl_broken_grp, bevel=0.01)
        add_box(f"HeadlightCrackA{side}", (sgn * 0.86 + sgn * 0.03 - bp_x, 2.728 - bp_y, 0.53 - bp_z), (0.24, 0.012, 0.018), mat_head_broken, hl_broken_grp, rot=(0.0, sgn * 0.52, 0.0))
        add_box(f"HeadlightCrackB{side}", (sgn * 0.86 - sgn * 0.04 - bp_x, 2.728 - bp_y, 0.50 - bp_z), (0.18, 0.012, 0.016), mat_head_broken, hl_broken_grp, rot=(0.0, -sgn * 0.68, 0.0))

    add_box("FrontBumperBody", (0.0 - bp_x, 2.48 - bp_y, 0.52 - bp_z), (2.78, 0.36, 0.46), mat_chrome, bumper_pivot, bevel=0.05)
    add_box("FrontBumperTopLip", (0.0 - bp_x, 2.50 - bp_y, 0.76 - bp_z), (2.82, 0.40, 0.05), mat_chrome, bumper_pivot, bevel=0.015)
    add_box("FrontChinSplitter", (0.0 - bp_x, 2.58 - bp_y, 0.27 - bp_z), (2.84, 0.48, 0.05), mat_chrome, bumper_pivot, bevel=0.015)
    add_textured_plane("FrontBumperNeonSign", (0.0 - bp_x, 2.675 - bp_y, 0.52 - bp_z), 1.76, 0.44, mat_bumper, bumper_pivot, rot=(math.pi / 2, 0.0, math.pi))

    # Rear bumper, taillight bar & glowing neon-pink "I'm sorry" mudflaps
    add_box("RearCrossmember", (0.0, -3.00, 0.68), (2.18, 0.20, 0.28), mat_chrome, root, bevel=0.03)
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        add_box(f"TaillightBezel{side}", (sgn * 0.78, -3.00, 0.96), (0.48, 0.08, 0.20), mat_chrome, root, bevel=0.015)
        add_box(f"Taillight{side}", (sgn * 0.78, -3.03, 0.96), (0.42, 0.07, 0.14), mat_tail, root, bevel=0.015)
        add_box(f"MudflapHanger{side}", (sgn * 0.78, -3.01, 0.82), (0.72, 0.08, 0.07), mat_chrome, root, bevel=0.015)
        add_box(f"MudflapBack{side}", (sgn * 0.78, -3.03, 0.48), (0.66, 0.05, 0.64), mat_steel, root)
        add_textured_plane(f"MudflapSign{side}", (sgn * 0.78, -3.062, 0.48), 0.62, 0.60, mat_mudflap, root, rot=(math.pi / 2, 0.0, 0.0))

    # --- 7. DAMAGE STAGES ---
    dmg1 = add_empty("DamageStage1", (0.0, 0.0, 0.0), root)
    add_box("Dmg1NoseScuffL", (-0.62, 2.26, 1.56), (0.42, 0.06, 0.08), mat_scorch, dmg1, rot=(0.0, 0.32, 0.35))
    add_box("Dmg1NoseScuffR", (0.58, 2.38, 1.24), (0.36, 0.06, 0.07), mat_scorch, dmg1, rot=(0.0, -0.24, -0.35))

    dmg2 = add_empty("DamageStage2", (0.0, 0.0, 0.0), root)
    add_sphere("Dmg2ScorchNose", (-0.42, 2.28, 1.48), (0.26, 0.12, 0.24), mat_scorch, dmg2)
    add_box("Dmg2LensCrackA", (0.56, 2.36, 2.66), (0.74, 0.04, 0.035), mat_crack, dmg2, rot=(0.0, -0.52, 0.15))
    add_box("Dmg2LensCrackB", (0.52, 2.36, 2.60), (0.54, 0.04, 0.03), mat_crack, dmg2, rot=(0.0, 0.62, 0.15))

    # --- 8. FRONT RACING WHEELS & TRIPLE REAR AXLES ---
    for side, sx, rim_mat in (("FL", -1.16, mat_rim_fl), ("FR", 1.16, mat_rim_fr)):
        sgn = -1.0 if side == "FL" else 1.0
        pivot = add_empty(f"WheelPivot{side}", (sx, 1.55, 0.56), root)
        w_grp = add_empty(f"Wheel{side}", (0.0, 0.0, 0.0), pivot)
        rim = add_cyl(f"Rim{side}", (0.0, 0.0, 0.0), 0.38, 0.42, rim_mat, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=22)
        lip = add_torus(f"RimLip{side}", (sgn * 0.20, 0.0, 0.0), 0.36, 0.032, rim_mat, w_grp, rot=(0.0, math.pi / 2, 0.0), maj_segs=20, min_segs=8)
        hub = add_cyl(f"RimHub{side}", (sgn * 0.21, 0.0, 0.0), 0.13, 0.09, rim_mat, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=14)
        join_specific_objects([rim, lip, hub], rim, w_grp)
        add_cyl(f"Tire{side}", (0.0, 0.0, 0.0), 0.56, 0.40, mat_tire, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=24)

    for idx, ry in enumerate((-0.78, -1.66, -2.48), 1):
        for side, sx, sgn in (("RL", -1.06, -1.0), ("RR", 1.06, 1.0)):
            w_grp = add_empty(f"Wheel{side}{idx}", (sx, ry, 0.54), root)
            add_cyl(f"RearTireOut_{side}{idx}", (sgn * 0.14, 0.0, 0.0), 0.54, 0.32, mat_tire, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=18)
            add_cyl(f"RearTireIn_{side}{idx}", (-sgn * 0.18, 0.0, 0.0), 0.54, 0.32, mat_tire, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=18)
            add_cyl(f"RearRim_{side}{idx}", (sgn * 0.16, 0.0, 0.0), 0.32, 0.34, mat_chrome, w_grp, rot=(0.0, math.pi / 2, 0.0), verts=16)
            add_torus(f"RearLip_{side}{idx}", (sgn * 0.32, 0.0, 0.0), 0.29, 0.028, mat_chrome, w_grp, rot=(0.0, math.pi / 2, 0.0), maj_segs=16, min_segs=6)
            join_children_by_material(w_grp, prefix=f"Wheel{side}{idx}_")

    # Join static & sub-rig meshes by material (keeps total intact visible meshes <= 38!)
    join_children_by_material(root, prefix="PitViper_")
    join_children_by_material(stack_right_pivot, prefix="StackR_")
    join_children_by_material(bumper_pivot, prefix="FrontBumper_")
    join_children_by_material(jaw_pivot, prefix="Jaw_")
    join_children_by_material(shades_root, prefix="Shades_")
    join_children_by_material(headlight_intact_l, name_by_mat={"Headlight": "HeadlightIntactL_Lens"})
    join_children_by_material(headlight_intact_r, name_by_mat={"Headlight": "HeadlightIntactR_Lens"})
    join_children_by_material(headlight_broken_l, name_by_mat={"HeadlightBrokenGlass": "HeadlightBrokenL_Glass"})
    join_children_by_material(headlight_broken_r, name_by_mat={"HeadlightBrokenGlass": "HeadlightBrokenR_Glass"})
    join_children_by_material(dmg1, prefix="Dmg1_")
    join_children_by_material(dmg2, prefix="Dmg2_")

    for hidden_grp in (dmg1, dmg2, headlight_broken_l, headlight_broken_r):
        hidden_grp.hide_render = True
        for o in hidden_grp.children:
            o.hide_render = True

    total_meshes = sum(1 for o in bpy.data.objects if o.type == "MESH")
    glb_path = OUT_DIR / "pit_viper_truck.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
    )
    print(f"Exported {glb_path} ({glb_path.stat().st_size / 1024:.1f} KB, meshes={total_meshes})")


def render_previews() -> None:
    import mathutils

    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    clear_scene()
    scene = bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=str(OUT_DIR / "pit_viper_truck.glb"))

    for name in ("DamageStage1", "DamageStage2", "HeadlightBrokenL", "HeadlightBrokenR"):
        obj = bpy.data.objects.get(name)
        if obj is not None:
            obj.hide_render = True
            for c in obj.children:
                c.hide_render = True

    mat_floor = make_mat("AsphaltFloor", (0.14, 0.15, 0.18, 1.0), metallic=0.06, roughness=0.40)
    add_box("PreviewGround", (0.0, 0.0, -0.05), (40.0, 40.0, 0.1), mat_floor)

    world = bpy.data.worlds.new("LookdevWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.36, 0.42, 0.56, 1.0)
    bg.inputs[1].default_value = 1.15

    bpy.ops.object.light_add(type="SUN", location=(8.0, 10.0, 12.0), rotation=(0.72, 0.25, -2.4))
    bpy.context.active_object.data.energy = 3.5

    bpy.ops.object.camera_add(location=(5.4, 7.6, 2.75))
    cam = bpy.context.active_object
    scene.camera = cam
    cam.data.lens = 36.0
    cam.rotation_euler = (mathutils.Vector((0.0, 0.5, 1.65)) - cam.location).to_track_quat("-Z", "Y").to_euler()

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 640
    out_front = PREVIEW_DIR / "lookdev_pit_viper_front.png"
    scene.render.filepath = str(out_front)
    bpy.ops.render.render(write_still=True)

    cam.location = mathutils.Vector((-4.8, -7.8, 3.1))
    cam.rotation_euler = (mathutils.Vector((0.0, -0.4, 1.65)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    out_rear = PREVIEW_DIR / "lookdev_pit_viper_rear.png"
    scene.render.filepath = str(out_rear)
    bpy.ops.render.render(write_still=True)

    # Damaged parity verification shot: broken R headlight, crooked bumper, bent R stack
    def set_group_vis(name: str, vis: bool) -> None:
        obj = bpy.data.objects.get(name)
        if obj is None:
            return
        obj.hide_render = not vis
        for c in obj.children:
            c.hide_render = not vis

    set_group_vis("DamageStage1", True)
    set_group_vis("DamageStage2", True)
    set_group_vis("HeadlightIntactL", True)
    set_group_vis("HeadlightBrokenL", False)
    set_group_vis("HeadlightIntactR", False)
    set_group_vis("HeadlightBrokenR", True)
    bp_obj = bpy.data.objects.get("FrontBumperPivot")
    if bp_obj is not None:
        bp_obj.rotation_mode = "XYZ"
        bp_obj.rotation_euler = (0.0, 0.17, 0.0)
    sp_obj = bpy.data.objects.get("StackRightPivot")
    if sp_obj is not None:
        sp_obj.rotation_mode = "XYZ"
        sp_obj.rotation_euler = (0.0, 0.34, 0.0)

    cam.location = mathutils.Vector((4.8, 7.2, 2.35))
    cam.rotation_euler = (mathutils.Vector((0.0, 0.9, 1.45)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    out_dmg = PREVIEW_DIR / "lookdev_pit_viper_damaged.png"
    scene.render.filepath = str(out_dmg)
    bpy.ops.render.render(write_still=True)
    print("Rendered Pit Viper previews:", out_front, out_rear, out_dmg)


def main() -> None:
    build_pit_viper_truck()
    render_previews()


if __name__ == "__main__":
    main()
