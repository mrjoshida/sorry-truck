#!/usr/bin/env python3
"""Headless Blender 5.3.1 builder for stylized low-poly PNW bystanders.

Exports 6 single-material meshes sharing one compact 256x256 palette atlas
(`blender/textures/bystander_palette.png`) so Three.js `InstancedMesh` draws
65 animated people + flying startled coffee cups in just 6 draw calls.

Coordinate convention:
- Built in Blender with +Y = Forward, +Z = Up, +X = Right, feet at Z = 0.0.
- glTF export (export_yup=True) maps Blender (X, Y, Z) -> Three.js (X, Z, -Y),
  so exported characters face -Z in Three.js with +Y up and feet at Y = 0.
"""
import math
import os
import tempfile
from pathlib import Path
import bmesh
import bpy

ROOT = Path(__file__).resolve().parent.parent
TEX_DIR = ROOT / "blender/textures"
OUT_DIR = ROOT / "public/assets/models"
PREVIEW_DIR = Path(os.environ.get("PREVIEW_DIR", tempfile.gettempdir()))

# 4x4 color swatch grid (row 0 = top in UV space -> flipped properly in Blender pixels)
SWATCHES: dict[str, tuple[int, int, tuple[float, float, float]]] = {
    "skin_light": (0, 0, (0.91, 0.72, 0.58)),
    "skin_mid": (1, 0, (0.76, 0.54, 0.39)),
    "skin_deep": (2, 0, (0.48, 0.32, 0.22)),
    "hair_dark": (3, 0, (0.11, 0.09, 0.08)),
    "denim": (0, 1, (0.18, 0.28, 0.44)),
    "charcoal": (1, 1, (0.13, 0.15, 0.18)),
    "boots": (2, 1, (0.24, 0.16, 0.11)),
    "puffer_forest": (3, 1, (0.14, 0.36, 0.24)),
    "raincoat_yellow": (0, 2, (0.92, 0.70, 0.12)),
    "hivis_lime": (1, 2, (0.68, 0.96, 0.16)),
    "flannel_red": (2, 2, (0.68, 0.14, 0.14)),
    "press_navy": (3, 2, (0.10, 0.20, 0.42)),
    "beanie_rust": (0, 3, (0.78, 0.30, 0.16)),
    "white_cup": (1, 3, (0.94, 0.93, 0.90)),
    "screen_cyan": (2, 3, (0.45, 0.92, 1.00)),
    "stop_red": (3, 3, (0.92, 0.12, 0.12)),
}

GRID = 4


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def generate_palette_png(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    size = 256
    cell = size // GRID
    img = bpy.data.images.new("BystanderPalette", width=size, height=size, alpha=False, float_buffer=False)
    px = [0.0] * (size * size * 4)
    # Fill base charcoal
    for i in range(size * size):
        idx = i * 4
        px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = 0.13, 0.15, 0.18, 1.0
    for _name, (gx, gy, (r, g, b)) in SWATCHES.items():
        # gy=0 sits at top of image (Blender pixel y = size-1)
        y0 = (GRID - 1 - gy) * cell
        x0 = gx * cell
        for py in range(y0, y0 + cell):
            row = py * size * 4
            for px_x in range(x0, x0 + cell):
                i = row + px_x * 4
                px[i], px[i + 1], px[i + 2], px[i + 3] = r, g, b, 1.0
    img.pixels[:] = px
    img.filepath_raw = str(path)
    img.file_format = "PNG"
    img.save()


def make_atlas_mat(palette_path: Path) -> bpy.types.Material:
    mat = bpy.data.materials.new("BystanderAtlas")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = 0.72
    bsdf.inputs["Metallic"].default_value = 0.06
    tex = nt.nodes.new("ShaderNodeTexImage")
    img = bpy.data.images.load(str(palette_path), check_existing=True)
    img.pack()
    tex.image = img
    tex.interpolation = "Closest"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def swatch_uv(name: str) -> tuple[float, float]:
    gx, gy, _ = SWATCHES[name]
    u = (gx + 0.5) / GRID
    v = (GRID - 1 - gy + 0.5) / GRID
    return (u, v)


def paint_obj_swatch(obj: bpy.types.Object, swatch_name: str) -> None:
    me = obj.data
    if not me.uv_layers:
        me.uv_layers.new(name="UVMap")
    else:
        me.uv_layers[0].name = "UVMap"
    uv = swatch_uv(swatch_name)
    uv_data = me.uv_layers.active.data
    for poly in me.polygons:
        for li in poly.loop_indices:
            uv_data[li].uv = uv


def add_part(
    kind: str,
    loc: tuple[float, float, float],
    scale: tuple[float, float, float],
    swatch: str,
    mat: bpy.types.Material,
    parts: list[bpy.types.Object],
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.0,
) -> bpy.types.Object:
    if kind == "box":
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
        obj = bpy.context.active_object
        obj.scale = scale
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        if bevel > 0.0:
            mod = obj.modifiers.new("Bevel", "BEVEL")
            mod.width = bevel
            mod.segments = 1
            bpy.ops.object.modifier_apply(modifier=mod.name)
    elif kind == "cyl":
        bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=scale[0], depth=scale[2], location=loc, rotation=rot)
        obj = bpy.context.active_object
        obj.scale = (1.0, scale[1] / max(1e-4, scale[0]), 1.0)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    elif kind == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=1.0, location=loc, rotation=rot)
        obj = bpy.context.active_object
        obj.scale = scale
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    elif kind == "cone":
        bpy.ops.mesh.primitive_cone_add(vertices=8, radius1=scale[0], radius2=scale[1], depth=scale[2], location=loc, rotation=rot)
        obj = bpy.context.active_object
    else:
        raise ValueError(f"Unknown part kind {kind}")
    for p in obj.data.polygons:
        p.use_smooth = kind != "box"
    paint_obj_swatch(obj, swatch)
    obj.data.materials.append(mat)
    parts.append(obj)
    return obj


