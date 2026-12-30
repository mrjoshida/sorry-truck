#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for Hog Rash melee combat weapons (`weapons.glb`).

Contract:
- 6 root objects at (0, 0, 0), grip centered at (0, 0, 0), shaft extending along +Z (Blender):
  Weapon_Chain, Weapon_Bat, Weapon_Crowbar, Weapon_Wrench, Weapon_Rebar, Weapon_Cone
- <= 2 meshes per weapon, Draco + WebP GLB (< 600 KB).
- Showcase 2x2 Cycles sheet spreads exported roots cleanly without mutating the production GLB.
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
    add_torus,
    clear_scene,
    ensure_box_uvs,
    join_children_by_material,
)
from build_the_pack_chopper import add_tube_between
from common.uv_bake import (
    _write_png_from_rgba,
    add_weighted_bevel,
    export_optimized_glb,
    make_pbr_chrome_mat,
    make_pbr_leather_mat,
    make_pbr_metal_mat,
    make_pbr_paint_mat,
    unwrap_uv_smart,
)

PREVIEW_DIR = Path(os.environ.get("PREVIEW_DIR", tempfile.gettempdir()))


def _make_wood_mat() -> bpy.types.Material:
    return make_pbr_paint_mat(
        "WeaponAshWood",
        base_rgb=(0.56, 0.36, 0.18),
        flake_amp=0.02,
        roughness_range=(0.48, 0.68),
        metallic=0.02,
        panel_lines=False,
        wear=0.22,
        res=512,
        seed=701,
    )


def _make_cone_orange_mat() -> bpy.types.Material:
    def _stripes(base: np.ndarray, rough: np.ndarray, metal: np.ndarray) -> None:
        h, w, _ = base.shape
        yy, _ = np.mgrid[0:h, 0:w].astype(np.float32)
        v = yy / h
        band = ((v > 0.24) & (v < 0.36)) | ((v > 0.48) & (v < 0.56))
        base[band, 0] = 0.94
        base[band, 1] = 0.95
        base[band, 2] = 0.97
        rough[band] = 0.16
        metal[band] = 0.35

    return make_pbr_paint_mat(
        "WeaponTrafficCone",
        base_rgb=(0.94, 0.26, 0.02),
        flake_amp=0.015,
        roughness_range=(0.42, 0.58),
        metallic=0.02,
        panel_lines=False,
        wear=0.28,
        decal_fn=_stripes,
        res=512,
        seed=719,
    )


