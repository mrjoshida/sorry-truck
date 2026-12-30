"""Shared headless Blender 5.3.1 UV/PBR texture synthesis, glTF ORM wiring,
anchor empties, Draco+WebP export, and 2x2 Cycles lookdev contact-sheet rendering.

Convention: +Y forward, +Z up, +X right, ground at Z = 0.0 (exports with export_yup=True
to Three.js -Z forward, +Y up).
"""
from __future__ import annotations

import math
from pathlib import Path
from typing import Callable

import bmesh
import bpy
import mathutils
import numpy as np


# ---------------------------------------------------------------------------
# Internal glTF / Blender image & node helpers
# ---------------------------------------------------------------------------

def _get_or_create_gltf_settings_group() -> bpy.types.NodeTree:
    name = "glTF Settings"
    existing = bpy.data.node_groups.get(name)
    if existing is not None:
        return existing
    ng = bpy.data.node_groups.new(name=name, type="ShaderNodeTree")
    ng.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    return ng


def _pack_rgba_image(name: str, rgba_01: np.ndarray, colorspace: str = "sRGB", alpha: bool = False) -> bpy.types.Image:
    h, w, c = rgba_01.shape
    if c == 3:
        ones = np.ones((h, w, 1), dtype=np.float32)
        rgba_01 = np.concatenate([rgba_01.astype(np.float32), ones], axis=-1)
    else:
        rgba_01 = rgba_01.astype(np.float32)
    rgba_01 = np.clip(rgba_01, 0.0, 1.0)
    existing = bpy.data.images.get(name)
    if existing is not None:
        bpy.data.images.remove(existing)
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=alpha, float_buffer=False)
    img.colorspace_settings.name = colorspace
    # Blender image buffers are bottom-to-top
    img.pixels.foreach_set(np.flipud(rgba_01).ravel())
    img.pack()
    return img


def _tileable_fbm(res: int, seed: int, octaves: tuple[int, ...] = (4, 8, 16, 32)) -> np.ndarray:
    """Fast periodic (tileable) multi-octave value noise in [0, 1]."""
    rng = np.random.default_rng(seed)
    acc = np.zeros((res, res), dtype=np.float32)
    amp = 0.5
    norm = 0.0
    coords = np.linspace(0.0, 1.0, res, endpoint=False, dtype=np.float32)
    yy, xx = np.meshgrid(coords, coords, indexing="ij")
    for freq in octaves:
        grid = rng.random((freq, freq), dtype=np.float32)
        fx = xx * freq
        fy = yy * freq
        x0 = np.floor(fx).astype(np.int32) % freq
        y0 = np.floor(fy).astype(np.int32) % freq
        x1 = (x0 + 1) % freq
        y1 = (y0 + 1) % freq
        tx = fx - np.floor(fx)
        ty = fy - np.floor(fy)
        sx = tx * tx * (3.0 - 2.0 * tx)
        sy = ty * ty * (3.0 - 2.0 * ty)
        v00 = grid[y0, x0]
        v10 = grid[y0, x1]
        v01 = grid[y1, x0]
        v11 = grid[y1, x1]
        top = v00 * (1.0 - sx) + v10 * sx
        bot = v01 * (1.0 - sx) + v11 * sx
        acc += (top * (1.0 - sy) + bot * sy) * amp
        norm += amp
        amp *= 0.5
    return acc / max(1e-6, norm)


def _tileable_streaks(res: int, seed: int, axis: str = "x", freq_cross: int = 96, freq_along: int = 6) -> np.ndarray:
    """Brushed metal or wear streak map in [0, 1], tileable."""
    rng = np.random.default_rng(seed)
    fh, fw = (freq_cross, freq_along) if axis == "x" else (freq_along, freq_cross)
    grid = rng.random((fh, fw), dtype=np.float32)
    ys = np.linspace(0.0, fh, res, endpoint=False, dtype=np.float32)
    xs = np.linspace(0.0, fw, res, endpoint=False, dtype=np.float32)
    yy, xx = np.meshgrid(ys, xs, indexing="ij")
    y0 = np.floor(yy).astype(np.int32) % fh
    x0 = np.floor(xx).astype(np.int32) % fw
    y1 = (y0 + 1) % fh
    x1 = (x0 + 1) % fw
    sy = yy - np.floor(yy)
    sx = xx - np.floor(xx)
    top = grid[y0, x0] * (1.0 - sx) + grid[y0, x1] * sx
    bot = grid[y1, x0] * (1.0 - sx) + grid[y1, x1] * sx
    return top * (1.0 - sy) + bot * sy


def height_to_normal_rgba(height_01: np.ndarray, strength: float = 2.0) -> np.ndarray:
    """Convert periodic [0, 1] heightfield (top-down array) into OpenGL (+Y up) tangent normal RGBA [0, 1]."""
    h = height_01.astype(np.float32)
    # Central difference with wrap (tileable). Note array row 0 is top (+V), so dH/dV uses flip sign.
    dhdx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * 0.5 * strength
    dhdy = (np.roll(h, 1, axis=0) - np.roll(h, -1, axis=0)) * 0.5 * strength
    nx = -dhdx
    ny = -dhdy
    nz = np.ones_like(h)
    inv_len = 1.0 / np.maximum(1e-6, np.sqrt(nx * nx + ny * ny + nz * nz))
    rgba = np.empty((h.shape[0], h.shape[1], 4), dtype=np.float32)
    rgba[..., 0] = nx * inv_len * 0.5 + 0.5
    rgba[..., 1] = ny * inv_len * 0.5 + 0.5
    rgba[..., 2] = nz * inv_len * 0.5 + 0.5
    rgba[..., 3] = 1.0
    return np.clip(rgba, 0.0, 1.0)


