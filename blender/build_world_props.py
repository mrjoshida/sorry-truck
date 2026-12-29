#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for stylized-PBR world prop library (world_props.glb).

Coordinate convention:
- Built in Blender with -Y = Forward, +Z = Up, +X = Right, ground at Z = 0.0.
- glTF export (export_yup=True) maps Blender (X, Y, Z) -> Three.js (X, Z, -Y),
  so in Three.js every prop stands on Y = 0, +Y up, facing +Z.

Strict invariants:
- Exactly 10 named top-level root Empty objects (PropGasPump .. PropGasCanopy).
- <= 3 MESH objects per prop (shared PBR vertex-color materials + 2 tiny packed textures).
- Total GLB file size < 1.2 MB.
- Zero preview PNGs written inside the repository.
"""
from __future__ import annotations

import json
import math
import os
import struct
import tempfile
import zlib
from pathlib import Path

import bmesh
import bpy
import mathutils
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
OUT_GLB = ROOT / "public/assets/models/world_props.glb"
BRAIN_DIR = Path(os.environ.get("PREVIEW_DIR", tempfile.gettempdir()))
SCRATCH_DIR = BRAIN_DIR / "scratch"
CONTACT_SHEET_PATH = BRAIN_DIR / "world_props_contact_sheet.png"
CLOSEUP_PATH = BRAIN_DIR / "world_props_hero_closeups.png"


# ---------------------------------------------------------------------------
# Color & Image Helpers
# ---------------------------------------------------------------------------
def hex_to_srgb(h: int) -> tuple[float, float, float]:
    return (((h >> 16) & 0xFF) / 255.0, ((h >> 8) & 0xFF) / 255.0, (h & 0xFF) / 255.0)


def srgb_ch_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(h: int) -> tuple[float, float, float, float]:
    r, g, b = hex_to_srgb(h)
    return (srgb_ch_to_linear(r), srgb_ch_to_linear(g), srgb_ch_to_linear(b), 1.0)


def lerp_lin(a: tuple[float, float, float, float], b: tuple[float, float, float, float], t: float) -> tuple[float, float, float, float]:
    t = max(0.0, min(1.0, t))
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, 1.0)


def write_png_rgba(path: Path, arr: np.ndarray) -> None:
    """Write uint8 HxWx4 RGBA array (row 0 = top) to PNG using stdlib only."""
    h, w, c = arr.shape
    assert c == 4 and arr.dtype == np.uint8
    raw = b"".join(b"\x00" + arr[y].tobytes() for y in range(h))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png)


def draw_rect(img: np.ndarray, x0: int, y0: int, x1: int, y1: int, color: tuple[int, int, int, int]) -> None:
    h, w, _ = img.shape
    img[max(0, y0) : min(h, y1), max(0, x0) : min(w, x1)] = color


def draw_circle(img: np.ndarray, cx: float, cy: float, r: float, color: tuple[int, int, int, int]) -> None:
    h, w, _ = img.shape
    yy, xx = np.ogrid[:h, :w]
    mask = (xx - cx) ** 2 + (yy - cy) ** 2 <= r * r
    img[mask] = color


def draw_ring(img: np.ndarray, cx: float, cy: float, r_in: float, r_out: float, color: tuple[int, int, int, int]) -> None:
    h, w, _ = img.shape
    yy, xx = np.ogrid[:h, :w]
    d2 = (xx - cx) ** 2 + (yy - cy) ** 2
    img[(d2 >= r_in * r_in) & (d2 <= r_out * r_out)] = color


def draw_line(img: np.ndarray, x0: float, y0: float, x1: float, y1: float, thickness: float, color: tuple[int, int, int, int]) -> None:
    h, w, _ = img.shape
    yy, xx = np.ogrid[:h, :w]
    dx, dy = x1 - x0, y1 - y0
    denom = dx * dx + dy * dy
    if denom < 1e-6:
        return
    t = np.clip(((xx - x0) * dx + (yy - y0) * dy) / denom, 0.0, 1.0)
    px = x0 + t * dx
    py = y0 + t * dy
    dist2 = (xx - px) ** 2 + (yy - py) ** 2
    img[dist2 <= (thickness * 0.5) ** 2] = color


# Clean 5x7 uppercase glyph bitmap table for crisp signage without external fonts
GLYPHS_5X7: dict[str, list[str]] = {
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "G": ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "F": ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "I": ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
    "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
    "&": ["01100", "10010", "10100", "01000", "10101", "10010", "01101"],
    "$": ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
    ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
    "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
    "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
    "0": ["01110", "10011", "10101", "10101", "11001", "10001", "01110"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def draw_text(
    img: np.ndarray,
    text: str,
    cx: int,
    y_top: int,
    scale_x: int,
    scale_y: int,
    color: tuple[int, int, int, int],
    spacing: int = 1,
    shadow: tuple[int, int, int, int] | None = None,
    shadow_off: tuple[int, int] = (2, 2),
) -> None:
    char_w = 5 * scale_x
    gap = spacing * scale_x
    total_w = len(text) * char_w + max(0, len(text) - 1) * gap
    x_start = cx - total_w // 2

    passes = [(shadow, shadow_off)] if shadow is not None else []
    passes.append((color, (0, 0)))
    for col, (ox, oy) in passes:
        x = x_start
        for ch in text.upper():
            rows = GLYPHS_5X7.get(ch, GLYPHS_5X7[" "])
            for ry, row in enumerate(rows):
                for rx, bit in enumerate(row):
                    if bit == "1":
                        draw_rect(
                            img,
                            x + rx * scale_x + ox,
                            y_top + ry * scale_y + oy,
                            x + (rx + 1) * scale_x + ox,
                            y_top + (ry + 1) * scale_y + oy,
                            col,
                        )
            x += char_w + gap


def generate_textures() -> tuple[Path, Path]:
    """Generate two tiny crisp packed textures (kept strictly in scratch dir, never repo)."""
    SCRATCH_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Canopy fascia + swatch atlas (512x256):
    # Top half (v in [0.5, 1.0]): flat solid color swatches for roof, cream, red, yellow, steel
    # Bottom half (v in [0.0, 0.5]): bold stylized "OPE! & GO" fascia sign banner!
    # Note: image row 0 is top (v=1.0), row 255 is bottom (v=0.0).
    canopy = np.zeros((256, 512, 4), dtype=np.uint8)
    canopy[:, :] = (242, 232, 207, 255)  # warm cream base
    # Top swatches (rows 0..127 -> UV v in [0.5, 1.0])
    draw_rect(canopy, 0, 0, 128, 128, (242, 232, 207, 255))    # cream (u: 0..0.25)
    draw_rect(canopy, 128, 0, 256, 128, (198, 40, 40, 255))    # vintage red (u: 0.25..0.50)
    draw_rect(canopy, 256, 0, 384, 128, (245, 189, 36, 255))   # mustard yellow (u: 0.50..0.75)
    draw_rect(canopy, 384, 0, 512, 128, (54, 62, 74, 255))     # structural dark steel (u: 0.75..1.0)
    # Bottom banner (rows 128..255 -> UV v in [0.0, 0.5]): retro cream/red/yellow fascia band!
    draw_rect(canopy, 0, 128, 512, 140, (198, 40, 40, 255))    # upper red stripe
    draw_rect(canopy, 0, 140, 512, 150, (245, 189, 36, 255))   # yellow pinstripe
    draw_rect(canopy, 0, 150, 512, 234, (244, 234, 209, 255))  # cream center sign field
    draw_rect(canopy, 0, 234, 512, 244, (245, 189, 36, 255))   # lower yellow pinstripe
    draw_rect(canopy, 0, 244, 512, 256, (198, 40, 40, 255))    # lower red stripe
    # Subtle retro side chevrons framing centered wordmark
    draw_rect(canopy, 22, 166, 48, 218, (198, 40, 40, 255))
    draw_rect(canopy, 60, 174, 74, 210, (245, 189, 36, 255))
    draw_rect(canopy, 464, 166, 490, 218, (198, 40, 40, 255))
    draw_rect(canopy, 438, 174, 452, 210, (245, 189, 36, 255))
    draw_text(
        canopy,
        "OPE! & GO",
        cx=256,
        y_top=157,
        scale_x=5,
        scale_y=10,
        color=(188, 28, 28, 255),
        spacing=1,
        shadow=(42, 22, 18, 255),
        shadow_off=(3, 4),
    )
    canopy_path = SCRATCH_DIR / "prop_canopy_atlas.png"
    write_png_rgba(canopy_path, canopy)

    # 2. Retro gas pump dial + globe atlas (256x256):
    # Top half (rows 0..127 -> v in [0.5, 1.0]): cream glowing dial face w/ price readout & ticks
    # Bottom left (u 0..0.5, v 0..0.5): warm cream globe face with red rim
    # Bottom right (u 0.5..1.0, v 0..0.5): soft cream backlit panel
    pump = np.full((256, 256, 4), (247, 239, 214, 255), dtype=np.uint8)
    # Dial background (rows 0..127)
    draw_rect(pump, 0, 0, 256, 128, (245, 236, 208, 255))
    draw_rect(pump, 8, 8, 248, 120, (34, 38, 44, 255))
    draw_rect(pump, 16, 16, 240, 112, (246, 238, 214, 255))
    # Price counter box ("$2.99")
    draw_rect(pump, 32, 24, 224, 64, (24, 28, 32, 255))
    draw_text(pump, "$2.99", cx=128, y_top=30, scale_x=5, scale_y=4, color=(252, 211, 77, 255), spacing=1)
    # Analog sub-dial ticks + red needle
    draw_ring(pump, 128, 92, 24, 28, (30, 34, 40, 255))
    draw_rect(pump, 56, 94, 200, 112, (246, 238, 214, 255))
    for i in range(9):
        ang = math.pi + i * (math.pi / 8.0)
        x0 = 128 + math.cos(ang) * 18
        y0 = 96 + math.sin(ang) * 18
        x1 = 128 + math.cos(ang) * 26
        y1 = 96 + math.sin(ang) * 26
        draw_line(pump, x0, y0, x1, y1, 2.5, (198, 40, 40, 255) if i >= 6 else (30, 34, 40, 255))
    draw_line(pump, 128, 96, 146, 78, 3.5, (205, 32, 32, 255))
    draw_circle(pump, 128, 96, 4.5, (30, 34, 40, 255))

    # Bottom left globe emblem (rows 128..255, cols 0..127)
    draw_rect(pump, 0, 128, 128, 256, (250, 241, 214, 255))
    draw_ring(pump, 64, 192, 46, 56, (198, 40, 40, 255))
    draw_text(pump, "GAS", cx=64, y_top=178, scale_x=4, scale_y=4, color=(188, 30, 30, 255), spacing=1)
    # Bottom right warm cream glow swatch
    draw_rect(pump, 128, 128, 256, 256, (255, 244, 210, 255))

    pump_path = SCRATCH_DIR / "prop_pump_dial.png"
    write_png_rgba(pump_path, pump)
    return canopy_path, pump_path


# ---------------------------------------------------------------------------
# Scene & Material Helpers (Blender 5.3.1 safe)
# ---------------------------------------------------------------------------
def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_vc_mat(
    name: str,
    metallic: float = 0.0,
    roughness: float = 0.65,
    emission_strength: float = 0.0,
    use_vc_emission: bool = False,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness

    vcol = nt.nodes.new("ShaderNodeVertexColor")
    vcol.layer_name = "Col"
    nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
    if use_vc_emission and emission_strength > 0.0:
        nt.links.new(vcol.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def make_tex_mat(
    name: str,
    image_path: Path,
    metallic: float = 0.12,
    roughness: float = 0.42,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness

    tex = nt.nodes.new("ShaderNodeTexImage")
    img = bpy.data.images.load(str(image_path), check_existing=True)
    img.pack()
    tex.image = img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if emission_strength > 0.0:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def recalc_normals(obj: bpy.types.Object) -> None:
    if obj.type != "MESH" or not obj.data.polygons:
        return
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()


def paint_obj_vc(obj: bpy.types.Object, color_hex: int) -> None:
    """Fill every loop corner of `obj` with a uniform sRGB->linear vertex color attribute `Col`."""
    mesh = obj.data
    if "Col" in mesh.color_attributes:
        attr = mesh.color_attributes["Col"]
    else:
        attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    col = hex_to_linear(color_hex)
    n = len(attr.data)
    flat = np.tile(np.array(col, dtype=np.float32), n)
    attr.data.foreach_set("color", flat)
    mesh.color_attributes.active = attr
    mesh.color_attributes.active_color = attr


def paint_obj_vc_fn(obj: bpy.types.Object, fn) -> None:
    """Paint vertex colors dynamically using fn(world_co, normal) -> linear RGBA."""
    mesh = obj.data
    if "Col" in mesh.color_attributes:
        attr = mesh.color_attributes["Col"]
    else:
        attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    mw = obj.matrix_world
    rot = mw.to_3x3().normalized()
    for poly in mesh.polygons:
        nrm = (rot @ poly.normal).normalized()
        for li in poly.loop_indices:
            v = mw @ mesh.vertices[mesh.loops[li].vertex_index].co
            attr.data[li].color = fn(v, nrm)
    mesh.color_attributes.active = attr
    mesh.color_attributes.active_color = attr


def set_uv_rect(obj: bpy.types.Object, u0: float, v0: float, u1: float, v1: float) -> None:
    """Collapse all UVs inside a uniform-swatch UV rectangle so textured meshes share one atlas cleanly."""
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    else:
        mesh.uv_layers[0].name = "UVMap"
    uv_data = mesh.uv_layers[0].data
    cu = (u0 + u1) * 0.5
    cv = (v0 + v1) * 0.5
    for d in uv_data:
        d.uv = (cu, cv)


def set_plane_uv_rect(obj: bpy.types.Object, u0: float, v0: float, u1: float, v1: float, flip_u: bool = False) -> None:
    """Map a unit plane (created facing +Z then rotated) cleanly onto [u0,u1]x[v0,v1]."""
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    else:
        mesh.uv_layers[0].name = "UVMap"
    uv_data = mesh.uv_layers[0].data
    # Primitive plane has local vertices in [-0.5, 0.5] on X and Y
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            tx = v.x + 0.5
            ty = v.y + 0.5
            if flip_u:
                tx = 1.0 - tx
            uv_data[li].uv = (u0 + tx * (u1 - u0), v0 + ty * (v1 - v0))


def ensure_uv_name(obj: bpy.types.Object) -> None:
    if obj.type == "MESH" and obj.data.uv_layers:
        obj.data.uv_layers[0].name = "UVMap"


def add_empty(name: str, loc=(0.0, 0.0, 0.0), parent=None) -> bpy.types.Object:
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=loc)
    obj = bpy.context.active_object
    obj.name = name
    if parent is not None:
        obj.parent = parent
    return obj


def _finalize_prim(obj, name, mat, color_hex, parent, smooth=False, uv_rect=None):
    obj.name = name
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    recalc_normals(obj)
    for p in obj.data.polygons:
        p.use_smooth = smooth
    if uv_rect is not None:
        set_uv_rect(obj, *uv_rect)
    else:
        ensure_uv_name(obj)
    if color_hex is not None:
        paint_obj_vc(obj, color_hex)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def add_box(
    name: str,
    loc,
    scale,
    mat,
    color_hex: int | None = None,
    parent=None,
    rot=(0.0, 0.0, 0.0),
    bevel: float = 0.0,
    bevel_segs: int = 1,
    smooth: bool = False,
    uv_rect: tuple[float, float, float, float] | None = None,
):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0.0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = bevel_segs
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return _finalize_prim(obj, name, mat, color_hex, parent, smooth=smooth, uv_rect=uv_rect)


def add_cyl(
    name: str,
    loc,
    radius: float,
    depth: float,
    mat,
    color_hex: int | None = None,
    parent=None,
    rot=(0.0, 0.0, 0.0),
    verts: int = 16,
    smooth: bool = True,
    uv_rect: tuple[float, float, float, float] | None = None,
):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    return _finalize_prim(obj, name, mat, color_hex, parent, smooth=smooth, uv_rect=uv_rect)


def add_cone(
    name: str,
    loc,
    r1: float,
    r2: float,
    depth: float,
    mat,
    color_hex: int | None = None,
    parent=None,
    rot=(0.0, 0.0, 0.0),
    verts: int = 16,
    smooth: bool = True,
    uv_rect: tuple[float, float, float, float] | None = None,
):
    bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r1, radius2=r2, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    return _finalize_prim(obj, name, mat, color_hex, parent, smooth=smooth, uv_rect=uv_rect)


def add_sphere(
    name: str,
    loc,
    scale,
    mat,
    color_hex: int | None = None,
    parent=None,
    rot=(0.0, 0.0, 0.0),
    segs: int = 16,
    rings: int = 10,
    smooth: bool = True,
    uv_rect: tuple[float, float, float, float] | None = None,
):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.scale = scale
    return _finalize_prim(obj, name, mat, color_hex, parent, smooth=smooth, uv_rect=uv_rect)


def add_torus(
    name: str,
    loc,
    major: float,
    minor: float,
    mat,
    color_hex: int | None = None,
    parent=None,
    rot=(0.0, 0.0, 0.0),
    maj_segs: int = 16,
    min_segs: int = 8,
    smooth: bool = True,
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
    return _finalize_prim(obj, name, mat, color_hex, parent, smooth=smooth)


def add_uv_plane(name: str, loc, width: float, height: float, mat, parent=None, rot=(0.0, 0.0, 0.0), uv_rect=(0.0, 0.0, 1.0, 1.0), flip_u=False):
    bpy.ops.mesh.primitive_plane_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    # Assign UVs while local vertices are still in unit [-0.5, 0.5] space!
    set_plane_uv_rect(obj, *uv_rect, flip_u=flip_u)
    obj.scale = (width, height, 1.0)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    recalc_normals(obj)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def add_tube_curve(name: str, points: list[tuple[float, float, float]], radius: float, mat, color_hex: int, parent=None, res: int = 3, ring_res: int = 2):
    """Build a crisp hanging hose / curved rail mesh from 3D control points."""
    curve_data = bpy.data.curves.new(name + "_curve", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.resolution_u = res
    curve_data.bevel_depth = radius
    curve_data.bevel_resolution = ring_res
    curve_data.use_fill_caps = True
    spline = curve_data.splines.new("NURBS")
    spline.points.add(len(points) - 1)
    for idx, (x, y, z) in enumerate(points):
        spline.points[idx].co = (x, y, z, 1.0)
    spline.use_endpoint_u = True
    cobj = bpy.data.objects.new(name, curve_data)
    bpy.context.collection.objects.link(cobj)
    bpy.ops.object.select_all(action="DESELECT")
    cobj.select_set(True)
    bpy.context.view_layer.objects.active = cobj
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.active_object
    recalc_normals(obj)
    for p in obj.data.polygons:
        p.use_smooth = True
    ensure_uv_name(obj)
    paint_obj_vc(obj, color_hex)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def add_prism(name: str, profile_2d: list[tuple[float, float]], depth: float, mat, color_hex: int, parent=None, loc=(0.0, 0.0, 0.0), rot=(0.0, 0.0, 0.0), bevel: float = 0.0):
    """Create a solid prism extruded along Blender Y from a 2D (X, Z) profile."""
    bm = bmesh.new()
    hy = depth * 0.5
    front_v = [bm.verts.new((x, -hy, z)) for (x, z) in profile_2d]
    back_v = [bm.verts.new((x, hy, z)) for (x, z) in profile_2d]
    bm.faces.new(front_v)
    bm.faces.new(list(reversed(back_v)))
    n = len(profile_2d)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([front_v[i], back_v[i], back_v[j], front_v[j]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "_mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    bpy.context.collection.objects.link(obj)
    if bevel > 0.0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 1
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    recalc_normals(obj)
    for p in obj.data.polygons:
        p.use_smooth = False
    ensure_uv_name(obj)
    paint_obj_vc(obj, color_hex)
    obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def join_objects_into(objs: list[bpy.types.Object], name: str, parent: bpy.types.Object) -> bpy.types.Object:
    """Join a list of MESH objects into a single named mesh child of `parent`."""
    assert len(objs) > 0, f"No objects to join for {name}"
    any_uv = any(len(o.data.uv_layers) > 0 for o in objs)
    if any_uv:
        for o in objs:
            if not o.data.uv_layers:
                o.data.uv_layers.new(name="UVMap")
            else:
                o.data.uv_layers[0].name = "UVMap"
    any_col = any("Col" in o.data.color_attributes for o in objs)
    if any_col:
        for o in objs:
            if "Col" not in o.data.color_attributes:
                paint_obj_vc(o, 0xFFFFFF)

    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    joined.data.name = f"{name}Mesh"
    joined.parent = parent
    recalc_normals(joined)
    bpy.ops.object.select_all(action="DESELECT")
    return joined


def ground_and_center_prop(root: bpy.types.Object, center_xy: bool = True) -> None:
    """Ensure prop stands strictly on Blender Z=0.0 (glTF Y=0.0)."""
    bpy.context.view_layer.update()
    xs, ys, zs = [], [], []
    for c in root.children_recursive:
        if c.type != "MESH":
            continue
        for corner in c.bound_box:
            wc = c.matrix_world @ mathutils.Vector(corner)
            xs.append(wc.x)
            ys.append(wc.y)
            zs.append(wc.z)
    if not zs:
        return
    dx = -0.5 * (min(xs) + max(xs)) if center_xy else 0.0
    dy = -0.5 * (min(ys) + max(ys)) if center_xy else 0.0
    dz = -min(zs)
    for c in root.children:
        c.location.x += dx
        c.location.y += dy
        c.location.z += dz
    bpy.context.view_layer.update()


# ---------------------------------------------------------------------------
# Prop Builders (10 Props, <= 3 Meshes Each, Facing -Y Blender -> +Z glTF)
# ---------------------------------------------------------------------------
def build_gas_pump(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """1. Retro 1970s cream/red rounded gas pump with dial face, nozzle & hanging hose (3 meshes)."""
    root = add_empty("PropGasPump")
    matte, metal, dial = [], [], []
    m_vc, m_mt, m_dl = mats["matte"], mats["metal"], mats["pump_dial"]

    RED = 0xC62828
    RED_DARK = 0x8E1B1B
    CREAM = 0xF5ECD3
    RUBBER = 0x1E2126
    CHROME = 0xD8DEE8
    STEEL = 0x454D59

    # Plinth base + red rounded retro body + cream midsection band
    matte.append(add_box("BasePad", (0.0, 0.0, 0.07), (0.86, 0.60, 0.14), m_vc, RED_DARK, root, bevel=0.025))
    matte.append(add_box("LowerBody", (0.0, 0.0, 0.56), (0.76, 0.52, 0.88), m_vc, RED, root, bevel=0.08, bevel_segs=1, smooth=True))
    matte.append(add_box("MidCreamBand", (0.0, 0.0, 1.32), (0.78, 0.54, 0.68), m_vc, CREAM, root, bevel=0.07, bevel_segs=1, smooth=True))
    matte.append(add_box("TopCap", (0.0, 0.0, 1.76), (0.76, 0.52, 0.24), m_vc, RED, root, bevel=0.09, bevel_segs=1, smooth=True))
    # Side bumper guards & decorative cream front stripe
    matte.append(add_box("FrontStripe", (0.0, -0.265, 0.56), (0.28, 0.03, 0.72), m_vc, CREAM, root, bevel=0.01))
    matte.append(add_box("BackStripe", (0.0, 0.265, 0.56), (0.28, 0.03, 0.72), m_vc, CREAM, root, bevel=0.01))
    # Hanging black rubber hose looping smoothly on right side (+X)
    hose_pts = [
        (0.41, 0.02, 1.24),
        (0.54, -0.02, 0.92),
        (0.56, -0.04, 0.48),
        (0.47, -0.05, 0.34),
        (0.43, -0.08, 0.66),
        (0.45, -0.10, 1.04),
    ]
    matte.append(add_tube_curve("Hose", hose_pts, 0.028, m_vc, RUBBER, root, res=3, ring_res=2))
    # Nozzle grip
    matte.append(add_box("NozzleGrip", (0.45, -0.10, 1.08), (0.06, 0.14, 0.14), m_vc, RUBBER, root, rot=(0.35, 0.0, 0.0), bevel=0.012))

    # Chrome trim bezel, front/back frames, globe collar, hose boot & nozzle spout
    metal.append(add_box("TrimLower", (0.0, 0.0, 0.99), (0.80, 0.56, 0.05), m_mt, CHROME, root, bevel=0.015))
    metal.append(add_box("TrimUpper", (0.0, 0.0, 1.65), (0.80, 0.56, 0.05), m_mt, CHROME, root, bevel=0.015))
    metal.append(add_box("DialBezelF", (0.0, -0.275, 1.32), (0.58, 0.05, 0.34), m_mt, CHROME, root, bevel=0.015))
    metal.append(add_box("DialBezelB", (0.0, 0.275, 1.32), (0.58, 0.05, 0.34), m_mt, CHROME, root, bevel=0.015))
    metal.append(add_cyl("GlobeCollar", (0.0, 0.0, 1.91), 0.11, 0.10, m_mt, CHROME, root, verts=16))
    metal.append(add_box("NozzleCradle", (0.41, -0.05, 1.24), (0.10, 0.18, 0.22), m_mt, STEEL, root, bevel=0.015))
    metal.append(add_cyl("NozzleSpout", (0.46, -0.16, 1.20), 0.022, 0.18, m_mt, CHROME, root, rot=(-1.1, 0.0, 0.0), verts=10))
    metal.append(add_box("NozzleTriggerGuard", (0.45, -0.05, 1.03), (0.04, 0.10, 0.09), m_mt, CHROME, root, rot=(0.35, 0.0, 0.0)))
    metal.append(add_box("SideBumperL", (-0.375, 0.0, 0.56), (0.055, 0.44, 0.06), m_mt, CHROME, root, bevel=0.01))
    metal.append(add_cyl("HoseFerrule", (0.41, 0.02, 1.25), 0.042, 0.08, m_mt, CHROME, root, rot=(0.0, 0.4, 0.0), verts=12))
    # Red outer rim ring around retro circular topper globe
    metal.append(add_torus("GlobeRim", (0.0, 0.0, 2.13), 0.20, 0.036, m_mt, RED, root, rot=(math.pi / 2, 0.0, 0.0), maj_segs=14, min_segs=4))

    # Dial & glowing globe faces mapped to crisp 256x256 pump dial atlas
    # Note: top half of image -> UV v in [0.5, 1.0]; bottom left -> u [0,0.5], v [0,0.5]
    dial.append(
        add_uv_plane("DialFaceF", (0.0, -0.303, 1.32), 0.50, 0.26, m_dl, root, rot=(math.pi / 2, 0.0, 0.0), uv_rect=(0.0, 0.5, 1.0, 1.0))
    )
    dial.append(
        add_uv_plane("DialFaceB", (0.0, 0.303, 1.32), 0.50, 0.26, m_dl, root, rot=(math.pi / 2, 0.0, math.pi), uv_rect=(0.0, 0.5, 1.0, 1.0))
    )
    globe = add_sphere("GlobeLens", (0.0, 0.0, 2.13), (0.19, 0.08, 0.19), m_dl, None, root, segs=18, rings=12, smooth=True, uv_rect=(0.55, 0.05, 0.95, 0.45))
    dial.append(globe)
    dial.append(
        add_uv_plane("GlobeBadgeF", (0.0, -0.082, 2.13), 0.28, 0.28, m_dl, root, rot=(math.pi / 2, 0.0, 0.0), uv_rect=(0.0, 0.0, 0.5, 0.5))
    )
    dial.append(
        add_uv_plane("GlobeBadgeB", (0.0, 0.082, 2.13), 0.28, 0.28, m_dl, root, rot=(math.pi / 2, 0.0, math.pi), uv_rect=(0.0, 0.0, 0.5, 0.5))
    )

    join_objects_into(matte, "PropGasPump_Body", root)
    join_objects_into(metal, "PropGasPump_Metal", root)
    join_objects_into(dial, "PropGasPump_Dial", root)
    ground_and_center_prop(root, center_xy=False)
    return root


def build_hydrant(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """2. Classic cast-iron red fire hydrant with side caps & domed bolted top (2 meshes)."""
    root = add_empty("PropHydrant")
    cast, metal = [], []
    m_vc, m_mt = mats["matte"], mats["metal"]

    RED = 0xD32121
    RED_DARK = 0x8F1414
    BRASS = 0xC8A964
    STEEL = 0x8B939E

    # Heavy flanged pedestal grounded at Z=0
    cast.append(add_cyl("HydrantFoot", (0.0, 0.0, 0.05), 0.27, 0.10, m_vc, RED_DARK, root, verts=16, smooth=False))
    cast.append(add_cyl("HydrantBarrel", (0.0, 0.0, 0.44), 0.19, 0.72, m_vc, RED, root, verts=14, smooth=True))
    # Flared decorative waist collar + top bonnet flange
    cast.append(add_cyl("WaistCollar", (0.0, 0.0, 0.22), 0.225, 0.07, m_vc, RED_DARK, root, verts=16))
    cast.append(add_cyl("TopFlange", (0.0, 0.0, 0.81), 0.245, 0.07, m_vc, RED_DARK, root, verts=16, smooth=False))
    # Domed bonnet cap
    cast.append(add_sphere("BonnetDome", (0.0, 0.0, 0.83), (0.205, 0.205, 0.16), m_vc, RED, root, segs=16, rings=10, smooth=True))
    # Front steamer/pumper nozzle (-Y = +Z glTF!) + side hose outlets
    cast.append(add_cyl("NozzleFront", (0.0, -0.22, 0.56), 0.105, 0.18, m_vc, RED, root, rot=(math.pi / 2, 0.0, 0.0), verts=14))
    cast.append(add_cyl("NozzleL", (-0.22, 0.0, 0.62), 0.072, 0.16, m_vc, RED, root, rot=(0.0, math.pi / 2, 0.0), verts=12))
    cast.append(add_cyl("NozzleR", (0.22, 0.0, 0.62), 0.072, 0.16, m_vc, RED, root, rot=(0.0, math.pi / 2, 0.0), verts=12))

    # Brass/silver nozzle caps, flange bolts & top pentagon operating nut
    metal.append(add_cyl("CapFront", (0.0, -0.31, 0.56), 0.118, 0.055, m_mt, BRASS, root, rot=(math.pi / 2, 0.0, 0.0), verts=12))
    metal.append(add_cyl("CapNutFront", (0.0, -0.35, 0.56), 0.036, 0.04, m_mt, STEEL, root, rot=(math.pi / 2, 0.0, 0.0), verts=5, smooth=False))
    for sgn in (-1.0, 1.0):
        metal.append(add_cyl(f"CapSide_{sgn}", (sgn * 0.30, 0.0, 0.62), 0.084, 0.05, m_mt, BRASS, root, rot=(0.0, math.pi / 2, 0.0), verts=10))
        metal.append(add_cyl(f"CapNutSide_{sgn}", (sgn * 0.335, 0.0, 0.62), 0.028, 0.035, m_mt, STEEL, root, rot=(0.0, math.pi / 2, 0.0), verts=5, smooth=False))
    # Top operating nut + ring of 8 bonnet bolts + 6 foot bolts
    metal.append(add_cyl("TopNutBase", (0.0, 0.0, 0.99), 0.075, 0.04, m_mt, BRASS, root, verts=12))
    metal.append(add_cyl("TopNut", (0.0, 0.0, 1.05), 0.048, 0.08, m_mt, STEEL, root, verts=5, smooth=False))
    for i in range(8):
        ang = i * (math.pi * 2 / 8)
        metal.append(add_cyl(f"BonnetBolt_{i}", (math.cos(ang) * 0.215, math.sin(ang) * 0.215, 0.855), 0.018, 0.035, m_mt, STEEL, root, verts=6, smooth=False))
    for i in range(6):
        ang = i * (math.pi * 2 / 6)
        metal.append(add_cyl(f"FootBolt_{i}", (math.cos(ang) * 0.225, math.sin(ang) * 0.225, 0.11), 0.018, 0.03, m_mt, STEEL, root, verts=6, smooth=False))

    join_objects_into(cast, "PropHydrant_Cast", root)
    join_objects_into(metal, "PropHydrant_Metal", root)
    ground_and_center_prop(root)
    return root


def build_mailbox(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """3. Arched blue/cream roadside mailbox on timber post with red flag (2 meshes)."""
    root = add_empty("PropMailbox")
    matte, metal = [], []
    m_vc, m_mt = mats["matte"], mats["metal"]

    WOOD = 0x7A5434
    WOOD_DARK = 0x5B3C22
    BLUE = 0x24559E
    CREAM = 0xF3EAD2
    RED = 0xDC2626
    STEEL = 0xB8C0CC

    # Sturdy timber post + crossbar arm + diagonal knee brace
    matte.append(add_box("PostBase", (0.0, 0.12, 0.06), (0.20, 0.20, 0.12), m_vc, WOOD_DARK, root, bevel=0.015))
    matte.append(add_box("PostMain", (0.0, 0.12, 0.56), (0.13, 0.13, 1.00), m_vc, WOOD, root, bevel=0.012))
    matte.append(add_box("PostArm", (0.0, -0.02, 0.99), (0.15, 0.62, 0.08), m_vc, WOOD, root, bevel=0.01))
    matte.append(add_box("PostBrace", (0.0, -0.08, 0.80), (0.10, 0.42, 0.07), m_vc, WOOD, root, rot=(0.76, 0.0, 0.0), bevel=0.008))

    # Arched rural mailbox body (clean extruded D-arch profile -> zero coplanar z-fighting!)
    def arch_profile(hw: float, bot_z: float, arch_z: float, r: float, segs: int = 12) -> list[tuple[float, float]]:
        pts = [(-hw, bot_z), (hw, bot_z), (hw, arch_z)]
        for i in range(segs + 1):
            ang = i * (math.pi / segs)
            pts.append((math.cos(ang) * r, arch_z + math.sin(ang) * r))
        pts.append((-hw, arch_z))
        return pts

    matte.append(add_prism("BoxBody", arch_profile(0.15, 1.03, 1.21, 0.15, 12), 0.62, m_vc, BLUE, root, loc=(0.0, -0.06, 0.0), bevel=0.008))
    # Cream arched front door cap sitting cleanly in front of -0.37 -> -0.382
    matte.append(add_prism("DoorCream", arch_profile(0.135, 1.045, 1.21, 0.135, 12), 0.032, m_vc, CREAM, root, loc=(0.0, -0.382, 0.0), bevel=0.004))
    matte.append(add_box("NumberPlate", (0.156, -0.06, 1.13), (0.015, 0.28, 0.10), m_vc, CREAM, root, bevel=0.004))

    # Iconic raised red flag on +X side
    matte.append(add_box("FlagStem", (0.168, -0.10, 1.29), (0.018, 0.036, 0.28), m_vc, RED, root, bevel=0.003))
    matte.append(add_box("FlagTip", (0.170, -0.04, 1.41), (0.020, 0.13, 0.09), m_vc, RED, root, bevel=0.004))

    # Metal hinge, pull knob, flag pivot rivet & bracket strap
    metal.append(add_cyl("DoorPull", (0.0, -0.405, 1.27), 0.022, 0.04, m_mt, STEEL, root, rot=(math.pi / 2, 0.0, 0.0), verts=10))
    metal.append(add_box("DoorHinge", (0.0, -0.382, 1.035), (0.22, 0.03, 0.026), m_mt, STEEL, root, bevel=0.004))
    metal.append(add_cyl("FlagPivot", (0.172, -0.10, 1.17), 0.022, 0.032, m_mt, STEEL, root, rot=(0.0, math.pi / 2, 0.0), verts=10))
    metal.append(add_box("MountStrap", (0.0, -0.06, 1.035), (0.33, 0.08, 0.03), m_mt, STEEL, root, bevel=0.004))
    metal.append(add_box("PostCollar", (0.0, 0.12, 0.13), (0.17, 0.17, 0.045), m_mt, STEEL, root, bevel=0.006))

    join_objects_into(matte, "PropMailbox_Matte", root)
    join_objects_into(metal, "PropMailbox_Metal", root)
    ground_and_center_prop(root)
    return root


def build_barn(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """4. Pitched-roof red timber gambrel barn with white X-trim doors & cupola vent (3 meshes)."""
    root = add_empty("PropBarn")
    timber, roof, win = [], [], []
    m_vc, m_mt, m_em = mats["matte"], mats["metal"], mats["emissive"]

    RED = 0x9C2320
    RED_DARK = 0x7A1815
    WHITE = 0xF3EFE4
    CONC = 0x8F96A0
    ROOF = 0x3D434C
    ROOF_TRIM = 0x525B68
    WOOD_DARK = 0x4A2E20
    WIN_GLOW = 0xFFD98A

    # Gambrel cross-section profile in (X, Z), width 8.4m, walls 4.4m, knee 6.6m, peak 8.2m
    gambrel = [
        (-4.2, 0.35),
        (4.2, 0.35),
        (4.2, 4.45),
        (2.55, 6.75),
        (0.0, 8.10),
        (-2.55, 6.75),
        (-4.2, 4.45),
    ]
    timber.append(add_box("Foundation", (0.0, 0.0, 0.18), (8.65, 10.65, 0.36), m_vc, CONC, root, bevel=0.04))
    timber.append(add_prism("BarnBody", gambrel, 10.30, m_vc, RED, root, bevel=0.04))

    # Corner white trim boards + vertical siding battens
    for sx in (-4.18, 4.18):
        for sy in (-5.12, 5.12):
            timber.append(add_box(f"Corner_{sx}_{sy}", (sx, sy, 2.40), (0.24, 0.24, 4.15), m_vc, WHITE, root, bevel=0.015))
    for i in range(-3, 4):
        if i == 0:
            continue
        bx = i * 1.12
        for sy in (-5.16, 5.16):
            timber.append(add_box(f"BattenFB_{i}_{sy}", (bx, sy, 2.40), (0.09, 0.05, 4.05), m_vc, RED_DARK, root))
    for j in range(-4, 5):
        by = j * 1.12
        for sx in (-4.21, 4.21):
            timber.append(add_box(f"BattenLR_{j}_{sx}", (sx, by, 2.40), (0.05, 0.09, 4.05), m_vc, RED_DARK, root))

    # Front (-Y = +Z glTF) & back double sliding X-trim doors + upper hayloft door
    for sy_sgn in (-1.0, 1.0):
        fy = sy_sgn * 5.18
        # Lower double door surround + backing
        timber.append(add_box(f"DoorFrame_{sy_sgn}", (0.0, fy, 1.98), (3.85, 0.14, 3.35), m_vc, WHITE, root, bevel=0.02))
        timber.append(add_box(f"DoorPanel_{sy_sgn}", (0.0, fy + sy_sgn * 0.04, 1.98), (3.42, 0.10, 3.00), m_vc, RED_DARK, root))
        timber.append(add_box(f"DoorCenter_{sy_sgn}", (0.0, fy + sy_sgn * 0.09, 1.98), (0.14, 0.08, 3.05), m_vc, WHITE, root))
        # White X-trim on each door leaf
        for lx in (-0.86, 0.86):
            for ang in (0.52, -0.52):
                timber.append(
                    add_box(f"DoorX_{sy_sgn}_{lx}_{ang}", (lx, fy + sy_sgn * 0.09, 1.98), (0.15, 0.07, 3.25), m_vc, WHITE, root, rot=(0.0, ang, 0.0))
                )
        # Hayloft door
        timber.append(add_box(f"LoftFrame_{sy_sgn}", (0.0, fy, 5.42), (1.76, 0.14, 1.80), m_vc, WHITE, root, bevel=0.02))
        timber.append(add_box(f"LoftPanel_{sy_sgn}", (0.0, fy + sy_sgn * 0.04, 5.42), (1.44, 0.10, 1.48), m_vc, WOOD_DARK, root))
        for ang in (0.76, -0.76):
            timber.append(add_box(f"LoftX_{sy_sgn}_{ang}", (0.0, fy + sy_sgn * 0.09, 5.42), (0.12, 0.07, 1.86), m_vc, WHITE, root, rot=(0.0, ang, 0.0)))

    # Side window frames + warm glowing panes
    for sx_sgn in (-1.0, 1.0):
        for wy in (-2.75, 0.0, 2.75):
            wx = sx_sgn * 4.22
            timber.append(add_box(f"WinFrame_{sx_sgn}_{wy}", (wx, wy, 2.60), (0.14, 1.18, 1.18), m_vc, WHITE, root, bevel=0.015))
            timber.append(add_box(f"WinCrossH_{sx_sgn}_{wy}", (wx + sx_sgn * 0.06, wy, 2.60), (0.05, 0.98, 0.08), m_vc, WHITE, root))
            timber.append(add_box(f"WinCrossV_{sx_sgn}_{wy}", (wx + sx_sgn * 0.06, wy, 2.60), (0.05, 0.08, 0.98), m_vc, WHITE, root))
            win.append(add_box(f"WinPane_{sx_sgn}_{wy}", (wx + sx_sgn * 0.03, wy, 2.60), (0.04, 0.96, 0.96), m_em, WIN_GLOW, root))

    # Gambrel roof slab panels + white bargeboards + steel cupola vent with weathervane
    lower_ang = math.atan2(2.30, 1.65)
    upper_ang = math.atan2(1.35, 2.55)
    for sx_sgn in (-1.0, 1.0):
        # Lower steep slope
        lx, lz = sx_sgn * 3.44, 5.64
        roof.append(
            add_box(f"RoofLow_{sx_sgn}", (lx, 0.0, lz), (3.12, 11.10, 0.24), m_mt, ROOF, root, rot=(0.0, sx_sgn * lower_ang, 0.0), bevel=0.025)
        )
        # Upper gentle slope
        ux, uz = sx_sgn * 1.32, 7.52
        roof.append(
            add_box(f"RoofTop_{sx_sgn}", (ux, 0.0, uz), (3.08, 11.10, 0.24), m_mt, ROOF, root, rot=(0.0, sx_sgn * upper_ang, 0.0), bevel=0.025)
        )
    # Ridge cap
    roof.append(add_box("RidgeCap", (0.0, 0.0, 8.22), (0.50, 11.16, 0.22), m_mt, ROOF_TRIM, root, bevel=0.03))
    # Roof ribs along length
    for ry in (-4.2, -2.1, 0.0, 2.1, 4.2):
        for sx_sgn in (-1.0, 1.0):
            roof.append(add_box(f"RibLow_{sx_sgn}_{ry}", (sx_sgn * 3.52, ry, 5.71), (3.00, 0.14, 0.08), m_mt, ROOF_TRIM, root, rot=(0.0, sx_sgn * lower_ang, 0.0)))
            roof.append(add_box(f"RibTop_{sx_sgn}_{ry}", (sx_sgn * 1.34, ry, 7.62), (2.96, 0.14, 0.08), m_mt, ROOF_TRIM, root, rot=(0.0, sx_sgn * upper_ang, 0.0)))

    # Hayloft pulley beam projecting forward (-Y)
    timber.append(add_box("PulleyBeamF", (0.0, -5.58, 7.22), (0.28, 1.05, 0.24), m_vc, WHITE, root, bevel=0.02))
    roof.append(add_cyl("PulleyWheelF", (0.0, -5.92, 6.96), 0.18, 0.09, m_mt, ROOF_TRIM, root, rot=(0.0, math.pi / 2, 0.0), verts=12))
    # Cupola vent centered on ridge
    timber.append(add_box("CupolaBase", (0.0, 0.0, 8.62), (1.72, 1.72, 1.00), m_vc, WHITE, root, bevel=0.02))
    timber.append(add_box("CupolaLouverX", (0.0, 0.0, 8.70), (1.80, 1.05, 0.56), m_vc, WOOD_DARK, root))
    timber.append(add_box("CupolaLouverY", (0.0, 0.0, 8.70), (1.05, 1.80, 0.56), m_vc, WOOD_DARK, root))
    roof.append(add_cone("CupolaRoof", (0.0, 0.0, 9.48), 1.48, 0.08, 0.90, m_mt, ROOF, root, rot=(0.0, 0.0, math.pi / 4), verts=4, smooth=False))
    roof.append(add_cyl("CupolaRod", (0.0, 0.0, 10.18), 0.032, 0.65, m_mt, ROOF_TRIM, root, verts=8))
    roof.append(add_box("CupolaVane", (0.0, 0.0, 10.42), (0.05, 0.72, 0.14), m_mt, WIN_GLOW, root))

    join_objects_into(timber, "PropBarn_Timber", root)
    join_objects_into(roof, "PropBarn_Roof", root)
    join_objects_into(win, "PropBarn_Windows", root)
    ground_and_center_prop(root)
    return root


def build_silo(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """5. Corrugated galvanized grain silo with domed cap & side ladder (2 meshes)."""
    root = add_empty("PropSilo")
    conc, metal = [], []
    m_vc, m_mt = mats["matte"], mats["metal"]

    CONC = 0x939AA4
    GALV = 0xB4BCC6
    GALV_DARK = 0x8A939E
    STEEL = 0x4E5763

    # Concrete ring foundation pad
    conc.append(add_cyl("SiloBase", (0.0, 0.0, 0.25), 2.28, 0.50, m_vc, CONC, root, verts=20, smooth=False))
    conc.append(add_cyl("SiloApron", (0.0, 0.0, 0.60), 2.08, 0.26, m_vc, CONC, root, verts=20, smooth=True))

    # Main corrugated galvanized barrel
    metal.append(add_cyl("SiloBarrel", (0.0, 0.0, 5.55), 1.98, 9.70, m_mt, GALV, root, verts=18, smooth=True))
    # Horizontal corrugation rings
    for i in range(9):
        rz = 1.15 + i * 1.08
        metal.append(add_torus(f"SiloRing_{i}", (0.0, 0.0, rz), 1.985, 0.048, m_mt, GALV_DARK, root, maj_segs=16, min_segs=4))
    # Upper eaves rim collar + ribbed domed cap + vent finial
    metal.append(add_cyl("SiloEave", (0.0, 0.0, 10.42), 2.12, 0.20, m_mt, GALV_DARK, root, verts=18))
    metal.append(add_sphere("SiloDome", (0.0, 0.0, 10.44), (2.02, 2.02, 1.88), m_mt, GALV, root, segs=16, rings=8, smooth=True))
    for k in range(4):
        ang = k * (math.pi / 4.0)
        metal.append(add_torus(f"DomeRib_{k}", (0.0, 0.0, 10.44), 2.01, 0.04, m_mt, GALV_DARK, root, rot=(math.pi / 2, 0.0, ang), maj_segs=14, min_segs=4))
    metal.append(add_cyl("SiloVent", (0.0, 0.0, 12.44), 0.34, 0.34, m_mt, STEEL, root, verts=10))
    metal.append(add_cone("SiloVentCap", (0.0, 0.0, 12.70), 0.44, 0.08, 0.24, m_mt, GALV_DARK, root, verts=10))

    # Exterior unloading chute + lower hopper lip (tucked behind ladder rails at Y=-2.42)
    metal.append(add_box("SiloChute", (0.0, -2.06, 5.20), (0.86, 0.62, 8.60), m_mt, GALV_DARK, root, bevel=0.04))
    metal.append(add_box("SiloHopperLip", (0.0, -2.24, 0.78), (0.94, 0.26, 0.28), m_mt, STEEL, root, rot=(0.24, 0.0, 0.0), bevel=0.02))
    # Ladder rails + rungs + safety hoops
    for sx in (-0.24, 0.24):
        metal.append(add_box(f"LadderRail_{sx}", (sx, -2.42, 5.25), (0.055, 0.055, 9.60), m_mt, STEEL, root))
    for r in range(14):
        rz = 0.90 + r * 0.68
        metal.append(add_box(f"LadderRung_{r}", (0.0, -2.42, rz), (0.50, 0.04, 0.04), m_mt, STEEL, root))
    for h in range(3):
        hz = 3.40 + h * 2.50
        metal.append(add_torus(f"LadderCage_{h}", (0.0, -2.44, hz), 0.42, 0.028, m_mt, STEEL, root, maj_segs=10, min_segs=4))

    join_objects_into(conc, "PropSilo_Concrete", root)
    join_objects_into(metal, "PropSilo_Metal", root)
    ground_and_center_prop(root)
    return root


def build_streetlamp(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """6. Tapered dark-steel arched highway lamp post with warm emissive lantern hood (2 meshes)."""
    root = add_empty("PropStreetlamp")
    metal, glow = [], []
    m_mt, m_em = mats["metal"], mats["emissive"]

    STEEL = 0x262C36
    STEEL_TRIM = 0x3A4352
    WARM = 0xFFE6A3

    # Heavy octagonal pedestal base + corner mounting gussets anchored cleanly at (0,0,0)
    metal.append(add_cyl("LampFoot", (0.0, 0.0, 0.08), 0.34, 0.16, m_mt, STEEL, root, verts=8, smooth=False))
    for i in range(4):
        ga = i * (math.pi * 0.5)
        metal.append(add_box(f"LampGusset_{i}", (math.cos(ga) * 0.24, math.sin(ga) * 0.24, 0.22), (0.14, 0.05, 0.24), m_mt, STEEL_TRIM, root, rot=(0.0, 0.0, ga)))
    metal.append(add_cyl("LampPedestal", (0.0, 0.0, 0.54), 0.22, 0.80, m_mt, STEEL, root, verts=8, smooth=False))
    metal.append(add_cyl("LampCollar", (0.0, 0.0, 0.98), 0.20, 0.12, m_mt, STEEL_TRIM, root, verts=12))
    # Tapered vertical shaft
    metal.append(add_cone("LampPole", (0.0, 0.0, 3.20), 0.145, 0.085, 4.40, m_mt, STEEL, root, verts=12, smooth=True))
    metal.append(add_cyl("LampTopCollar", (0.0, 0.0, 5.42), 0.115, 0.12, m_mt, STEEL_TRIM, root, verts=12))

    # Graceful arched gooseneck arm reaching forward toward -Y (+Z glTF)
    arm_pts = [
        (0.0, 0.0, 5.40),
        (0.0, -0.22, 5.95),
        (0.0, -0.78, 6.26),
        (0.0, -1.48, 6.22),
        (0.0, -1.96, 6.08),
    ]
    metal.append(add_tube_curve("LampArm", arm_pts, 0.068, m_mt, STEEL, root, res=3, ring_res=2))
    # Beveled lantern hood housing
    metal.append(add_box("LampHood", (0.0, -2.04, 6.05), (0.46, 0.82, 0.16), m_mt, STEEL, root, bevel=0.04))
    metal.append(add_box("LampHoodCap", (0.0, -1.96, 6.14), (0.34, 0.56, 0.09), m_mt, STEEL_TRIM, root, bevel=0.025))

    # Recessed warm emissive diffuser lens
    glow.append(add_box("LampLens", (0.0, -2.06, 5.95), (0.34, 0.66, 0.07), m_em, WARM, root, bevel=0.015))

    join_objects_into(metal, "PropStreetlamp_Metal", root)
    join_objects_into(glow, "PropStreetlamp_Glow", root)
    ground_and_center_prop(root, center_xy=False)
    return root


def build_dumpster(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """7. Beveled green/rust industrial dumpster with slanted black plastic lids (2 meshes)."""
    root = add_empty("PropDumpster")
    steel, plastic = [], []
    m_vc = mats["matte"]

    GREEN = 0x256140
    GREEN_DARK = 0x1A472F
    RUST = 0x7E4226
    BLACK = 0x181B20
    WHEEL = 0x262930

    # Caster wheels / skids grounded at Z=0
    for wx in (-0.90, 0.90):
        for wy in (-0.54, 0.54):
            steel.append(add_box(f"WheelFork_{wx}_{wy}", (wx, wy, 0.10), (0.10, 0.12, 0.10), m_vc, RUST, root))
            steel.append(add_cyl(f"Caster_{wx}_{wy}", (wx, wy, 0.07), 0.07, 0.06, m_vc, WHEEL, root, rot=(0.0, math.pi / 2, 0.0), verts=10))

    # Slanted dumpster tub (back wall taller than front wall, facing -Y = +Z glTF)
    tub_profile = [(-0.68, 0.14), (0.68, 0.14), (0.72, 1.38), (-0.72, 1.06)]
    # Rotate profile so X is depth axis then rotate +90deg around Z
    tub = add_prism("DumpsterTub", tub_profile, 2.18, m_vc, GREEN, root, rot=(0.0, 0.0, math.pi / 2), bevel=0.03)
    # Apply subtle rust-at-bottom / green-body vertex color gradient!
    def dumpster_col(v, nrm):
        g = hex_to_linear(GREEN)
        gd = hex_to_linear(GREEN_DARK)
        rs = hex_to_linear(RUST)
        t_low = max(0.0, min(1.0, (0.48 - v.z) / 0.34))
        patch = 0.5 + 0.5 * math.sin(v.x * 4.5 + v.y * 6.0)
        base = lerp_lin(g, gd, 0.25 * (1.0 - max(0.0, nrm.z)))
        return lerp_lin(base, rs, t_low * (0.45 + 0.45 * patch))

    bpy.context.view_layer.update()
    paint_obj_vc_fn(tub, dumpster_col)
    steel.append(tub)

    # Reinforced vertical ribs, top lip flange & side fork-lift pockets
    for rx in (-0.92, -0.32, 0.32, 0.92):
        steel.append(add_box(f"RibF_{rx}", (rx, -0.71, 0.62), (0.08, 0.06, 0.86), m_vc, GREEN_DARK, root, bevel=0.01))
        steel.append(add_box(f"RibB_{rx}", (rx, 0.71, 0.76), (0.08, 0.06, 1.14), m_vc, GREEN_DARK, root, bevel=0.01))
    for sgn in (-1.0, 1.0):
        steel.append(add_box(f"ForkPocket_{sgn}", (sgn * 1.12, 0.0, 0.74), (0.12, 0.28, 0.20), m_vc, RUST, root, bevel=0.015))
    steel.append(add_box("TopRimF", (0.0, -0.73, 1.06), (2.26, 0.10, 0.07), m_vc, RUST, root, bevel=0.012))
    steel.append(add_box("TopRimB", (0.0, 0.73, 1.38), (2.26, 0.10, 0.07), m_vc, GREEN_DARK, root, bevel=0.012))

    # Slanted dual ribbed black plastic hinged lids + lift handles
    lid_tilt = math.atan2(0.32, 1.44)
    for lx in (-0.54, 0.54):
        plastic.append(add_box(f"Lid_{lx}", (lx, 0.0, 1.28), (1.03, 1.50, 0.09), m_vc, BLACK, root, rot=(lid_tilt, 0.0, 0.0), bevel=0.025))
        for rb in (-0.28, 0.0, 0.28):
            plastic.append(add_box(f"LidRib_{lx}_{rb}", (lx + rb, 0.0, 1.335), (0.06, 1.36, 0.045), m_vc, BLACK, root, rot=(lid_tilt, 0.0, 0.0), bevel=0.01))
        plastic.append(add_box(f"LidHandle_{lx}", (lx, -0.66, 1.15), (0.28, 0.09, 0.05), m_vc, WHEEL, root, rot=(lid_tilt, 0.0, 0.0), bevel=0.01))
    plastic.append(add_cyl("HingeBar", (0.0, 0.74, 1.40), 0.032, 2.24, m_vc, WHEEL, root, rot=(0.0, math.pi / 2, 0.0), verts=10))

    join_objects_into(steel, "PropDumpster_Steel", root)
    join_objects_into(plastic, "PropDumpster_Plastic", root)
    ground_and_center_prop(root)
    return root


def build_lighthouse(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """8. Red-and-white striped coastal lighthouse with stone base, gallery rail, lantern room & warm beacon (3 meshes)."""
    root = add_empty("PropLighthouse")
    tower, metal, beacon = [], [], []
    m_vc, m_mt, m_em = mats["matte"], mats["metal"], mats["emissive"]

    STONE = 0x7A7E86
    STONE_DARK = 0x5C6068
    WHITE = 0xF3F0E8
    RED = 0xC82824
    IRON = 0x262B34
    WOOD_DOOR = 0x543622
    BEACON = 0xFFE394

    # Stepped octagonal stone base + coastal doorway facing -Y (+Z glTF)
    tower.append(add_cyl("StonePlinth1", (0.0, 0.0, 0.45), 3.10, 0.90, m_vc, STONE_DARK, root, verts=12, smooth=False))
    tower.append(add_cyl("StonePlinth2", (0.0, 0.0, 1.35), 2.75, 1.00, m_vc, STONE, root, verts=12, smooth=False))
    tower.append(add_cyl("StoneRim", (0.0, 0.0, 1.92), 2.86, 0.20, m_vc, STONE_DARK, root, verts=16, smooth=False))
    # Entry porch vestibule & recessed door
    tower.append(add_box("EntryHouse", (0.0, -2.65, 1.65), (1.76, 1.50, 2.50), m_vc, STONE, root, bevel=0.05))
    tower.append(add_box("EntryRoof", (0.0, -2.68, 2.98), (1.94, 1.68, 0.22), m_vc, RED, root, rot=(0.18, 0.0, 0.0), bevel=0.03))
    tower.append(add_box("EntryDoorFrame", (0.0, -3.41, 1.48), (0.98, 0.12, 1.88), m_vc, WHITE, root, bevel=0.02))
    tower.append(add_box("EntryDoor", (0.0, -3.45, 1.45), (0.78, 0.10, 1.72), m_vc, WOOD_DOOR, root))

    # Striped tapered masonry tower bands (alternating white / red, seamlessly joined!)
    bands = [
        (2.00, 4.30, 2.55, 2.34, WHITE),
        (4.30, 6.60, 2.34, 2.13, RED),
        (6.60, 8.90, 2.13, 1.92, WHITE),
        (8.90, 11.20, 1.92, 1.72, RED),
        (11.20, 13.40, 1.72, 1.54, WHITE),
    ]
    for idx, (z0, z1, r1, r2, col) in enumerate(bands):
        tower.append(add_cone(f"Band_{idx}", (0.0, 0.0, (z0 + z1) * 0.5), r1, r2, z1 - z0, m_vc, col, root, verts=22, smooth=True))
    # Small recessed porthole windows on white bands
    for wy_sgn in (-1.0, 1.0):
        for z_win, r_win in ((5.45, 2.22), (10.05, 1.80)):
            tower.append(add_box(f"TowerWinFrame_{wy_sgn}_{z_win}", (0.0, wy_sgn * r_win, z_win), (0.58, 0.22, 0.72), m_vc, WHITE, root, bevel=0.02))
            beacon.append(add_box(f"TowerWinPane_{wy_sgn}_{z_win}", (0.0, wy_sgn * (r_win + 0.08), z_win), (0.38, 0.08, 0.52), m_em, BEACON, root))

    # Corbeled gallery deck & lantern parapet + red iron dome roof
    tower.append(add_cone("CorbelFlare", (0.0, 0.0, 13.68), 1.54, 2.25, 0.60, m_vc, STONE_DARK, root, verts=20, smooth=True))
    tower.append(add_cyl("GalleryDeck", (0.0, 0.0, 14.08), 2.38, 0.26, m_vc, STONE, root, verts=20, smooth=False))
    tower.append(add_cyl("LanternBase", (0.0, 0.0, 14.60), 1.48, 0.84, m_vc, RED, root, verts=20, smooth=True))
    tower.append(add_cyl("LanternCapRing", (0.0, 0.0, 16.70), 1.54, 0.20, m_vc, RED, root, verts=20, smooth=True))
    tower.append(add_sphere("LanternDome", (0.0, 0.0, 16.78), (1.46, 1.46, 1.15), m_vc, RED, root, segs=16, rings=8, smooth=True))
    metal.append(add_cyl("FinialSpire", (0.0, 0.0, 18.08), 0.16, 0.50, m_mt, IRON, root, verts=10))
    metal.append(add_sphere("FinialBall", (0.0, 0.0, 18.36), (0.18, 0.18, 0.18), m_mt, IRON, root, segs=10, rings=6))

    # Metal gallery guardrail posts, dual handrail rings, lantern mullions
    metal.append(add_torus("RailTop", (0.0, 0.0, 15.05), 2.26, 0.045, m_mt, IRON, root, maj_segs=18, min_segs=4))
    metal.append(add_torus("RailMid", (0.0, 0.0, 14.62), 2.26, 0.032, m_mt, IRON, root, maj_segs=18, min_segs=4))
    for i in range(12):
        ang = i * (math.pi * 2 / 12)
        metal.append(add_cyl(f"RailPost_{i}", (math.cos(ang) * 2.26, math.sin(ang) * 2.26, 14.62), 0.038, 0.88, m_mt, IRON, root, verts=6))
    for i in range(8):
        ang = i * (math.pi * 2 / 8)
        metal.append(add_cyl(f"Mullion_{i}", (math.cos(ang) * 1.38, math.sin(ang) * 1.38, 15.82), 0.045, 1.66, m_mt, IRON, root, verts=6))
    metal.append(add_cyl("DoorKnob", (0.28, -3.52, 1.42), 0.04, 0.08, m_mt, IRON, root, rot=(math.pi / 2, 0.0, 0.0), verts=8))

    # Warm glowing beacon glass room + intense inner Fresnel core
    beacon.append(add_cyl("BeaconGlass", (0.0, 0.0, 15.82), 1.34, 1.62, m_em, BEACON, root, verts=20, smooth=True))

    join_objects_into(tower, "PropLighthouse_Tower", root)
    join_objects_into(metal, "PropLighthouse_Metal", root)
    join_objects_into(beacon, "PropLighthouse_Beacon", root)
    ground_and_center_prop(root)
    return root


def build_boulder(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """9. Stylized faceted PNW granite boulder cluster with moss/snow vertex color variation (1 mesh)."""
    root = add_empty("PropBoulder")
    m_rock = mats["rock"]

    specs = [
        ("HeroRock", (0.0, 0.0, 0.82), (1.42, 1.18, 1.12), (0.18, -0.14, 0.35), 2, 11),
        ("SideRockA", (1.26, 0.36, 0.56), (0.88, 0.82, 0.78), (-0.22, 0.25, 1.05), 1, 23),
        ("SideRockB", (-1.18, -0.44, 0.44), (0.76, 0.72, 0.62), (0.30, 0.12, 2.20), 1, 37),
        ("ChipA", (0.62, -0.96, 0.22), (0.42, 0.38, 0.28), (0.15, 0.32, 0.8), 1, 53),
        ("ChipB", (-0.64, 0.88, 0.24), (0.48, 0.42, 0.32), (-0.18, -0.25, 1.6), 1, 71),
    ]

    rocks = []
    for name, loc, scale, rot, subdiv, seed in specs:
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=subdiv, radius=1.0, location=loc, rotation=rot)
        obj = bpy.context.active_object
        obj.name = name
        obj.scale = scale
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        # Deterministic stylized facet displacement (no external RNG drift)
        for v in obj.data.vertices:
            p = v.co
            n = (
                math.sin(p.x * 2.1 + seed) * math.cos(p.y * 1.9 + seed * 0.5) * 0.14
                + math.sin(p.z * 2.8 - seed * 0.3) * 0.09
            )
            v.co = v.co * (1.0 + n)
            # Flatten bottom slightly so clusters embed naturally on terrain
            if v.co.z < 0.04:
                v.co.z = 0.0
        recalc_normals(obj)
        for poly in obj.data.polygons:
            poly.use_smooth = False
        ensure_uv_name(obj)
        rocks.append(obj)

    joined = join_objects_into(rocks, "PropBoulder_Rock", root)
    ground_and_center_prop(root)

    # Apply PNW granite -> wet base -> mossy ledge -> subtle frost/snow crest vertex colors
    BASE_DARK = hex_to_linear(0x32373E)
    GRANITE_MID = hex_to_linear(0x6C747E)
    GRANITE_LIGHT = hex_to_linear(0x9BA3AC)
    MOSS = hex_to_linear(0x4A7336)
    FROST = hex_to_linear(0xE8EEF4)

    def rock_color(v, nrm):
        h_t = max(0.0, min(1.0, v.z / 1.60))
        up = max(0.0, nrm.z)
        col = lerp_lin(BASE_DARK, GRANITE_MID, min(1.0, h_t * 1.45))
        col = lerp_lin(col, GRANITE_LIGHT, 0.35 * max(0.0, nrm.x * 0.4 + nrm.y * -0.4 + up * 0.6))
        moss_mask = max(0.0, (up - 0.38) * 2.2) * (0.50 + 0.50 * (0.5 + 0.5 * math.sin(v.x * 3.1 + v.y * 2.4)))
        if h_t < 0.72:
            col = lerp_lin(col, MOSS, min(0.85, moss_mask))
        else:
            frost_mask = max(0.0, (up - 0.55) * 2.8) * min(1.0, (h_t - 0.66) * 3.0)
            col = lerp_lin(col, FROST, min(0.75, frost_mask))
        return col

    joined.data.materials.clear()
    joined.data.materials.append(m_rock)
    paint_obj_vc_fn(joined, rock_color)
    return root


def build_gas_canopy(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """10. ~16m x 10m x 5.2m beveled steel-truss 'OPE! & GO' canopy (3 meshes: Pillars, Roof, Lights)."""
    root = add_empty("PropGasCanopy")
    pillars, roof, lights = [], [], []
    m_vc, m_cap, m_em = mats["matte"], mats["canopy_atlas"], mats["emissive"]

    CREAM = 0xF2E8CF
    RED = 0xC62828
    STEEL = 0x363E4A
    CONC = 0x8F96A0
    YELLOW = 0xF5BD24
    LED = 0xFFF7E0

    # UV swatches in prop_canopy_atlas.png (top row -> v in [0.5, 1.0])
    UV_CREAM = (0.04, 0.56, 0.21, 0.94)
    UV_RED = (0.29, 0.56, 0.46, 0.94)
    UV_YELLOW = (0.54, 0.56, 0.71, 0.94)
    UV_STEEL = (0.79, 0.56, 0.96, 0.94)
    UV_SIGN = (0.0, 0.0, 1.0, 0.5)

    # Separate Pillar Group Mesh (4 sturdy corner pillars grounded at Z=0 up to Z=4.34)
    for sx in (-6.5, 6.5):
        for sy in (-3.5, 3.5):
            # Octagonal concrete crash base
            pillars.append(add_cyl(f"CrashBase_{sx}_{sy}", (sx, sy, 0.36), 0.56, 0.72, m_vc, CONC, root, verts=12, smooth=False))
            pillars.append(add_cyl(f"CrashCap_{sx}_{sy}", (sx, sy, 0.74), 0.58, 0.08, m_vc, YELLOW, root, verts=12, smooth=False))
            # Sturdy cream steel column w/ red stripe & bolted top capital
            pillars.append(add_box(f"Col_{sx}_{sy}", (sx, sy, 2.52), (0.68, 0.68, 3.52), m_vc, CREAM, root, bevel=0.05))
            pillars.append(add_box(f"ColBand_{sx}_{sy}", (sx, sy, 1.65), (0.72, 0.72, 0.34), m_vc, RED, root, bevel=0.03))
            pillars.append(add_box(f"ColTop_{sx}_{sy}", (sx, sy, 4.24), (0.94, 0.94, 0.20), m_vc, STEEL, root, bevel=0.03))

    # Roof & Steel-Truss Deck (total footprint 16.0m x 10.0m, height 4.30..5.20m)
    # Main insulated cream canopy deck
    roof.append(add_box("CanopyRoofDeck", (0.0, 0.0, 4.78), (15.80, 9.80, 0.76), m_cap, None, root, bevel=0.06, uv_rect=UV_CREAM))
    # Outer beveled red top fascia lip & yellow lower pinstripe band (16.0 x 10.0)
    roof.append(add_box("FasciaRedTop", (0.0, 0.0, 5.10), (16.00, 10.00, 0.20), m_cap, None, root, bevel=0.03, uv_rect=UV_RED))
    roof.append(add_box("FasciaRedBot", (0.0, 0.0, 4.38), (16.00, 10.00, 0.16), m_cap, None, root, bevel=0.025, uv_rect=UV_RED))
    roof.append(add_box("FasciaYellow", (0.0, 0.0, 4.50), (15.96, 9.96, 0.08), m_cap, None, root, bevel=0.01, uv_rect=UV_YELLOW))
    # Exposed dark-steel underside truss beams + diagonal corner knee braces
    for ty in (-3.5, 0.0, 3.5):
        roof.append(add_box(f"BeamX_{ty}", (0.0, ty, 4.34), (14.40, 0.28, 0.18), m_cap, None, root, bevel=0.015, uv_rect=UV_STEEL))
    for tx in (-6.5, -2.2, 2.2, 6.5):
        roof.append(add_box(f"BeamY_{tx}", (tx, 0.0, 4.34), (0.28, 8.20, 0.18), m_cap, None, root, bevel=0.015, uv_rect=UV_STEEL))
    for sx in (-6.5, 6.5):
        sgn_x = -1.0 if sx > 0 else 1.0
        for sy in (-3.5, 3.5):
            roof.append(add_box(f"KneeBrace_{sx}_{sy}", (sx + sgn_x * 0.58, sy, 3.88), (0.16, 0.20, 1.12), m_cap, None, root, rot=(0.0, sgn_x * 0.72, 0.0), bevel=0.01, uv_rect=UV_STEEL))

    # Crisp 'OPE! & GO' fascia banner signs on BOTH long faces (-Y front & +Y back) + side faces
    roof.append(
        add_uv_plane("SignFront", (0.0, -4.935, 4.78), 5.40, 0.62, m_cap, root, rot=(math.pi / 2, 0.0, 0.0), uv_rect=UV_SIGN)
    )
    roof.append(
        add_uv_plane("SignBack", (0.0, 4.935, 4.78), 5.40, 0.62, m_cap, root, rot=(math.pi / 2, 0.0, math.pi), uv_rect=UV_SIGN)
    )
    roof.append(
        add_uv_plane("SignLeft", (-7.935, 0.0, 4.78), 4.20, 0.62, m_cap, root, rot=(math.pi / 2, 0.0, -math.pi / 2), uv_rect=UV_SIGN)
    )
    roof.append(
        add_uv_plane("SignRight", (7.935, 0.0, 4.78), 4.20, 0.62, m_cap, root, rot=(math.pi / 2, 0.0, math.pi / 2), uv_rect=UV_SIGN)
    )

    # Recessed LED soffit downlight panels flush on underside (6 panels)
    for lx in (-4.35, 0.0, 4.35):
        for ly in (-1.75, 1.75):
            lights.append(add_box(f"Downlight_{lx}_{ly}", (lx, ly, 4.37), (2.20, 1.15, 0.05), m_em, LED, root, bevel=0.01))
    # Subtle warm yellow glowing corner trim strips on underside rim
    for sy in (-4.96, 4.96):
        lights.append(add_box(f"TrimGlow_{sy}", (0.0, sy, 4.50), (15.60, 0.04, 0.045), m_em, YELLOW, root))

    join_objects_into(pillars, "PropGasCanopy_Pillars", root)
    join_objects_into(roof, "PropGasCanopy_Roof", root)
    join_objects_into(lights, "PropGasCanopy_Lights", root)
    ground_and_center_prop(root)
    return root


# ---------------------------------------------------------------------------
# Export, GLB Inspection & Cycles Verification Renders
# ---------------------------------------------------------------------------
def inspect_glb(glb_path: Path) -> None:
    data = glb_path.read_bytes()
    magic, version, length = struct.unpack_from("<4sII", data, 0)
    assert magic == b"glTF" and version == 2, f"Invalid GLB header: {magic} v{version}"
    chunk_len, chunk_type = struct.unpack_from("<II", data, 12)
    assert chunk_type == 0x4E4F534A, "First chunk is not JSON"
    gltf = json.loads(data[20 : 20 + chunk_len].decode("utf-8"))
    nodes = gltf.get("nodes", [])
    meshes = gltf.get("meshes", [])
    mats = gltf.get("materials", [])
    print(f"GLB size: {len(data) / 1024:.1f} KB ({len(data) / (1024 * 1024):.3f} MB), nodes={len(nodes)}, meshes={len(meshes)}, materials={len(mats)}")
    assert len(data) < 1_200_000, f"GLB exceeds 1.2 MB budget: {len(data)} bytes"
    vc_count = 0
    for m in meshes:
        for prim in m.get("primitives", []):
            if "COLOR_0" in prim.get("attributes", {}):
                vc_count += 1
    print(f"Primitives with COLOR_0: {vc_count}")
    roots = [n for n in nodes if n.get("name", "").startswith("Prop") and "_" not in n.get("name", "")]
    for r in roots:
        child_names = [nodes[ci].get("name") for ci in r.get("children", [])]
        print(f"  root {r['name']}: {len(child_names)} meshes -> {child_names}")
        assert len(child_names) <= 3, f"{r['name']} exceeds <=3 meshes: {child_names}"


def print_prop_bounds(roots: list[bpy.types.Object]) -> None:
    print("Bounding dimensions in exported glTF coordinates (W=X, H=Y, D=Z, grounded minY):")
    bpy.context.view_layer.update()
    for r in roots:
        xs, ys, zs = [], [], []
        mesh_count = 0
        for c in r.children_recursive:
            if c.type != "MESH":
                continue
            mesh_count += 1
            for corner in c.bound_box:
                wc = c.matrix_world @ mathutils.Vector(corner)
                xs.append(wc.x)
                ys.append(-wc.y)  # Blender -Y -> glTF +Z
                zs.append(wc.z)   # Blender +Z -> glTF +Y
        w = max(xs) - min(xs)
        h = max(zs) - min(zs)
        d = max(ys) - min(ys)
        min_y = min(zs)
        print(f"  {r.name}: W={w:.2f}m x H={h:.2f}m x D={d:.2f}m | meshes={mesh_count} | glTF minY={min_y:.4f}m")


def setup_studio_world(scene: bpy.types.Scene) -> None:
    world = bpy.data.worlds.new("PropStudio")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.58, 0.65, 0.74, 1.0)
    bg.inputs[1].default_value = 1.15
    bpy.ops.object.light_add(type="SUN", location=(10.0, -14.0, 16.0), rotation=(0.68, 0.22, -0.58))
    sun = bpy.context.active_object
    sun.data.energy = 3.2
    sun.data.angle = 0.08
    bpy.ops.object.light_add(type="AREA", location=(-10.0, -10.0, 8.0), rotation=(1.05, 0.0, 0.72))
    fill = bpy.context.active_object
    fill.data.energy = 900.0
    fill.data.size = 10.0
    fill.data.color = (0.85, 0.92, 1.0)


def render_contact_sheet_and_closeups() -> None:
    """Re-import exported world_props.glb into a clean Cycles studio and render contact sheet + hero close-ups."""
    clear_scene()
    scene = bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=str(OUT_GLB))
    setup_studio_world(scene)

    mat_floor = make_vc_mat("StudioFloor", metallic=0.05, roughness=0.55)
    mat_ped = make_vc_mat("StudioPedestal", metallic=0.08, roughness=0.45)

    # Grab all 10 top-level Prop* empties
    props = {}
    for o in bpy.data.objects:
        if o.parent is None and o.name.startswith("Prop") and "_" not in o.name:
            props[o.name] = o

    # 1) Contact Sheet: 5 cols x 2 rows, each normalized nicely onto a uniform 3.4m x 3.4m pedestal bay
    grid_order = [
        "PropGasPump", "PropHydrant", "PropMailbox", "PropDumpster", "PropBoulder",
        "PropStreetlamp", "PropBarn", "PropSilo", "PropLighthouse", "PropGasCanopy",
    ]
    bay_w = 4.6
    bay_d = 5.4
    add_box("Floor", (0.0, 0.0, -0.10), (34.0, 22.0, 0.16), mat_floor, 0x2B303A)

    saved_transforms = {}
    for idx, pname in enumerate(grid_order):
        r = props[pname]
        col = idx % 5
        row = idx // 5
        cx = (col - 2) * bay_w
        cy = (0.5 - row) * bay_d
        saved_transforms[pname] = (r.location.copy(), r.scale.copy(), r.rotation_euler.copy())

        # Compute raw bbox
        bpy.context.view_layer.update()
        xs, ys, zs = [], [], []
        for c in r.children_recursive:
            if c.type != "MESH":
                continue
            for corner in c.bound_box:
                wc = c.matrix_world @ mathutils.Vector(corner)
                xs.append(wc.x)
                ys.append(wc.y)
                zs.append(wc.z)
        dim = max(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs))
        sc = 2.95 / max(dim, 0.1)
        r.scale = (sc, sc, sc)
        # Rotate slightly 3/4 toward front camera (-Y)
        r.rotation_mode = "XYZ"
        r.rotation_euler = (0.0, 0.0, -0.45)
        r.location = (cx, cy, 0.0)
        add_box(f"Ped_{pname}", (cx, cy, -0.02), (3.8, 3.8, 0.04), mat_ped, 0x3A414E)

    bpy.ops.object.camera_add(location=(0.0, -25.8, 12.2))
    cam = bpy.context.active_object
    scene.camera = cam
    target = mathutils.Vector((0.0, 0.0, 1.30))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 35.0

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 28
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 920
    scene.render.filepath = str(CONTACT_SHEET_PATH)
    bpy.ops.render.render(write_still=True)
    print(f"Rendered contact sheet: {CONTACT_SHEET_PATH}")

    # 2) Close-up showcase: PropGasCanopy + PropGasPump + PropLighthouse at real world scale!
    for pname, r in props.items():
        r.hide_render = True
        for c in r.children_recursive:
            c.hide_render = True
    for o in list(bpy.data.objects):
        if o.name.startswith("Ped_"):
            o.hide_render = True

    def unhide(name: str, loc: tuple[float, float, float], rot_z: float = 0.0) -> None:
        r = props[name]
        r.location = loc
        r.scale = (1.0, 1.0, 1.0)
        r.rotation_mode = "XYZ"
        r.rotation_euler = (0.0, 0.0, rot_z)
        r.hide_render = False
        for c in r.children_recursive:
            c.hide_render = False

    # Place unique instances side-by-side cleanly: Canopy centered, Pump right in front, Lighthouse flanking right, Hydrant/Mailbox foreground
    unhide("PropGasCanopy", (-2.0, 0.0, 0.0), rot_z=-0.22)
    unhide("PropGasPump", (-1.0, -4.6, 0.0), rot_z=-0.35)
    unhide("PropHydrant", (1.2, -5.0, 0.0), rot_z=-0.25)
    unhide("PropMailbox", (2.6, -5.0, 0.0), rot_z=-0.35)
    unhide("PropLighthouse", (11.5, 4.5, 0.0), rot_z=-0.52)

    cam.location = (4.5, -27.5, 7.6)
    target = mathutils.Vector((2.0, 0.5, 6.2))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 27.0
    scene.cycles.samples = 28
    scene.render.resolution_x = 1440
    scene.render.resolution_y = 840
    scene.render.filepath = str(CLOSEUP_PATH)
    bpy.ops.render.render(write_still=True)
    print(f"Rendered hero close-ups: {CLOSEUP_PATH}")


def main() -> None:
    clear_scene()
    canopy_tex, pump_tex = generate_textures()

    mats = {
        "matte": make_vc_mat("PropMatte", metallic=0.05, roughness=0.68),
        "metal": make_vc_mat("PropMetal", metallic=0.80, roughness=0.28),
        "rock": make_vc_mat("PropRock", metallic=0.02, roughness=0.88),
        "emissive": make_vc_mat("PropEmissive", metallic=0.0, roughness=0.18, emission_strength=4.5, use_vc_emission=True),
        "canopy_atlas": make_tex_mat("PropCanopyAtlas", canopy_tex, metallic=0.18, roughness=0.38, emission_strength=0.16),
        "pump_dial": make_tex_mat("PropPumpDial", pump_tex, metallic=0.08, roughness=0.22, emission_strength=1.25),
    }

    roots = [
        build_gas_pump(mats),
        build_hydrant(mats),
        build_mailbox(mats),
        build_barn(mats),
        build_silo(mats),
        build_streetlamp(mats),
        build_dumpster(mats),
        build_lighthouse(mats),
        build_boulder(mats),
        build_gas_canopy(mats),
    ]

    print_prop_bounds(roots)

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
    render_contact_sheet_and_closeups()


if __name__ == "__main__":
    main()
