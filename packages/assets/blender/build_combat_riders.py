#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for Hog Rash skinned combat biker riders (`combat_riders.glb`).

Contract:
- Canonical humanoid biker Armature + bone-parented Empty sockets: WeaponSocket_R, WeaponSocket_L
- 3 contoured skinned variants sharing the Armature (<= 6 meshes per variant):
  Rider_Player, Rider_Rival, Rider_Patrol
- 10 baked NLA animation clips:
  RideIdle, LeanLeft, LeanRight, SwingRight_Light, SwingLeft_Light,
  SwingRight_Heavy, SwingLeft_Heavy, KickRight, KickLeft, HitReact
- Exported uncompressed geometry (use_draco=False) with WebP textures, skins=True, animations=True (< 1.8 MB).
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
    add_empty,
    clear_scene,
    ensure_box_uvs,
    make_mat,
)
from common.uv_bake import (
    _write_png_from_rgba,
    export_optimized_glb,
    make_pbr_chrome_mat,
    make_pbr_leather_mat,
    make_pbr_metal_mat,
    make_pbr_paint_mat,
    unwrap_uv_smart,
)

PREVIEW_DIR = Path(os.environ.get("PREVIEW_DIR", tempfile.gettempdir()))


BONE_DEFS: list[tuple[str, str | None, tuple[float, float, float], tuple[float, float, float]]] = [
    ("Root", None, (0.0, 0.0, 0.0), (0.0, 0.0, 0.25)),
    ("Pelvis", "Root", (0.0, -0.04, 0.14), (0.0, -0.02, 0.30)),
    ("Spine", "Pelvis", (0.0, -0.02, 0.30), (0.0, 0.06, 0.54)),
    ("Chest", "Spine", (0.0, 0.06, 0.54), (0.0, 0.14, 0.78)),
    ("Neck", "Chest", (0.0, 0.14, 0.78), (0.0, 0.18, 0.87)),
    ("Head", "Neck", (0.0, 0.18, 0.87), (0.0, 0.22, 1.12)),
    ("Shoulder_L", "Chest", (-0.06, 0.12, 0.72), (-0.22, 0.12, 0.71)),
    ("UpperArm_L", "Shoulder_L", (-0.22, 0.12, 0.71), (-0.31, 0.34, 0.56)),
    ("ForeArm_L", "UpperArm_L", (-0.31, 0.34, 0.56), (-0.34, 0.58, 0.52)),
    ("Hand_L", "ForeArm_L", (-0.34, 0.58, 0.52), (-0.36, 0.68, 0.52)),
    ("Shoulder_R", "Chest", (0.06, 0.12, 0.72), (0.22, 0.12, 0.71)),
    ("UpperArm_R", "Shoulder_R", (0.22, 0.12, 0.71), (0.31, 0.34, 0.56)),
    ("ForeArm_R", "UpperArm_R", (0.31, 0.34, 0.56), (0.34, 0.58, 0.52)),
    ("Hand_R", "ForeArm_R", (0.34, 0.58, 0.52), (0.36, 0.68, 0.52)),
    ("Thigh_L", "Pelvis", (-0.13, -0.02, 0.14), (-0.24, 0.26, -0.14)),
    ("Shin_L", "Thigh_L", (-0.24, 0.26, -0.14), (-0.25, 0.18, -0.50)),
    ("Foot_L", "Shin_L", (-0.25, 0.18, -0.50), (-0.26, 0.34, -0.54)),
    ("Thigh_R", "Pelvis", (0.13, -0.02, 0.14), (0.24, 0.26, -0.14)),
    ("Shin_R", "Thigh_R", (0.24, 0.26, -0.14), (0.25, 0.18, -0.50)),
    ("Foot_R", "Shin_R", (0.25, 0.18, -0.50), (0.26, 0.34, -0.54)),
]


