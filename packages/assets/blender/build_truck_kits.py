#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for Wave 2 modular Job Form attachment kits (truck_kits.glb).

Coordinate convention:
- Built in Blender matching sorry_truck.glb (+Y = Forward, +Z = Up, +X = Right, ground Z = 0.0).
- glTF export (export_yup=True) maps Blender (X, Y, Z) -> Three.js (X, Z, -Y).
- Includes:
  - Kit_Logging (2 meshes: Logging_Rack, Logging_Logs)
  - Kit_Dozer (1 mesh: Dozer_VPlow)
  - Kit_Tanker (2 meshes: Tanker_ChromeDrum, Tanker_HazardTrim)
  - Kit_Broadcast (2 meshes: Broadcast_Mast, Broadcast_DishSpin)
  - RollingLog_Prop (1 mesh: RollingLog_Prop)
"""
import math
import os
import tempfile
from pathlib import Path
import bmesh
import bpy
import mathutils

ROOT = Path(__file__).resolve().parent.parent
TEX_DIR = ROOT / "blender/textures"
OUT_DIR = ROOT / "public/assets/models"
PREVIEW_DIR = Path(os.environ.get("PREVIEW_DIR", tempfile.gettempdir()))


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_image_canvas(name: str, w: int, h: int, pixels_rgba: list[float]) -> bpy.types.Image:
    TEX_DIR.mkdir(parents=True, exist_ok=True)
    img = bpy.data.images.new(name, width=w, height=h, alpha=False)
    img.pixels.foreach_set(pixels_rgba)
    out_path = TEX_DIR / f"{name}.png"
    img.filepath_raw = str(out_path)
    img.file_format = "PNG"
    img.save()
    return img


# Simple 5x7 crisp bitmap font for stencil labels ("SORRRY!", "LIVE", "ON AIR")
FONT_5X7 = {
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
    "C": ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
    "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
    "0": ["01110", "10011", "10101", "10101", "11001", "10001", "01110"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
    "F": ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "I": ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "V": ["10001", "10001", "10001", "10001", "01010", "01010", "00100"],
}


def set_px(buf: list[float], w: int, h: int, x: int, y: int, r: float, g: float, b: float) -> None:
    if 0 <= x < w and 0 <= y < h:
        idx = (y * w + x) * 4
        buf[idx] = r
        buf[idx + 1] = g
        buf[idx + 2] = b
        buf[idx + 3] = 1.0


def fill_rect(buf: list[float], w: int, h: int, x0: int, y0: int, x1: int, y1: int, col: tuple[float, float, float]) -> None:
    r, g, b = col
    for y in range(max(0, y0), min(h, y1)):
        for x in range(max(0, x0), min(w, x1)):
            set_px(buf, w, h, x, y, r, g, b)


def draw_text(
    buf: list[float],
    w: int,
    h: int,
    text: str,
    start_x: int,
    start_y: int,
    scale: int,
    col: tuple[float, float, float],
) -> None:
    r, g, b = col
    cx = start_x
    for ch in text:
        glyph = FONT_5X7.get(ch.upper(), FONT_5X7[" "])
        for row_idx, row in enumerate(glyph):
            # Blender image origin is bottom-left
            py = start_y + (6 - row_idx) * scale
            for col_idx, bit in enumerate(row):
                if bit == "1":
                    for dy in range(scale):
                        for dx in range(scale):
                            set_px(buf, w, h, cx + col_idx * scale + dx, py + dy, r, g, b)
        cx += 6 * scale


def generate_kit_atlas() -> bpy.types.Image:
    """512x512 shared atlas:
    - Top-left [0..256, 256..512]: Hazard yellow V-plow + black diagonal stripes + 'SORRRY!' stencil
    - Top-right [256..512, 256..512]: Douglas-fir bark & wood grain strip
    - Bottom-left [0..256, 0..256]: Red/orange/amber tanker hazard stripe & 'FUEL' placard
    - Bottom-right [256..512, 0..256]: White/cyan satellite dish & 'LIVE' tally card
    """
    w = h = 512
    buf = [0.16, 0.17, 0.20, 1.0] * (w * h)

    # 1. Top-left: Yellow hazard steel + diagonal stripes along top & bottom + bold SORRRY!
    fill_rect(buf, w, h, 0, 256, 256, 512, (0.95, 0.72, 0.05))
    for y in range(256, 512):
        for x in range(0, 256):
            if y < 292 or y > 474:
                if ((x + y) // 18) % 2 == 0:
                    set_px(buf, w, h, x, y, 0.07, 0.07, 0.08)
            else:
                # Subtle brushed scuff variation
                n = ((x * 37 ^ y * 17) & 15) / 15.0 * 0.05
                set_px(buf, w, h, x, y, min(1.0, 0.92 + n), min(1.0, 0.69 + n * 0.7), 0.04)
    # Dark center plate behind text for razor-sharp readability
    fill_rect(buf, w, h, 14, 344, 242, 420, (0.09, 0.09, 0.10))
    draw_text(buf, w, h, "SORRRY!", 24, 358, 5, (0.99, 0.80, 0.08))

    # 2. Top-right: Bark [256..430] + bright cut-wood ring grain [430..512]
    for y in range(256, 512):
        for x in range(256, 430):
            stripe = math.sin(x * 0.28 + math.sin(y * 0.09) * 1.8) * 0.5 + 0.5
            grain = ((x * 13 + y * 29) & 7) / 7.0
            r = 0.20 + stripe * 0.14 + grain * 0.04
            g = 0.12 + stripe * 0.09 + grain * 0.02
            b = 0.06 + stripe * 0.05
            set_px(buf, w, h, x, y, r, g, b)
    # Concentric cut log rings centered at (471, 384)
    cx, cy = 471, 384
    for y in range(256, 512):
        for x in range(430, 512):
            dx = (x - cx) * 1.15
            dy = (y - cy) * 0.55
            dist = math.sqrt(dx * dx + dy * dy)
            ring = math.sin(dist * 0.62) * 0.5 + 0.5
            r = 0.58 + ring * 0.22
            g = 0.40 + ring * 0.16
            b = 0.20 + ring * 0.09
            if dist > 38:
                r, g, b = 0.22, 0.13, 0.07
            set_px(buf, w, h, x, y, r, g, b)

    # 3. Bottom-left: Tanker hazard crimson/orange + diagonal caution band + FUEL sign
    fill_rect(buf, w, h, 0, 0, 256, 256, (0.82, 0.14, 0.08))
    for y in range(0, 256):
        for x in range(0, 256):
            if 108 <= y <= 148:
                if ((x + y) // 16) % 2 == 0:
                    set_px(buf, w, h, x, y, 0.98, 0.72, 0.08)
                else:
                    set_px(buf, w, h, x, y, 0.08, 0.08, 0.10)
    fill_rect(buf, w, h, 36, 166, 220, 232, (0.10, 0.10, 0.12))
    draw_text(buf, w, h, "FUEL", 66, 179, 5, (1.0, 0.85, 0.22))
    fill_rect(buf, w, h, 28, 28, 228, 92, (0.98, 0.82, 0.12))
    draw_text(buf, w, h, "SORRY", 44, 42, 5, (0.10, 0.08, 0.08))

    # 4. Bottom-right: Broadcast crisp white dish + cyan/red tally card
    fill_rect(buf, w, h, 256, 0, 512, 256, (0.90, 0.93, 0.97))
    fill_rect(buf, w, h, 256, 0, 512, 64, (0.10, 0.16, 0.24))
    draw_text(buf, w, h, "LIVE", 312, 14, 5, (0.22, 0.82, 0.98))
    fill_rect(buf, w, h, 276, 84, 492, 136, (0.86, 0.11, 0.14))
    draw_text(buf, w, h, "ON AIR", 288, 93, 4, (0.99, 0.97, 0.92))
    # Technical ring markings for dish face
    for y in range(148, 256):
        for x in range(256, 512):
            d = math.sqrt((x - 384) ** 2 + (y - 202) ** 2)
            if abs(d - 34) < 3 or abs(d - 16) < 2:
                set_px(buf, w, h, x, y, 0.18, 0.56, 0.78)

    return make_image_canvas("truck_kits_atlas", w, h, buf)


def make_mat(
    name: str,
    color: tuple[float, float, float, float],
    metallic: float = 0.0,
    roughness: float = 0.5,
    image: bpy.types.Image | None = None,
    emission: tuple[float, float, float, float] | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if image is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if emission is not None and emission_strength > 0:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def set_uv_rect(obj: bpy.types.Object, u0: float, v0: float, u1: float, v1: float) -> None:
    me = obj.data
    if not me.uv_layers:
        me.uv_layers.new(name="UVMap")
    uv_layer = me.uv_layers[0]
    uv_layer.name = "UVMap"
    for poly in me.polygons:
        for loop_idx in poly.loop_indices:
            uv = uv_layer.data[loop_idx].uv
            uv.x = u0 + (uv.x % 1.0) * (u1 - u0)
            uv.y = v0 + (uv.y % 1.0) * (v1 - v0)


def remap_box_uv_to_rect(obj: bpy.types.Object, u0: float, v0: float, u1: float, v1: float, scale: float = 0.5) -> None:
    me = obj.data
    if not me.uv_layers:
        me.uv_layers.new(name="UVMap")
    uv_layer = me.uv_layers[0]
    uv_layer.name = "UVMap"
    for poly in me.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop_idx in poly.loop_indices:
            co = me.vertices[me.loops[loop_idx].vertex_index].co
            if az >= ax and az >= ay:
                s, t = co.x * scale, co.y * scale
            elif ax >= ay:
                s, t = co.y * scale, co.z * scale
            else:
                s, t = co.x * scale, co.z * scale
            u = (s + 0.5) % 1.0
            v = (t + 0.5) % 1.0
            uv_layer.data[loop_idx].uv = (u0 + u * (u1 - u0), v0 + v * (v1 - v0))


def add_empty(name: str, loc: tuple[float, float, float], parent=None) -> bpy.types.Object:
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    if parent is not None:
        obj.parent = parent
    return obj


def add_box(
    name: str,
    loc: tuple[float, float, float],
    scale: tuple[float, float, float],
    mat: bpy.types.Material,
    parent,
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.02,
    uv_rect: tuple[float, float, float, float] | None = None,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 2
        bpy.ops.object.modifier_apply(modifier=mod.name)
    if uv_rect is not None:
        remap_box_uv_to_rect(obj, *uv_rect, scale=0.45)
    elif obj.data.uv_layers:
        obj.data.uv_layers[0].name = "UVMap"
    obj.data.materials.append(mat)
    obj.parent = parent
    return obj


def add_cyl(
    name: str,
    loc: tuple[float, float, float],
    radius: float,
    depth: float,
    mat: bpy.types.Material,
    parent,
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
    verts: int = 18,
    uv_rect: tuple[float, float, float, float] | None = None,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    for p in obj.data.polygons:
        p.use_smooth = True
    if uv_rect is not None:
        remap_box_uv_to_rect(obj, *uv_rect, scale=0.45)
    elif obj.data.uv_layers:
        obj.data.uv_layers[0].name = "UVMap"
    obj.data.materials.append(mat)
    obj.parent = parent
    return obj


def join_objects(objs: list[bpy.types.Object], name: str, mat: bpy.types.Material, parent) -> bpy.types.Object:
    for o in objs:
        if len(o.data.materials) == 0:
            o.data.materials.append(mat)
        else:
            o.data.materials[0] = mat
        if len(o.data.uv_layers) == 0:
            o.data.uv_layers.new(name="UVMap")
        else:
            o.data.uv_layers[0].name = "UVMap"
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
    bpy.ops.object.select_all(action="DESELECT")
    return joined


def apply_log_uvs(log_obj: bpy.types.Object) -> None:
    """Bark along cylinder barrel [0.51..0.83, 0.52..0.98], cut rings on end caps [0.85..0.99, 0.52..0.98]."""
    me = log_obj.data
    if not me.uv_layers:
        me.uv_layers.new(name="UVMap")
    uv_layer = me.uv_layers[0]
    uv_layer.name = "UVMap"
    for poly in me.polygons:
        n = poly.normal
        # Cylinder created along Z initially before rotation: end caps have |n.z| > 0.7
        if abs(n.z) > 0.7:
            for loop_idx in poly.loop_indices:
                co = me.vertices[me.loops[loop_idx].vertex_index].co
                u = 0.92 + max(-0.06, min(0.06, co.x * 0.22))
                v = 0.75 + max(-0.20, min(0.20, co.y * 0.55))
                uv_layer.data[loop_idx].uv = (u, v)
        else:
            for loop_idx in poly.loop_indices:
                co = me.vertices[me.loops[loop_idx].vertex_index].co
                ang = (math.atan2(co.y, co.x) / math.tau) + 0.5
                u = 0.51 + ang * 0.31
                v = 0.52 + max(0.0, min(1.0, (co.z + 1.2) / 2.4)) * 0.46
                uv_layer.data[loop_idx].uv = (u, v)


def build_kits() -> None:
    clear_scene()
    atlas = generate_kit_atlas()

    mat_atlas = make_mat("KitAtlas", (1.0, 1.0, 1.0, 1.0), metallic=0.14, roughness=0.46, image=atlas)
    mat_steel = make_mat("KitSteel", (0.14, 0.15, 0.18, 1.0), metallic=0.82, roughness=0.38)
    mat_chrome = make_mat("KitChrome", (0.90, 0.93, 0.97, 1.0), metallic=0.98, roughness=0.10)
    mat_amber = make_mat("KitAmber", (1.0, 0.65, 0.08, 1.0), metallic=0.10, roughness=0.20, emission=(1.0, 0.58, 0.05, 1.0), emission_strength=4.5)
    mat_afterburner = make_mat("KitAfterburnerBlue", (0.20, 0.72, 1.0, 1.0), metallic=0.18, roughness=0.16, emission=(0.18, 0.68, 1.0, 1.0), emission_strength=6.5)
    mat_bcast_strobe = make_mat("KitBroadcastStrobe", (1.0, 0.16, 0.22, 1.0), metallic=0.10, roughness=0.18, emission=(1.0, 0.20, 0.24, 1.0), emission_strength=6.0)
    # Procedural red/black PNW lumberjack buffalo plaid swatch for Tier-2 Timber Boss banner
    pw = ph = 64
    pbuf = [0.06, 0.05, 0.06, 1.0] * (pw * ph)
    for py in range(ph):
        by = (py // 16) % 2 == 0
        for px in range(pw):
            bx = (px // 16) % 2 == 0
            if bx and by:
                set_px(pbuf, pw, ph, px, py, 0.80, 0.08, 0.09)
            elif bx or by:
                set_px(pbuf, pw, ph, px, py, 0.36, 0.04, 0.05)
            else:
                set_px(pbuf, pw, ph, px, py, 0.05, 0.04, 0.05)
    flannel_img = make_image_canvas("timber_boss_flannel", pw, ph, pbuf)
    mat_flannel = make_mat("KitFlannel", (1.0, 1.0, 1.0, 1.0), metallic=0.05, roughness=0.72, image=flannel_img)

    # --- 1. Kit_Logging (2 meshes: Logging_Rack, Logging_Logs) ---
    kit_log = add_empty("Kit_Logging", (0.0, 0.0, 0.0))
    rack_parts: list[bpy.types.Object] = []
    # Heavy welded headache rack behind cab
    for sx in (-0.92, 0.92):
        rack_parts.append(add_box(f"HR_Post_{sx}", (sx, -0.96, 1.98), (0.11, 0.11, 1.95), mat_steel, kit_log, bevel=0.015))
    rack_parts.append(add_box("HR_TopBar", (0.0, -0.96, 2.94), (1.96, 0.12, 0.12), mat_steel, kit_log, bevel=0.015))
    rack_parts.append(add_box("HR_MidBar", (0.0, -0.96, 2.02), (1.84, 0.09, 0.09), mat_steel, kit_log, bevel=0.01))
    for rx in (-0.54, 0.0, 0.54):
        rack_parts.append(add_box(f"HR_Bar_{rx}", (rx, -0.96, 2.48), (0.07, 0.07, 0.88), mat_steel, kit_log, bevel=0.01))
    # Amber forestry roof beacon box perched atop rack
    rack_parts.append(add_box("HR_BeaconBase", (0.0, -0.96, 3.06), (0.28, 0.20, 0.12), mat_steel, kit_log, bevel=0.02))
    # Twin log bunk cradles over fifth wheel
    for by in (-1.38, -2.56):
        rack_parts.append(add_box(f"BunkBeam_{by}", (0.0, by, 1.12), (2.06, 0.18, 0.18), mat_steel, kit_log, bevel=0.02))
        for sx in (-0.98, 0.98):
            rack_parts.append(add_box(f"BunkStake_{by}_{sx}", (sx, by, 1.82), (0.11, 0.14, 1.38), mat_steel, kit_log, rot=(0.0, -0.05 if sx < 0 else 0.05, 0.0), bevel=0.015))
            # Chain binder strap visual
        rack_parts.append(add_box(f"ChainStrap_{by}", (0.0, by, 2.38), (1.92, 0.05, 0.05), mat_steel, kit_log, bevel=0.008))
    # Frame rails linking headache rack to bunks
    for sx in (-0.60, 0.60):
        rack_parts.append(add_box(f"LogRail_{sx}", (sx, -1.96, 1.02), (0.14, 2.15, 0.12), mat_steel, kit_log, bevel=0.015))
    join_objects(rack_parts, "Logging_Rack", mat_steel, kit_log)

    # Stacked Douglas-fir pine logs (6 tapered cylinders, crisp bark + end rings UV!)
    log_parts: list[bpy.types.Object] = []
    log_specs = [
        (-0.54, -2.02, 1.46, 0.27, 2.28, 0.02),
        (0.0, -2.06, 1.47, 0.29, 2.36, -0.01),
        (0.55, -1.98, 1.46, 0.27, 2.24, 0.03),
        (-0.29, -2.04, 1.94, 0.26, 2.30, -0.02),
        (0.28, -2.00, 1.93, 0.26, 2.22, 0.015),
        (0.0, -2.02, 2.34, 0.24, 2.18, 0.0),
    ]
    for i, (lx, ly, lz, rad, length, yaw) in enumerate(log_specs):
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=rad, depth=length, location=(0.0, 0.0, 0.0))
        lo = bpy.context.active_object
        lo.name = f"FirLog_{i}"
        for p in lo.data.polygons:
            p.use_smooth = True
        apply_log_uvs(lo)
        lo.rotation_euler = (math.pi / 2, 0.0, yaw)
        lo.location = (lx, ly, lz)
        lo.data.materials.append(mat_atlas)
        lo.parent = kit_log
        log_parts.append(lo)
    join_objects(log_parts, "Logging_Logs", mat_atlas, kit_log)

    # --- 2. Kit_Dozer (1 single merged mesh: Dozer_VPlow) ---
    kit_dozer = add_empty("Kit_Dozer", (0.0, 0.0, 0.0))
    bm = bmesh.new()
    # Angled wedge V-plow spanning X in [-1.52, +1.52], front tip Y=3.62, wings sweeping back to Y=2.66, Z in [0.28, 1.12]
    w_half = 1.52
    y_back = 2.66
    y_tip = 3.62
    z_bot = 0.28
    z_top = 1.12
    thick = 0.14
    lb = bm.verts.new((-w_half, y_back, z_bot))
    lt = bm.verts.new((-w_half, y_back + 0.08, z_top))
    cb = bm.verts.new((0.0, y_tip, z_bot))
    ct = bm.verts.new((0.0, y_tip - 0.16, z_top))
    rb = bm.verts.new((w_half, y_back, z_bot))
    rt = bm.verts.new((w_half, y_back + 0.08, z_top))
    lb2 = bm.verts.new((-w_half, y_back - thick, z_bot))
    lt2 = bm.verts.new((-w_half, y_back + 0.08 - thick, z_top))
    cb2 = bm.verts.new((0.0, y_tip - thick * 1.4, z_bot))
    ct2 = bm.verts.new((0.0, y_tip - 0.16 - thick * 1.4, z_top))
    rb2 = bm.verts.new((w_half, y_back - thick, z_bot))
    rt2 = bm.verts.new((w_half, y_back + 0.08 - thick, z_top))
    f_left = bm.faces.new((cb, lb, lt, ct))
    f_right = bm.faces.new((rb, cb, ct, rt))
    bm.faces.new((lb2, cb2, ct2, lt2))
    bm.faces.new((cb2, rb2, rt2, ct2))
    bm.faces.new((ct, lt, lt2, ct2))
    bm.faces.new((rt, ct, ct2, rt2))
    bm.faces.new((lb, cb, cb2, lb2))
    bm.faces.new((cb, rb, rb2, cb2))
    bm.faces.new((lb2, lb, lt, lt2))
    bm.faces.new((rb, rb2, rt2, rt))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    uv_layer = bm.loops.layers.uv.new("UVMap")
    # Assign UVs directly from 3D coordinates so text always reads upright left-to-right from the front (+Y looking -Y):
    # Looking at the front of the truck (+Y -> -Y), +X is LEFT and -X is RIGHT!
    for face in bm.faces:
        if face is f_left:
            # Left wing (truck right X in [-1.52..0]): viewer's RIGHT side; +X=0 is u=0.02, -X=-1.52 is u=0.48
            for loop in face.loops:
                co = loop.vert.co
                t_u = (-co.x) / w_half
                t_v = (co.z - z_bot) / (z_top - z_bot)
                loop[uv_layer].uv = (0.015 + t_u * 0.47, 0.515 + t_v * 0.47)
        elif face is f_right:
            # Right wing (truck left X in [0..+1.52]): viewer's LEFT side; +X=+1.52 is u=0.02, X=0 is u=0.48
            for loop in face.loops:
                co = loop.vert.co
                t_u = (w_half - co.x) / w_half
                t_v = (co.z - z_bot) / (z_top - z_bot)
                loop[uv_layer].uv = (0.015 + t_u * 0.47, 0.515 + t_v * 0.47)
        else:
            for loop in face.loops:
                loop[uv_layer].uv = (0.20, 0.85)
    me_plow = bpy.data.meshes.new("Dozer_VPlowMesh")
    bm.to_mesh(me_plow)
    bm.free()
    plow_obj = bpy.data.objects.new("Dozer_VPlow", me_plow)
    bpy.context.collection.objects.link(plow_obj)
    plow_obj.data.materials.append(mat_atlas)
    plow_obj.parent = kit_dozer

    dozer_parts = [plow_obj]
    for sx in (-0.82, 0.82):
        strut = add_box(f"DozerStrut_{sx}", (sx, 2.58, 0.68), (0.16, 0.36, 0.18), mat_atlas, kit_dozer, bevel=0.015, uv_rect=(0.04, 0.80, 0.44, 0.90))
        dozer_parts.append(strut)
    join_objects(dozer_parts, "Dozer_VPlow", mat_atlas, kit_dozer)

    # --- 3. Kit_Tanker (2 meshes: Tanker_ChromeDrum, Tanker_HazardTrim) ---
    kit_tanker = add_empty("Kit_Tanker", (0.0, 0.0, 0.0))
    drum = add_cyl("TankerDrum", (0.0, -1.92, 1.94), 0.80, 2.02, mat_chrome, kit_tanker, rot=(math.pi / 2, 0.0, 0.0), verts=24)
    # Domed end caps
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=10, radius=0.80, location=(0.0, -0.91, 1.94))
    cap_f = bpy.context.active_object
    cap_f.scale = (1.0, 0.34, 1.0)
    bpy.ops.object.transform_apply(scale=True)
    for p in cap_f.data.polygons:
        p.use_smooth = True
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=10, radius=0.80, location=(0.0, -2.93, 1.94))
    cap_b = bpy.context.active_object
    cap_b.scale = (1.0, 0.34, 1.0)
    bpy.ops.object.transform_apply(scale=True)
    for p in cap_b.data.polygons:
        p.use_smooth = True
    hatch = add_cyl("TankerHatch", (0.0, -1.92, 2.80), 0.24, 0.16, mat_chrome, kit_tanker, verts=16)
    vent_l = add_cyl("TankerVentL", (-0.34, -2.42, 2.82), 0.06, 0.24, mat_chrome, kit_tanker, verts=10)
    vent_r = add_cyl("TankerVentR", (0.34, -2.42, 2.82), 0.06, 0.24, mat_chrome, kit_tanker, verts=10)
    join_objects([drum, cap_f, cap_b, hatch, vent_l, vent_r], "Tanker_ChromeDrum", mat_chrome, kit_tanker)

    trim_parts: list[bpy.types.Object] = []
    # Hazard stripe wrap bands
    for by in (-1.38, -2.46):
        band = add_cyl(f"TankerBand_{by}", (0.0, by, 1.94), 0.825, 0.22, mat_atlas, kit_tanker, rot=(math.pi / 2, 0.0, 0.0), verts=24, uv_rect=(0.02, 0.42, 0.48, 0.50))
        trim_parts.append(band)
        cradle = add_box(f"TankerCradle_{by}", (0.0, by, 1.24), (1.42, 0.22, 0.46), mat_atlas, kit_tanker, bevel=0.02, uv_rect=(0.02, 0.02, 0.48, 0.48))
        trim_parts.append(cradle)
    # Rear placard ("FUEL" / "SORRY") cleanly visible upright in chase cam!
    placard = add_box("TankerPlacard", (0.0, -3.22, 1.94), (0.88, 0.08, 0.56), mat_atlas, kit_tanker, bevel=0.012)
    me_pl = placard.data
    if not me_pl.uv_layers:
        me_pl.uv_layers.new(name="UVMap")
    uv_pl = me_pl.uv_layers[0]
    for poly in me_pl.polygons:
        if poly.normal.y < -0.7:
            for li in poly.loop_indices:
                co = me_pl.vertices[me_pl.loops[li].vertex_index].co
                u = 0.015 + ((co.x + 0.44) / 0.88) * 0.47
                v = 0.015 + ((co.z + 0.28) / 0.56) * 0.47
                uv_pl.data[li].uv = (u, v)
        else:
            for li in poly.loop_indices:
                uv_pl.data[li].uv = (0.05, 0.05)
    trim_parts.append(placard)
    join_objects(trim_parts, "Tanker_HazardTrim", mat_atlas, kit_tanker)

    # --- 4. Kit_Broadcast (2 meshes: Broadcast_Mast, Broadcast_DishSpin) ---
    kit_bcast = add_empty("Kit_Broadcast", (0.0, 0.0, 0.0))
    mast_parts: list[bpy.types.Object] = []
    # Deck transmitter frame & rack behind cab (clean dark steel box + upright rear LIVE label!)
    bc_box = add_box("BC_Box", (0.0, -1.68, 1.48), (1.32, 1.12, 0.78), mat_atlas, kit_bcast, bevel=0.03)
    me_b = bc_box.data
    if not me_b.uv_layers:
        me_b.uv_layers.new(name="UVMap")
    uv_b = me_b.uv_layers[0]
    for poly in me_b.polygons:
        if poly.normal.y < -0.7:
            for li in poly.loop_indices:
                co = me_b.vertices[me_b.loops[li].vertex_index].co
                u = 0.51 + ((co.x + 0.66) / 1.32) * 0.48
                v = 0.005 + ((co.z + 0.39) / 0.78) * 0.125
                uv_b.data[li].uv = (u, v)
        else:
            for li in poly.loop_indices:
                uv_b.data[li].uv = (0.53, 0.02)
    mast_parts.append(bc_box)
    mast_parts.append(add_box("BC_MastCol", (0.0, -1.72, 2.58), (0.20, 0.20, 1.72), mat_atlas, kit_bcast, bevel=0.02, uv_rect=(0.51, 0.01, 0.55, 0.05)))
    # Whip antenna
    mast_parts.append(add_cyl("BC_Whip", (0.58, -1.52, 3.05), 0.025, 2.45, mat_atlas, kit_bcast, verts=8, uv_rect=(0.51, 0.01, 0.55, 0.05)))
    # LIVE ON AIR sign facing rear chase cam cleanly upright!
    onair = add_box("BC_OnAirBar", (0.0, -2.28, 2.12), (1.42, 0.14, 0.42), mat_atlas, kit_bcast, bevel=0.018)
    me_oa = onair.data
    if not me_oa.uv_layers:
        me_oa.uv_layers.new(name="UVMap")
    uv_oa = me_oa.uv_layers[0]
    for poly in me_oa.polygons:
        if poly.normal.y < -0.7:
            for li in poly.loop_indices:
                co = me_oa.vertices[me_oa.loops[li].vertex_index].co
                u = 0.535 + ((co.x + 0.71) / 1.42) * 0.43
                v = 0.165 + ((co.z + 0.21) / 0.42) * 0.10
                uv_oa.data[li].uv = (u, v)
        else:
            for li in poly.loop_indices:
                uv_oa.data[li].uv = (0.58, 0.18)
    mast_parts.append(onair)
    join_objects(mast_parts, "Broadcast_Mast", mat_atlas, kit_bcast)

    # Separate spinning parabolic dish pivoted at (0.0, -1.72, 3.55)
    dish_pivot = add_empty("Broadcast_DishPivot", (0.0, -1.72, 3.55), kit_bcast)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=10, radius=0.92, location=(0.0, 0.0, 0.0))
    dish = bpy.context.active_object
    bm_d = bmesh.new()
    bm_d.from_mesh(dish.data)
    to_del = [v for v in bm_d.verts if v.co.z > -0.45]
    bmesh.ops.delete(bm_d, geom=to_del, context="VERTS")
    for v in bm_d.verts:
        v.co.z += 0.72
    bm_d.to_mesh(dish.data)
    bm_d.free()
    sol = dish.modifiers.new("Solid", "SOLIDIFY")
    sol.thickness = 0.06
    bpy.ops.object.modifier_apply(modifier=sol.name)
    dish.rotation_euler = (math.radians(-62), 0.0, math.radians(150))
    dish.location = (0.0, 0.05, 0.20)
    for p in dish.data.polygons:
        p.use_smooth = True
    remap_box_uv_to_rect(dish, 0.52, 0.30, 0.98, 0.48, scale=0.45)
    dish.data.materials.append(mat_atlas)
    dish.parent = dish_pivot
    horn_arm = add_cyl("BC_HornArm", (-0.18, -0.34, 0.40), 0.032, 0.72, mat_atlas, dish_pivot, rot=(math.radians(-62), 0.0, math.radians(150)), verts=8, uv_rect=(0.52, 0.02, 0.62, 0.10))
    horn_tip = add_box("BC_HornTip", (-0.34, -0.64, 0.56), (0.14, 0.16, 0.14), mat_atlas, dish_pivot, bevel=0.02, uv_rect=(0.55, 0.18, 0.95, 0.28))
    join_objects([dish, horn_arm, horn_tip], "Broadcast_DishSpin", mat_atlas, dish_pivot)

    # --- 5. RollingLog_Prop (1 standalone mesh along local X axis for instanced rolling drops) ---
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.25, depth=2.15, location=(0.0, 0.0, 0.0))
    rlog = bpy.context.active_object
    rlog.name = "RollingLog_Prop"
    rlog.data.name = "RollingLog_PropMesh"
    for p in rlog.data.polygons:
        p.use_smooth = True
    apply_log_uvs(rlog)
    rlog.rotation_euler = (0.0, math.pi / 2, 0.0)
    bpy.ops.object.transform_apply(rotation=True)
    rlog.data.materials.append(mat_atlas)

    # --- 6. Tier-2 Evolution Kits (Kit_Logging_T2, Kit_Dozer_T2, Kit_Tanker_T2, Kit_Broadcast_T2) ---
    # 6a. Kit_Logging_T2: cross-braced forestry guard + twin amber beacons + flannel pennant banner
    kit_log_t2 = add_empty("Kit_Logging_T2", (0.0, 0.0, 0.0))
    lt2_steel = [
        add_box("LT2_CrossL", (-0.42, -0.96, 2.48), (0.06, 0.07, 1.18), mat_steel, kit_log_t2, rot=(0.0, 0.66, 0.0), bevel=0.01),
        add_box("LT2_CrossR", (0.42, -0.96, 2.48), (0.06, 0.07, 1.18), mat_steel, kit_log_t2, rot=(0.0, -0.66, 0.0), bevel=0.01),
        add_cyl("LT2_FlagPole", (0.94, -0.96, 3.42), 0.03, 0.88, mat_steel, kit_log_t2, verts=8),
        add_box("LT2_BeaconBaseL", (-0.64, -0.96, 3.04), (0.24, 0.20, 0.08), mat_steel, kit_log_t2, bevel=0.01),
        add_box("LT2_BeaconBaseR", (0.64, -0.96, 3.04), (0.24, 0.20, 0.08), mat_steel, kit_log_t2, bevel=0.01),
    ]
    join_objects(lt2_steel, "LoggingT2_Steel", mat_steel, kit_log_t2)
    lt2_trim = [
        add_cyl("LT2_BeaconL", (-0.64, -0.96, 3.16), 0.10, 0.18, mat_amber, kit_log_t2, verts=12),
        add_cyl("LT2_BeaconR", (0.64, -0.96, 3.16), 0.10, 0.18, mat_amber, kit_log_t2, verts=12),
    ]
    join_objects(lt2_trim, "LoggingT2_Beacons", mat_amber, kit_log_t2)
    lt2_pennant = add_box("LoggingT2_Trim", (0.58, -0.96, 3.64), (0.72, 0.04, 0.34), mat_flannel, kit_log_t2, bevel=0.008)
    remap_box_uv_to_rect(lt2_pennant, 0.0, 0.0, 1.0, 1.0, scale=1.2)
    lt2_pennant.name = "LoggingT2_Trim"

    # 6b. Kit_Dozer_T2: widened twin-blade mega plow + tubular cab roll cage (strictly 2 meshes for Layer 1 budget!)
    kit_dozer_t2 = add_empty("Kit_Dozer_T2", (0.0, 0.0, 0.0))
    dt2_plow = [
        add_box("DT2_WingL", (-1.78, 2.52, 0.72), (0.62, 0.16, 0.96), mat_atlas, kit_dozer_t2, rot=(0.0, 0.0, 0.36), bevel=0.02, uv_rect=(0.02, 0.52, 0.48, 0.98)),
        add_box("DT2_WingR", (1.78, 2.52, 0.72), (0.62, 0.16, 0.96), mat_atlas, kit_dozer_t2, rot=(0.0, 0.0, -0.36), bevel=0.02, uv_rect=(0.02, 0.52, 0.48, 0.98)),
        add_box("DT2_UpperBar", (0.0, 3.12, 1.24), (2.78, 0.14, 0.22), mat_atlas, kit_dozer_t2, bevel=0.02, uv_rect=(0.02, 0.80, 0.48, 0.98)),
    ]
    for tx in (-1.05, -0.52, 0.0, 0.52, 1.05):
        dt2_plow.append(add_box(f"DT2_Tooth_{tx}", (tx, 3.30, 0.26), (0.14, 0.32, 0.26), mat_atlas, kit_dozer_t2, rot=(0.35, 0.0, 0.0), bevel=0.015, uv_rect=(0.02, 0.82, 0.48, 0.96)))
    join_objects(dt2_plow, "DozerT2_MegaPlow", mat_atlas, kit_dozer_t2)

    dt2_cage = [
        add_cyl("DT2_A_L", (-1.10, 0.42, 2.38), 0.055, 1.82, mat_steel, kit_dozer_t2, rot=(-0.22, 0.0, 0.0), verts=8),
        add_cyl("DT2_A_R", (1.10, 0.42, 2.38), 0.055, 1.82, mat_steel, kit_dozer_t2, rot=(-0.22, 0.0, 0.0), verts=8),
        add_cyl("DT2_RoofF", (0.0, 0.22, 3.22), 0.055, 2.24, mat_steel, kit_dozer_t2, rot=(0.0, math.pi / 2, 0.0), verts=8),
        add_cyl("DT2_RoofB", (0.0, -0.78, 3.22), 0.055, 2.24, mat_steel, kit_dozer_t2, rot=(0.0, math.pi / 2, 0.0), verts=8),
        add_cyl("DT2_RailL", (-1.10, -0.28, 3.22), 0.055, 1.08, mat_steel, kit_dozer_t2, rot=(math.pi / 2, 0.0, 0.0), verts=8),
        add_cyl("DT2_RailR", (1.10, -0.28, 3.22), 0.055, 1.08, mat_steel, kit_dozer_t2, rot=(math.pi / 2, 0.0, 0.0), verts=8),
    ]
    join_objects(dt2_cage, "DozerT2_RollCage", mat_steel, kit_dozer_t2)

    # 6c. Kit_Tanker_T2: dual chrome side auxiliary fuel pods + twin rear blue afterburner nozzles
    kit_tanker_t2 = add_empty("Kit_Tanker_T2", (0.0, 0.0, 0.0))
    tt2_pods = [
        add_cyl("TT2_PodL", (-1.12, -1.90, 1.48), 0.30, 1.84, mat_chrome, kit_tanker_t2, rot=(math.pi / 2, 0.0, 0.0), verts=16),
        add_cyl("TT2_PodR", (1.12, -1.90, 1.48), 0.30, 1.84, mat_chrome, kit_tanker_t2, rot=(math.pi / 2, 0.0, 0.0), verts=16),
        add_cyl("TT2_RingL", (-1.12, -2.84, 1.48), 0.33, 0.14, mat_chrome, kit_tanker_t2, rot=(math.pi / 2, 0.0, 0.0), verts=16),
        add_cyl("TT2_RingR", (1.12, -2.84, 1.48), 0.33, 0.14, mat_chrome, kit_tanker_t2, rot=(math.pi / 2, 0.0, 0.0), verts=16),
    ]
    join_objects(tt2_pods, "TankerT2_DualPods", mat_chrome, kit_tanker_t2)
    tt2_nozzles = [
        add_cyl("TT2_BurnL", (-1.12, -2.98, 1.48), 0.22, 0.22, mat_afterburner, kit_tanker_t2, rot=(math.pi / 2, 0.0, 0.0), verts=14),
        add_cyl("TT2_BurnR", (1.12, -2.98, 1.48), 0.22, 0.22, mat_afterburner, kit_tanker_t2, rot=(math.pi / 2, 0.0, 0.0), verts=14),
    ]
    join_objects(tt2_nozzles, "TankerT2_Nozzles", mat_afterburner, kit_tanker_t2)

    # 6d. Kit_Broadcast_T2: secondary spinning parabolic dish + rooftop broadcast strobe beacon
    kit_bcast_t2 = add_empty("Kit_Broadcast_T2", (0.0, 0.0, 0.0))
    dish_pivot2 = add_empty("Broadcast_DishPivot2", (-0.82, -1.78, 3.05), kit_bcast_t2)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=0.64, location=(0.0, 0.0, 0.0))
    dish2 = bpy.context.active_object
    bm_d2 = bmesh.new()
    bm_d2.from_mesh(dish2.data)
    to_del2 = [v for v in bm_d2.verts if v.co.z > -0.32]
    bmesh.ops.delete(bm_d2, geom=to_del2, context="VERTS")
    for v in bm_d2.verts:
        v.co.z += 0.50
    bm_d2.to_mesh(dish2.data)
    bm_d2.free()
    sol2 = dish2.modifiers.new("Solid", "SOLIDIFY")
    sol2.thickness = 0.05
    bpy.ops.object.modifier_apply(modifier=sol2.name)
    dish2.rotation_euler = (math.radians(-58), 0.0, math.radians(-145))
    dish2.location = (0.0, 0.04, 0.16)
    for p in dish2.data.polygons:
        p.use_smooth = True
    remap_box_uv_to_rect(dish2, 0.52, 0.30, 0.98, 0.48, scale=0.45)
    dish2.data.materials.append(mat_atlas)
    dish2.parent = dish_pivot2
    horn_arm2 = add_cyl("BC2_HornArm", (0.14, -0.24, 0.30), 0.028, 0.52, mat_atlas, dish_pivot2, rot=(math.radians(-58), 0.0, math.radians(-145)), verts=8, uv_rect=(0.52, 0.02, 0.62, 0.10))
    join_objects([dish2, horn_arm2], "BroadcastT2_Dish2", mat_atlas, dish_pivot2)

    bc2_beacon = [
        add_cyl("BC2_BeaconDome", (0.86, -1.62, 3.06), 0.16, 0.28, mat_bcast_strobe, kit_bcast_t2, verts=12),
        add_cyl("BC2_BeaconCap", (0.86, -1.62, 3.24), 0.10, 0.12, mat_bcast_strobe, kit_bcast_t2, verts=10),
    ]
    join_objects(bc2_beacon, "BroadcastT2_Beacon", mat_bcast_strobe, kit_bcast_t2)

    # Export clean GLB containing Tier-1 + Tier-2 kits + RollingLog_Prop
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    glb_path = OUT_DIR / "truck_kits.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
    )
    print(f"Exported {glb_path} ({glb_path.stat().st_size / 1024:.1f} KB)")

    # --- Render 2x2 Cycles Lookdev Proof Sheet with sorry_truck.glb as base! ---
    try:
        render_contact_sheet()
    except Exception as exc:
        print("Contact sheet render warning:", exc)


def render_contact_sheet() -> None:
    truck_glb = OUT_DIR / "sorry_truck.glb"
    kits_glb = OUT_DIR / "truck_kits.glb"
    if not truck_glb.exists() or not kits_glb.exists():
        return

    renders: list[Path] = []
    kit_specs = [
        ("Kit_Logging", (-4.8, -5.8, 3.0), (0.0, -0.8, 1.75)),
        ("Kit_Dozer", (3.8, 6.2, 2.2), (0.0, 1.6, 1.35)),
        ("Kit_Tanker", (-4.8, -5.8, 2.9), (0.0, -0.9, 1.75)),
        ("Kit_Broadcast", (-4.6, -6.2, 3.4), (0.0, -0.7, 2.1)),
    ]

    for kit_name, cam_loc, target in kit_specs:
        clear_scene()
        bpy.ops.import_scene.gltf(filepath=str(truck_glb))
        bpy.ops.import_scene.gltf(filepath=str(kits_glb))

        # Hide all kits except active one + hide Tier-2 add-ons + RollingLog_Prop + damage nodes
        for obj in bpy.data.objects:
            if obj.name.startswith("Kit_") and obj.name != kit_name:
                obj.hide_render = True
                for c in obj.children_recursive:
                    c.hide_render = True
            if obj.name in ("RollingLog_Prop", "DamageStage1", "DamageStage2", "HeadlightBrokenL", "HeadlightBrokenR"):
                obj.hide_render = True
                for c in obj.children_recursive:
                    c.hide_render = True

        # Asphalt floor
        bpy.ops.mesh.primitive_plane_add(size=40.0, location=(0.0, 0.0, 0.0))
        floor = bpy.context.active_object
        floor.data.materials.append(make_mat("Floor", (0.14, 0.15, 0.18, 1.0), metallic=0.05, roughness=0.45))

        scene = bpy.context.scene
        world = bpy.data.worlds.new("W")
        scene.world = world
        world.use_nodes = True
        bg = world.node_tree.nodes.get("Background")
        bg.inputs[0].default_value = (0.48, 0.56, 0.66, 1.0)
        bg.inputs[1].default_value = 1.25

        bpy.ops.object.light_add(type="SUN", location=(8.0, 10.0, 12.0), rotation=(0.72, 0.25, -2.4))
        bpy.context.active_object.data.energy = 3.5

        bpy.ops.object.camera_add(location=cam_loc)
        cam = bpy.context.active_object
        scene.camera = cam
        cam.rotation_euler = (mathutils.Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()
        cam.data.lens = 36.0

        scene.render.engine = "CYCLES"
        scene.cycles.device = "CPU"
        scene.cycles.samples = 16
        scene.cycles.use_denoising = True
        scene.render.resolution_x = 512
        scene.render.resolution_y = 320
        out_p = PREVIEW_DIR / f"lookdev_{kit_name.lower()}.png"
        scene.render.filepath = str(out_p)
        bpy.ops.render.render(write_still=True)
        renders.append(out_p)

    # Stitch 2x2 contact sheet using Blender Image pixels (zero PIL dependency!)
    imgs = [bpy.data.images.load(str(p)) for p in renders]
    cw, ch = 1024, 640
    sheet = bpy.data.images.new("TruckKitsSheet", width=cw, height=ch, alpha=False)
    out_buf = [0.0] * (cw * ch * 4)
    offsets = [(0, 320), (512, 320), (0, 0), (512, 0)]
    for img, (ox, oy) in zip(imgs, offsets):
        px = list(img.pixels[:])
        for row in range(320):
            src_start = row * 512 * 4
            dst_start = ((oy + row) * cw + ox) * 4
            out_buf[dst_start:dst_start + 512 * 4] = px[src_start:src_start + 512 * 4]
    sheet.pixels.foreach_set(out_buf)
    sheet_path = PREVIEW_DIR / "lookdev_truck_kits.png"
    sheet.filepath_raw = str(sheet_path)
    sheet.file_format = "PNG"
    sheet.save()
    print(f"Saved contact sheet: {sheet_path}")


if __name__ == "__main__":
    build_kits()
