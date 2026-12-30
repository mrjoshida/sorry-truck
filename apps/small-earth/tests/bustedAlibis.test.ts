import { describe, expect, it } from 'vitest';
import {
  buildBustedCopy,
  resolveBustedCulprit,
  type BustedContext,
  type BustedCulprit,
} from '../src/core/BustedAlibis';
import type { GameSnapshot } from '../src/core/GameState';
import { getRigFlavor, type PlayableRigId } from '@sorry-truck/shared/flavor/VariantFlavor';
import { wrapTextToLines } from '../src/ui/TicketPostcard';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeSnapshot(overrides: Partial<GameSnapshot> = {}): GameSnapshot {
  return {
    phase: 'busted',
    apologiesOwed: 54321,
    apologiesYelled: 7,
    propsSmashed: 18,
    treesFelled: 4,
    buildingsSmashed: 3,
    copsWrecked: 2,
    distanceMeters: 1382,
    bigAirCount: 2,
    midairSpins: 1,
    hornHonks: 3,
    missionsCompleted: 1,
    combo: 0,
    comboTimer: 0,
    wantedStars: 4,
    maxStars: 4,
    health: 0,
    boxedInProgress: 0,
    shockwaveCooldown: 0,
    survivalSec: 84,
    vocalTier: 'busted',
    bareRims: false,
    lastCallout: 'BUSTED',
    lastCalloutAge: 0,
    bustedCause: 'health',
    bustedDetail: 'POLICE RAM',
    ...overrides,
  };
}

