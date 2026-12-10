import {
  collection,
  deleteDoc,
  doc,
  DocumentReference,
  DocumentSnapshot,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { DEFAULT_POSE_ID, isValidPoseForAvatar } from '../shared/characterPoses';
import {
  assignCorrectAnswerOrder,
  calculatePoints,
  computeMissingTeamAssignments,
  computeTeamRebalanceUpdates,
  generateRoomCode,
  isValidAvatarId,
  isValidRoomCode,
  isValidTeamId,
  pickBalancedTeam,
  rankPlayers,
  resolveTeamNames,
  resolveTeamScoringMethod,
} from '../shared/quizLogic';
import {
  buildPublicQuestionPayload,
  isValidFirebaseId,
  isValidReactionEmoji,
  MAX_PLAYER_NAME_LEN,
  MAX_REACTION_SEQ,
  sanitizeMatchHistoryRecord,
  sanitizePlayerName,
  sanitizeQuizForFirebase,
  sanitizeTeamNames,
} from '../shared/firebaseValidation';
import { computeRemainingQuestionStats } from '../utils/playerPresenceLogic';
import { computeRemainingSeconds, ServerClockTracker } from '../utils/questionTimerSync';
import {
  AnswerIndex,
  AvatarId,
  MatchHistoryRecord,
  MAX_PLAYERS_PER_ROOM,
  PlayerPublic,
  PublicQuestionView,
  QuizSet,
  ReactionEmoji,
  RoomMode,
  RoomPhase,
  RoomPublicState,
  RoomReaction,
  TeamId,
  TeamNames,
  TeamScoringMethod,
} from '../shared/types';
import { db, firebaseRuntimeConfig, handleFirestoreError, OperationType } from './firebaseClient';

const GUEST_PLAYER_STORAGE_KEY = 'quizarena_guest_player_id';

const serverClock = new ServerClockTracker();

export function getSyncedServerNowMs(): number {
  return serverClock.getEstimatedServerNowMs();
}

let lastHostStartDiagnostic: string | null = null;

export function getLastHostStartDiagnostic(): string | null {
  return lastHostStartDiagnostic;
}

export function getOrCreateGuestPlayerId(): string {
  try {
    const existing = window.localStorage.getItem(GUEST_PLAYER_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_\-]{12,128}$/.test(existing)) {
      return existing;
    }
  } catch {
    // ignore storage errors
  }

  const rawUuid =
    typeof window !== 'undefined' && window.crypto?.randomUUID
      ? window.crypto.randomUUID().replace(/-/g, '')
      : `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}${Math.random()
          .toString(36)
          .slice(2)}`;
  const generated = `p_${rawUuid}`.slice(0, 64);

  try {
    window.localStorage.setItem(GUEST_PLAYER_STORAGE_KEY, generated);
  } catch {
    // ignore storage errors
  }
  return generated;
}

