import { isValidPoseForAvatar } from './characterPoses';
import {
  getUtf8ByteLength,
  isValidAvatarId,
  isValidRoomCode,
  MAX_TEAM_NAME_BYTES,
  resolveTeamNames,
  resolveTeamScoringMethod,
  sanitizeSafeMediaUrl,
  truncateUtf8Bytes,
} from './quizLogic';
import {
  AnswerIndex,
  AvatarId,
  MatchHistoryPlayerSummary,
  MatchHistoryRecord,
  MAX_PLAYERS_PER_ROOM,
  MAX_TEAM_NAME_LEN,
  PublicQuestionView,
  QuizSet,
  REACTION_EMOJIS,
  ReactionEmoji,
  RoomPhase,
  TeamNames,
  TeamScoringMethod,
} from './types';

export { getUtf8ByteLength, MAX_TEAM_NAME_BYTES, MAX_TEAM_NAME_LEN, truncateUtf8Bytes };

// Constants synchronized verbatim with firebase-blueprint.json & firestore.rules
export const FIREBASE_ID_PATTERN = /^[a-zA-Z0-9_\-]+$/;
export const MAX_FIREBASE_ID_LEN = 128;
export const MAX_QUIZ_TITLE_LEN = 120;
export const MAX_QUIZ_TITLE_BYTES = 480;
export const MAX_QUIZ_DESC_LEN = 300;
export const MAX_QUIZ_DESC_BYTES = 1200;
export const MAX_QUESTIONS_PER_QUIZ = 100;
export const MAX_QUESTION_TEXT_LEN = 500;
export const MAX_QUESTION_TEXT_BYTES = 2000;
export const MAX_OPTION_TEXT_LEN = 200;
export const MAX_OPTION_TEXT_BYTES = 800;
export const MAX_MEDIA_URL_LEN = 2048;
export const MAX_IMAGE_DATA_URL_LEN = 700_000;
export const MAX_PLAYER_NAME_LEN = 24;
export const MAX_PLAYER_NAME_BYTES = 96;
export const MAX_POSE_ID_LEN = 32;
export const MAX_ANSWER_ID_LEN = 140;
export const MAX_REACTION_SEQ = 1_000_000;
export const MAX_USER_DISPLAY_NAME_BYTES = 320;
export const MAX_USER_EMAIL_BYTES = 160;
export const MAX_USER_PHOTO_URL_BYTES = 512;

export function isValidFirebaseId(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= MAX_FIREBASE_ID_LEN && FIREBASE_ID_PATTERN.test(id);
}

export function sanitizePlayerName(name: string): string {
  return truncateUtf8Bytes(name.trim().slice(0, MAX_PLAYER_NAME_LEN), MAX_PLAYER_NAME_BYTES);
}

export function sanitizeTeamNames(names?: Partial<TeamNames> | null): TeamNames {
  return resolveTeamNames(names);
}

export function isValidTeamNamesPayload(names: unknown): names is TeamNames {
  if (!names || typeof names !== 'object' || Array.isArray(names)) return false;
  const keys = Object.keys(names);
  if (keys.length !== 2 || !keys.includes('red') || !keys.includes('blue')) return false;
  const record = names as Record<string, unknown>;
  return (
    typeof record.red === 'string' &&
    record.red.length >= 1 &&
    record.red.length <= MAX_TEAM_NAME_LEN &&
    getUtf8ByteLength(record.red) <= MAX_TEAM_NAME_BYTES &&
    typeof record.blue === 'string' &&
    record.blue.length >= 1 &&
    record.blue.length <= MAX_TEAM_NAME_LEN &&
    getUtf8ByteLength(record.blue) <= MAX_TEAM_NAME_BYTES
  );
}

