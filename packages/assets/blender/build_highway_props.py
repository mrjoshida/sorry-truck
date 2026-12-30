#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for Hog Rash modular highway props (`highway_props.glb`).

Contract:
- 10 grounded roots (Z = 0.0) at (0, 0, 0):
  Prop_GuardrailPost, Prop_HighwaySignGantry, Prop_MileMarker, Prop_StuntRamp,
  Prop_RoadBarrier, Prop_DouglasFir, Prop_RedRockMesa, Prop_HighwayLamp,
  Prop_OilSlickBarrel, Prop_SpeedBoostArch
- <= 3 single-primitive meshes per prop, Draco + WebP GLB (< 1.2 MB).
- Showcase 2x2 Cycles sheet arranges all 10 exported roots cleanly in a grid without mutating the GLB.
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
    add_cone,
    add_cyl,
    add_empty,
    add_textured_plane,
    add_torus,
    clear_scene,
    ensure_box_uvs,
    join_children_by_material,
    make_mat,
)
from build_the_pack_chopper import np_to_packed_image, make_img_mat
from common.uv_bake import (
    _write_png_from_rgba,
    export_optimized_glb,
    make_amber_marker_mat,
    make_pbr_chrome_mat,
    make_pbr_metal_mat,
    make_pbr_paint_mat,
)

PREVIEW_DIR = Path(os.environ.get("PREVIEW_DIR", tempfile.gettempdir()))


def _make_hazard_ramp_mat() -> bpy.types.Material:
    def _chevrons(base: np.ndarray, rough: np.ndarray, metal: np.ndarray) -> None:
        h, w, _ = base.shape
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        u = xx / w
        v = yy / h
        stripes = (np.sin((u * 8.0 + np.abs(v - 0.5) * 4.0) * math.pi) > 0.0)
        scuff = np.exp(-((v - 0.30) / 0.11) ** 2) + np.exp(-((v - 0.70) / 0.11) ** 2)
        base[stripes, 0] = 0.92 - 0.24 * scuff[stripes]
        base[stripes, 1] = 0.70 - 0.22 * scuff[stripes]
        base[stripes, 2] = 0.06
        base[~stripes, 0] = 0.09 + 0.08 * scuff[~stripes]
        base[~stripes, 1] = 0.095 + 0.08 * scuff[~stripes]
        base[~stripes, 2] = 0.11 + 0.07 * scuff[~stripes]
        rough[...] = np.clip(0.52 + 0.28 * scuff, 0.48, 0.88)
        metal[...] = 0.14 * (1.0 - 0.5 * scuff)

    return make_pbr_paint_mat(
        "PropHazardYellow",
        base_rgb=(0.94, 0.72, 0.06),
        flake_amp=0.02,
        roughness_range=(0.56, 0.74),
        metallic=0.14,
        panel_lines=False,
        wear=0.34,
        decal_fn=_chevrons,
        res=512,
        seed=801,
        clearcoat=0.0,
    )


# Complete 5x7 glyphs for highway signs & mile markers (adds G, I, L, M, X, 0, 1, 7 missing from base font)
SIGN_FONT_5X7: dict[str, list[str]] = {
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "G": ["01111", "10000", "10000", "10111", "10001", "10001", "01111"],
    "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "X": ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
    "0": ["01110", "10011", "10101", "10101", "11001", "10001", "01110"],
    "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
    "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def _draw_sign_text(
    arr: np.ndarray,
    text: str,
    cx: int,
    y0: int,
    sx: int,
    sy: int,
    color: tuple[int, int, int, int],
    gap: int = 1,
) -> None:
    h, w, _ = arr.shape
    cw = 5 * sx
    sp = gap * sx
    total_w = len(text) * cw + max(0, len(text) - 1) * sp
    x = cx - total_w // 2
    for ch in text:
        for gy, row in enumerate(SIGN_FONT_5X7.get(ch.upper(), SIGN_FONT_5X7[" "])):
            for gx, bit in enumerate(row):
                if bit == "1":
                    py0, py1 = max(0, y0 + gy * sy), min(h, y0 + (gy + 1) * sy)
                    px0, px1 = max(0, x + gx * sx), min(w, x + (gx + 1) * sx)
                    if py0 < py1 and px0 < px1:
                        arr[py0:py1, px0:px1] = color
        x += cw + sp