export interface FirestoreRoomDoc {
  code: string;
  hostUid: string;
  quizTitle: string;
  mode?: RoomMode;
  teamScoringMethod?: TeamScoringMethod;
  teamNames?: TeamNames;
  phase: RoomPhase;
  currentQuestionIndex: number;
  totalQuestions: number;
  currentQuestion: PublicQuestionView | null;
  questionStartedAt: number | null;
  questionEndsAt: number | null;
  answeredCount: number;
  totalPlayers: number;
  maxPlayers: number;
  answerCounts: [number, number, number, number];
  leaderboard: PlayerPublic[];
  nextRoomCode?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface FirestorePlayerDoc {
  id: string;
  uid: string;
  roomCode: string;
  hostUid: string;
  name: string;
  team?: TeamId | null;
  avatarId: AvatarId;
  poseId?: string;
  score: number;
  streak: number;
  bestStreak: number;
  correctCount: number;
  answeredCount: number;
  lastPoints: number;
  lastCorrect: boolean | null;
  lastChoice: AnswerIndex | null;
  rank: number;
  connected: boolean;
  joinedAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface FirestoreAnswerDoc {
  id: string;
  roomCode: string;
  hostUid: string;
  playerUid: string;
  questionIndex: number;
  choice: AnswerIndex;
  submittedAt?: Timestamp | null;
}

export function roomDocToPublicState(
  room: FirestoreRoomDoc,
  now = getSyncedServerNowMs(),
  overridePlayers?: PlayerPublic[]
): RoomPublicState {
  const remainingSec =
    room.phase === 'QUESTION' && room.questionEndsAt
      ? computeRemainingSeconds(
          room.questionEndsAt,
          now,
          room.currentQuestion?.timeLimitSec ?? 180
        )
      : 0;

  const players = overridePlayers ?? room.leaderboard ?? [];
  return {
    code: room.code,
    quizTitle: room.quizTitle,
    mode: room.mode === 'team' ? 'team' : 'single',
    teamScoringMethod: resolveTeamScoringMethod(room.teamScoringMethod),
    teamNames: resolveTeamNames(room.teamNames),
    phase: room.phase,
    currentQuestionIndex: room.currentQuestionIndex,
    totalQuestions: room.totalQuestions,
    currentQuestion: room.currentQuestion,
    questionStartedAt: room.questionStartedAt,
    questionEndsAt: room.questionEndsAt,
    remainingSec,
    answeredCount: room.answeredCount,
    totalPlayers: overridePlayers ? overridePlayers.length : room.totalPlayers,
    maxPlayers: room.maxPlayers || MAX_PLAYERS_PER_ROOM,
    answerCounts: room.answerCounts || [0, 0, 0, 0],
    players,
    topPlayers: players.slice(0, 10),
  };
}

// ===========================================================================
// SAVED QUIZZES (Moderator persistence under /users/{uid}/quizzes/default)
// ===========================================================================
export async function loadSavedDefaultQuiz(uid: string): Promise<QuizSet | null> {
  const path = `users/${uid}/quizzes/default`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'quizzes', 'default'));
    if (!snap.exists()) return null;
    const data = snap.data() as {
      id: string;
      title: string;
      description: string;
      coverImageUrl?: string;
      questions: QuizSet['questions'];
    };
    return sanitizeQuizForFirebase({
      id: data.id,
      title: data.title,
      description: data.description || '',
      ...(data.coverImageUrl ? { coverImageUrl: data.coverImageUrl } : {}),
      questions: data.questions || [],
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveDefaultQuizForUser(uid: string, quiz: QuizSet): Promise<void> {
  const clean = sanitizeQuizForFirebase(quiz);
  const path = `users/${uid}/quizzes/default`;
  const ref = doc(db, 'users', uid, 'quizzes', 'default');

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: 'default',
        ownerUid: uid,
        title: clean.title,
        description: clean.description,
        coverImageUrl: clean.coverImageUrl ?? '',
        questions: clean.questions,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title: clean.title,
        description: clean.description,
        coverImageUrl: clean.coverImageUrl ?? '',
        questions: clean.questions,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadAllSavedQuizzes(uid: string): Promise<QuizSet[]> {
  const path = `users/${uid}/quizzes`;
  try {
    const q = query(collection(db, 'users', uid, 'quizzes'), where('ownerUid', '==', uid));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as {
          id: string;
          title: string;
          description?: string;
          coverImageUrl?: string;
          questions?: QuizSet['questions'];
        };
        return sanitizeQuizForFirebase({
          id: data.id || d.id,
          title: data.title || 'ชุดคำถามใหม่',
          description: data.description || '',
          ...(data.coverImageUrl ? { coverImageUrl: data.coverImageUrl } : {}),
          questions: data.questions || [],
        });
      })
      .filter((item) => item.questions.length > 0);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveQuizForUser(uid: string, quiz: QuizSet): Promise<QuizSet> {
  const clean = sanitizeQuizForFirebase(quiz);
  const quizId = clean.id;
  const path = `users/${uid}/quizzes/${quizId}`;
  const ref = doc(db, 'users', uid, 'quizzes', quizId);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: quizId,
        ownerUid: uid,
        title: clean.title,
        description: clean.description,
        coverImageUrl: clean.coverImageUrl ?? '',
        questions: clean.questions,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title: clean.title,
        description: clean.description,
        coverImageUrl: clean.coverImageUrl ?? '',
        questions: clean.questions,
        updatedAt: serverTimestamp(),
      });
    }
    return clean;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteQuizForUser(uid: string, quizId: string): Promise<void> {
  const path = `users/${uid}/quizzes/${quizId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'quizzes', quizId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ===========================================================================
// HOST ROOM LIFECYCLE
// ===========================================================================
export async function createFirebaseRoom(
  hostUid: string,
  quizInput: QuizSet,
  mode: RoomMode = 'single',
  options?: {
    previousPlayers?: FirestorePlayerDoc[];
    previousRoomCode?: string;
    teamScoringMethod?: TeamScoringMethod;
    teamNames?: Partial<TeamNames> | null;
  }
): Promise<{
  code: string;
  quiz: QuizSet;
  mode: RoomMode;
  teamScoringMethod: TeamScoringMethod;
  teamNames: TeamNames;
  carriedPlayers: FirestorePlayerDoc[];
}> {
  const cleanQuiz = sanitizeQuizForFirebase(quizInput);
  if (cleanQuiz.questions.length === 0) {
    throw new Error('ชุดคำถามต้องมีอย่างน้อย 1 ข้อ');
  }
  const safeMode: RoomMode = mode === 'team' ? 'team' : 'single';
  const safeTeamScoringMethod = resolveTeamScoringMethod(options?.teamScoringMethod);
  const safeTeamNames = sanitizeTeamNames(options?.teamNames);

  let chosenCode = '';
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = generateRoomCode(new Set());
    try {
      const existing = await getDoc(doc(db, 'rooms', candidate));
      if (!existing.exists()) {
        chosenCode = candidate;
        break;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `rooms/${candidate}`);
    }
  }

  if (!chosenCode) {
    throw new Error('ไม่สามารถสุ่มรหัสห้องว่างได้ กรุณาลองใหม่อีกครั้ง');
  }

  const roomPath = `rooms/${chosenCode}`;
  const hostDataPath = `rooms/${chosenCode}/hostData/quiz`;

  try {
    serverClock.beginWrite('room');
    await setDoc(doc(db, 'rooms', chosenCode), {
      code: chosenCode,
      hostUid,
      quizTitle: cleanQuiz.title,
      mode: safeMode,
      ...(safeMode === 'team' || options?.teamScoringMethod || options?.teamNames
        ? {
            teamScoringMethod: safeTeamScoringMethod,
            teamNames: safeTeamNames,
          }
        : {}),
      phase: 'LOBBY',
      currentQuestionIndex: -1,
      totalQuestions: cleanQuiz.questions.length,
      currentQuestion: null,
      questionStartedAt: null,
      questionEndsAt: null,
      answeredCount: 0,
      totalPlayers: 0,
      maxPlayers: MAX_PLAYERS_PER_ROOM,
      answerCounts: [0, 0, 0, 0],
      leaderboard: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    serverClock.finishWrite('room');
    if (!serverClock.hasCalibrated()) {
      try {
        const committedRoom = await getDocFromServer(doc(db, 'rooms', chosenCode));
        if (committedRoom.exists()) {
          const createdTs = (committedRoom.data() as FirestoreRoomDoc).createdAt;
          serverClock.recordConfirmedTimestamp('room', createdTs?.toMillis() ?? null, {
            fromCache: false,
            hasPendingWrites: false,
          });
        }
      } catch {
        // Non-fatal: subscribeHostRoom will calibrate on first server snapshot
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, roomPath);
  }

  try {
    await setDoc(doc(db, 'rooms', chosenCode, 'hostData', 'quiz'), {
      roomCode: chosenCode,
      hostUid,
      quiz: cleanQuiz,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, hostDataPath);
  }

  const carriedPlayers: FirestorePlayerDoc[] = [];
  if (options?.previousPlayers && options.previousPlayers.length > 0) {
    const seenIds = new Set<string>();
    const seedList: FirestorePlayerDoc[] = [];

    for (const prev of options.previousPlayers) {
      if (seedList.length >= MAX_PLAYERS_PER_ROOM) break;
      const pid = prev.id || prev.uid;
      if (!pid || pid.length < 12 || pid.length > 128 || !isValidFirebaseId(pid)) continue;
      if (seenIds.has(pid)) continue;
      seenIds.add(pid);

      const safeAvatarId = isValidAvatarId(String(prev.avatarId)) ? prev.avatarId : 'char_01';
      const cleanName =
        sanitizePlayerName(prev.name || '').slice(0, MAX_PLAYER_NAME_LEN) || 'ผู้เล่น';
      const safePoseId = isValidPoseForAvatar(safeAvatarId, prev.poseId)
        ? String(prev.poseId)
        : DEFAULT_POSE_ID;
      const assignedTeam: TeamId | undefined =
        safeMode === 'team'
          ? isValidTeamId(prev.team)
            ? prev.team
            : pickBalancedTeam(seedList)
          : undefined;

      seedList.push({
        id: pid,
        uid: pid,
        roomCode: chosenCode,
        hostUid,
        name: cleanName,
        ...(assignedTeam ? { team: assignedTeam } : {}),
        avatarId: safeAvatarId,
        poseId: safePoseId,
        score: 0,
        streak: 0,
        bestStreak: 0,
        correctCount: 0,
        answeredCount: 0,
        lastPoints: 0,
        lastCorrect: null,
        lastChoice: null,
        rank: 1,
        connected: true,
      });
    }

    if (seedList.length > 0) {
      const ranked = rankPlayers(seedList);
      try {
        serverClock.beginWrite('room');
        await commitPlayerWritesAndRoomUpdate({
          playerWrites: seedList.map((cp) => (batch) => {
            batch.set(doc(db, 'rooms', chosenCode, 'players', cp.id), {
              ...cp,
              joinedAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }),
          roomUpdate: (batch) => {
            batch.update(doc(db, 'rooms', chosenCode), {
              totalPlayers: Math.min(MAX_PLAYERS_PER_ROOM, ranked.length),
              leaderboard: ranked.slice(0, MAX_PLAYERS_PER_ROOM),
              updatedAt: serverTimestamp(),
            });
          },
        });
        serverClock.finishWrite('room');
        carriedPlayers.push(...seedList);
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `rooms/${chosenCode}/players`);
      }
    }
  }

  if (
    options?.previousRoomCode &&
    isValidRoomCode(options.previousRoomCode) &&
    options.previousRoomCode !== chosenCode
  ) {
    try {
      await updateDoc(doc(db, 'rooms', options.previousRoomCode), {
        nextRoomCode: chosenCode,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      console.warn('Failed to link nextRoomCode on previous room:', error);
    }
  }

  return {
    code: chosenCode,
    quiz: cleanQuiz,
    mode: safeMode,
    teamScoringMethod: safeTeamScoringMethod,
    teamNames: safeTeamNames,
    carriedPlayers,
  };
}

export async function hostUpdateLobbyQuiz(params: {
  code: string;
  quiz: QuizSet;
}): Promise<QuizSet> {
  const cleanQuiz = sanitizeQuizForFirebase(params.quiz);
  if (cleanQuiz.questions.length === 0) {
    throw new Error('ชุดคำถามต้องมีอย่างน้อย 1 ข้อ');
  }

  const hostDataPath = `rooms/${params.code}/hostData/quiz`;
  const roomPath = `rooms/${params.code}`;

  try {
    await updateDoc(doc(db, 'rooms', params.code, 'hostData', 'quiz'), {
      quiz: cleanQuiz,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, hostDataPath);
  }

  try {
    serverClock.beginWrite('room');
    await updateDoc(doc(db, 'rooms', params.code), {
      quizTitle: cleanQuiz.title,
      totalQuestions: cleanQuiz.questions.length,
      updatedAt: serverTimestamp(),
    });
    serverClock.finishWrite('room');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, roomPath);
  }

  return cleanQuiz;
}

export async function hostUpdateLobbyTeamSettings(params: {
  code: string;
  teamScoringMethod?: TeamScoringMethod;
  teamNames?: Partial<TeamNames> | null;
}): Promise<{ teamScoringMethod?: TeamScoringMethod; teamNames?: TeamNames }> {
  const patch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  const result: { teamScoringMethod?: TeamScoringMethod; teamNames?: TeamNames } = {};

  if (params.teamScoringMethod !== undefined) {
    const safeMethod = resolveTeamScoringMethod(params.teamScoringMethod);
    patch.teamScoringMethod = safeMethod;
    result.teamScoringMethod = safeMethod;
  }
  if (params.teamNames !== undefined) {
    const safeNames = sanitizeTeamNames(params.teamNames);
    patch.teamNames = safeNames;
    result.teamNames = safeNames;
  }

  if (Object.keys(result).length === 0) {
    return result;
  }

  try {
    serverClock.beginWrite('room');
    await updateDoc(doc(db, 'rooms', params.code), patch);
    serverClock.finishWrite('room');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `rooms/${params.code}`);
  }

  return result;
}

export function subscribeHostRoom(
  code: string,
  hostUid: string,
  callbacks: {
    onRoom: (room: FirestoreRoomDoc) => void;
    onPlayers: (players: FirestorePlayerDoc[]) => void;
    onAnswers: (answers: FirestoreAnswerDoc[]) => void;
  }
): () => void {
  const roomPath = `rooms/${code}`;
  const playersPath = `rooms/${code}/players`;
  const answersPath = `rooms/${code}/answers`;

  const unsubRoom = onSnapshot(
    doc(db, 'rooms', code),
    (snap) => {
      if (snap.exists()) {
        const data = snap.data() as FirestoreRoomDoc;
        serverClock.recordConfirmedTimestamp(
          'room',
          data.updatedAt?.toMillis() ?? null,
          {
            fromCache: snap.metadata.fromCache,
            hasPendingWrites: snap.metadata.hasPendingWrites,
          }
        );
        callbacks.onRoom(data);
      }
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, roomPath);
    }
  );

  const unsubPlayers = onSnapshot(
    query(collection(db, 'rooms', code, 'players'), where('hostUid', '==', hostUid)),
    (snap) => {
      const list = snap.docs.map((d) => d.data() as FirestorePlayerDoc);
      callbacks.onPlayers(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, playersPath);
    }
  );

  const unsubAnswers = onSnapshot(
    query(collection(db, 'rooms', code, 'answers'), where('hostUid', '==', hostUid)),
    (snap) => {
      const list = snap.docs.map((d) => d.data() as FirestoreAnswerDoc);
      callbacks.onAnswers(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, answersPath);
    }
  );

  return () => {
    unsubRoom();
    unsubPlayers();
    unsubAnswers();
  };
}

export async function syncHostRoomStats(params: {
  code: string;
  players: FirestorePlayerDoc[];
  answeredCount: number;
  answerCounts: [number, number, number, number];
}): Promise<void> {
  const roomPath = `rooms/${params.code}`;
  const ranked = rankPlayers(normalizePlayersForRoom(params.players));
  try {
    serverClock.beginWrite('room');
    await updateDoc(doc(db, 'rooms', params.code), {
      answeredCount: toSafeNonNegativeInt(params.answeredCount, 0),
      totalPlayers: Math.min(MAX_PLAYERS_PER_ROOM, ranked.length),
      answerCounts: [
        toSafeNonNegativeInt(params.answerCounts[0], 0),
        toSafeNonNegativeInt(params.answerCounts[1], 0),
        toSafeNonNegativeInt(params.answerCounts[2], 0),
        toSafeNonNegativeInt(params.answerCounts[3], 0),
      ],
      leaderboard: ranked.slice(0, MAX_PLAYERS_PER_ROOM),
      updatedAt: serverTimestamp(),
    });
    serverClock.finishWrite('room');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, roomPath);
  }
}

const MAX_PLAYER_RULE_WRITES_PER_BATCH = 10;

async function getDocFresh(ref: DocumentReference): Promise<DocumentSnapshot> {
  try {
    return await getDocFromServer(ref);
  } catch {
    return await getDoc(ref);
  }
}

async function commitPlayerWritesAndRoomUpdate(params: {
  playerWrites: Array<(batch: ReturnType<typeof writeBatch>) => void>;
  roomUpdate: (batch: ReturnType<typeof writeBatch>) => void;
}): Promise<void> {
  const { playerWrites, roomUpdate } = params;
  if (playerWrites.length <= MAX_PLAYER_RULE_WRITES_PER_BATCH) {
    const batch = writeBatch(db);
    for (const applyWrite of playerWrites) {
      applyWrite(batch);
    }
    roomUpdate(batch);
    await batch.commit();
    return;
  }

  for (let i = 0; i < playerWrites.length; i += MAX_PLAYER_RULE_WRITES_PER_BATCH) {
    const isLastChunk = i + MAX_PLAYER_RULE_WRITES_PER_BATCH >= playerWrites.length;
    const chunk = playerWrites.slice(i, i + MAX_PLAYER_RULE_WRITES_PER_BATCH);
    const batch = writeBatch(db);
    for (const applyWrite of chunk) {
      applyWrite(batch);
    }
    if (isLastChunk) {
      roomUpdate(batch);
    }
    await batch.commit();
  }
}

function toSafeNonNegativeInt(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : fallback;
}

function normalizePlayersForRoom(players: FirestorePlayerDoc[]): FirestorePlayerDoc[] {
  return players.map((p) => {
    const safeAvatarId = isValidAvatarId(String(p.avatarId)) ? p.avatarId : 'char_01';
    const safePoseId = isValidPoseForAvatar(safeAvatarId, p.poseId)
      ? String(p.poseId)
      : DEFAULT_POSE_ID;
    return {
      ...p,
      name: sanitizePlayerName(p.name || '') || 'ผู้เล่น',
      avatarId: safeAvatarId,
      poseId: safePoseId,
      score: toSafeNonNegativeInt(p.score, 0),
      streak: toSafeNonNegativeInt(p.streak, 0),
      bestStreak: toSafeNonNegativeInt(p.bestStreak, 0),
      correctCount: toSafeNonNegativeInt(p.correctCount, 0),
      answeredCount: toSafeNonNegativeInt(p.answeredCount, 0),
      lastPoints: toSafeNonNegativeInt(p.lastPoints, 0),
      lastCorrect: typeof p.lastCorrect === 'boolean' ? p.lastCorrect : null,
      lastChoice:
        p.lastChoice === 0 || p.lastChoice === 1 || p.lastChoice === 2 || p.lastChoice === 3
          ? p.lastChoice
          : null,
      connected: Boolean(p.connected),
    };
  });
}

function isFirestoreNotFoundError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'not-found' || code === 'firestore/not-found';
}

function isFirestorePermissionDeniedError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'permission-denied' || code === 'firestore/permission-denied';
}

function isRecoverableMissingDocBatchError(error: unknown): boolean {
  return isFirestoreNotFoundError(error) || isFirestorePermissionDeniedError(error);
}

async function filterExistingPlayersInRoom(
  code: string,
  players: FirestorePlayerDoc[]
): Promise<FirestorePlayerDoc[]> {
  if (players.length === 0) return [];
  const checks = await Promise.all(
    players.map(async (p) => {
      try {
        const snap = await getDocFresh(doc(db, 'rooms', code, 'players', p.id));
        return snap.exists() ? (snap.data() as FirestorePlayerDoc) : null;
      } catch {
        return null;
      }
    })
  );
  return checks.filter((p): p is FirestorePlayerDoc => p !== null);
}

export async function hostRebalanceTeamsInLobby(params: {
  code: string;
  players: FirestorePlayerDoc[];
}): Promise<FirestorePlayerDoc[]> {
  const commitRebalance = async (
    targetPlayers: FirestorePlayerDoc[]
  ): Promise<FirestorePlayerDoc[]> => {
    const updates = computeTeamRebalanceUpdates(targetPlayers);
    if (updates.length === 0) return targetPlayers;

    const updateMap = new Map(updates.map((u) => [u.id, u.team]));
    const updatedPlayers = targetPlayers.map((p) =>
      updateMap.has(p.id) ? { ...p, team: updateMap.get(p.id)! } : p
    );
    const ranked = rankPlayers(normalizePlayersForRoom(updatedPlayers)).slice(
      0,
      MAX_PLAYERS_PER_ROOM
    );
    const validRankIds = new Set(ranked.map((r) => r.id));

    serverClock.beginWrite('room');
    await commitPlayerWritesAndRoomUpdate({
      playerWrites: updates
        .filter((u) => validRankIds.has(u.id))
        .map((u) => (batch) => {
          batch.update(doc(db, 'rooms', params.code, 'players', u.id), {
            team: u.team,
            updatedAt: serverTimestamp(),
          });
        }),
      roomUpdate: (batch) => {
        batch.update(doc(db, 'rooms', params.code), {
          totalPlayers: Math.min(MAX_PLAYERS_PER_ROOM, ranked.length),
          leaderboard: ranked,
          updatedAt: serverTimestamp(),
        });
      },
    });
    serverClock.finishWrite('room');
    return updatedPlayers;
  };

  try {
    return await commitRebalance(params.players);
  } catch (error) {
    if (isRecoverableMissingDocBatchError(error) && params.players.length > 0) {
      try {
        const roomSnap = await getDocFresh(doc(db, 'rooms', params.code));
        if (roomSnap.exists()) {
          const livePlayers = await filterExistingPlayersInRoom(params.code, params.players);
          if (livePlayers.length < params.players.length) {
            return await commitRebalance(livePlayers);
          }
          const updates = computeTeamRebalanceUpdates(livePlayers);
          const ranked = rankPlayers(normalizePlayersForRoom(livePlayers)).slice(
            0,
            MAX_PLAYERS_PER_ROOM
          );
          for (const u of updates) {
            try {
              await updateDoc(doc(db, 'rooms', params.code, 'players', u.id), {
                team: u.team,
                updatedAt: serverTimestamp(),
              });
            } catch (playerErr) {
              if (!isFirestoreNotFoundError(playerErr)) {
                handleFirestoreError(
                  playerErr,
                  OperationType.UPDATE,
                  `rooms/${params.code}/players/${u.id}`
                );
              }
            }
          }
          await updateDoc(doc(db, 'rooms', params.code), {
            totalPlayers: Math.min(MAX_PLAYERS_PER_ROOM, ranked.length),
            leaderboard: ranked,
            updatedAt: serverTimestamp(),
          });
          return livePlayers.map((p) => {
            const match = updates.find((u) => u.id === p.id);
            return match ? { ...p, team: match.team } : p;
          });
        }
      } catch (retryError) {
        handleFirestoreError(retryError, OperationType.UPDATE, `rooms/${params.code}`);
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, `rooms/${params.code}`);
  }
}

export async function hostAssignMissingTeamsInLobby(params: {
  code: string;
  players: FirestorePlayerDoc[];
}): Promise<FirestorePlayerDoc[]> {
  const commitAssign = async (
    targetPlayers: FirestorePlayerDoc[]
  ): Promise<FirestorePlayerDoc[]> => {
    const updates = computeMissingTeamAssignments(targetPlayers);
    if (updates.length === 0) return targetPlayers;

    const updateMap = new Map(updates.map((u) => [u.id, u.team]));
    const updatedPlayers = targetPlayers.map((p) =>
      updateMap.has(p.id) ? { ...p, team: updateMap.get(p.id)! } : p
    );
    const ranked = rankPlayers(normalizePlayersForRoom(updatedPlayers)).slice(
      0,
      MAX_PLAYERS_PER_ROOM
    );
    const validRankIds = new Set(ranked.map((r) => r.id));

    serverClock.beginWrite('room');
    await commitPlayerWritesAndRoomUpdate({
      playerWrites: updates
        .filter((u) => validRankIds.has(u.id))
        .map((u) => (batch) => {
          batch.update(doc(db, 'rooms', params.code, 'players', u.id), {
            team: u.team,
            updatedAt: serverTimestamp(),
          });
        }),
      roomUpdate: (batch) => {
        batch.update(doc(db, 'rooms', params.code), {
          totalPlayers: Math.min(MAX_PLAYERS_PER_ROOM, ranked.length),
          leaderboard: ranked,
          updatedAt: serverTimestamp(),
        });
      },
    });
    serverClock.finishWrite('room');
    return updatedPlayers;
  };

  try {
    return await commitAssign(params.players);
  } catch (error) {
    if (isRecoverableMissingDocBatchError(error) && params.players.length > 0) {
      try {
        const roomSnap = await getDocFresh(doc(db, 'rooms', params.code));
        if (roomSnap.exists()) {
          const livePlayers = await filterExistingPlayersInRoom(params.code, params.players);
          if (livePlayers.length < params.players.length) {
            return await commitAssign(livePlayers);
          }
          const updates = computeMissingTeamAssignments(livePlayers);
          const ranked = rankPlayers(normalizePlayersForRoom(livePlayers)).slice(
            0,
            MAX_PLAYERS_PER_ROOM
          );
          for (const u of updates) {
            try {
              await updateDoc(doc(db, 'rooms', params.code, 'players', u.id), {
                team: u.team,
                updatedAt: serverTimestamp(),
              });
            } catch (playerErr) {
              if (!isFirestoreNotFoundError(playerErr)) {
                handleFirestoreError(
                  playerErr,
                  OperationType.UPDATE,
                  `rooms/${params.code}/players/${u.id}`
                );
              }
            }
          }
          await updateDoc(doc(db, 'rooms', params.code), {
            totalPlayers: Math.min(MAX_PLAYERS_PER_ROOM, ranked.length),
            leaderboard: ranked,
            updatedAt: serverTimestamp(),
          });
          return livePlayers.map((p) => {
            const match = updates.find((u) => u.id === p.id);
            return match ? { ...p, team: match.team } : p;
          });
        }
      } catch (retryError) {
        handleFirestoreError(retryError, OperationType.UPDATE, `rooms/${params.code}`);
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, `rooms/${params.code}`);
  }
}

export async function hostSetPlayerTeamInLobby(params: {
  code: string;
  playerId: string;
  team: TeamId;
  players: FirestorePlayerDoc[];
}): Promise<void> {
  if (!isValidTeamId(params.team)) return;
  const target = params.players.find((p) => p.id === params.playerId);
  if (!target || target.team === params.team) return;

  const commitSwap = async (targetPlayers: FirestorePlayerDoc[], includeTarget: boolean) => {
    const updatedPlayers = targetPlayers.map((p) =>
      p.id === params.playerId ? { ...p, team: params.team } : p
    );
    const ranked = rankPlayers(normalizePlayersForRoom(updatedPlayers));

    const batch = writeBatch(db);
    if (includeTarget) {
      batch.update(doc(db, 'rooms', params.code, 'players', params.playerId), {
        team: params.team,
        updatedAt: serverTimestamp(),
      });
    }
    batch.update(doc(db, 'rooms', params.code), {
      totalPlayers: Math.min(MAX_PLAYERS_PER_ROOM, ranked.length),
      leaderboard: ranked.slice(0, MAX_PLAYERS_PER_ROOM),
      updatedAt: serverTimestamp(),
    });

    serverClock.beginWrite('room');
    await batch.commit();
    serverClock.finishWrite('room');
  };

  try {
    await commitSwap(params.players, true);
  } catch (error) {
    if (isRecoverableMissingDocBatchError(error) && params.players.length > 0) {
      try {
        const roomSnap = await getDocFresh(doc(db, 'rooms', params.code));
        if (roomSnap.exists()) {
          const livePlayers = await filterExistingPlayersInRoom(params.code, params.players);
          if (livePlayers.length < params.players.length) {
            const targetStillExists = livePlayers.some((p) => p.id === params.playerId);
            await commitSwap(livePlayers, targetStillExists);
            return;
          }
        }
      } catch (retryError) {
        handleFirestoreError(
          retryError,
          OperationType.UPDATE,
          `rooms/${params.code}/players/${params.playerId}`
        );
      }
    }
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `rooms/${params.code}/players/${params.playerId}`
    );
  }
}

export async function hostSwitchLobbyMode(params: {
  code: string;
  mode: RoomMode;
  players: FirestorePlayerDoc[];
}): Promise<FirestorePlayerDoc[]> {
  const targetMode: RoomMode = params.mode === 'team' ? 'team' : 'single';

  const commitModeSwitch = async (
    targetPlayers: FirestorePlayerDoc[]
  ): Promise<FirestorePlayerDoc[]> => {
    const teamUpdates =
      targetMode === 'team'
        ? computeMissingTeamAssignments(targetPlayers).map((u) => ({
            id: u.id,
            team: u.team as TeamId | null,
          }))
        : targetPlayers
            .filter((p) => p.team !== undefined && p.team !== null)
            .map((p) => ({ id: p.id, team: null as TeamId | null }));

    const updateMap = new Map<string, TeamId | null>(
      teamUpdates.map((u) => [u.id, u.team])
    );
    const updatedPlayers = targetPlayers.map((p) =>
      updateMap.has(p.id) ? { ...p, team: updateMap.get(p.id) ?? null } : p
    );
    const ranked = rankPlayers(normalizePlayersForRoom(updatedPlayers)).slice(
      0,
      MAX_PLAYERS_PER_ROOM
    );
    const validRankIds = new Set(ranked.map((r) => r.id));

    serverClock.beginWrite('room');
    await commitPlayerWritesAndRoomUpdate({
      playerWrites: teamUpdates
        .filter((u) => validRankIds.has(u.id))
        .map((u) => (batch) => {
          batch.update(doc(db, 'rooms', params.code, 'players', u.id), {
            team: u.team,
            updatedAt: serverTimestamp(),
          });
        }),
      roomUpdate: (batch) => {
        batch.update(doc(db, 'rooms', params.code), {
          mode: targetMode,
          totalPlayers: Math.min(MAX_PLAYERS_PER_ROOM, ranked.length),
          leaderboard: ranked,
          updatedAt: serverTimestamp(),
        });
      },
    });
    serverClock.finishWrite('room');
    return updatedPlayers;
  };

  try {
    return await commitModeSwitch(params.players);
  } catch (error) {
    if (isRecoverableMissingDocBatchError(error) && params.players.length > 0) {
      try {
        const roomSnap = await getDocFresh(doc(db, 'rooms', params.code));
        if (roomSnap.exists()) {
          const livePlayers = await filterExistingPlayersInRoom(params.code, params.players);
          if (livePlayers.length < params.players.length) {
            return await commitModeSwitch(livePlayers);
          }
        }
      } catch (retryError) {
        handleFirestoreError(retryError, OperationType.UPDATE, `rooms/${params.code}`);
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, `rooms/${params.code}`);
  }
}

export async function hostStartOrAdvanceQuestion(params: {
  code: string;
  quiz: QuizSet;
  questionIndex: number;
  players: FirestorePlayerDoc[];
}): Promise<void> {
  const { code, quiz, questionIndex, players } = params;
  const q = quiz.questions[questionIndex];
  if (!q) {
    throw new Error(`ไม่พบคำถามข้อที่ ${questionIndex + 1} ในชุดคำถามนี้`);
  }

  const publicQuestion = buildPublicQuestionPayload(q, 'QUESTION');
  const rawNow = Math.round(getSyncedServerNowMs());
  const now = Number.isFinite(rawNow) && rawNow > 0 ? rawNow : Date.now();
  const questionEndsAt = now + publicQuestion.timeLimitSec * 1000;

  const prepareStartData = (targetPlayers: FirestorePlayerDoc[]) => {
    const sourceById = new Map(targetPlayers.map((p) => [p.id, p]));
    const resetPlayers = normalizePlayersForRoom(targetPlayers).map((p) => ({
      ...p,
      lastPoints: 0,
      lastCorrect: null,
      lastChoice: null,
    }));
    const ranked = rankPlayers(resetPlayers).slice(0, MAX_PLAYERS_PER_ROOM);

    const playersNeedingReset = ranked.filter((p) => {
      const prev = sourceById.get(p.id);
      const needsStatsReset =
        !prev ||
        prev.score !== p.score ||
        prev.streak !== p.streak ||
        prev.bestStreak !== p.bestStreak ||
        prev.correctCount !== p.correctCount ||
        prev.answeredCount !== p.answeredCount ||
        prev.lastPoints !== 0 ||
        prev.lastCorrect !== null ||
        prev.lastChoice !== null;
      return needsStatsReset || (questionIndex > 0 && prev.rank !== p.rank);
    });

    const roomPayload = {
      phase: 'QUESTION' as const,
      currentQuestionIndex: questionIndex,
      currentQuestion: publicQuestion,
      questionStartedAt: now,
      questionEndsAt,
      answeredCount: 0,
      totalPlayers: Math.min(MAX_PLAYERS_PER_ROOM, ranked.length),
      answerCounts: [0, 0, 0, 0] as [number, number, number, number],
      leaderboard: ranked,
      updatedAt: serverTimestamp(),
    };

    return { ranked, playersNeedingReset, roomPayload };
  };

  const commitStartBatch = async (targetPlayers: FirestorePlayerDoc[]): Promise<void> => {
    const { playersNeedingReset, roomPayload } = prepareStartData(targetPlayers);

    serverClock.beginWrite('room');
    await commitPlayerWritesAndRoomUpdate({
      playerWrites: playersNeedingReset.map((p) => (batch) => {
        batch.update(doc(db, 'rooms', code, 'players', p.id), {
          score: p.score,
          streak: p.streak,
          bestStreak: p.bestStreak,
          correctCount: p.correctCount,
          answeredCount: p.answeredCount,
          lastPoints: 0,
          lastCorrect: null,
          lastChoice: null,
          rank: p.rank,
          updatedAt: serverTimestamp(),
        });
      }),
      roomUpdate: (batch) => {
        batch.update(doc(db, 'rooms', code), roomPayload);
      },
    });
    serverClock.finishWrite('room');
  };

  try {
    await commitStartBatch(players);
  } catch (error) {
    if (isRecoverableMissingDocBatchError(error)) {
      let roomMissing = false;
      let endedRoom = false;
      let alreadyStarted = false;
      let liveRoom: FirestoreRoomDoc | null = null;
      let livePlayers = players;

      try {
        const roomSnap = await getDocFresh(doc(db, 'rooms', code));
        if (!roomSnap.exists()) {
          roomMissing = true;
        } else {
          liveRoom = roomSnap.data() as FirestoreRoomDoc;
          if (liveRoom.phase === 'ENDED') {
            endedRoom = true;
          } else if (
            liveRoom.phase === 'QUESTION' &&
            liveRoom.currentQuestionIndex === questionIndex
          ) {
            alreadyStarted = true;
          } else if (players.length > 0) {
            livePlayers = await filterExistingPlayersInRoom(code, players);
            if (livePlayers.length < players.length) {
              await commitStartBatch(livePlayers);
              return;
            }
          }
        }
      } catch (retryError) {
        console.error('hostStartOrAdvanceQuestion recovery check failed:', retryError);
      }

      if (roomMissing) {
        throw new Error('ไม่พบห้องแข่งขันนี้ในระบบแล้ว กรุณาสร้างห้องใหม่อีกครั้ง');
      }
      if (endedRoom) {
        throw new Error('ห้องแข่งขันนี้จบเกมไปแล้ว กรุณาเปิดห้องใหม่');
      }
      if (alreadyStarted) {
        return;
      }

      // Isolate room doc update vs player doc updates so exact failing path & payload are diagnosed
      const { playersNeedingReset, roomPayload } = prepareStartData(livePlayers);
      lastHostStartDiagnostic = null;
      try {
        serverClock.beginWrite('room');
        await updateDoc(doc(db, 'rooms', code), roomPayload);
        serverClock.finishWrite('room');
      } catch (roomUpdateError) {
        const diag = {
          code,
          existingPhase: liveRoom?.phase ?? null,
          existingQIdx: liveRoom?.currentQuestionIndex ?? null,
          existingTotalQ: liveRoom?.totalQuestions ?? null,
          incomingQIdx: questionIndex,
          totalPlayers: roomPayload.totalPlayers,
          qId: publicQuestion.id,
          textLen: publicQuestion.text.length,
          optLens: publicQuestion.options.map((o) => o.length),
          timeLimitSec: publicQuestion.timeLimitSec,
          hasImg: Boolean(publicQuestion.imageUrl),
          imgPrefix: publicQuestion.imageUrl ? publicQuestion.imageUrl.slice(0, 32) : null,
          imgLen: publicQuestion.imageUrl?.length ?? 0,
          hasVid: Boolean(publicQuestion.videoUrl),
          vidPrefix: publicQuestion.videoUrl ? publicQuestion.videoUrl.slice(0, 32) : null,
          vidLen: publicQuestion.videoUrl?.length ?? 0,
          deltaMs: questionEndsAt - now,
        };
        lastHostStartDiagnostic = JSON.stringify(diag);
        console.error('hostStartOrAdvanceQuestion roomUpdate rejected:', diag);
        handleFirestoreError(roomUpdateError, OperationType.UPDATE, `rooms/${code}`);
      }

      for (const p of playersNeedingReset) {
        try {
          await updateDoc(doc(db, 'rooms', code, 'players', p.id), {
            score: p.score,
            streak: p.streak,
            bestStreak: p.bestStreak,
            correctCount: p.correctCount,
            answeredCount: p.answeredCount,
            lastPoints: 0,
            lastCorrect: null,
            lastChoice: null,
            rank: p.rank,
            updatedAt: serverTimestamp(),
          });
        } catch (playerErr) {
          if (questionIndex > 0 && !isFirestoreNotFoundError(playerErr)) {
            handleFirestoreError(
              playerErr,
              OperationType.UPDATE,
              `rooms/${code}/players/${p.id}`
            );
          }
          console.warn(`Non-fatal player reset skip for ${p.id}:`, playerErr);
        }
      }
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, `rooms/${code}`);
  }
}

export async function hostRevealCurrentQuestion(params: {
  code: string;
  quiz: QuizSet;
  questionIndex: number;
  questionEndsAt: number | null;
  players: FirestorePlayerDoc[];
  answers: FirestoreAnswerDoc[];
  targetPhase?: 'REVEAL' | 'ENDED';
}): Promise<void> {
  const { code, quiz, questionIndex, questionEndsAt, players, answers } = params;
  const targetPhase = params.targetPhase ?? 'REVEAL';
  const q = quiz.questions[questionIndex];
  if (!q) return;

  const publicQuestion = buildPublicQuestionPayload(q, targetPhase);
  const totalMs = publicQuestion.timeLimitSec * 1000;
  const endsAt = questionEndsAt ?? Math.round(getSyncedServerNowMs());

  const commitRevealBatch = async (targetPlayers: FirestorePlayerDoc[]): Promise<void> => {
    const activePlayerIds = new Set(targetPlayers.map((p) => p.id));
    const answerMap = new Map<string, FirestoreAnswerDoc>();
    const answerCounts: [number, number, number, number] = [0, 0, 0, 0];
    for (const ans of answers) {
      if (ans.questionIndex !== questionIndex) continue;
      if (!activePlayerIds.has(ans.playerUid)) continue;
      answerMap.set(ans.playerUid, ans);
      if ([0, 1, 2, 3].includes(ans.choice)) {
        answerCounts[ans.choice] += 1;
      }
    }

    const correctOrderMap = assignCorrectAnswerOrder(
      Array.from(answerMap.values())
        .filter((ans) => ans.choice === q.correctIndex)
        .map((ans) => ({
          playerId: ans.playerUid,
          answeredAtMs: ans.submittedAt ? ans.submittedAt.toMillis() : Number.MAX_SAFE_INTEGER,
        }))
    );

    const updatedPlayers = targetPlayers.map((p) => {
      const safeScore = toSafeNonNegativeInt(p.score, 0);
      const safeStreak = toSafeNonNegativeInt(p.streak, 0);
      const safeBestStreak = toSafeNonNegativeInt(p.bestStreak, 0);
      const safeCorrectCount = toSafeNonNegativeInt(p.correctCount, 0);
      const safeAnsweredCount = toSafeNonNegativeInt(p.answeredCount, 0);
      const sub = answerMap.get(p.id);
      if (!sub) {
        return {
          ...p,
          name: sanitizePlayerName(p.name) || 'ผู้เล่น',
          score: safeScore,
          streak: 0,
          bestStreak: safeBestStreak,
          correctCount: safeCorrectCount,
          answeredCount: safeAnsweredCount,
          lastPoints: 0,
          lastCorrect: false,
          lastChoice: null,
        };
      }

      const isCorrect = sub.choice === q.correctIndex;
      const submittedMs = sub.submittedAt ? sub.submittedAt.toMillis() : Math.round(getSyncedServerNowMs());
      const remainingMs = Math.max(0, endsAt - submittedMs);

      if (isCorrect) {
        const nextStreak = safeStreak + 1;
        const pts = calculatePoints({
          isCorrect: true,
          remainingMs,
          totalMs,
          streak: nextStreak,
          correctOrderIndex: correctOrderMap.get(p.id) ?? 0,
        });
        return {
          ...p,
          name: sanitizePlayerName(p.name) || 'ผู้เล่น',
          score: safeScore + pts,
          streak: nextStreak,
          bestStreak: Math.max(safeBestStreak, nextStreak),
          correctCount: safeCorrectCount + 1,
          answeredCount: safeAnsweredCount + 1,
          lastPoints: pts,
          lastCorrect: true,
          lastChoice: sub.choice,
        };
      }

      return {
        ...p,
        name: sanitizePlayerName(p.name) || 'ผู้เล่น',
        score: safeScore,
        streak: 0,
        bestStreak: safeBestStreak,
        correctCount: safeCorrectCount,
        answeredCount: safeAnsweredCount + 1,
        lastPoints: 0,
        lastCorrect: false,
        lastChoice: sub.choice,
      };
    });

    const ranked = rankPlayers(updatedPlayers).slice(0, MAX_PLAYERS_PER_ROOM);

    const roomPatch: Record<string, unknown> = {
      phase: targetPhase,
      currentQuestion: publicQuestion,
      answeredCount: answerMap.size,
      totalPlayers: Math.min(MAX_PLAYERS_PER_ROOM, ranked.length),
      answerCounts,
      leaderboard: ranked,
      updatedAt: serverTimestamp(),
    };

    if (targetPhase === 'ENDED') {
      roomPatch.questionStartedAt = null;
      roomPatch.questionEndsAt = null;
    }

    serverClock.beginWrite('room');
    await commitPlayerWritesAndRoomUpdate({
      playerWrites: ranked.map((r) => (batch) => {
        batch.update(doc(db, 'rooms', code, 'players', r.id), {
          score: r.score,
          streak: r.streak,
          bestStreak: r.bestStreak,
          correctCount: r.correctCount,
          answeredCount: r.answeredCount,
          lastPoints: r.lastPoints,
          lastCorrect: r.lastCorrect,
          lastChoice: r.lastChoice,
          rank: r.rank,
          updatedAt: serverTimestamp(),
        });
      }),
      roomUpdate: (batch) => {
        batch.update(doc(db, 'rooms', code), roomPatch);
      },
    });
    serverClock.finishWrite('room');
  };

  try {
    await commitRevealBatch(players);
  } catch (error) {
    if (isRecoverableMissingDocBatchError(error) && players.length > 0) {
      try {
        const roomSnap = await getDocFresh(doc(db, 'rooms', code));
        if (roomSnap.exists()) {
          const livePlayers = await filterExistingPlayersInRoom(code, players);
          if (livePlayers.length < players.length) {
            await commitRevealBatch(livePlayers);
            return;
          }
        }
      } catch (retryError) {
        handleFirestoreError(retryError, OperationType.UPDATE, `rooms/${code}`);
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, `rooms/${code}`);
  }
}

export async function hostTransitionPhase(params: {
  code: string;
  phase: 'LEADERBOARD' | 'SHOWCASE' | 'ENDED';
  quiz: QuizSet;
  currentQuestionIndex: number;
  players: FirestorePlayerDoc[];
}): Promise<void> {
  const { code, phase, quiz, currentQuestionIndex, players } = params;
  const q = currentQuestionIndex >= 0 ? quiz.questions[currentQuestionIndex] : null;
  const publicQuestion = q ? buildPublicQuestionPayload(q, phase) : null;
  const ranked = rankPlayers(normalizePlayersForRoom(players));

  try {
    await updateDoc(doc(db, 'rooms', code), {
      phase,
      currentQuestion: publicQuestion,
      questionStartedAt: null,
      questionEndsAt: null,
      totalPlayers: Math.min(MAX_PLAYERS_PER_ROOM, ranked.length),
      leaderboard: ranked.slice(0, MAX_PLAYERS_PER_ROOM),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `rooms/${code}`);
  }
}

// ===========================================================================
// PLAYER ACTIONS (Check Room via QR / PIN, Join, Submit Answer, Listen)
// ===========================================================================
export async function checkFirebaseRoom(codeInput: string): Promise<{
  code: string;
  exists: boolean;
  hostUid?: string;
  quizTitle?: string;
  mode?: RoomMode;
  totalPlayers?: number;
  maxPlayers: number;
  isFull?: boolean;
  phase?: RoomPhase;
  error?: string;
}> {
  const cleanCode = codeInput.trim();
  if (!isValidRoomCode(cleanCode)) {
    return {
      code: cleanCode,
      exists: false,
      maxPlayers: MAX_PLAYERS_PER_ROOM,
      error: 'รหัสห้องต้องเป็นตัวเลข 4 หลัก',
    };
  }

  const roomPath = `rooms/${cleanCode}`;
  try {
    const snap = await getDoc(doc(db, 'rooms', cleanCode));
    if (!snap.exists()) {
      return {
        code: cleanCode,
        exists: false,
        maxPlayers: MAX_PLAYERS_PER_ROOM,
        error: 'ไม่พบห้องแข่งขันนี้ กรุณาตรวจสอบรหัส 4 หลักอีกครั้ง',
      };
    }

    const room = snap.data() as FirestoreRoomDoc;
    if (room.phase === 'ENDED' || room.phase === 'SHOWCASE') {
      return {
        code: cleanCode,
        exists: false,
        maxPlayers: MAX_PLAYERS_PER_ROOM,
        error: 'ห้องแข่งขันนี้จบเกมแล้ว กรุณาขอรหัสห้องใหม่จาก Moderator',
      };
    }

    const isFull = (room.totalPlayers ?? 0) >= MAX_PLAYERS_PER_ROOM;
    return {
      code: room.code,
      exists: true,
      hostUid: room.hostUid,
      quizTitle: room.quizTitle,
      mode: room.mode === 'team' ? 'team' : 'single',
      totalPlayers: room.totalPlayers,
      maxPlayers: MAX_PLAYERS_PER_ROOM,
      isFull,
      phase: room.phase,
      error: isFull ? `ห้องเต็มแล้ว (รองรับสูงสุด ${MAX_PLAYERS_PER_ROOM} คน)` : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, roomPath);
  }
}

export async function checkPlayerReconnectStatus(
  codeInput: string,
  playerUid: string
): Promise<{
  canReconnect: boolean;
  room?: FirestoreRoomDoc;
  player?: FirestorePlayerDoc;
  submittedChoice?: AnswerIndex | null;
}> {
  const cleanCode = codeInput.trim();
  if (!isValidRoomCode(cleanCode) || !isValidFirebaseId(playerUid)) {
    return { canReconnect: false };
  }

  try {
    const [roomSnap, playerSnap] = await Promise.all([
      getDoc(doc(db, 'rooms', cleanCode)),
      getDoc(doc(db, 'rooms', cleanCode, 'players', playerUid)),
    ]);

    if (!roomSnap.exists() || !playerSnap.exists()) {
      return { canReconnect: false };
    }

    const room = roomSnap.data() as FirestoreRoomDoc;
    const player = playerSnap.data() as FirestorePlayerDoc;
    let submittedChoice: AnswerIndex | null = null;

    if (room.phase === 'QUESTION' && room.currentQuestionIndex >= 0) {
      try {
        const answerId = `${room.currentQuestionIndex}_${playerUid}`;
        const ansSnap = await getDoc(doc(db, 'rooms', cleanCode, 'answers', answerId));
        if (ansSnap.exists()) {
          const choice = (ansSnap.data() as FirestoreAnswerDoc).choice;
          if (choice === 0 || choice === 1 || choice === 2 || choice === 3) {
            submittedChoice = choice;
          }
        }
      } catch {
        // ignore non-fatal answer lookup error during reconnect
      }
    }

    return {
      canReconnect: true,
      room,
      player,
      submittedChoice,
    };
  } catch {
    return { canReconnect: false };
  }
}

export async function deleteFirebaseRoom(
  code: string,
  hostUid: string
): Promise<void> {
  if (!isValidRoomCode(code) || !isValidFirebaseId(hostUid)) return;
  try {
    const roomRef = doc(db, 'rooms', code);
    const roomSnap = await getDoc(roomRef);
    if (!roomSnap.exists()) return;
    const roomData = roomSnap.data() as FirestoreRoomDoc;
    if (roomData.hostUid !== hostUid) return;

    const [playersSnap, answersSnap, hostDataSnap, reactionsSnap] = await Promise.all([
      getDocs(query(collection(db, 'rooms', code, 'players'), where('hostUid', '==', hostUid))),
      getDocs(query(collection(db, 'rooms', code, 'answers'), where('hostUid', '==', hostUid))),
      getDocs(query(collection(db, 'rooms', code, 'hostData'), where('hostUid', '==', hostUid))),
      getDocs(query(collection(db, 'rooms', code, 'reactions'), where('hostUid', '==', hostUid))),
    ]);

    const childRefs = [
      ...playersSnap.docs.map((d) => d.ref),
      ...answersSnap.docs.map((d) => d.ref),
      ...hostDataSnap.docs.map((d) => d.ref),
      ...reactionsSnap.docs.map((d) => d.ref),
    ];

    const CHUNK_SIZE = 400;
    for (let i = 0; i < childRefs.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      for (const ref of childRefs.slice(i, i + CHUNK_SIZE)) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    await deleteDoc(roomRef);
  } catch (error) {
    const errCode = (error as { code?: string })?.code;
    if (errCode === 'not-found' || errCode === 'permission-denied') {
      return;
    }
    console.warn(`Failed to delete room ${code}:`, error);
  }
}

export async function cleanupStaleHostRooms(
  hostUid: string,
  options?: {
    excludeCodes?: string[];
    endedMaxAgeMs?: number;
    staleMaxAgeMs?: number;
    maxDeleteCount?: number;
    nowMs?: number;
  }
): Promise<number> {
  if (!isValidFirebaseId(hostUid)) return 0;
  const exclude = new Set(options?.excludeCodes ?? []);
  const endedMaxAgeMs = options?.endedMaxAgeMs ?? 2 * 60 * 60 * 1000;
  const staleMaxAgeMs = options?.staleMaxAgeMs ?? 4 * 60 * 60 * 1000;
  const maxDeleteCount = options?.maxDeleteCount ?? 5;
  const nowMs = options?.nowMs ?? Date.now();

  try {
    const snap = await getDocs(
      query(collection(db, 'rooms'), where('hostUid', '==', hostUid), limit(25))
    );
    let deleted = 0;
    for (const d of snap.docs) {
      if (deleted >= maxDeleteCount) break;
      const room = d.data() as FirestoreRoomDoc;
      if (!isValidRoomCode(room.code) || exclude.has(room.code)) continue;

      const updatedMs =
        room.updatedAt?.toMillis?.() ?? room.createdAt?.toMillis?.() ?? null;
      if (updatedMs === null) continue;

      const ageMs = nowMs - updatedMs;
      const thresholdMs =
        room.phase === 'ENDED' || room.phase === 'SHOWCASE'
          ? endedMaxAgeMs
          : staleMaxAgeMs;

      if (ageMs >= thresholdMs) {
        await deleteFirebaseRoom(room.code, hostUid);
        deleted += 1;
      }
    }
    return deleted;
  } catch {
    return 0;
  }
}

export async function hostKickFirebasePlayer(params: {
  code: string;
  playerId: string;
  players: FirestorePlayerDoc[];
  answeredCount?: number;
  answerCounts?: [number, number, number, number];
}): Promise<void> {
  const { code, playerId, players } = params;
  const remaining = players.filter((p) => p.id !== playerId);
  const ranked = rankPlayers(normalizePlayersForRoom(remaining));
  const batch = writeBatch(db);
  batch.delete(doc(db, 'rooms', code, 'players', playerId));
  batch.update(doc(db, 'rooms', code), {
    totalPlayers: Math.min(MAX_PLAYERS_PER_ROOM, ranked.length),
    leaderboard: ranked.slice(0, MAX_PLAYERS_PER_ROOM),
    ...(params.answeredCount !== undefined ? { answeredCount: params.answeredCount } : {}),
    ...(params.answerCounts ? { answerCounts: params.answerCounts } : {}),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    if (isRecoverableMissingDocBatchError(error)) {
      try {
        const playerSnap = await getDocFresh(doc(db, 'rooms', code, 'players', playerId));
        if (!playerSnap.exists()) {
          await updateDoc(doc(db, 'rooms', code), {
            totalPlayers: Math.min(MAX_PLAYERS_PER_ROOM, ranked.length),
            leaderboard: ranked.slice(0, MAX_PLAYERS_PER_ROOM),
            ...(params.answeredCount !== undefined ? { answeredCount: params.answeredCount } : {}),
            ...(params.answerCounts ? { answerCounts: params.answerCounts } : {}),
            updatedAt: serverTimestamp(),
          });
          return;
        }
      } catch (retryError) {
        handleFirestoreError(retryError, OperationType.DELETE, `rooms/${code}/players/${playerId}`);
      }
    }
    handleFirestoreError(error, OperationType.DELETE, `rooms/${code}/players/${playerId}`);
  }
}

export async function hostPruneDisconnectedPlayers(params: {
  code: string;
  playerIds: string[];
  players: FirestorePlayerDoc[];
  answers?: FirestoreAnswerDoc[];
  currentQuestionIndex?: number;
  phase?: RoomPhase;
}): Promise<void> {
  if (params.phase === 'ENDED' || params.phase === 'SHOWCASE') return;
  const uniqueIds = Array.from(new Set(params.playerIds)).filter((id) =>
    isValidFirebaseId(id)
  );
  if (uniqueIds.length === 0) return;

  const removeSet = new Set(uniqueIds);
  const remaining = params.players.filter((p) => !removeSet.has(p.id));
  const ranked = rankPlayers(normalizePlayersForRoom(remaining));

  const buildRoomPatch = () => {
    const roomPatch: Record<string, unknown> = {
      totalPlayers: Math.min(MAX_PLAYERS_PER_ROOM, ranked.length),
      leaderboard: ranked.slice(0, MAX_PLAYERS_PER_ROOM),
      updatedAt: serverTimestamp(),
    };

    if (
      params.phase === 'QUESTION' &&
      params.answers &&
      typeof params.currentQuestionIndex === 'number' &&
      params.currentQuestionIndex >= 0
    ) {
      const qStats = computeRemainingQuestionStats(
        remaining,
        params.answers,
        params.currentQuestionIndex
      );
      roomPatch.answeredCount = qStats.answeredCount;
      roomPatch.answerCounts = qStats.answerCounts;
    }
    return roomPatch;
  };

  const commitPrune = async (targetDeleteIds: string[]) => {
    const roomPatch = buildRoomPatch();
    const batch = writeBatch(db);
    for (const playerId of targetDeleteIds) {
      batch.delete(doc(db, 'rooms', params.code, 'players', playerId));
    }
    batch.update(doc(db, 'rooms', params.code), roomPatch);
    await batch.commit();
  };

  try {
    await commitPrune(uniqueIds);
  } catch (error) {
    if (isRecoverableMissingDocBatchError(error)) {
      try {
        const checks = await Promise.all(
          uniqueIds.map(async (id) => {
            try {
              const snap = await getDocFresh(doc(db, 'rooms', params.code, 'players', id));
              return snap.exists() ? id : null;
            } catch {
              return null;
            }
          })
        );
        const existingDeleteIds = checks.filter((id): id is string => id !== null);
        if (existingDeleteIds.length < uniqueIds.length) {
          await commitPrune(existingDeleteIds);
          return;
        }
      } catch (retryError) {
        handleFirestoreError(retryError, OperationType.DELETE, `rooms/${params.code}/players`);
      }
    }
    handleFirestoreError(error, OperationType.DELETE, `rooms/${params.code}/players`);
  }
}

export async function joinFirebaseRoom(params: {
  code: string;
  hostUid: string;
  uid: string;
  name: string;
  avatarId: AvatarId;
  poseId?: string;
}): Promise<void> {
  const cleanName = sanitizePlayerName(params.name).slice(0, MAX_PLAYER_NAME_LEN);
  if (!cleanName) {
    throw new Error('กรุณากรอกชื่อผู้เล่นก่อนเข้าห้อง');
  }

  const safePoseId = isValidPoseForAvatar(params.avatarId, params.poseId)
    ? String(params.poseId)
    : DEFAULT_POSE_ID;
  const playerPath = `rooms/${params.code}/players/${params.uid}`;
  const playerRef = doc(db, 'rooms', params.code, 'players', params.uid);

  try {
    const [existingSnap, roomSnap] = await Promise.all([
      getDoc(playerRef),
      getDoc(doc(db, 'rooms', params.code)),
    ]);
    const roomData = roomSnap.exists() ? (roomSnap.data() as FirestoreRoomDoc) : null;
    const isTeamMode = roomData?.mode === 'team';

    serverClock.beginWrite('player');
    if (existingSnap.exists()) {
      const existingData = existingSnap.data() as FirestorePlayerDoc;
      await updateDoc(playerRef, {
        name: cleanName,
        avatarId: params.avatarId,
        poseId: safePoseId,
        connected: true,
        updatedAt: serverTimestamp(),
      });
      if (isTeamMode && roomData?.phase === 'LOBBY' && !isValidTeamId(existingData.team)) {
        const assignedTeam = pickBalancedTeam(roomData.leaderboard ?? []);
        await updateDoc(playerRef, {
          team: assignedTeam,
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      const assignedTeam = isTeamMode
        ? pickBalancedTeam(roomData?.leaderboard ?? [])
        : undefined;
      await setDoc(playerRef, {
        id: params.uid,
        uid: params.uid,
        roomCode: params.code,
        hostUid: params.hostUid,
        name: cleanName,
        ...(assignedTeam ? { team: assignedTeam } : {}),
        avatarId: params.avatarId,
        poseId: safePoseId,
        score: 0,
        streak: 0,
        bestStreak: 0,
        correctCount: 0,
        answeredCount: 0,
        lastPoints: 0,
        lastCorrect: null,
        lastChoice: null,
        rank: 1,
        connected: true,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    serverClock.finishWrite('player');
    if (!serverClock.hasCalibrated()) {
      try {
        const committedPlayer = await getDocFromServer(playerRef);
        if (committedPlayer.exists()) {
          const updatedTs = (committedPlayer.data() as FirestorePlayerDoc).updatedAt;
          serverClock.recordConfirmedTimestamp('player', updatedTs?.toMillis() ?? null, {
            fromCache: false,
            hasPendingWrites: false,
          });
        }
      } catch {
        // Non-fatal: subscribePlayerRoom & heartbeats will calibrate on confirmation
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, playerPath);
  }
}

export async function updateFirebasePlayerPose(params: {
  code: string;
  uid: string;
  avatarId: AvatarId;
  poseId: string;
}): Promise<void> {
  const safePoseId = isValidPoseForAvatar(params.avatarId, params.poseId)
    ? params.poseId
    : DEFAULT_POSE_ID;
  const playerPath = `rooms/${params.code}/players/${params.uid}`;
  try {
    serverClock.beginWrite('player');
    await updateDoc(doc(db, 'rooms', params.code, 'players', params.uid), {
      poseId: safePoseId,
      updatedAt: serverTimestamp(),
    });
    serverClock.finishWrite('player');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, playerPath);
  }
}

export async function updateFirebasePlayerTeam(params: {
  code: string;
  uid: string;
  team: TeamId;
}): Promise<void> {
  if (!isValidTeamId(params.team)) return;
  const playerPath = `rooms/${params.code}/players/${params.uid}`;
  try {
    serverClock.beginWrite('player');
    await updateDoc(doc(db, 'rooms', params.code, 'players', params.uid), {
      team: params.team,
      updatedAt: serverTimestamp(),
    });
    serverClock.finishWrite('player');
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, playerPath);
  }
}

export async function updateFirebasePlayerProfile(params: {
  code: string;
  uid: string;
  name: string;
  avatarId: AvatarId;
  poseId?: string;
}): Promise<{ name: string; avatarId: AvatarId; poseId: string }> {
  const cleanName = sanitizePlayerName(params.name).slice(0, MAX_PLAYER_NAME_LEN);
  if (!cleanName) {
    throw new Error('กรุณากรอกชื่อผู้เล่น');
  }
  const safePoseId = isValidPoseForAvatar(params.avatarId, params.poseId)
    ? String(params.poseId)
    : DEFAULT_POSE_ID;
  const playerPath = `rooms/${params.code}/players/${params.uid}`;
  try {
    serverClock.beginWrite('player');
    await updateDoc(doc(db, 'rooms', params.code, 'players', params.uid), {
      name: cleanName,
      avatarId: params.avatarId,
      poseId: safePoseId,
      updatedAt: serverTimestamp(),
    });
    serverClock.finishWrite('player');
    return {
      name: cleanName,
      avatarId: params.avatarId,
      poseId: safePoseId,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, playerPath);
  }
}

export async function sendPlayerReaction(params: {
  code: string;
  hostUid: string;
  playerUid: string;
  playerName: string;
  emoji: ReactionEmoji;
  seq: number;
}): Promise<void> {
  if (!isValidRoomCode(params.code) || !isValidFirebaseId(params.playerUid)) return;
  if (!isValidReactionEmoji(params.emoji)) return;
  const cleanName =
    sanitizePlayerName(params.playerName).slice(0, MAX_PLAYER_NAME_LEN) || 'ผู้เล่น';
  const safeSeq = Math.max(1, Math.min(MAX_REACTION_SEQ, Math.round(params.seq)));
  const reactionPath = `rooms/${params.code}/reactions/${params.playerUid}`;
  try {
    await setDoc(doc(db, 'rooms', params.code, 'reactions', params.playerUid), {
      id: params.playerUid,
      roomCode: params.code,
      hostUid: params.hostUid,
      playerUid: params.playerUid,
      playerName: cleanName,
      emoji: params.emoji,
      seq: safeSeq,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const errCode = (error as { code?: string })?.code;
    if (errCode === 'permission-denied' || errCode === 'not-found') {
      return;
    }
    console.warn('Failed to send reaction:', reactionPath, error);
  }
}

export function subscribeRoomReactions(
  code: string,
  hostUid: string,
  onReactions: (reactions: RoomReaction[]) => void
): () => void {
  const seenSeqByPlayer = new Map<string, number>();
  let initialized = false;

  const q = query(
    collection(db, 'rooms', code, 'reactions'),
    where('hostUid', '==', hostUid),
    limit(100)
  );

  return onSnapshot(
    q,
    (snap) => {
      if (!initialized) {
        for (const d of snap.docs) {
          const data = d.data() as { playerUid?: string; seq?: number };
          if (data.playerUid && typeof data.seq === 'number') {
            seenSeqByPlayer.set(data.playerUid, data.seq);
          }
        }
        initialized = true;
        return;
      }

      const fresh: RoomReaction[] = [];
      for (const change of snap.docChanges()) {
        if (change.type !== 'added' && change.type !== 'modified') continue;
        const data = change.doc.data() as {
          id: string;
          roomCode: string;
          hostUid: string;
          playerUid: string;
          playerName: string;
          emoji: ReactionEmoji;
          seq: number;
          updatedAt?: Timestamp | null;
        };
        if (!isValidReactionEmoji(data.emoji)) continue;
        const prevSeq = seenSeqByPlayer.get(data.playerUid);
        if (prevSeq === data.seq) continue;
        seenSeqByPlayer.set(data.playerUid, data.seq);
        fresh.push({
          id: data.id,
          roomCode: data.roomCode,
          hostUid: data.hostUid,
          playerUid: data.playerUid,
          playerName: data.playerName,
          emoji: data.emoji,
          seq: data.seq,
          updatedAtMs: data.updatedAt?.toMillis?.() ?? Date.now(),
        });
      }

      if (fresh.length > 0) {
        onReactions(fresh);
      }
    },
    (error) => {
      console.warn('Room reactions subscription error:', error);
    }
  );
}

export async function sendPlayerHeartbeat(params: {
  code: string;
  uid: string;
}): Promise<void> {
  if (!isValidRoomCode(params.code) || !isValidFirebaseId(params.uid)) return;
  try {
    serverClock.beginWrite('player');
    await updateDoc(doc(db, 'rooms', params.code, 'players', params.uid), {
      connected: true,
      updatedAt: serverTimestamp(),
    });
    serverClock.finishWrite('player');
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'not-found' || code === 'permission-denied') {
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, `rooms/${params.code}/players/${params.uid}`);
  }
}

export function sendPlayerDisconnectKeepalive(params: {
  code: string;
  uid: string;
}): void {
  if (!isValidRoomCode(params.code) || !isValidFirebaseId(params.uid)) return;
  if (typeof fetch !== 'function') return;

  const { projectId, apiKey, databaseId } = firebaseRuntimeConfig;
  if (!projectId || !apiKey) return;

  const docName = `projects/${projectId}/databases/${databaseId}/documents/rooms/${params.code}/players/${params.uid}`;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents:commit?key=${encodeURIComponent(
    apiKey
  )}`;

  void fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: docName,
            fields: {
              connected: { booleanValue: false },
            },
          },
          updateMask: {
            fieldPaths: ['connected'],
          },
          updateTransforms: [
            {
              fieldPath: 'updatedAt',
              setToServerValue: 'REQUEST_TIME',
            },
          ],
        },
      ],
    }),
  }).catch(() => undefined);
}

