import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendFloatingReactions,
  buildMatchHistoryRecord,
  filterLobbyPlayers,
  FLOATING_REACTION_TTL_MS,
  matchHistoryRecordToPlayers,
  MAX_FLOATING_REACTIONS,
} from './lobbyTools';
import { PlayerPublic, QuizSet } from '../shared/types';

const samplePlayers: PlayerPublic[] = [
  {
    id: 'p_100000000001',
    name: 'น้องต้นกล้า',
    team: 'red',
    avatarId: 'char_01',
    poseId: 'pose_1',
    score: 1850,
    streak: 2,
    bestStreak: 3,
    correctCount: 2,
    answeredCount: 2,
    lastPoints: 900,
    lastCorrect: true,
    lastChoice: 0,
    rank: 1,
    connected: true,
  },
  {
    id: 'p_100000000002',
    name: 'Alice Wonder',
    team: 'blue',
    avatarId: 'char_02',
    poseId: 'default',
    score: 1620,
    streak: 1,
    bestStreak: 2,
    correctCount: 2,
    answeredCount: 2,
    lastPoints: 800,
    lastCorrect: true,
    lastChoice: 1,
    rank: 2,
    connected: true,
  },
];

const sampleQuiz: QuizSet = {
  id: 'quiz_demo',
  title: 'แข่งขันความรู้รอบตัว',
  description: '',
  questions: [
    {
      id: 'q_1',
      text: '1 + 1 = ?',
      options: ['1', '2', '3', '4'],
      correctIndex: 1,
      timeLimitSec: 20,
    },
    {
      id: 'q_2',
      text: '2 + 2 = ?',
      options: ['2', '3', '4', '5'],
      correctIndex: 2,
      timeLimitSec: 20,
    },
  ],
};

describe('lobbyTools pure utilities', () => {
  it('filters lobby players case-insensitively and returns all when query is empty', () => {
    assert.equal(filterLobbyPlayers(samplePlayers, '').length, 2);
    assert.equal(filterLobbyPlayers(samplePlayers, '   ').length, 2);
    assert.deepEqual(
      filterLobbyPlayers(samplePlayers, 'alice').map((p) => p.id),
      ['p_100000000002']
    );
    assert.deepEqual(
      filterLobbyPlayers(samplePlayers, 'ต้นกล้า').map((p) => p.id),
      ['p_100000000001']
    );
  });

  it('caps active floating reaction bubbles and expires stale entries', () => {
    const now = 10_000;
    const staleAndFresh = appendFloatingReactions(
      [
        {
          key: 'stale',
          playerUid: 'p_old_123456789',
          playerName: 'Old',
          emoji: '👏',
          lanePercent: 20,
          driftPx: 0,
          createdAtMs: now - FLOATING_REACTION_TTL_MS - 50,
        },
      ],
      Array.from({ length: MAX_FLOATING_REACTIONS + 5 }, (_, idx) => ({
        id: `p_1234567890_${idx}`,
        roomCode: '4829',
        hostUid: 'host-1',
        playerUid: `p_1234567890_${idx}`,
        playerName: `Player ${idx}`,
        emoji: '🔥' as const,
        seq: idx + 1,
      })),
      now
    );

    assert.equal(staleAndFresh.length, MAX_FLOATING_REACTIONS);
    assert.equal(staleAndFresh.some((item) => item.key === 'stale'), false);
  });

  it('builds sanitized team and single match history records and converts back to PlayerPublic[]', () => {
    const teamRecord = buildMatchHistoryRecord({
      ownerUid: 'host-1',
      roomCode: '4829',
      quiz: sampleQuiz,
      mode: 'team',
      players: samplePlayers,
      endedAtMs: 1_700_000_000_000,
    });

    assert.equal(teamRecord.mode, 'team');
    assert.equal(teamRecord.winningTeam, 'red');
    assert.equal(teamRecord.redScore, 1850);
    assert.equal(teamRecord.blueScore, 1620);
    assert.equal(teamRecord.topWinnerName, 'น้องต้นกล้า');
    assert.equal(teamRecord.topWinnerScore, 1850);
    assert.equal(teamRecord.totalPlayers, 2);

    const restoredPlayers = matchHistoryRecordToPlayers(teamRecord);
    assert.equal(restoredPlayers.length, 2);
    assert.equal(restoredPlayers[0].team, 'red');
    assert.equal(restoredPlayers[1].team, 'blue');

    const singleRecord = buildMatchHistoryRecord({
      ownerUid: 'host-1',
      roomCode: '4829',
      quiz: sampleQuiz,
      mode: 'single',
      players: samplePlayers,
      endedAtMs: 1_700_000_000_123,
    });
    assert.equal(singleRecord.mode, 'single');
    assert.equal(singleRecord.winningTeam, null);
    assert.equal(singleRecord.redScore, 0);
    assert.equal(singleRecord.blueScore, 0);

    const avgTeamRecord = buildMatchHistoryRecord({
      ownerUid: 'host-1',
      roomCode: '4829',
      quiz: sampleQuiz,
      mode: 'team',
      teamScoringMethod: 'average',
      teamNames: { red: 'ทีมฝ่ายขาย', blue: 'ทีมการตลาด' },
      players: [
        samplePlayers[0],
        { ...samplePlayers[0], id: 'p_100000000003', name: 'น้องฟ้า', score: 950, rank: 3 },
        samplePlayers[1],
      ],
      endedAtMs: 1_700_000_000_456,
    });
    // Red total = 2800 across 2 -> avg 1400; Blue total = 1620 across 1 -> avg 1620
    assert.equal(avgTeamRecord.teamScoringMethod, 'average');
    assert.deepEqual(avgTeamRecord.teamNames, {
      red: 'ทีมฝ่ายขาย',
      blue: 'ทีมการตลาด',
    });
    assert.equal(avgTeamRecord.redScore, 1400);
    assert.equal(avgTeamRecord.blueScore, 1620);
    assert.equal(avgTeamRecord.winningTeam, 'blue');
  });
});
