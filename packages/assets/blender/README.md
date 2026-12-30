# Blender Asset Pipeline

This directory contains headless Blender Python scripts that generate the stylized-PBR `.glb` assets loaded from `packages/assets/public/assets/models/`.

## Running a Builder Script

Run any script headlessly from the repository root (with `blender` on your `PATH`):

```bash
blender --background --python packages/assets/blender/<script>.py
```

Scripts export directly to `packages/assets/public/assets/models/` using package-relative paths, and many scripts also re-import the exported `.glb` to render lookdev verification stills. Avoid committing temporary render outputs or machine-specific paths.

## Script-to-Asset Map

| Script | Output GLB (`packages/assets/public/assets/models/`) | Notes |
| --- | --- | --- |
| `packages/assets/blender/build_sorry_truck.py` | `sorry_truck.glb`, `police_suv.glb` | Builds the hero Skull Rig (imports `packages/assets/blender/assets/skull_base_cc0.glb`) and the police SUV. |
| `packages/assets/blender/build_pit_viper_truck.py` | `pit_viper_truck.glb` | Builds the Colani-style Pit Viper aero semi with full split L/R headlights, `FrontBumperPivot`, and `StackRightPivot` damage parity (`<= 38` intact draw calls). |
| `packages/assets/blender/build_the_pack_chopper.py` | `the_pack_chopper.glb` | Builds the sculpted THE_PACK flame skeleton chopper with CC0 skull rider, translucent `SunglassesLens` visor over `GlowingEyePupil`, connected springer fork and ape-hangers, and `WheelPivotFL`-parented headlamp (`<= 34` intact draw calls). |
| `packages/assets/blender/build_truck_kits.py` | `truck_kits.glb` | Builds modular mid-run Job Form attachment kits (`TIMBER HAULER`, `ROAD RAGER`, `FUEL RUNNER`, `CH.04 PIRATE`). |
| `packages/assets/blender/build_bystanders.py` | `bystanders.glb` | Builds the 5 instanced PNW bystander archetypes. |
| `packages/assets/blender/build_civilian_cars.py` | `civilian_cars.glb` | Builds civilian traffic archetypes (hatchback, pickup, sedan). |
| `packages/assets/blender/build_news_chopper.py` | `news_chopper.glb` | Builds the CH.04 broadcast news helicopter. |
| `packages/assets/blender/build_swat_van.py` | `swat_van.glb` | Builds the armored tactical SWAT van. |
| `packages/assets/blender/build_state_interceptor.py` | `state_interceptor.glb` | Builds the PNW highway-patrol State Interceptor fastback (`<= 10` meshes). |
| `packages/assets/blender/build_heavy_enforcer.py` | `heavy_enforcer.glb` | Builds the 6x6 County Heavy Enforcer armored tactical wrecker (`<= 10` meshes). |
| `packages/assets/blender/build_world_props.py` | `world_props.glb` | Builds stylized-PBR world prop meshes. |

## Hero Truck Node Naming Contract

`src/entities/SorryTruck.ts` binds steering, exhaust effects, and granular damage effects by exact object/empty name:

- **Steering & wheels:** `WheelPivotFL`, `WheelPivotFR`, `Wheel*` (rolling wheel groups), `TireFL/FR`, `RimFL/FR`
- **Exhaust origins:** `StackTipL`, `StackTipR`
- **Granular damage pivots & lenses:**
  - `HeadlightIntactL`, `HeadlightIntactR`
  - `HeadlightBrokenL`, `HeadlightBrokenR`
  - `FrontBumperPivot`
  - `StackRightPivot`
  - `DamageStage1`, `DamageStage2`

Both `sorry_truck.glb` and `pit_viper_truck.glb` expose the full per-side headlight and damage-pivot contract above (`<= 38` intact visible draw calls).

## Draw-Call & Coordinate Conventions

- **Blender axes:** `+Y` forward, `+Z` up, `+X` right, ground plane at `Z = 0.0` (glTF export maps this to Three.js `-Z` forward, `+Y` up).
- **Material merging:** Join static sub-meshes by shared material to minimize runtime draw calls.
- **Playable rig budget:** Keep visible intact draw calls `<= 38` (tested by `tests/pitViperTruck.test.ts`), and keep Layer 1 / Cab Cam total `<= 42` and world peak `< 520`.