def join_archetype(name: str, parts: list[bpy.types.Object]) -> bpy.types.Object:
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    obj.data.name = f"{name}Mesh"
    # Ensure origin sits cleanly at feet (0, 0, 0)
    obj.location = (0.0, 0.0, 0.0)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return obj


def build_base_person(
    parts: list[bpy.types.Object],
    mat: bpy.types.Material,
    skin: str,
    jacket: str,
    pants: str,
    left_arm_rot: tuple[float, float, float] = (0.12, 0.0, 0.08),
    right_arm_rot: tuple[float, float, float] = (-0.12, 0.0, -0.08),
    stride: float = 0.0,
    torso_scale: tuple[float, float, float] = (0.44, 0.28, 0.56),
) -> None:
    # Boots & tapered legs (origin at ground Z = 0)
    for sgn, phase in ((-1.0, stride), (1.0, -stride)):
        hip_y = phase * 0.09
        add_part("box", (sgn * 0.12, hip_y + 0.04, 0.07), (0.13, 0.24, 0.13), "boots", mat, parts, bevel=0.02)
        add_part("cyl", (sgn * 0.12, hip_y, 0.42), (0.082, 0.088, 0.64), pants, mat, parts, rot=(phase * 0.24, 0.0, 0.0))

    # Torso jacket / vest + subtle collar
    add_part("box", (0.0, 0.0, 1.00), torso_scale, jacket, mat, parts, bevel=0.055)
    add_part("cyl", (0.0, 0.0, 1.31), (0.09, 0.09, 0.11), skin, mat, parts)

    # Head with crisp rounded jaw proportion (1.68m stylized arcade figure)
    add_part("sphere", (0.0, 0.01, 1.49), (0.165, 0.17, 0.185), skin, mat, parts)

    # Left & right arms rotated cleanly around the shoulder socket (no floating cylinders!)
    for sgn, a_rot in ((-1.0, left_arm_rot), (1.0, right_arm_rot)):
        ax = sgn * (torso_scale[0] * 0.5 + 0.068)
        sh_z = 1.21
        add_part("sphere", (ax, 0.0, sh_z), (0.078, 0.078, 0.078), jacket, mat, parts)
        arm_obj = add_part("cyl", (0.0, 0.0, -0.22), (0.064, 0.068, 0.44), jacket, mat, parts)
        bpy.ops.object.select_all(action="DESELECT")
        arm_obj.select_set(True)
        bpy.context.view_layer.objects.active = arm_obj
        bpy.context.scene.cursor.location = (0.0, 0.0, 0.0)
        bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
        arm_obj.location = (ax, 0.0, sh_z)
        arm_obj.rotation_euler = a_rot
        hand_obj = add_part("sphere", (0.0, 0.0, -0.46), (0.056, 0.056, 0.058), skin, mat, parts)
        hand_obj.select_set(True)
        bpy.context.view_layer.objects.active = hand_obj
        bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
        hand_obj.location = (ax, 0.0, sh_z)
        hand_obj.rotation_euler = a_rot