def build_pbr_material(
    name: str,
    base_rgba: np.ndarray,
    ao_01: np.ndarray,
    rough_01: np.ndarray,
    metal_01: np.ndarray,
    normal_rgba: np.ndarray | None = None,
    normal_strength: float = 1.0,
    emission_rgba: tuple[float, float, float, float] | None = None,
    emission_strength: float = 0.0,
    use_img_alpha: bool = False,
    clearcoat: float = 0.0,
    clearcoat_rough: float = 0.08,
) -> bpy.types.Material:
    """Create a glTF-native Principled BSDF material with BaseColor, packed ORM (R=AO, G=Rough, B=Metal), and Normal."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")

    # 1. BaseColor image
    base_img = _pack_rgba_image(f"{name}_BaseColor", base_rgba, colorspace="sRGB", alpha=use_img_alpha)
    tex_base = nt.nodes.new("ShaderNodeTexImage")
    tex_base.image = base_img
    tex_base.location = (-600, 320)
    nt.links.new(tex_base.outputs["Color"], bsdf.inputs["Base Color"])
    if use_img_alpha:
        nt.links.new(tex_base.outputs["Alpha"], bsdf.inputs["Alpha"])
        if hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"

    # 2. Packed ORM image (R=AO, G=Roughness, B=Metallic)
    h, w = ao_01.shape
    orm = np.empty((h, w, 4), dtype=np.float32)
    orm[..., 0] = np.clip(ao_01, 0.0, 1.0)
    orm[..., 1] = np.clip(rough_01, 0.02, 1.0)
    orm[..., 2] = np.clip(metal_01, 0.0, 1.0)
    orm[..., 3] = 1.0
    orm_img = _pack_rgba_image(f"{name}_ORM", orm, colorspace="Non-Color", alpha=False)
    tex_orm = nt.nodes.new("ShaderNodeTexImage")
    tex_orm.image = orm_img
    tex_orm.location = (-600, 0)
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    sep.mode = "RGB"
    sep.location = (-300, 0)
    nt.links.new(tex_orm.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    # Wire R channel to glTF Settings node group Occlusion socket so glTF exporter packs occlusionTexture
    gltf_out = nt.nodes.new("ShaderNodeGroup")
    gltf_out.node_tree = _get_or_create_gltf_settings_group()
    gltf_out.location = (-20, 260)
    nt.links.new(sep.outputs["Red"], gltf_out.inputs["Occlusion"])

    # 3. Tangent Normal map
    if normal_rgba is not None:
        norm_img = _pack_rgba_image(f"{name}_Normal", normal_rgba, colorspace="Non-Color", alpha=False)
        tex_norm = nt.nodes.new("ShaderNodeTexImage")
        tex_norm.image = norm_img
        tex_norm.location = (-600, -320)
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = normal_strength
        nmap.location = (-300, -320)
        nt.links.new(tex_norm.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    if clearcoat > 0.0 and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = clearcoat
        bsdf.inputs["Coat Roughness"].default_value = clearcoat_rough

    if emission_rgba is not None and emission_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = emission_rgba
        bsdf.inputs["Emission Strength"].default_value = emission_strength

    return mat


# ---------------------------------------------------------------------------
# High-craft procedural PBR material library
# ---------------------------------------------------------------------------

def make_pbr_paint_mat(
    name: str,
    base_rgb: tuple[float, float, float],
    flake_amp: float = 0.06,
    roughness_range: tuple[float, float] = (0.18, 0.34),
    metallic: float = 0.65,
    panel_lines: bool = True,
    wear: float = 0.14,
    decal_fn: Callable[[np.ndarray, np.ndarray, np.ndarray], None] | None = None,
    res: int = 1024,
    seed: int = 11,
    emission_rgba: tuple[float, float, float, float] | None = None,
    emission_strength: float = 0.0,
    clearcoat: float = 0.72,
    clearcoat_rough: float = 0.09,
) -> bpy.types.Material:
    """Metallic flake clearcoat automotive paint with optional panel seams, edge wear, and decal callback."""
    fbm = _tileable_fbm(res, seed, (4, 8, 16, 32, 64))
    rng = np.random.default_rng(seed + 101)
    flake = (rng.random((res, res), dtype=np.float32) - 0.5) * 2.0 * flake_amp

    base = np.empty((res, res, 4), dtype=np.float32)
    base[..., 0] = base_rgb[0] + (fbm - 0.5) * 0.08 + flake
    base[..., 1] = base_rgb[1] + (fbm - 0.5) * 0.08 + flake
    base[..., 2] = base_rgb[2] + (fbm - 0.5) * 0.08 + flake
    base[..., 3] = 1.0

    r0, r1 = roughness_range
    rough = r0 + fbm * (r1 - r0) + np.abs(flake) * 0.45
    metal = np.full((res, res), metallic, dtype=np.float32)
    ao = 0.90 + fbm * 0.10
    height = 0.5 + fbm * 0.08 + flake * 0.18

    if panel_lines:
        seam_mask = np.zeros((res, res), dtype=np.float32)
        for idx in (res // 4, res // 2, (3 * res) // 4):
            seam_mask[max(0, idx - 1):min(res, idx + 2), :] = 1.0
            seam_mask[:, max(0, idx - 1):min(res, idx + 2)] = 1.0
        # Subtle rivet dots flanking seams
        rivet_step = max(32, res // 16)
        yy, xx = np.mgrid[0:res, 0:res]
        near_h = np.minimum(np.abs(yy - res // 4), np.abs(yy - (3 * res) // 4))
        rivet_d = np.sqrt(((xx % rivet_step) - rivet_step * 0.5) ** 2 + (near_h - 10) ** 2)
        rivets = np.clip(1.0 - rivet_d / 3.0, 0.0, 1.0)
        ao = ao * (1.0 - 0.34 * seam_mask) * (1.0 - 0.16 * rivets)
        base[..., :3] *= (1.0 - 0.28 * seam_mask[..., None])
        rough = np.clip(rough + 0.16 * seam_mask, 0.05, 1.0)
        height = height - 0.38 * seam_mask + 0.22 * rivets

    if wear > 0.0:
        grime = np.clip((fbm - 0.58) / 0.42, 0.0, 1.0) * wear
        base[..., :3] = base[..., :3] * (1.0 - grime[..., None] * 0.45) + np.array([0.34, 0.31, 0.27], dtype=np.float32) * (grime[..., None] * 0.45)
        rough = np.clip(rough + grime * 0.55, 0.05, 1.0)
        metal = np.clip(metal - grime * 0.55, 0.0, 1.0)

    if decal_fn is not None:
        decal_fn(base, rough, metal)

    norm = height_to_normal_rgba(height, strength=2.6)
    return build_pbr_material(
        name,
        base,
        ao,
        rough,
        metal,
        normal_rgba=norm,
        normal_strength=0.95,
        emission_rgba=emission_rgba,
        emission_strength=emission_strength,
        clearcoat=clearcoat,
        clearcoat_rough=clearcoat_rough,
    )


def make_pbr_paint_from_image(
    name: str,
    image_path: Path,
    metallic: float = 0.68,
    roughness_range: tuple[float, float] = (0.18, 0.34),
    normal_strength: float = 0.85,
    wear: float = 0.10,
    seed: int = 19,
    use_img_alpha: bool = False,
    clearcoat: float = 0.65,
) -> bpy.types.Material:
    """Pair an existing packed PNG decal/albedo with synthesized tileable ORM and micro-detail normal maps."""
    if not image_path.exists():
        raise FileNotFoundError(f"Missing texture image for {name}: {image_path}")
    img = bpy.data.images.load(str(image_path), check_existing=True)
    img.pack()
    w, h = img.size[0], img.size[1]
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    base_rgba = np.flipud(px.reshape((h, w, 4))).copy()
    bpy.data.images.remove(img)

    res = min(1024, max(256, max(w, h)))
    fbm = _tileable_fbm(res, seed, (4, 8, 16, 32))
    r0, r1 = roughness_range
    rough = r0 + fbm * (r1 - r0)
    if wear > 0.0:
        grime = np.clip((fbm - 0.62) / 0.38, 0.0, 1.0) * wear
        rough = np.clip(rough + grime * 0.45, 0.05, 1.0)
    metal = np.full((res, res), metallic, dtype=np.float32)
    ao = 0.88 + fbm * 0.12
    norm = height_to_normal_rgba(0.5 + fbm * 0.12, strength=1.9)
    return build_pbr_material(
        name,
        base_rgba,
        ao,
        rough,
        metal,
        normal_rgba=norm,
        normal_strength=normal_strength,
        use_img_alpha=use_img_alpha,
        clearcoat=clearcoat,
    )


def make_pbr_chrome_mat(
    name: str,
    tint_rgb: tuple[float, float, float] = (0.94, 0.95, 0.98),
    brush_amp: float = 0.05,
    heat_blue: bool = False,
    res: int = 512,
    seed: int = 23,
) -> bpy.types.Material:
    """Polished or brushed chrome / titanium with optional heat-blued exhaust gradient."""
    streaks = _tileable_streaks(res, seed, axis="x", freq_cross=128, freq_along=6)
    base = np.empty((res, res, 4), dtype=np.float32)
    for c in range(3):
        base[..., c] = tint_rgb[c] * (1.0 - brush_amp * 0.5 + streaks * brush_amp)
    base[..., 3] = 1.0
    if heat_blue:
        v = np.linspace(0.0, 1.0, res, dtype=np.float32)[:, None]
        # Amber -> violet -> cobalt heat bluing near exhaust bend
        amber = np.exp(-((v - 0.25) / 0.16) ** 2)
        violet = np.exp(-((v - 0.52) / 0.14) ** 2)
        cobalt = np.exp(-((v - 0.78) / 0.18) ** 2)
        base[..., 0] = np.clip(base[..., 0] * (1.0 - 0.35 * violet - 0.65 * cobalt) + 0.12 * amber, 0.0, 1.0)
        base[..., 1] = np.clip(base[..., 1] * (1.0 - 0.45 * violet - 0.30 * cobalt) - 0.10 * amber, 0.0, 1.0)
        base[..., 2] = np.clip(base[..., 2] * (1.0 + 0.12 * cobalt + 0.06 * violet) - 0.28 * amber, 0.0, 1.0)
    rough = np.clip(0.08 + streaks * (0.08 + brush_amp * 0.6), 0.05, 0.35)
    metal = np.full((res, res), 0.97, dtype=np.float32)
    ao = 0.94 + streaks * 0.06
    norm = height_to_normal_rgba(0.5 + streaks * 0.14, strength=1.5)
    return build_pbr_material(name, base, ao, rough, metal, normal_rgba=norm, normal_strength=0.45)


def make_pbr_metal_mat(
    name: str,
    base_rgb: tuple[float, float, float] = (0.20, 0.22, 0.26),
    metallic: float = 0.88,
    scratch_amp: float = 0.18,
    rust: float = 0.0,
    res: int = 512,
    seed: int = 31,
) -> bpy.types.Material:
    """Machined dark iron, gunmetal, anodized gold, or weathered steel with scratches and optional rust."""
    fbm = _tileable_fbm(res, seed, (4, 8, 16, 32))
    scr = _tileable_streaks(res, seed + 7, axis="x", freq_cross=96, freq_along=8)
    base = np.empty((res, res, 4), dtype=np.float32)
    for c in range(3):
        base[..., c] = base_rgb[c] * (0.86 + 0.24 * fbm) + (scr - 0.5) * scratch_amp * 0.22
    base[..., 3] = 1.0
    rough = np.clip(0.32 + fbm * 0.24 + (scr - 0.5) * 0.14, 0.12, 0.92)
    metal = np.full((res, res), metallic, dtype=np.float32)
    ao = 0.82 + fbm * 0.18
    height = 0.5 + fbm * 0.18 + (scr - 0.5) * scratch_amp * 0.45

    if rust > 0.0:
        rm = np.clip((fbm - (0.62 - rust * 0.26)) / 0.28, 0.0, 1.0)
        rust_col = np.array([0.46, 0.20, 0.08], dtype=np.float32)
        base[..., :3] = base[..., :3] * (1.0 - rm[..., None]) + rust_col * rm[..., None]
        rough = np.clip(rough + rm * 0.45, 0.12, 0.96)
        metal = np.clip(metal * (1.0 - rm * 0.85), 0.0, 1.0)
        ao = ao * (1.0 - 0.22 * rm)
        height = height + rm * 0.16

    norm = height_to_normal_rgba(height, strength=2.6)
    return build_pbr_material(name, base, ao, rough, metal, normal_rgba=norm, normal_strength=0.90)


def make_pbr_tire_mat(
    name: str,
    tread_style: str = "sport",
    res: int = 512,
    seed: int = 41,
) -> bpy.types.Material:
    """Vulcanized rubber tire with carved tread normal & crevice AO ('knobby', 'sport', or 'slick')."""
    yy, xx = np.mgrid[0:res, 0:res].astype(np.float32)
    u = xx / res
    v = yy / res
    fbm = _tileable_fbm(res, seed, (8, 16, 32))

    if tread_style == "knobby":
        lug_u = np.sin(u * math.tau * 8.0) > -0.15
        lug_v = np.sin(v * math.tau * 18.0 + (np.floor(u * 8.0) % 2) * math.pi * 0.5) > -0.10
        tread = (lug_u & lug_v).astype(np.float32)
        # Smooth shoulders slightly
        tread = tread * 0.85 + 0.15
    elif tread_style == "slick":
        groove1 = np.abs(np.sin(u * math.tau * 6.0)) < 0.07
        groove2 = np.abs(np.sin(u * math.tau * 2.0)) < 0.05
        tread = 1.0 - np.clip(groove1.astype(np.float32) * 0.6 + groove2.astype(np.float32) * 0.8, 0.0, 0.85)
    else:
        # Swept chevron sport sipes
        chevron = np.sin((v * 20.0 + np.abs(u - 0.5) * 14.0) * math.pi)
        center = np.abs(u - 0.5) < 0.025
        groove = (chevron < -0.58) | center
        tread = np.where(groove, 0.15, 1.0).astype(np.float32)

    base = np.empty((res, res, 4), dtype=np.float32)
    # Dark vulcanized rubber with split satin sidewall vs scuffed contact tread
    sidewall = np.clip((np.abs(u - 0.5) - 0.24) / 0.14, 0.0, 1.0)
    lum = 0.015 + fbm * 0.012 + (tread - 0.5) * 0.011 + sidewall * 0.005
    base[..., 0] = lum
    base[..., 1] = lum * 1.02
    base[..., 2] = lum * 1.08
    base[..., 3] = 1.0
    ao = 0.34 + tread * 0.66
    tread_rough = np.clip(0.72 + fbm * 0.13 + (1.0 - tread) * 0.08, 0.68, 0.90)
    side_rough = np.clip(0.38 + fbm * 0.12, 0.36, 0.54)
    rough = tread_rough * (1.0 - sidewall) + side_rough * sidewall
    metal = np.full((res, res), 0.03, dtype=np.float32)
    norm = height_to_normal_rgba(tread * 0.86 + fbm * 0.14, strength=4.8 if tread_style == "knobby" else 3.6)
    return build_pbr_material(name, base, ao, rough, metal, normal_rgba=norm, normal_strength=1.20)


def make_pbr_leather_mat(
    name: str,
    base_rgb: tuple[float, float, float] = (0.14, 0.09, 0.06),
    stitch: bool = True,
    res: int = 512,
    seed: int = 53,
) -> bpy.types.Material:
    """Grained leather saddle / biker jacket with optional quilted diamond stitching."""
    fbm = _tileable_fbm(res, seed, (8, 16, 32, 64))
    pebble = _tileable_fbm(res, seed + 5, (32, 64, 128))
    base = np.empty((res, res, 4), dtype=np.float32)
    for c in range(3):
        base[..., c] = base_rgb[c] * (0.76 + 0.38 * fbm + 0.16 * pebble)
    base[..., 3] = 1.0
    ao = 0.80 + fbm * 0.20
    rough = np.clip(0.56 + pebble * 0.26 + (1.0 - fbm) * 0.12, 0.42, 0.92)
    metal = np.full((res, res), 0.02, dtype=np.float32)
    height = 0.5 + pebble * 0.28 + fbm * 0.18

    if stitch:
        yy, xx = np.mgrid[0:res, 0:res].astype(np.float32)
        d1 = np.abs(np.sin((xx + yy) / res * math.pi * 8.0))
        d2 = np.abs(np.sin((xx - yy) / res * math.pi * 8.0))
        seam = np.exp(-((np.minimum(d1, d2)) / 0.06) ** 2)
        height = height - seam * 0.42
        ao = ao * (1.0 - 0.38 * seam)
        base[..., :3] *= (1.0 - 0.32 * seam[..., None])
        # Subtle warm thread dashes
        dash = (np.sin(((xx + yy) / res) * math.tau * 32.0) > 0.2).astype(np.float32)
        thread = (np.minimum(d1, d2) < 0.024).astype(np.float32) * dash
        base[..., 0] = np.clip(base[..., 0] + thread * 0.28, 0.0, 1.0)
        base[..., 1] = np.clip(base[..., 1] + thread * 0.22, 0.0, 1.0)
        base[..., 2] = np.clip(base[..., 2] + thread * 0.12, 0.0, 1.0)

    norm = height_to_normal_rgba(height, strength=3.0)
    return build_pbr_material(name, base, ao, rough, metal, normal_rgba=norm, normal_strength=1.05)


def make_pbr_carbon_mat(
    name: str,
    tint_rgb: tuple[float, float, float] = (0.055, 0.062, 0.075),
    res: int = 512,
    seed: int = 61,
) -> bpy.types.Material:
    """Fine 2x2 twill carbon fiber weave with crisp clearcoat sheen."""
    yy, xx = np.mgrid[0:res, 0:res].astype(np.float32)
    cell = max(4, res // 128)
    iu = np.floor(xx / cell).astype(np.int32)
    iv = np.floor(yy / cell).astype(np.int32)
    twill = ((iu + iv) % 4) < 2
    fu = (xx % cell) / cell
    fv = (yy % cell) / cell
    warp = np.sin(fu * math.pi)
    weft = np.sin(fv * math.pi)
    weave = np.where(twill, warp, weft).astype(np.float32)
    lum = np.where(twill, 0.82 + 0.28 * warp, 0.62 + 0.24 * weft).astype(np.float32)

    base = np.empty((res, res, 4), dtype=np.float32)
    for c in range(3):
        base[..., c] = tint_rgb[c] * lum
    base[..., 3] = 1.0
    ao = 0.78 + weave * 0.22
    rough = np.clip(0.16 + (1.0 - weave) * 0.20, 0.12, 0.42)
    metal = np.full((res, res), 0.22, dtype=np.float32)
    norm = height_to_normal_rgba(weave, strength=1.4)
    return build_pbr_material(name, base, ao, rough, metal, normal_rgba=norm, normal_strength=0.42, clearcoat=0.92, clearcoat_rough=0.05)


def make_ruby_taillight_mat(name: str = "RubyTaillight") -> bpy.types.Material:
    """Deep ruby-crimson DOT taillight lens material tuned to avoid AgX salmon washout."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.58, 0.008, 0.008, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.18
    bsdf.inputs["Roughness"].default_value = 0.08
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.04
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.012, 0.004, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 1.4
    return mat