export function sanitizeQuizForFirebase(quiz: QuizSet): QuizSet {
  const cleanQuestions = (quiz.questions || [])
    .slice(0, MAX_QUESTIONS_PER_QUIZ)
    .map((q, idx) => {
      const cleanId = isValidFirebaseId(q.id) ? q.id : `q_${idx + 1}`;
      const rawImg = sanitizeSafeMediaUrl(q.imageUrl, 'image');
      const imageUrl = rawImg.startsWith('data:image/')
        ? rawImg
        : truncateUtf8Bytes(rawImg, MAX_IMAGE_DATA_URL_LEN);
      const rawVid = sanitizeSafeMediaUrl(q.videoUrl, 'video');
      const videoUrl = rawVid.startsWith('data:video/')
        ? rawVid
        : truncateUtf8Bytes(rawVid, MAX_MEDIA_URL_LEN);

      return {
        id: cleanId,
        text:
          truncateUtf8Bytes(
            (q.text || '').trim().slice(0, MAX_QUESTION_TEXT_LEN),
            MAX_QUESTION_TEXT_BYTES
          ) || `คำถามข้อที่ ${idx + 1}`,
        options: [
          truncateUtf8Bytes(
            (q.options?.[0] || '').trim().slice(0, MAX_OPTION_TEXT_LEN),
            MAX_OPTION_TEXT_BYTES
          ) || 'ตัวเลือก A',
          truncateUtf8Bytes(
            (q.options?.[1] || '').trim().slice(0, MAX_OPTION_TEXT_LEN),
            MAX_OPTION_TEXT_BYTES
          ) || 'ตัวเลือก B',
          truncateUtf8Bytes(
            (q.options?.[2] || '').trim().slice(0, MAX_OPTION_TEXT_LEN),
            MAX_OPTION_TEXT_BYTES
          ) || 'ตัวเลือก C',
          truncateUtf8Bytes(
            (q.options?.[3] || '').trim().slice(0, MAX_OPTION_TEXT_LEN),
            MAX_OPTION_TEXT_BYTES
          ) || 'ตัวเลือก D',
        ] as [string, string, string, string],
        correctIndex: ([0, 1, 2, 3].includes(q.correctIndex) ? q.correctIndex : 0) as AnswerIndex,
        timeLimitSec: Math.max(5, Math.min(180, Math.round(Number(q.timeLimitSec) || 20))),
        ...(imageUrl ? { imageUrl } : {}),
        ...(videoUrl ? { videoUrl } : {}),
      };
    });

  const rawCover = sanitizeSafeMediaUrl(quiz.coverImageUrl, 'image');
  const coverImageUrl = rawCover.startsWith('data:image/')
    ? rawCover
    : truncateUtf8Bytes(rawCover, MAX_IMAGE_DATA_URL_LEN);

  return {
    id: isValidFirebaseId(quiz.id) ? quiz.id : `quiz_${Date.now().toString(36)}`,
    title:
      truncateUtf8Bytes(
        (quiz.title || 'เกมตอบคำถามความรู้ทั่วไป').trim().slice(0, MAX_QUIZ_TITLE_LEN),
        MAX_QUIZ_TITLE_BYTES
      ) || 'เกมตอบคำถามความรู้ทั่วไป',
    description: truncateUtf8Bytes(
      (quiz.description || '').trim().slice(0, MAX_QUIZ_DESC_LEN),
      MAX_QUIZ_DESC_BYTES
    ),
    ...(coverImageUrl ? { coverImageUrl } : {}),
    questions: cleanQuestions,
  };
}

export function buildPublicQuestionPayload(
  q: QuizSet['questions'][number],
  phase: RoomPhase
): PublicQuestionView {
  const rawImg = sanitizeSafeMediaUrl(q.imageUrl, 'image');
  const imageUrl = rawImg.startsWith('data:image/')
    ? rawImg
    : truncateUtf8Bytes(rawImg, MAX_IMAGE_DATA_URL_LEN);
  const rawVid = sanitizeSafeMediaUrl(q.videoUrl, 'video');
  const videoUrl = rawVid.startsWith('data:video/')
    ? rawVid
    : truncateUtf8Bytes(rawVid, MAX_MEDIA_URL_LEN);

  return {
    id: isValidFirebaseId(q.id) ? q.id : `q_${Date.now().toString(36)}`,
    text:
      truncateUtf8Bytes(
        (q.text || '').trim().slice(0, MAX_QUESTION_TEXT_LEN),
        MAX_QUESTION_TEXT_BYTES
      ) || 'คำถาม',
    options: [
      truncateUtf8Bytes(
        (q.options?.[0] || '').trim().slice(0, MAX_OPTION_TEXT_LEN),
        MAX_OPTION_TEXT_BYTES
      ) || 'ตัวเลือก A',
      truncateUtf8Bytes(
        (q.options?.[1] || '').trim().slice(0, MAX_OPTION_TEXT_LEN),
        MAX_OPTION_TEXT_BYTES
      ) || 'ตัวเลือก B',
      truncateUtf8Bytes(
        (q.options?.[2] || '').trim().slice(0, MAX_OPTION_TEXT_LEN),
        MAX_OPTION_TEXT_BYTES
      ) || 'ตัวเลือก C',
      truncateUtf8Bytes(
        (q.options?.[3] || '').trim().slice(0, MAX_OPTION_TEXT_LEN),
        MAX_OPTION_TEXT_BYTES
      ) || 'ตัวเลือก D',
    ],
    timeLimitSec: Math.max(5, Math.min(180, Math.round(Number(q.timeLimitSec) || 20))),
    ...(imageUrl ? { imageUrl } : {}),
    ...(videoUrl ? { videoUrl } : {}),
    ...(phase !== 'QUESTION'
      ? {
          correctIndex: ([0, 1, 2, 3].includes(q.correctIndex)
            ? q.correctIndex
            : 0) as AnswerIndex,
        }
      : {}),
  };
}