def _create_armature() -> bpy.types.Object:
    arm_data = bpy.data.armatures.new("RiderArmatureData")
    arm_obj = bpy.data.objects.new("RiderArmature", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    eb_map: dict[str, bpy.types.EditBone] = {}
    for nm, parent_nm, head, tail in BONE_DEFS:
        eb = arm_data.edit_bones.new(nm)
        eb.head = head
        eb.tail = tail
        if parent_nm is not None:
            eb.parent = eb_map[parent_nm]
        eb_map[nm] = eb
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


def _make_continuous_torso(
    name: str,
    mat_jacket: bpy.types.Material,
    mat_accent: bpy.types.Material,
    parent_empty: bpy.types.Object,
) -> list[bpy.types.Object]:
    """Single smooth athletic riding-jacket torso loft weighted smoothly across Spine & Chest (no Michelin rings!)."""
    bm = bmesh.new()
    # (z, y_center, rx, ry, flatten_front)
    stations = [
        (0.24, -0.02, 0.168, 0.128, 0.08),
        (0.36, 0.01, 0.158, 0.124, 0.10),
        (0.50, 0.05, 0.184, 0.142, 0.12),
        (0.64, 0.10, 0.214, 0.148, 0.12),
        (0.75, 0.13, 0.198, 0.132, 0.08),
        (0.80, 0.15, 0.115, 0.095, 0.0),
    ]
    segs = 20
    rows = []
    for z, yc, rx, ry, ff in stations:
        row = []
        for s in range(segs):
            a = (s / segs) * math.tau
            x = math.sin(a) * rx
            y = yc + math.cos(a) * ry
            if math.cos(a) > 0.3:
                y -= ff * 0.06 * (math.cos(a) - 0.3)
            # Crisp back spine crease
            if math.cos(a) < -0.5 and 0.35 < z < 0.72:
                y += 0.012 * (-math.cos(a) - 0.5)
            row.append(bm.verts.new((x, y, z)))
        rows.append(row)
    for ri in range(len(rows) - 1):
        ra, rb = rows[ri], rows[ri + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((ra[s], ra[sn], rb[sn], rb[s]))
            f.smooth = True
    bm.faces.new(list(reversed(rows[0]))).smooth = True
    bm.faces.new(rows[-1]).smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(f"{name}_JacketMesh")
    bm.to_mesh(me)
    bm.free()
    jacket = bpy.data.objects.new(f"{name}_Jacket", me)
    bpy.context.collection.objects.link(jacket)
    jacket.data.materials.append(mat_jacket)
    ensure_box_uvs(jacket)

    # Smooth vertex-weight blend across Pelvis / Spine / Chest
    vg_pelvis = jacket.vertex_groups.new(name="Pelvis")
    vg_spine = jacket.vertex_groups.new(name="Spine")
    vg_chest = jacket.vertex_groups.new(name="Chest")
    for v in jacket.data.vertices:
        z = v.co.z
        if z < 0.32:
            t = max(0.0, min(1.0, (z - 0.24) / 0.08))
            vg_pelvis.add([v.index], 1.0 - t, "REPLACE")
            vg_spine.add([v.index], t, "REPLACE")
        elif z < 0.56:
            t = max(0.0, min(1.0, (z - 0.32) / 0.24))
            vg_spine.add([v.index], 1.0 - t, "REPLACE")
            vg_chest.add([v.index], t, "REPLACE")
        else:
            vg_chest.add([v.index], 1.0, "REPLACE")
    jacket.parent = parent_empty

    # Raised moto-jacket collar / neck gaiter rim nestled tight under helmet chin bar
    bpy.ops.mesh.primitive_torus_add(major_radius=0.095, minor_radius=0.032, major_segments=18, minor_segments=8, location=(0.0, 0.16, 0.805), rotation=(0.14, 0.0, 0.0))
    collar = bpy.context.active_object
    collar.name = f"{name}_Collar"
    for p in collar.data.polygons:
        p.use_smooth = True
    ensure_box_uvs(collar)
    collar.data.materials.append(mat_accent)
    vg_c = collar.vertex_groups.new(name="Neck")
    vg_c.add([v.index for v in collar.data.vertices], 1.0, "REPLACE")
    collar.parent = parent_empty
    return [jacket, collar]


def _make_capsule_part(
    name: str,
    p0: tuple[float, float, float],
    p1: tuple[float, float, float],
    r0: float,
    r1: float,
    mat: bpy.types.Material,
    bone_name: str,
    parent_empty: bpy.types.Object,
    segs: int = 12,
    rings: int = 5,
    scale_x: float = 1.0,
    bulge_amp: float = 0.06,
) -> bpy.types.Object:
    v0 = mathutils.Vector(p0)
    v1 = mathutils.Vector(p1)
    axis = v1 - v0
    length = max(1e-4, axis.length)
    q = axis.normalized().to_track_quat("Z", "Y")
    bm = bmesh.new()
    rows = []
    for ri in range(rings):
        t = ri / (rings - 1)
        bulge = 1.0 + bulge_amp * math.sin(t * math.pi)
        r = (r0 * (1.0 - t) + r1 * t) * bulge
        z = t * length
        row = []
        for si in range(segs):
            a = (si / segs) * math.tau
            local = mathutils.Vector((math.cos(a) * r * scale_x, math.sin(a) * r, z))
            row.append(bm.verts.new(v0 + q @ local))
        rows.append(row)
    for ri in range(rings - 1):
        ra, rb = rows[ri], rows[ri + 1]
        for si in range(segs):
            sn = (si + 1) % segs
            f = bm.faces.new((ra[si], ra[sn], rb[sn], rb[si]))
            f.smooth = True
    bm.faces.new(list(reversed(rows[0]))).smooth = True
    bm.faces.new(rows[-1]).smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(f"{name}Mesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    ensure_box_uvs(obj)
    vg = obj.vertex_groups.new(name=bone_name)
    vg.add([v.index for v in obj.data.vertices], 1.0, "REPLACE")
    obj.parent = parent_empty
    return obj


def _make_helmet(
    name: str,
    bone_name: str,
    mat_shell: bpy.types.Material,
    mat_visor: bpy.types.Material,
    parent_empty: bpy.types.Object,
) -> list[bpy.types.Object]:
    """Sculpted full-face moto helmet seated tightly onto the collar."""
    bpy.ops.mesh.primitive_uv_sphere_add(segments=22, ring_count=16, radius=1.0, location=(0.0, 0.20, 0.96))
    shell = bpy.context.active_object
    shell.name = f"{name}_Shell"
    shell.scale = (0.145, 0.178, 0.158)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for v in shell.data.vertices:
        if v.co.y > 0.04 and v.co.z < -0.01:
            v.co.y += 0.048
            v.co.z -= 0.018
    shell.data.update()
    for p in shell.data.polygons:
        p.use_smooth = True
    unwrap_uv_smart(shell)
    shell.data.materials.append(mat_shell)
    vg = shell.vertex_groups.new(name=bone_name)
    vg.add([v.index for v in shell.data.vertices], 1.0, "REPLACE")
    shell.parent = parent_empty

    bm = bmesh.new()
    segs = 16
    rb, rt = [], []
    for i in range(segs + 1):
        a = ((i / segs) - 0.5) * 1.95
        x = math.sin(a) * 0.145
        y = 0.21 + math.cos(a) * 0.176
        rb.append(bm.verts.new((x, y, 0.92)))
        rt.append(bm.verts.new((x, y, 0.998)))
    for i in range(segs):
        f = bm.faces.new((rb[i], rb[i + 1], rt[i + 1], rt[i]))
        f.smooth = True
    me = bpy.data.meshes.new(f"{name}_VisorMesh")
    bm.to_mesh(me)
    bm.free()
    visor = bpy.data.objects.new(f"{name}_Visor", me)
    bpy.context.collection.objects.link(visor)
    sol = visor.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = 0.012
    bpy.context.view_layer.objects.active = visor
    bpy.ops.object.modifier_apply(modifier=sol.name)
    visor.data.materials.append(mat_visor)
    ensure_box_uvs(visor)
    vg2 = visor.vertex_groups.new(name=bone_name)
    vg2.add([v.index for v in visor.data.vertices], 1.0, "REPLACE")
    visor.parent = parent_empty
    return [shell, visor]


def _build_rider_variant(
    variant_name: str,
    arm_obj: bpy.types.Object,
    mat_jacket: bpy.types.Material,
    mat_pants: bpy.types.Material,
    mat_accent: bpy.types.Material,
    mat_helmet: bpy.types.Material,
    mat_visor: bpy.types.Material,
    mat_boot: bpy.types.Material,
) -> bpy.types.Object:
    group = add_empty(variant_name, (0.0, 0.0, 0.0))
    parts: list[bpy.types.Object] = []

    # Continuous sculpted jacket torso + collar + rounded smooth pelvis hips (zero 90-deg diaper shelf!)
    parts.extend(_make_continuous_torso(variant_name, mat_jacket, mat_accent, group))
    bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=12, radius=1.0, location=(0.0, -0.02, 0.16))
    pelvis = bpy.context.active_object
    pelvis.name = f"{variant_name}_Pelvis"
    pelvis.scale = (0.20, 0.145, 0.155)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for p in pelvis.data.polygons:
        p.use_smooth = True
    ensure_box_uvs(pelvis)
    pelvis.data.materials.append(mat_pants)
    vg_p = pelvis.vertex_groups.new(name="Pelvis")
    vg_p.add([v.index for v in pelvis.data.vertices], 1.0, "REPLACE")
    pelvis.parent = group
    parts.append(pelvis)
    parts.append(_make_capsule_part(f"{variant_name}_Neck", (0.0, 0.15, 0.78), (0.0, 0.18, 0.86), 0.068, 0.062, mat_boot, "Neck", group, bulge_amp=0.02))

    for side, sgn in (("L", -1.0), ("R", 1.0)):
        # Distinct proud beveled armored shoulder pauldron shells (ZERO sawtooth triangle overlap!)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=1.0, location=(sgn * 0.215, 0.125, 0.725))
        pad = bpy.context.active_object
        pad.name = f"{variant_name}_Pad_{side}"
        pad.scale = (0.095, 0.092, 0.072)
        pad.rotation_euler = (0.0, sgn * 0.28, 0.0)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        for p in pad.data.polygons:
            p.use_smooth = True
        ensure_box_uvs(pad)
        pad.data.materials.append(mat_accent)
        vg_pad = pad.vertex_groups.new(name=f"Shoulder_{side}")
        vg_pad.add([v.index for v in pad.data.vertices], 1.0, "REPLACE")
        pad.parent = group
        parts.append(pad)

        # Smooth limb segments + rounded elbow/knee joint spheres + wrist gauntlet cuff & boot collar
        parts.append(_make_capsule_part(f"{variant_name}_UArm_{side}", (sgn * 0.21, 0.12, 0.71), (sgn * 0.31, 0.34, 0.56), 0.066, 0.056, mat_jacket, f"UpperArm_{side}", group))
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.058, location=(sgn * 0.31, 0.34, 0.56))
        elb = bpy.context.active_object
        elb.name = f"{variant_name}_Elbow_{side}"
        for p in elb.data.polygons:
            p.use_smooth = True
        ensure_box_uvs(elb)
        elb.data.materials.append(mat_jacket)
        elb.vertex_groups.new(name=f"ForeArm_{side}").add([v.index for v in elb.data.vertices], 1.0, "REPLACE")
        elb.parent = group
        parts.append(elb)
        parts.append(_make_capsule_part(f"{variant_name}_FArm_{side}", (sgn * 0.31, 0.34, 0.56), (sgn * 0.34, 0.58, 0.52), 0.056, 0.048, mat_jacket, f"ForeArm_{side}", group))
        parts.append(_make_capsule_part(f"{variant_name}_Cuff_{side}", (sgn * 0.335, 0.53, 0.528), (sgn * 0.345, 0.59, 0.52), 0.054, 0.052, mat_boot, f"ForeArm_{side}", group, bulge_amp=0.0))
        parts.append(_make_capsule_part(f"{variant_name}_Hand_{side}", (sgn * 0.34, 0.57, 0.52), (sgn * 0.36, 0.67, 0.52), 0.046, 0.042, mat_boot, f"Hand_{side}", group, scale_x=1.15))

        parts.append(_make_capsule_part(f"{variant_name}_Thigh_{side}", (sgn * 0.135, -0.02, 0.14), (sgn * 0.24, 0.26, -0.14), 0.095, 0.074, mat_pants, f"Thigh_{side}", group))
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.076, location=(sgn * 0.24, 0.26, -0.14))
        knee = bpy.context.active_object
        knee.name = f"{variant_name}_Knee_{side}"
        for p in knee.data.polygons:
            p.use_smooth = True
        ensure_box_uvs(knee)
        knee.data.materials.append(mat_pants)
        knee.vertex_groups.new(name=f"Shin_{side}").add([v.index for v in knee.data.vertices], 1.0, "REPLACE")
        knee.parent = group
        parts.append(knee)
        parts.append(_make_capsule_part(f"{variant_name}_Shin_{side}", (sgn * 0.24, 0.26, -0.14), (sgn * 0.25, 0.18, -0.50), 0.072, 0.058, mat_boot, f"Shin_{side}", group))
        parts.append(_make_capsule_part(f"{variant_name}_Foot_{side}", (sgn * 0.25, 0.15, -0.51), (sgn * 0.26, 0.36, -0.53), 0.058, 0.046, mat_boot, f"Foot_{side}", group, scale_x=1.18, bulge_amp=0.04))

    parts.extend(_make_helmet(variant_name, "Head", mat_helmet, mat_visor, group))

    by_mat: dict[bpy.types.Material, list[bpy.types.Object]] = {}
    for p in parts:
        m = p.data.materials[0]
        by_mat.setdefault(m, []).append(p)
    for m, objs in by_mat.items():
        bpy.ops.object.select_all(action="DESELECT")
        for o in objs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]
        if len(objs) > 1:
            bpy.ops.object.join()
        joined = bpy.context.view_layer.objects.active
        joined.name = f"{variant_name}_{m.name}"
        joined.parent = arm_obj
        mod = joined.modifiers.new("Armature", "ARMATURE")
        mod.object = arm_obj
    bpy.data.objects.remove(group, do_unlink=True)
    return arm_obj


