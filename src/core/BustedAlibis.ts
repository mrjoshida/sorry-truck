import { SMALL_EARTH_CIRCUMFERENCE_M, type GameSnapshot } from './GameState';
import type { JobFormId } from './JobFormManager';
import type { PoliceUnitType } from './PoliceEscalation';
import type { PlayableRigId } from './VariantFlavor';
import type { WeatherZoneId } from './WeatherDirector';

export type BustedPoliceUnitType = PoliceUnitType;

export type BustedCulprit =
  | 'spike_strip'
  | 'boxed_in'
  | 'clibbins'
  | 'heavy_enforcer'
  | 'swat_ram'
  | 'interceptor_pit'
  | 'police_ram'
  | 'building_wall'
  | 'bare_rims'
  | 'generic';

export interface BustedContext {
  readonly onGrass?: boolean;
  readonly recentClibbinsSec?: number;
  readonly lastDamagingUnitType?: BustedPoliceUnitType | null;
  readonly activeJobForm?: JobFormId;
  readonly weatherZone?: WeatherZoneId;
}

export interface BustedCopy {
  readonly culprit: BustedCulprit;
  readonly subtitle: string;
  readonly headline: string;
  readonly ticketAlibi: string;
}

type TemplateVars = Record<string, string>;

const JOB_FORM_LABELS: Record<JobFormId, { pack: string; skull: string; viper: string }> = {
  stock: { pack: 'STOCK HOG', skull: 'stock rig', viper: 'stock chassis' },
  logging: { pack: 'TIMBER HAULER', skull: 'timber trailer', viper: 'lumber aero kit' },
  dozer: { pack: 'ROAD RAGER PLOW', skull: 'dozer blade', viper: 'carbon snowplow' },
  tanker: { pack: 'FUEL RUNNER TANK', skull: 'fuel tanker', viper: 'nitro fuel pod' },
  broadcast: { pack: 'CH.04 PIRATE RIG', skull: 'news van dish', viper: 'satellite uplink' },
};

