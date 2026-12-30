import { describe, expect, it } from 'vitest';
import { buildBustedCopy } from '../src/core/BustedAlibis';
import type { GameSnapshot } from '../src/core/GameState';
import { RIG_FLAVOR } from '@sorry-truck/shared/flavor/VariantFlavor';

function makePackSnap(overrides: Partial<GameSnapshot> = {}): GameSnapshot {
  return {
    phase: 'busted',
    apologiesOwed: 42000,
    apologiesYelled: 4,
    propsSmashed: 12,
    treesFelled: 5,
    buildingsSmashed: 2,
    copsWrecked: 3,
    distanceMeters: 1200,
    bigAirCount: 1,
    midairSpins: 1,
    hornHonks: 2,
    missionsCompleted: 1,
    combo: 0,
    comboTimer: 0,
    wantedStars: 3,
    maxStars: 3,
    health: 0,
    boxedInProgress: 0,
    shockwaveCooldown: 0,
    survivalSec: 65,
    vocalTier: 'busted',
    bareRims: false,
    lastCallout: 'BUSTED',
    lastCalloutAge: 0,
    bustedCause: 'health',
    bustedDetail: 'POLICE RAM',
    ...overrides,
  };
}

describe('THE_PACK Audio & Sentence Mapping', () => {
  const packFlavor = RIG_FLAVOR['the-pack'];

  it('contains all required badazz biker phrases and flavor text', () => {
    expect(packFlavor.sorryPopupPool).toContain('MY BAD BROTHER!! AROOO!!');
    expect(packFlavor.sorryPopupPool).toContain('I RESPECT YOUR LANE MFER!!');
    expect(packFlavor.sorryPopupPool).toContain('SINCERE APOLOGIES!! STAY HYDRATED!!');
    expect(packFlavor.sorryPopupPool).toContain('ACCOUNTABILITY IS BADAZZ!!');
    expect(packFlavor.wheeliePopup).toBe('CRANKIN THE HOG!! AROOO!!');
    expect(packFlavor.clibbinsPopupPool).toContain('GRASS CLIBBINS!!');
    expect(packFlavor.clibbinsPopupPool).toContain('ALMOST HADDALAYERDOWN!!');
    expect(packFlavor.bustedSubtitle).toMatch(/BROTHER|MFER|HADDALAYERDOWN/);
    expect(packFlavor.facecamYell).toBe('AROOO! SORRY!!');
    expect(packFlavor.facecamWince).toBe('MY LUMBAR!!');
    expect(packFlavor.facecamBusted).toBe('HADDALAYERDOWN');

    const dynamicClibbins = buildBustedCopy(
      'the-pack',
      makePackSnap({ bustedDetail: 'BUILDING WALL' }),
      { onGrass: true, recentClibbinsSec: 2.0 },
      () => 0,
    );
    expect(dynamicClibbins.subtitle).toContain('CLIBBINS');
    expect(dynamicClibbins.subtitle).toMatch(/BROTHER|MFER/);
  });

  it('validates audio rendering parameters for all sentences', () => {
    const allSentences = [
      ...packFlavor.sorryPopupPool,
      packFlavor.wheeliePopup,
      ...packFlavor.clibbinsPopupPool,
      packFlavor.bustedSubtitle,
      packFlavor.facecamYell,
      packFlavor.facecamWince,
      packFlavor.facecamBusted,
    ];

    expect(allSentences.length).toBe(11);

    for (const sentence of allSentences) {
      expect(typeof sentence).toBe('string');
      expect(sentence.length).toBeGreaterThan(0);
      // Ensure sentence is mapped to biker voice characteristics
      const hasBikerTone =
        sentence.includes('AROOO') ||
        sentence.includes('BROTHER') ||
        sentence.includes('MFER') ||
        sentence.includes('HYDRATED') ||
        sentence.includes('BADAZZ') ||
        sentence.includes('HADDALAYERDOWN') ||
        sentence.includes('LUMBAR') ||
        sentence.includes('CLIBBINS');
      expect(hasBikerTone).toBe(true);
    }
  });
});
