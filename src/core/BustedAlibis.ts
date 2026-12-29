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
    part: ['front mudflaps', 'good radiator', 'left mirror', 'front bumper', 'chrome grille'],
    tires: ['front steers', 'rear dualies', 'drive tires', 'all six radials'],
    person: ['dispatch', 'my route manager', 'the bakery owner', 'my insurance guy', 'Aunt Linda'],
    signoff: [
      "it'll buff right out",
      'I left my number on the windshield',
      'I am genuinely so sorry',
      'I will bring donuts Monday',
      'put the drywall on my tab',
    ],
    excuse_note: ['my turn signal was on', 'I waved twice', 'I checked both mirrors', 'I tapped the horn politely'],
    shop: ['the pastry shop', 'the hardware store', 'city hall', 'the dry cleaner'],
  },
  culpritClauses: {
    spike_strip: [
      'Ope, that spike strip took out my {tires}',
      'Gosh, drove right over those county spikes on my {tires}',
      'Well shoot, those roadblock spikes shredded my {tires}',
    ],
    boxed_in: [
      'Ope, got myself boxed in real polite by the whole precinct',
      'Gosh, nowhere left to parallel park with all these cruisers',
      'Pinned in tight on all four corners, officer',
    ],
    clibbins: [
      'Ope, slid off onto the lawn clippings and lost the rear axle',
      'Gosh, wet shoulder grass got under my {tires}',
      'Sorry about the turf divots, slipped right off the shoulder',
    ],
    heavy_enforcer: [
      'Ope, that heavy enforcer really stood its ground against my {part}',
      'Gosh, did not see an armored enforcer in my blind spot',
      'Big enforcer truck nudged my {part} right to a stop',
    ],
    swat_ram: [
      'Ope, a SWAT van bumped my {part} pretty firm there',
      'Gosh, SWAT really did not want to let me merge',
      'Caught a sturdy shove from the SWAT van, my mistake',
    ],
    interceptor_pit: [
      'Ope, that interceptor gave my {part} a textbook PIT tap',
      'Gosh, got spun neatly by an interceptor cruiser',
      'Fast interceptor hooked my bumper before I could yield',
    ],
    police_ram: [
      'Ope, traded paint with a county cruiser on my {part}',
      'Gosh, deputy clipped my {part} mid apology',
      'Patrol cruiser tapped my rig clean out of commission',
    ],
    building_wall: [
      'Ope, misjudged the turning radius on that brick wall',
      'Gosh, that storefront corner snuck right up on my {part}',
      'Clipped the masonry outside {shop} with my {part}',
    ],
    bare_rims: [
      'Ope, wore all six tires down to bare rims',
      'Gosh, been coasting on sparks and good manners since mile two',
      'Ran clean out of tread on my {tires}',
    ],
    generic: [
      'Ope, looks like my semi finally called it a shift',
      'Gosh, pulled over to file my own paperwork',
      'Sorry to hold up traffic, my {part} gave up',
    ],
  },
  headlines: {
    spike_strip: [
      'COUNTY SPIKE STRIP STOPS POLITE SEMI, DRIVER APOLOGIZES TO TIRES',
      'SPIKES HALT SKULL RIG! TRUCKER OFFERS TO SWEEP UP RUBBER',
    ],
    boxed_in: [
      'DEPUTIES BOX IN POLITE SEMI! DRIVER THANKS THEM FOR THE ESCORT',
      'SKULL TRUCK CORRALLED DOWNTOWN, STILL SAYING SORRY',
    ],
    clibbins: [
      'POLITE SEMI SKIDS ON WET GRASS! PARKS DEPT RECEIVES APOLOGY CARD',
      'LAWN DETOUR ENDS SKULL TRUCK CHASE! DRIVER OFFERS TO RESEED',
    ],
    heavy_enforcer: [
      'HEAVY ENFORCER HALTS SKULL SEMI! TRUCKER COMPLIMENTS BUMPER STEEL',
      'ARMORED UNIT ENDS POLITE PURSUIT WITHOUT FURTHER DRYWALL LOSS',
    ],
    swat_ram: [
      'SWAT VAN RAMS SKULL SEMI TO STOP! SUSPECT OFFERS HANDSHAKE',
      'TACTICAL RAM ENDS APOLOGY SPREE! TRUCKER VERY REMORSEFUL',
    ],
    interceptor_pit: [
      'INTERCEPTOR PITS POLITE SEMI! DRIVER RATES SPIN VERY COURTEOUS',
      'HIGHWAY PIT MANEUVER STOPS SKULL RIG AFTER POLITE WAVE',
    ],
    police_ram: [
      'PATROL CRUISER HALTS SKULL SEMI! DRIVER STILL APOLOGIZING',
      'COUNTY DEPUTIES BUMP POLITE TRUCKER TO CURB',
    ],
    building_wall: [
      'DOWNTOWN BRICK WALL STOPS SKULL SEMI! DRIVER LEAVES INSURANCE NOTE',
      'MASONRY WINS STANDOFF WITH APOLOGETIC TRUCKER',
    ],
    bare_rims: [
      'SKULL SEMI STOPS ON BARE RIMS! DRIVER SORRY ABOUT ROAD SCRATCHES',
      'NO TREAD LEFT: POLITE TRUCKER FINALLY COASTS TO HALT',
    ],
    generic: [
      'SUSPECT FINALLY PULLED OVER, STILL APOLOGIZING',
      'POLITE SKULL SEMI CITED! DRIVER SIGNS TICKET WITH SMILEY FACE',
    ],
  },
  partingPleas: [
    'tell {person} {signoff}...',
    'please let {person} know {signoff}...',
    'if you see {person}, tell them {signoff}...',
  ],
  buildStatExcuses(snap, context, vars, culprit) {
    const pool: string[] = [];
    if (snap.buildingsSmashed >= 2) {
      pool.push(`${vars.excuse_note} before those ${plural(snap.buildingsSmashed, 'building', 'buildings')}`);
    }
    if (snap.treesFelled >= 3) {
      pool.push(`those ${plural(snap.treesFelled, 'tree', 'trees')} were leaning anyway`);
    }
    if (snap.copsWrecked >= 2) {
      pool.push(`only nudged ${plural(snap.copsWrecked, 'cruiser', 'cruisers')} by accident`);
    }
    if (snap.apologiesYelled === 0) {
      pool.push('meant to yell sorry, lost my voice');
    }
    if (snap.survivalSec > 0 && snap.survivalSec < 15) {
      pool.push(`barely made it ${Math.max(1, Math.round(snap.survivalSec))} seconds out of the depot`);
    }
    if (snap.bareRims && culprit !== 'bare_rims') {
      const laps = (Math.max(0, snap.distanceMeters) / SMALL_EARTH_CIRCUMFERENCE_M).toFixed(1);
      pool.push(`running bare rims after ${laps} globe laps`);
    }
    if (context.activeJobForm && context.activeJobForm !== 'stock') {
      pool.push(`still getting used to this ${JOB_FORM_LABELS[context.activeJobForm].skull}`);
    }
    if (context.weatherZone === 'coastal_storm') {
      pool.push('wipers could not keep up with that coastal storm');
    } else if (context.weatherZone === 'harbor_fog') {
      pool.push('harbor fog hid the whole curb');
    } else if (context.weatherZone === 'neon_nightfall') {
      pool.push('all those neon lights threw off my depth perception');
    }
    if (pool.length === 0) {
      pool.push(
        `${vars.excuse_note} the whole time`,
        'my coffee spilled right on the gearshift',
        'the GPS swore this was a frontage road',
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