function plural(count: number, singular: string, pluralWord: string): string {
  const n = Math.max(0, Math.round(count));
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

function clampRng(rng: () => number): number {
  const v = rng();
  if (!Number.isFinite(v)) return 0;
  return Math.min(0.999999999, Math.max(0, v - Math.floor(v)));
}

function pick<T>(items: readonly T[], rng: () => number): T {
  const idx = Math.floor(clampRng(rng) * items.length);
  return items[idx] ?? items[0];
}

function fillTemplate(template: string, vars: TemplateVars): string {
  return template.replace(/\{([a-z0-9_]+)\}/gi, (_, key: string) => vars[key] ?? '');
}

/**
 * Classifies what actually busted the player from GameSnapshot + live telemetry.
 * Strictly gates `clibbins` on real off-road grass or a recent Clibbins wobble.
 */
export function resolveBustedCulprit(
  variant: PlayableRigId,
  snap: Pick<GameSnapshot, 'bustedCause' | 'bustedDetail' | 'bareRims'>,
  context: BustedContext = {},
): BustedCulprit {
  const detail = (snap.bustedDetail || '').trim().toUpperCase();
  const hasRecentClibbins = (context.recentClibbinsSec ?? 0) > 0;
  const onGrass = Boolean(context.onGrass);

  if (detail.includes('SPIKE')) return 'spike_strip';
  if (snap.bustedCause === 'boxed_in' || detail.includes('BOXED IN')) return 'boxed_in';
  if (detail.includes('ENFORCER') || context.lastDamagingUnitType === 'enforcer') {
    return 'heavy_enforcer';
  }
  if (detail.includes('SWAT') || context.lastDamagingUnitType === 'swat') {
    return 'swat_ram';
  }
  if (detail.includes('INTERCEPTOR') || context.lastDamagingUnitType === 'interceptor') {
    return 'interceptor_pit';
  }
  if (detail.includes('POLICE')) return 'police_ram';
  if (detail.includes('BUILDING') || detail.includes('HEAVY IMPACT')) {
    if (hasRecentClibbins) return 'clibbins';
    return 'building_wall';
  }
  if (hasRecentClibbins || (onGrass && variant === 'the-pack')) {
    return 'clibbins';
  }
  if (onGrass) return 'clibbins';
  if (snap.bareRims) return 'bare_rims';
  return 'generic';
}

interface RigVoiceBank {
  readonly culpritClauses: Record<BustedCulprit, readonly string[]>;
  readonly headlines: Record<BustedCulprit, readonly string[]>;
  readonly partingPleas: readonly string[];
  readonly slots: Record<string, readonly string[]>;
  readonly buildStatExcuses: (
    snap: GameSnapshot,
    context: BustedContext,
    vars: TemplateVars,
    culprit: BustedCulprit,
  ) => string[];
}

const PACK_BANK: RigVoiceBank = {
  slots: {
    part: ['CHROME FENDERS', 'REAR AXLE', 'SISSY BAR', 'APE HANGERS', 'EXHAUST PIPES'],
    tires: ['FRONT SLICKS', 'WHITEWALLS', 'REAR TIRE', 'HOG RADIALS'],
    person: ['BARB', 'DEB', 'MY CHIROPRACTOR', 'THE HOA', 'BIG DAVE', 'MY MOM'],
    signoff: [
      "I'M SORRY",
      'SAVE ME A CASSEROLE',
      "DON'T SELL THE TRAILER",
      'DRINK MORE WATER',
      'TURN OFF THE CROCKPOT',
      'WATER THE FERNS',
    ],
    wood_reason: ['WINTER FIREWOOD', 'A RESPECTFUL CAMPFIRE', 'MY DECK REMODEL', 'CHILI NIGHT'],
    wall_claim: ['JUMPED RIGHT IN MY LANE', 'HAD ZERO REFLECTORS', 'FORGOT TO YIELD'],
    place: ['COSTCO', 'THE CRACKER BARREL', 'BINGO NIGHT', 'THE TACKLE SHOP'],
  },
  culpritClauses: {
    spike_strip: [
      'DOT SPIKE STRIP SHREDDED MY {tires} BROTHER',
      'COUNTY SPIKES ATE MY {tires} CLEAN OFF MFER',
      'THOSE HIGHWAY SPIKES VIOLATED MY {tires} BROTHER',
    ],
    boxed_in: [
      'THE WHOLE PRECINCT BOXED IN THE HOG BROTHER',
      'PINNED DOWN IN A FOUR WAY SQUAD CAR HUG MFER',
      'TOO MANY PATROL CARS FOR ONE RESPECTFUL TURN BROTHER',
    ],
    clibbins: [
      'GRASS CLIBBINS GOT ME BROTHER, HADDALAYERDOWN',
      'FRESH WET CLIBBINS TOOK OUT MY {tires} MFER, HADDALAYERDOWN',
      'GOBBLESS, UNSWEPT CLIBBINS SENT THE HOG SIDEWAYS BROTHER',
    ],
    heavy_enforcer: [
      'HEAVY ENFORCER BUILT LIKE A BRICK FRIDGE TAPPED MY {part} BROTHER',
      'ARMORED ENFORCER REFUSED TO ZIPPER MERGE MFER',
      'THAT SIX TON ENFORCER DISRESPECTED MY PERSONAL SPACE BROTHER',
    ],
    swat_ram: [
      'SWAT VAN CAME IN HOT WITHOUT BLINKERS BROTHER',
      'TACTICAL SWAT RAM BENT MY {part} MFER',
      'SWAT BOYS SHOWED ZERO LANE ETIQUETTE BROTHER',
    ],
    interceptor_pit: [
      'INTERCEPTOR PULLED A SNEAKY PIT ON MY {part} BROTHER',
      'HIGH SPEED INTERCEPTOR SPUN THE HOG OUT MFER',
      'THAT INTERCEPTOR NUDGED MY REAR QUARTER MID CRANK BROTHER',
    ],
    police_ram: [
      'COUNTY CRUISER BODY CHECKED MY {part} BROTHER',
      'PATROL CAR MERGED STRAIGHT INTO MY HOG MFER',
      'DEPUTY BUMPED MY CHROME WITHOUT EVEN WAVING BROTHER',
    ],
    building_wall: [
      'MASONRY WALL {wall_claim} MFER',
      'THAT BRICK STOREFRONT {wall_claim} BROTHER',
      'CONCRETE CORNER JUMPED OUT IN FRONT OF MY {part} MFER',
    ],
    bare_rims: [
      'SPARKED DOWN TO BARE RIMS AND RAN OUT OF RUBBER BROTHER',
      'ZERO TREAD LEFT ON THE HOG MFER, PURE STEEL SPARKS',
      'MY {tires} TURNED INTO CONFETTI MILES AGO BROTHER',
    ],
    generic: [
      'HAD TO PARK THE HOG BEFORE BEDTIME BROTHER',
      'HADDALAYERDOWN FOR SAFETY REASONS MFER',
      'MY {part} FILED AN OFFICIAL NOISE COMPLAINT BROTHER',
    ],
  },
  headlines: {
    spike_strip: [
      'SPIKE STRIP FLATTENS FLAMING HOG! BIKER CITES TIRE WARRANTY!',
      'CH.04: COUNTY SPIKES HALT SKELETON CHOPPER IN SHOWER OF SPARKS!',
    ],
    boxed_in: [
      'PRECINCT CORRALS SKELETON BIKER! SUSPECT URGES DEPUTIES TO HYDRATE!',
      'HOG BOXED IN BY SQUAD CARS! DRIVER APPLAUDS TEAMWORK!',
    ],
    clibbins: [
      'CLIBBINS ON GRASS! SKELETON RIG HADDALAYERDOWN!',
      'WET LAWN CLIPPINGS END CHOPPER RUN! BIKER BLAMES HOA!',
    ],
    heavy_enforcer: [
      'HEAVY ENFORCER HALTS FLAMING HOG! BIKER RESPECTS THE TONNAGE!',
      'ARMORED RIG WINS SUMMIT WITH SKELETON CHOPPER!',
    ],
    swat_ram: [
      'SWAT VAN RAMS SKELETON CHOPPER! DRIVER ASKS FOR CHIROPRACTOR!',
      'TACTICAL UNIT ENDS HOG CRANK! BIKER CALLS IT A FAIR TACKLE!',
    ],
    interceptor_pit: [
      'INTERCEPTOR PITS SKELETON HOG! BIKER RATES SPIN 10 OUT OF 10!',
      'HIGH SPEED PIT MANEUVER SPINS OUT FLAMING CHOPPER!',
    ],
    police_ram: [
      'PATROL CRUISER CHECKS SKELETON BIKER INTO CURB!',
      'DEPUTY RAMS FLAMING HOG! SUSPECT COMPLIMENTS BUMPER WORK!',
    ],
    building_wall: [
      'BRICK WALL HALTS SKELETON BIKER! DRIVER CLAIMS IT DID NOT YIELD!',
      'FLAMING CHOPPER LOSES DEBATE WITH DOWNTOWN MASONRY!',
    ],
    bare_rims: [
      'SKELETON RIG RIDES BARE RIMS TO FIERY STOP! SPARKS VISIBLE FROM ORBIT!',
      'NO RUBBER LEFT! FLAMING HOG COASTS TO RESPECTFUL HALT!',
    ],
    generic: [
      'SKELETON BIKER FINALLY PULLED OVER! URGES VIEWERS TO CALL MOM!',
      'FLAMING HOG PARKED BY SHERIFF! DRIVER HEADS HOME FOR CASSEROLE!',
    ],
  },
  partingPleas: [
    'TELL {person} {signoff}!!',
    'AROOO, TELL {person} {signoff}!!',
    'PLEASE INFORM {person} {signoff}!!',
  ],
  buildStatExcuses(snap, context, vars, culprit) {
    const pool: string[] = [];
    if (snap.treesFelled >= 3) {
      pool.push(`ONLY FELLED ${plural(snap.treesFelled, 'TREE', 'TREES')} FOR ${vars.wood_reason}`);
    }
    if (snap.buildingsSmashed >= 2) {
      pool.push(`REMODELED ${plural(snap.buildingsSmashed, 'BUILDING', 'BUILDINGS')} FREE OF CHARGE`);
    }
    if (snap.copsWrecked >= 2) {
      pool.push(`RESPECTFULLY RETIRED ${plural(snap.copsWrecked, 'SQUAD CAR', 'SQUAD CARS')}`);
    }
    if (snap.apologiesYelled === 0) {
      pool.push('ZERO SORRYS YELLED, TOO BUSY HYDRATING');
    }
    if (snap.survivalSec > 0 && snap.survivalSec < 15) {
      pool.push(`ONLY LASTED ${Math.max(1, Math.round(snap.survivalSec))} SECONDS BEFORE NAP TIME`);
    }
    if (snap.bareRims && culprit !== 'bare_rims') {
      pool.push('RIDING BARE RIMS LIKE A TRUE PATRIOT');
    }
    if (context.activeJobForm && context.activeJobForm !== 'stock') {
      pool.push(`HAULING FULL ${JOB_FORM_LABELS[context.activeJobForm].pack} DUTY`);
    }
    if (context.weatherZone === 'coastal_storm') {
      pool.push('THIS COASTAL STORM SOAKED MY FLANNEL');
    } else if (context.weatherZone === 'harbor_fog') {
      pool.push('COULD BARELY SEE MY HANDLEBARS IN THAT HARBOR FOG');
    } else if (context.weatherZone === 'neon_nightfall') {
      pool.push('STAYED OUT WAY PAST MY BEDTIME IN NEON NIGHTFALL');
    }
    if (pool.length === 0) {
      pool.push(
        'MY LUMBAR GAVE OUT MID CRANK',
        `LEFT MY KNEE BRACE AT ${vars.place}`,
        'MY DOCTOR SAID KEEP THE HEART RATE DOWN',
      );
    }
    return pool;
  },
};

const SKULL_BANK: RigVoiceBank = {
  slots: {
    part: ['fanged grille', 'steel bumper', 'twin stacks', 'front axle', 'radiator'],
    tires: ['front steers', 'rear dualies', 'drive tires', 'all six tires'],
    claim: [
      'the gas pedal welded itself to the floor',
      'the brakes gave up three miles back',
      'I yelled sorry the whole way through',
      'the air horn jammed wide open',
    ],
    excuse_note: [
      'I was screaming sorry at 80 mph',
      'I already apologized before impact',
      'the throttle stuck wide open',
      'nobody moved when I yelled sorry',
    ],
    signoff: [
      "i said i was sorry... i'm sorry, i'm sorry...",
      "the gas pedal stuck... i'm sorry, i'm sorry...",
      "no brakes, just diesel and regret... i'm sorry...",
      "why wouldn't this town get out of the way... i'm sorry...",
      "i'm sorry, i'm sorry, i couldn't stop...",
    ],
    landmark: ['that gas station', 'the whole block', 'Main Street', 'that porch in the fast lane'],
  },
  culpritClauses: {
    spike_strip: [
      'County spike strip tore my {tires} to shreds, still kept it floored',
      'Blew right over those highway spikes on my {tires} at full throttle',
      'Roadblock spikes peeled my {tires} off the rims, still would not lift',
    ],
    boxed_in: [
      'Took the whole precinct to pin 15 tons of runaway diesel in place',
      'Four squad cars wedged my {part} shut before I could break loose',
      'Pinned in a steel cage of cruisers with the pedal still jammed down',
    ],
    clibbins: [
      'Hit wet shoulder grass at 75 mph and sent the rear axle sideways',
      'Slick turf under my {tires} spun the rig straight into the ditch',
      'Skidded off the shoulder on wet lawn clippings with zero brakes left',
    ],
    heavy_enforcer: [
      'Armored Enforcer met my {part} head on and finally stopped the freight train',
      'Six ton Enforcer rammed my {part} dead in the street',
      'Hit a rolling brick Enforcer full bore and folded my {part}',
    ],
    swat_ram: [
      'SWAT van slammed my {part} broadside at full boost',
      'Tactical SWAT ram crunched my {part} into the curb',
      'Took a full speed SWAT hit to the {part} while screaming sorry',
    ],
    interceptor_pit: [
      'Interceptor hooked my {part} and whipped 15 tons into a ditch spin',
      'High speed interceptor PIT spun the skull rig straight off the asphalt',
      'State interceptor clipped my rear quarter mid meltdown',
    ],
    police_ram: [
      'County cruiser body checked my {part} right off the fast lane',
      'Took a squad car straight to the {part} with the throttle pinned',
      'Patrol cruiser rammed my {part} hard enough to kill the engine',
    ],
    building_wall: [
      'Somebody built a brick wall right in the fast lane outside {landmark}',
      'Concrete wall jumped straight in front of my {part} at 80 mph',
      'Plowed my {part} into solid masonry after flattening {landmark}',
    ],
    bare_rims: [
      'Ground my {tires} down to flaming bare steel and kept hammering it',
      'Zero rubber left on my {tires}, running pure diesel and rim sparks',
      'Melted my {tires} to glowing steel rims miles before the ditch',
    ],
    generic: [
      'Pedal stayed welded to the floor until my {part} finally blew',
      'Fifteen tons of diesel and regret finally ran out of road',
      'My {part} gave out before my foot ever left the gas',
    ],
  },
  headlines: {
    spike_strip: [
      'COUNTY SPIKE STRIP SHREDS RUNAWAY SKULL SEMI! DRIVER STILL FLOORING IT ON SPARKS!',
      'HIGHWAY SPIKES HALT 15 TON MENACE! SUSPECT SCREAMS SORRY FROM DITCH!',
    ],
    boxed_in: [
      'ENTIRE PRECINCT CORRALS RUNAWAY SKULL RIG! PEDAL STILL WELDED TO FLOOR!',
      'SQUAD CARS PIN FLAMING SKULL SEMI! DRIVER MUTTERS SORRY IN STEAM CLOUD!',
    ],
    clibbins: [
      'RUNAWAY SKULL SEMI SKIDS OFF WET SHOULDER! DITCH CLAIMS 15 TON FREIGHT TRAIN!',
      'SLICK GRASS SPINS OUT SKULL RIG AT 75 MPH! SUSPECT STILL APOLOGIZING!',
    ],
    heavy_enforcer: [
      'HEAVY ENFORCER HALTS RUNAWAY SKULL SEMI IN HEAD ON COLLISION!',
      'ARMORED ENFORCER STOPS 15 TON MENACE! BOTH BUMPERS REDUCED TO SCRAP!',
    ],
    swat_ram: [
      'SWAT VAN SLAMS RUNAWAY SKULL RIG INTO CURB! CHASE ENDS IN DIESEL SMOKE!',
      'TACTICAL RAM HALTS SCREAMING SKULL SEMI! SHADES STILL GLOWING!',
    ],
    interceptor_pit: [
      'STATE INTERCEPTOR PITS RUNAWAY SKULL RIG! 15 TONS SENT SPINNING INTO DITCH!',
      'HIGH SPEED PIT MANEUVER ENDS SKULL SEMI RAMPAGE!',
    ],
    police_ram: [
      'COUNTY CRUISER RAMS RUNAWAY SKULL SEMI TO FIERY HALT!',
      'DEPUTIES SMASH SCREAMING SKULL RIG OFF FAST LANE!',
    ],
    building_wall: [
      'CONCRETE WALL FINALLY STOPS RUNAWAY SKULL SEMI! DRIVER BLAMES ZONING!',
      'DOWNTOWN MASONRY WINS STANDOFF WITH 15 TON SKULL RIG!',
    ],
    bare_rims: [
      'SKULL SEMI GRINDS TO HALT ON FLAMING BARE STEEL! ROADWAY SCORCHED!',
      'NO TIRES, NO BRAKES: RUNAWAY SKULL RIG SPARKS OUT IN DITCH!',
    ],
    generic: [
      'RUNAWAY SKULL SEMI FINALLY STOPPED IN DITCH, STILL SCREAMING SORRY!',
      '15 TON MENACE WRECKED! DRIVER MUTTERS GAS PEDAL STUCK!',
    ],
  },
  partingPleas: [
    '{signoff}',
    'tell dispatch {claim}... {signoff}',
    'officer, {claim}... {signoff}',
  ],
  buildStatExcuses(snap, context, vars, culprit) {
    const pool: string[] = [];
    if (snap.buildingsSmashed >= 2) {
      pool.push(`${vars.excuse_note} through ${plural(snap.buildingsSmashed, 'building', 'buildings')}`);
    }
    if (snap.treesFelled >= 3) {
      pool.push(`flattened ${plural(snap.treesFelled, 'tree', 'trees')} because the wheel would not turn back`);
    }
    if (snap.copsWrecked >= 2) {
      pool.push(`ran over ${plural(snap.copsWrecked, 'cruiser', 'cruisers')} while screaming sorry`);
    }
    if (snap.apologiesYelled === 0) {
      pool.push('blew my vocal cords out before I could even hit the horn');
    }
    if (snap.survivalSec > 0 && snap.survivalSec < 15) {
      pool.push(`wrecked a whole zip code in ${Math.max(1, Math.round(snap.survivalSec))} seconds flat`);
    }
    if (snap.bareRims && culprit !== 'bare_rims') {
      const laps = (Math.max(0, snap.distanceMeters) / SMALL_EARTH_CIRCUMFERENCE_M).toFixed(1);
      pool.push(`roaring on bare steel rims after ${laps} globe laps`);
    }
    if (context.activeJobForm && context.activeJobForm !== 'stock') {
      pool.push(`pushing 15 tons of ${JOB_FORM_LABELS[context.activeJobForm].skull} with zero brakes`);
    }
    if (context.weatherZone === 'coastal_storm') {
      pool.push('hydroplaned straight through that coastal storm at full throttle');
    } else if (context.weatherZone === 'harbor_fog') {
      pool.push('drove blind through harbor fog with the pedal pinned');
    } else if (context.weatherZone === 'neon_nightfall') {
      pool.push('neon nightfall glare could not stop my glowing shades');
    }
    if (pool.length === 0) {
      pool.push(
        `${vars.excuse_note} the entire way`,
        'the brakes burned off three blocks ago',
        'diesel fumes and adrenaline took the wheel',
      );
    }
    return pool;
  },
};

const PIT_VIPER_BANK: RigVoiceBank = {
  slots: {
    part: ['carbon splitter', 'synth diffuser', 'side skirts', 'twin turbos', 'rear wing'],
    tires: ['neon radials', 'soft slicks', 'rear tires', 'qualifying rubber'],
    person: ['my pit crew', 'my shades sponsor', 'the wind tunnel team', 'VHS Sports Desk', 'Turbo Greg'],
    signoff: [
      'keep the synth tape rolling',
      'blame the tire compound',
      'tell them I won on style points',
      'cancel the 1989 calendar shoot',
      'the radar gun was clearly uncalibrated',
    ],
    excuse_tech: ['turbo lag hit at apex', 'my polarized lenses were too dark', 'downforce peaked too early'],
  },
  culpritClauses: {
    spike_strip: [
      'County spike strip shredded my {tires} at peak boost',
      'Low tech highway spikes ruined my {tires}',
      'Those barbed strips totally wrecked my {tires}',
    ],
    boxed_in: [
      'Zero racing line left after the whole squad boxed in my {part}',
      'Pinned in gridlock like a rookie sedan',
      'Four patrol cars stole my apex and killed my boost',
    ],
    clibbins: [
      'Zero grip on damp grass clippings, lost my {part} downforce',
      'Off road lawn trimmings clogged my {part}',
      'Slick shoulder grass broke traction mid drift',
    ],
    heavy_enforcer: [
      'That rolling brick Enforcer wrecked my {part} drag coefficient',
      'Armored Enforcer ignored the blue flag and clipped my {part}',
      'Heavy Enforcer has zero respect for 80s aero',
    ],
    swat_ram: [
      'SWAT van divebombed the inside line and bent my {part}',
      'Tactical SWAT ram knocked my {part} out of alignment',
      'Zero sportsmanship on that SWAT shunt',
    ],
    interceptor_pit: [
      'Interceptor clipped my {part} right as the turbo spooled',
      'That interceptor pulled a dirty PIT on my rear diffuser',
      'High speed interceptor stole my slipstream and spun me out',
    ],
    police_ram: [
      'Patrol cruiser rubbed fenders with my {part}',
      'County cruiser bumped my {part} off the racing line',
      'Deputy ruined a pristine paint job on my {part}',
    ],
    building_wall: [
      'Concrete apex jumped two feet closer and ate my {part}',
      'Zero runoff area on that brick corner, goodbye {part}',
      'Downtown masonry refused to respect my braking zone',
    ],
    bare_rims: [
      'Melted all four radials down to glowing alloy rims',
      'Sparks off my {tires} looked sick right up until I stopped',
      'Zero rubber left after full throttle drift duty',
    ],
    generic: [
      'Called an early pit stop after my {part} overheated',
      'Pulled over purely to let the camera crew catch up',
      'My {part} demanded a cool down lap',
    ],
  },
  headlines: {
    spike_strip: [
      'SPIKES POP NEON RIG! DRIVER BLAMES UNSANCTIONED TRACK DEBRIS',
      'PIT VIPER SHREDS RADIALS ON COUNTY STRIP! STILL REFUSES TO REMOVE SHADES',
    ],
    boxed_in: [
      'NEON SEMI TRAPPED IN POLICE GRIDLOCK! DRIVER DEMANDS STEWARDS INQUIRY',
      'SQUAD CARS BOX IN PIT VIPER! ZERO APEX LEFT',
    ],
    clibbins: [
      'NEON RIG SPINS ON GRASS SHOULDER! DRIVER CITES AERO BALANCE',
      'LAWN DETOUR ENDS SYNTHWAVE RUN! SHADES REMAIN POLARIZED',
    ],
    heavy_enforcer: [
      'HEAVY ENFORCER CHECKS NEON RIG! DRIVER CALLS IT POOR AERO ETIQUETTE',
      'ARMORED UNIT ENDS PIT VIPER SPEED TRIAL',
    ],
    swat_ram: [
      'SWAT SHUNT HALTS PIT VIPER RIG! DRIVER BLAMES STEWARDS',
      'TACTICAL VAN WINS CORNER AGAINST NEON SEMI',
    ],
    interceptor_pit: [
      'INTERCEPTOR PITS PIT VIPER AT FULL BOOST! SPARKS LIGHT UP BLOCK',
      'HIGH SPEED PIT SPINS OUT NEON AERO RIG',
    ],
    police_ram: [
      'DEPUTY RUBS FENDERS WITH NEON SEMI! PAINT JOB IN SHAMBLES',
      'PATROL CRUISER ENDS PIT VIPER QUALIFYING LAP',
    ],
    building_wall: [
      'BRICK WALL ENDS PIT VIPER HOT LAP! DRIVER COMPLAINS OF ZERO RUNOFF',
      'NEON AERO SPLITTER LOSES TO DOWNTOWN MASONRY',
    ],
    bare_rims: [
      'PIT VIPER MELTS TIRES TO BARE RIMS! CH.04 CALLS IT RADICALLY ILLEGAL',
      'NEON RIG SPARKS TO HALT WITH ZERO TREAD REMAINING',
    ],
    generic: [
      'PIT VIPER RIG PULLED OVER! DRIVER INSISTS IT WAS A QUALIFYING LAP',
      'NEON SEMI CITED FOR EXCESSIVE SYNTHWAVE VELOCITY',
    ],
  },
  partingPleas: [
    'tell {person} {signoff}.',
    'radio {person}: {signoff}.',
    'pass a memo to {person}: {signoff}.',
  ],
  buildStatExcuses(snap, context, vars, culprit) {
    const pool: string[] = [];
    if (snap.copsWrecked >= 2) {
      pool.push(`lapped ${plural(snap.copsWrecked, 'cruiser', 'cruisers')} in qualifying trim`);
    }
    if (snap.buildingsSmashed >= 2) {
      pool.push(`carved a shortcut through ${plural(snap.buildingsSmashed, 'building', 'buildings')}`);
    }
    if (snap.treesFelled >= 3) {
      pool.push(`cleared ${plural(snap.treesFelled, 'tree', 'trees')} for cleaner sightlines`);
    }
    if (snap.apologiesYelled === 0) {
      pool.push('zero apologies logged, pure focus on split times');
    }
    if (snap.survivalSec > 0 && snap.survivalSec < 15) {
      pool.push(`a blazing ${Math.max(1, Math.round(snap.survivalSec))} second exhibition run`);
    }
    if (snap.bareRims && culprit !== 'bare_rims') {
      pool.push('ran soft slicks right down to bare metal');
    }
    if (context.activeJobForm && context.activeJobForm !== 'stock') {
      pool.push(`testing the prototype ${JOB_FORM_LABELS[context.activeJobForm].viper}`);
    }
    if (context.weatherZone === 'coastal_storm') {
      pool.push('forgot to bolt on the rain slicks for that storm');
    } else if (context.weatherZone === 'harbor_fog') {
      pool.push('harbor fog ruined my neon telemetry');
    } else if (context.weatherZone === 'neon_nightfall') {
      pool.push('peaked too hard in neon nightfall');
    }
    if (pool.length === 0) {
      pool.push(
        vars.excuse_tech,
        'boost gauge pinned past 1988 specs',
        'nobody warned me the city lacked curbing',
      );
    }
    return pool;
  },
};

const VOICE_BANKS: Record<PlayableRigId, RigVoiceBank> = {
  skull: SKULL_BANK,
  'pit-viper': PIT_VIPER_BANK,
  'the-pack': PACK_BANK,
};

function sanitizeNoDashSubstitutes(text: string): string {
  return text
    .replace(/[\u2013\u2014]/g, ',')
    .replace(/\s+-\s+/g, ', ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildCompactTicketAlibi(culpritClause: string, statExcuse: string, maxLen = 92): string {
  const combined = sanitizeNoDashSubstitutes(`${culpritClause}. ${statExcuse}.`);
  if (combined.length <= maxLen) return combined;
  const single = sanitizeNoDashSubstitutes(`${culpritClause}.`);
  if (single.length <= maxLen) return single;
  return `${single.slice(0, maxLen - 3).trimEnd()}...`;
}

/**
 * Generates context-aware, rig-voiced BUSTED copy (`subtitle`, `headline`, `ticketAlibi`)
 * using live bust telemetry, run statistics, and randomized Mad-Libs template slots.
 * Deterministic when supplied with a seeded `rng`.
 */
export function buildBustedCopy(
  variant: PlayableRigId,
  snap: GameSnapshot,
  context: BustedContext = {},
  rng: () => number = Math.random,
): BustedCopy {
  const bank = VOICE_BANKS[variant] ?? SKULL_BANK;
  const culprit = resolveBustedCulprit(variant, snap, context);

  const vars: TemplateVars = {};
  for (const [key, values] of Object.entries(bank.slots)) {
    vars[key] = pick(values, rng);
  }

  const culpritClause = fillTemplate(pick(bank.culpritClauses[culprit], rng), vars);
  const statPool = bank.buildStatExcuses(snap, context, vars, culprit);
  const statExcuse = fillTemplate(pick(statPool, rng), vars);
  const partingPlea = fillTemplate(pick(bank.partingPleas, rng), vars);
  const headline = sanitizeNoDashSubstitutes(fillTemplate(pick(bank.headlines[culprit], rng), vars));

  const subtitle = sanitizeNoDashSubstitutes(`${culpritClause}... ${statExcuse}... ${partingPlea}`);
  const ticketAlibi = buildCompactTicketAlibi(culpritClause, statExcuse);

  return {
    culprit,
    subtitle,
    headline,
    ticketAlibi,
  };
}