export function validateRoomPayload(input: {
  authUid: string | null;
  emailVerified: boolean;
  roomCode: string;
  hostUid: string;
  phase: RoomPhase;
  mode?: 'single' | 'team';
  teamScoringMethod?: TeamScoringMethod;
  teamNames?: TeamNames;
  currentQuestion: PublicQuestionView | null;
  totalPlayers: number;
  leaderboard: unknown[];
}): { ok: boolean; reason?: string } {
  if (!input.authUid) return { ok: false, reason: 'Unauthenticated' };
  if (!input.emailVerified) return { ok: false, reason: 'Email not verified' };
  if (!isValidRoomCode(input.roomCode)) return { ok: false, reason: 'Invalid room code' };
  if (!isValidFirebaseId(input.hostUid) || input.hostUid !== input.authUid) {
    return { ok: false, reason: 'Host UID mismatch' };
  }
  if (input.mode !== undefined && input.mode !== 'single' && input.mode !== 'team') {
    return { ok: false, reason: 'Invalid room mode' };
  }
  if (
    input.teamScoringMethod !== undefined &&
    input.teamScoringMethod !== 'total' &&
    input.teamScoringMethod !== 'average'
  ) {
    return { ok: false, reason: 'Invalid team scoring method' };
  }
  if (input.teamNames !== undefined && !isValidTeamNamesPayload(input.teamNames)) {
    return { ok: false, reason: 'Invalid team names' };
  }
  if (input.totalPlayers < 0 || input.totalPlayers > MAX_PLAYERS_PER_ROOM) {
    return { ok: false, reason: 'Player count out of bounds' };
  }
  if (input.leaderboard.length > MAX_PLAYERS_PER_ROOM) {
    return { ok: false, reason: 'Leaderboard exceeds max capacity' };
  }
  if (input.phase === 'QUESTION' && input.currentQuestion && 'correctIndex' in input.currentQuestion) {
    return { ok: false, reason: 'correctIndex must not be exposed during QUESTION phase' };
  }
  return { ok: true };
}

export function validateRoomPlayerPayload(
  data: Record<string, unknown>,
  ctx: { authUid: string | null; roomCode: string; totalPlayersInRoom: number; isCreate: boolean }
): { ok: boolean; reason?: string } {
  if (!ctx.authUid) return { ok: false, reason: 'Unauthenticated' };
  const allowedKeys = new Set([
    'id',
    'uid',
    'roomCode',
    'hostUid',
    'name',
    'team',
    'avatarId',
    'poseId',
    'score',
    'streak',
    'bestStreak',
    'correctCount',
    'answeredCount',
    'lastPoints',
    'lastCorrect',
    'lastChoice',
    'rank',
    'connected',
  ]);
  for (const key of Object.keys(data)) {
    if (!allowedKeys.has(key)) return { ok: false, reason: `Unexpected field: ${key}` };
  }
  if (data.uid !== ctx.authUid || data.id !== ctx.authUid) {
    return { ok: false, reason: 'Player UID mismatch' };
  }
  if (data.roomCode !== ctx.roomCode || !isValidRoomCode(String(data.roomCode))) {
    return { ok: false, reason: 'Room code mismatch' };
  }
  if (
    typeof data.name !== 'string' ||
    data.name.length < 1 ||
    data.name.length > MAX_PLAYER_NAME_LEN ||
    getUtf8ByteLength(data.name) > MAX_PLAYER_NAME_BYTES
  ) {
    return { ok: false, reason: 'Invalid player name' };
  }
  if (data.team !== undefined && data.team !== null && data.team !== 'red' && data.team !== 'blue') {
    return { ok: false, reason: 'Invalid player team' };
  }
  if (!isValidAvatarId(String(data.avatarId))) {
    return { ok: false, reason: 'Invalid avatar ID' };
  }
  if (data.poseId !== undefined && !isValidPoseForAvatar(data.avatarId as AvatarId, data.poseId)) {
    return { ok: false, reason: 'Invalid character pose ID' };
  }
  if (ctx.isCreate) {
    if (ctx.totalPlayersInRoom >= MAX_PLAYERS_PER_ROOM) {
      return { ok: false, reason: 'Room is full' };
    }
    if (
      data.score !== 0 ||
      data.streak !== 0 ||
      data.bestStreak !== 0 ||
      data.correctCount !== 0 ||
      data.answeredCount !== 0 ||
      data.lastPoints !== 0 ||
      data.lastCorrect !== null ||
      data.lastChoice !== null ||
      data.rank !== 1
    ) {
      return { ok: false, reason: 'Initial player stats must be zeroed' };
    }
  }
  return { ok: true };
}