describe('BustedAlibis cause heuristics and Mad-Libs generator', () => {
  it('matches every exact bust telemetry culprit accurately', () => {
    const cases: Array<{
      name: string;
      snap: Partial<GameSnapshot>;
      ctx: BustedContext;
      expected: BustedCulprit;
    }> = [
      { name: 'spike strip', snap: { bustedDetail: 'SPIKE STRIP' }, ctx: {}, expected: 'spike_strip' },
      {
        name: 'boxed in',
        snap: { bustedCause: 'boxed_in', bustedDetail: 'BOXED IN BY POLICE' },
        ctx: {},
        expected: 'boxed_in',
      },
      { name: 'heavy enforcer', snap: { bustedDetail: 'HEAVY ENFORCER' }, ctx: {}, expected: 'heavy_enforcer' },
      { name: 'swat ram', snap: { bustedDetail: 'SWAT RAM' }, ctx: {}, expected: 'swat_ram' },
      { name: 'interceptor pit', snap: { bustedDetail: 'INTERCEPTOR PIT' }, ctx: {}, expected: 'interceptor_pit' },
      { name: 'police ram', snap: { bustedDetail: 'POLICE RAM' }, ctx: {}, expected: 'police_ram' },
      { name: 'building wall on road', snap: { bustedDetail: 'BUILDING WALL' }, ctx: { onGrass: false }, expected: 'building_wall' },
      {
        name: 'clibbins after wobble into wall',
        snap: { bustedDetail: 'BUILDING WALL' },
        ctx: { onGrass: true, recentClibbinsSec: 2.1 },
        expected: 'clibbins',
      },
      {
        name: 'bare rims fallback',
        snap: { bustedDetail: '', bareRims: true },
        ctx: { onGrass: false, recentClibbinsSec: 0 },
        expected: 'bare_rims',
      },
      {
        name: 'generic fallback',
        snap: { bustedDetail: '', bareRims: false },
        ctx: { onGrass: false, recentClibbinsSec: 0 },
        expected: 'generic',
      },
    ];

    for (const c of cases) {
      expect(resolveBustedCulprit('the-pack', makeSnapshot(c.snap), c.ctx), c.name).toBe(c.expected);
    }
  });

  it('strictly gates GRASS CLIBBINS lines on actual grass or recent Clibbins wobble', () => {
    const pavementDetails = [
      { bustedDetail: 'SPIKE STRIP', bustedCause: 'health' as const },
      { bustedDetail: 'BOXED IN BY POLICE', bustedCause: 'boxed_in' as const },
      { bustedDetail: 'HEAVY ENFORCER', bustedCause: 'health' as const },
      { bustedDetail: 'SWAT RAM', bustedCause: 'health' as const },
      { bustedDetail: 'INTERCEPTOR PIT', bustedCause: 'health' as const },
      { bustedDetail: 'POLICE RAM', bustedCause: 'health' as const },
      { bustedDetail: 'BUILDING WALL', bustedCause: 'health' as const },
    ];

    for (const detail of pavementDetails) {
      for (let seed = 1; seed <= 25; seed++) {
        const copy = buildBustedCopy(
          'the-pack',
          makeSnapshot(detail),
          { onGrass: false, recentClibbinsSec: 0 },
          mulberry32(seed),
        );
        expect(copy.culprit).not.toBe('clibbins');
        expect(copy.subtitle.toUpperCase()).not.toContain('CLIBBINS');
        expect(copy.headline.toUpperCase()).not.toContain('CLIBBINS');
        expect(copy.ticketAlibi.toUpperCase()).not.toContain('CLIBBINS');
      }
    }

    const realClibbins = buildBustedCopy(
      'the-pack',
      makeSnapshot({ bustedDetail: 'BUILDING WALL' }),
      { onGrass: true, recentClibbinsSec: 1.8 },
      mulberry32(7),
    );
    expect(realClibbins.culprit).toBe('clibbins');
    expect(realClibbins.subtitle.toUpperCase()).toContain('CLIBBINS');
  });

  it('keeps distinct voice banks for skull, pit-viper, and the-pack with zero em/en dashes', () => {
    const snap = makeSnapshot({ bustedDetail: 'SPIKE STRIP', apologiesYelled: 0 });
    const skull = buildBustedCopy('skull', snap, { weatherZone: 'harbor_fog' }, mulberry32(11));
    const viper = buildBustedCopy('pit-viper', snap, { weatherZone: 'neon_nightfall' }, mulberry32(11));
    const pack = buildBustedCopy('the-pack', snap, { weatherZone: 'coastal_storm' }, mulberry32(11));

    expect(skull.subtitle).not.toBe(viper.subtitle);
    expect(viper.subtitle).not.toBe(pack.subtitle);
    expect(skull.subtitle).not.toBe(pack.subtitle);
    expect(pack.subtitle).toBe(pack.subtitle.toUpperCase());

    // VariantFlavor static defaults are also separated for pit-viper vs skull
    expect(getRigFlavor('pit-viper').bustedSubtitle).not.toBe(getRigFlavor('skull').bustedSubtitle);
    expect(getRigFlavor('pit-viper').headlineBusted).not.toBe(getRigFlavor('skull').headlineBusted);

    const rigs: PlayableRigId[] = ['skull', 'pit-viper', 'the-pack'];
    const details = ['SPIKE STRIP', 'BOXED IN BY POLICE', 'HEAVY ENFORCER', 'SWAT RAM', 'INTERCEPTOR PIT', 'POLICE RAM', 'BUILDING WALL', ''];
    for (const rig of rigs) {
      for (const detail of details) {
        for (let seed = 1; seed <= 12; seed++) {
          const out = buildBustedCopy(
            rig,
            makeSnapshot({
              bustedDetail: detail,
              bustedCause: detail === 'BOXED IN BY POLICE' ? 'boxed_in' : 'health',
              apologiesYelled: seed % 3 === 0 ? 0 : seed,
              bareRims: seed % 2 === 0,
              survivalSec: seed % 4 === 0 ? 9 : 75,
            }),
            {
              onGrass: detail === '' && seed % 2 === 0,
              recentClibbinsSec: detail === 'BUILDING WALL' && seed === 12 ? 1.5 : 0,
              activeJobForm: seed % 2 === 0 ? 'dozer' : 'stock',
              weatherZone: seed % 3 === 0 ? 'coastal_storm' : 'dusk',
            },
            mulberry32(seed * 97 + detail.length),
          );
          for (const field of [out.subtitle, out.headline, out.ticketAlibi]) {
            expect(field.length).toBeGreaterThan(8);
            expect(field).not.toMatch(/[\u2013\u2014]/);
            expect(field).not.toMatch(/\s-\s/);
            expect(field).not.toMatch(/\{[a-z_]+\}/i);
            expect(field).not.toMatch(/CH\.?0?4|telemetry/i);
          }
        }
      }
    }
  });

  it('produces high variety across seeded rolls without repeating identical subtitles consecutively', () => {
    const snap = makeSnapshot({
      bustedDetail: 'POLICE RAM',
      treesFelled: 6,
      buildingsSmashed: 4,
      copsWrecked: 5,
      bareRims: true,
    });
    const rigs: PlayableRigId[] = ['skull', 'pit-viper', 'the-pack'];
    for (const rig of rigs) {
      const seen = new Set<string>();
      for (let seed = 1; seed <= 20; seed++) {
        const res = buildBustedCopy(rig, snap, { weatherZone: 'coastal_storm', activeJobForm: 'logging' }, mulberry32(seed * 131));
        seen.add(res.subtitle);
      }
      expect(seen.size).toBeGreaterThanOrEqual(12);
    }
  });

  it('keeps skull voice bank in manic runaway-semi tone with zero timid Midwest phrasing', () => {
    const forbidden = /\b(ope|gosh|aunt linda|pastry|bakery|donuts|drywall|insurance|smiley face|polite|courteous)\b/i;
    const details = [
      'SPIKE STRIP',
      'BOXED IN BY POLICE',
      'HEAVY ENFORCER',
      'SWAT RAM',
      'INTERCEPTOR PIT',
      'POLICE RAM',
      'BUILDING WALL',
      '',
    ];
    for (const detail of details) {
      for (let seed = 1; seed <= 15; seed++) {
        const out = buildBustedCopy(
          'skull',
          makeSnapshot({
            bustedDetail: detail,
            bustedCause: detail === 'BOXED IN BY POLICE' ? 'boxed_in' : 'health',
            apologiesYelled: seed % 3 === 0 ? 0 : seed,
            bareRims: seed % 2 === 0,
            survivalSec: seed % 4 === 0 ? 9 : 75,
          }),
          {
            onGrass: detail === '' && seed % 2 === 0,
            recentClibbinsSec: detail === 'BUILDING WALL' && seed === 15 ? 1.5 : 0,
            activeJobForm: seed % 2 === 0 ? 'dozer' : 'stock',
            weatherZone: seed % 3 === 0 ? 'coastal_storm' : 'dusk',
          },
          mulberry32(seed * 73 + detail.length),
        );
        for (const field of [out.subtitle, out.headline, out.ticketAlibi]) {
          expect(field).not.toMatch(forbidden);
          expect(field).not.toMatch(/in the fast lane.*in the fast lane/i);
        }
        expect(out.subtitle.length).toBeLessThanOrEqual(200);
        expect(out.subtitle.split('...').length).toBeLessThanOrEqual(5);
      }
    }

    const skullFlavor = getRigFlavor('skull');
    expect(skullFlavor.bustedSubtitle).toContain("i'm sorry");
    expect(skullFlavor.bustedSubtitle).not.toMatch(forbidden);
    expect(skullFlavor.sorryPopupPool.length).toBeGreaterThanOrEqual(4);
    for (const popup of skullFlavor.sorryPopupPool) {
      expect(popup).not.toMatch(/[\u2013\u2014]/);
      expect(popup).not.toMatch(forbidden);
    }
  });

  it('wraps ticket alibi lines within postcard width with zero overflow', () => {
    const measure = (s: string) => s.length * 6.4;
    const maxWidth = 358;
    const longAlibi =
      'ALIBI: "DOT SPIKE STRIP SHREDDED MY FRONT SLICKS BROTHER. ONLY FELLED 14 TREES FOR WINTER FIREWOOD AND REMODELED 8 BUILDINGS FREE OF CHARGE."';
    const lines = wrapTextToLines(longAlibi, maxWidth, 2, measure);
    expect(lines.length).toBe(2);
    for (const line of lines) {
      expect(measure(line)).toBeLessThanOrEqual(maxWidth);
    }
    expect(lines[1].endsWith('...')).toBe(true);
  });
});