def _bake_nla_action(
    arm_obj: bpy.types.Object,
    name: str,
    frame_end: int,
    keyframes: list[tuple[int, dict[str, tuple[float, float, float]]]],
) -> None:
    action = bpy.data.actions.new(name=name)
    arm_obj.animation_data.action = action
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "XYZ"
        pb.rotation_euler = (0.0, 0.0, 0.0)
    for frame, pose in keyframes:
        bpy.context.scene.frame_set(frame)
        for pb in arm_obj.pose.bones:
            pb.rotation_euler = pose.get(pb.name, (0.0, 0.0, 0.0))
            pb.keyframe_insert(data_path="rotation_euler", frame=frame)
    track = arm_obj.animation_data.nla_tracks.new()
    track.name = name
    strip = track.strips.new(name, 1, action)
    strip.frame_end = frame_end
    arm_obj.animation_data.action = None


def _mirror_pose(pose: dict[str, tuple[float, float, float]]) -> dict[str, tuple[float, float, float]]:
    mirrored: dict[str, tuple[float, float, float]] = {}
    for bone_name, (rx, ry, rz) in pose.items():
        if bone_name.endswith("_R"):
            target = bone_name[:-2] + "_L"
        elif bone_name.endswith("_L"):
            target = bone_name[:-2] + "_R"
        else:
            target = bone_name
        mirrored[target] = (rx, -ry, -rz)
    return mirrored


