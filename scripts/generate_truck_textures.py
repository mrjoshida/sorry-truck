#!/usr/bin/env python3
"""Generate crisp PBR textures for the I'M SORRRY! truck, skull, bandana, mudflaps, and police SUV."""
import math
import random
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

TEX_DIR = Path(__file__).resolve().parent.parent / "packages/assets/blender/textures"


def load_font(size: int):
    for cand in (
        "/System/Library/Fonts/Supplemental/Impact.ttf",
        "/System/Library/Fonts/Supplemental/Arial Black.ttf",
        "/System/Library/Fonts/HelveticaNeue.ttc",
        "/System/Library/Fonts/Helvetica.ttc",
    ):
        p = Path(cand)
        if p.exists():
            try:
                return ImageFont.truetype(str(p), size)
            except Exception:
                pass
    return ImageFont.load_default()


def make_bumper_texture(path: Path) -> None:
    w, h = 1024, 256
    img = Image.new("RGB", (w, h), (168, 173, 180))
    draw = ImageDraw.Draw(img)

    # Subtle weathered steel streaks & border bevel
    for y in range(0, h, 4):
        shade = 158 + ((y * 13) % 20)
        draw.line([(0, y), (w, y)], fill=(shade, shade + 4, shade + 9), width=2)
    draw.rectangle([6, 6, w - 7, h - 7], outline=(95, 100, 108), width=8)

    # Corner steel rivets
    for rx in (36, 86, w - 86, w - 36):
        for ry in (42, h - 42):
            draw.ellipse([rx - 10, ry - 10, rx + 10, ry + 10], fill=(112, 118, 126), outline=(72, 76, 82), width=3)

    # Bold distressed red painted lettering: I'M SORRRY!
    font = load_font(152)
    text = "I'M SORRRY!"
    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx = (w - tw) // 2 - bbox[0]
    ty = (h - th) // 2 - bbox[1]

    # Subtle dark outline + punchy crimson red paint
    for ox, oy in ((-3, -3), (3, -3), (-3, 3), (3, 3)):
        draw.text((tx + ox, ty + oy), text, font=font, fill=(72, 14, 14))
    draw.text((tx, ty), text, font=font, fill=(198, 22, 22))

    # Light road-grime splatter along bottom
    for x in range(18, w - 18, 29):
        r = 4 + (x % 7)
        draw.ellipse([x - r, h - 22 - (x % 14), x + r, h - 10], fill=(70, 68, 66))

    img.save(path)


def make_mudflap_texture(path: Path) -> None:
    w, h = 512, 512
    img = Image.new("RGB", (w, h), (26, 28, 32))
    draw = ImageDraw.Draw(img)
    draw.rectangle([16, 16, w - 16, h - 16], outline=(196, 28, 28), width=10)

    f1 = load_font(124)
    f2 = load_font(102)
    for line, fnt, y0 in (("I'M", f1, 95), ("SORRRY!", f2, 260)):
        bbox = draw.textbbox((0, 0), line, font=fnt)
        tw = bbox[2] - bbox[0]
        tx = (w - tw) // 2 - bbox[0]
        draw.text((tx, y0), line, font=fnt, fill=(215, 32, 32))

    img.save(path)


def make_bandana_texture(path: Path) -> None:
    w, h = 512, 512
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # White/red stylized gorilla-skull bandana emblem centered on transparent background
    cx, cy = w // 2, h // 2
    draw.ellipse([cx - 105, cy - 115, cx + 105, cy + 55], fill=(238, 238, 238, 255), outline=(14, 14, 16, 255), width=10)
    draw.rectangle([cx - 72, cy + 15, cx + 72, cy + 105], fill=(238, 238, 238, 255), outline=(14, 14, 16, 255), width=10)
    # Angry red eyes
    draw.polygon([(cx - 72, cy - 38), (cx - 18, cy - 12), (cx - 56, cy + 10)], fill=(220, 24, 24, 255))
    draw.polygon([(cx + 72, cy - 38), (cx + 18, cy - 12), (cx + 56, cy + 10)], fill=(220, 24, 24, 255))
    # Nasal cavity + grimacing teeth
    draw.polygon([(cx, cy - 2), (cx - 18, cy + 30), (cx + 18, cy + 30)], fill=(20, 22, 26, 255))
    for tx in range(cx - 54, cx + 56, 22):
        draw.line([(tx, cy + 48), (tx, cy + 96)], fill=(20, 22, 26, 255), width=6)
    # Subtle paisley accent curves
    draw.arc([cx - 195, cy - 140, cx - 85, cy + 125], 90, 270, fill=(200, 206, 214, 235), width=8)
    draw.arc([cx + 85, cy - 140, cx + 195, cy + 125], 270, 90, fill=(200, 206, 214, 235), width=8)

    img.save(path)


