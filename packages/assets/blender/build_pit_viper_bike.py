#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for the Pit Viper neon aero superbike (`pit_viper_bike.glb`).

Coordinate convention (matches sorry_truck.glb & the_pack_chopper.glb):
- Built in Blender with +Y = Forward, +Z = Up, +X = Right, ground at Z = 0.0.
- Exports with export_yup=True to Three.js -Z forward, +Y up, ground at Y = 0.0.

Anchor contract (Hog Rash):
- RiderSeatAnchor, FootpegLeftAnchor, FootpegRightAnchor, WeaponHolsterL, WeaponHolsterR
- ExhaustTipL, ExhaustTipR
- WheelPivotFL (owns GripLeftAnchor, GripRightAnchor, WheelFL -> TireFL + RimFL, HeadlightsIntact)
- WheelPivotFR (owns WheelFR -> TireFR + RimFR)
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
    add_box,
    add_cyl,
    add_empty,
    add_torus,
    clear_scene,
    ensure_box_uvs,
    join_children_by_material,
    join_specific_objects,
    make_mat,
)
from build_the_pack_chopper import add_tube_between
from common.uv_bake import (
    add_hog_rash_anchors,
    add_weighted_bevel,
    export_optimized_glb,
    make_brake_rotor,
    make_curved_fender,
    make_pbr_carbon_mat,
    make_pbr_chrome_mat,
    make_pbr_leather_mat,
    make_pbr_metal_mat,
    make_pbr_paint_mat,
    make_pbr_tire_mat,
    make_ruby_taillight_mat,
    render_turntable_sheet,
    subdivide_smooth,
    unwrap_uv_smart,
)

PREVIEW_DIR = Path(os.environ.get("PREVIEW_DIR", tempfile.gettempdir()))


def _viper_livery_decal(base: np.ndarray, rough: np.ndarray, metal: np.ndarray) -> None:
    """Cohesive side-projected obsidian + electric cyan + neon magenta viper fang livery."""
    h, w, _ = base.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / w  # 0 = tail (-Y), 1 = nose (+Y)
    v = 1.0 - yy / h  # 0 = lower belly, 1 = upper cowl

    # Continuous swept forward viper fang speed stripe spanning tail -> tank -> nose
    fang_line = 0.28 + 0.36 * u - 0.14 * np.clip(u - 0.65, 0.0, 0.35)
    magenta_band = np.abs(v - fang_line) < 0.036
    cyan_edge = (np.abs(v - (fang_line + 0.056)) < 0.019) | (np.abs(v - (fang_line - 0.052)) < 0.012)
    # Sharp secondary accent slash along upper tail/nose brow
    brow_line = 0.68 - 0.06 * u
    cyan_brow = (u > 0.08) & (u < 0.90) & (np.abs(v - brow_line) < 0.014)

    base[magenta_band, 0] = 0.96
    base[magenta_band, 1] = 0.04
    base[magenta_band, 2] = 0.56
    rough[magenta_band] = 0.14
    metal[magenta_band] = 0.35

    cmask = cyan_edge | cyan_brow
    base[cmask, 0] = 0.03
    base[cmask, 1] = 0.90
    base[cmask, 2] = 1.00
    rough[cmask] = 0.12
    metal[cmask] = 0.30


def _apply_side_world_uvs(obj: bpy.types.Object, y_min: float = -1.75, y_max: float = 1.65, z_min: float = 0.32, z_max: float = 1.66) -> None:
    """Project continuous side-profile UVs in world space so livery slashes flow unbroken nose-to-tail."""
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    else:
        mesh.uv_layers[0].name = "UVMap"
    uv_data = mesh.uv_layers[0].data
    inv_y = 1.0 / max(1e-4, y_max - y_min)
    inv_z = 1.0 / max(1e-4, z_max - z_min)
    mat_w = obj.matrix_world
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            co = mat_w @ mesh.vertices[mesh.loops[li].vertex_index].co
            u = max(0.0, min(1.0, (co.y - y_min) * inv_y))
            v = max(0.0, min(1.0, (co.z - z_min) * inv_z))
            uv_data[li].uv = (u, v)


