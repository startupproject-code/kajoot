import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PlayerPublic } from '../shared/types';
import {
  SHOWCASE_AUDIO,
  SHOWCASE_TIMINGS,
  TEAM_SHOWCASE_ASSETS,
  TEAM_SHOWCASE_TIMINGS,
  buildShowcaseQueue,
  buildShowcaseTeamSummary,
  computeTeamBarChartState,
  getPlacedPlacesForStep,
  getShowcaseAudioForPlace,
} from './showcaseLogic';

function makePlayer(idx: number, score: number, team?: 'red' | 'blue'): PlayerPublic {
  return {
    id: `p_${idx}`,
    name: `Player ${idx}`,
    ...(team ? { team } : {}),
    avatarId: 'char_01',
    poseId: 'default',
    score,
    streak: 0,
    bestStreak: 0,
    correctCount: 0,
    answeredCount: 0,
    lastPoints: 0,
    lastCorrect: null,
    lastChoice: null,
    rank: idx,
    connected: true,
  };
}

describe('showcaseLogic', () => {
  it('returns empty queue for 0 players and supports 1, 2, and 3+ players in 3 -> 2 -> 1 order', () => {
    assert.deepEqual(buildShowcaseQueue([]), []);

    const one = buildShowcaseQueue([makePlayer(1, 3000)]);
    assert.deepEqual(
      one.map((e) => e.place),
      [1]
    );
    assert.equal(one[0].audioPath, SHOWCASE_AUDIO.rank1);

    const two = buildShowcaseQueue([makePlayer(1, 3000), makePlayer(2, 2000)]);
    assert.deepEqual(
      two.map((e) => e.place),
      [2, 1]
    );
    assert.equal(two[0].audioPath, SHOWCASE_AUDIO.rank2And3);
    assert.equal(two[0].postSettlePauseMs, 5000);
    assert.equal(two[1].audioPath, SHOWCASE_AUDIO.rank1);

    const four = buildShowcaseQueue([
      makePlayer(1, 4000),
      makePlayer(2, 3000),
      makePlayer(3, 2000),
      makePlayer(4, 1000),
    ]);
    assert.deepEqual(
      four.map((e) => e.place),
      [3, 2, 1]
    );
    assert.equal(four[0].player.id, 'p_3');
    assert.equal(four[0].postSettlePauseMs, 5000);
    assert.equal(four[1].player.id, 'p_2');
    assert.equal(four[1].postSettlePauseMs, 5000);
    assert.equal(four[2].player.id, 'p_1');
  });

  it('uses exact audio assets present on disk and requested inter-rank timings', () => {
    assert.equal(getShowcaseAudioForPlace(3), '/assets/audio/rank_2_3.mp3');
    assert.equal(getShowcaseAudioForPlace(2), '/assets/audio/rank_2_3.mp3');
    assert.equal(getShowcaseAudioForPlace(1), '/assets/audio/rank_1.mp3');

    assert.equal(fs.existsSync(`public${SHOWCASE_AUDIO.rank2And3}`), true);
    assert.equal(fs.existsSync(`public${SHOWCASE_AUDIO.rank1}`), true);

    assert.equal(SHOWCASE_TIMINGS.AFTER_RANK_3_WAIT_MS, 5000);
    assert.equal(SHOWCASE_TIMINGS.AFTER_RANK_2_WAIT_MS, 5000);
    assert.ok(SHOWCASE_TIMINGS.RANK_2_3_NAME_REVEAL_MS >= 1000);
    assert.ok(SHOWCASE_TIMINGS.RANK_1_NAME_REVEAL_MS >= 4400);
  });

  it('tracks visible podium places across announcement and settle steps', () => {
    const queue = buildShowcaseQueue([
      makePlayer(1, 4000),
      makePlayer(2, 3000),
      makePlayer(3, 2000),
    ]);

    assert.deepEqual(getPlacedPlacesForStep(queue, -1, false), []);
    assert.deepEqual(getPlacedPlacesForStep(queue, 0, false), []);
    assert.deepEqual(getPlacedPlacesForStep(queue, 0, true), [3]);
    assert.deepEqual(getPlacedPlacesForStep(queue, 1, false), [3]);
    assert.deepEqual(getPlacedPlacesForStep(queue, 1, true), [3, 2]);
    assert.deepEqual(getPlacedPlacesForStep(queue, 2, false), [3, 2]);
    assert.deepEqual(getPlacedPlacesForStep(queue, 2, true), [3, 2, 1]);
  });

  it('computes team battle showcase summary for red win, blue win, tie, and MVP without altering timings', () => {
    const blueWins = buildShowcaseTeamSummary([
      makePlayer(1, 3200, 'red'),
      makePlayer(2, 2400, 'blue'),
      makePlayer(3, 1900, 'blue'),
    ]);
    assert.equal(blueWins.winner, 'blue');
    assert.equal(blueWins.blue.totalScore, 4300);
    assert.equal(blueWins.red.totalScore, 3200);
    assert.equal(blueWins.scoreDiff, 1100);
    assert.equal(blueWins.mvp?.id, 'p_1');
    assert.equal(blueWins.mvp?.team, 'red');

    const tied = buildShowcaseTeamSummary([
      makePlayer(1, 2000, 'red'),
      makePlayer(2, 2000, 'blue'),
    ]);
    assert.equal(tied.winner, 'tie');
    assert.equal(tied.scoreDiff, 0);
    assert.equal(tied.mvp?.id, 'p_1');
    assert.equal(SHOWCASE_TIMINGS.RANK_1_CELEBRATION_MS, 3800);

    // Uneven teams: 2 Red players (2000 + 1000 = 3000, avg 1500) vs 1 Blue player (2200, avg 2200)
    const avgSummary = buildShowcaseTeamSummary(
      [
        makePlayer(1, 2200, 'blue'),
        makePlayer(2, 2000, 'red'),
        makePlayer(3, 1000, 'red'),
      ],
      {
        scoringMethod: 'average',
        teamNames: { red: 'ห้อง 6/1', blue: 'ห้อง 6/2' },
      }
    );
    assert.equal(avgSummary.scoringMethod, 'average');
    assert.equal(avgSummary.red.label, 'ห้อง 6/1');
    assert.equal(avgSummary.blue.label, 'ห้อง 6/2');
    assert.equal(avgSummary.red.displayScore, 1500);
    assert.equal(avgSummary.blue.displayScore, 2200);
    assert.equal(avgSummary.winner, 'blue');
    assert.equal(avgSummary.scoreDiff, 700);
  });

  it('verifies team winner showcase assets exist on disk and bar chart state animates smoothly from 0 to total', () => {
    for (const assetPath of Object.values(TEAM_SHOWCASE_ASSETS)) {
      assert.equal(fs.existsSync(`public${assetPath}`), true, `Missing asset: public${assetPath}`);
    }

    const start = computeTeamBarChartState({ redScore: 5000, blueScore: 2500, progress: 0 });
    assert.equal(start.redDisplayScore, 0);
    assert.equal(start.blueDisplayScore, 0);
    assert.equal(start.redHeightPercent, 0);
    assert.equal(start.blueHeightPercent, 0);
    assert.equal(start.settled, false);
    assert.equal(start.winner, 'red');

    const mid = computeTeamBarChartState({ redScore: 5000, blueScore: 2500, progress: 0.5 });
    assert.equal(mid.settled, false);
    assert.equal(mid.redDisplayScore, 4375);
    assert.equal(mid.blueDisplayScore, 2188);
    assert.ok(mid.redHeightPercent > mid.blueHeightPercent);

    const end = computeTeamBarChartState({ redScore: 5000, blueScore: 2500, progress: 1 });
    assert.equal(end.settled, true);
    assert.equal(end.redDisplayScore, 5000);
    assert.equal(end.blueDisplayScore, 2500);
    assert.equal(end.redHeightPercent, TEAM_SHOWCASE_TIMINGS.MAX_BAR_HEIGHT_PERCENT);
    assert.equal(end.blueHeightPercent, TEAM_SHOWCASE_TIMINGS.MAX_BAR_HEIGHT_PERCENT / 2);

    const zeroZero = computeTeamBarChartState({ redScore: 0, blueScore: 0, progress: 1 });
    assert.equal(zeroZero.settled, true);
    assert.equal(zeroZero.winner, 'tie');
    assert.equal(zeroZero.redHeightPercent, 0);
    assert.equal(zeroZero.blueHeightPercent, 0);
    assert.equal(TEAM_SHOWCASE_TIMINGS.CELEBRATION_HOLD_MS, 10000);
  });
});