def _author_rider_animations(arm_obj: bpy.types.Object) -> None:
    arm_obj.animation_data_create()
    _bake_nla_action(arm_obj, "RideIdle", 48, [
        (1, {"Chest": (0.02, 0.0, 0.0), "Head": (-0.02, 0.0, 0.0)}),
        (24, {"Chest": (0.06, 0.0, 0.0), "Head": (0.02, 0.0, 0.05)}),
        (48, {"Chest": (0.02, 0.0, 0.0), "Head": (-0.02, 0.0, 0.0)}),
    ])
    _bake_nla_action(arm_obj, "LeanLeft", 24, [
        (1, {}),
        (12, {"Spine": (0.08, -0.22, 0.06), "Chest": (0.08, -0.18, 0.08), "Head": (0.0, 0.24, 0.14), "Thigh_L": (0.0, -0.22, -0.18)}),
        (24, {"Spine": (0.08, -0.22, 0.06), "Chest": (0.08, -0.18, 0.08), "Head": (0.0, 0.24, 0.14), "Thigh_L": (0.0, -0.22, -0.18)}),
    ])
    _bake_nla_action(arm_obj, "LeanRight", 24, [
        (1, {}),
        (12, {"Spine": (0.08, 0.22, -0.06), "Chest": (0.08, 0.18, -0.08), "Head": (0.0, -0.24, -0.14), "Thigh_R": (0.0, 0.22, 0.18)}),
        (24, {"Spine": (0.08, 0.22, -0.06), "Chest": (0.08, 0.18, -0.08), "Head": (0.0, -0.24, -0.14), "Thigh_R": (0.0, 0.22, 0.18)}),
    ])

    swing_right_light = [
        (1, {}),
        (6, {
            "Spine": (-0.08, -0.14, 0.20),
            "Chest": (-0.10, -0.18, 0.34),
            "Head": (0.0, 0.10, -0.20),
            "Shoulder_R": (-0.12, 0.0, 0.28),
            "UpperArm_R": (0.88, -0.25, 0.72),
            "ForeArm_R": (0.72, 0.0, 0.25),
        }),
        (12, {
            "Spine": (0.14, 0.20, -0.26),
            "Chest": (0.18, 0.24, -0.42),
            "Head": (0.04, -0.14, 0.34),
            "Shoulder_R": (0.08, 0.0, -0.35),
            "UpperArm_R": (0.58, -0.35, -1.36),
            "ForeArm_R": (0.05, -0.05, -0.15),
            "Hand_R": (0.10, 0.0, -0.18),
        }),
        (16, {
            "Spine": (0.14, 0.20, -0.26),
            "Chest": (0.18, 0.24, -0.42),
            "Head": (0.04, -0.14, 0.34),
            "Shoulder_R": (0.08, 0.0, -0.35),
            "UpperArm_R": (0.58, -0.35, -1.36),
            "ForeArm_R": (0.05, -0.05, -0.15),
            "Hand_R": (0.10, 0.0, -0.18),
        }),
        (24, {}),
    ]
    _bake_nla_action(arm_obj, "SwingRight_Light", 24, swing_right_light)
    _bake_nla_action(arm_obj, "SwingLeft_Light", 24, [(f, _mirror_pose(p)) for f, p in swing_right_light])

    swing_right_heavy = [
        (1, {}),
        (10, {
            "Spine": (-0.18, -0.20, 0.34),
            "Chest": (-0.22, -0.24, 0.48),
            "Head": (-0.06, 0.14, -0.26),
            "Shoulder_R": (-0.22, 0.0, 0.40),
            "UpperArm_R": (1.28, -0.35, 0.88),
            "ForeArm_R": (0.85, 0.0, 0.32),
        }),
        (17, {
            "Spine": (0.20, 0.28, -0.40),
            "Chest": (0.24, 0.34, -0.58),
            "Head": (0.06, -0.20, 0.46),
            "Shoulder_R": (0.14, 0.0, -0.48),
            "UpperArm_R": (0.55, -0.42, -1.48),
            "ForeArm_R": (0.06, -0.08, -0.18),
            "Hand_R": (0.15, 0.0, -0.22),
        }),
        (22, {
            "Spine": (0.20, 0.28, -0.40),
            "Chest": (0.24, 0.34, -0.58),
            "Head": (0.06, -0.20, 0.46),
            "Shoulder_R": (0.14, 0.0, -0.48),
            "UpperArm_R": (0.55, -0.42, -1.48),
            "ForeArm_R": (0.06, -0.08, -0.18),
            "Hand_R": (0.15, 0.0, -0.22),
        }),
        (32, {}),
    ]
    _bake_nla_action(arm_obj, "SwingRight_Heavy", 32, swing_right_heavy)
    _bake_nla_action(arm_obj, "SwingLeft_Heavy", 32, [(f, _mirror_pose(p)) for f, p in swing_right_heavy])

    kick_right = [
        (1, {}),
        (6, {
            "Pelvis": (0.0, -0.24, 0.08),
            "Spine": (0.06, -0.26, 0.12),
            "Chest": (0.08, -0.24, 0.15),
            "Thigh_R": (0.65, 0.55, -0.48),
            "Shin_R": (-1.05, 0.0, 0.0),
        }),
        (12, {
            "Pelvis": (0.0, -0.36, 0.14),
            "Spine": (0.08, -0.34, 0.18),
            "Chest": (0.10, -0.30, 0.20),
            "Head": (0.0, 0.15, -0.42),
            "Thigh_R": (0.32, 1.25, -0.42),
            "Shin_R": (0.72, 0.0, 0.0),
            "Foot_R": (-0.35, 0.0, 0.0),
        }),
        (16, {
            "Pelvis": (0.0, -0.36, 0.14),
            "Spine": (0.08, -0.34, 0.18),
            "Chest": (0.10, -0.30, 0.20),
            "Head": (0.0, 0.15, -0.42),
            "Thigh_R": (0.32, 1.25, -0.42),
            "Shin_R": (0.72, 0.0, 0.0),
            "Foot_R": (-0.35, 0.0, 0.0),
        }),
        (24, {}),
    ]
    _bake_nla_action(arm_obj, "KickRight", 24, kick_right)
    _bake_nla_action(arm_obj, "KickLeft", 24, [(f, _mirror_pose(p)) for f, p in kick_right])

    _bake_nla_action(arm_obj, "HitReact", 20, [
        (1, {}),
        (5, {
            "Spine": (-0.34, 0.22, 0.24),
            "Chest": (-0.42, 0.26, 0.30),
            "Head": (-0.48, 0.0, -0.24),
            "UpperArm_R": (0.25, 0.0, -0.35),
            "UpperArm_L": (0.25, 0.0, 0.35),
        }),
        (12, {"Spine": (-0.18, 0.10, 0.12), "Chest": (-0.22, 0.12, 0.14)}),
        (20, {}),
    ])