def _make_tinted_screen_mat() -> bpy.types.Material:
    mat = bpy.data.materials.new("WindscreenLens")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.14, 0.015, 0.10, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.72
    bsdf.inputs["Roughness"].default_value = 0.05
    bsdf.inputs["Alpha"].default_value = 0.56
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.03
    bsdf.inputs["Emission Color"].default_value = (0.65, 0.04, 0.42, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.16
    if hasattr(mat, "blend_method"):
        mat.blend_method = "BLEND"
    return mat


def _build_aero_nose_cowl(mat: bpy.types.Material, parent: bpy.types.Object) -> bpy.types.Object:
    """Single-manifold swept razor superbike upper nose cowl with open recessed cockpit (ZERO Z-fighting)."""
    bm = bmesh.new()
    # Cross-section stations along Y: open horseshoe arch at rear (cockpit pocket), tapering to razor snout
    stations = [
        (0.58, 0.46, 1.24, 0.24, 0.08),
        (0.84, 0.43, 1.22, 0.24, 0.06),
        (1.12, 0.36, 1.14, 0.20, 0.04),
        (1.38, 0.24, 1.04, 0.13, 0.02),
        (1.56, 0.11, 0.96, 0.06, 0.01),
    ]
    rings = []
    segs = 14  # arch wrapping from left lower cheek (-pi*0.78) over nose crest to right lower cheek (+pi*0.78)
    for y, hw, zc, hh, flare in stations:
        row = []
        for i in range(segs):
            t = i / (segs - 1)
            ang = math.radians(-135.0 + t * 270.0)
            x = math.sin(ang) * (hw + flare * (1.0 - abs(math.cos(ang))))
            z = zc + math.cos(ang) * hh
            # Tuck chin sharp toward center for ram-air snout look
            if abs(ang) > math.pi * 0.55 and y > 1.0:
                z += 0.04
            row.append(bm.verts.new((x, y, z)))
        rings.append(row)
    for r in range(len(rings) - 1):
        r0, r1 = rings[r], rings[r + 1]
        for i in range(segs - 1):
            f = bm.faces.new((r0[i], r0[i + 1], r1[i + 1], r1[i]))
            f.smooth = True
    # Close razor snout tip cleanly
    tip_c = bm.verts.new((0.0, 1.60, 0.95))
    for i in range(segs - 1):
        f = bm.faces.new((rings[-1][i], rings[-1][i + 1], tip_c))
        f.smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("AeroNoseMesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("AeroNose", me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    sol = obj.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = 0.036
    sol.offset = -1.0  # thicken INWARD so outer surface stays cleanly separated from windscreen!
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sol.name)
    add_weighted_bevel(obj, width=0.012, segments=2, angle_limit_deg=42.0)
    obj.parent = parent
    bpy.context.view_layer.update()
    _apply_side_world_uvs(obj)
    return obj


def _build_double_bubble_windscreen(mat: bpy.types.Material, parent: bpy.types.Object) -> bpy.types.Object:
    """Smooth curved windscreen raised cleanly >= 0.025m above AeroNose rim (zero coplanar intersection!)."""
    bm = bmesh.new()
    rows = []
    y_stops = [
        (0.76, 0.25, 1.56, 0.14),
        (0.94, 0.24, 1.53, 0.13),
        (1.12, 0.21, 1.44, 0.10),
        (1.30, 0.15, 1.30, 0.06),
        (1.42, 0.08, 1.18, 0.025),
    ]
    segs = 14
    for y, hw, z_top, arch_h in y_stops:
        row = []
        for i in range(segs):
            u = (i / (segs - 1)) * 2.0 - 1.0
            x = u * hw
            z = z_top - arch_h * (u * u)
            row.append(bm.verts.new((x, y, z)))
        rows.append(row)
    for r in range(len(rows) - 1):
        r0, r1 = rows[r], rows[r + 1]
        for i in range(segs - 1):
            f = bm.faces.new((r0[i], r0[i + 1], r1[i + 1], r1[i]))
            f.smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("WindscreenMesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("Windscreen", me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    sol = obj.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = 0.014
    sol.offset = 1.0
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sol.name)
    for p in obj.data.polygons:
        p.use_smooth = True
    ensure_box_uvs(obj)
    obj.parent = parent
    return obj


def _build_compound_side_fairing(name: str, sgn: float, mat: bpy.types.Material, parent: bpy.types.Object) -> bpy.types.Object:
    """Compound-curved lofted superbike side fairing wrapping seamlessly from nose into belly pan."""
    bm = bmesh.new()
    # Loft 5 vertical columns from rear engine gill (-0.28) forward to nose intake (1.16)
    cols = [
        (-0.34, [(0.24, 0.42), (0.28, 0.62), (0.26, 0.84), (0.22, 1.04)]),
        (0.06, [(0.26, 0.38), (0.36, 0.64), (0.40, 0.92), (0.36, 1.14)]),
        (0.46, [(0.24, 0.35), (0.40, 0.66), (0.44, 0.98), (0.42, 1.24)]),
        (0.84, [(0.22, 0.46), (0.36, 0.70), (0.42, 0.98), (0.40, 1.20)]),
        (1.14, [(0.16, 0.64), (0.26, 0.82), (0.32, 0.98), (0.32, 1.12)]),
    ]
    grid = []
    for y, pts in cols:
        row = [bm.verts.new((sgn * x, y, z)) for x, z in pts]
        grid.append(row)
    for c in range(len(grid) - 1):
        g0, g1 = grid[c], grid[c + 1]
        for k in range(len(g0) - 1):
            quad = (g0[k], g1[k], g1[k + 1], g0[k + 1]) if sgn > 0 else (g0[k], g0[k + 1], g1[k + 1], g1[k])
            f = bm.faces.new(quad)
            f.smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(f"{name}Mesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    sol = obj.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = 0.042
    sol.offset = -1.0
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sol.name)
    add_weighted_bevel(obj, width=0.012, segments=2, angle_limit_deg=42.0)
    obj.parent = parent
    bpy.context.view_layer.update()
    _apply_side_world_uvs(obj)
    return obj


def _build_airfoil_winglet(name: str, sgn: float, mat: bpy.types.Material, parent: bpy.types.Object) -> bpy.types.Object:
    """Swept MotoGP carbon airfoil winglet anchored into nose fairing cheek (no cookie-sheet slab)."""
    bm = bmesh.new()
    # Root chord on nose fairing -> swept tapered wingtip angled down/back
    root_pts = [
        (sgn * 0.36, 1.24, 1.00),
        (sgn * 0.39, 1.02, 1.07),
        (sgn * 0.39, 0.86, 1.05),
        (sgn * 0.38, 1.04, 1.01),
    ]
    tip_pts = [
        (sgn * 0.56, 1.12, 0.96),
        (sgn * 0.58, 0.98, 1.01),
        (sgn * 0.56, 0.90, 0.99),
        (sgn * 0.56, 0.99, 0.965),
    ]
    rv = [bm.verts.new(p) for p in root_pts]
    tv = [bm.verts.new(p) for p in tip_pts]
    n = len(rv)
    for i in range(n):
        j = (i + 1) % n
        quad = (rv[i], rv[j], tv[j], tv[i]) if sgn > 0 else (rv[i], tv[i], tv[j], rv[j])
        f = bm.faces.new(quad)
        f.smooth = True
    bm.faces.new(tv if sgn > 0 else list(reversed(tv))).smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(f"{name}Mesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    add_weighted_bevel(obj, width=0.008, segments=2)
    unwrap_uv_smart(obj)
    obj.parent = parent
    return obj


def _build_unified_tank(mat: bpy.types.Material, parent: bpy.types.Object) -> bpy.types.Object:
    """Knee-indented sculpted superbike fuel tank sitting flush into fairing & saddle."""
    bm = bmesh.new()
    # Cross-section stations along Y: rear saddle junction (-0.28) -> crest (0.28) -> nose collar (0.76)
    stations = [
        (-0.28, 0.24, 1.06, 0.14),
        (0.02, 0.30, 1.18, 0.22),
        (0.28, 0.38, 1.24, 0.26),
        (0.54, 0.39, 1.26, 0.24),
        (0.76, 0.30, 1.24, 0.16),
    ]
    rings = []
    segs = 18
    for y, hw, zc, hh in stations:
        row = []
        for i in range(segs):
            a = (i / segs) * math.tau
            sx, sz = math.sin(a), math.cos(a)
            x = sx * hw
            # Carve knee grip indents along lower mid-flanks
            if -0.10 < y < 0.42 and sz < 0.15 and sz > -0.55:
                x *= 0.86
            z = zc + (sz * hh if sz >= 0 else sz * hh * 0.68)
            row.append(bm.verts.new((x, y, z)))
        rings.append(row)
    for r in range(len(rings) - 1):
        r0, r1 = rings[r], rings[r + 1]
        for i in range(segs):
            j = (i + 1) % segs
            f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            f.smooth = True
    bm.faces.new(list(reversed(rings[0]))).smooth = True
    bm.faces.new(rings[-1]).smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("FuelTankMesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("FuelTank", me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    subdivide_smooth(obj, 1)
    obj.parent = parent
    bpy.context.view_layer.update()
    _apply_side_world_uvs(obj)
    return obj


def _build_upswept_tail(mat: bpy.types.Material, parent: bpy.types.Object) -> bpy.types.Object:
    """Continuous razor-sharp upswept superbike tail cowl enclosing recessed taillight cavity."""
    bm = bmesh.new()
    stations = [
        (-0.74, 0.24, 1.06, 0.11),
        (-0.98, 0.25, 1.16, 0.14),
        (-1.26, 0.22, 1.28, 0.12),
        (-1.54, 0.17, 1.38, 0.085),
        (-1.68, 0.12, 1.44, 0.055),
    ]
    rings = []
    segs = 14
    for y, hw, zc, hh in stations:
        row = []
        for i in range(segs):
            a = (i / segs) * math.tau
            x = math.sin(a) * hw
            z = zc + math.cos(a) * hh
            row.append(bm.verts.new((x, y, z)))
        rings.append(row)
    for r in range(len(rings) - 1):
        r0, r1 = rings[r], rings[r + 1]
        for i in range(segs):
            j = (i + 1) % segs
            f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            f.smooth = True
    bm.faces.new(list(reversed(rings[0]))).smooth = True
    bm.faces.new(rings[-1]).smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("TailCowlMesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("TailCowl", me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    subdivide_smooth(obj, 1)
    obj.parent = parent
    bpy.context.view_layer.update()
    _apply_side_world_uvs(obj)
    return obj


def _build_y_spoke_rim(name: str, tire_r: float, rim_r: float, width: float, mat_rim: bpy.types.Material, mat_stripe: bpy.types.Material, mat_hub: bpy.types.Material, parent: bpy.types.Object) -> bpy.types.Object:
    """Open 5-pair Y-spoke sportbike alloy wheel rim so dual brake discs & rotors stay visible."""
    parts = [
        add_torus(f"{name}_Hoop", (0.0, 0.0, 0.0), rim_r, width * 0.14, mat_rim, parent, rot=(0.0, math.pi / 2, 0.0), maj_segs=32, min_segs=10),
        add_torus(f"{name}_LipL", (-width * 0.42, 0.0, 0.0), rim_r, 0.012, mat_stripe, parent, rot=(0.0, math.pi / 2, 0.0), maj_segs=32, min_segs=6),
        add_torus(f"{name}_LipR", (width * 0.42, 0.0, 0.0), rim_r, 0.012, mat_stripe, parent, rot=(0.0, math.pi / 2, 0.0), maj_segs=32, min_segs=6),
        add_cyl(f"{name}_Hub", (0.0, 0.0, 0.0), 0.075, width * 0.92, mat_hub, parent, rot=(0.0, math.pi / 2, 0.0), verts=16),
    ]
    for si in range(5):
        base_a = (si / 5.0) * math.tau
        for spread in (-0.16, 0.16):
            p0 = (0.0, math.sin(base_a) * 0.068, math.cos(base_a) * 0.068)
            p1 = (0.0, math.sin(base_a + spread) * (rim_r - 0.015), math.cos(base_a + spread) * (rim_r - 0.015))
            parts.append(add_tube_between(f"{name}_Y_{si}_{spread}", p0, p1, 0.014, mat_rim, parent, verts=8, radius_end=0.011))
    # Keep rim lip stripes as separate mat only if joined separately; join structural rim + spokes in one mesh
    rim_core = join_specific_objects([parts[0], parts[3]] + parts[4:], parts[0], parent)
    rim_core.name = name
    # Also join both magenta pinstripes into one compact ring child
    stripes = join_specific_objects([parts[1], parts[2]], parts[1], parent)
    stripes.name = f"{name}Stripe"
    ensure_box_uvs(rim_core)
    return rim_core


def build_pit_viper_bike() -> Path:
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    mat_paint = make_pbr_paint_mat(
        "ViperAeroPaint",
        base_rgb=(0.042, 0.044, 0.062),
        flake_amp=0.06,
        roughness_range=(0.12, 0.22),
        metallic=0.80,
        panel_lines=False,
        wear=0.04,
        decal_fn=_viper_livery_decal,
        res=1024,
        seed=107,
    )
    mat_carbon = make_pbr_carbon_mat("ViperCarbon", tint_rgb=(0.088, 0.095, 0.12), res=512, seed=113)
    mat_gold = make_pbr_metal_mat("ViperGoldFork", base_rgb=(0.94, 0.72, 0.16), metallic=0.94, scratch_amp=0.08, res=512, seed=121)
    mat_chrome = make_pbr_chrome_mat("ViperTitaniumExhaust", tint_rgb=(0.86, 0.88, 0.94), brush_amp=0.08, heat_blue=True, res=512, seed=131)
    mat_steel = make_pbr_metal_mat("ViperDarkAlloy", base_rgb=(0.16, 0.18, 0.22), metallic=0.88, scratch_amp=0.14, res=512, seed=141)
    mat_tire = make_pbr_tire_mat("ViperSportTire", tread_style="sport", res=512, seed=151)
    mat_rim_stripe = make_mat(
        "ViperRimStripe",
        (0.96, 0.08, 0.62, 1.0),
        metallic=0.45,
        roughness=0.18,
        emission=(0.96, 0.06, 0.58, 1.0),
        emission_strength=0.45,
    )
    mat_seat = make_pbr_leather_mat("ViperAlcantaraSeat", base_rgb=(0.065, 0.065, 0.082), stitch=True, res=512, seed=171)
    mat_screen = _make_tinted_screen_mat()
    mat_drl = make_mat(
        "Headlight",
        (0.18, 0.96, 1.0, 1.0),
        roughness=0.08,
        emission=(0.08, 0.94, 1.0, 1.0),
        emission_strength=3.8,
    )
    mat_tail = make_ruby_taillight_mat("ViperTailNeon")
    mat_cavity = make_mat("ViperIntakeDark", (0.015, 0.015, 0.022, 1.0), metallic=0.1, roughness=0.92)

    root = add_empty("PitViperBikeRoot", (0.0, 0.0, 0.0))

    # --- 1. TWIN-SPAR CHASSIS, CAST SWINGARM, BELLY PAN, ENGINE & COILOVER MONOSHOCK ---
    for sgn in (-1.0, 1.0):
        add_tube_between(f"Spar_{sgn}", (sgn * 0.24, -0.45, 0.90), (sgn * 0.20, 0.92, 1.18), 0.052, mat_steel, root, verts=12)
        add_tube_between(f"Subframe_{sgn}", (sgn * 0.22, -0.35, 0.98), (sgn * 0.16, -1.48, 1.32), 0.036, mat_steel, root, verts=10)
        # Sculpted tapered rear swingarm hugging rear tire
        add_tube_between(f"Swingarm_{sgn}", (sgn * 0.23, -0.38, 0.56), (sgn * 0.26, -1.42, 0.52), 0.062, mat_carbon, root, verts=10, radius_end=0.048)
        # Sport rearsets + serrated pegs
        add_tube_between(f"RearsetBracket_{sgn}", (sgn * 0.24, -0.32, 0.68), (sgn * 0.36, -0.48, 0.66), 0.026, mat_steel, root, verts=8)
        add_tube_between(f"FootpegBar_{sgn}", (sgn * 0.30, -0.48, 0.66), (sgn * 0.50, -0.48, 0.66), 0.026, mat_gold, root, verts=10)
    # Tucked tapered aerodynamic belly pan hugging lower frame/exhaust headers (zero Lego box!)
    add_box("BellyPanCore", (0.0, 0.28, 0.34), (0.44, 1.28, 0.12), mat_carbon, root, rot=(0.04, 0.0, 0.0), bevel=0.055, bevel_segs=3, box_uv=True)
    add_box("EngineBlock", (0.0, 0.26, 0.68), (0.50, 0.74, 0.48), mat_steel, root, bevel=0.05, box_uv=True)
    add_cyl("ClutchCoverR", (0.25, 0.14, 0.64), 0.115, 0.05, mat_gold, root, rot=(0.0, math.pi / 2, 0.0), verts=16)

    # Angled coilover monoshock (damper + helical gold spring coils + piggyback reservoir)
    add_tube_between("ShockDamper", (0.0, -0.68, 0.58), (0.0, -0.38, 0.96), 0.036, mat_chrome, root, verts=12)
    for ki in range(6):
        kt = 0.18 + ki * 0.12
        sx_y = -0.68 + kt * 0.30
        sx_z = 0.58 + kt * 0.38
        add_torus(f"ShockCoil_{ki}", (0.0, sx_y, sx_z), 0.056, 0.014, mat_gold, root, rot=(0.66, 0.0, 0.0), maj_segs=14, min_segs=6)
    add_cyl("ShockRes", (0.08, -0.46, 0.90), 0.032, 0.14, mat_gold, root, rot=(0.45, 0.0, 0.0), verts=10)

    # Drive chain & rear brake caliper on swingarm
    add_tube_between("ChainTop", (-0.23, -0.14, 0.64), (-0.23, -1.42, 0.69), 0.018, mat_steel, root, verts=8)
    add_tube_between("ChainBot", (-0.23, -0.14, 0.44), (-0.23, -1.42, 0.35), 0.018, mat_steel, root, verts=8)
    add_box("RearCaliper", (0.24, -1.26, 0.66), (0.055, 0.095, 0.105), mat_steel, root, bevel=0.012, box_uv=True)

    # --- 2. UNIFIED FLOW: NOSE -> COMPOUND SIDE FAIRINGS -> TANK -> SADDLE -> TAIL COWL ---
    _build_aero_nose_cowl(mat_paint, root)
    _build_double_bubble_windscreen(mat_screen, root)
    add_box("RamAirIntake", (0.0, 1.46, 0.94), (0.18, 0.16, 0.085), mat_cavity, root, bevel=0.015)

    for sgn in (-1.0, 1.0):
        _build_compound_side_fairing(f"SideFairing_{sgn}", sgn, mat_paint, root)
        _build_airfoil_winglet(f"Winglet_{sgn}", sgn, mat_carbon, root)
        # Recessed brow ducts housing dual slanted viper-eye cyan DRL headlights
        add_box(f"HeadlightDuct_{sgn}", (sgn * 0.21, 1.33, 1.04), (0.20, 0.12, 0.065), mat_cavity, root, rot=(0.14, 0.0, sgn * 0.36), bevel=0.01)

    _build_unified_tank(mat_paint, root)
    add_cyl("FuelCap", (0.0, 0.38, 1.48), 0.075, 0.03, mat_steel, root, verts=14)
    # Flush contoured Alcantara rider saddle bridging tank cleanly into upswept tail cowl
    saddle = add_box("SportSaddle", (0.0, -0.52, 1.06), (0.38, 0.58, 0.12), mat_seat, root, rot=(0.16, 0.0, 0.0), bevel=0.055, bevel_segs=3, box_uv=True)
    add_weighted_bevel(saddle, width=0.018, segments=2)
    _build_upswept_tail(mat_paint, root)
    # Recessed deep ruby LED tail blade seated flush inside tail cowl rear lip
    add_box("TailBezel", (0.0, -1.65, 1.43), (0.22, 0.05, 0.062), mat_cavity, root, bevel=0.01)
    add_box("TailLedBar", (0.0, -1.675, 1.43), (0.18, 0.03, 0.038), mat_tail, root, bevel=0.008)

    # Twin under-tail heat-blued titanium exhaust cans + hollow baffle interiors
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        add_tube_between(f"ExhaustMid_{side}", (sgn * 0.18, -0.35, 0.50), (sgn * 0.18, -1.12, 1.02), 0.044, mat_chrome, root, verts=12)
        p_can_start = (sgn * 0.16, -1.08, 1.12)
        p_can_end = (sgn * 0.16, -1.64, 1.32)
        add_tube_between(f"ExhaustCan_{side}", p_can_start, p_can_end, 0.060, mat_chrome, root, verts=16, radius_end=0.066)
        up_d = (mathutils.Vector(p_can_end) - mathutils.Vector(p_can_start)).normalized()
        add_cyl(f"ExhaustBaffle_{side}", tuple(mathutils.Vector(p_can_end) - up_d * 0.03), 0.048, 0.06, mat_cavity, root, rot=up_d.to_track_quat("Z", "Y").to_euler(), verts=12)
        add_empty(f"StackTip{side}", p_can_end, root)

    # Twin slanted viper-eye cyan DRL headlights recessed deeply inside brow ducts
    hl_intact = add_empty("HeadlightsIntact", (0.0, 0.0, 0.0), root)
    for sgn in (-1.0, 1.0):
        add_box(f"DrlSlit_{sgn}", (sgn * 0.21, 1.355, 1.04), (0.16, 0.04, 0.032), mat_drl, hl_intact, rot=(0.14, 0.0, sgn * 0.36), bevel=0.008, box_uv=True)

    # --- 3. FRONT USD GOLD FORK, CLIP-ONS, LEVERS, TFT DASH & OPEN Y-SPOKE WHEEL (WheelPivotFL) ---
    wheel_pivot_fl = add_empty("WheelPivotFL", (0.0, 1.42, 0.52), root)
    for sgn in (-1.0, 1.0):
        # Stop upper USD fork tubes cleanly BELOW nose cowl & windscreen (zero poke-through!)
        add_tube_between(f"ForkUpper_{sgn}", (sgn * 0.20, -0.22, 0.36), (sgn * 0.20, -0.44, 0.66), 0.048, mat_gold, wheel_pivot_fl, verts=14)
        add_tube_between(f"ForkLower_{sgn}", (sgn * 0.20, 0.0, 0.0), (sgn * 0.20, -0.24, 0.40), 0.036, mat_chrome, wheel_pivot_fl, verts=14)
        # Angled clip-ons, grips, levers & bar-end guards tucked cleanly behind fairing cheeks!
        add_tube_between(f"ClipOn_{sgn}", (sgn * 0.18, -0.76, 0.72), (sgn * 0.44, -0.88, 0.68), 0.022, mat_steel, wheel_pivot_fl, verts=10)
        add_tube_between(f"ClipGrip_{sgn}", (sgn * 0.34, -0.83, 0.70), (sgn * 0.48, -0.90, 0.67), 0.028, mat_seat, wheel_pivot_fl, verts=10)
        add_tube_between(f"Lever_{sgn}", (sgn * 0.34, -0.78, 0.70), (sgn * 0.47, -0.83, 0.67), 0.010, mat_chrome, wheel_pivot_fl, verts=8)
        add_cyl(f"BarEnd_{sgn}", (sgn * 0.49, -0.905, 0.668), 0.020, 0.035, mat_steel, wheel_pivot_fl, rot=(0.0, math.pi / 2, -sgn * 0.4), verts=10)
        # Thin brushed hollow floating brake rotors so 5-pair Y-spokes shine cleanly!
        make_brake_rotor(f"BrakeDiscFL_{sgn}", (sgn * 0.15, 0.0, 0.0), 0.27, 0.215, 0.016, mat_chrome, wheel_pivot_fl, verts=32)
        add_box(f"CaliperFL_{sgn}", (sgn * 0.16, -0.22, 0.12), (0.064, 0.10, 0.12), mat_steel, wheel_pivot_fl, bevel=0.014, box_uv=True)
    add_box("TripleClampTop", (0.0, -0.60, 0.74), (0.44, 0.14, 0.05), mat_steel, wheel_pivot_fl, bevel=0.016, box_uv=True)
    # Recessed cockpit TFT dash pod tucked strictly BEHIND AeroNose & BELOW Windscreen (zero poke-through!)
    add_box("TftDashBody", (0.0, -0.58, 0.81), (0.20, 0.042, 0.085), mat_cavity, wheel_pivot_fl, rot=(0.62, 0.0, 0.0), bevel=0.010)
    add_box("TftDashScreen", (0.0, -0.602, 0.818), (0.165, 0.010, 0.06), mat_drl, wheel_pivot_fl, rot=(0.62, 0.0, 0.0), bevel=0.004)
    # Smooth satin-obsidian curved front fender hugging TireFL (no diamond-plate bathmat texture!)
    make_curved_fender("FrontFender", (0.0, 0.0, 0.0), 0.545, 0.27, -42.0, 48.0, 0.026, mat_steel, wheel_pivot_fl, segs=22)

    wheel_fl = add_empty("WheelFL", (0.0, 0.0, 0.0), wheel_pivot_fl)
    add_torus("TireFL", (0.0, 0.0, 0.0), 0.39, 0.13, mat_tire, wheel_fl, rot=(0.0, math.pi / 2, 0.0), maj_segs=40, min_segs=16)
    _build_y_spoke_rim("RimFL", 0.52, 0.29, 0.24, mat_steel, mat_rim_stripe, mat_steel, wheel_fl)

    # --- 4. WIDE REAR SPORT WHEEL WITH HOLLOW ROTOR & SPROCKET (WheelPivotFR) ---
    wheel_pivot_fr = add_empty("WheelPivotFR", (0.0, -1.42, 0.52), root)
    wheel_fr = add_empty("WheelFR", (0.0, 0.0, 0.0), wheel_pivot_fr)
    add_torus("TireFR", (0.0, 0.0, 0.0), 0.36, 0.16, mat_tire, wheel_fr, rot=(0.0, math.pi / 2, 0.0), maj_segs=40, min_segs=16)
    _build_y_spoke_rim("RimFR", 0.52, 0.26, 0.30, mat_steel, mat_rim_stripe, mat_steel, wheel_fr)
    make_brake_rotor("RearBrakeDisc", (0.21, 0.0, 0.0), 0.21, 0.13, 0.018, mat_chrome, wheel_fr, verts=28)
    make_brake_rotor("RearSprocket", (-0.22, 0.0, 0.0), 0.19, 0.10, 0.020, mat_gold, wheel_fr, verts=26)

    # Canonical Hog Rash anchors (grip anchors centered directly on ClipGrip midpoints!)
    add_hog_rash_anchors(
        root=root,
        wheel_pivot_fl=wheel_pivot_fl,
        seat_loc=(0.0, -0.52, 1.16),
        grip_l_local=(-0.41, -0.865, 0.685),
        grip_r_local=(0.41, -0.865, 0.685),
        footpeg_l_loc=(-0.48, -0.48, 0.66),
        footpeg_r_loc=(0.48, -0.48, 0.66),
        holster_l_loc=(-0.38, -0.96, 1.24),
        holster_r_loc=(0.38, -0.96, 1.24),
        exhaust_l_loc=(-0.16, -1.64, 1.32),
        exhaust_r_loc=(0.16, -1.64, 1.32),
    )

    # Batch static meshes by material (keep WheelPivotFL, WheelFL, WheelFR, TireFL/FR, RimFL/FR intact!)
    join_children_by_material(root, prefix="Viper_")
    join_children_by_material(wheel_pivot_fl, prefix="ViperFork_")
    join_children_by_material(hl_intact, name_by_mat={"Headlight": "HeadlightsIntact_Lens"})

    glb_path = OUT_DIR / "pit_viper_bike.glb"
    export_optimized_glb(glb_path, use_draco=True, image_quality=85)
    return glb_path


def main() -> None:
    glb = build_pit_viper_bike()
    render_turntable_sheet(glb, PREVIEW_DIR / "phase3_lookdev_pit_viper_bike.png", samples=20, distance_scale=1.08)


if __name__ == "__main__":
    main()