export async function markPlayerDisconnected(params: {
  code: string;
  uid: string;
  useKeepalive?: boolean;
}): Promise<void> {
  if (!isValidRoomCode(params.code) || !isValidFirebaseId(params.uid)) return;
  if (params.useKeepalive) {
    sendPlayerDisconnectKeepalive({ code: params.code, uid: params.uid });
  }
  try {
    await updateDoc(doc(db, 'rooms', params.code, 'players', params.uid), {
      connected: false,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'not-found' || code === 'permission-denied') {
      return;
    }
    // Non-fatal during page unload / network loss
  }
}

export async function submitFirebaseAnswer(params: {
  code: string;
  hostUid: string;
  playerUid: string;
  questionIndex: number;
  choice: AnswerIndex;
}): Promise<void> {
  const answerId = `${params.questionIndex}_${params.playerUid}`;
  const answerPath = `rooms/${params.code}/answers/${answerId}`;

  try {
    await setDoc(doc(db, 'rooms', params.code, 'answers', answerId), {
      id: answerId,
      roomCode: params.code,
      hostUid: params.hostUid,
      playerUid: params.playerUid,
      questionIndex: params.questionIndex,
      choice: params.choice,
      submittedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, answerPath);
  }
}

export function subscribePlayerRoom(
  code: string,
  playerUid: string,
  callbacks: {
    onRoom: (room: FirestoreRoomDoc) => void;
    onPlayerSelf: (player: FirestorePlayerDoc | null) => void;
    onMissing?: () => void;
  }
): () => void {
  const roomPath = `rooms/${code}`;
  const playerPath = `rooms/${code}/players/${playerUid}`;

  const unsubRoom = onSnapshot(
    doc(db, 'rooms', code),
    (snap) => {
      if (!snap.exists()) {
        callbacks.onMissing?.();
        return;
      }
      callbacks.onRoom(snap.data() as FirestoreRoomDoc);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, roomPath);
    }
  );

  const unsubPlayer = onSnapshot(
    doc(db, 'rooms', code, 'players', playerUid),
    (snap) => {
      if (snap.exists()) {
        const playerData = snap.data() as FirestorePlayerDoc;
        serverClock.recordConfirmedTimestamp(
          'player',
          playerData.updatedAt?.toMillis() ?? null,
          {
            fromCache: snap.metadata.fromCache,
            hasPendingWrites: snap.metadata.hasPendingWrites,
          }
        );
        callbacks.onPlayerSelf(playerData);
      } else {
        callbacks.onPlayerSelf(null);
      }
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, playerPath);
    }
  );

  return () => {
    unsubRoom();
    unsubPlayer();
  };
}

