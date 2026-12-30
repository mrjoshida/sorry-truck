import type { GameId } from '@sorry-truck/shared/api/leaderboardClient';

export interface HubGameEntry {
  readonly id: GameId;
  readonly title: string;
  readonly href: string;
  readonly previewImg?: string;
  readonly previewAlt: string;
}

export const HUB_GAMES: readonly HubGameEntry[] = [
  {
    id: 'sorry-world',
    title: 'Sorry World',
    href: '/sorry-world/',
    previewImg: '/og-card.png',
    previewAlt: 'Sorry World',
  },
  {
    id: 'hog-rash',
    title: 'Hog Rash',
    href: '/hog-rash/',
    previewImg: '/hog-rash-card.png',
    previewAlt: 'Hog Rash',
  },
];