export function validateRoomAnswerPayload(
  data: Record<string, unknown>,
  ctx: {
    authUid: string | null;
    roomCode: string;
    roomPhase: RoomPhase;
    currentQuestionIndex: number;
  }
): { ok: boolean; reason?: string } {
  if (!ctx.authUid) return { ok: false, reason: 'Unauthenticated' };
  if (ctx.roomPhase !== 'QUESTION') return { ok: false, reason: 'Room is not in QUESTION phase' };
  if (data.playerUid !== ctx.authUid) return { ok: false, reason: 'Player UID mismatch' };
  if (data.roomCode !== ctx.roomCode) return { ok: false, reason: 'Room code mismatch' };
  if (data.questionIndex !== ctx.currentQuestionIndex) {
    return { ok: false, reason: 'Question index mismatch' };
  }
  const expectedId = `${ctx.currentQuestionIndex}_${ctx.authUid}`;
  if (data.id !== expectedId || expectedId.length > MAX_ANSWER_ID_LEN) {
    return { ok: false, reason: 'Invalid answer document ID' };
  }
  if (![0, 1, 2, 3].includes(Number(data.choice))) {
    return { ok: false, reason: 'Invalid answer choice' };
  }
  return { ok: true };
}

export function isValidReactionEmoji(emoji: unknown): emoji is ReactionEmoji {
  return typeof emoji === 'string' && (REACTION_EMOJIS as readonly string[]).includes(emoji);
}

export function validateRoomReactionPayload(
  data: Record<string, unknown>,
  ctx: { roomCode: string; roomPhase: RoomPhase; playerExists: boolean }
): { ok: boolean; reason?: string } {
  if (!isValidRoomCode(ctx.roomCode)) return { ok: false, reason: 'Invalid room code' };
  if (ctx.roomPhase === 'QUESTION') {
    return { ok: false, reason: 'Reactions are paused during active questions' };
  }
  if (!ctx.playerExists) {
    return { ok: false, reason: 'Player does not exist in room' };
  }
  if (typeof data.id !== 'string' || typeof data.playerUid !== 'string' || data.id !== data.playerUid) {
    return { ok: false, reason: 'Reaction ID must match player UID' };
  }
  if (!isValidFirebaseId(data.playerUid) || data.playerUid.length < 12) {
    return { ok: false, reason: 'Invalid player UID' };
  }
  if (data.roomCode !== ctx.roomCode) {
    return { ok: false, reason: 'Room code mismatch' };
  }
  if (
    typeof data.playerName !== 'string' ||
    data.playerName.length < 1 ||
    data.playerName.length > MAX_PLAYER_NAME_LEN ||
    getUtf8ByteLength(data.playerName) > MAX_PLAYER_NAME_BYTES
  ) {
    return { ok: false, reason: 'Invalid player name' };
  }
  if (!isValidReactionEmoji(data.emoji)) {
    return { ok: false, reason: 'Unsupported reaction emoji' };
  }
  if (typeof data.seq !== 'number' || !Number.isInteger(data.seq) || data.seq < 1 || data.seq > MAX_REACTION_SEQ) {
    return { ok: false, reason: 'Invalid reaction sequence number' };
  }
  return { ok: true };
}

