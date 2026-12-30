#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for the Sorrry Hog weathered blue skull cruiser (`sorrry_hog.glb`).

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
    ROOT,
    TEX_DIR,
    add_box,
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
from build_the_pack_chopper import add_tube_between, draw_text, np_to_packed_image, make_img_mat
from common.uv_bake import (
    add_hog_rash_anchors,
    export_optimized_glb,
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


def _sorrry_hog_tank_decal(base: np.ndarray, rough: np.ndarray, metal: np.ndarray) -> None:
    """Weathered cream racing stripe + crisp red SORRRY! graphic on steel-blue cruiser tank."""
    h, w, _ = base.shape
    stripe = (np.arange(h)[:, None] > int(h * 0.42)) & (np.arange(h)[:, None] < int(h * 0.58))
    stripe_mask = np.broadcast_to(stripe, (h, w))
    # Slightly aged cream stripe
    base[stripe_mask, 0] = 0.88
    base[stripe_mask, 1] = 0.84
    base[stripe_mask, 2] = 0.74
    rough[stripe_mask] = 0.36
    metal[stripe_mask] = 0.05
    # Subtle oxblood border pinstripes
    top_p = (np.arange(h)[:, None] >= int(h * 0.405)) & (np.arange(h)[:, None] <= int(h * 0.42))
    bot_p = (np.arange(h)[:, None] >= int(h * 0.58)) & (np.arange(h)[:, None] <= int(h * 0.595))
    pin = np.broadcast_to(top_p | bot_p, (h, w))
    base[pin, 0] = 0.68
    base[pin, 1] = 0.11
    base[pin, 2] = 0.12
    rough[pin] = 0.32
    metal[pin] = 0.12

    txt_arr = np.zeros((h, w, 4), dtype=np.uint8)
    draw_text(
        txt_arr,
        "SORRRY!",
        cx=w // 2,
        y0=int(h * 0.452),
        sx=max(4, w // 122),
        sy=max(6, h // 88),
        color=(188, 28, 32, 255),
        outline=(20, 22, 26, 255),
        gap=1,
    )
    tmask = txt_arr[..., 3] > 0
    base[tmask, :3] = txt_arr[tmask, :3].astype(np.float32) / 255.0
    rough[tmask] = 0.38
    metal[tmask] = 0.06


def _make_hog_plate_image() -> bpy.types.Image:
    w, h = 256, 128
    arr = np.full((h, w, 4), (222, 214, 198, 255), dtype=np.uint8)
    arr[:10, :] = (24, 28, 34, 255)
    arr[-10:, :] = (24, 28, 34, 255)
    arr[:, :10] = (24, 28, 34, 255)
    arr[:, -10:] = (24, 28, 34, 255)
    arr[10:34, 10:-10] = (148, 26, 26, 255)
    draw_text(arr, "SORRRY!", w // 2, 48, 5, 8, (22, 26, 36, 255), gap=1)
    return np_to_packed_image("HogPlateTex", arr)


def _make_green_shades_lens_mat() -> bpy.types.Material:
    mat = bpy.data.materials.new("SunglassesLens")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.004, 0.14, 0.025, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.76
    bsdf.inputs["Roughness"].default_value = 0.04
    bsdf.inputs["Alpha"].default_value = 0.82
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.03
    bsdf.inputs["Emission Color"].default_value = (0.015, 0.20, 0.03, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.12
    if hasattr(mat, "blend_method"):
        mat.blend_method = "BLEND"
    return mat


def _build_contoured_saddle(mat: bpy.types.Material, parent: bpy.types.Object) -> bpy.types.Object:
    """Contoured oiled-leather cruiser saddle resting flush along the frame spine & rear fender."""
    bm = bmesh.new()
    # Profile from rear fender seat curl (-1.12) forward to tank pinch (-0.18)
    stations = [
        (-1.10, 0.20, 1.24, 0.06),
        (-0.88, 0.26, 1.16, 0.08),
        (-0.62, 0.29, 1.12, 0.09),
        (-0.38, 0.24, 1.15, 0.08),
        (-0.18, 0.14, 1.24, 0.06),
    ]
    rings = []
    segs = 14
    for y, hw, zc, hh in stations:
        row = []
        for i in range(segs):
            a = (i / segs) * math.tau
            x = math.sin(a) * hw
            z = zc + (math.cos(a) * hh if math.cos(a) >= 0 else math.cos(a) * hh * 0.55)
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
    me = bpy.data.meshes.new("HogSaddleMesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("HogSaddle", me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    ensure_box_uvs(obj)
    obj.parent = parent
    return obj


def build_sorrry_hog() -> Path:
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    # Weathered PNW steel-blue tank paint + clean matching paint for fenders (ZERO text bleed!)
    mat_blue = make_pbr_paint_mat(
        "HogBluePaint",
        base_rgb=(0.075, 0.195, 0.42),
        flake_amp=0.055,
        roughness_range=(0.24, 0.42),
        metallic=0.68,
        panel_lines=False,
        wear=0.28,
        decal_fn=_sorrry_hog_tank_decal,
        res=1024,
        seed=211,
    )
    mat_blue_clean = make_pbr_paint_mat(
        "HogBlueClean",
        base_rgb=(0.075, 0.195, 0.42),
        flake_amp=0.055,
        roughness_range=(0.24, 0.42),
        metallic=0.68,
        panel_lines=False,
        wear=0.28,
        res=512,
        seed=215,
    )
    mat_steel = make_pbr_chrome_mat("HogBrushedSteel", tint_rgb=(0.78, 0.81, 0.86), brush_amp=0.16, heat_blue=False, res=512, seed=223)
    mat_iron = make_pbr_metal_mat("HogFrameIron", base_rgb=(0.12, 0.13, 0.16), metallic=0.82, scratch_amp=0.22, rust=0.26, res=512, seed=233)
    mat_bash = make_pbr_metal_mat("HogSkidPlate", base_rgb=(0.56, 0.58, 0.62), metallic=0.88, scratch_amp=0.28, rust=0.12, res=512, seed=241)
    mat_tire = make_pbr_tire_mat("HogKnobbyTire", tread_style="knobby", res=512, seed=251)
    mat_seat = make_pbr_leather_mat("HogOiledLeather", base_rgb=(0.24, 0.12, 0.055), stitch=True, res=512, seed=263)
    mat_bone = make_pbr_bone_mat("HogSkullBone", base_albedo_path=TEX_DIR / "skull_bone_albedo.png", tint_rgb=(0.82, 0.76, 0.62), res=512, seed=271)
    mat_cavity = make_mat("HogCavityDark", (0.014, 0.012, 0.016, 1.0), metallic=0.0, roughness=0.95)
    mat_shades_frame = make_mat("NeonGreenFrame", (0.20, 0.94, 0.07, 1.0), metallic=0.12, roughness=0.20)
    mat_lens = _make_green_shades_lens_mat()
    mat_eye_head = make_mat(
        "Headlight",
        (0.28, 0.98, 0.24, 1.0),
        roughness=0.08,
        emission=(0.20, 0.96, 0.14, 1.0),
        emission_strength=3.8,
    )
    mat_tail = make_ruby_taillight_mat("HogTailLight")
    mat_plate = make_img_mat("HogLicensePlate", _make_hog_plate_image(), metallic=0.20, roughness=0.36, emission_strength=0.18)

    root = add_empty("SorrryHogRoot", (0.0, 0.0, 0.0))

    # --- 1. CONTINUOUS TUBULAR DOUBLE-CRADLE FRAME, 45° FINNED V-TWIN, TWIN SHOCKS & BELT DRIVE ---
    for sgn in (-1.0, 1.0):
        add_tube_between(f"Rail_{sgn}", (sgn * 0.25, -0.46, 0.56), (sgn * 0.22, 0.86, 0.56), 0.056, mat_iron, root, verts=12)
        add_tube_between(f"Downtube_{sgn}", (sgn * 0.22, 0.86, 0.56), (sgn * 0.14, 1.08, 1.44), 0.050, mat_iron, root, verts=12)
        add_tube_between(f"Swing_{sgn}", (sgn * 0.25, -0.44, 0.58), (sgn * 0.32, -1.46, 0.62), 0.056, mat_iron, root, verts=12)
        add_tube_between(f"SubLoop_{sgn}", (sgn * 0.24, -0.35, 1.08), (sgn * 0.26, -1.46, 1.14), 0.042, mat_iron, root, verts=10)
        # Twin rear coilover shocks with brushed steel coils
        add_tube_between(f"ShockCore_{sgn}", (sgn * 0.32, -1.36, 0.66), (sgn * 0.28, -1.04, 1.14), 0.040, mat_steel, root, verts=12)
        for ki in range(5):
            kt = 0.20 + ki * 0.15
            add_torus(f"ShockRing_{sgn}_{ki}", (sgn * (0.32 - kt * 0.04), -1.36 + kt * 0.32, 0.66 + kt * 0.48), 0.058, 0.015, mat_iron, root, rot=(0.56, 0.0, 0.0), maj_segs=14, min_segs=6)
        # Mid-mount pegs bolted onto frame rails
        add_tube_between(f"Peg_{sgn}", (sgn * 0.26, -0.22, 0.56), (sgn * 0.50, -0.22, 0.56), 0.030, mat_bash, root, verts=10)
    add_tube_between("Backbone", (0.0, -0.35, 1.10), (0.0, 1.08, 1.48), 0.072, mat_iron, root, verts=12)
    # Tightly integrated steel skid guard bridging lower cradle rails (no floating doorstop bar!)
    add_box("SkidGuard", (0.0, 0.58, 0.50), (0.48, 0.56, 0.06), mat_bash, root, rot=(0.30, 0.0, 0.0), bevel=0.02, box_uv=True)

    # Authentic 45-degree air-cooled V-twin cruiser engine
    add_cyl("CrankcaseBarrel", (0.0, 0.22, 0.72), 0.25, 0.62, mat_iron, root, rot=(0.0, math.pi / 2, 0.0), verts=18)
    add_cyl("PrimaryCoverL", (-0.34, 0.04, 0.70), 0.22, 0.14, mat_steel, root, rot=(0.0, math.pi / 2, 0.0), verts=16)
    add_cyl("DerbyCoverR", (0.34, 0.08, 0.70), 0.16, 0.12, mat_steel, root, rot=(0.0, math.pi / 2, 0.0), verts=14)
    for cyl_name, cy, rx in (("Front", 0.44, 0.39), ("Rear", 0.02, -0.39)):
        add_cyl(f"VTwinCyl_{cyl_name}", (0.0, cy, 1.04), 0.18, 0.56, mat_iron, root, rot=(rx, 0.0, 0.0), verts=14)
        for fi in range(6):
            off = -0.18 + fi * 0.072
            fy = cy - math.sin(rx) * off
            fz = 1.04 + math.cos(rx) * off
            add_cyl(f"VTwinFin_{cyl_name}_{fi}", (0.0, fy, fz), 0.245, 0.022, mat_iron if fi % 2 == 0 else mat_steel, root, rot=(rx, 0.0, 0.0), verts=16)
        # Polished rocker/valve cover + twin chrome pushrod tubes
        hy = cy - math.sin(rx) * 0.30
        hz = 1.04 + math.cos(rx) * 0.30
        add_box(f"VTwinRocker_{cyl_name}", (0.0, hy, hz), (0.44, 0.36, 0.13), mat_steel, root, rot=(rx, 0.0, 0.0), bevel=0.04)
        for px in (0.14, 0.20):
            add_tube_between(f"Pushrod_{cyl_name}_{px}", (px, cy * 0.9 + 0.02, 0.80), (px, hy * 0.98, hz - 0.05), 0.018, mat_steel, root, verts=8)
    # Classic round chrome teardrop air cleaner on right V-twin flank
    add_cyl("AirCleaner", (0.37, 0.22, 1.04), 0.19, 0.14, mat_steel, root, rot=(0.0, math.pi / 2, 0.0), verts=18)
    add_cyl("AirCleanerBolt", (0.45, 0.22, 1.04), 0.055, 0.03, mat_iron, root, rot=(0.0, math.pi / 2, 0.0), verts=10)

    # Rear left-side drive belt connecting primary cover to wheel pulley
    add_tube_between("DriveBeltTop", (-0.34, -0.02, 0.82), (-0.34, -1.46, 0.82), 0.024, mat_cavity, root, verts=8)
    add_tube_between("DriveBeltBot", (-0.34, -0.02, 0.56), (-0.34, -1.46, 0.42), 0.024, mat_cavity, root, verts=8)
    add_box("RearBrakeCaliper", (0.30, -1.28, 0.82), (0.075, 0.12, 0.13), mat_iron, root, bevel=0.015, box_uv=True)

    # Curved twin staggered round chrome exhaust headers with perforated heat shields & slash-cut tips
    pipe_specs = [
        ("Front", (0.20, 0.56, 1.12), (0.42, 0.48, 0.86), (0.42, 0.02, 0.62), (0.44, -1.58, 0.68)),
        ("Rear", (-0.20, -0.06, 1.12), (-0.42, -0.22, 0.90), (-0.42, -0.68, 0.78), (-0.44, -1.68, 0.86)),
    ]
    for nm, p0, p1, p2, p3 in pipe_specs:
        add_torus(f"ExhFlange_{nm}", p0, 0.072, 0.020, mat_steel, root, rot=(0.4, 0.25 if nm == "Front" else -0.25, 0.0), maj_segs=14, min_segs=6)
        add_tube_between(f"ExhA_{nm}", p0, p1, 0.056, mat_steel, root, verts=14)
        add_tube_between(f"ExhB_{nm}", p1, p2, 0.060, mat_steel, root, verts=14)
        add_tube_between(f"ExhCan_{nm}", p2, p3, 0.066, mat_steel, root, verts=16, radius_end=0.076)
        # Round heat shield sleeve collar + dark baffle interior
        mid = tuple((mathutils.Vector(p2) * 0.45 + mathutils.Vector(p3) * 0.55))
        d_vec = (mathutils.Vector(p3) - mathutils.Vector(p2)).normalized()
        d_rot = d_vec.to_track_quat("Z", "Y").to_euler()
        add_cyl(f"ExhShield_{nm}", mid, 0.080, 0.62, mat_bash, root, rot=d_rot, verts=14)
        add_cyl(f"ExhBaffle_{nm}", tuple(mathutils.Vector(p3) - d_vec * 0.04), 0.058, 0.07, mat_cavity, root, rot=d_rot, verts=14)
    add_empty("StackTipL", (-0.44, -1.68, 0.86), root)
    add_empty("StackTipR", (0.44, -1.58, 0.68), root)

    # --- 2. WEATHERED BLUE TEARDROP TANK (SPLIT LEFT/RIGHT UPRIGHT UVs!), SADDLE, CURVED REAR FENDER & PLATE ---
    tank = add_sphere("HogTank", (0.0, 0.30, 1.42), (0.42, 0.72, 0.36), mat_blue, root, rot=(-0.08, 0.0, 0.0), segs=32, rings=20)
    for v in tank.data.vertices:
        if v.co.y < -0.10:
            t = min(1.0, abs(v.co.y) / 0.72)
            v.co.x *= 1.0 - 0.30 * t
        if v.co.z < -0.12:
            v.co.z = -0.12
    tank.data.update()
    if not tank.data.uv_layers:
        tank.data.uv_layers.new(name="UVMap")
    uv_d = tank.data.uv_layers[0].data
    # Split left (-X) vs right (+X) tank halves so "SORRRY!" reads left-to-right on BOTH sides!
    for poly in tank.data.polygons:
        is_right = poly.normal.x >= 0.0
        for li in poly.loop_indices:
            co = tank.data.vertices[tank.data.loops[li].vertex_index].co
            u_raw = (co.y + 0.72) / 1.44
            u = u_raw if is_right else (1.0 - u_raw)
            v = (co.z + 0.36) / 0.72
            uv_d[li].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))
    add_cyl("HogGasCap", (0.0, 0.48, 1.77), 0.105, 0.075, mat_steel, root, verts=16)

    # Contoured oiled dark-umber leather saddle resting flush on frame spine & curved rear fender
    _build_contoured_saddle(mat_seat, root)
    make_curved_fender("RearFender", (0.0, -1.46, 0.62), 0.652, 0.46, -68.0, 56.0, 0.036, mat_blue_clean, root, segs=24)
    add_torus("GrabHoop", (0.0, -1.52, 1.24), 0.23, 0.030, mat_iron, root, rot=(math.pi / 2, 0.0, 0.0), maj_segs=18, min_segs=8)
    # Beveled chrome taillight housing + deep ruby lens + dedicated angled SORRRY! rear license bracket
    add_cyl("TailLampBezel", (0.0, -1.96, 1.09), 0.105, 0.10, mat_steel, root, rot=(math.pi / 2 + 0.45, 0.0, 0.0), verts=16)
    add_cyl("TailLamp", (0.0, -2.005, 1.07), 0.082, 0.06, mat_tail, root, rot=(math.pi / 2 + 0.45, 0.0, 0.0), verts=16)
    add_box("RearPlateBracket", (0.0, -2.08, 0.88), (0.44, 0.03, 0.24), mat_iron, root, rot=(0.45, 0.0, 0.0), bevel=0.008)
    add_textured_plane("RearLicensePlate", (0.0, -2.10, 0.87), 0.40, 0.20, mat_plate, root, rot=(math.pi / 2 + 0.45, 0.0, 0.0))

    # --- 3. FORKS, CURVED BOBBER FRONT FENDER, RISERS/LEVERS/SPEEDO, SKULL COWL + EYE-ALIGNED GREEN SHADES ---
    wheel_pivot_fl = add_empty("WheelPivotFL", (0.0, 1.48, 0.59), root)
    for sgn in (-1.0, 1.0):
        add_tube_between(f"ForkLeg_{sgn}", (sgn * 0.24, 0.0, 0.0), (sgn * 0.24, -0.44, 0.96), 0.052, mat_steel, wheel_pivot_fl, verts=14)
        add_tube_between(f"ForkGaiter_{sgn}", (sgn * 0.24, -0.14, 0.30), (sgn * 0.24, -0.32, 0.70), 0.068, mat_iron, wheel_pivot_fl, verts=12)
        add_tube_between(f"FenderStay_{sgn}", (sgn * 0.24, 0.0, 0.06), (sgn * 0.16, 0.16, 0.58), 0.016, mat_iron, wheel_pivot_fl, verts=8)
        # Risers + wide braced motocross handlebar + grips/end caps + levers
        add_tube_between(f"BarRiser_{sgn}", (sgn * 0.14, -0.44, 0.96), (sgn * 0.14, -0.46, 1.12), 0.028, mat_steel, wheel_pivot_fl, verts=10)
        add_tube_between(f"BarSweep_{sgn}", (sgn * 0.14, -0.46, 1.12), (sgn * 0.72, -0.60, 1.20), 0.028, mat_iron, wheel_pivot_fl, verts=10)
        add_tube_between(f"BarGrip_{sgn}", (sgn * 0.56, -0.56, 1.18), (sgn * 0.76, -0.61, 1.20), 0.040, mat_seat, wheel_pivot_fl, verts=12)
        add_cyl(f"GripCap_{sgn}", (sgn * 0.77, -0.612, 1.202), 0.040, 0.02, mat_steel, wheel_pivot_fl, rot=(0.0, math.pi / 2, -sgn * 0.22), verts=10)
        add_tube_between(f"BarLever_{sgn}", (sgn * 0.50, -0.50, 1.17), (sgn * 0.68, -0.54, 1.18), 0.011, mat_steel, wheel_pivot_fl, verts=8)
    add_tube_between("BarCrossbrace", (-0.42, -0.52, 1.16), (0.42, -0.52, 1.16), 0.020, mat_bash, wheel_pivot_fl, verts=10)
    add_box("TripleTop", (0.0, -0.44, 0.96), (0.60, 0.18, 0.08), mat_iron, wheel_pivot_fl, bevel=0.02, box_uv=True)
    # Round chrome speedometer pod on triple clamp
    add_cyl("SpeedoPod", (0.0, -0.36, 1.09), 0.095, 0.09, mat_steel, wheel_pivot_fl, rot=(-0.65, 0.0, 0.0), verts=16)
    add_cyl("SpeedoFace", (0.0, -0.39, 1.125), 0.075, 0.02, mat_cavity, wheel_pivot_fl, rot=(-0.65, 0.0, 0.0), verts=16)
    # Curved weathered-blue front bobber fender wrapping TireFL cleanly (NO duck-bill plate!)
    make_curved_fender("FrontFender", (0.0, 0.0, 0.0), 0.622, 0.34, -48.0, 52.0, 0.030, mat_blue_clean, wheel_pivot_fl, segs=24)

    # Front hollow brake rotor & caliper
    make_brake_rotor("FrontBrakeDisc", (-0.18, 0.0, 0.0), 0.30, 0.19, 0.020, mat_steel, wheel_pivot_fl, verts=30)
    add_box("FrontCaliper", (-0.19, -0.22, 0.14), (0.075, 0.12, 0.14), mat_iron, wheel_pivot_fl, bevel=0.015, box_uv=True)

    # Signature miniature CC0 skull headlamp cowl; compute exact orbit bounds so shades sit STRICTLY over eyes!
    skull_asset = ROOT / "blender/assets/skull_base_cc0.glb"
    existing_names = set(bpy.data.objects.keys())
    bpy.ops.import_scene.gltf(filepath=str(skull_asset))
    imported = [o for o in bpy.data.objects if o.name not in existing_names]
    skull_upper = next(o for o in imported if "Upper" in o.name)
    for o in imported:
        if o is not skull_upper:
            bpy.data.objects.remove(o, do_unlink=True)
    skull_upper.name = "HogSkullCowl"
    skull_upper.parent = None
    bpy.ops.object.select_all(action="DESELECT")
    skull_upper.select_set(True)
    bpy.context.view_layer.objects.active = skull_upper
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for v in skull_upper.data.vertices:
        v.co = mathutils.Vector((v.co.x * 0.72, v.co.y * 0.64 - 0.14, v.co.z * 0.68 + 0.64))
    skull_upper.data.update()
    for p in skull_upper.data.polygons:
        p.use_smooth = True
    normalize_uv_layer_name(skull_upper)
    skull_upper.data.materials.clear()
    skull_upper.data.materials.append(mat_bone)
    skull_upper.parent = wheel_pivot_fl

    uzs = [v.co.z for v in skull_upper.data.vertices]
    uys = [v.co.y for v in skull_upper.data.vertices]
    z_min, z_max = min(uzs), max(uzs)
    y_front = max(uys)
    # Seat shades strictly over upper orbital sockets (matching CC0 skull anatomy!)
    eye_z = z_min + (z_max - z_min) * 0.62
    eye_y = y_front - 0.14

    # Recessed dark eye sockets + glowing emerald headlamp pupils shining straight through green shades!
    hl_intact = add_empty("HeadlightsIntact", (0.0, 0.0, 0.0), wheel_pivot_fl)
    for sgn in (-1.0, 1.0):
        add_sphere(f"HogOrbitDark_{sgn}", (sgn * 0.11, eye_y - 0.04, eye_z), (0.072, 0.052, 0.068), mat_cavity, wheel_pivot_fl, segs=12, rings=8)
        add_sphere(f"HogEyeLamp_{sgn}", (sgn * 0.11, eye_y + 0.015, eye_z), (0.052, 0.028, 0.044), mat_eye_head, hl_intact, segs=14, rings=10)

    shades_root = add_empty("SunglassesRoot", (0.0, eye_y + 0.048, eye_z + 0.005), wheel_pivot_fl)

    # Sculpted rounded Wayfarer rims + bridge + emerald mirror lenses (matches sorry_truck hero character motif, ZERO forward prongs!)
    def _hog_wayfarer_pts(sgn: float, sx: float, sz: float, n_pts: int = 24) -> list[tuple[float, float]]:
        pts: list[tuple[float, float]] = []
        for k in range(n_pts):
            a = (k / n_pts) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            u = math.copysign(abs(ca) ** 0.78, ca)
            v = math.copysign(abs(sa) ** 0.72, sa)
            if v > 0.0:
                v = v * 0.86 + 0.06 * (u * sgn)
                u += 0.10 * sgn * (max(0.0, v) ** 1.1)
            else:
                u *= 1.0 - 0.16 * (-v)
                v *= 1.04
            pts.append((u * sx, v * sz))
        return pts

    add_box("HogShadesBridge", (0.0, 0.008, 0.042), (0.088, 0.026, 0.024), mat_shades_frame, shades_root, bevel=0.006)
    for sgn in (-1.0, 1.0):
        side = "L" if sgn < 0 else "R"
        ex = sgn * 0.118
        wrap_yaw = -sgn * 0.18
        l_rot = (0.04, 0.0, wrap_yaw)
        outer_2d = _hog_wayfarer_pts(sgn, 0.108, 0.082, 24)
        inner_2d = _hog_wayfarer_pts(sgn, 0.088, 0.064, 24)
        bm_r = bmesh.new()
        df, db = 0.015, -0.015
        fo = [bm_r.verts.new((px, df, pz)) for px, pz in outer_2d]
        bo = [bm_r.verts.new((px, db, pz)) for px, pz in outer_2d]
        fi = [bm_r.verts.new((px, df, pz)) for px, pz in inner_2d]
        bi = [bm_r.verts.new((px, db, pz)) for px, pz in inner_2d]
        n = len(outer_2d)
        for k in range(n):
            kn = (k + 1) % n
            bm_r.faces.new((fo[k], fo[kn], fi[kn], fi[k]))
            bm_r.faces.new((bi[k], bi[kn], bo[kn], bo[k]))
            bm_r.faces.new((bo[k], bo[kn], fo[kn], fo[k]))
            bm_r.faces.new((fi[k], fi[kn], bi[kn], bi[k]))
        bmesh.ops.recalc_face_normals(bm_r, faces=bm_r.faces)
        me_r = bpy.data.meshes.new(f"HogWayfarerRim{side}Mesh")
        bm_r.to_mesh(me_r)
        bm_r.free()
        obj_r = bpy.data.objects.new(f"HogWayfarerRim{side}", me_r)
        bpy.context.collection.objects.link(obj_r)
        obj_r.location = (ex, 0.0, 0.0)
        obj_r.rotation_euler = l_rot
        bev = obj_r.modifiers.new("Bevel", "BEVEL")
        bev.width = 0.005
        bev.segments = 2
        bpy.context.view_layer.objects.active = obj_r
        bpy.ops.object.modifier_apply(modifier=bev.name)
        for p in obj_r.data.polygons:
            p.use_smooth = True
        ensure_box_uvs(obj_r)
        obj_r.data.materials.append(mat_shades_frame)
        obj_r.parent = shades_root

        bm_l = bmesh.new()
        l_pts = _hog_wayfarer_pts(sgn, 0.094, 0.070, 24)
        lf = [bm_l.verts.new((px, 0.009, pz)) for px, pz in l_pts]
        lb = [bm_l.verts.new((px, -0.008, pz)) for px, pz in l_pts]
        bm_l.faces.new(lf)
        bm_l.faces.new(list(reversed(lb)))
        for k in range(n):
            kn = (k + 1) % n
            bm_l.faces.new((lf[k], lf[kn], lb[kn], lb[k]))
        bmesh.ops.recalc_face_normals(bm_l, faces=bm_l.faces)
        me_l = bpy.data.meshes.new(f"HogWayfarerLens{side}Mesh")
        bm_l.to_mesh(me_l)
        bm_l.free()
        obj_l = bpy.data.objects.new(f"HogWayfarerLens{side}", me_l)
        bpy.context.collection.objects.link(obj_l)
        obj_l.location = (ex, 0.0, 0.0)
        obj_l.rotation_euler = l_rot
        for p in obj_l.data.polygons:
            p.use_smooth = True
        ensure_box_uvs(obj_l)
        obj_l.data.materials.append(mat_lens)
        obj_l.parent = shades_root

        # Temple arm anchored STRICTLY behind the rear outer hinge corner (zero forward overhang!)
        hx_local = ex + sgn * 0.102 * math.cos(wrap_yaw)
        hy_local = -0.018 + sgn * 0.102 * math.sin(wrap_yaw)
        add_tube_between(f"HogShadesArm_{sgn}", (hx_local, hy_local, 0.045), (sgn * 0.238, hy_local - 0.25, 0.025), 0.012, mat_shades_frame, shades_root, verts=8)

    # Front chunky knobby tire & deep wire-spoked rim
    wheel_fl = add_empty("WheelFL", (0.0, 0.0, 0.0), wheel_pivot_fl)
    add_torus("TireFL", (0.0, 0.0, 0.0), 0.43, 0.16, mat_tire, wheel_fl, rot=(0.0, math.pi / 2, 0.0), maj_segs=40, min_segs=16)
    rim_fl_parts = [
        add_torus("RimFL_Hoop", (0.0, 0.0, 0.0), 0.30, 0.040, mat_steel, wheel_fl, rot=(0.0, math.pi / 2, 0.0), maj_segs=28, min_segs=10),
        add_cyl("RimFL_Hub", (0.0, 0.0, 0.0), 0.095, 0.28, mat_iron, wheel_fl, rot=(0.0, math.pi / 2, 0.0), verts=16),
    ]
    for si in range(10):
        ang = (si / 10.0) * math.pi
        rim_fl_parts.append(add_cyl(f"RimFL_Spoke_{si}", (0.0, 0.0, 0.0), 0.010, 0.58, mat_steel, wheel_fl, rot=(ang, 0.0, 0.0), verts=6))
    rim_fl = join_specific_objects(rim_fl_parts, rim_fl_parts[0], wheel_fl)
    rim_fl.name = "RimFL"
    ensure_box_uvs(rim_fl)

    # --- 4. CHUNKY REAR KNOBBY TIRE WITH HOLLOW BRAKE ROTOR & BELT PULLEY (WheelPivotFR) ---
    wheel_pivot_fr = add_empty("WheelPivotFR", (0.0, -1.46, 0.62), root)
    wheel_fr = add_empty("WheelFR", (0.0, 0.0, 0.0), wheel_pivot_fr)
    add_torus("TireFR", (0.0, 0.0, 0.0), 0.43, 0.19, mat_tire, wheel_fr, rot=(0.0, math.pi / 2, 0.0), maj_segs=40, min_segs=16)
    rim_fr_parts = [
        add_torus("RimFR_Hoop", (0.0, 0.0, 0.0), 0.28, 0.048, mat_steel, wheel_fr, rot=(0.0, math.pi / 2, 0.0), maj_segs=28, min_segs=10),
        add_cyl("RimFR_Hub", (0.0, 0.0, 0.0), 0.11, 0.34, mat_iron, wheel_fr, rot=(0.0, math.pi / 2, 0.0), verts=16),
        make_brake_rotor("RearBrakeRotor", (0.29, 0.0, 0.0), 0.24, 0.15, 0.020, mat_steel, wheel_fr, verts=28),
        make_brake_rotor("RearBeltPulley", (-0.33, 0.0, 0.0), 0.22, 0.11, 0.028, mat_iron, wheel_fr, verts=26),
    ]
    for si in range(10):
        ang = (si / 10.0) * math.pi
        rim_fr_parts.append(add_cyl(f"RimFR_Spoke_{si}", (0.0, 0.0, 0.0), 0.011, 0.54, mat_steel, wheel_fr, rot=(ang, 0.0, 0.0), verts=6))
    rim_fr = join_specific_objects(rim_fr_parts, rim_fr_parts[0], wheel_fr)
    rim_fr.name = "RimFR"
    ensure_box_uvs(rim_fr)

    # Canonical Hog Rash anchors
    add_hog_rash_anchors(
        root=root,
        wheel_pivot_fl=wheel_pivot_fl,
        seat_loc=(0.0, -0.64, 1.24),
        grip_l_local=(-0.72, -0.60, 1.20),
        grip_r_local=(0.72, -0.60, 1.20),
        footpeg_l_loc=(-0.48, -0.22, 0.56),
        footpeg_r_loc=(0.48, -0.22, 0.56),
        holster_l_loc=(-0.44, -1.24, 1.18),
        holster_r_loc=(0.44, -1.24, 1.18),
        exhaust_l_loc=(-0.44, -1.68, 0.86),
        exhaust_r_loc=(0.44, -1.58, 0.68),
    )

    join_children_by_material(root, prefix="Hog_")
    join_children_by_material(wheel_pivot_fl, prefix="HogFork_")
    join_children_by_material(shades_root, prefix="HogShades_")
    join_children_by_material(hl_intact, name_by_mat={"Headlight": "HeadlightsIntact_Lens"})

    glb_path = OUT_DIR / "sorrry_hog.glb"
    export_optimized_glb(glb_path, use_draco=True, image_quality=85)
    return glb_path


def main() -> None:
    glb = build_sorrry_hog()
    render_turntable_sheet(glb, PREVIEW_DIR / "phase3_lookdev_sorrry_hog.png", samples=20, distance_scale=1.08)


if __name__ == "__main__":
    main()