def make_skull_bone_texture(path: Path) -> None:
    """Aged ivory bone with cranial suture cracks, subtle grime, and micro-speckle (1024x1024)."""
    w, h = 1024, 1024
    rng = random.Random(101)
    img = Image.new("RGB", (w, h), (222, 208, 178))
    draw = ImageDraw.Draw(img)

    # Broad mottled bone tonal shifts
    for _ in range(160):
        x = rng.randint(0, w)
        y = rng.randint(0, h)
        r = rng.randint(36, 130)
        delta = rng.randint(-26, 16)
        col = (
            max(0, min(255, 218 + delta)),
            max(0, min(255, 202 + delta)),
            max(0, min(255, 170 + delta)),
        )
        draw.ellipse([x - r, y - r, x + r, y + r], fill=col)

    img = img.filter(ImageFilter.GaussianBlur(radius=16))
    draw = ImageDraw.Draw(img)

    # Subtle vertical weathering & soot grime along lower edge
    for y in range(h):
        t = y / h
        if t > 0.65:
            alpha = (t - 0.65) / 0.35
            darken = int(alpha * 38)
            for x in range(0, w, 16):
                d = darken + rng.randint(-6, 6)
                draw.rectangle([x, y, x + 16, y], fill=(max(0, 170 - d), max(0, 154 - d), max(0, 126 - d)))

    # Cranial suture lines & hairline bone fractures
    for _ in range(14):
        sx = rng.randint(80, w - 80)
        sy = rng.randint(60, h - 180)
        ang = rng.uniform(-0.8, 0.8)
        pts = [(sx, sy)]
        for _step in range(rng.randint(6, 14)):
            ang += rng.uniform(-0.55, 0.55)
            step_len = rng.randint(14, 34)
            nx = max(0, min(w - 1, pts[-1][0] + int(math.cos(ang) * step_len)))
            ny = max(0, min(h - 1, pts[-1][1] + int(math.sin(ang) * step_len)))
            pts.append((nx, ny))
        draw.line(pts, fill=(108, 92, 70), width=rng.choice((2, 2, 3)))
        # Tiny side forks
        for px, py in pts[2:-1:3]:
            fx = px + rng.randint(-22, 22)
            fy = py + rng.randint(-22, 22)
            draw.line([(px, py), (fx, fy)], fill=(124, 108, 84), width=1)

    # Pores & micro-speckle
    for _ in range(4500):
        px = rng.randint(0, w - 1)
        py = rng.randint(0, h - 1)
        r = rng.choice((1, 1, 2))
        d = rng.randint(-42, -10)
        draw.ellipse([px, py, px + r, py + r], fill=(max(0, 214 + d), max(0, 198 + d), max(0, 168 + d)))

    img.save(path)