def make_amber_marker_mat(name: str = "AmberMarker") -> bpy.types.Material:
    """Deep saturated amber marker lamp glass tuned to avoid AgX peach/cream washout."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.85, 0.26, 0.008, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.15
    bsdf.inputs["Roughness"].default_value = 0.10
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.95
        bsdf.inputs["Coat Roughness"].default_value = 0.05
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.28, 0.006, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 1.6
    return mat


def make_curved_fender(
    name: str,
    wheel_center: tuple[float, float, float],
    radius: float,
    width: float,
    start_deg: float,
    end_deg: float,
    thickness: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
    segs: int = 24,
) -> bpy.types.Object:
    """Smooth stamped-steel curved fender shell with rolled side lips hugging a wheel arc.

    Angles are measured around X axis from top (+Z = 0 deg) toward front (+Y = +90 deg) / rear (-Y = -90 deg).
    """
    cx, cy, cz = wheel_center
    bm = bmesh.new()
    hw = width * 0.5
    lip_drop = min(0.065, width * 0.18)
    cross_pts = [
        (-hw, -lip_drop),
        (-hw * 0.72, 0.0),
        (0.0, lip_drop * 0.28),
        (hw * 0.72, 0.0),
        (hw, -lip_drop),
    ]
    rows = []
    for i in range(segs + 1):
        t = i / segs
        ang = math.radians(start_deg + t * (end_deg - start_deg))
        # Taper width and drop lip gracefully near the front & rear tips
        tip_taper = 0.78 + 0.22 * math.sin(t * math.pi)
        row = []
        for x_off, r_off in cross_pts:
            r = radius + r_off * tip_taper
            x = cx + x_off * tip_taper
            y = cy + math.sin(ang) * r
            z = cz + math.cos(ang) * r
            row.append(bm.verts.new((x, y, z)))
        rows.append(row)
    for i in range(segs):
        r0, r1 = rows[i], rows[i + 1]
        for j in range(len(cross_pts) - 1):
            f = bm.faces.new((r0[j], r0[j + 1], r1[j + 1], r1[j]))
            f.smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(f"{name}Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    sol = obj.modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = thickness
    sol.offset = 1.0
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sol.name)
    add_weighted_bevel(obj, width=min(0.010, thickness * 0.35), segments=2, angle_limit_deg=40.0)
    unwrap_uv_smart(obj)
    obj.parent = parent
    return obj


def make_brake_rotor(
    name: str,
    loc: tuple[float, float, float],
    outer_r: float,
    inner_r: float,
    thickness: float,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
    verts: int = 32,
) -> bpy.types.Object:
    """Hollow ring brake rotor extruded along X so wheel spokes stay clearly visible."""
    cx, cy, cz = loc
    hx = thickness * 0.5
    bm = bmesh.new()
    lo_o, lo_i, hi_o, hi_i = [], [], [], []
    for k in range(verts):
        a = (k / verts) * math.tau
        sy, sz = math.sin(a), math.cos(a)
        lo_o.append(bm.verts.new((cx - hx, cy + sy * outer_r, cz + sz * outer_r)))
        lo_i.append(bm.verts.new((cx - hx, cy + sy * inner_r, cz + sz * inner_r)))
        hi_o.append(bm.verts.new((cx + hx, cy + sy * outer_r, cz + sz * outer_r)))
        hi_i.append(bm.verts.new((cx + hx, cy + sy * inner_r, cz + sz * inner_r)))
    for k in range(verts):
        kn = (k + 1) % verts
        for quad in (
            (hi_i[k], hi_o[k], hi_o[kn], hi_i[kn]),
            (lo_o[k], lo_i[k], lo_i[kn], lo_o[kn]),
            (lo_o[k], lo_o[kn], hi_o[kn], hi_o[k]),
            (hi_i[k], hi_i[kn], lo_i[kn], lo_i[k]),
        ):
            f = bm.faces.new(quad)
            f.smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(f"{name}Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    unwrap_uv_smart(obj)
    obj.parent = parent
    return obj


def assert_ground_contact(glb_name: str, mn_z: float, tol: float = 0.015) -> None:
    """Print ground-contact check and fail loudly if exported wheel grounding regresses."""
    print(f"[GROUND CHECK] {glb_name}: min.z={mn_z:.4f} (tol +/- {tol:.4f})")
    if abs(mn_z) > tol:
        raise ValueError(f"Ground contact regression on {glb_name}: min.z={mn_z:.4f} exceeds +/- {tol:.4f}")


def make_pbr_bone_mat(
    name: str,
    base_albedo_path: Path | None = None,
    tint_rgb: tuple[float, float, float] = (0.91, 0.86, 0.75),
    res: int = 512,
    seed: int = 71,
) -> bpy.types.Material:
    """Aged skull bone with micro-pores, subtle suture crevices, and matte-to-satin ORM."""
    fbm = _tileable_fbm(res, seed, (4, 8, 16, 32, 64))
    pores = _tileable_fbm(res, seed + 13, (32, 64, 128))
    if base_albedo_path is not None and base_albedo_path.exists():
        img = bpy.data.images.load(str(base_albedo_path), check_existing=True)
        img.pack()
        w, h = img.size[0], img.size[1]
        px = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        base = np.flipud(px.reshape((h, w, 4))).copy()
    else:
        base = np.empty((res, res, 4), dtype=np.float32)
        for c in range(3):
            base[..., c] = tint_rgb[c] * (0.84 + 0.22 * fbm)
        base[..., 3] = 1.0
    ao = 0.76 + fbm * 0.24
    rough = np.clip(0.42 + (1.0 - fbm) * 0.24 + pores * 0.14, 0.28, 0.86)
    metal = np.full((res, res), 0.02, dtype=np.float32)
    norm = height_to_normal_rgba(0.5 + fbm * 0.24 - pores * 0.16, strength=2.6)
    return build_pbr_material(name, base, ao, rough, metal, normal_rgba=norm, normal_strength=0.95)


# ---------------------------------------------------------------------------
# Geometry & UV modifiers
# ---------------------------------------------------------------------------

def add_weighted_bevel(obj: bpy.types.Object, width: float = 0.015, segments: int = 3, angle_limit_deg: float = 32.0) -> bpy.types.Object:
    """Apply clean angle-limited bevel + smooth shading + weighted normals for crisp hard-surface reflections."""
    if obj.type != "MESH":
        return obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(angle_limit_deg)
    mod.harden_normals = False
    bpy.ops.object.modifier_apply(modifier=mod.name)
    for p in obj.data.polygons:
        p.use_smooth = True
    try:
        wn = obj.modifiers.new("WeightedNormal", "WEIGHTED_NORMAL")
        wn.keep_sharp = True
        bpy.ops.object.modifier_apply(modifier=wn.name)
    except RuntimeError:
        pass
    return obj


def subdivide_smooth(obj: bpy.types.Object, levels: int = 1) -> bpy.types.Object:
    if obj.type != "MESH" or levels <= 0:
        return obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    sub = obj.modifiers.new("Subsurf", "SUBSURF")
    sub.levels = levels
    sub.render_levels = levels
    bpy.ops.object.modifier_apply(modifier=sub.name)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def unwrap_uv_smart(obj: bpy.types.Object, angle_limit_deg: float = 60.0, island_margin: float = 0.025) -> bpy.types.Object:
    """Create non-degenerate single UVMap layer via smart projection with box-UV fallback."""
    if obj.type != "MESH" or not obj.data.polygons:
        return obj
    mesh = obj.data
    while len(mesh.uv_layers) > 1:
        mesh.uv_layers.remove(mesh.uv_layers[-1])
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    else:
        mesh.uv_layers[0].name = "UVMap"
    mesh.uv_layers.active_index = 0
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    try:
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(
            angle_limit=math.radians(angle_limit_deg),
            island_margin=island_margin,
            area_weight=0.0,
            correct_aspect=True,
            scale_to_bounds=True,
        )
        bpy.ops.object.mode_set(mode="OBJECT")
    except RuntimeError:
        if obj.mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        uv_data = mesh.uv_layers[0].data
        for poly in mesh.polygons:
            n = poly.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            for li in poly.loop_indices:
                v = mesh.vertices[mesh.loops[li].vertex_index].co
                if ax >= ay and ax >= az:
                    uv_data[li].uv = (v.y * 0.45 + 0.5, v.z * 0.45 + 0.5)
                elif ay >= ax and ay >= az:
                    uv_data[li].uv = (v.x * 0.45 + 0.5, v.z * 0.45 + 0.5)
                else:
                    uv_data[li].uv = (v.x * 0.45 + 0.5, v.y * 0.45 + 0.5)
    return obj


# ---------------------------------------------------------------------------
# Shared Hog Rash Bike Anchor Contract
# ---------------------------------------------------------------------------

def add_hog_rash_anchors(
    root: bpy.types.Object,
    wheel_pivot_fl: bpy.types.Object,
    seat_loc: tuple[float, float, float],
    grip_l_local: tuple[float, float, float],
    grip_r_local: tuple[float, float, float],
    footpeg_l_loc: tuple[float, float, float],
    footpeg_r_loc: tuple[float, float, float],
    holster_l_loc: tuple[float, float, float],
    holster_r_loc: tuple[float, float, float],
    exhaust_l_loc: tuple[float, float, float] | None = None,
    exhaust_r_loc: tuple[float, float, float] | None = None,
) -> dict[str, bpy.types.Object]:
    """Attach canonical Hog Rash rider/weapon/exhaust anchor empties without duplicating existing StackTipL/R."""
    def _empty(nm: str, loc: tuple[float, float, float], parent: bpy.types.Object) -> bpy.types.Object:
        existing = bpy.data.objects.get(nm)
        if existing is not None:
            return existing
        e = bpy.data.objects.new(nm, None)
        e.empty_display_type = "PLAIN_AXES"
        e.empty_display_size = 0.14
        e.location = loc
        bpy.context.collection.objects.link(e)
        e.parent = parent
        return e

    out = {
        "RiderSeatAnchor": _empty("RiderSeatAnchor", seat_loc, root),
        "GripLeftAnchor": _empty("GripLeftAnchor", grip_l_local, wheel_pivot_fl),
        "GripRightAnchor": _empty("GripRightAnchor", grip_r_local, wheel_pivot_fl),
        "FootpegLeftAnchor": _empty("FootpegLeftAnchor", footpeg_l_loc, root),
        "FootpegRightAnchor": _empty("FootpegRightAnchor", footpeg_r_loc, root),
        "WeaponHolsterL": _empty("WeaponHolsterL", holster_l_loc, root),
        "WeaponHolsterR": _empty("WeaponHolsterR", holster_r_loc, root),
    }
    if exhaust_l_loc is not None:
        out["ExhaustTipL"] = _empty("ExhaustTipL", exhaust_l_loc, root)
    if exhaust_r_loc is not None:
        out["ExhaustTipR"] = _empty("ExhaustTipR", exhaust_r_loc, root)
    return out


# ---------------------------------------------------------------------------
# Draco + WebP glTF 2.0 Exporter
# ---------------------------------------------------------------------------

def export_optimized_glb(
    filepath: Path,
    use_draco: bool = True,
    image_quality: int = 85,
    export_animations: bool = False,
    export_skins: bool = False,
) -> int:
    """Export current scene to compressed GLB (Draco + WebP) via Blender 5.3.1 native C++ exporters."""
    filepath.parent.mkdir(parents=True, exist_ok=True)
    # Triangulate n-gon caps so glTF exporter computes MikkTSpace TANGENT attributes for all UV normal-mapped meshes
    for obj in list(bpy.data.objects):
        if obj.type != "MESH" or not obj.data.polygons:
            continue
        has_ngon = any(len(p.vertices) > 4 for p in obj.data.polygons)
        if not has_ngon:
            continue
        bm_t = bmesh.new()
        bm_t.from_mesh(obj.data)
        bmesh.ops.triangulate(bm_t, faces=bm_t.faces, quad_method="BEAUTY", ngon_method="BEAUTY")
        bm_t.to_mesh(obj.data)
        bm_t.free()
        obj.data.update()

    kwargs: dict[str, object] = {
        "filepath": str(filepath),
        "export_format": "GLB",
        "export_yup": True,
        "export_apply": False,
        "export_texcoords": True,
        "export_normals": True,
        "export_tangents": True,
        "export_materials": "EXPORT",
        "export_image_format": "WEBP",
        "export_image_quality": image_quality,
        "export_draco_mesh_compression_enable": use_draco,
        "export_draco_mesh_compression_level": 6,
        "export_draco_position_quantization": 14,
        "export_draco_normal_quantization": 10,
        "export_draco_texcoord_quantization": 12,
        "export_animations": export_animations,
        "export_skins": export_skins,
    }
    if export_animations:
        kwargs["export_animation_mode"] = "NLA_TRACKS"
    bpy.ops.export_scene.gltf(**kwargs)
    size_bytes = filepath.stat().st_size
    print(f"Exported optimized GLB: {filepath} ({size_bytes / 1024:.1f} KB, draco={use_draco}, webp_q={image_quality})")
    return size_bytes


# ---------------------------------------------------------------------------
# 2x2 Cycles Lookdev Sheet Renderer (re-imports actual exported .glb)
# ---------------------------------------------------------------------------

def _write_png_from_rgba(path: Path, rgba_u8: np.ndarray) -> None:
    h, w, _ = rgba_u8.shape
    img = bpy.data.images.new("__sheet_tmp", width=w, height=h, alpha=False)
    flipped = np.flipud(rgba_u8).astype(np.float32) / 255.0
    img.pixels.foreach_set(flipped.ravel())
    img.filepath_raw = str(path)
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def render_turntable_sheet(
    glb_path: Path,
    out_png: Path,
    samples: int = 24,
    panel_w: int = 800,
    panel_h: int = 450,
    hide_groups: tuple[str, ...] = ("DamageStage1", "DamageStage2", "HeadlightsBroken", "HeadlightBrokenL", "HeadlightBrokenR"),
    distance_scale: float = 1.0,
) -> Path:
    """Re-import exported .glb into a dusk-lit Cycles studio and stitch 4 angles into a 1600x900 2x2 PNG sheet."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.resolution_x = panel_w
    scene.render.resolution_y = panel_h
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    try:
        scene.view_settings.view_transform = "AgX"
        try:
            scene.view_settings.look = "AgX - Punchy"
        except Exception as err:
            print(f"[lookdev] AgX - Punchy unavailable ({err}), using AgX - Medium High Contrast")
            scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception as err:
        print(f"[lookdev] AgX view transform unavailable ({err}), keeping default")

    bpy.ops.import_scene.gltf(filepath=str(glb_path))

    # Hide damage groups for clean hero shot
    def _hide_rec(obj: bpy.types.Object) -> None:
        obj.hide_render = True
        for c in obj.children:
            _hide_rec(c)

    for nm in hide_groups:
        o = bpy.data.objects.get(nm)
        if o is not None:
            _hide_rec(o)

    # Compute visible mesh bounding box
    bpy.context.view_layer.update()
    pts: list[mathutils.Vector] = []
    lowest: list[tuple[float, str]] = []
    for o in bpy.data.objects:
        if o.type == "MESH" and not o.hide_render:
            mw = o.matrix_world
            world_vs = [mw @ v.co for v in o.data.vertices]
            if not world_vs:
                continue
            o_min_z = min(p.z for p in world_vs)
            lowest.append((o_min_z, o.name))
            pts.append(mathutils.Vector((min(p.x for p in world_vs), min(p.y for p in world_vs), o_min_z)))
            pts.append(mathutils.Vector((max(p.x for p in world_vs), max(p.y for p in world_vs), max(p.z for p in world_vs))))
    if pts:
        mn = mathutils.Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
        mx = mathutils.Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
        center = (mn + mx) * 0.5
        span = max(0.8, (mx - mn).length)
        lowest.sort(key=lambda t: t[0])
        print("[LOWEST MESHES]", ", ".join(f"{nm}:{z:.4f}" for z, nm in lowest[:4]))
        assert_ground_contact(glb_path.name, mn.z, tol=0.015)
    else:
        center = mathutils.Vector((0.0, 0.0, 1.0))
        span = 3.0

    # Studio dusk sweep floor
    bpy.ops.mesh.primitive_plane_add(size=max(24.0, span * 10.0), location=(center.x, center.y, 0.0))
    floor = bpy.context.active_object
    fmat = bpy.data.materials.new("StudioFloor")
    fmat.use_nodes = True
    bsdf = fmat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.07, 0.08, 0.11, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.42
    floor.data.materials.append(fmat)

    # Gradient twilight world
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.10, 0.12, 0.20, 1.0)
    bg.inputs["Strength"].default_value = 0.65

    def _add_light(nm: str, ltype: str, loc, energy: float, color, size: float = 4.0) -> None:
        ld = bpy.data.lights.new(nm, type=ltype)
        ld.energy = energy
        ld.color = color
        if ltype == "AREA":
            ld.size = size
        lo = bpy.data.objects.new(nm, ld)
        bpy.context.collection.objects.link(lo)
        lo.location = loc
        lo.rotation_euler = (center - mathutils.Vector(loc)).to_track_quat("-Z", "Y").to_euler()

    # Crisp warm dusk key + cool sky rim + restrained fill for metallic/roughness contrast
    _add_light("Key", "AREA", (center.x + span * 1.15, center.y + span * 1.10, center.z + span * 0.85), 540.0 * (span * 0.35 + 0.5), (1.0, 0.78, 0.52), span * 0.75)
    _add_light("Rim", "AREA", (center.x - span * 1.25, center.y - span * 1.00, center.z + span * 0.72), 460.0 * (span * 0.35 + 0.5), (0.48, 0.74, 1.0), span * 0.90)
    _add_light("Fill", "AREA", (center.x - span * 0.65, center.y + span * 1.45, center.z + span * 0.22), 95.0 * (span * 0.35 + 0.5), (0.82, 0.88, 1.0), span * 1.3)

    cam_d = bpy.data.cameras.new("Cam")
    cam_d.lens = 45.0
    cam = bpy.data.objects.new("Cam", cam_d)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    d = span * 1.22 * distance_scale
    views = [
        (center + mathutils.Vector((d * 0.72, d * 0.85, max(0.9, d * 0.36))), center),
        (center + mathutils.Vector((-d * 0.74, -d * 0.88, max(0.9, d * 0.40))), center),
        (center + mathutils.Vector((d * 1.08, 0.0, max(0.5, span * 0.10))), center),
        (center + mathutils.Vector((d * 0.42, d * 0.62, max(0.6, d * 0.22))), center + mathutils.Vector((0.0, span * 0.06, span * 0.10))),
    ]

    panels: list[np.ndarray] = []
    out_png.parent.mkdir(parents=True, exist_ok=True)
    tmp_panel = out_png.with_suffix(".panel.png")
    try:
        for idx, (loc, target) in enumerate(views):
            cam.location = loc
            cam.rotation_euler = (target - loc).to_track_quat("-Z", "Y").to_euler()
            cam_d.lens = 58.0 if idx == 3 else 45.0
            scene.render.filepath = str(tmp_panel)
            bpy.ops.render.render(write_still=True)
            img = bpy.data.images.load(str(tmp_panel), check_existing=False)
            px = np.empty(panel_w * panel_h * 4, dtype=np.float32)
            img.pixels.foreach_get(px)
            arr = (np.flipud(px.reshape((panel_h, panel_w, 4))) * 255.0).clip(0, 255).astype(np.uint8)
            panels.append(arr)
            bpy.data.images.remove(img)
    finally:
        if tmp_panel.exists():
            tmp_panel.unlink()

    sheet = np.zeros((panel_h * 2 + 6, panel_w * 2 + 6, 4), dtype=np.uint8)
    sheet[..., 3] = 255
    sheet[..., :3] = 16
    sheet[0:panel_h, 0:panel_w] = panels[0]
    sheet[0:panel_h, panel_w + 6:panel_w * 2 + 6] = panels[1]
    sheet[panel_h + 6:panel_h * 2 + 6, 0:panel_w] = panels[2]
    sheet[panel_h + 6:panel_h * 2 + 6, panel_w + 6:panel_w * 2 + 6] = panels[3]
    _write_png_from_rgba(out_png, sheet)
    print(f"Rendered 2x2 lookdev sheet: {out_png} ({sheet.shape[1]}x{sheet.shape[0]})")
    return out_png
