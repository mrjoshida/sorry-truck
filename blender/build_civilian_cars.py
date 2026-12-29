#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for stylized-PBR civilian vehicles -> civilian_cars.glb.

Coordinate convention (matching sorry_truck.glb, police_suv.glb, swat_van.glb):
- Built in Blender with +Y = Forward, +Z = Up, +X = Right, tires strictly at Z = 0.0.
- glTF export (export_yup=True) maps Blender (X, Y, Z) -> Three.js (X, Z, -Y),
  so in Three.js every vehicle faces -Z, +Y up, grounded at Y = 0.0.

Strict hierarchy (3 top-level roots, exactly 3 child MESHes per vehicle):
- CivHatchback (~1.85m W x 1.48m H x 3.90m L)
- CivPickup    (~1.98m W x 1.72m H x 4.60m L)
- CivSedan     (~1.90m W x 1.45m H x 4.40m L)
Children per root:
- <Root>_BodyPaint      (shared neutral tintable BodyPaintMat)
- <Root>_TrimAndWheels  (shared vertex-colored TrimAndWheelsMat + emissive lights & ORM swatch atlas)
- <Root>_BreakawayHood  (shared BodyPaintMat, geometry centered at local (0,0,0) for clean tumbling)

Budget: < 500 KB total GLB, zero temp PNGs inside the repository.
"""
from __future__ import annotations

import json
import math
import os
import struct
import tempfile
from pathlib import Path

import bmesh
import bpy
import mathutils
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
OUT_GLB = ROOT / "public/assets/models/civilian_cars.glb"
BRAIN_DIR = Path(os.environ.get("PREVIEW_DIR", tempfile.gettempdir()))
LOOKDEV_SHEET = BRAIN_DIR / "civilian_cars_lookdev_sheet.png"
LOOKDEV_DETAIL = BRAIN_DIR / "civilian_cars_rear_and_hoods.png"

# 4x2 swatch grid (128x64 px, each cell 32x32 px) for TrimAndWheelsMat ORM + Emissive
SWATCH_TIRE = (0, 0)
SWATCH_RIM = (1, 0)
SWATCH_GLASS = (2, 0)
SWATCH_TRIM = (3, 0)
SWATCH_HEADLIGHT = (0, 1)
SWATCH_TAILLIGHT = (1, 1)
SWATCH_CHROME = (2, 1)
SWATCH_AMBER = (3, 1)

# Palette hex codes (vertex colors baked into COLOR_0 on TrimAndWheels)
COL_TIRE = 0x15171C
COL_WELL = 0x0B0D10
COL_RIM = 0xC6CDD8
COL_RIM_BARREL = 0x262A32
COL_GLASS = 0x162436
COL_BUMPER = 0x252A33
COL_GRILLE = 0x171A20
COL_TRIM_DARK = 0x1D2128
COL_BED_LINER = 0x1B1E23
COL_ENGINE = 0x22262D
COL_ENGINE_TOP = 0x484F5A
COL_PLATE = 0xE6E0CE
COL_CHROME = 0xDFE5EE
COL_HEADLIGHT = 0xFFEFA8
COL_TAILLIGHT = 0xE6141A
COL_TAILLIGHT_DARK = 0x7A1014
COL_AMBER = 0xFF941A


# ---------------------------------------------------------------------------
# Color, Swatch Images & Material Helpers
# ---------------------------------------------------------------------------
def srgb_ch_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(h: int) -> tuple[float, float, float, float]:
    r = ((h >> 16) & 0xFF) / 255.0
    g = ((h >> 8) & 0xFF) / 255.0
    b = (h & 0xFF) / 255.0
    return (srgb_ch_to_linear(r), srgb_ch_to_linear(g), srgb_ch_to_linear(b), 1.0)


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_swatch_images() -> tuple[bpy.types.Image, bpy.types.Image]:
    """Create tiny packed 128x64 emissive + ORM swatch atlases (Blender bottom-up rows)."""
    cols, rows, cell = 4, 2, 32
    w, h = cols * cell, rows * cell

    emit_arr = np.zeros((h, w, 4), dtype=np.float32)
    emit_arr[..., 3] = 1.0
    orm_arr = np.zeros((h, w, 4), dtype=np.float32)
    orm_arr[..., 0] = 1.0  # AO = 1.0
    orm_arr[..., 3] = 1.0

    def fill(sw: tuple[int, int], emit_rgb: tuple[float, float, float], rough: float, metal: float) -> None:
        cx, cy = sw
        x0, x1 = cx * cell, (cx + 1) * cell
        y0, y1 = cy * cell, (cy + 1) * cell
        emit_arr[y0:y1, x0:x1, :3] = emit_rgb
        orm_arr[y0:y1, x0:x1, 1] = rough
        orm_arr[y0:y1, x0:x1, 2] = metal

    # Non-emissive PBR swatches
    fill(SWATCH_TIRE, (0.0, 0.0, 0.0), rough=0.88, metal=0.04)
    fill(SWATCH_RIM, (0.0, 0.0, 0.0), rough=0.22, metal=0.88)
    fill(SWATCH_GLASS, (0.0, 0.0, 0.0), rough=0.08, metal=0.72)
    fill(SWATCH_TRIM, (0.0, 0.0, 0.0), rough=0.52, metal=0.18)
    fill(SWATCH_CHROME, (0.0, 0.0, 0.0), rough=0.15, metal=0.95)
    # Emissive light swatches (linear sRGB)
    fill(SWATCH_HEADLIGHT, (1.0, 0.84, 0.46), rough=0.14, metal=0.02)
    fill(SWATCH_TAILLIGHT, (1.0, 0.025, 0.025), rough=0.16, metal=0.02)
    fill(SWATCH_AMBER, (1.0, 0.36, 0.02), rough=0.18, metal=0.02)

    emit_img = bpy.data.images.new("CivTrimEmissive", width=w, height=h, alpha=False)
    emit_img.colorspace_settings.name = "sRGB"
    emit_img.pixels.foreach_set(emit_arr.ravel())
    emit_img.pack()

    orm_img = bpy.data.images.new("CivTrimORM", width=w, height=h, alpha=False)
    orm_img.colorspace_settings.name = "Non-Color"
    orm_img.pixels.foreach_set(orm_arr.ravel())
    orm_img.pack()
    return emit_img, orm_img


def make_materials() -> dict[str, bpy.types.Material]:
    emit_img, orm_img = make_swatch_images()

    # Neutral light-grey/white matte-satin automotive paint for clean per-car tinting in Three.js
    m_body = bpy.data.materials.new("BodyPaintMat")
    m_body.use_nodes = True
    bsdf = m_body.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.88, 0.88, 0.89, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.28
    bsdf.inputs["Roughness"].default_value = 0.34

    # Single vertex-colored trim/wheels/glass/lights material with tiny ORM + Emissive atlases
    m_trim = bpy.data.materials.new("TrimAndWheelsMat")
    m_trim.use_nodes = True
    nt = m_trim.node_tree
    tbsdf = nt.nodes.get("Principled BSDF")
    tbsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)

    vcol = nt.nodes.new("ShaderNodeVertexColor")
    vcol.layer_name = "Col"
    nt.links.new(vcol.outputs["Color"], tbsdf.inputs["Base Color"])

    orm_tex = nt.nodes.new("ShaderNodeTexImage")
    orm_tex.image = orm_img
    orm_tex.interpolation = "Closest"
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(orm_tex.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], tbsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], tbsdf.inputs["Metallic"])

    emit_tex = nt.nodes.new("ShaderNodeTexImage")
    emit_tex.image = emit_img
    emit_tex.interpolation = "Closest"
    nt.links.new(emit_tex.outputs["Color"], tbsdf.inputs["Emission Color"])
    tbsdf.inputs["Emission Strength"].default_value = 3.2

    return {"body": m_body, "trim": m_trim}


# ---------------------------------------------------------------------------
# Mesh & BMesh Geometry Helpers
# ---------------------------------------------------------------------------
def add_empty(name: str, loc=(0.0, 0.0, 0.0)) -> bpy.types.Object:
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_type = "PLAIN_AXES"
    obj.location = loc
    bpy.context.collection.objects.link(obj)
    return obj


def ensure_uv_name(obj: bpy.types.Object) -> None:
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    else:
        mesh.uv_layers[0].name = "UVMap"


def set_swatch_and_vc(obj: bpy.types.Object, swatch: tuple[int, int], color_hex: int) -> None:
    ensure_uv_name(obj)
    mesh = obj.data
    uv_layer = mesh.uv_layers[0]
    cx, cy = swatch
    u_c = (cx + 0.5) / 4.0
    v_c = (cy + 0.5) / 2.0
    n_loops = len(mesh.loops)
    uv_layer.data.foreach_set("uv", np.tile(np.array([u_c, v_c], dtype=np.float32), n_loops))

    if "Col" in mesh.color_attributes:
        attr = mesh.color_attributes["Col"]
    else:
        attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    col = hex_to_linear(color_hex)
    attr.data.foreach_set("color", np.tile(np.array(col, dtype=np.float32), n_loops))
    mesh.color_attributes.active = attr
    mesh.color_attributes.active_color = attr


def apply_sharp_split_and_smooth(obj: bpy.types.Object, angle_deg: float = 42.0) -> None:
    """Split creases sharper than angle_deg so flat panels stay crisp while bevels shade smooth."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    thresh = math.radians(angle_deg)
    sharp_edges = [
        e for e in bm.edges
        if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > thresh
    ]
    if sharp_edges:
        bmesh.ops.split_edges(bm, edges=sharp_edges)
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def finish_mesh(
    bm: bmesh.types.BMesh,
    name: str,
    mat: bpy.types.Material,
    parent: bpy.types.Object | None = None,
    loc=(0.0, 0.0, 0.0),
    rot=(0.0, 0.0, 0.0),
    bevel: float = 0.0,
    bevel_segs: int = 1,
    bevel_angle_deg: float = 28.0,
    sharp_deg: float = 42.0,
    swatch: tuple[int, int] | None = None,
    color_hex: int | None = None,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel > 0.0:
        b_thresh = math.radians(bevel_angle_deg)
        edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > b_thresh]
        if edges:
            bmesh.ops.bevel(
                bm,
                geom=edges,
                offset=bevel,
                offset_type="OFFSET",
                segments=bevel_segs,
                profile=0.5,
                affect="EDGES",
                clamp_overlap=True,
            )
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    apply_sharp_split_and_smooth(obj, angle_deg=sharp_deg)
    if swatch is not None and color_hex is not None:
        ensure_uv_name(obj)
        set_swatch_and_vc(obj, swatch, color_hex)
    if parent is not None:
        obj.parent = parent
    return obj