def build_all() -> list[bpy.types.Object]:
    clear_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    pal_path = TEX_DIR / "bystander_palette.png"
    generate_palette_png(pal_path)
    mat = make_atlas_mat(pal_path)

    archetypes: list[bpy.types.Object] = []

    # 1. PNW Coffee Commuter (puffer vest, rust knit beanie, to-go coffee cup)
    p1: list[bpy.types.Object] = []
    build_base_person(p1, mat, "skin_light", "puffer_forest", "denim", left_arm_rot=(0.15, 0.0, -0.08), right_arm_rot=(1.05, 0.0, 0.05), stride=0.55)
    add_part("sphere", (0.0, -0.01, 1.59), (0.175, 0.18, 0.125), "beanie_rust", mat, p1)
    add_part("sphere", (0.0, -0.03, 1.72), (0.058, 0.058, 0.058), "beanie_rust", mat, p1)
    add_part("box", (0.0, -0.17, 1.02), (0.34, 0.13, 0.42), "charcoal", mat, p1, bevel=0.03)
    # To-go coffee cup held forward in right hand
    add_part("cone", (0.31, 0.41, 1.02), (0.044, 0.056, 0.15), "white_cup", mat, p1)
    add_part("cyl", (0.31, 0.41, 1.10), (0.058, 0.058, 0.024), "charcoal", mat, p1)
    archetypes.append(join_archetype("Bystander_Commuter", p1))

    # 2. Phone Filmer (raincoat, cap, raised glowing smartphone)
    p2: list[bpy.types.Object] = []
    build_base_person(p2, mat, "skin_mid", "raincoat_yellow", "charcoal", left_arm_rot=(0.35, 0.0, -0.10), right_arm_rot=(1.42, 0.0, 0.10), torso_scale=(0.48, 0.30, 0.62))
    add_part("sphere", (0.0, 0.0, 1.59), (0.172, 0.18, 0.105), "hair_dark", mat, p2)
    add_part("box", (0.0, 0.14, 1.56), (0.24, 0.18, 0.035), "press_navy", mat, p2, bevel=0.01)
    # Glowing vertical phone screen facing forward toward truck
    add_part("box", (0.31, 0.46, 1.28), (0.11, 0.028, 0.19), "charcoal", mat, p2, bevel=0.006)
    add_part("box", (0.31, 0.48, 1.28), (0.088, 0.01, 0.16), "screen_cyan", mat, p2)
    archetypes.append(join_archetype("Bystander_Filmer", p2))

    # 3. Road Crew Worker (high-vis vest, yellow hardhat, STOP paddle)
    p3: list[bpy.types.Object] = []
    build_base_person(p3, mat, "skin_deep", "hivis_lime", "denim", left_arm_rot=(0.12, 0.0, -0.10), right_arm_rot=(1.15, 0.0, 0.08), torso_scale=(0.48, 0.30, 0.56))
    add_part("sphere", (0.0, 0.0, 1.58), (0.19, 0.21, 0.125), "raincoat_yellow", mat, p3)
    add_part("cyl", (0.0, 0.04, 1.54), (0.215, 0.23, 0.028), "raincoat_yellow", mat, p3)
    # Raised reflective vest chest band
    add_part("box", (0.0, 0.0, 0.90), (0.495, 0.312, 0.065), "white_cup", mat, p3)
    # STOP paddle on pole in right hand
    add_part("cyl", (0.35, 0.42, 1.18), (0.024, 0.024, 1.14), "charcoal", mat, p3)
    add_part("cyl", (0.35, 0.42, 1.80), (0.20, 0.20, 0.036), "stop_red", mat, p3, rot=(math.pi / 2, 0.0, 0.0))
    add_part("box", (0.35, 0.442, 1.80), (0.24, 0.012, 0.075), "white_cup", mat, p3)
    archetypes.append(join_archetype("Bystander_RoadCrew", p3))

    # 4. Jogger (red flannel/track jacket, sporty cap, dynamic stride + backpack)
    p4: list[bpy.types.Object] = []
    build_base_person(p4, mat, "skin_light", "flannel_red", "charcoal", left_arm_rot=(0.58, 0.0, -0.06), right_arm_rot=(-0.58, 0.0, 0.06), stride=1.0, torso_scale=(0.40, 0.26, 0.52))
    add_part("sphere", (0.0, -0.01, 1.58), (0.168, 0.178, 0.108), "charcoal", mat, p4)
    add_part("box", (0.0, 0.13, 1.55), (0.21, 0.16, 0.03), "white_cup", mat, p4, bevel=0.008)
    add_part("box", (0.0, -0.17, 1.04), (0.28, 0.14, 0.36), "raincoat_yellow", mat, p4, bevel=0.03)
    archetypes.append(join_archetype("Bystander_Jogger", p4))

    # 5. CH.04 Ground News Crew (press navy windbreaker, headset, shoulder cam with red tally dot)
    p5: list[bpy.types.Object] = []
    build_base_person(p5, mat, "skin_mid", "press_navy", "charcoal", left_arm_rot=(0.95, 0.0, -0.16), right_arm_rot=(1.28, 0.0, 0.06), torso_scale=(0.46, 0.28, 0.56))
    add_part("sphere", (0.0, 0.0, 1.57), (0.168, 0.175, 0.11), "hair_dark", mat, p5)
    add_part("box", (0.17, 0.02, 1.49), (0.06, 0.09, 0.11), "charcoal", mat, p5, bevel=0.01)
    # Shoulder broadcast camera + matte box + red live tally light
    add_part("box", (0.28, 0.14, 1.44), (0.18, 0.44, 0.22), "charcoal", mat, p5, bevel=0.02)
    add_part("cyl", (0.28, 0.40, 1.44), (0.08, 0.08, 0.14), "white_cup", mat, p5, rot=(math.pi / 2, 0.0, 0.0))
    add_part("sphere", (0.28, 0.37, 1.57), (0.042, 0.042, 0.042), "stop_red", mat, p5)
    archetypes.append(join_archetype("Bystander_NewsCrew", p5))

    # 6. Flying startled coffee cup prop (instanced pool when bystanders dive!)
    p6: list[bpy.types.Object] = []
    add_part("cone", (0.0, 0.0, 0.11), (0.068, 0.092, 0.22), "white_cup", mat, p6)
    add_part("cyl", (0.0, 0.0, 0.23), (0.096, 0.096, 0.036), "charcoal", mat, p6)
    add_part("cyl", (0.0, 0.0, 0.11), (0.084, 0.084, 0.075), "beanie_rust", mat, p6)
    archetypes.append(join_archetype("StartledProp_Coffee", p6))

    total_tris = sum(sum(max(1, len(p.vertices) - 2) for p in o.data.polygons) for o in archetypes)
    glb_path = OUT_DIR / "bystanders.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
    )
    print(f"Exported {glb_path} ({glb_path.stat().st_size / 1024:.1f} KB, meshes={len(archetypes)}, total_tris={total_tris})")
    return archetypes


