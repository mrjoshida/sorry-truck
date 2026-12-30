#!/usr/bin/env python3
"""Slice clean 4-stage emotional vocal-arc clips & encode custom stereo SFX stems into public/assets/audio/."""
import json
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC_ROOT = Path(os.environ.get("AUDIO_SRC_DIR", "./audio-sources"))
SEG_DIR = SRC_ROOT / "segments/minimax_v3"
SFX_SRC = SRC_ROOT / "audio/sfx"
OG_WAV = SRC_ROOT / "audio/imsorry.wav"
OUT_DIR = ROOT / "packages/assets/public/assets/audio"

# (output_stem, source_path, ss, duration, extra_af)
VOICE_SLICES = {
    "t1": [
        ("v_t1_og", OG_WAV, 0.00, 0.66, "highpass=f=180,lowpass=f=9000,volume=1.15"),
        ("v_t1_a", SEG_DIR / "c01_01.mp4", 2.15, 1.35, "highpass=f=220,lowpass=f=7500,afade=t=in:st=0:d=0.04,afade=t=out:st=1.22:d=0.12,volume=1.25"),
        ("v_t1_b", SEG_DIR / "c01_03.mp4", 0.40, 1.50, "highpass=f=190,lowpass=f=9500,afade=t=in:st=0:d=0.04,afade=t=out:st=1.35:d=0.14,volume=1.25"),
    ],
    "t2": [
        ("v_t2_a", SEG_DIR / "c02_01.mp4", 0.25, 1.85, "highpass=f=170,lowpass=f=10500,afade=t=in:st=0:d=0.04,afade=t=out:st=1.70:d=0.14,volume=1.30"),
        ("v_t2_b", SEG_DIR / "c05_03.mp4", 0.85, 2.25, "highpass=f=160,lowpass=f=11000,afade=t=in:st=0:d=0.04,afade=t=out:st=2.08:d=0.16,volume=1.35"),
    ],
    "t3": [
        ("v_t3_a", SEG_DIR / "c05_04.mp4", 1.55, 2.75, "highpass=f=170,lowpass=f=10500,afade=t=in:st=0:d=0.04,afade=t=out:st=2.58:d=0.15,volume=1.35"),
        ("v_t3_b", SEG_DIR / "c05_03.mp4", 3.15, 1.75, "highpass=f=170,lowpass=f=10000,afade=t=in:st=0:d=0.04,afade=t=out:st=1.60:d=0.14,volume=1.30"),
    ],
    "t4": [
        ("v_t4_a", SEG_DIR / "c08_01.mp4", 1.55, 1.95, "highpass=f=180,lowpass=f=9500,afade=t=in:st=0:d=0.04,afade=t=out:st=1.80:d=0.14,volume=1.35"),
        ("v_t4_b", SEG_DIR / "c08_01.mp4", 2.00, 1.35, "highpass=f=200,lowpass=f=9500,afade=t=in:st=0:d=0.04,afade=t=out:st=1.22:d=0.12,volume=1.35"),
    ],
    "busted": [
        ("v_busted_mutter", SEG_DIR / "c09_01.mp4", 0.25, 3.35, "highpass=f=240,lowpass=f=3600,aecho=0.8:0.75:26:0.14,afade=t=in:st=0:d=0.12,afade=t=out:st=3.20:d=0.14,volume=0.92"),
    ],
}

SFX_FILES = [
    "sfx_whoosh_r2l",
    "sfx_whoosh_l2r",
    "sfx_flame_roar",
    "sfx_sparks_grind",
    "sfx_window_rattle",
    "sfx_record_scratch",
    "sfx_aftermath_bed",
]


def run_ff(cmd: list[str]) -> None:
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError(f"FFmpeg failed: {p.stderr[-800:]}")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, object] = {"tiers": {}, "sfx": {}}
    tiers_map: dict[str, list[str]] = {}
    sfx_map: dict[str, str] = {}

    for tier, entries in VOICE_SLICES.items():
        tiers_map[tier] = []
        for name, src, ss, dur, af in entries:
            if not src.exists():
                raise FileNotFoundError(f"Missing audio source: {src}")
            out_mp3 = OUT_DIR / f"{name}.mp3"
            run_ff([
                "ffmpeg", "-y",
                "-ss", f"{ss:.3f}",
                "-t", f"{dur:.3f}",
                "-i", str(src),
                "-vn",
                "-af", f"aresample=44100,{af},alimiter=limit=0.92",
                "-c:a", "libmp3lame", "-b:a", "112k", "-ac", "1",
                str(out_mp3),
            ])
            tiers_map[tier].append(f"/assets/audio/{name}.mp3")

    for stem in SFX_FILES:
        src_wav = SFX_SRC / f"{stem}.wav"
        if not src_wav.exists():
            raise FileNotFoundError(f"Missing SFX source: {src_wav}")
        out_mp3 = OUT_DIR / f"{stem}.mp3"
        run_ff([
            "ffmpeg", "-y",
            "-i", str(src_wav),
            "-af", "aresample=44100",
            "-c:a", "libmp3lame", "-b:a", "128k", "-ac", "2",
            str(out_mp3),
        ])
        sfx_map[stem.removeprefix("sfx_")] = f"/assets/audio/{stem}.mp3"

    manifest["tiers"] = tiers_map
    manifest["sfx"] = sfx_map
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2))

    total_kb = sum(p.stat().st_size for p in OUT_DIR.glob("*.mp3")) / 1024.0
    print(f"Encoded {len(list(OUT_DIR.glob('*.mp3')))} MP3 assets ({total_kb:.1f} KB total) in {OUT_DIR}")


if __name__ == "__main__":
    main()