// ===========================================================================
// MATCH HISTORY (/users/{uid}/matchHistory/{historyId})
// ===========================================================================
export async function saveMatchHistoryForUser(
  uid: string,
  recordInput: MatchHistoryRecord
): Promise<MatchHistoryRecord> {
  const clean = sanitizeMatchHistoryRecord({ ...recordInput, ownerUid: uid });
  const path = `users/${uid}/matchHistory/${clean.id}`;
  const ref = doc(db, 'users', uid, 'matchHistory', clean.id);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      return clean;
    }
    await setDoc(ref, {
      ...clean,
      createdAt: serverTimestamp(),
    });
    return clean;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function loadMatchHistoryForUser(
  uid: string
): Promise<MatchHistoryRecord[]> {
  const path = `users/${uid}/matchHistory`;
  try {
    const q = query(
      collection(db, 'users', uid, 'matchHistory'),
      where('ownerUid', '==', uid),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as MatchHistoryRecord;
        return sanitizeMatchHistoryRecord({ ...data, id: data.id || d.id, ownerUid: uid });
      })
      .sort((a, b) => b.endedAtMs - a.endedAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteMatchHistoryForUser(
  uid: string,
  historyId: string
): Promise<void> {
  const path = `users/${uid}/matchHistory/${historyId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'matchHistory', historyId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

