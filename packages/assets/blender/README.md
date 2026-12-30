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
| `packages/assets/blender/common/uv_bake.py` | Shared helper module | Procedural NumPy PBR triplet synthesis (BaseColor, packed ORM with glTF Occlusion, tangent normal), curved fenders, hollow brake rotors, ground-contact check, Draco + WebP export, and 2x2 Cycles lookdev sheet renderer. |
| `packages/assets/blender/build_sorry_truck.py` | `sorry_truck.glb`, `police_suv.glb` | Builds the hero Skull Rig with smooth cobalt metallic clearcoat, emerald mirror shades, bullet roof marker lights, anchored air-brake coils, `SORRRY!` plate, Draco + WebP compression (`<= 38` intact draw calls), and the police SUV. |
| `packages/assets/blender/build_pit_viper_truck.py` | `pit_viper_truck.glb` | Builds the Colani-style Pit Viper aero semi with full split L/R headlights, `FrontBumperPivot`, and `StackRightPivot` damage parity (`<= 38` intact draw calls). |
| `packages/assets/blender/build_the_pack_chopper.py` | `the_pack_chopper.glb` | Builds the sculpted THE_PACK flame skeleton chopper with blackbody gradient curved flame wisps, contoured vest + 3D ribs + vertebrae, open spoked front and rear wheels, Hog Rash rider/weapon anchors, Draco + WebP (`<= 34` intact draw calls). |
| `packages/assets/blender/build_pit_viper_bike.py` | `pit_viper_bike.glb` | Builds the Hog Rash Pit Viper neon aero superbike with continuous side-projected obsidian/cyan/magenta livery, Y-spoke rims, hollow brake rotors, coilover monoshock, clip-ons, TFT dash, and Hog Rash anchors (`<= 28` meshes, Draco + WebP). |
| `packages/assets/blender/build_sorrry_hog.py` | `sorrry_hog.glb` | Builds the Hog Rash weathered steel-blue skull cruiser with upright `SORRRY!` tank graphics on both sides, 45° finned V-twin, curved bobber fenders, oiled leather saddle, eye-aligned emerald shades, and Hog Rash anchors (`<= 28` meshes, Draco + WebP). |
| `packages/assets/blender/build_combat_riders.py` | `combat_riders.glb` | Builds the shared humanoid biker `Armature`, `WeaponSocket_L/R`, 3 contoured skinned variants (`Rider_Player`, `Rider_Rival`, `Rider_Patrol`, `<= 6` meshes each), and 8 baked NLA animations (WebP, uncompressed skinning). |
| `packages/assets/blender/build_weapons.py` | `weapons.glb` | Builds 6 Hog Rash melee weapons (`Weapon_Chain`, `Weapon_Bat`, `Weapon_Crowbar`, `Weapon_Wrench`, `Weapon_Rebar`, `Weapon_Cone`), grip at `(0, 0, 0)`, shaft along `+Z`, `<= 2` meshes each (Draco + WebP). |
| `packages/assets/blender/build_highway_props.py` | `highway_props.glb` | Builds 10 grounded Hog Rash modular highway props (`<= 3` single-primitive meshes each, Draco + WebP). |
| `packages/assets/blender/build_truck_kits.py` | `truck_kits.glb` | Builds modular mid-run Job Form attachment kits (`TIMBER HAULER`, `ROAD RAGER`, `FUEL RUNNER`, `PIRATE VAN`). |
| `packages/assets/blender/build_bystanders.py` | `bystanders.glb` | Builds the 5 instanced PNW bystander archetypes. |
| `packages/assets/blender/build_civilian_cars.py` | `civilian_cars.glb` | Builds civilian traffic archetypes (hatchback, pickup, sedan). |
| `packages/assets/blender/build_news_chopper.py` | `news_chopper.glb` | Builds the news helicopter. |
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
- **Playable rig budget:** Keep visible intact draw calls `<= 38` (tested by `apps/small-earth/tests/pitViperTruck.test.ts`), and keep Layer 1 / Cab Cam total `<= 42` and world peak `< 520`.
