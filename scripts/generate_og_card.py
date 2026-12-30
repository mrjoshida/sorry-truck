import os
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC_PATH = Path(os.environ.get("OG_SRC_PATH", ROOT / "docs/qa/01_title_desktop.png"))
OUT_PATH = ROOT / "packages/assets/public/og-card.png"
TARGET_W = 1200
TARGET_H = 630
MAX_BYTES = 400 * 1024


def trim_letterbox(img: Image.Image, dark_threshold: int = 8) -> tuple[Image.Image, int, int]:
    w, h = img.size
    px = img.load()
    top = 0
    while top < h // 4:
        if max(max(px[x, top]) for x in range(0, w, 4)) <= dark_threshold:
            top += 1
        else:
            break
    bottom = h
    while bottom > (h * 3) // 4:
        if max(max(px[x, bottom - 1]) for x in range(0, w, 4)) <= dark_threshold:
            bottom -= 1
        else:
            break
    if top > 0 or bottom < h:
        return img.crop((0, top, w, bottom)), top, bottom
    return img, 0, h


def center_crop_to_aspect(img: Image.Image, target_w: int, target_h: int) -> tuple[Image.Image, tuple[int, int, int, int]]:
    src_w, src_h = img.size
    target_ratio = target_w / target_h
    src_ratio = src_w / src_h

    if src_ratio > target_ratio:
        crop_h = src_h
        crop_w = round(src_h * target_ratio)
        left = (src_w - crop_w) // 2
        top = 0
    else:
        crop_w = src_w
        crop_h = round(src_w / target_ratio)
        left = 0
        top = (src_h - crop_h) // 2

    box = (left, top, left + crop_w, top + crop_h)
    return img.crop(box), box


def main() -> None:
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(SRC_PATH) as raw:
        rgb = raw.convert("RGB")
        src_size = rgb.size
        trimmed, trim_top, trim_bottom = trim_letterbox(rgb)
        cropped, crop_box = center_crop_to_aspect(trimmed, TARGET_W, TARGET_H)
        resized = cropped.resize((TARGET_W, TARGET_H), Image.Resampling.LANCZOS)

    resized.save(OUT_PATH, format="PNG", optimize=True)
    size_bytes = OUT_PATH.stat().st_size
    mode = "RGB optimize=True"
    print(f"try RGB optimize=True -> {size_bytes} ({size_bytes / 1024:.1f} KB)")

    if size_bytes >= MAX_BYTES:
        method = Image.Quantize.MEDIANCUT
        method_name = "MEDIANCUT"
        try:
            quantized = resized.quantize(
                colors=256, method=Image.Quantize.LIBIMAGEQUANT, dither=Image.Dither.FLOYDSTEINBERG
            )
            method_name = "LIBIMAGEQUANT"
        except Exception:
            quantized = resized.quantize(
                colors=256, method=method, dither=Image.Dither.FLOYDSTEINBERG
            )
        quantized.save(OUT_PATH, format="PNG", optimize=True)
        size_bytes = OUT_PATH.stat().st_size
        mode = f"P(256 colors, {method_name}+FS) optimize=True"

    if size_bytes >= MAX_BYTES:
        quantized = resized.quantize(
            colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG
        )
        quantized.save(OUT_PATH, format="PNG", optimize=True)
        size_bytes = OUT_PATH.stat().st_size
        mode = "P(128 colors, MEDIANCUT+FS) optimize=True"

    print(
        f"src={src_size} trim_y=({trim_top},{trim_bottom}) crop={crop_box} "
        f"out=({TARGET_W}, {TARGET_H}) mode={mode} bytes={size_bytes} ({size_bytes / 1024:.1f} KB)"
    )
    if size_bytes >= MAX_BYTES:
        raise SystemExit(f"og-card.png exceeded {MAX_BYTES} bytes: {size_bytes}")


if __name__ == "__main__":
    main()