def render_lineup(archetypes: list[bpy.types.Object]) -> None:
    import mathutils

    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    for i, obj in enumerate(archetypes):
        obj.location = ((i - 2.5) * 1.15, 0.0, 0.0)
    # Matte concrete floor
    bpy.ops.mesh.primitive_plane_add(size=20.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    fmat = bpy.data.materials.new("Floor")
    fmat.use_nodes = True
    fmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.18, 0.20, 0.24, 1.0)
    fmat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.85
    floor.data.materials.append(fmat)

    world = bpy.data.worlds.new("W")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.50, 0.56, 0.66, 1.0)
    world.node_tree.nodes["Background"].inputs[1].default_value = 1.2
    bpy.ops.object.light_add(type="SUN", location=(5.0, 6.0, 8.0), rotation=(0.75, 0.2, -2.5))
    bpy.context.active_object.data.energy = 3.0

    bpy.ops.object.camera_add(location=(0.0, 7.6, 1.55))
    cam = bpy.context.active_object
    scene.camera = cam
    cam.rotation_euler = (mathutils.Vector((0.0, 0.0, 0.92)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = 34.0
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 20
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 440
    out_path = PREVIEW_DIR / "lookdev_bystanders.png"
    scene.render.filepath = str(out_path)
    bpy.ops.render.render(write_still=True)
    print("Rendered lineup:", out_path)


if __name__ == "__main__":
    objs = build_all()
    render_lineup(objs)