def build_weapons() -> Path:
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    mat_chrome = make_pbr_chrome_mat("WeaponSteelChrome", tint_rgb=(0.86, 0.88, 0.92), brush_amp=0.14, res=512, seed=709)
    mat_iron = make_pbr_metal_mat("WeaponDarkIron", base_rgb=(0.14, 0.145, 0.16), metallic=0.88, scratch_amp=0.26, rust=0.28, res=512, seed=711)
    mat_red_steel = make_pbr_paint_mat("WeaponCrowbarRed", base_rgb=(0.64, 0.04, 0.03), flake_amp=0.02, roughness_range=(0.30, 0.52), metallic=0.35, panel_lines=False, wear=0.34, res=512, seed=713)
    mat_grip = make_pbr_leather_mat("WeaponGripTape", base_rgb=(0.08, 0.07, 0.07), stitch=False, res=512, seed=715)
    mat_concrete = make_pbr_paint_mat("WeaponConcrete", base_rgb=(0.48, 0.47, 0.44), flake_amp=0.04, roughness_range=(0.86, 0.96), metallic=0.0, panel_lines=False, wear=0.35, res=256, seed=721, clearcoat=0.0)
    mat_wood = _make_wood_mat()
    mat_cone = _make_cone_orange_mat()

    # 1. Weapon_Chain: tightly INTERLOCKED elongated oval iron motorcycle chain links (step < inner bore!)
    w_chain = add_empty("Weapon_Chain", (0.0, 0.0, 0.0))
    add_cyl("ChainGrip", (0.0, 0.0, 0.0), 0.024, 0.18, mat_grip, w_chain, verts=12)
    for i in range(15):
        z = 0.08 + i * 0.056
        rot = (math.pi / 2, 0.0, math.pi / 2 if i % 2 else 0.0)
        lnk = add_torus(f"ChainLink_{i}", (0.0, 0.0, z), 0.036, 0.010, mat_iron, w_chain, rot=rot, maj_segs=18, min_segs=8)
        # Note torus rotates around X by 90 deg, so local Y becomes world Z! Stretch local Y for oval links.
        lnk.scale = (0.72, 1.48, 1.0)
        bpy.ops.object.select_all(action="DESELECT")
        lnk.select_set(True)
        bpy.context.view_layer.objects.active = lnk
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    add_torus("ChainLeadRing", (0.0, 0.0, 0.92), 0.046, 0.014, mat_iron, w_chain, rot=(math.pi / 2, 0.0, 0.0), maj_segs=18, min_segs=8)
    join_children_by_material(w_chain, prefix="Chain_")

    # 2. Weapon_Bat: classic ash baseball bat with taped grip & heavy barrel nails
    w_bat = add_empty("Weapon_Bat", (0.0, 0.0, 0.0))
    add_cyl("BatKnob", (0.0, 0.0, -0.095), 0.034, 0.028, mat_grip, w_bat, verts=14)
    add_cyl("BatHandle", (0.0, 0.0, 0.04), 0.020, 0.28, mat_grip, w_bat, verts=14)
    # Tapered wood shaft -> barrel along +Z
    bm_b = bmesh.new()
    stops = [
        (0.16, 0.021),
        (0.32, 0.026),
        (0.56, 0.040),
        (0.84, 0.044),
        (0.92, 0.038),
        (0.95, 0.016),
    ]
    rings = []
    segs = 18
    for z, r in stops:
        rings.append([bm_b.verts.new((math.cos((s / segs) * math.tau) * r, math.sin((s / segs) * math.tau) * r, z)) for s in range(segs)])
    for r_idx in range(len(rings) - 1):
        r0, r1 = rings[r_idx], rings[r_idx + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm_b.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.smooth = True
    bm_b.faces.new(rings[-1]).smooth = True
    bm_b.faces.new(list(reversed(rings[0]))).smooth = True
    bmesh.ops.recalc_face_normals(bm_b, faces=bm_b.faces)
    me_b = bpy.data.meshes.new("BatWoodMesh")
    bm_b.to_mesh(me_b)
    bm_b.free()
    bat_wood = bpy.data.objects.new("BatWood", me_b)
    bpy.context.collection.objects.link(bat_wood)
    bat_wood.data.materials.append(mat_wood)
    unwrap_uv_smart(bat_wood)
    bat_wood.parent = w_bat
    join_children_by_material(w_bat, prefix="Bat_")

    # 3. Weapon_Crowbar: forged hexagonal red steel wrecking bar with curved hook & split claw
    w_crow = add_empty("Weapon_Crowbar", (0.0, 0.0, 0.0))
    add_cyl("CrowShaft", (0.0, 0.0, 0.34), 0.019, 0.78, mat_red_steel, w_crow, verts=6)
    add_cyl("CrowGripWrap", (0.0, 0.0, 0.0), 0.024, 0.20, mat_grip, w_crow, verts=12)
    # Curved goose-neck hook along +Z / +Y
    hook_pts = [(0.0, 0.0, 0.72), (0.0, 0.025, 0.80), (0.0, 0.085, 0.84), (0.0, 0.145, 0.80), (0.0, 0.165, 0.73)]
    for i in range(len(hook_pts) - 1):
        add_tube_between(f"CrowHook_{i}", hook_pts[i], hook_pts[i + 1], 0.018, mat_red_steel, w_crow, verts=8, radius_end=0.015 if i == 3 else 0.018)
    add_box("CrowClawTip", (0.0, 0.165, 0.71), (0.048, 0.014, 0.055), mat_red_steel, w_crow, rot=(-0.2, 0.0, 0.0), bevel=0.004)
    add_box("CrowChisel", (0.0, -0.012, -0.095), (0.036, 0.012, 0.09), mat_red_steel, w_crow, rot=(0.24, 0.0, 0.0), bevel=0.003)
    join_children_by_material(w_crow, prefix="Crow_")

    # 4. Weapon_Wrench: forged curved C-jaw mechanic's wrench + chamfered box-end loop (zero tuning fork!)
    w_wrench = add_empty("Weapon_Wrench", (0.0, 0.0, 0.0))
    add_box("WrenchBeam", (0.0, 0.0, 0.33), (0.028, 0.064, 0.80), mat_chrome, w_wrench, bevel=0.008, box_uv=True)
    add_cyl("WrenchGrip", (0.0, 0.0, 0.04), 0.028, 0.24, mat_grip, w_wrench, verts=12)
    # Curved C-jaw angled cleanly onto top of WrenchBeam (zero gap!)
    bm_j = bmesh.new()
    jaw_cx, jaw_cz = 0.0, 0.76
    jaw_segs = 18
    a_start, a_end = math.radians(-165.0), math.radians(105.0)
    r_out, r_in = 0.102, 0.044
    for i in range(jaw_segs):
        a0 = a_start + (i / jaw_segs) * (a_end - a_start)
        a1 = a_start + ((i + 1) / jaw_segs) * (a_end - a_start)
        p0o = (0.0, math.sin(a0) * r_out, jaw_cz + math.cos(a0) * r_out)
        p1o = (0.0, math.sin(a1) * r_out, jaw_cz + math.cos(a1) * r_out)
        p0i = (0.0, math.sin(a0) * r_in, jaw_cz + math.cos(a0) * r_in)
        p1i = (0.0, math.sin(a1) * r_in, jaw_cz + math.cos(a1) * r_in)
        v0o = bm_j.verts.new((0.0, p0o[1], p0o[2]))
        v1o = bm_j.verts.new((0.0, p1o[1], p1o[2]))
        v1i = bm_j.verts.new((0.0, p1i[1], p1i[2]))
        v0i = bm_j.verts.new((0.0, p0i[1], p0i[2]))
        bm_j.faces.new((v0o, v1o, v1i, v0i))
    bmesh.ops.remove_doubles(bm_j, verts=bm_j.verts, dist=0.001)
    me_j = bpy.data.meshes.new("WrenchCJawMesh")
    bm_j.to_mesh(me_j)
    bm_j.free()
    jaw = bpy.data.objects.new("WrenchCJaw", me_j)
    bpy.context.collection.objects.link(jaw)
    sol_j = jaw.modifiers.new("Solidify", "SOLIDIFY")
    sol_j.thickness = 0.036
    sol_j.offset = 0.0
    bpy.context.view_layer.objects.active = jaw
    bpy.ops.object.modifier_apply(modifier=sol_j.name)
    add_weighted_bevel(jaw, width=0.005, segments=2)
    ensure_box_uvs(jaw)
    jaw.data.materials.append(mat_chrome)
    jaw.parent = w_wrench
    # Closed chamfered box-end ring at -Z pommel
    add_torus("WrenchBoxEnd", (0.0, 0.0, -0.095), 0.048, 0.017, mat_chrome, w_wrench, rot=(0.0, math.pi / 2, 0.0), maj_segs=20, min_segs=8)
    join_children_by_material(w_wrench, prefix="Wrench_")

    # 5. Weapon_Rebar: rusted ribbed construction steel bar with rough concrete chunk club tip
    w_rebar = add_empty("Weapon_Rebar", (0.0, 0.0, 0.0))
    add_cyl("RebarGrip", (0.0, 0.0, 0.0), 0.024, 0.22, mat_iron, w_rebar, verts=12)
    add_cyl("RebarRod", (0.0, 0.0, 0.42), 0.017, 0.94, mat_iron, w_rebar, verts=10)
    for ri in range(10):
        add_torus(f"RebarRib_{ri}", (0.0, 0.0, 0.16 + ri * 0.072), 0.020, 0.0045, mat_iron, w_rebar, rot=(0.3, 0.0, 0.0), maj_segs=10, min_segs=6)
    # Fractured asymmetric concrete chunk + 2 bent iron wire spikes
    conc = add_box("RebarConcrete", (0.0, 0.01, 0.88), (0.13, 0.11, 0.17), mat_concrete, w_rebar, rot=(0.18, 0.24, 0.12), bevel=0.010, box_uv=True)
    rng_c = np.random.default_rng(741)
    for v in conc.data.vertices:
        v.co += mathutils.Vector((float(rng_c.uniform(-0.018, 0.018)), float(rng_c.uniform(-0.018, 0.018)), float(rng_c.uniform(-0.018, 0.018))))
    conc.data.update()
    add_tube_between("RebarSpikeA", (0.02, 0.02, 0.90), (0.08, 0.08, 1.02), 0.008, mat_iron, w_rebar, verts=6)
    add_tube_between("RebarSpikeB", (-0.03, -0.02, 0.86), (-0.09, -0.05, 0.96), 0.008, mat_iron, w_rebar, verts=6)
    join_children_by_material(w_rebar, prefix="Rebar_")

    # 6. Weapon_Cone: classic PNW reflective-striped rubber traffic cone weapon (grip tucked cleanly inside rim!)
    w_cone = add_empty("Weapon_Cone", (0.0, 0.0, 0.0))
    add_cyl("ConeHandle", (0.0, 0.0, 0.11), 0.026, 0.14, mat_grip, w_cone, verts=12)
    add_cone("ConeBody", (0.0, 0.0, 0.44), 0.165, 0.042, 0.72, mat_cone, w_cone, verts=22)
    # Apply upright V UV along cone height so reflective white stripes wrap straight horizontally
    cb = bpy.data.objects["ConeBody"]
    if not cb.data.uv_layers:
        cb.data.uv_layers.new(name="UVMap")
    uv_d = cb.data.uv_layers[0].data
    for poly in cb.data.polygons:
        for li in poly.loop_indices:
            co = cb.data.vertices[cb.data.loops[li].vertex_index].co
            ang = math.atan2(co.y, co.x)
            u = (ang / math.tau) + 0.5
            v = (co.z + 0.36) / 0.72
            uv_d[li].uv = (u, max(0.0, min(1.0, v)))
    add_box("ConeBase", (0.0, 0.0, 0.08), (0.36, 0.36, 0.042), mat_grip, w_cone, bevel=0.012, box_uv=True)
    join_children_by_material(w_cone, prefix="Cone_")

    glb_path = OUT_DIR / "weapons.glb"
    export_optimized_glb(glb_path, use_draco=True, image_quality=85)
    return glb_path


def render_weapons_sheet(glb_path: Path, out_png: Path) -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 20
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 800
    scene.render.resolution_y = 450
    try:
        scene.view_settings.view_transform = "AgX"
        scene.view_settings.look = "AgX - Punchy"
    except Exception:
        pass

    bpy.ops.import_scene.gltf(filepath=str(glb_path))
    roots = ["Weapon_Chain", "Weapon_Bat", "Weapon_Crowbar", "Weapon_Wrench", "Weapon_Rebar", "Weapon_Cone"]
    # Lay weapons cleanly upright on a studio rack spread along X
    for i, nm in enumerate(roots):
        o = bpy.data.objects.get(nm)
        if o is not None:
            o.location = ((i - 2.5) * 0.52, 0.0, 0.22)
            # Rotate wrench & crowbar in showcase so jaw & hook profiles read clearly
            if nm in ("Weapon_Wrench", "Weapon_Crowbar"):
                o.rotation_mode = "XYZ"
                o.rotation_euler = (0.0, 0.0, 1.15)
    bpy.context.view_layer.update()

    bpy.ops.mesh.primitive_plane_add(size=20.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    fmat = bpy.data.materials.new("StudioFloor")
    fmat.use_nodes = True
    fmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.07, 0.08, 0.11, 1.0)
    fmat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.42
    floor.data.materials.append(fmat)

    world = bpy.data.worlds.new("WWorld")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.10, 0.12, 0.20, 1.0)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.65

    center = mathutils.Vector((0.0, 0.0, 0.62))
    for nm, loc, energy, col, size in (
        ("Key", (2.6, 2.8, 2.6), 340.0, (1.0, 0.80, 0.56), 2.5),
        ("Rim", (-2.8, -2.2, 2.0), 280.0, (0.50, 0.76, 1.0), 3.0),
        ("Fill", (-1.5, 3.0, 1.2), 70.0, (0.85, 0.90, 1.0), 3.0),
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
        (mathutils.Vector((0.0, 3.6, 1.05)), center, 42.0),
        (mathutils.Vector((0.0, -3.6, 1.10)), center, 42.0),
        (mathutils.Vector((-1.3, 1.9, 0.95)), mathutils.Vector((-0.85, 0.0, 0.64)), 52.0),
        (mathutils.Vector((1.3, 1.9, 0.95)), mathutils.Vector((0.85, 0.0, 0.64)), 52.0),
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
    glb = build_weapons()
    render_weapons_sheet(glb, PREVIEW_DIR / "phase3_lookdev_weapons.png")


if __name__ == "__main__":
    main()
