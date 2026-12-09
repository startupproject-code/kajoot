import { computeTeamStandings, TeamStandingsSummary } from '../shared/quizLogic';
import { PlayerPublic, TeamNames, TeamScoringMethod } from '../shared/types';

export type ShowcasePlace = 1 | 2 | 3;

export const SHOWCASE_AUDIO = {
  rank2And3: '/assets/audio/rank_2_3.mp3',
  rank1: '/assets/audio/rank_1.mp3',
} as const;

export const SHOWCASE_TIMINGS = {
  INITIAL_PODIUM_WAIT_MS: 900,
  RANK_2_3_NAME_REVEAL_MS: 1200,
  RANK_2_3_SETTLE_MS: 3100,
  AFTER_RANK_3_WAIT_MS: 5000,
  AFTER_RANK_2_WAIT_MS: 5000,
  RANK_1_NAME_REVEAL_MS: 4600,
  RANK_1_SETTLE_MS: 6900,
  RANK_1_CELEBRATION_MS: 3800,
} as const;

export interface ShowcaseEntry {
  place: ShowcasePlace;
  player: PlayerPublic;
  audioPath: string;
  nameRevealMs: number;
  settleMs: number;
  postSettlePauseMs: number;
}

export function getShowcaseAudioForPlace(place: ShowcasePlace): string {
  return place === 1 ? SHOWCASE_AUDIO.rank1 : SHOWCASE_AUDIO.rank2And3;
}

export function buildShowcaseQueue(players: PlayerPublic[]): ShowcaseEntry[] {
  const top3 = players.slice(0, 3);
  const entries: ShowcaseEntry[] = [];

  for (const place of [3, 2, 1] as const) {
    const player = top3[place - 1];
    if (!player) continue;

    if (place === 1) {
      entries.push({
        place: 1,
        player,
        audioPath: getShowcaseAudioForPlace(1),
        nameRevealMs: SHOWCASE_TIMINGS.RANK_1_NAME_REVEAL_MS,
        settleMs: SHOWCASE_TIMINGS.RANK_1_SETTLE_MS,
        postSettlePauseMs: SHOWCASE_TIMINGS.RANK_1_CELEBRATION_MS,
      });
    } else {
      entries.push({
        place,
        player,
        audioPath: getShowcaseAudioForPlace(place),
        nameRevealMs: SHOWCASE_TIMINGS.RANK_2_3_NAME_REVEAL_MS,
        settleMs: SHOWCASE_TIMINGS.RANK_2_3_SETTLE_MS,
        postSettlePauseMs:
          place === 3
            ? SHOWCASE_TIMINGS.AFTER_RANK_3_WAIT_MS
            : SHOWCASE_TIMINGS.AFTER_RANK_2_WAIT_MS,
      });
    }
  }

  return entries;
}

export function getPlacedPlacesForStep(
  queue: ShowcaseEntry[],
  currentIndex: number,
  currentSettled: boolean
): ShowcasePlace[] {
  if (currentIndex < 0) return [];
  const places: ShowcasePlace[] = [];
  for (let i = 0; i < queue.length; i++) {
    if (i < currentIndex || (i === currentIndex && currentSettled)) {
      places.push(queue[i].place);
    }
  }
  return places;
}

export function buildShowcaseTeamSummary(
  players: PlayerPublic[],
  options?: {
    scoringMethod?: TeamScoringMethod;
    teamNames?: Partial<TeamNames> | null;
  }
): TeamStandingsSummary {
  return computeTeamStandings(players, options);
}

export const TEAM_SHOWCASE_ASSETS = {
  background: '/assets/scenes/team_winner_bg.webp',
  red1: '/assets/scenes/team_red_1.webp',
  red2: '/assets/scenes/team_red_2.webp',
  blue1: '/assets/scenes/team_blue_1.webp',
  blue2: '/assets/scenes/team_blue_2.webp',
} as const;

export const TEAM_SHOWCASE_TIMINGS = {
  INITIAL_WAIT_MS: 450,
  BAR_ANIMATION_MS: 3000,
  CELEBRATION_HOLD_MS: 10000,
  MAX_BAR_HEIGHT_PERCENT: 86,
} as const;

export interface TeamBarChartState {
  progress: number;
  easedProgress: number;
  redDisplayScore: number;
  blueDisplayScore: number;
  redHeightPercent: number;
  blueHeightPercent: number;
  settled: boolean;
  winner: 'red' | 'blue' | 'tie';
}

export function computeTeamBarChartState({
  redScore,
  blueScore,
  progress,
  maxBarPercent = TEAM_SHOWCASE_TIMINGS.MAX_BAR_HEIGHT_PERCENT,
}: {
  redScore: number;
  blueScore: number;
  progress: number;
  maxBarPercent?: number;
}): TeamBarChartState {
  const clamped = Math.max(0, Math.min(1, progress));
  const eased = 1 - Math.pow(1 - clamped, 3);
  const safeRed = Math.max(0, redScore);
  const safeBlue = Math.max(0, blueScore);
  const maxScore = Math.max(safeRed, safeBlue);

  const settled = clamped >= 1;
  const redDisplayScore = settled ? safeRed : Math.round(safeRed * eased);
  const blueDisplayScore = settled ? safeBlue : Math.round(safeBlue * eased);

  const redHeightPercent =
    maxScore > 0 ? Number((((safeRed / maxScore) * maxBarPercent) * eased).toFixed(2)) : 0;
  const blueHeightPercent =
    maxScore > 0 ? Number((((safeBlue / maxScore) * maxBarPercent) * eased).toFixed(2)) : 0;

  const winner: 'red' | 'blue' | 'tie' =
    safeRed > safeBlue ? 'red' : safeBlue > safeRed ? 'blue' : 'tie';

  return {
    progress: clamped,
    easedProgress: eased,
    redDisplayScore,
    blueDisplayScore,
    redHeightPercent,
    blueHeightPercent,
    settled,
    winner,
  };
}