def _make_highway_sign_img() -> bpy.types.Image:
    w, h = 512, 192
    arr = np.full((h, w, 4), (10, 88, 56, 255), dtype=np.uint8)
    arr[:10, :] = (238, 240, 236, 255)
    arr[-10:, :] = (238, 240, 236, 255)
    arr[:, :10] = (238, 240, 236, 255)
    arr[:, -10:] = (238, 240, 236, 255)
    _draw_sign_text(arr, "HOG RASH", w // 2, 34, 7, 10, (242, 244, 240, 255), gap=2)
    _draw_sign_text(arr, "EXIT 107", w // 2, 118, 5, 7, (238, 206, 72, 255), gap=2)
    return np_to_packed_image("PropGantrySignTex", arr)


def _make_mile_marker_img() -> bpy.types.Image:
    w, h = 128, 256
    arr = np.full((h, w, 4), (12, 96, 58, 255), dtype=np.uint8)
    arr[:8, :] = (240, 242, 238, 255)
    arr[-8:, :] = (240, 242, 238, 255)
    arr[:, :8] = (240, 242, 238, 255)
    arr[:, -8:] = (240, 242, 238, 255)
    _draw_sign_text(arr, "MILE", w // 2, 42, 3, 5, (236, 240, 236, 255), gap=1)
    _draw_sign_text(arr, "107", w // 2, 128, 5, 9, (244, 244, 240, 255), gap=1)
    return np_to_packed_image("PropMileMarkerTex", arr)


def build_highway_props() -> Path:
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    mat_galv = make_pbr_chrome_mat("PropGalvSteel", tint_rgb=(0.68, 0.71, 0.75), brush_amp=0.18, res=512, seed=811)
    mat_iron = make_pbr_metal_mat("PropRustIron", base_rgb=(0.17, 0.185, 0.21), metallic=0.80, scratch_amp=0.14, rust=0.06, res=512, seed=813)
    mat_concrete = make_pbr_paint_mat("PropConcrete", base_rgb=(0.48, 0.47, 0.45), flake_amp=0.04, roughness_range=(0.86, 0.96), metallic=0.0, panel_lines=False, wear=0.34, res=512, seed=817, clearcoat=0.0)
    mat_hazard = _make_hazard_ramp_mat()
    mat_bark = make_pbr_paint_mat("PropFirBark", base_rgb=(0.18, 0.11, 0.065), flake_amp=0.03, roughness_range=(0.88, 0.98), metallic=0.0, panel_lines=False, wear=0.38, res=512, seed=821, clearcoat=0.0)
    mat_needles = make_pbr_paint_mat("PropFirNeedles", base_rgb=(0.055, 0.15, 0.072), flake_amp=0.04, roughness_range=(0.82, 0.94), metallic=0.0, panel_lines=False, wear=0.30, res=512, seed=823, clearcoat=0.0)
    def _mesa_strata(base: np.ndarray, rough: np.ndarray, metal: np.ndarray) -> None:
        h, w, _ = base.shape
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        v = yy / h
        band = 0.5 + 0.5 * np.sin(v * math.tau * 7.5 + np.sin(xx / w * math.tau * 2.0) * 0.6)
        dark_band = (band < 0.35)
        ochre_band = (band > 0.72)
        base[dark_band, 0] *= 0.66
        base[dark_band, 1] *= 0.58
        base[dark_band, 2] *= 0.52
        base[ochre_band, 0] = np.clip(base[ochre_band, 0] * 1.24, 0.0, 1.0)
        base[ochre_band, 1] = np.clip(base[ochre_band, 1] * 1.32, 0.0, 1.0)
        base[ochre_band, 2] = np.clip(base[ochre_band, 2] * 1.18, 0.0, 1.0)
        rough[...] = np.clip(0.88 + 0.09 * (1.0 - band), 0.85, 0.98)
        metal[...] = 0.0

    mat_mesa = make_pbr_paint_mat("PropRedRock", base_rgb=(0.48, 0.22, 0.13), flake_amp=0.04, roughness_range=(0.88, 0.98), metallic=0.0, panel_lines=False, wear=0.32, decal_fn=_mesa_strata, res=512, seed=827, clearcoat=0.0)
    mat_barrel = make_pbr_paint_mat("PropOilBarrel", base_rgb=(0.56, 0.095, 0.055), flake_amp=0.03, roughness_range=(0.46, 0.66), metallic=0.58, panel_lines=False, wear=0.46, res=512, seed=829, clearcoat=0.0)
    mat_amber = make_amber_marker_mat("PropLampAmber")
    mat_boost = make_mat("PropBoostCyan", (0.06, 0.94, 1.0, 1.0), roughness=0.14, emission=(0.06, 0.92, 1.0, 1.0), emission_strength=3.4)
    mat_sign = make_img_mat("PropHighwaySignFace", _make_highway_sign_img(), metallic=0.12, roughness=0.38, emission_strength=0.15)
    mat_mile = make_img_mat("PropMileFace", _make_mile_marker_img(), metallic=0.12, roughness=0.38, emission_strength=0.12)

    # 1. Prop_GuardrailPost (single W-beam rail segment + steel I-post, grounded at Z=0)
    p_gr = add_empty("Prop_GuardrailPost", (0.0, 0.0, 0.0))
    add_box("GR_Post", (0.0, 0.0, 0.44), (0.14, 0.16, 0.88), mat_iron, p_gr, bevel=0.015, box_uv=True)
    add_box("GR_Blockout", (0.0, -0.14, 0.66), (0.14, 0.14, 0.30), mat_iron, p_gr, bevel=0.012, box_uv=True)
    add_box("GR_BeamTop", (0.0, -0.24, 0.78), (3.80, 0.06, 0.11), mat_galv, p_gr, rot=(0.24, 0.0, 0.0), bevel=0.01, box_uv=True)
    add_box("GR_BeamMid", (0.0, -0.20, 0.67), (3.80, 0.05, 0.10), mat_galv, p_gr, bevel=0.01, box_uv=True)
    add_box("GR_BeamBot", (0.0, -0.24, 0.56), (3.80, 0.06, 0.11), mat_galv, p_gr, rot=(-0.24, 0.0, 0.0), bevel=0.01, box_uv=True)
    join_children_by_material(p_gr, prefix="GR_")

    # 2. Prop_HighwaySignGantry (overhead truss span with green exit sign, grounded at Z=0)
    p_gantry = add_empty("Prop_HighwaySignGantry", (0.0, 0.0, 0.0))
    for sgn in (-1.0, 1.0):
        add_box(f"GantryFoot_{sgn}", (sgn * 5.2, 0.0, 0.25), (0.68, 0.68, 0.50), mat_concrete, p_gantry, bevel=0.04, box_uv=True)
        add_cyl(f"GantryCol_{sgn}", (sgn * 5.2, 0.0, 3.65), 0.18, 6.80, mat_galv, p_gantry, verts=12)
    add_box("GantryChordTop", (0.0, -0.18, 6.65), (10.6, 0.20, 0.20), mat_galv, p_gantry, bevel=0.02, box_uv=True)
    add_box("GantryChordBot", (0.0, -0.18, 5.85), (10.6, 0.20, 0.20), mat_galv, p_gantry, bevel=0.02, box_uv=True)
    add_box("GantrySignBack", (0.0, 0.0, 6.25), (4.50, 0.26, 1.72), mat_galv, p_gantry, bevel=0.03, box_uv=True)
    add_textured_plane("GantrySignFront", (0.0, 0.145, 6.25), 4.40, 1.65, mat_sign, p_gantry, rot=(math.pi / 2, 0.0, math.pi))
    add_textured_plane("GantrySignRear", (0.0, -0.305, 6.25), 4.40, 1.65, mat_sign, p_gantry, rot=(math.pi / 2, 0.0, 0.0))
    join_children_by_material(p_gantry, prefix="Gantry_")

    # 3. Prop_MileMarker (grounded roadside green post)
    p_mile = add_empty("Prop_MileMarker", (0.0, 0.0, 0.0))
    add_box("MilePost", (0.0, 0.0, 0.72), (0.08, 0.08, 1.44), mat_iron, p_mile, bevel=0.01, box_uv=True)
    add_box("MileBack", (0.0, 0.04, 1.32), (0.42, 0.04, 0.82), mat_galv, p_mile, bevel=0.01, box_uv=True)
    add_textured_plane("MileFront", (0.0, 0.065, 1.32), 0.38, 0.76, mat_mile, p_mile, rot=(math.pi / 2, 0.0, math.pi))
    join_children_by_material(p_mile, prefix="Mile_")

    # 4. Prop_StuntRamp (wedge steel stunt launch ramp with hazard chevrons, grounded at Z=0)
    p_ramp = add_empty("Prop_StuntRamp", (0.0, 0.0, 0.0))
    bm_r = bmesh.new()
    hw, hl, hh = 1.65, 2.30, 1.25
    v0 = bm_r.verts.new((-hw, -hl, 0.0))
    v1 = bm_r.verts.new((hw, -hl, 0.0))
    v2 = bm_r.verts.new((hw, hl, 0.0))
    v3 = bm_r.verts.new((-hw, hl, 0.0))
    v4 = bm_r.verts.new((-hw, -hl, hh))
    v5 = bm_r.verts.new((hw, -hl, hh))
    bm_r.faces.new((v0, v3, v2, v1))
    bm_r.faces.new((v3, v4, v5, v2))
    bm_r.faces.new((v0, v1, v5, v4))
    bm_r.faces.new((v0, v4, v3))
    bm_r.faces.new((v1, v2, v5))
    bmesh.ops.recalc_face_normals(bm_r, faces=bm_r.faces)
    me_r = bpy.data.meshes.new("RampDeckMesh")
    bm_r.to_mesh(me_r)
    bm_r.free()
    ramp_obj = bpy.data.objects.new("RampDeck", me_r)
    bpy.context.collection.objects.link(ramp_obj)
    ramp_obj.data.materials.append(mat_hazard)
    ensure_box_uvs(ramp_obj)
    ramp_obj.parent = p_ramp
    for sgn in (-1.0, 1.0):
        add_box(f"RampRail_{sgn}", (sgn * 1.62, 0.0, 0.72), (0.10, 4.58, 0.22), mat_iron, p_ramp, rot=(-0.265, 0.0, 0.0), bevel=0.02, box_uv=True)
    join_children_by_material(p_ramp, prefix="Ramp_")

    # 5. Prop_RoadBarrier (Jersey concrete barrier with hazard top bar, grounded at Z=0)
    p_bar = add_empty("Prop_RoadBarrier", (0.0, 0.0, 0.0))
    bm_j = bmesh.new()
    prof = [(-0.34, 0.0), (0.34, 0.0), (0.34, 0.20), (0.16, 0.44), (0.12, 0.98), (-0.12, 0.98), (-0.16, 0.44), (-0.34, 0.20)]
    l_vs = [bm_j.verts.new((-1.55, y, z)) for y, z in prof]
    r_vs = [bm_j.verts.new((1.55, y, z)) for y, z in prof]
    n = len(prof)
    for i in range(n):
        j = (i + 1) % n
        bm_j.faces.new((l_vs[i], r_vs[i], r_vs[j], l_vs[j]))
    bm_j.faces.new(list(reversed(l_vs)))
    bm_j.faces.new(r_vs)
    bmesh.ops.recalc_face_normals(bm_j, faces=bm_j.faces)
    me_j = bpy.data.meshes.new("BarrierConcreteMesh")
    bm_j.to_mesh(me_j)
    bm_j.free()
    bar_obj = bpy.data.objects.new("BarrierConcrete", me_j)
    bpy.context.collection.objects.link(bar_obj)
    bar_obj.data.materials.append(mat_concrete)
    ensure_box_uvs(bar_obj)
    bar_obj.parent = p_bar
    add_box("BarrierCap", (0.0, 0.0, 1.01), (2.96, 0.26, 0.07), mat_hazard, p_bar, bevel=0.015, box_uv=True)
    join_children_by_material(p_bar, prefix="Barrier_")

    # 6. Prop_DouglasFir (asymmetric drooping notched PNW conifer boughs, matte cedar-olive, Z=0)
    p_fir = add_empty("Prop_DouglasFir", (0.0, 0.0, 0.0))
    add_cyl("FirTrunk", (0.0, 0.0, 2.3), 0.30, 4.6, mat_bark, p_fir, rot=(0.03, 0.02, 0.0), verts=10)
    rng_f = np.random.default_rng(831)
    tier_specs = (
        (2.0, 2.35, 2.1, 0.10, -0.05),
        (3.1, 2.08, 2.0, -0.08, 0.08),
        (4.2, 1.82, 1.9, 0.06, 0.06),
        (5.3, 1.54, 1.8, -0.05, -0.06),
        (6.4, 1.24, 1.65, 0.04, 0.04),
        (7.4, 0.92, 1.5, -0.03, 0.02),
        (8.3, 0.56, 1.35, 0.02, -0.02),
    )
    for idx, (z, r, h, ox, oy) in enumerate(tier_specs):
        cone = add_cone(f"FirTier_{idx}", (ox, oy, z + h * 0.5), r, 0.10, h, mat_needles, p_fir, rot=(0.02 * (idx % 2), 0.03 * ((idx + 1) % 2), idx * 0.68), verts=18)
        for v in cone.data.vertices:
            if v.co.z < -0.1:
                ang = math.atan2(v.co.y, v.co.x)
                # Pronounced notched drooping bough lobes breaking traffic-cone silhouette
                lobe = 0.58 + 0.54 * abs(math.sin(ang * 3.0 + idx * 0.7)) + float(rng_f.uniform(-0.10, 0.12))
                v.co.x *= lobe
                v.co.y *= lobe
                v.co.z -= 0.42 * max(0.0, lobe - 0.68)
        for poly in cone.data.polygons:
            poly.use_smooth = False
        cone.data.update()
    join_children_by_material(p_fir, prefix="Fir_")

    # 7. Prop_RedRockMesa (5-tier stratified craggy desert sandstone butte, horizontal UV rock bands, Z=0)
    p_mesa = add_empty("Prop_RedRockMesa", (0.0, 0.0, 0.0))
    rng_m = np.random.default_rng(841)
    strata_tiers = (
        ("MesaA", (0.0, 0.0, 0.75), 5.0, 4.1, 1.5, 0.0),
        ("MesaB", (0.18, -0.14, 1.95), 4.15, 3.6, 1.25, 0.35),
        ("MesaC", (-0.12, 0.10, 3.05), 3.65, 2.95, 1.15, 0.78),
        ("MesaD", (0.22, -0.16, 4.05), 2.9, 2.55, 1.0, 1.18),
        ("MesaE", (-0.08, 0.06, 4.95), 2.52, 2.28, 0.9, 1.58),
    )
    for name_m, loc_m, r1_m, r2_m, h_m, rz_m in strata_tiers:
        slab = add_cone(name_m, loc_m, r1_m, r2_m, h_m, mat_mesa, p_mesa, rot=(0.0, 0.0, rz_m), verts=16)
        if not slab.data.uv_layers:
            slab.data.uv_layers.new(name="UVMap")
        for v in slab.data.vertices:
            ang = math.atan2(v.co.y, v.co.x)
            ridge = 0.80 + 0.24 * math.sin(ang * 4.0 + rz_m) + 0.12 * math.cos(ang * 7.0) + float(rng_m.uniform(-0.06, 0.06))
            v.co.x *= ridge
            v.co.y *= ridge
        uv_d = slab.data.uv_layers[0].data
        for poly in slab.data.polygons:
            poly.use_smooth = False
            for li in poly.loop_indices:
                vco = slab.data.vertices[slab.data.loops[li].vertex_index].co
                wz = loc_m[2] + vco.z
                u = (math.atan2(vco.y, vco.x) / math.tau) + 0.5
                uv_d[li].uv = (u, max(0.0, min(1.0, wz / 5.5)))
        slab.data.update()
    join_children_by_material(p_mesa, prefix="Mesa_")

    # 8. Prop_HighwayLamp (curved cobra-head streetlight pole with amber glow, grounded at Z=0)
    p_lamp = add_empty("Prop_HighwayLamp", (0.0, 0.0, 0.0))
    add_box("LampBase", (0.0, 0.0, 0.25), (0.52, 0.52, 0.50), mat_concrete, p_lamp, bevel=0.04, box_uv=True)
    add_cyl("LampPole", (0.0, 0.0, 3.65), 0.11, 6.80, mat_galv, p_lamp, verts=12)
    add_box("LampArm", (0.0, 0.95, 7.02), (0.14, 1.95, 0.14), mat_galv, p_lamp, rot=(-0.10, 0.0, 0.0), bevel=0.02, box_uv=True)
    add_box("LampHead", (0.0, 1.92, 6.90), (0.36, 0.62, 0.16), mat_galv, p_lamp, bevel=0.03, box_uv=True)
    add_box("LampLens", (0.0, 1.92, 6.81), (0.28, 0.48, 0.05), mat_amber, p_lamp, bevel=0.01)
    join_children_by_material(p_lamp, prefix="Lamp_")

    # 9. Prop_OilSlickBarrel (ribbed steel 55-gal hazard drum, grounded at Z=0)
    p_barrel = add_empty("Prop_OilSlickBarrel", (0.0, 0.0, 0.0))
    add_cyl("BarrelBody", (0.0, 0.0, 0.48), 0.30, 0.96, mat_barrel, p_barrel, verts=20)
    for rz in (0.04, 0.32, 0.64, 0.92):
        add_torus(f"BarrelRib_{rz}", (0.0, 0.0, rz), 0.302, 0.018, mat_iron, p_barrel, maj_segs=20, min_segs=8)
    join_children_by_material(p_barrel, prefix="Barrel_")

    # 10. Prop_SpeedBoostArch (overhead gantry arch with glowing cyan chevrons, grounded at Z=0)
    p_arch = add_empty("Prop_SpeedBoostArch", (0.0, 0.0, 0.0))
    for sgn in (-1.0, 1.0):
        add_box(f"ArchLeg_{sgn}", (sgn * 4.4, 0.0, 2.55), (0.48, 0.62, 5.10), mat_iron, p_arch, bevel=0.04, box_uv=True)
        add_box(f"ArchNeon_{sgn}", (sgn * 4.14, 0.0, 2.55), (0.10, 0.18, 4.40), mat_boost, p_arch, bevel=0.02)
    add_box("ArchTop", (0.0, 0.0, 5.05), (9.28, 0.68, 0.56), mat_iron, p_arch, bevel=0.05, box_uv=True)
    for cx in (-2.4, -0.8, 0.8, 2.4):
        add_box(f"ArchChevL_{cx}", (cx - 0.22, 0.36, 5.05), (0.56, 0.08, 0.14), mat_boost, p_arch, rot=(0.0, 0.52, 0.0))
        add_box(f"ArchChevR_{cx}", (cx + 0.22, 0.36, 5.05), (0.56, 0.08, 0.14), mat_boost, p_arch, rot=(0.0, -0.52, 0.0))
    join_children_by_material(p_arch, prefix="Arch_")

    glb_path = OUT_DIR / "highway_props.glb"
    export_optimized_glb(glb_path, use_draco=True, image_quality=85)
    return glb_path


def render_props_sheet(glb_path: Path, out_png: Path) -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 18
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 800
    scene.render.resolution_y = 450
    try:
        scene.view_settings.view_transform = "AgX"
        scene.view_settings.look = "AgX - Punchy"
    except Exception:
        pass

    bpy.ops.import_scene.gltf(filepath=str(glb_path))
    placements = {
        "Prop_HighwaySignGantry": (-6.0, -4.5, 0.0),
        "Prop_SpeedBoostArch": (6.0, -4.5, 0.0),
        "Prop_DouglasFir": (-10.5, 2.0, 0.0),
        "Prop_RedRockMesa": (10.5, 2.0, 0.0),
        "Prop_HighwayLamp": (-4.5, 2.5, 0.0),
        "Prop_StuntRamp": (0.0, 2.8, 0.0),
        "Prop_RoadBarrier": (4.5, 2.8, 0.0),
        "Prop_GuardrailPost": (-3.0, 6.2, 0.0),
        "Prop_MileMarker": (0.5, 6.2, 0.0),
        "Prop_OilSlickBarrel": (3.2, 6.2, 0.0),
    }
    for nm, loc in placements.items():
        o = bpy.data.objects.get(nm)
        if o is not None:
            o.location = loc
    bpy.context.view_layer.update()

    bpy.ops.mesh.primitive_plane_add(size=80.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    fmat = bpy.data.materials.new("StudioFloor")
    fmat.use_nodes = True
    fmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.07, 0.08, 0.11, 1.0)
    fmat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.45
    floor.data.materials.append(fmat)

    world = bpy.data.worlds.new("PWorld")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.10, 0.12, 0.20, 1.0)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.75

    center = mathutils.Vector((0.0, 0.5, 2.5))
    for nm, loc, energy, col, size in (
        ("Key", (14.0, 16.0, 16.0), 4200.0, (1.0, 0.80, 0.56), 12.0),
        ("Rim", (-16.0, -14.0, 14.0), 3600.0, (0.50, 0.76, 1.0), 14.0),
        ("Fill", (-8.0, 18.0, 6.0), 900.0, (0.85, 0.90, 1.0), 16.0),
    ):
        ld = bpy.data.lights.new(nm, type="AREA")
        ld.energy = energy
        ld.color = col
        ld.size = size
        lo = bpy.data.objects.new(nm, ld)
        bpy.context.collection.objects.link(lo)
        lo.location = loc
        lo.rotation_euler = (center - mathutils.Vector(loc)).to_track_quat("-Z", "Y").to_euler()

    cam_d = bpy.data.cameras.new("Cam")
    cam = bpy.data.objects.new("Cam", cam_d)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    views = [
        (mathutils.Vector((15.0, 20.0, 9.5)), center, 34.0),
        (mathutils.Vector((-14.0, -18.0, 9.0)), center, 34.0),
        (mathutils.Vector((-6.5, 11.5, 2.8)), mathutils.Vector((-0.5, 4.0, 1.0)), 40.0),
        (mathutils.Vector((6.5, 10.5, 3.2)), mathutils.Vector((2.0, 2.5, 1.5)), 40.0),
    ]
    panels = []
    tmp = out_png.with_suffix(".panel.png")
    try:
        for loc, tgt, lens in views:
            cam.location = loc
            cam.rotation_euler = (tgt - loc).to_track_quat("-Z", "Y").to_euler()
            cam_d.lens = lens
            scene.render.filepath = str(tmp)
            bpy.ops.render.render(write_still=True)
            img = bpy.data.images.load(str(tmp), check_existing=False)
            px = np.empty(800 * 450 * 4, dtype=np.float32)
            img.pixels.foreach_get(px)
            panels.append((np.flipud(px.reshape((450, 800, 4))) * 255.0).clip(0, 255).astype(np.uint8))
            bpy.data.images.remove(img)
    finally:
        if tmp.exists():
            tmp.unlink()
    sheet = np.zeros((906, 1606, 4), dtype=np.uint8)
    sheet[..., 3] = 255
    sheet[..., :3] = 16
    sheet[0:450, 0:800] = panels[0]
    sheet[0:450, 806:1606] = panels[1]
    sheet[456:906, 0:800] = panels[2]
    sheet[456:906, 806:1606] = panels[3]
    _write_png_from_rgba(out_png, sheet)
    print(f"Rendered 2x2 lookdev sheet: {out_png} ({sheet.shape[1]}x{sheet.shape[0]})")


def main() -> None:
    glb = build_highway_props()
    render_props_sheet(glb, PREVIEW_DIR / "phase3_lookdev_highway_props.png")


if __name__ == "__main__":
    main()