export function sanitizeMatchHistoryRecord(record: MatchHistoryRecord): MatchHistoryRecord {
  const cleanPlayers: MatchHistoryPlayerSummary[] = (record.players || [])
    .slice(0, MAX_PLAYERS_PER_ROOM)
    .map((p, index) => {
      const safeAvatarId = isValidAvatarId(String(p.avatarId)) ? p.avatarId : 'char_01';
      const safePoseId = isValidPoseForAvatar(safeAvatarId, p.poseId) ? p.poseId : 'default';
      return {
        id: isValidFirebaseId(p.id) ? p.id : `p_${index + 1}`,
        name: sanitizePlayerName(p.name || 'ผู้เล่น') || 'ผู้เล่น',
        team: p.team === 'red' || p.team === 'blue' ? p.team : null,
        avatarId: safeAvatarId,
        poseId: safePoseId,
        score: Math.max(0, Math.round(Number(p.score) || 0)),
        correctCount: Math.max(0, Math.round(Number(p.correctCount) || 0)),
        bestStreak: Math.max(0, Math.round(Number(p.bestStreak) || 0)),
        rank: Math.max(1, Math.min(MAX_PLAYERS_PER_ROOM, Math.round(Number(p.rank) || index + 1))),
      };
    });

  const cleanMode = record.mode === 'team' ? 'team' : 'single';
  const hasTeamConfig =
    cleanMode === 'team' ||
    record.teamScoringMethod !== undefined ||
    record.teamNames !== undefined;

  return {
    id: isValidFirebaseId(record.id) ? record.id : `match_${Date.now().toString(36)}`,
    ownerUid: isValidFirebaseId(record.ownerUid) ? record.ownerUid : '',
    roomCode: isValidRoomCode(record.roomCode) ? record.roomCode.trim() : '0000',
    quizId: isValidFirebaseId(record.quizId) ? record.quizId : 'quiz',
    quizTitle:
      truncateUtf8Bytes(
        (record.quizTitle || 'เกมตอบคำถาม').trim().slice(0, MAX_QUIZ_TITLE_LEN),
        MAX_QUIZ_TITLE_BYTES
      ) || 'เกมตอบคำถาม',
    mode: cleanMode,
    ...(hasTeamConfig
      ? {
          teamScoringMethod: resolveTeamScoringMethod(record.teamScoringMethod),
          teamNames: sanitizeTeamNames(record.teamNames),
        }
      : {}),
    totalQuestions: Math.max(1, Math.min(MAX_QUESTIONS_PER_QUIZ, Math.round(Number(record.totalQuestions) || 1))),
    totalPlayers: Math.max(0, Math.min(MAX_PLAYERS_PER_ROOM, cleanPlayers.length)),
    winningTeam:
      record.winningTeam === 'red' || record.winningTeam === 'blue' || record.winningTeam === 'tie'
        ? record.winningTeam
        : null,
    redScore: Math.max(0, Math.round(Number(record.redScore) || 0)),
    blueScore: Math.max(0, Math.round(Number(record.blueScore) || 0)),
    topWinnerName: sanitizePlayerName(record.topWinnerName || ''),
    topWinnerScore: Math.max(0, Math.round(Number(record.topWinnerScore) || 0)),
    players: cleanPlayers,
    endedAtMs: Math.max(0, Math.round(Number(record.endedAtMs) || Date.now())),
  };
}

export function validateMatchHistoryPayload(
  data: Record<string, unknown>,
  ctx: { authUid: string | null; emailVerified: boolean; userId: string; historyId: string }
): { ok: boolean; reason?: string } {
  if (!ctx.authUid) return { ok: false, reason: 'Unauthenticated' };
  if (!ctx.emailVerified) return { ok: false, reason: 'Email not verified' };
  if (!isValidFirebaseId(ctx.userId) || !isValidFirebaseId(ctx.historyId)) {
    return { ok: false, reason: 'Invalid history path IDs' };
  }
  if (ctx.userId !== ctx.authUid || data.ownerUid !== ctx.userId) {
    return { ok: false, reason: 'Owner UID mismatch' };
  }
  if (data.id !== ctx.historyId) {
    return { ok: false, reason: 'History ID mismatch' };
  }
  if (!isValidRoomCode(String(data.roomCode || ''))) {
    return { ok: false, reason: 'Invalid room code' };
  }
  if (
    typeof data.quizTitle !== 'string' ||
    data.quizTitle.length < 1 ||
    data.quizTitle.length > MAX_QUIZ_TITLE_LEN ||
    getUtf8ByteLength(data.quizTitle) > MAX_QUIZ_TITLE_BYTES
  ) {
    return { ok: false, reason: 'Invalid quiz title' };
  }
  if (data.mode !== 'single' && data.mode !== 'team') {
    return { ok: false, reason: 'Invalid mode' };
  }
  if (
    data.teamScoringMethod !== undefined &&
    data.teamScoringMethod !== 'total' &&
    data.teamScoringMethod !== 'average'
  ) {
    return { ok: false, reason: 'Invalid team scoring method' };
  }
  if (data.teamNames !== undefined && !isValidTeamNamesPayload(data.teamNames)) {
    return { ok: false, reason: 'Invalid team names' };
  }
  if (!Array.isArray(data.players) || data.players.length > MAX_PLAYERS_PER_ROOM) {
    return { ok: false, reason: 'Players summary out of bounds' };
  }
  if (typeof data.endedAtMs !== 'number' || data.endedAtMs < 0) {
    return { ok: false, reason: 'Invalid endedAtMs timestamp' };
  }
  return { ok: true };
}

