#!/usr/bin/env python3
"""Generate crisp 64x64 public/favicon.png matching public/favicon.svg via 8x supersampling."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT_PATH = Path(__file__).resolve().parent.parent / "packages/assets/public/favicon.png"
SCALE = 8
S = 64 * SCALE


def p(val: float) -> float:
    return val * SCALE


def load_bold_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        "/System/Library/Fonts/Supplemental/Impact.ttf",
        "/System/Library/Fonts/Supplemental/Arial Black.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ]
    for path in candidates:
        if Path(path).exists():
            return ImageFont.truetype(path, size=size)
    return ImageFont.load_default()


def main() -> None:
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    ink = (17, 17, 17, 255)
    bg_gold = (250, 204, 21, 255)
    chrome = (226, 232, 240, 255)
    cab_blue = (29, 78, 216, 255)
    headlight = (254, 240, 138, 255)
    bone = (248, 250, 252, 255)
    bandana = (30, 41, 59, 255)
    amber = (251, 146, 60, 255)
    neon = (57, 255, 20, 255)
    lens = (6, 36, 12, 255)
    pupil = (163, 255, 107, 255)
    tongue = (251, 113, 133, 255)
    bumper = (203, 213, 225, 255)
    red = (220, 38, 38, 255)
    cream = (254, 242, 242, 255)

    # Rounded badge backdrop (crisp 3.2px ink border in 64px space)
    d.rounded_rectangle(
        [p(2), p(2), p(62), p(62)],
        radius=p(13),
        fill=bg_gold,
        outline=ink,
        width=int(p(3.2)),
    )

    # Twin chrome exhaust stacks
    for x0 in (7.5, 51):
        d.rounded_rectangle(
            [p(x0), p(13), p(x0 + 5.5), p(36)],
            radius=p(2),
            fill=chrome,
            outline=ink,
            width=int(p(2.4)),
        )

    # Blue metallic semi cab shoulders & fenders
    d.rounded_rectangle(
        [p(10.5), p(25), p(53.5), p(48)],
        radius=p(6),
        fill=cab_blue,
        outline=ink,
        width=int(p(2.6)),
    )
    for hx0 in (12, 46):
        d.rounded_rectangle(
            [p(hx0), p(36), p(hx0 + 6), p(41.5)],
            radius=p(1.4),
            fill=headlight,
            outline=ink,
            width=int(p(1.8)),
        )

    # Skull outline pass (drawn cleanly as union silhouette)
    d.ellipse([p(18), p(10), p(46), p(36.5)], fill=ink)
    d.rounded_rectangle([p(22.2), p(30), p(41.8), p(48.2)], radius=p(5), fill=ink)
    # Skull bone fill pass
    d.ellipse([p(20.4), p(12.2), p(43.6), p(34.5)], fill=bone)
    d.rounded_rectangle([p(24.5), p(29), p(39.5), p(45.8)], radius=p(3.5), fill=bone)

    # Dark slate bandana cap with slight clean curve
    d.ellipse([p(17.2), p(8.5), p(46.8), p(35.5)], fill=bandana, outline=ink, width=int(p(2.4)))
    # Carve bright bone forehead below bandana brow curve
    d.chord([p(18), p(19), p(46), p(39)], start=180, end=360, fill=bone)
    d.arc([p(17.2), p(18.5), p(46.8), p(36.5)], start=188, end=352, fill=ink, width=int(p(2.4)))

    # Three amber cab marker lights
    for cx, cy in ((24.5, 12.2), (32, 10.8), (39.5, 12.2)):
        d.ellipse(
            [p(cx - 2.1), p(cy - 2.1), p(cx + 2.1), p(cy + 2.1)],
            fill=amber,
            outline=ink,
            width=int(p(1.2)),
        )

    # Oversized neon-green Wayfarer sunglasses
    shades_poly = [
        (p(12.5), p(21.5)),
        (p(51.5), p(21.5)),
        (p(49.5), p(29.8)),
        (p(46.2), p(33.6)),
        (p(36.6), p(33.6)),
        (p(32.0), p(29.2)),
        (p(27.4), p(33.6)),
        (p(17.8), p(33.6)),
        (p(14.5), p(29.8)),
    ]
    d.polygon(shades_poly, fill=neon)
    d.line(shades_poly + [shades_poly[0]], fill=ink, width=int(p(2.4)), joint="curve")

    # Dark lenses + neon pupils
    d.rounded_rectangle([p(16.8), p(24.2), p(28.8), p(31.0)], radius=p(2.2), fill=lens)
    d.rounded_rectangle([p(35.2), p(24.2), p(47.2), p(31.0)], radius=p(2.2), fill=lens)
    for cx in (22.8, 41.2):
        d.ellipse([p(cx - 2.1), p(25.5), p(cx + 2.1), p(29.7)], fill=pupil)

    # Triangular nose cavity
    d.polygon([(p(32), p(33.2)), (p(29.6), p(37.2)), (p(34.4), p(37.2))], fill=ink)

    # Toothy grin
    d.rounded_rectangle([p(23), p(39.2), p(41), p(45.6)], radius=p(2), fill=ink)
    for tx in (24.4, 28.3, 32.2, 36.1):
        d.rounded_rectangle([p(tx), p(40.0), p(tx + 3.3), p(42.8)], radius=p(0.4), fill=bone)
    d.ellipse([p(27.6), p(42.9), p(36.4), p(45.7)], fill=tongue)

    # Brushed steel bumper with bold red SORRRY! banner text
    d.rounded_rectangle(
        [p(6.5), p(47.2), p(57.5), p(58.4)],
        radius=p(2.8),
        fill=bumper,
        outline=ink,
        width=int(p(2.6)),
    )
    d.rounded_rectangle([p(9.5), p(49.4), p(54.5), p(56.2)], radius=p(1.5), fill=red)
    font = load_bold_font(int(p(6.6)))
    d.text((p(32), p(52.8)), "SORRRY!", font=font, fill=cream, anchor="mm")

    final = img.resize((64, 64), Image.Resampling.LANCZOS)
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    final.save(OUT_PATH, format="PNG")
    print(f"Wrote {OUT_PATH} ({OUT_PATH.stat().st_size} bytes, 64x64)")


if __name__ == "__main__":
    main()