def _attach_weapon_sockets(arm_obj: bpy.types.Object) -> None:
    for side in ("R", "L"):
        sock = add_empty(f"WeaponSocket_{side}", (0.0, 0.0, 0.0))
        sock.parent = arm_obj
        sock.parent_type = "BONE"
        sock.parent_bone = f"Hand_{side}"
        sock.location = (0.0, 0.06, 0.0)


def build_combat_riders() -> Path:
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    arm_obj = _create_armature()
    _attach_weapon_sockets(arm_obj)

    # Matte fabric/leather shaders (clearcoat=0.0!) paired with glossy helmets & iridium visors
    mat_dark_leather = make_pbr_leather_mat("PlayerBlackLeather", base_rgb=(0.075, 0.072, 0.082), stitch=True, res=512, seed=601)
    mat_denim = make_pbr_paint_mat("RiderCharcoalDenim", base_rgb=(0.09, 0.11, 0.15), flake_amp=0.02, roughness_range=(0.78, 0.92), metallic=0.0, panel_lines=False, wear=0.24, res=512, seed=603, clearcoat=0.0)
    mat_boot = make_pbr_leather_mat("RiderArmoredBoot", base_rgb=(0.055, 0.052, 0.060), stitch=False, res=512, seed=605)
    mat_player_helm = make_pbr_paint_mat("PlayerHelmetObsidian", base_rgb=(0.045, 0.050, 0.068), flake_amp=0.06, roughness_range=(0.12, 0.22), metallic=0.78, panel_lines=False, wear=0.06, res=512, seed=607, clearcoat=0.92)
    mat_player_trim = make_pbr_paint_mat("PlayerScarfRed", base_rgb=(0.64, 0.055, 0.045), flake_amp=0.02, roughness_range=(0.74, 0.88), metallic=0.0, panel_lines=False, wear=0.20, res=512, seed=609, clearcoat=0.0)
    mat_visor_gold = make_pbr_chrome_mat("VisorGoldIridium", tint_rgb=(0.95, 0.68, 0.18), brush_amp=0.04, res=256, seed=611)

    mat_rival_jacket = make_pbr_leather_mat("RivalOxbloodLeather", base_rgb=(0.34, 0.055, 0.050), stitch=True, res=512, seed=613)
    mat_rival_pants = make_pbr_paint_mat("RivalOliveCargo", base_rgb=(0.14, 0.16, 0.10), flake_amp=0.02, roughness_range=(0.80, 0.94), metallic=0.0, panel_lines=False, wear=0.30, res=512, seed=615, clearcoat=0.0)
    mat_rival_helm = make_pbr_metal_mat("RivalRustSteel", base_rgb=(0.24, 0.22, 0.20), metallic=0.76, scratch_amp=0.22, rust=0.28, res=512, seed=617)
    mat_visor_amber = make_mat("VisorAmberSmoke", (0.72, 0.28, 0.04, 1.0), metallic=0.68, roughness=0.08)

    mat_patrol_jacket = make_pbr_paint_mat("PatrolNavyArmor", base_rgb=(0.05, 0.11, 0.26), flake_amp=0.02, roughness_range=(0.68, 0.84), metallic=0.04, panel_lines=False, wear=0.16, res=512, seed=619, clearcoat=0.0)
    mat_patrol_trim = make_pbr_paint_mat("PatrolHiVisYellow", base_rgb=(0.84, 0.78, 0.10), flake_amp=0.02, roughness_range=(0.56, 0.72), metallic=0.02, panel_lines=False, wear=0.12, res=256, seed=621, clearcoat=0.0)
    mat_patrol_helm = make_pbr_paint_mat("PatrolWhiteHelmet", base_rgb=(0.86, 0.88, 0.90), flake_amp=0.04, roughness_range=(0.14, 0.26), metallic=0.22, panel_lines=False, wear=0.08, res=512, seed=623, clearcoat=0.90)
    mat_visor_dark = make_mat("VisorPatrolDark", (0.04, 0.10, 0.16, 1.0), metallic=0.88, roughness=0.05)

    _build_rider_variant("Rider_Player", arm_obj, mat_dark_leather, mat_denim, mat_player_trim, mat_player_helm, mat_visor_gold, mat_boot)
    _build_rider_variant("Rider_Rival", arm_obj, mat_rival_jacket, mat_rival_pants, mat_rival_helm, mat_rival_helm, mat_visor_amber, mat_boot)
    _build_rider_variant("Rider_Patrol", arm_obj, mat_patrol_jacket, mat_patrol_jacket, mat_patrol_trim, mat_patrol_helm, mat_visor_dark, mat_boot)
    _author_rider_animations(arm_obj)

    glb_path = OUT_DIR / "combat_riders.glb"
    export_optimized_glb(glb_path, use_draco=False, image_quality=85, export_animations=True, export_skins=True)
    return glb_path


