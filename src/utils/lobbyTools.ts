import { DEFAULT_POSE_ID, isValidPoseForAvatar } from '../shared/characterPoses';
import { MAX_PLAYER_NAME_LEN, MAX_QUIZ_TITLE_LEN, sanitizeMatchHistoryRecord, sanitizeTeamNames } from '../shared/firebaseValidation';
import { computeTeamStandings, isValidAvatarId, isValidRoomCode, isValidTeamId, resolveTeamScoringMethod } from '../shared/quizLogic';
import {
  MatchHistoryRecord,
  MAX_PLAYERS_PER_ROOM,
  PlayerPublic,
  QuizSet,
  ReactionEmoji,
  RoomMode,
  RoomReaction,
  TeamNames,
  TeamScoringMethod,
} from '../shared/types';

export const MAX_FLOATING_REACTIONS = 18;
export const FLOATING_REACTION_TTL_MS = 2800;

export interface FloatingReactionBubble {
  key: string;
  playerUid: string;
  playerName: string;
  emoji: ReactionEmoji;
  lanePercent: number;
  driftPx: number;
  createdAtMs: number;
}

export function filterLobbyPlayers<T extends { name: string }>(
  players: T[],
  searchQuery: string
): T[] {
  const normalized = searchQuery.trim().toLowerCase();
  if (!normalized) {
    return players;
  }
  return players.filter((player) => player.name.toLowerCase().includes(normalized));
}

export function createFloatingReactionBubble(
  reaction: RoomReaction,
  nowMs = Date.now()
): FloatingReactionBubble {
  const hashSource = `${reaction.playerUid}_${reaction.seq}_${reaction.emoji}`;
  let hash = 0;
  for (let i = 0; i < hashSource.length; i++) {
    hash = (hash * 31 + hashSource.charCodeAt(i)) >>> 0;
  }
  const lanePercent = 12 + (hash % 74);
  const driftPx = ((hash >> 4) % 36) - 18;

  return {
    key: `${reaction.playerUid}_${reaction.seq}_${nowMs}`,
    playerUid: reaction.playerUid,
    playerName: reaction.playerName.slice(0, MAX_PLAYER_NAME_LEN),
    emoji: reaction.emoji,
    lanePercent,
    driftPx,
    createdAtMs: nowMs,
  };
}

export function appendFloatingReactions(
  existing: FloatingReactionBubble[],
  incoming: RoomReaction[],
  nowMs = Date.now(),
  maxActive = MAX_FLOATING_REACTIONS
): FloatingReactionBubble[] {
  const freshExisting = existing.filter(
    (item) => nowMs - item.createdAtMs < FLOATING_REACTION_TTL_MS
  );
  if (incoming.length === 0) {
    return freshExisting;
  }
  const added = incoming.map((r, idx) => createFloatingReactionBubble(r, nowMs + idx));
  const combined = [...freshExisting, ...added];
  if (combined.length <= maxActive) {
    return combined;
  }
  return combined.slice(combined.length - maxActive);
}

export function buildMatchHistoryRecord(params: {
  ownerUid: string;
  roomCode: string;
  quiz: QuizSet;
  mode: RoomMode;
  teamScoringMethod?: TeamScoringMethod;
  teamNames?: Partial<TeamNames> | null;
  players: PlayerPublic[];
  endedAtMs?: number;
  historyId?: string;
}): MatchHistoryRecord {
  const endedAtMs = Math.max(0, Math.round(params.endedAtMs ?? Date.now()));
  const cleanCode = isValidRoomCode(params.roomCode) ? params.roomCode.trim() : '0000';
  const sortedPlayers = [...params.players]
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (b.score !== a.score) return b.score - a.score;
      return b.correctCount - a.correctCount;
    })
    .slice(0, MAX_PLAYERS_PER_ROOM);

  const isTeam = params.mode === 'team';
  const safeMethod = resolveTeamScoringMethod(params.teamScoringMethod);
  const safeNames = sanitizeTeamNames(params.teamNames);
  const standings = isTeam
    ? computeTeamStandings(sortedPlayers, {
        scoringMethod: safeMethod,
        teamNames: safeNames,
      })
    : null;
  const topWinner = sortedPlayers[0];

  const rawId = params.historyId ?? `match_${cleanCode}_${endedAtMs.toString(36)}`;
  const rawRecord: MatchHistoryRecord = {
    id: rawId,
    ownerUid: params.ownerUid,
    roomCode: cleanCode,
    quizId: params.quiz.id || 'quiz',
    quizTitle: (params.quiz.title || 'เกมตอบคำถาม').trim().slice(0, MAX_QUIZ_TITLE_LEN),
    mode: isTeam ? 'team' : 'single',
    ...(isTeam
      ? {
          teamScoringMethod: safeMethod,
          teamNames: safeNames,
        }
      : {}),
    totalQuestions: Math.max(1, params.quiz.questions.length || 1),
    totalPlayers: sortedPlayers.length,
    winningTeam: standings ? standings.winner : null,
    redScore: standings ? standings.red.displayScore : 0,
    blueScore: standings ? standings.blue.displayScore : 0,
    topWinnerName: topWinner ? topWinner.name : '',
    topWinnerScore: topWinner ? topWinner.score : 0,
    players: sortedPlayers.map((p, idx) => ({
      id: p.id,
      name: p.name,
      team: isTeam && isValidTeamId(p.team) ? p.team : null,
      avatarId: isValidAvatarId(p.avatarId) ? p.avatarId : 'char_01',
      poseId: isValidPoseForAvatar(p.avatarId, p.poseId) ? String(p.poseId) : DEFAULT_POSE_ID,
      score: p.score,
      correctCount: p.correctCount,
      bestStreak: p.bestStreak,
      rank: p.rank || idx + 1,
    })),
    endedAtMs,
  };

  return sanitizeMatchHistoryRecord(rawRecord);
}

export function matchHistoryRecordToPlayers(record: MatchHistoryRecord): PlayerPublic[] {
  return record.players.map((p, idx) => ({
    id: p.id,
    name: p.name,
    ...(record.mode === 'team' && isValidTeamId(p.team) ? { team: p.team } : {}),
    avatarId: p.avatarId,
    poseId: p.poseId || DEFAULT_POSE_ID,
    score: p.score,
    streak: 0,
    bestStreak: p.bestStreak,
    correctCount: p.correctCount,
    answeredCount: record.totalQuestions,
    lastPoints: 0,
    lastCorrect: null,
    lastChoice: null,
    rank: p.rank || idx + 1,
    connected: true,
  }));
}