def make_truck_paint_blue_texture(path: Path) -> None:
    """Weathered metallic cobalt blue semi sheet-metal with panel seams, rivets, and road-salt streaks (1024x1024)."""
    w, h = 1024, 1024
    rng = random.Random(202)
    img = Image.new("RGB", (w, h), (16, 68, 162))
    draw = ImageDraw.Draw(img)

    # Subtle vertical metallic gradient & spray mottling
    for y in range(0, h, 4):
        shade = int(12 * math.sin((y / h) * math.pi))
        draw.rectangle([0, y, w, y + 3], fill=(16 + shade // 2, 66 + shade, 158 + shade))

    for _ in range(180):
        x = rng.randint(0, w)
        y = rng.randint(0, h)
        rx = rng.randint(24, 90)
        ry = rng.randint(14, 52)
        d = rng.randint(-18, 22)
        draw.ellipse([x - rx, y - ry, x + rx, y + ry], fill=(max(0, 18 + d // 2), max(0, 70 + d), max(0, 166 + d)))

    img = img.filter(ImageFilter.GaussianBlur(radius=12))
    draw = ImageDraw.Draw(img)

    # Panel seams
    for px in (256, 512, 768):
        draw.line([(px, 0), (px, h)], fill=(8, 28, 72), width=4)
        draw.line([(px + 3, 0), (px + 3, h)], fill=(48, 108, 205), width=2)
    for py in (256, 512, 768):
        draw.line([(0, py), (w, py)], fill=(8, 28, 72), width=4)
        draw.line([(0, py + 3), (w, py + 3)], fill=(48, 108, 205), width=2)

    # Rivet lines along seams
    for px in (256, 512, 768):
        for ry in range(18, h, 36):
            for ox in (-10, 12):
                draw.ellipse([px + ox - 3, ry - 3, px + ox + 3, ry + 3], fill=(56, 118, 212), outline=(9, 30, 76))
    for py in (256, 512, 768):
        for rx in range(18, w, 36):
            for oy in (-10, 12):
                draw.ellipse([rx - 3, py + oy - 3, rx + 3, py + oy + 3], fill=(56, 118, 212), outline=(9, 30, 76))

    # Light winter road-salt / rain streaks
    for _ in range(95):
        sx = rng.randint(0, w)
        sy = rng.randint(0, h - 180)
        length = rng.randint(70, 260)
        sw = rng.randint(2, 6)
        draw.line([(sx, sy), (sx + rng.randint(-6, 6), sy + length)], fill=(84, 126, 186), width=sw)

    # Subtle grime splatter near bottom panels
    for _ in range(420):
        gx = rng.randint(0, w)
        gy = rng.randint(int(h * 0.78), h - 1)
        r = rng.randint(2, 8)
        draw.ellipse([gx - r, gy - r, gx + r, gy + r], fill=(30, 44, 72))

    # Fine metal flake speckle
    for _ in range(3000):
        fx = rng.randint(0, w - 1)
        fy = rng.randint(0, h - 1)
        draw.point((fx, fy), fill=(48, 114, 224) if rng.random() > 0.5 else (10, 42, 108))

    img.save(path)


def make_bandana_cloth_texture(path: Path) -> None:
    """Charcoal-black cotton weave with subtle paisley trim (512x512)."""
    w, h = 512, 512
    rng = random.Random(303)
    img = Image.new("RGB", (w, h), (22, 24, 28))
    draw = ImageDraw.Draw(img)

    # Tight woven cotton crosshatch
    for y in range(0, h, 4):
        shade = 20 + ((y // 4) % 2) * 5
        draw.line([(0, y), (w, y)], fill=(shade, shade + 2, shade + 5), width=2)
    for x in range(0, w, 4):
        if (x // 4) % 2 == 0:
            draw.line([(x, 0), (x, h)], fill=(28, 31, 36), width=1)

    # Subtle repeating grey-white paisley motifs & stitched border bands
    for row in range(4):
        for col in range(4):
            cx = col * 128 + 64 + (16 if row % 2 else -16)
            cy = row * 128 + 64
            draw.ellipse([cx - 22, cy - 14, cx + 10, cy + 16], outline=(105, 112, 122), width=3)
            draw.arc([cx - 10, cy - 26, cx + 28, cy + 12], 140, 350, fill=(118, 124, 134), width=3)
            draw.ellipse([cx - 9, cy - 5, cx - 1, cy + 3], fill=(82, 88, 98))

    # Diagonal subtle paisley band trim
    for band_y in (44, h - 44):
        draw.line([(0, band_y), (w, band_y)], fill=(155, 160, 170), width=4)
        for dx in range(0, w, 24):
            draw.ellipse([dx - 4, band_y - 12, dx + 4, band_y - 4], fill=(138, 144, 154))
            draw.ellipse([dx - 4, band_y + 4, dx + 4, band_y + 12], fill=(138, 144, 154))

    # Faint cloth wear noise
    for _ in range(1800):
        px = rng.randint(0, w - 1)
        py = rng.randint(0, h - 1)
        v = rng.randint(14, 38)
        draw.point((px, py), fill=(v, v + 1, v + 3))

    img.save(path)


def make_police_door_texture(path: Path) -> None:
    """Crisp black-and-white door panel with gold sheriff star & COUNTY SHERIFF text (512x256)."""
    w, h = 512, 256
    img = Image.new("RGB", (w, h), (230, 234, 240))
    draw = ImageDraw.Draw(img)

    # Dark lower kick stripe + crisp trim line
    draw.rectangle([0, 0, w, 20], fill=(18, 22, 28))
    draw.rectangle([0, h - 38, w, h], fill=(18, 22, 28))
    draw.rectangle([0, h - 46, w, h - 38], fill=(198, 158, 42))

    # Gold 6-point sheriff star emblem on left-center
    cx, cy = 128, 118
    pts = []
    for i in range(12):
        ang = -math.pi / 2 + i * (math.pi / 6)
        rad = 64 if i % 2 == 0 else 28
        pts.append((cx + math.cos(ang) * rad, cy + math.sin(ang) * rad))
    draw.polygon(pts, fill=(218, 174, 48), outline=(92, 68, 12))
    # Inner star circle + balls at points
    draw.ellipse([cx - 24, cy - 24, cx + 24, cy + 24], fill=(176, 134, 28), outline=(72, 52, 10), width=3)
    for i in range(0, 12, 2):
        px, py = pts[i]
        draw.ellipse([px - 6, py - 6, px + 6, py + 6], fill=(238, 198, 72), outline=(92, 68, 12), width=2)

    f_main = load_font(54)
    f_sub = load_font(34)
    draw.text((216, 62), "COUNTY", font=f_main, fill=(18, 22, 30))
    draw.text((216, 118), "SHERIFF", font=f_main, fill=(18, 22, 30))
    draw.text((218, 176), "UNIT 409", font=f_sub, fill=(138, 102, 16))

    img.save(path)


def main() -> None:
    TEX_DIR.mkdir(parents=True, exist_ok=True)
    make_bumper_texture(TEX_DIR / "bumper_im_sorrry.png")
    make_mudflap_texture(TEX_DIR / "mudflap_im_sorrry.png")
    make_bandana_texture(TEX_DIR / "bandana_emblem.png")
    make_skull_bone_texture(TEX_DIR / "skull_bone_albedo.png")
    make_truck_paint_blue_texture(TEX_DIR / "truck_paint_blue.png")
    make_bandana_cloth_texture(TEX_DIR / "bandana_cloth.png")
    make_police_door_texture(TEX_DIR / "police_door.png")
    print("Generated 7 truck/police PBR textures in", TEX_DIR)


if __name__ == "__main__":
    main()
