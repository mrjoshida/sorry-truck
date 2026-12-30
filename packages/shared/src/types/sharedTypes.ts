export type GameId = 'sorry-world' | 'hog-rash';

export type VocalTier = 't1' | 't2' | 't3' | 't4' | 'busted';

export type JobFormId = 'stock' | 'logging' | 'dozer' | 'tanker' | 'broadcast';

export type StuntTrickId = 'spin180' | 'spin360' | 'spin540' | 'spin720' | 'spin1080';

export interface DriveInput {
  throttle: number; // -1..1
  steer: number; // -1..1 (positive = right)
  drift: boolean;
}
