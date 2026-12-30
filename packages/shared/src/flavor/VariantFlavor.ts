import type { StuntTrickId } from '../types/sharedTypes';

/**
 * Pure headless flavor & copy overrides keyed by playable vehicle variant.
 * Keeps r/THE_PACK wholesome-aggro biker copy centralized (ALL CAPS, PG-13,
 * zero em/en dashes for NewsTicker compatibility) without sprinkling variant
 * conditionals across gameplay modules.
 */

export type PlayableRigId = 'skull' | 'pit-viper' | 'the-pack';

export interface RigFlavorPack {
  readonly facecamLabel: string;
  readonly sorryBtnMain: string;
  readonly sorryPopupPool: readonly string[];
  readonly wheeliePopup: string;
  readonly clibbinsPopupPool: readonly string[];
  readonly bustedSubtitle: string;
  readonly facecamIdle: string;
  readonly facecamYell: string;
  readonly facecamWince: string;
  readonly facecamBusted: string;
  readonly facecamTiers: readonly [string, string, string, string];
  readonly stunt180Label: string;
  readonly stunt360Label: string;
  readonly stunt540Label: string;
  readonly stunt720Label: string;
  readonly stunt1080Label: string;
  readonly stuntMegaLabel: string;
  readonly shockwaveHex: number;
  readonly headlineHorn: string;
  readonly headlineBusted: string;
}

const DEFAULT_FLAVOR: RigFlavorPack = {
  facecamLabel: 'CAB CAM',
  sorryBtnMain: "I'M SORRRY!",
  sorryPopupPool: [
    "I'M SORRRY!!",
    'PEDAL ONLY GOES DOWN!!',
    "NO BRAKES!! I'M SORRRY!!",
    'I ALREADY APOLOGIZED, MOVE!!',
  ],
  wheeliePopup: 'WHEELIE!',
  clibbinsPopupPool: ['WHOA!'],
  bustedSubtitle: "i said i was sorry... the gas pedal stuck... i'm sorry, i'm sorry...",
  facecamIdle: 'POLITE',
  facecamYell: "I'M SORRRY!!",
  facecamWince: 'WINCE!!',
  facecamBusted: 'BUSTED...',
  facecamTiers: ['POLITE', 'PANICKING', 'SPIRALING', 'EXHAUSTED'],
  stunt180Label: '180 POLITE TWIST!',
  stunt360Label: '360 APOLOGY SPIN!',
  stunt540Label: '540 EXCUSE ME SPIN!',
  stunt720Label: '720 DOUBLE SORRY!!',
  stunt1080Label: '1080 TRIPLE APOLOGY!!',
  stuntMegaLabel: 'MEGA APOLOGY SPIN!!',
  shockwaveHex: 0x39ff14,
  headlineHorn: 'SUSPECT BLARES AIR HORN AND APOLOGIZES TO TRAFFIC',
  headlineBusted: 'RUNAWAY SKULL SEMI FINALLY STOPPED IN DITCH, STILL SCREAMING SORRY!',
};

const PIT_VIPER_FLAVOR: RigFlavorPack = {
  ...DEFAULT_FLAVOR,
  sorryPopupPool: ["I'M SORRRY!"],
  bustedSubtitle: 'Turbo lag hit at the apex... tell my pit crew I won on style points.',
  headlineBusted: 'NEON RIG PULLED OVER! DRIVER INSISTS IT WAS A QUALIFYING LAP',
  shockwaveHex: 0xff2bd6,
};

const THE_PACK_FLAVOR: RigFlavorPack = {
  facecamLabel: 'HOG CAM',
  sorryBtnMain: 'AROOO! SORRY!!',
  sorryPopupPool: [
    'MY BAD BROTHER!! AROOO!!',
    'I RESPECT YOUR LANE MFER!!',
    'SINCERE APOLOGIES!! STAY HYDRATED!!',
    'ACCOUNTABILITY IS BADAZZ!!',
  ],
  wheeliePopup: 'CRANKIN THE HOG!! AROOO!!',
  clibbinsPopupPool: ['GRASS CLIBBINS!!', 'ALMOST HADDALAYERDOWN!!'],
  bustedSubtitle: "GRASS CLIBBINS GOT ME BROTHER... HADDALAYERDOWN... TELL BARB I'M SORRY!!",
  facecamIdle: "CRANKIN' HOG",
  facecamYell: 'AROOO! SORRY!!',
  facecamWince: 'MY LUMBAR!!',
  facecamBusted: 'HADDALAYERDOWN',
  facecamTiers: ["CRANKIN' HOG", 'SPEAK UP!!', 'NEED WATER!', 'PAST BEDTIME'],
  stunt180Label: '180 RESPECTFUL TURN!!',
  stunt360Label: '360 HOG CRANK SPIN!!',
  stunt540Label: "540 CRANKIN' TWIST!!",
  stunt720Label: '720 BADAZZ ZIPPER MERGE!!',
  stunt1080Label: '1080 TRIPLE HOG CRANK!!',
  stuntMegaLabel: 'BADAZZ MEGA CRANK!!',
  shockwaveHex: 0xff5a00,
  headlineHorn: 'SKELETON BIKER YELLS: DRINK WATER AND CALL YOUR MOM!',
  headlineBusted: 'CLIBBINS ON ASPHALT! SKELETON RIG HADDALAYERDOWN!',
};

export const RIG_FLAVOR: Record<PlayableRigId, RigFlavorPack> = {
  skull: DEFAULT_FLAVOR,
  'pit-viper': PIT_VIPER_FLAVOR,
  'the-pack': THE_PACK_FLAVOR,
};

export function getRigFlavor(variant: PlayableRigId): RigFlavorPack {
  return RIG_FLAVOR[variant];
}

export function getStuntTrickLabel(
  flavor: RigFlavorPack,
  trick: { id: StuntTrickId; nominalDegrees: number },
): string {
  switch (trick.id) {
    case 'spin180':
      return flavor.stunt180Label;
    case 'spin360':
      return flavor.stunt360Label;
    case 'spin540':
      return flavor.stunt540Label;
    case 'spin720':
      return flavor.stunt720Label;
    case 'spin1080':
      return trick.nominalDegrees > 1080
        ? `${trick.nominalDegrees} ${flavor.stuntMegaLabel}`
        : flavor.stunt1080Label;
  }
}
