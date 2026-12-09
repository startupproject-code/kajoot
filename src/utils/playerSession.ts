import { DEFAULT_POSE_ID, isValidPoseForAvatar } from '../shared/characterPoses';
import { MAX_PLAYER_NAME_LEN, sanitizePlayerName } from '../shared/firebaseValidation';
import { isValidRoomCode } from '../shared/quizLogic';
import { AnswerIndex, AvatarId, AVATARS } from '../shared/types';

export const PLAYER_SESSION_STORAGE_KEY = 'quizarena_player_session_v1';
export const PLAYER_SESSION_MAX_AGE_MS = 4 * 60 * 60 * 1000;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StoredPlayerSession {
  roomCode: string;
  hostUid: string;
  name: string;
  avatarId: AvatarId;
  poseId: string;
  submittedChoices: Record<string, AnswerIndex>;
  updatedAt: number;
}

const VALID_AVATAR_IDS = new Set<string>(AVATARS.map((a) => a.id));

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function normalizeAvatarId(value: unknown): AvatarId {
  if (typeof value === 'string' && VALID_AVATAR_IDS.has(value)) {
    return value as AvatarId;
  }
  return 'char_01';
}

function normalizeSubmittedChoices(
  raw: unknown
): Record<string, AnswerIndex> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<string, AnswerIndex> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (/^\d+$/.test(k) && (v === 0 || v === 1 || v === 2 || v === 3)) {
      result[k] = v;
    }
  }
  return result;
}

export function readPlayerSession(
  storage: StorageLike | null = getDefaultStorage(),
  nowMs: number = Date.now()
): StoredPlayerSession | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PLAYER_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPlayerSession>;
    if (!parsed || typeof parsed !== 'object') return null;

    const avatarId = normalizeAvatarId(parsed.avatarId);
    const poseId = isValidPoseForAvatar(avatarId, parsed.poseId)
      ? String(parsed.poseId)
      : DEFAULT_POSE_ID;
    const name = sanitizePlayerName(typeof parsed.name === 'string' ? parsed.name : '').slice(
      0,
      MAX_PLAYER_NAME_LEN
    );
    const updatedAt =
      typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
        ? parsed.updatedAt
        : 0;
    const isExpired = updatedAt <= 0 || nowMs - updatedAt > PLAYER_SESSION_MAX_AGE_MS;

    const roomCode =
      !isExpired && typeof parsed.roomCode === 'string' && isValidRoomCode(parsed.roomCode)
        ? parsed.roomCode
        : '';
    const hostUid =
      !isExpired && roomCode && typeof parsed.hostUid === 'string' ? parsed.hostUid : '';
    const submittedChoices =
      !isExpired && roomCode ? normalizeSubmittedChoices(parsed.submittedChoices) : {};

    return {
      roomCode,
      hostUid,
      name,
      avatarId,
      poseId,
      submittedChoices,
      updatedAt,
    };
  } catch {
    return null;
  }
}

export function savePlayerSession(
  input: {
    roomCode?: string;
    hostUid?: string;
    name: string;
    avatarId: AvatarId;
    poseId?: string;
    submittedChoices?: Record<string, AnswerIndex>;
  },
  storage: StorageLike | null = getDefaultStorage(),
  nowMs: number = Date.now()
): StoredPlayerSession | null {
  const prev = readPlayerSession(storage, nowMs);
  const avatarId = normalizeAvatarId(input.avatarId);
  const poseId = isValidPoseForAvatar(avatarId, input.poseId)
    ? String(input.poseId)
    : DEFAULT_POSE_ID;
  const name = sanitizePlayerName(input.name).slice(0, MAX_PLAYER_NAME_LEN);
  const roomCode =
    input.roomCode !== undefined
      ? isValidRoomCode(input.roomCode)
        ? input.roomCode
        : ''
      : prev?.roomCode ?? '';
  const hostUid =
    input.hostUid !== undefined
      ? roomCode
        ? input.hostUid
        : ''
      : roomCode
        ? prev?.hostUid ?? ''
        : '';
  const sameRoom = Boolean(roomCode) && prev?.roomCode === roomCode;
  const submittedChoices =
    input.submittedChoices !== undefined
      ? normalizeSubmittedChoices(input.submittedChoices)
      : sameRoom
        ? prev?.submittedChoices ?? {}
        : {};

  const next: StoredPlayerSession = {
    roomCode,
    hostUid,
    name,
    avatarId,
    poseId,
    submittedChoices,
    updatedAt: nowMs,
  };

  if (storage) {
    try {
      storage.setItem(PLAYER_SESSION_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

export function recordSubmittedChoiceInSession(
  roomCode: string,
  questionIndex: number,
  choice: AnswerIndex,
  storage: StorageLike | null = getDefaultStorage(),
  nowMs: number = Date.now()
): void {
  if (!isValidRoomCode(roomCode) || questionIndex < 0) return;
  const prev = readPlayerSession(storage, nowMs);
  if (!prev || prev.roomCode !== roomCode) return;

  savePlayerSession(
    {
      roomCode: prev.roomCode,
      hostUid: prev.hostUid,
      name: prev.name,
      avatarId: prev.avatarId,
      poseId: prev.poseId,
      submittedChoices: {
        ...prev.submittedChoices,
        [String(questionIndex)]: choice,
      },
    },
    storage,
    nowMs
  );
}

export function clearActiveRoomFromPlayerSession(
  storage: StorageLike | null = getDefaultStorage(),
  nowMs: number = Date.now()
): void {
  const prev = readPlayerSession(storage, nowMs);
  if (!prev) return;
  savePlayerSession(
    {
      roomCode: '',
      hostUid: '',
      name: prev.name,
      avatarId: prev.avatarId,
      poseId: prev.poseId,
      submittedChoices: {},
    },
    storage,
    nowMs
  );
}