def make_box(
    name: str,
    loc: tuple[float, float, float],
    size: tuple[float, float, float],
    mat: bpy.types.Material,
    parent: bpy.types.Object | None = None,
    rot=(0.0, 0.0, 0.0),
    bevel: float = 0.0,
    bevel_segs: int = 1,
    sharp_deg: float = 42.0,
    swatch: tuple[int, int] | None = None,
    color_hex: int | None = None,
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    return finish_mesh(
        bm, name, mat, parent, loc=loc, rot=rot,
        bevel=bevel, bevel_segs=bevel_segs, sharp_deg=sharp_deg,
        swatch=swatch, color_hex=color_hex,
    )


def make_cyl(
    name: str,
    loc: tuple[float, float, float],
    radius: float,
    depth: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object | None = None,
    rot=(0.0, 0.0, 0.0),
    segs: int = 16,
    bevel: float = 0.0,
    sharp_deg: float = 55.0,
    swatch: tuple[int, int] | None = None,
    color_hex: int | None = None,
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=segs,
        radius1=radius, radius2=radius, depth=depth,
    )
    return finish_mesh(
        bm, name, mat, parent, loc=loc, rot=rot,
        bevel=bevel, bevel_segs=1, sharp_deg=sharp_deg,
        swatch=swatch, color_hex=color_hex,
    )


def make_extruded_yz(
    name: str,
    profile_yz: list[tuple[float, float]],
    half_width: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object | None = None,
    top_taper_x: float = 1.0,
    top_z_threshold: float = 999.0,
    bottom_taper_x: float = 1.0,
    bottom_z_threshold: float = -999.0,
    bevel: float = 0.045,
    bevel_segs: int = 1,
    sharp_deg: float = 40.0,
    swatch: tuple[int, int] | None = None,
    color_hex: int | None = None,
    center_x: float = 0.0,
) -> bpy.types.Object:
    """Extrude a closed 2D (y, z) side silhouette cleanly across X with optional tumblehome taper."""
    bm = bmesh.new()
    left_verts = []
    right_verts = []
    for y, z in profile_yz:
        scale_x = 1.0
        if z > top_z_threshold:
            scale_x *= top_taper_x
        if z < bottom_z_threshold:
            scale_x *= bottom_taper_x
        hw = half_width * scale_x
        left_verts.append(bm.verts.new((center_x - hw, y, z)))
        right_verts.append(bm.verts.new((center_x + hw, y, z)))

    bm.faces.new(list(reversed(left_verts)))
    bm.faces.new(right_verts)
    n = len(profile_yz)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((left_verts[i], right_verts[i], right_verts[j], left_verts[j]))

    return finish_mesh(
        bm, name, mat, parent,
        bevel=bevel, bevel_segs=bevel_segs, bevel_angle_deg=24.0, sharp_deg=sharp_deg,
        swatch=swatch, color_hex=color_hex,
    )


def make_arch_flare(
    name: str,
    side_sgn: float,
    x_inner: float,
    y_center: float,
    z_center: float,
    r_inner: float,
    r_outer: float,
    thickness_x: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
    segs: int = 9,
    ang_start: float = -math.radians(96),
    ang_end: float = math.radians(96),
    swatch: tuple[int, int] | None = None,
    color_hex: int | None = None,
) -> bpy.types.Object:
    """Build a crisp rounded wheel-arch fender flare lip hugging the wheel cutout."""
    bm = bmesh.new()
    rings = []
    for i in range(segs + 1):
        t = i / segs
        ang = ang_start + t * (ang_end - ang_start)
        cy, cz = math.sin(ang), math.cos(ang)
        yi, zi = y_center + cy * r_inner, z_center + cz * r_inner
        yo, zo = y_center + cy * r_outer, z_center + cz * r_outer
        x0 = side_sgn * x_inner
        x1 = side_sgn * (x_inner + thickness_x)
        x_lip = side_sgn * (x_inner + thickness_x * 0.78)
        rings.append([
            bm.verts.new((x0, yi, zi)),
            bm.verts.new((x0, yo, zo)),
            bm.verts.new((x_lip, yo, zo)),
            bm.verts.new((x1, yi + (yo - yi) * 0.25, zi + (zo - zi) * 0.25)),
        ])
    for i in range(segs):
        a, b = rings[i], rings[i + 1]
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new((a[k], a[kn], b[kn], b[k]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    return finish_mesh(bm, name, mat, parent, sharp_deg=72.0, swatch=swatch, color_hex=color_hex)


def make_loft_prism(
    name: str,
    y_bot_f: float, y_bot_r: float, z_bot: float, hw_bot: float,
    y_top_f: float, y_top_r: float, z_top: float, hw_top: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
    bevel: float = 0.055,
    bevel_segs: int = 1,
    sharp_deg: float = 38.0,
    swatch: tuple[int, int] | None = None,
    color_hex: int | None = None,
    nose_taper: float = 1.0,
    tail_taper: float = 1.0,
    roof_crown: float = 0.0,
) -> bpy.types.Object:
    """Build a tapered stylized car cabin/greenhouse loft with optional crown & planform taper."""
    bm = bmesh.new()
    b0 = bm.verts.new((-hw_bot * nose_taper, y_bot_f, z_bot))
    b1 = bm.verts.new((hw_bot * nose_taper, y_bot_f, z_bot))
    b2 = bm.verts.new((hw_bot * tail_taper, y_bot_r, z_bot))
    b3 = bm.verts.new((-hw_bot * tail_taper, y_bot_r, z_bot))

    t0 = bm.verts.new((-hw_top * nose_taper, y_top_f, z_top))
    t1 = bm.verts.new((hw_top * nose_taper, y_top_f, z_top))
    t2 = bm.verts.new((hw_top * tail_taper, y_top_r, z_top))
    t3 = bm.verts.new((-hw_top * tail_taper, y_top_r, z_top))

    bm.faces.new((b0, b3, b2, b1))  # bottom
    bm.faces.new((b0, b1, t1, t0))  # front windshield slope
    bm.faces.new((b1, b2, t2, t1))  # right side
    bm.faces.new((b2, b3, t3, t2))  # rear glass slope
    bm.faces.new((b3, b0, t0, t3))  # left side
    if roof_crown > 0.001:
        yc = 0.5 * (y_top_f + y_top_r)
        r0 = bm.verts.new((-hw_top * 0.48 * nose_taper, y_top_f - 0.08, z_top + roof_crown))
        r1 = bm.verts.new((hw_top * 0.48 * nose_taper, y_top_f - 0.08, z_top + roof_crown))
        r2 = bm.verts.new((hw_top * 0.48 * tail_taper, y_top_r + 0.08, z_top + roof_crown))
        r3 = bm.verts.new((-hw_top * 0.48 * tail_taper, y_top_r + 0.08, z_top + roof_crown))
        bm.faces.new((t0, t1, r1, r0))
        bm.faces.new((t1, t2, r2, r1))
        bm.faces.new((t2, t3, r3, r2))
        bm.faces.new((t3, t0, r0, r3))
        bm.faces.new((r0, r1, r2, r3))
        _ = yc
    else:
        bm.faces.new((t0, t1, t2, t3))
    return finish_mesh(
        bm, name, mat, parent,
        bevel=bevel, bevel_segs=bevel_segs, bevel_angle_deg=24.0, sharp_deg=sharp_deg,
        swatch=swatch, color_hex=color_hex,
    )


def make_quad_pane(
    name: str,
    corners: list[tuple[float, float, float]],
    thickness: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
    swatch: tuple[int, int],
    color_hex: int,
) -> bpy.types.Object:
    """Create a thick flush glass or trim pane from 4 CCW outward-facing corner coords."""
    bm = bmesh.new()
    vs = [bm.verts.new(c) for c in corners]
    f = bm.faces.new(vs)
    f.normal_update()
    nrm = f.normal.copy()
    back_vs = [bm.verts.new(v.co - nrm * thickness) for v in vs]
    bm.faces.new(list(reversed(back_vs)))
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((vs[i], back_vs[i], back_vs[j], vs[j]))
    return finish_mesh(bm, name, mat, parent, sharp_deg=35.0, swatch=swatch, color_hex=color_hex)


def add_wheel_arch_points(pts: list[tuple[float, float]], yc: float, zc: float, r: float, z_floor: float, segs: int = 7, fwd_to_back: bool = True) -> None:
    """Append wheel arch cutout arc points along bottom rocker (left-to-right or right-to-left)."""
    # Bottom angle where circle crosses z_floor
    dz = max(-r * 0.95, min(r * 0.95, z_floor - zc))
    ang_half = math.acos(dz / r)  # from +Z top down to floor crossing
    angs = (
        [ang_half - (2.0 * ang_half) * i / segs for i in range(segs + 1)]
        if fwd_to_back
        else [-ang_half + (2.0 * ang_half) * i / segs for i in range(segs + 1)]
    )
    for a in angs:
        pts.append((yc + math.sin(a) * r, zc + math.cos(a) * r))


def build_stylized_wheel(
    prefix: str,
    x: float,
    y: float,
    radius: float,
    width: float,
    m_trim: bpy.types.Material,
    parent: bpy.types.Object,
    trim_list: list[bpy.types.Object],
    segs: int = 12,
) -> None:
    """Chunky beveled tire + recessed dark barrel + 5-spoke alloy rim + lug hub cap."""
    sgn = 1.0 if x >= 0.0 else -1.0
    zc = radius  # strictly grounded at Z = 0.0!
    rot_wheel = (0.0, math.pi / 2.0, 0.0)

    # Tire profile: full 1.00 * radius tread, 5-pt smooth rounded shoulder -> lean & meaty!
    bm = bmesh.new()
    hw = width * 0.5
    r_bead = radius * 0.60
    r_mid = r_bead + (radius - r_bead) * 0.52
    profile = [
        (-hw * 0.88, r_bead),
        (-hw, r_mid),
        (-hw * 0.72, radius),
        (hw * 0.72, radius),
        (hw, r_mid),
        (hw * 0.88, r_bead),
    ]
    rings = []
    for i in range(segs):
        ang = (2.0 * math.pi * i) / segs
        ca, sa = math.cos(ang), math.sin(ang)
        rings.append([bm.verts.new((px, ca * pr, sa * pr)) for px, pr in profile])
    np_len = len(profile)
    for i in range(segs):
        a, b = rings[i], rings[(i + 1) % segs]
        for k in range(np_len):
            kn = (k + 1) % np_len
            bm.faces.new((a[k], a[kn], b[kn], b[k]))
    tire = finish_mesh(bm, f"{prefix}_Tire", m_trim, parent, loc=(x, y, zc), sharp_deg=82.0, swatch=SWATCH_TIRE, color_hex=COL_TIRE)
    trim_list.append(tire)

    # Dark inner wheel barrel backing
    barrel = make_cyl(
        f"{prefix}_Barrel", (x, y, zc), radius * 0.60, width * 0.74,
        m_trim, parent, rot=rot_wheel, segs=8, sharp_deg=75.0,
        swatch=SWATCH_TRIM, color_hex=COL_RIM_BARREL,
    )
    trim_list.append(barrel)

    # Alloy outer rim lip ring
    outer_x = x + sgn * (hw * 0.74)
    bm_lip = bmesh.new()
    r_in, r_out = radius * 0.50, radius * 0.62
    lip_w = width * 0.13
    l_prof = [(-lip_w, r_in), (-lip_w, r_out), (lip_w, r_out), (lip_w, r_in)]
    l_rings = []
    lip_segs = max(10, segs - 2)
    for i in range(lip_segs):
        ang = (2.0 * math.pi * i) / lip_segs
        ca, sa = math.cos(ang), math.sin(ang)
        l_rings.append([bm_lip.verts.new((px, ca * pr, sa * pr)) for px, pr in l_prof])
    for i in range(lip_segs):
        a, b = l_rings[i], l_rings[(i + 1) % lip_segs]
        for k in range(4):
            kn = (k + 1) % 4
            bm_lip.faces.new((a[k], a[kn], b[kn], b[k]))
    trim_list.append(finish_mesh(bm_lip, f"{prefix}_Lip", m_trim, parent, loc=(outer_x, y, zc), sharp_deg=80.0, swatch=SWATCH_RIM, color_hex=COL_RIM))

    # 5 chunky alloy spokes (sharp-clean low-tri!)
    spoke_x = x + sgn * (hw * 0.70)
    spoke_len = radius * 0.44
    for s in range(5):
        ang = (2.0 * math.pi * s) / 5.0 + 0.18
        sy = y + math.sin(ang) * (radius * 0.29)
        sz = zc + math.cos(ang) * (radius * 0.29)
        spoke = make_box(
            f"{prefix}_Spoke{s}", (spoke_x, sy, sz), (width * 0.13, radius * 0.135, spoke_len),
            m_trim, parent, rot=(-ang, 0.0, 0.0), bevel=0.0, sharp_deg=95.0,
            swatch=SWATCH_RIM, color_hex=COL_RIM,
        )
        trim_list.append(spoke)

    # Center alloy hub cap
    hub = make_cyl(
        f"{prefix}_Hub", (x + sgn * (hw * 0.76), y, zc), radius * 0.17, width * 0.16,
        m_trim, parent, rot=rot_wheel, segs=6, bevel=0.0, sharp_deg=78.0,
        swatch=SWATCH_CHROME, color_hex=COL_CHROME,
    )
    trim_list.append(hub)


def add_mirror(
    prefix: str, side_sgn: float, x_body: float, y: float, z: float,
    m_trim: bpy.types.Material, parent: bpy.types.Object, trim_list: list[bpy.types.Object],
) -> None:
    stalk = make_box(
        f"{prefix}_MirrorStalk", (side_sgn * (x_body + 0.055), y, z - 0.02),
        (0.11, 0.06, 0.045), m_trim, parent, rot=(0.0, -side_sgn * 0.25, 0.0),
        swatch=SWATCH_TRIM, color_hex=COL_TRIM_DARK,
    )
    head = make_box(
        f"{prefix}_MirrorHead", (side_sgn * (x_body + 0.125), y - 0.025, z + 0.015),
        (0.125, 0.115, 0.095), m_trim, parent, rot=(0.0, 0.0, side_sgn * 0.12),
        bevel=0.022, sharp_deg=46.0, swatch=SWATCH_TRIM, color_hex=COL_TRIM_DARK,
    )
    trim_list.extend([stalk, head])


def add_engine_bay(
    prefix: str, y_center: float, length: float, width: float, z_floor: float,
    m_trim: bpy.types.Material, parent: bpy.types.Object, trim_list: list[bpy.types.Object],
) -> None:
    """Compact dark engine bay relief revealed when BreakawayHood pops off on impact!"""
    trim_list.append(make_box(
        f"{prefix}_BayBase", (0.0, y_center, z_floor), (width, length, 0.14),
        m_trim, parent, swatch=SWATCH_TRIM, color_hex=COL_WELL,
    ))
    trim_list.append(make_box(
        f"{prefix}_EngineBlock", (0.0, y_center - 0.04, z_floor + 0.10), (width * 0.44, length * 0.50, 0.11),
        m_trim, parent, bevel=0.02, swatch=SWATCH_TRIM, color_hex=COL_ENGINE_TOP,
    ))
    trim_list.append(make_box(
        f"{prefix}_RadCore", (0.0, y_center + length * 0.40, z_floor + 0.08), (width * 0.72, 0.09, 0.10),
        m_trim, parent, swatch=SWATCH_TRIM, color_hex=COL_ENGINE,
    ))


def build_hood_panel(
    name: str,
    y_back: float, y_front: float,
    z_back: float, z_front: float,
    w_back: float, w_front: float,
    thickness: float,
    crown: float,
    m_body: bpy.types.Material,
    parent: bpy.types.Object,
) -> bpy.types.Object:
    """Build a beveled crowned hood panel whose local origin sits at its exact geometric center."""
    length = y_front - y_back
    yc = 0.5 * (y_back + y_front)
    zc = 0.5 * (z_back + z_front)
    pitch = math.atan2(z_front - z_back, length)
    bm = bmesh.new()
    hl = length * 0.5
    ht = thickness * 0.5
    hwb = w_back * 0.5
    hwf = w_front * 0.5

    # Tapered rounded hood slab with subtle central sculpted power crown
    b_l_bk = bm.verts.new((-hwb, -hl, -ht))
    b_r_bk = bm.verts.new((hwb, -hl, -ht))
    b_r_fr = bm.verts.new((hwf, hl, -ht))
    b_l_fr = bm.verts.new((-hwf, hl, -ht))

    t_l_bk = bm.verts.new((-hwb * 0.98, -hl, ht))
    t_c_bk = bm.verts.new((0.0, -hl, ht + crown))
    t_r_bk = bm.verts.new((hwb * 0.98, -hl, ht))
    t_r_fr = bm.verts.new((hwf * 0.96, hl, ht - 0.01))
    t_c_fr = bm.verts.new((0.0, hl, ht + crown * 0.72 - 0.01))
    t_l_fr = bm.verts.new((-hwf * 0.96, hl, ht - 0.01))

    # Bottom + perimeter + crowned top deck
    bm.faces.new((b_l_bk, b_l_fr, b_r_fr, b_r_bk))
    bm.faces.new((b_l_bk, b_r_bk, t_c_bk, t_l_bk))
    bm.faces.new((b_r_bk, t_r_bk, t_c_bk))
    bm.faces.new((b_r_bk, b_r_fr, t_r_fr, t_r_bk))
    bm.faces.new((b_r_fr, b_l_fr, t_c_fr, t_r_fr))
    bm.faces.new((b_l_fr, t_l_fr, t_c_fr))
    bm.faces.new((b_l_fr, b_l_bk, t_l_bk, t_l_fr))
    bm.faces.new((t_l_bk, t_c_bk, t_c_fr, t_l_fr))
    bm.faces.new((t_c_bk, t_r_bk, t_r_fr, t_c_fr))

    return finish_mesh(
        bm, name, m_body, parent,
        loc=(0.0, yc, zc), rot=(pitch, 0.0, 0.0),
        bevel=0.022, bevel_segs=1, bevel_angle_deg=26.0, sharp_deg=44.0,
    )


def join_parts(objs: list[bpy.types.Object], name: str, parent: bpy.types.Object, is_trim: bool) -> bpy.types.Object:
    for o in objs:
        if is_trim:
            ensure_uv_name(o)
            if "Col" not in o.data.color_attributes:
                set_swatch_and_vc(o, SWATCH_TRIM, COL_BUMPER)
        elif o.data.uv_layers:
            # Drop unused UV layers on solid untextured BodyPaint to keep GLB ultra-lean
            while o.data.uv_layers:
                o.data.uv_layers.remove(o.data.uv_layers[0])
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    joined.data.name = f"{name}Mesh"
    # Pin joined BodyPaint / TrimAndWheels origin cleanly at parent origin (0,0,0)
    prev_cursor = bpy.context.scene.cursor.location.copy()
    bpy.context.scene.cursor.location = (0.0, 0.0, 0.0)
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
    bpy.context.scene.cursor.location = prev_cursor
    joined.parent = parent
    bpy.ops.object.select_all(action="DESELECT")
    return joined


def ground_vehicle_strictly(root: bpy.types.Object) -> tuple[float, float, float, float, float, float]:
    """Shift children so vehicle sits centered in X/Y and strictly grounded at Z = 0.0."""
    bpy.context.view_layer.update()
    xs, ys, zs = [], [], []
    for c in root.children:
        if c.type != "MESH":
            continue
        for corner in c.bound_box:
            wc = c.matrix_world @ mathutils.Vector(corner)
            xs.append(wc.x)
            ys.append(wc.y)
            zs.append(wc.z)
    dx = -0.5 * (min(xs) + max(xs))
    dy = -0.5 * (min(ys) + max(ys))
    dz = -min(zs)
    for c in root.children:
        c.location.x += dx
        c.location.y += dy
        c.location.z += dz
    bpy.context.view_layer.update()
    return (min(xs) + dx, max(xs) + dx, min(ys) + dy, max(ys) + dy, min(zs) + dz, max(zs) + dz)


# ---------------------------------------------------------------------------
# 1. CivHatchback (~1.85m W x 1.48m H x 3.90m L) — chunky rounded 90s hatch
# ---------------------------------------------------------------------------
def build_hatchback(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    root = add_empty("CivHatchback")
    m_body, m_trim = mats["body"], mats["trim"]
    body_parts: list[bpy.types.Object] = []
    trim_parts: list[bpy.types.Object] = []

    hw = 0.86
    yf, yr = 1.16, -1.20
    wr, ww = 0.33, 0.24
    arch_r = 0.385
    z_floor = 0.26

    # Side silhouette with clean curved wheel arches + slight nose drop (recessed under hood!)
    prof: list[tuple[float, float]] = [(-1.82, 0.30)]
    add_wheel_arch_points(prof, yr, wr, arch_r, z_floor, segs=6, fwd_to_back=False)
    add_wheel_arch_points(prof, yf, wr, arch_r, z_floor, segs=6, fwd_to_back=False)
    prof.extend([
        (1.82, 0.30),
        (1.84, 0.56),
        (1.76, 0.77),
        (1.66, 0.78),  # front hood pocket step-down
        (0.66, 0.86),  # rear hood pocket base
        (0.62, 0.93),  # cowl top
        (-1.68, 0.97), # beltline
        (-1.80, 0.82),
        (-1.84, 0.56),
    ])
    body_parts.append(make_extruded_yz(
        "Hatch_LowerBody", prof, hw, m_body, root,
        top_taper_x=0.95, top_z_threshold=0.80,
        bottom_taper_x=0.97, bottom_z_threshold=0.35,
        bevel=0.048, bevel_segs=1, sharp_deg=42.0,
    ))

    # Front fender side shoulders flush with BreakawayHood & lower body
    for sgn in (-1.0, 1.0):
        body_parts.append(make_box(
            f"Hatch_FenderWall_{sgn}", (sgn * 0.77, 1.21, 0.785), (0.145, 1.04, 0.13),
            m_body, root, rot=(-0.09, 0.0, 0.0), bevel=0.024, sharp_deg=42.0,
        ))
        # Sculpted rounded fender arch flares -> total body width ~1.85m!
        for wy in (yf, yr):
            body_parts.append(make_arch_flare(
                f"Hatch_Flare_{sgn}_{wy}", sgn, hw - 0.02, wy, wr, 0.37, 0.455, 0.085,
                m_body, root, segs=7,
            ))
            # Dark recessed wheel-well backing cylinder
            trim_parts.append(make_cyl(
                f"Hatch_Well_{sgn}_{wy}", (sgn * (hw - 0.19), wy, wr + 0.04), 0.37, 0.28,
                m_trim, root, rot=(0.0, math.pi / 2.0, 0.0), segs=8, sharp_deg=78.0,
                swatch=SWATCH_TRIM, color_hex=COL_WELL,
            ))

    # Rounded chunky 90s hatchback cabin greenhouse (tumblehome + slight roof crown)
    body_parts.append(make_loft_prism(
        "Hatch_Cabin",
        y_bot_f=0.68, y_bot_r=-1.72, z_bot=0.91, hw_bot=0.81,
        y_top_f=0.08, y_top_r=-1.36, z_top=1.44, hw_top=0.65,
        mat=m_body, parent=root, bevel=0.052, bevel_segs=1, sharp_deg=38.0,
        nose_taper=0.98, tail_taper=0.97, roof_crown=0.04,
    ))
    # Rear hatch lip spoiler
    body_parts.append(make_box(
        "Hatch_Spoiler", (0.0, -1.46, 1.445), (1.28, 0.24, 0.055),
        m_body, root, rot=(0.14, 0.0, 0.0), bevel=0.018, sharp_deg=42.0,
    ))

    # BreakawayHood centered cleanly at its geometric center (flush edge-to-edge!)
    hood = build_hood_panel(
        "CivHatchback_BreakawayHood",
        y_back=0.68, y_front=1.74, z_back=0.905, z_front=0.795,
        w_back=1.46, w_front=1.39, thickness=0.062, crown=0.025,
        m_body=m_body, parent=root,
    )
    add_engine_bay("Hatch", 1.22, 0.88, 1.28, 0.63, m_trim, root, trim_parts)

    # Flush glossy dark glass panes tightly tucked inside painted A/B/C pillars
    trim_parts.append(make_quad_pane(
        "Hatch_Windshield",
        [(-0.67, 0.64, 0.99), (0.67, 0.64, 0.99), (0.56, 0.14, 1.40), (-0.56, 0.14, 1.40)],
        0.055, m_trim, root, SWATCH_GLASS, COL_GLASS,
    ))
    trim_parts.append(make_quad_pane(
        "Hatch_RearGlass",
        [(0.64, -1.69, 1.03), (-0.64, -1.69, 1.03), (-0.54, -1.41, 1.38), (0.54, -1.41, 1.38)],
        0.055, m_trim, root, SWATCH_GLASS, COL_GLASS,
    ))
    for sgn in (-1.0, 1.0):
        # Front door window + rear quarter hatch window (strictly following cabin tumblehome!)
        trim_parts.append(make_quad_pane(
            f"Hatch_WinF_{sgn}",
            [
                (sgn * 0.775, 0.48, 0.99), (sgn * 0.775, -0.34, 1.00),
                (sgn * 0.648, -0.32, 1.35), (sgn * 0.648, 0.08, 1.35),
            ] if sgn > 0 else [
                (sgn * 0.775, -0.34, 1.00), (sgn * 0.775, 0.48, 0.99),
                (sgn * 0.648, 0.08, 1.35), (sgn * 0.648, -0.32, 1.35),
            ],
            0.05, m_trim, root, SWATCH_GLASS, COL_GLASS,
        ))
        trim_parts.append(make_quad_pane(
            f"Hatch_WinR_{sgn}",
            [
                (sgn * 0.775, -0.46, 1.00), (sgn * 0.768, -1.48, 1.02),
                (sgn * 0.642, -1.26, 1.35), (sgn * 0.648, -0.44, 1.35),
            ] if sgn > 0 else [
                (sgn * 0.768, -1.48, 1.02), (sgn * 0.775, -0.46, 1.00),
                (sgn * 0.648, -0.44, 1.35), (sgn * 0.642, -1.26, 1.35),
            ],
            0.05, m_trim, root, SWATCH_GLASS, COL_GLASS,
        ))
        # Dark rocker skirt, flush chrome beltline trim, roof rack rails with feet, side rub strip, door handle & mirror
        trim_parts.append(make_box(
            f"Hatch_BeltChrome_{sgn}", (sgn * 0.775, -0.48, 0.942), (0.036, 1.92, 0.028),
            m_trim, root, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
        ))
        trim_parts.append(make_box(
            f"Hatch_RoofRail_{sgn}", (sgn * 0.50, -0.64, 1.468), (0.048, 1.24, 0.038),
            m_trim, root, bevel=0.008, swatch=SWATCH_TRIM, color_hex=COL_TRIM_DARK,
        ))
        for ry in (-0.12, -1.16):
            trim_parts.append(make_box(
                f"Hatch_RoofFoot_{sgn}_{ry}", (sgn * 0.50, ry, 1.445), (0.052, 0.10, 0.05),
                m_trim, root, swatch=SWATCH_TRIM, color_hex=COL_TRIM_DARK,
            ))
        trim_parts.append(make_box(
            f"Hatch_Rocker_{sgn}", (sgn * 0.855, -0.02, 0.31), (0.06, 1.56, 0.11),
            m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_BUMPER,
        ))
        trim_parts.append(make_box(
            f"Hatch_RubStrip_{sgn}", (sgn * 0.875, -0.02, 0.62), (0.032, 1.58, 0.052),
            m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_TRIM_DARK,
        ))
        trim_parts.append(make_box(
            f"Hatch_Handle_{sgn}", (sgn * 0.865, -0.18, 0.84), (0.04, 0.16, 0.042),
            m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_TRIM_DARK,
        ))
        add_mirror(f"Hatch_{sgn}", sgn, 0.79, 0.42, 0.99, m_trim, root, trim_parts)

    # Rounded bumpers, recessed front grille, headlights, amber corners, taillight bar & exhaust
    trim_parts.append(make_box(
        "Hatch_BumperF", (0.0, 1.855, 0.39), (1.78, 0.21, 0.24),
        m_trim, root, bevel=0.045, sharp_deg=44.0, swatch=SWATCH_TRIM, color_hex=COL_BUMPER,
    ))
    trim_parts.append(make_box(
        "Hatch_BumperR", (0.0, -1.855, 0.40), (1.78, 0.21, 0.25),
        m_trim, root, bevel=0.045, sharp_deg=44.0, swatch=SWATCH_TRIM, color_hex=COL_BUMPER,
    ))
    trim_parts.append(make_box(
        "Hatch_GrilleFrame", (0.0, 1.815, 0.65), (0.86, 0.08, 0.145),
        m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_GRILLE,
    ))
    trim_parts.append(make_box(
        "Hatch_GrilleSlat", (0.0, 1.845, 0.65), (0.80, 0.04, 0.025),
        m_trim, root, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
    ))
    trim_parts.append(make_box(
        "Hatch_PlateF", (0.0, 1.955, 0.38), (0.36, 0.03, 0.14),
        m_trim, root, swatch=SWATCH_TRIM, color_hex=COL_PLATE,
    ))
    trim_parts.append(make_box(
        "Hatch_PlateR", (0.0, -1.855, 0.68), (0.38, 0.04, 0.15),
        m_trim, root, swatch=SWATCH_TRIM, color_hex=COL_PLATE,
    ))
    trim_parts.append(make_cyl(
        "Hatch_Exhaust", (-0.54, -1.91, 0.26), 0.042, 0.22,
        m_trim, root, rot=(math.pi / 2.0, 0.0, 0.0), segs=8, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
    ))
    # Rear hatch dark trim bar + tucked CHMSL brake strip
    trim_parts.append(make_box(
        "Hatch_TailGarnish", (0.0, -1.835, 0.72), (1.12, 0.05, 0.19),
        m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_TAILLIGHT_DARK,
    ))
    trim_parts.append(make_box(
        "Hatch_CHMSL", (0.0, -1.55, 1.43), (0.42, 0.06, 0.038),
        m_trim, root, swatch=SWATCH_TAILLIGHT, color_hex=COL_TAILLIGHT,
    ))
    for sgn in (-1.0, 1.0):
        trim_parts.append(make_box(
            f"Hatch_Head_{sgn}", (sgn * 0.58, 1.805, 0.66), (0.32, 0.085, 0.135),
            m_trim, root, bevel=0.0, swatch=SWATCH_HEADLIGHT, color_hex=COL_HEADLIGHT,
        ))
        trim_parts.append(make_box(
            f"Hatch_BlinkF_{sgn}", (sgn * 0.79, 1.79, 0.66), (0.12, 0.085, 0.13),
            m_trim, root, bevel=0.0, swatch=SWATCH_AMBER, color_hex=COL_AMBER,
        ))
        trim_parts.append(make_box(
            f"Hatch_Tail_{sgn}", (sgn * 0.68, -1.83, 0.73), (0.32, 0.075, 0.175),
            m_trim, root, bevel=0.0, swatch=SWATCH_TAILLIGHT, color_hex=COL_TAILLIGHT,
        ))

    # 4 chunky stylized wheels (grounded at Z = 0.0)
    for sgn, sx in ((-1.0, -0.78), (1.0, 0.78)):
        for tag, wy in (("F", yf), ("R", yr)):
            build_stylized_wheel(f"Hatch_{tag}_{sgn}", sx, wy, wr, ww, m_trim, root, trim_parts, segs=12)

    join_parts(body_parts, "CivHatchback_BodyPaint", root, is_trim=False)
    join_parts(trim_parts, "CivHatchback_TrimAndWheels", root, is_trim=True)
    _ = hood
    return root


# ---------------------------------------------------------------------------
# 2. CivPickup (~1.98m W x 1.72m H x 4.60m L) — open cargo bed + tailgate + cab
# ---------------------------------------------------------------------------
def build_pickup(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    root = add_empty("CivPickup")
    m_body, m_trim = mats["body"], mats["trim"]
    body_parts: list[bpy.types.Object] = []
    trim_parts: list[bpy.types.Object] = []

    hw = 0.90
    yf, yr = 1.44, -1.36
    wr, ww = 0.39, 0.28
    arch_r = 0.455
    z_floor = 0.34

    # Front nose + cab lower chassis profile (up to rear of cab Y = -0.34)
    front_prof: list[tuple[float, float]] = [(-0.34, 0.34)]
    add_wheel_arch_points(front_prof, yf, wr, arch_r, z_floor, segs=6, fwd_to_back=False)
    front_prof.extend([
        (2.14, 0.36),
        (2.18, 0.66),
        (2.12, 1.03),
        (2.02, 1.04),  # recessed hood pocket
        (0.84, 1.09),
        (0.80, 1.16),  # cab cowl
        (-0.34, 1.17),
    ])
    body_parts.append(make_extruded_yz(
        "Pickup_FrontAndCabBase", front_prof, hw, m_body, root,
        top_taper_x=0.96, top_z_threshold=1.02,
        bevel=0.052, bevel_segs=1, sharp_deg=42.0,
    ))

    # Undercarriage dark frame rail connecting cab & open cargo bed cleanly
    trim_parts.append(make_box(
        "Pickup_FrameRail", (0.0, -0.10, 0.48), (1.36, 4.10, 0.22),
        m_trim, root, swatch=SWATCH_TRIM, color_hex=COL_WELL,
    ))

    # Front fender side shoulders flush with BreakawayHood & lower body
    for sgn in (-1.0, 1.0):
        body_parts.append(make_box(
            f"Pickup_FenderWall_{sgn}", (sgn * 0.81, 1.47, 1.045), (0.14, 1.24, 0.13),
            m_body, root, rot=(-0.05, 0.0, 0.0), bevel=0.024, sharp_deg=42.0,
        ))

    # Open hollow cargo bed side walls (extruded side profile with real rear wheel arch!)
    bed_prof: list[tuple[float, float]] = [(-2.14, 0.42)]
    add_wheel_arch_points(bed_prof, yr, wr, arch_r, 0.38, segs=6, fwd_to_back=False)
    bed_prof.extend([
        (-0.39, 0.38),
        (-0.39, 1.17),
        (-2.14, 1.16),
    ])
    for sgn in (-1.0, 1.0):
        body_parts.append(make_extruded_yz(
            f"Pickup_BedSide_{sgn}", bed_prof, 0.095, m_body, root,
            center_x=sgn * (hw - 0.095),
            bevel=0.032, bevel_segs=1, sharp_deg=40.0,
        ))
        # Dark matte bed rail cap along top edge of sidewall
        trim_parts.append(make_box(
            f"Pickup_RailCap_{sgn}", (sgn * (hw - 0.09), -1.26, 1.185), (0.19, 1.76, 0.045),
            m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_TRIM_DARK,
        ))
        # Inner wheel-well hump inside open cargo bed!
        trim_parts.append(make_box(
            f"Pickup_BedHump_{sgn}", (sgn * (hw - 0.30), yr, 0.80), (0.28, 0.82, 0.24),
            m_trim, root, bevel=0.03, swatch=SWATCH_TRIM, color_hex=COL_BED_LINER,
        ))

    # Cargo bed front bulkhead, hinged-look rear tailgate, and dark spray-in bedliner!
    body_parts.append(make_box(
        "Pickup_BedBulkhead", (0.0, -0.45, 0.89), (1.66, 0.13, 0.56),
        m_body, root, bevel=0.025, sharp_deg=42.0,
    ))
    body_parts.append(make_box(
        "Pickup_Tailgate", (0.0, -2.09, 0.89), (1.66, 0.12, 0.55),
        m_body, root, bevel=0.028, sharp_deg=42.0,
    ))
    trim_parts.append(make_box(
        "Pickup_TailgateCap", (0.0, -2.09, 1.18), (1.68, 0.14, 0.045),
        m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_TRIM_DARK,
    ))
    trim_parts.append(make_box(
        "Pickup_TailgateHandle", (0.0, -2.165, 1.03), (0.24, 0.04, 0.08),
        m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_TRIM_DARK,
    ))
    # Dark spray-in bedliner floor + inner tailgate + inner bulkhead
    trim_parts.append(make_box(
        "Pickup_BedFloor", (0.0, -1.27, 0.65), (1.58, 1.62, 0.08),
        m_trim, root, swatch=SWATCH_TRIM, color_hex=COL_BED_LINER,
    ))
    trim_parts.append(make_box(
        "Pickup_BedLinerTail", (0.0, -2.02, 0.90), (1.46, 0.04, 0.46),
        m_trim, root, swatch=SWATCH_TRIM, color_hex=COL_BED_LINER,
    ))
    trim_parts.append(make_box(
        "Pickup_BedLinerBulk", (0.0, -0.52, 0.90), (1.46, 0.04, 0.46),
        m_trim, root, swatch=SWATCH_TRIM, color_hex=COL_BED_LINER,
    ))

    # Sculpted boxy-rounded fender arch flares -> total body width ~1.98m!
    for sgn in (-1.0, 1.0):
        for wy in (yf, yr):
            body_parts.append(make_arch_flare(
                f"Pickup_Flare_{sgn}_{wy}", sgn, hw - 0.02, wy, wr, 0.44, 0.535, 0.11,
                m_body, root, segs=7,
            ))
            trim_parts.append(make_cyl(
                f"Pickup_Well_{sgn}_{wy}", (sgn * (hw - 0.21), wy, wr + 0.05), 0.44, 0.34,
                m_trim, root, rot=(0.0, math.pi / 2.0, 0.0), segs=8, sharp_deg=78.0,
                swatch=SWATCH_TRIM, color_hex=COL_WELL,
            ))

    # Upright boxy-rounded pickup cab greenhouse (peak roof Z = 1.72m exact!)
    body_parts.append(make_loft_prism(
        "Pickup_Cab",
        y_bot_f=0.86, y_bot_r=-0.38, z_bot=1.14, hw_bot=0.86,
        y_top_f=0.40, y_top_r=-0.31, z_top=1.68, hw_top=0.73,
        mat=m_body, parent=root, bevel=0.055, bevel_segs=1, sharp_deg=38.0,
        roof_crown=0.04,
    ))

    # BreakawayHood (broad beveled hood + subtle power bulge)
    build_hood_panel(
        "CivPickup_BreakawayHood",
        y_back=0.86, y_front=2.12, z_back=1.145, z_front=1.065,
        w_back=1.56, w_front=1.49, thickness=0.072, crown=0.036,
        m_body=m_body, parent=root,
    )
    add_engine_bay("Pickup", 1.48, 1.04, 1.38, 0.89, m_trim, root, trim_parts)

    # Flush glossy cab glass panes tightly tucked inside painted pillars
    trim_parts.append(make_quad_pane(
        "Pickup_Windshield",
        [(-0.73, 0.83, 1.21), (0.73, 0.83, 1.21), (0.63, 0.44, 1.64), (-0.63, 0.44, 1.64)],
        0.055, m_trim, root, SWATCH_GLASS, COL_GLASS,
    ))
    trim_parts.append(make_quad_pane(
        "Pickup_RearGlass",
        [(0.68, -0.37, 1.24), (-0.68, -0.37, 1.24), (-0.62, -0.32, 1.61), (0.62, -0.32, 1.61)],
        0.055, m_trim, root, SWATCH_GLASS, COL_GLASS,
    ))
    for sgn in (-1.0, 1.0):
        trim_parts.append(make_quad_pane(
            f"Pickup_SideWin_{sgn}",
            [
                (sgn * 0.825, 0.70, 1.22), (sgn * 0.825, -0.24, 1.22),
                (sgn * 0.718, -0.22, 1.60), (sgn * 0.718, 0.35, 1.60),
            ] if sgn > 0 else [
                (sgn * 0.825, -0.24, 1.22), (sgn * 0.825, 0.70, 1.22),
                (sgn * 0.718, 0.35, 1.60), (sgn * 0.718, -0.22, 1.60),
            ],
            0.05, m_trim, root, SWATCH_GLASS, COL_GLASS,
        ))
        # Side running board, door handle, compact tucked mirror
        trim_parts.append(make_box(
            f"Pickup_StepBar_{sgn}", (sgn * 0.90, 0.28, 0.36), (0.14, 1.26, 0.065),
            m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_BUMPER,
        ))
        trim_parts.append(make_box(
            f"Pickup_Handle_{sgn}", (sgn * 0.905, -0.06, 1.05), (0.045, 0.16, 0.045),
            m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_TRIM_DARK,
        ))
        add_mirror(f"Pickup_{sgn}", sgn, 0.83, 0.60, 1.24, m_trim, root, trim_parts)

    # Pickup chrome roll bar mounted cleanly onto bed rail caps (|X|=0.81, Z=1.185) + bed tie-downs
    for sgn in (-1.0, 1.0):
        rx = sgn * 0.81
        trim_parts.append(make_cyl(
            f"Pickup_RollBarPost_{sgn}", (rx, -0.58, 1.45), 0.038, 0.55,
            m_trim, root, segs=8, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
        ))
        trim_parts.append(make_box(
            f"Pickup_RollBarFoot_{sgn}", (rx, -0.58, 1.20), (0.11, 0.12, 0.04),
            m_trim, root, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
        ))
        trim_parts.append(make_box(
            f"Pickup_RollBarBrace_{sgn}", (rx, -0.96, 1.44), (0.052, 0.88, 0.052),
            m_trim, root, rot=(0.59, 0.0, 0.0), swatch=SWATCH_CHROME, color_hex=COL_CHROME,
        ))
        trim_parts.append(make_box(
            f"Pickup_RollBarBraceFoot_{sgn}", (rx, -1.32, 1.20), (0.11, 0.12, 0.04),
            m_trim, root, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
        ))
        for ty in (-0.82, -1.94):
            trim_parts.append(make_box(
                f"Pickup_TieDown_{sgn}_{ty}", (rx, ty, 1.215), (0.045, 0.11, 0.035),
                m_trim, root, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
            ))
    trim_parts.append(make_cyl(
        "Pickup_RollBarTop", (0.0, -0.58, 1.71), 0.040, 1.66,
        m_trim, root, rot=(0.0, math.pi / 2.0, 0.0), segs=8, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
    ))
    # Heavy bumpers, slatted chrome grille, warm headlights, amber markers, vertical taillights, cargo brake light
    trim_parts.append(make_box(
        "Pickup_BumperF", (0.0, 2.20, 0.50), (1.92, 0.22, 0.26),
        m_trim, root, bevel=0.045, sharp_deg=44.0, swatch=SWATCH_TRIM, color_hex=COL_BUMPER,
    ))
    trim_parts.append(make_box(
        "Pickup_SkidPlate", (0.0, 2.10, 0.32), (1.10, 0.26, 0.09),
        m_trim, root, rot=(0.32, 0.0, 0.0), swatch=SWATCH_RIM, color_hex=COL_RIM,
    ))
    trim_parts.append(make_box(
        "Pickup_BumperR", (0.0, -2.20, 0.50), (1.92, 0.22, 0.24),
        m_trim, root, bevel=0.04, sharp_deg=44.0, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
    ))
    trim_parts.append(make_box(
        "Pickup_Grille", (0.0, 2.15, 0.86), (0.98, 0.09, 0.24),
        m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_GRILLE,
    ))
    for gz in (0.81, 0.91):
        trim_parts.append(make_box(
            f"Pickup_GrilleBar_{gz}", (0.0, 2.185, gz), (0.92, 0.04, 0.032),
            m_trim, root, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
        ))
    trim_parts.append(make_box(
        "Pickup_PlateF", (0.0, 2.31, 0.49), (0.36, 0.03, 0.15),
        m_trim, root, swatch=SWATCH_TRIM, color_hex=COL_PLATE,
    ))
    trim_parts.append(make_box(
        "Pickup_PlateR", (0.0, -2.31, 0.49), (0.36, 0.03, 0.15),
        m_trim, root, swatch=SWATCH_TRIM, color_hex=COL_PLATE,
    ))
    trim_parts.append(make_box(
        "Pickup_CabCHMSL", (0.0, -0.33, 1.635), (0.34, 0.06, 0.04),
        m_trim, root, swatch=SWATCH_TAILLIGHT, color_hex=COL_TAILLIGHT,
    ))
    trim_parts.append(make_cyl(
        "Pickup_Exhaust", (0.64, -2.18, 0.34), 0.048, 0.26,
        m_trim, root, rot=(math.pi / 2.0, 0.0, 0.0), segs=8, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
    ))
    for sgn in (-1.0, 1.0):
        trim_parts.append(make_box(
            f"Pickup_Head_{sgn}", (sgn * 0.65, 2.14, 0.89), (0.32, 0.085, 0.155),
            m_trim, root, bevel=0.0, swatch=SWATCH_HEADLIGHT, color_hex=COL_HEADLIGHT,
        ))
        trim_parts.append(make_box(
            f"Pickup_BlinkF_{sgn}", (sgn * 0.65, 2.145, 0.74), (0.28, 0.08, 0.072),
            m_trim, root, bevel=0.0, swatch=SWATCH_AMBER, color_hex=COL_AMBER,
        ))
        trim_parts.append(make_box(
            f"Pickup_Tail_{sgn}", (sgn * 0.84, -2.145, 0.90), (0.14, 0.075, 0.36),
            m_trim, root, bevel=0.0, swatch=SWATCH_TAILLIGHT, color_hex=COL_TAILLIGHT,
        ))

    # 4 meaty off-road stylized wheels (grounded at Z = 0.0)
    for sgn, sx in ((-1.0, -0.83), (1.0, 0.83)):
        for tag, wy in (("F", yf), ("R", yr)):
            build_stylized_wheel(f"Pickup_{tag}_{sgn}", sx, wy, wr, ww, m_trim, root, trim_parts, segs=12)

    join_parts(body_parts, "CivPickup_BodyPaint", root, is_trim=False)
    join_parts(trim_parts, "CivPickup_TrimAndWheels", root, is_trim=True)
    return root


# ---------------------------------------------------------------------------
# 3. CivSedan (~1.90m W x 1.45m H x 4.40m L) — classic boxy 90s PNW commuter
# ---------------------------------------------------------------------------
def build_sedan(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    root = add_empty("CivSedan")
    m_body, m_trim = mats["body"], mats["trim"]
    body_parts: list[bpy.types.Object] = []
    trim_parts: list[bpy.types.Object] = []

    hw = 0.88
    yf, yr = 1.32, -1.28
    wr, ww = 0.34, 0.24
    arch_r = 0.40
    z_floor = 0.27

    prof: list[tuple[float, float]] = [(-2.06, 0.31)]
    add_wheel_arch_points(prof, yr, wr, arch_r, z_floor, segs=6, fwd_to_back=False)
    add_wheel_arch_points(prof, yf, wr, arch_r, z_floor, segs=6, fwd_to_back=False)
    prof.extend([
        (2.06, 0.30),
        (2.10, 0.56),
        (2.02, 0.78),
        (1.92, 0.79),  # hood pocket
        (0.84, 0.87),
        (0.80, 0.93),  # cowl
        (-1.22, 0.95), # deck base
        (-2.00, 0.91), # boxy 90s trunk
        (-2.08, 0.76),
        (-2.10, 0.56),
    ])
    body_parts.append(make_extruded_yz(
        "Sedan_LowerBody", prof, hw, m_body, root,
        top_taper_x=0.95, top_z_threshold=0.80,
        bottom_taper_x=0.97, bottom_z_threshold=0.35,
        bevel=0.048, bevel_segs=1, sharp_deg=42.0,
    ))

    # Front fender side shoulders flush with BreakawayHood & lower body
    for sgn in (-1.0, 1.0):
        body_parts.append(make_box(
            f"Sedan_FenderWall_{sgn}", (sgn * 0.79, 1.39, 0.795), (0.14, 1.16, 0.13),
            m_body, root, rot=(-0.08, 0.0, 0.0), bevel=0.024, sharp_deg=42.0,
        ))
        for wy in (yf, yr):
            body_parts.append(make_arch_flare(
                f"Sedan_Flare_{sgn}_{wy}", sgn, hw - 0.02, wy, wr, 0.385, 0.47, 0.09,
                m_body, root, segs=7,
            ))
            trim_parts.append(make_cyl(
                f"Sedan_Well_{sgn}_{wy}", (sgn * (hw - 0.20), wy, wr + 0.04), 0.385, 0.29,
                m_trim, root, rot=(0.0, math.pi / 2.0, 0.0), segs=8, sharp_deg=78.0,
                swatch=SWATCH_TRIM, color_hex=COL_WELL,
            ))

    # Classic boxy-rounded 3-box sedan cabin greenhouse (peak roof Z = 1.45m!)
    body_parts.append(make_loft_prism(
        "Sedan_Cabin",
        y_bot_f=0.84, y_bot_r=-1.24, z_bot=0.90, hw_bot=0.82,
        y_top_f=0.22, y_top_r=-0.72, z_top=1.41, hw_top=0.67,
        mat=m_body, parent=root, bevel=0.052, bevel_segs=1, sharp_deg=38.0,
        nose_taper=0.98, tail_taper=0.97, roof_crown=0.04,
    ))
    # Subtle trunk lip spoiler
    body_parts.append(make_box(
        "Sedan_TrunkLip", (0.0, -1.98, 0.945), (1.50, 0.14, 0.048),
        m_body, root, bevel=0.016, sharp_deg=42.0,
    ))

    # BreakawayHood centered cleanly at its geometric center (flush edge-to-edge!)
    build_hood_panel(
        "CivSedan_BreakawayHood",
        y_back=0.84, y_front=2.02, z_back=0.915, z_front=0.805,
        w_back=1.50, w_front=1.41, thickness=0.062, crown=0.024,
        m_body=m_body, parent=root,
    )
    add_engine_bay("Sedan", 1.42, 0.98, 1.32, 0.64, m_trim, root, trim_parts)

    # Flush glossy glass panes tightly tucked inside painted A/B/C pillars
    trim_parts.append(make_quad_pane(
        "Sedan_Windshield",
        [(-0.69, 0.81, 0.98), (0.69, 0.81, 0.98), (0.58, 0.28, 1.37), (-0.58, 0.28, 1.37)],
        0.055, m_trim, root, SWATCH_GLASS, COL_GLASS,
    ))
    trim_parts.append(make_quad_pane(
        "Sedan_RearGlass",
        [(0.68, -1.21, 0.99), (-0.68, -1.21, 0.99), (-0.57, -0.76, 1.37), (0.57, -0.76, 1.37)],
        0.055, m_trim, root, SWATCH_GLASS, COL_GLASS,
    ))
    for sgn in (-1.0, 1.0):
        # Front door glass (strictly following cabin tumblehome!)
        trim_parts.append(make_quad_pane(
            f"Sedan_WinF_{sgn}",
            [
                (sgn * 0.785, 0.62, 0.98), (sgn * 0.785, -0.14, 0.98),
                (sgn * 0.665, -0.14, 1.33), (sgn * 0.665, 0.21, 1.33),
            ] if sgn > 0 else [
                (sgn * 0.785, -0.14, 0.98), (sgn * 0.785, 0.62, 0.98),
                (sgn * 0.665, 0.21, 1.33), (sgn * 0.665, -0.14, 1.33),
            ],
            0.05, m_trim, root, SWATCH_GLASS, COL_GLASS,
        ))
        # Rear door glass (clean painted B-pillar & C-pillar!)
        trim_parts.append(make_quad_pane(
            f"Sedan_WinR_{sgn}",
            [
                (sgn * 0.785, -0.26, 0.98), (sgn * 0.785, -1.01, 0.98),
                (sgn * 0.665, -0.70, 1.33), (sgn * 0.665, -0.26, 1.33),
            ] if sgn > 0 else [
                (sgn * 0.785, -1.01, 0.98), (sgn * 0.785, -0.26, 0.98),
                (sgn * 0.665, -0.26, 1.33), (sgn * 0.665, -0.70, 1.33),
            ],
            0.05, m_trim, root, SWATCH_GLASS, COL_GLASS,
        ))
        # Rocker molding, flush chrome beltline trim, rub-strip, front+rear door handles, mirror
        trim_parts.append(make_box(
            f"Sedan_BeltChrome_{sgn}", (sgn * 0.780, -0.20, 0.938), (0.036, 1.66, 0.028),
            m_trim, root, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
        ))
        trim_parts.append(make_box(
            f"Sedan_Rocker_{sgn}", (sgn * 0.875, 0.02, 0.31), (0.06, 1.72, 0.11),
            m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_BUMPER,
        ))
        trim_parts.append(make_box(
            f"Sedan_RubStrip_{sgn}", (sgn * 0.892, 0.02, 0.62), (0.032, 1.74, 0.052),
            m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_TRIM_DARK,
        ))
        for hy in (-0.02, -0.82):
            trim_parts.append(make_box(
                f"Sedan_Handle_{sgn}_{hy}", (sgn * 0.885, hy, 0.83), (0.04, 0.145, 0.04),
                m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_TRIM_DARK,
            ))
        add_mirror(f"Sedan_{sgn}", sgn, 0.81, 0.56, 0.99, m_trim, root, trim_parts)

    # Rounded bumpers, slatted grille, wrap-around headlights & taillights, trunk reflector & exhaust
    trim_parts.append(make_box(
        "Sedan_BumperF", (0.0, 2.095, 0.40), (1.82, 0.21, 0.24),
        m_trim, root, bevel=0.045, sharp_deg=44.0, swatch=SWATCH_TRIM, color_hex=COL_BUMPER,
    ))
    trim_parts.append(make_box(
        "Sedan_BumperR", (0.0, -2.095, 0.41), (1.82, 0.21, 0.24),
        m_trim, root, bevel=0.045, sharp_deg=44.0, swatch=SWATCH_TRIM, color_hex=COL_BUMPER,
    ))
    trim_parts.append(make_box(
        "Sedan_Grille", (0.0, 2.075, 0.66), (0.88, 0.08, 0.14),
        m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_GRILLE,
    ))
    trim_parts.append(make_box(
        "Sedan_GrilleSlat", (0.0, 2.105, 0.66), (0.82, 0.04, 0.025),
        m_trim, root, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
    ))
    trim_parts.append(make_box(
        "Sedan_PlateF", (0.0, 2.20, 0.39), (0.36, 0.03, 0.14),
        m_trim, root, swatch=SWATCH_TRIM, color_hex=COL_PLATE,
    ))
    trim_parts.append(make_box(
        "Sedan_PlateR", (0.0, -2.105, 0.68), (0.38, 0.04, 0.15),
        m_trim, root, swatch=SWATCH_TRIM, color_hex=COL_PLATE,
    ))
    trim_parts.append(make_box(
        "Sedan_TailGarnish", (0.0, -2.085, 0.72), (1.06, 0.05, 0.16),
        m_trim, root, bevel=0.0, swatch=SWATCH_TRIM, color_hex=COL_TAILLIGHT_DARK,
    ))
    trim_parts.append(make_box(
        "Sedan_CHMSL", (0.0, -1.19, 1.065), (0.34, 0.055, 0.04),
        m_trim, root, swatch=SWATCH_TAILLIGHT, color_hex=COL_TAILLIGHT,
    ))
    trim_parts.append(make_box(
        "Sedan_TrunkChrome", (0.0, -2.036, 0.84), (1.16, 0.055, 0.032),
        m_trim, root, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
    ))
    for ex_x in (-0.56, 0.56):
        trim_parts.append(make_cyl(
            f"Sedan_Exhaust_{ex_x}", (ex_x, -2.15, 0.27), 0.042, 0.24,
            m_trim, root, rot=(math.pi / 2.0, 0.0, 0.0), segs=8, swatch=SWATCH_CHROME, color_hex=COL_CHROME,
        ))
    for sgn in (-1.0, 1.0):
        trim_parts.append(make_box(
            f"Sedan_Head_{sgn}", (sgn * 0.61, 2.065, 0.67), (0.34, 0.085, 0.135),
            m_trim, root, bevel=0.0, swatch=SWATCH_HEADLIGHT, color_hex=COL_HEADLIGHT,
        ))
        trim_parts.append(make_box(
            f"Sedan_BlinkF_{sgn}", (sgn * 0.81, 2.045, 0.67), (0.12, 0.085, 0.13),
            m_trim, root, bevel=0.0, swatch=SWATCH_AMBER, color_hex=COL_AMBER,
        ))
        trim_parts.append(make_box(
            f"Sedan_Tail_{sgn}", (sgn * 0.68, -2.08, 0.72), (0.36, 0.075, 0.16),
            m_trim, root, bevel=0.0, swatch=SWATCH_TAILLIGHT, color_hex=COL_TAILLIGHT,
        ))

    # 4 chunky stylized wheels (grounded at Z = 0.0)
    for sgn, sx in ((-1.0, -0.80), (1.0, 0.80)):
        for tag, wy in (("F", yf), ("R", yr)):
            build_stylized_wheel(f"Sedan_{tag}_{sgn}", sx, wy, wr, ww, m_trim, root, trim_parts, segs=12)

    join_parts(body_parts, "CivSedan_BodyPaint", root, is_trim=False)
    join_parts(trim_parts, "CivSedan_TrimAndWheels", root, is_trim=True)
    return root


# ---------------------------------------------------------------------------
# Export, GLB Audit & Cycles 3/4 Lookdev Contact Sheet
# ---------------------------------------------------------------------------
def inspect_glb(glb_path: Path) -> None:
    data = glb_path.read_bytes()
    magic, version, total_len = struct.unpack_from("<4sII", data, 0)
    assert magic == b"glTF" and version == 2 and total_len == len(data)
    chunk_len, chunk_type = struct.unpack_from("<II", data, 12)
    assert chunk_type == 0x4E4F534A  # JSON
    gltf = json.loads(data[20 : 20 + chunk_len].decode("utf-8"))
    print(f"GLB size: {len(data)} bytes ({len(data)/1024:.1f} KB)")
    assert len(data) < 500 * 1024, f"GLB exceeds 500 KB budget: {len(data)} bytes"
    print("BufferView bytes:", sum(bv.get("byteLength", 0) for bv in gltf.get("bufferViews", [])))
    print("Extensions:", gltf.get("extensionsUsed", []))
    print("Materials:", [
        {
            "name": m.get("name"),
            "pbr": list(m.get("pbrMetallicRoughness", {}).keys()),
            "hasEmitTex": "emissiveTexture" in m,
            "emissiveFactor": m.get("emissiveFactor"),
            "ext": list(m.get("extensions", {}).keys()),
        }
        for m in gltf.get("materials", [])
    ])
    meshes = gltf.get("meshes", [])
    accessors = gltf.get("accessors", [])
    for ni, node in enumerate(gltf.get("nodes", [])):
        if "children" in node or "mesh" in node:
            info = f"  node[{ni}] {node.get('name')}"
            if "translation" in node:
                info += f" t={[round(v,3) for v in node['translation']]}"
            if "mesh" in node:
                m = meshes[node["mesh"]]
                prims = m.get("primitives", [])
                attrs = [sorted(p.get("attributes", {}).keys()) for p in prims]
                tris = [accessors[p["indices"]]["count"] // 3 for p in prims if "indices" in p]
                mats_used = [gltf["materials"][p["material"]]["name"] for p in prims if "material" in p]
                info += f" prims={len(prims)} tris={tris} attrs={attrs} mat={mats_used}"
            print(info)


def render_lookdev(glb_path: Path) -> None:
    BRAIN_DIR.mkdir(parents=True, exist_ok=True)
    clear_scene()
    scene = bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=str(glb_path))

    # Position all 3 cars side-by-side cleanly on a neutral studio cyclorama floor
    roots = {o.name: o for o in bpy.data.objects if o.parent is None and o.type == "EMPTY"}
    roots["CivHatchback"].location = (-3.4, 0.0, 0.0)
    roots["CivPickup"].location = (0.0, 0.0, 0.0)
    roots["CivSedan"].location = (3.4, 0.0, 0.0)

    # Preview per-car paint tinting in lookdev ONLY (never written back into GLB!)
    preview_colors = {
        "CivHatchback": (0.64, 0.14, 0.12, 1.0),  # PNW barn red
        "CivPickup": (0.14, 0.34, 0.28, 1.0),     # evergreen teal
        "CivSedan": (0.76, 0.62, 0.24, 1.0),      # faded 90s gold
    }
    for rname, rgba in preview_colors.items():
        r = roots[rname]
        for child in r.children:
            if "BodyPaint" in child.name or "BreakawayHood" in child.name:
                m_copy = child.data.materials[0].copy()
                m_copy.name = f"{rname}_LookdevPaint"
                bsdf = m_copy.node_tree.nodes.get("Principled BSDF")
                bsdf.inputs["Base Color"].default_value = rgba
                child.data.materials[0] = m_copy

    # Matte studio ground with subtle grid feel
    m_floor = bpy.data.materials.new("Floor")
    m_floor.use_nodes = True
    fbsdf = m_floor.node_tree.nodes.get("Principled BSDF")
    fbsdf.inputs["Base Color"].default_value = (0.14, 0.15, 0.18, 1.0)
    fbsdf.inputs["Roughness"].default_value = 0.62
    make_box("Floor", (0.0, 0.0, -0.05), (42.0, 42.0, 0.10), m_floor)

    world = bpy.data.worlds.new("LookdevWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.38, 0.44, 0.56, 1.0)
    bg.inputs[1].default_value = 1.15

    bpy.ops.object.light_add(type="SUN", location=(8.0, 10.0, 12.0), rotation=(0.76, 0.18, -2.5))
    bpy.context.active_object.data.energy = 3.2
    bpy.context.active_object.data.color = (1.0, 0.90, 0.78)
    bpy.ops.object.light_add(type="AREA", location=(-8.0, -7.0, 6.0), rotation=(1.02, 0.0, -0.82))
    bpy.context.active_object.data.energy = 240.0
    bpy.context.active_object.data.size = 7.0
    bpy.context.active_object.data.color = (0.72, 0.84, 1.0)

    bpy.ops.object.camera_add(location=(5.4, 9.8, 3.2))
    cam = bpy.context.active_object
    scene.camera = cam
    cam.data.lens = 38.0
    cam.rotation_euler = (mathutils.Vector((0.0, 0.1, 0.85)) - cam.location).to_track_quat("-Z", "Y").to_euler()

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 28
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 640
    scene.render.filepath = str(LOOKDEV_SHEET)
    bpy.ops.render.render(write_still=True)

    # Rear 3/4 view with BreakawayHoods popped up slightly to inspect taillights, cargo bed & engine bays!
    for rname, r in roots.items():
        for child in r.children:
            if "BreakawayHood" in child.name:
                child.rotation_mode = "XYZ"
                child.location.z += 0.42
                child.rotation_euler.x -= 0.42
    cam.location = mathutils.Vector((-5.2, -9.8, 3.4))
    cam.rotation_euler = (mathutils.Vector((0.0, -0.2, 0.90)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = str(LOOKDEV_DETAIL)
    bpy.ops.render.render(write_still=True)
    print(f"Rendered lookdev: {LOOKDEV_SHEET} and {LOOKDEV_DETAIL}")


def main() -> None:
    clear_scene()
    mats = make_materials()

    roots = [
        build_hatchback(mats),
        build_pickup(mats),
        build_sedan(mats),
    ]

    for r in roots:
        mnx, mxx, mny, mxy, mnz, mxz = ground_vehicle_strictly(r)
        children = [c.name for c in r.children if c.type == "MESH"]
        print(
            f"{r.name}: Blender W={mxx-mnx:.3f}m L={mxy-mny:.3f}m H={mxz-mnz:.3f}m "
            f"Z=[{mnz:.4f},{mxz:.3f}] Y=[{mny:.3f},{mxy:.3f}] children={children}"
        )
        assert len(children) == 3, f"{r.name} must have exactly 3 child meshes, got {children}"

    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
        export_attributes=True,
        export_image_format="AUTO",
    )
    inspect_glb(OUT_GLB)
    render_lookdev(OUT_GLB)


if __name__ == "__main__":
    main()