def render_riders_sheet(glb_path: Path, out_png: Path) -> None:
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
    for o in bpy.data.objects:
        if o.type == "MESH":
            if o.name.startswith("Rider_Rival"):
                o.location.x -= 1.05
            elif o.name.startswith("Rider_Patrol"):
                o.location.x += 1.05
    bpy.context.view_layer.update()

    bpy.ops.mesh.primitive_plane_add(size=24.0, location=(0.0, 0.0, -0.60))
    floor = bpy.context.active_object
    fmat = bpy.data.materials.new("StudioFloor")
    fmat.use_nodes = True
    fmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.07, 0.08, 0.11, 1.0)
    fmat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.42
    floor.data.materials.append(fmat)

    world = bpy.data.worlds.new("RWorld")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.10, 0.12, 0.20, 1.0)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.72

    center = mathutils.Vector((0.0, 0.12, 0.35))
    for nm, loc, energy, col, size in (
        ("Key", (2.8, 3.2, 2.8), 380.0, (1.0, 0.80, 0.56), 2.8),
        ("Rim", (-3.2, -2.5, 2.2), 340.0, (0.50, 0.76, 1.0), 3.0),
        ("Fill", (-1.5, 3.2, 1.4), 85.0, (0.85, 0.90, 1.0), 3.2),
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
        (mathutils.Vector((0.8, 4.1, 1.15)), center, 42.0),
        (mathutils.Vector((-1.2, -4.0, 1.25)), center, 42.0),
        (mathutils.Vector((3.4, 0.2, 0.55)), center, 42.0),
        (mathutils.Vector((0.75, 2.05, 1.08)), mathutils.Vector((0.0, 0.14, 0.65)), 50.0),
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


def render_action_sheet(glb_path: Path, out_png: Path) -> None:
    """Render 2x2 Cycles chase-cam contact sheet of SwingRight_Heavy, SwingLeft_Heavy, KickRight, KickLeft."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 16
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 800
    scene.render.resolution_y = 450
    try:
        scene.view_settings.view_transform = "AgX"
        scene.view_settings.look = "AgX - Punchy"
    except Exception:
        pass

    bpy.ops.import_scene.gltf(filepath=str(glb_path))
    arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    if arm is None:
        raise RuntimeError("No Armature found in imported combat_riders.glb")

    for o in bpy.data.objects:
        if o.type == "MESH" and o.name.startswith(("Rider_Rival", "Rider_Patrol")):
            o.hide_render = True
            o.hide_viewport = True

    if arm.animation_data:
        for tr in arm.animation_data.nla_tracks:
            tr.mute = True

    bpy.ops.mesh.primitive_plane_add(size=24.0, location=(0.0, 0.0, -0.60))
    floor = bpy.context.active_object
    fmat = bpy.data.materials.new("StudioFloor")
    fmat.use_nodes = True
    fmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.07, 0.08, 0.11, 1.0)
    fmat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.42
    floor.data.materials.append(fmat)

    world = bpy.data.worlds.new("AWorld")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.12, 0.15, 0.24, 1.0)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.78

    center = mathutils.Vector((0.0, 0.12, 0.35))
    for nm, loc, energy, col, size in (
        ("Key", (2.6, -2.8, 2.8), 380.0, (1.0, 0.82, 0.60), 2.8),
        ("Rim", (-2.8, 2.6, 2.4), 340.0, (0.52, 0.78, 1.0), 3.0),
        ("Fill", (-2.2, -3.0, 1.4), 110.0, (0.88, 0.92, 1.0), 3.2),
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
    cam.location = mathutils.Vector((0.0, -3.65, 1.38))
    cam.rotation_euler = (center - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam_d.lens = 38.0

    # Pose specs: (clip_name, target_frame)
    shots = [
        ("SwingRight_Heavy", 17),
        ("SwingLeft_Heavy", 17),
        ("KickRight", 12),
        ("KickLeft", 12),
    ]
    panels = []
    tmp = out_png.with_suffix(".panel.png")
    try:
        for clip_name, frame in shots:
            act = bpy.data.actions.get(clip_name)
            if act is None:
                act = next((a for a in bpy.data.actions if a.name.startswith(clip_name)), None)
            if act is None:
                raise RuntimeError(f"Action not found in imported GLB: {clip_name} (available={list(bpy.data.actions.keys())})")
            arm.animation_data.action = act
            # Match track frame if action range was shifted on import
            scene.frame_set(frame)
            bpy.context.view_layer.update()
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
    print(f"Rendered 2x2 action contact sheet: {out_png} ({sheet.shape[1]}x{sheet.shape[0]})")


def main() -> None:
    glb = build_combat_riders()
    render_riders_sheet(glb, PREVIEW_DIR / "phase3_lookdev_riders.png")
    render_action_sheet(glb, PREVIEW_DIR / "phase5_rider_combat_poses.png")


if __name__ == "__main__":
    main()
