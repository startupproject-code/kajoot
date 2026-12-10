import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  Clock,
  Copy,
  Download,
  FileSpreadsheet,
  History,
  Image as ImageIcon,
  Layers,
  Loader2,
  LogIn,
  LogOut,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Save,
  Scale,
  Search,
  ShieldCheck,
  Sparkles,
  Swords,
  Trash2,
  Trophy,
  Upload,
  User,
  Users,
  UserX,
  Video as VideoIcon,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useFirebase } from '../firebase/FirebaseProvider';
import {
  cleanupStaleHostRooms,
  createFirebaseRoom,
  deleteFirebaseRoom,
  deleteMatchHistoryForUser,
  deleteQuizForUser,
  FirestoreAnswerDoc,
  FirestorePlayerDoc,
  FirestoreRoomDoc,
  getLastHostStartDiagnostic,
  getSyncedServerNowMs,
  hostAssignMissingTeamsInLobby,
  hostKickFirebasePlayer,
  hostPruneDisconnectedPlayers,
  hostRebalanceTeamsInLobby,
  hostRevealCurrentQuestion,
  hostSetPlayerTeamInLobby,
  hostStartOrAdvanceQuestion,
  hostSwitchLobbyMode,
  hostTransitionPhase,
  hostUpdateLobbyQuiz,
  hostUpdateLobbyTeamSettings,
  loadAllSavedQuizzes,
  loadMatchHistoryForUser,
  roomDocToPublicState,
  saveMatchHistoryForUser,
  saveQuizForUser,
  subscribeHostRoom,
  subscribeRoomReactions,
  syncHostRoomStats,
} from '../firebase/firebaseQuizService';
import { DEFAULT_QUIZ, SAMPLE_CSV_TEMPLATE } from '../shared/defaultQuiz';
import { sanitizeTeamNames } from '../shared/firebaseValidation';
import {
  computeMissingTeamAssignments,
  computeTeamRebalanceUpdates,
  computeTeamStandings,
  exportQuizToCsv,
  exportResultsToCsv,
  parseQuizCsv,
  rankPlayers,
  resolveTeamNames,
  resolveTeamScoringMethod,
} from '../shared/quizLogic';
import {
  AnswerIndex,
  DEFAULT_TEAM_NAMES,
  MatchHistoryRecord,
  MAX_PLAYERS_PER_ROOM,
  MAX_TEAM_NAME_LEN,
  QuizQuestion,
  QuizSet,
  RoomMode,
  TeamNames,
  TeamScoringMethod,
} from '../shared/types';
import {
  appendFloatingReactions,
  buildMatchHistoryRecord,
  filterLobbyPlayers,
  FloatingReactionBubble,
  FLOATING_REACTION_TTL_MS,
} from '../utils/lobbyTools';
import {
  compressImageFileToDataUrl,
  estimateQuizPayloadBytes,
  MAX_FIRESTORE_QUIZ_BYTES,
} from '../utils/mediaUpload';
import {
  MODERATOR_PRUNE_SWEEP_INTERVAL_MS,
  MODERATOR_SLEEP_GAP_THRESHOLD_MS,
  PlayerPresenceTracker,
  computeRemainingQuestionStats,
} from '../utils/playerPresenceLogic';
import { computeNextCountdownTickDelayMs } from '../utils/questionTimerSync';
import { soundFx } from '../utils/soundFx';
import { ANSWER_STYLES, AnswerShapeIcon } from './AnswerBadge';
import { AwardShowcaseStage } from './AwardShowcaseStage';
import { CountdownClock } from './CountdownClock';
import { CuteAvatar } from './CuteAvatar';
import { LeaderboardStage } from './LeaderboardStage';
import { LobbyPoseStage } from './LobbyPoseStage';
import { MatchHistoryModal } from './MatchHistoryModal';
import { MediaStage } from './MediaStage';
import { PodiumStage } from './PodiumStage';
import { ReactionFloatingStage } from './ReactionOverlay';
import { TeamBadge, TeamBattleBoard } from './TeamBattleBoard';

interface ModeratorViewProps {
  onBackHome: () => void;
}

const LOCAL_QUIZZES_KEY = 'quizarena_moderator_quizzes_v1';

const COVER_GRADIENTS = [
  'from-indigo-600 via-violet-600 to-purple-700',
  'from-emerald-600 via-teal-600 to-cyan-700',
  'from-amber-500 via-orange-600 to-rose-600',
  'from-sky-600 via-blue-600 to-indigo-700',
  'from-fuchsia-600 via-pink-600 to-rose-700',
];

function cloneDefaultQuiz(): QuizSet {
  return {
    ...DEFAULT_QUIZ,
    questions: DEFAULT_QUIZ.questions.map((q) => ({
      ...q,
      options: [...q.options] as [string, string, string, string],
    })),
  };
}

function loadLocalQuizzes(): QuizSet[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_QUIZZES_KEY);
    if (!raw) return [cloneDefaultQuiz()];
    const parsed = JSON.parse(raw) as QuizSet[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((q) => q && Array.isArray(q.questions) && q.questions.length > 0);
    }
  } catch {
    // ignore invalid local cache
  }
  return [cloneDefaultQuiz()];
}

function createBlankQuestion(index: number): QuizQuestion {
  return {
    id: `q_${Date.now().toString(36)}_${index}`,
    text: '',
    options: ['', '', '', ''],
    correctIndex: 0,
    timeLimitSec: 20,
  };
}

function createBlankQuizSet(count: number): QuizSet {
  const uidPart = Date.now().toString(36);
  return {
    id: `quiz_${uidPart}`,
    title: `ชุดคำถามใหม่ #${count + 1}`,
    description: 'คำถามความรู้ทั่วไปสำหรับแข่งขันแบบเรียลไทม์',
    questions: [
      {
        id: `q_${uidPart}_1`,
        text: 'คำถามข้อที่ 1',
        options: ['ตัวเลือก A', 'ตัวเลือก B', 'ตัวเลือก C', 'ตัวเลือก D'],
        correctIndex: 0,
        timeLimitSec: 20,
      },
    ],
  };
}

function downloadTextFile(filename: string, content: string, mime = 'text/csv;charset=utf-8;') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const ModeratorView: React.FC<ModeratorViewProps> = ({ onBackHome }) => {
  const {
    user,
    authReady,
    signingIn,
    authError,
    sessionExpiredNotice,
    signInWithGoogle,
    signOutUser,
    clearAuthError,
  } = useFirebase();

  const [quizSets, setQuizSets] = useState<QuizSet[]>(() => loadLocalQuizzes());
  const [activeQuizId, setActiveQuizId] = useState<string>(() => loadLocalQuizzes()[0]?.id || DEFAULT_QUIZ.id);
  const [panelMode, setPanelMode] = useState<'LIBRARY' | 'EDITOR'>('LIBRARY');

  const [selectedIdx, setSelectedIdx] = useState(0);
  const [csvNotice, setCsvNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState<'image' | 'video' | 'cover' | null>(null);
  const [savingQuiz, setSavingQuiz] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: 'quiz'; quizId: string; title: string; questionCount: number }
    | { kind: 'question'; index: number; text: string }
    | null
  >(null);

  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(null);
  const [activeLiveQuiz, setActiveLiveQuiz] = useState<QuizSet | null>(null);
  const [roomDoc, setRoomDoc] = useState<FirestoreRoomDoc | null>(null);
  const [playersDocs, setPlayersDocs] = useState<FirestorePlayerDoc[]>([]);
  const [answersDocs, setAnswersDocs] = useState<FirestoreAnswerDoc[]>([]);
  const [nowMs, setNowMs] = useState(() => getSyncedServerNowMs());

  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [muted, setMuted] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [launchingRoom, setLaunchingRoom] = useState(false);
  const [selectedRoomMode, setSelectedRoomMode] = useState<RoomMode>('single');
  const [selectedTeamScoringMethod, setSelectedTeamScoringMethod] =
    useState<TeamScoringMethod>('total');
  const [selectedTeamNames, setSelectedTeamNames] = useState<TeamNames>(() => ({
    ...DEFAULT_TEAM_NAMES,
  }));
  const [draftRedTeamName, setDraftRedTeamName] = useState(DEFAULT_TEAM_NAMES.red);
  const [draftBlueTeamName, setDraftBlueTeamName] = useState(DEFAULT_TEAM_NAMES.blue);
  const [savingTeamSettings, setSavingTeamSettings] = useState(false);
  const [teamArrangeMode, setTeamArrangeMode] = useState<'manual' | 'equalization'>('manual');
  const [kickingPlayerId, setKickingPlayerId] = useState<string | null>(null);
  const [swappingPlayerId, setSwappingPlayerId] = useState<string | null>(null);
  const [equalizingTeams, setEqualizingTeams] = useState(false);
  const [changingLobbyQuiz, setChangingLobbyQuiz] = useState(false);
  const [switchingLobbyMode, setSwitchingLobbyMode] = useState(false);
  const [startingGame, setStartingGame] = useState(false);
  const [lobbyPlayerSearch, setLobbyPlayerSearch] = useState('');
  const [liveReactions, setLiveReactions] = useState<FloatingReactionBubble[]>([]);
  const [matchHistory, setMatchHistory] = useState<MatchHistoryRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [fireworksBurstKey, setFireworksBurstKey] = useState(0);

  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const editingRedTeamRef = useRef(false);
  const editingBlueTeamRef = useRef(false);
  const lastSoundSecRef = useRef<number | null>(null);
  const lastPhaseRef = useRef<string | null>(null);
  const loadedSavedForUidRef = useRef<string | null>(null);
  const savedCurrentRoomHistoryRef = useRef(false);
  const revealingQuestionRef = useRef<number | null>(null);
  const rebalancingTeamsRef = useRef(false);
  const startingGameRef = useRef(false);
  const presenceTrackerRef = useRef<PlayerPresenceTracker>(new PlayerPresenceTracker());
  const pendingCarriedPlayerIdsRef = useRef<string[]>([]);
  const pruningIdsRef = useRef<Set<string>>(new Set());
  const lastHostBatchWriteAtRef = useRef<number>(0);
  const lastSweepTickAtRef = useRef<number>(Date.now());
  const latestPresenceContextRef = useRef<{
    code: string | null;
    roomDoc: FirestoreRoomDoc | null;
    playersDocs: FirestorePlayerDoc[];
    answersDocs: FirestoreAnswerDoc[];
  }>({
    code: null,
    roomDoc: null,
    playersDocs: [],
    answersDocs: [],
  });

  latestPresenceContextRef.current = {
    code: activeRoomCode,
    roomDoc,
    playersDocs,
    answersDocs,
  };

  const quiz = useMemo(
    () => quizSets.find((q) => q.id === activeQuizId) ?? quizSets[0] ?? cloneDefaultQuiz(),
    [quizSets, activeQuizId]
  );

  // Save quiz sets to localStorage on change
  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_QUIZZES_KEY, JSON.stringify(quizSets));
    } catch {
      // ignore storage quota errors
    }
  }, [quizSets]);

  // Reset sensitive moderator live state if signed out or auto-logged out after 60 min
  useEffect(() => {
    if (!authReady || user) return;
    loadedSavedForUidRef.current = null;
    savedCurrentRoomHistoryRef.current = false;
    setActiveRoomCode(null);
    setRoomDoc(null);
    setActiveLiveQuiz(null);
    setPlayersDocs([]);
    setAnswersDocs([]);
    setLiveReactions([]);
    setMatchHistory([]);
    setHistoryModalOpen(false);
    setPendingDelete(null);
  }, [authReady, user]);

  // Load Moderator's saved quizzes and match history from Firestore once authenticated
  useEffect(() => {
    if (!authReady || !user) return;
    if (loadedSavedForUidRef.current === user.uid) return;
    loadedSavedForUidRef.current = user.uid;

    void cleanupStaleHostRooms(user.uid);

    void loadAllSavedQuizzes(user.uid)
      .then((savedList) => {
        if (savedList.length === 0) return;
        setQuizSets((prev) => {
          const merged = new Map<string, QuizSet>();
          for (const q of prev) merged.set(q.id, q);
          for (const q of savedList) merged.set(q.id, q);
          return Array.from(merged.values());
        });
      })
      .catch((err) => {
        console.error('Failed to load saved quizzes:', err);
      });

    setLoadingHistory(true);
    void loadMatchHistoryForUser(user.uid)
      .then((records) => {
        setMatchHistory(records);
      })
      .catch((err) => {
        console.error('Failed to load match history:', err);
      })
      .finally(() => {
        setLoadingHistory(false);
      });
  }, [authReady, user]);

  // Subscribe to Firestore Room, Players, Answers, and Reactions when room is active & user is authenticated
  useEffect(() => {
    if (!authReady || !user || !activeRoomCode) return;
    const unsubRoom = subscribeHostRoom(activeRoomCode, user.uid, {
      onRoom: (nextRoom) => setRoomDoc(nextRoom),
      onPlayers: (nextPlayers) => setPlayersDocs(nextPlayers),
      onAnswers: (nextAnswers) => setAnswersDocs(nextAnswers),
    });
    const unsubReactions = subscribeRoomReactions(
      activeRoomCode,
      user.uid,
      (incomingReactions) => {
        setLiveReactions((prev) =>
          appendFloatingReactions(prev, incomingReactions, Date.now())
        );
      }
    );
    return () => {
      unsubRoom();
      unsubReactions();
    };
  }, [authReady, user, activeRoomCode]);

  // Automatically expire stale floating reaction bubbles
  useEffect(() => {
    if (liveReactions.length === 0) return;
    const timer = window.setTimeout(() => {
      setLiveReactions((prev) => appendFloatingReactions(prev, [], Date.now()));
    }, FLOATING_REACTION_TTL_MS + 100);
    return () => window.clearTimeout(timer);
  }, [liveReactions]);

  // Server-synced boundary-aligned countdown clock for QUESTION phase
  useEffect(() => {
    if (!roomDoc || roomDoc.phase !== 'QUESTION' || !roomDoc.questionEndsAt) return;
    let cancelled = false;
    let timeoutId: number | null = null;
    const endsAt = roomDoc.questionEndsAt;
    const timeLimitSec = roomDoc.currentQuestion?.timeLimitSec ?? 180;

    const scheduleNextTick = () => {
      if (cancelled) return;
      const syncedNow = getSyncedServerNowMs();
      setNowMs(syncedNow);
      const delayMs = computeNextCountdownTickDelayMs(endsAt, syncedNow, timeLimitSec);
      if (delayMs === null) return;
      timeoutId = window.setTimeout(scheduleNextTick, delayMs);
    };

    scheduleNextTick();
    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    };
  }, [
    roomDoc?.phase,
    roomDoc?.currentQuestionIndex,
    roomDoc?.questionEndsAt,
    roomDoc?.currentQuestion?.timeLimitSec,
  ]);

  const roomState = useMemo(() => {
    if (!roomDoc) return null;
    if (roomDoc.phase === 'LOBBY') {
      const liveRanked = rankPlayers(playersDocs);
      return roomDocToPublicState(roomDoc, nowMs, liveRanked);
    }
    const base = roomDocToPublicState(roomDoc, nowMs);
    if (playersDocs.length > 0 || roomDoc.totalPlayers === 0) {
      return {
        ...base,
        totalPlayers: playersDocs.length,
      };
    }
    return base;
  }, [roomDoc, nowMs, playersDocs]);

  // Reset presence tracker and lobby filters when switching or closing room
  useEffect(() => {
    presenceTrackerRef.current.reset();
    if (pendingCarriedPlayerIdsRef.current.length > 0) {
      presenceTrackerRef.current.markCarriedOverPlayers(
        pendingCarriedPlayerIdsRef.current
      );
      pendingCarriedPlayerIdsRef.current = [];
    }
    pruningIdsRef.current.clear();
    savedCurrentRoomHistoryRef.current = false;
    startingGameRef.current = false;
    setStartingGame(false);
    setLobbyPlayerSearch('');
    setLiveReactions([]);
    lastSweepTickAtRef.current = Date.now();
  }, [activeRoomCode]);

  // Sync draft custom team names when switching rooms or receiving remote teamNames updates
  useEffect(() => {
    if (!activeRoomCode || !roomDoc) return;
    const resolved = resolveTeamNames(roomDoc.teamNames);
    if (!editingRedTeamRef.current) setDraftRedTeamName(resolved.red);
    if (!editingBlueTeamRef.current) setDraftBlueTeamName(resolved.blue);
  }, [activeRoomCode, roomDoc?.teamNames?.red, roomDoc?.teamNames?.blue]);

  // Auto-persist completed match summary into Firestore Match History when reaching ENDED
  useEffect(() => {
    if (
      !authReady ||
      !user ||
      !activeRoomCode ||
      !activeLiveQuiz ||
      !roomDoc ||
      roomDoc.phase !== 'ENDED'
    ) {
      return;
    }

    if (savedCurrentRoomHistoryRef.current) {
      return;
    }
    savedCurrentRoomHistoryRef.current = true;

    const roomCreatedSec = Math.floor(
      (roomDoc.createdAt?.toMillis?.() ?? Date.now()) / 1000
    );
    const historyKey = `match_${activeRoomCode}_${roomCreatedSec}`;

    const finalPlayers =
      playersDocs.length > 0 ? rankPlayers(playersDocs) : roomDoc.leaderboard ?? [];
    const record = buildMatchHistoryRecord({
      ownerUid: user.uid,
      roomCode: activeRoomCode,
      quiz: activeLiveQuiz,
      mode: roomDoc.mode === 'team' ? 'team' : 'single',
      teamScoringMethod: resolveTeamScoringMethod(roomDoc.teamScoringMethod),
      teamNames: roomDoc.teamNames,
      players: finalPlayers,
      endedAtMs: Date.now(),
      historyId: historyKey,
    });

    void saveMatchHistoryForUser(user.uid, record)
      .then((saved) => {
        setMatchHistory((prev) =>
          [saved, ...prev.filter((r) => r.id !== saved.id)]
            .sort((a, b) => b.endedAtMs - a.endedAtMs)
            .slice(0, 30)
        );
      })
      .catch((err) => {
        savedCurrentRoomHistoryRef.current = false;
        console.warn('Failed to persist match history:', err);
      });
  }, [authReady, user, activeRoomCode, activeLiveQuiz, roomDoc, playersDocs]);

  // Record observed player heartbeats & answers in Moderator presence tracker
  useEffect(() => {
    if (!activeRoomCode || !roomDoc || roomDoc.phase === 'ENDED' || roomDoc.phase === 'SHOWCASE') {
      return;
    }
    const isHostWriteWindow = Date.now() - lastHostBatchWriteAtRef.current < 2500;
    presenceTrackerRef.current.syncSnapshot(playersDocs, answersDocs, Date.now(), {
      isHostWriteWindow,
    });
  }, [activeRoomCode, roomDoc, playersDocs, answersDocs]);

  // Periodically auto-delete disconnected, closed-app, or backgrounded players from the room
  const isRoomActiveForPruning = Boolean(
    authReady &&
      user &&
      activeRoomCode &&
      roomDoc &&
      roomDoc.phase !== 'ENDED' &&
      roomDoc.phase !== 'SHOWCASE'
  );
  useEffect(() => {
    if (!isRoomActiveForPruning) return;
    lastSweepTickAtRef.current = Date.now();

    const timer = window.setInterval(() => {
      const now = Date.now();
      const gap = now - lastSweepTickAtRef.current;
      lastSweepTickAtRef.current = now;

      if (gap > MODERATOR_SLEEP_GAP_THRESHOLD_MS) {
        presenceTrackerRef.current.shiftForHostWakeup(gap);
        return;
      }

      const {
        code,
        roomDoc: latestRoom,
        playersDocs: latestPlayers,
        answersDocs: latestAnswers,
      } = latestPresenceContextRef.current;
      if (
        !code ||
        !latestRoom ||
        latestRoom.phase === 'ENDED' ||
        latestRoom.phase === 'SHOWCASE' ||
        latestPlayers.length === 0
      ) {
        return;
      }

      const staleIds = presenceTrackerRef.current
        .getDisconnectedPlayerIds(latestPlayers, latestRoom.phase, now)
        .filter((id) => !pruningIdsRef.current.has(id));

      if (staleIds.length === 0) return;

      for (const id of staleIds) {
        pruningIdsRef.current.add(id);
      }

      void hostPruneDisconnectedPlayers({
        code,
        playerIds: staleIds,
        players: latestPlayers,
        answers: latestAnswers,
        currentQuestionIndex: latestRoom.currentQuestionIndex,
        phase: latestRoom.phase,
      })
        .catch((err) => {
          console.warn('Auto-prune disconnected players failed:', err);
        })
        .finally(() => {
          for (const id of staleIds) {
            pruningIdsRef.current.delete(id);
          }
        });
    }, MODERATOR_PRUNE_SWEEP_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [isRoomActiveForPruning, activeRoomCode]);

  // Sync live players & answer counts to Firestore room doc
  useEffect(() => {
    if (
      !activeRoomCode ||
      !roomDoc ||
      roomDoc.phase === 'ENDED' ||
      roomDoc.phase === 'SHOWCASE' ||
      startingGame
    ) {
      return;
    }
    const qIdx = roomDoc.currentQuestionIndex;
    const { answeredCount, answerCounts: counts } = computeRemainingQuestionStats(
      playersDocs,
      answersDocs,
      qIdx
    );

    const countsChanged =
      counts[0] !== roomDoc.answerCounts[0] ||
      counts[1] !== roomDoc.answerCounts[1] ||
      counts[2] !== roomDoc.answerCounts[2] ||
      counts[3] !== roomDoc.answerCounts[3];
    const playersChanged = playersDocs.length !== roomDoc.totalPlayers;
    const answeredChanged = answeredCount !== roomDoc.answeredCount;

    const namesChanged =
      roomDoc.phase === 'LOBBY' &&
      playersDocs.some((p) => {
        const inBoard = roomDoc.leaderboard.find((b) => b.id === p.id);
        return (
          !inBoard ||
          inBoard.name !== p.name ||
          (inBoard.team ?? null) !== (p.team ?? null) ||
          inBoard.avatarId !== p.avatarId ||
          (inBoard.poseId || 'default') !== (p.poseId || 'default')
        );
      });

    if (!countsChanged && !playersChanged && !answeredChanged && !namesChanged) {
      return;
    }

    const timer = window.setTimeout(() => {
      if (startingGameRef.current) return;
      void syncHostRoomStats({
        code: activeRoomCode,
        players: playersDocs,
        answeredCount: roomDoc.phase === 'QUESTION' ? answeredCount : roomDoc.answeredCount,
        answerCounts: roomDoc.phase === 'QUESTION' ? counts : roomDoc.answerCounts,
      }).catch((err) => {
        console.error('Failed to sync room stats:', err);
      });
    }, 120);

    return () => window.clearTimeout(timer);
  }, [activeRoomCode, roomDoc, playersDocs, answersDocs, startingGame]);

  // Manage Red vs Blue teams during LOBBY in Team Battle mode according to Manual / Equalization toggle
  useEffect(() => {
    if (
      !activeRoomCode ||
      !roomDoc ||
      roomDoc.phase !== 'LOBBY' ||
      roomDoc.mode !== 'team' ||
      playersDocs.length === 0 ||
      rebalancingTeamsRef.current ||
      startingGame
    ) {
      return;
    }
    const needed =
      teamArrangeMode === 'equalization'
        ? computeTeamRebalanceUpdates(playersDocs)
        : computeMissingTeamAssignments(playersDocs);
    if (needed.length === 0) return;

    rebalancingTeamsRef.current = true;
    const timer = window.setTimeout(() => {
      if (startingGameRef.current) {
        rebalancingTeamsRef.current = false;
        return;
      }
      const action =
        teamArrangeMode === 'equalization'
          ? hostRebalanceTeamsInLobby({ code: activeRoomCode, players: playersDocs })
          : hostAssignMissingTeamsInLobby({ code: activeRoomCode, players: playersDocs });
      void action
        .catch((err) => {
          console.warn('Team arrangement sync failed:', err);
        })
        .finally(() => {
          rebalancingTeamsRef.current = false;
        });
    }, 180);

    return () => {
      window.clearTimeout(timer);
      rebalancingTeamsRef.current = false;
    };
  }, [activeRoomCode, roomDoc?.phase, roomDoc?.mode, playersDocs, teamArrangeMode, startingGame]);

  // Auto-reveal when countdown reaches 0 OR all active players answered
  useEffect(() => {
    if (!activeRoomCode || !activeLiveQuiz || !roomDoc || roomDoc.phase !== 'QUESTION') {
      revealingQuestionRef.current = null;
      return;
    }

    const qIdx = roomDoc.currentQuestionIndex;
    if (revealingQuestionRef.current === qIdx) return;

    const { answeredCount: uniquePlayersAnswered } = computeRemainingQuestionStats(
      playersDocs,
      answersDocs,
      qIdx
    );
    const allAnswered = playersDocs.length > 0 && uniquePlayersAnswered >= playersDocs.length;
    const currentSyncedMs = getSyncedServerNowMs();
    const expired = Boolean(roomDoc.questionEndsAt && currentSyncedMs >= roomDoc.questionEndsAt);

    if (allAnswered || expired) {
      revealingQuestionRef.current = qIdx;
      lastHostBatchWriteAtRef.current = Date.now();
      void hostRevealCurrentQuestion({
        code: activeRoomCode,
        quiz: activeLiveQuiz,
        questionIndex: qIdx,
        questionEndsAt: roomDoc.questionEndsAt,
        players: playersDocs,
        answers: answersDocs,
        targetPhase: 'REVEAL',
      }).catch((err) => {
        revealingQuestionRef.current = null;
        console.error('Auto-reveal failed:', err);
      });
    }
  }, [activeRoomCode, activeLiveQuiz, roomDoc, playersDocs, answersDocs, nowMs]);

  // Generate QR code whenever room code changes
  useEffect(() => {
    if (!roomState?.code) {
      setQrDataUrl('');
      return;
    }
    const joinUrl = `${window.location.origin}/?join=${roomState.code}`;
    QRCode.toDataURL(joinUrl, {
      width: 280,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(''));
  }, [roomState?.code]);

  // Sound effects & fireworks synced to timer & phase transitions
  useEffect(() => {
    if (!roomState) {
      lastPhaseRef.current = null;
      return;
    }
    const prevPhase = lastPhaseRef.current;
    lastPhaseRef.current = roomState.phase;

    if (roomState.phase === 'QUESTION') {
      if (prevPhase !== 'QUESTION') {
        lastSoundSecRef.current = null;
      }
      if (
        roomState.remainingSec > 0 &&
        roomState.remainingSec !== lastSoundSecRef.current
      ) {
        lastSoundSecRef.current = roomState.remainingSec;
        soundFx.playCountdownTick(roomState.remainingSec);
      }
    } else if (roomState.phase === 'REVEAL' && prevPhase === 'QUESTION') {
      if (lastSoundSecRef.current === 1) {
        soundFx.playTimeUp();
      } else {
        soundFx.playReveal(true);
      }
      lastSoundSecRef.current = null;
    } else if (roomState.phase === 'ENDED' && prevPhase !== 'ENDED') {
      if (prevPhase !== 'SHOWCASE') {
        soundFx.playPodiumFanfare();
      }
      setFireworksBurstKey((k) => k + 1);
    }
  }, [roomState]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    soundFx.setMuted(next);
  };

  const setActiveQuiz = (updater: (prev: QuizSet) => QuizSet) => {
    setQuizSets((prevList) =>
      prevList.map((item) => (item.id === quiz.id ? updater(item) : item))
    );
  };

  const activeQuestion = quiz.questions[selectedIdx] ?? quiz.questions[0];

  const updateQuestion = (patch: Partial<QuizQuestion>) => {
    setActiveQuiz((prev) => ({
      ...prev,
      questions: prev.questions.map((q, idx) =>
        idx === selectedIdx ? { ...q, ...patch } : q
      ),
    }));
  };

  const updateOption = (optIndex: AnswerIndex, value: string) => {
    if (!activeQuestion) return;
    const nextOpts = [...activeQuestion.options] as [string, string, string, string];
    nextOpts[optIndex] = value;
    updateQuestion({ options: nextOpts });
  };

  const addQuestion = () => {
    const newQ = createBlankQuestion(quiz.questions.length + 1);
    setActiveQuiz((prev) => ({
      ...prev,
      questions: [...prev.questions, newQ],
    }));
    setSelectedIdx(quiz.questions.length);
  };

  const deleteQuestion = (idx: number) => {
    if (quiz.questions.length <= 1) return;
    setActiveQuiz((prev) => ({
      ...prev,
      questions: prev.questions.filter((_, i) => i !== idx),
    }));
    setSelectedIdx((prev) => Math.max(0, Math.min(prev, quiz.questions.length - 2)));
  };

  const handleCreateNewQuizSet = () => {
    const created = createBlankQuizSet(quizSets.length);
    setQuizSets((prev) => [...prev, created]);
    setActiveQuizId(created.id);
    setSelectedIdx(0);
    setCsvNotice(null);
    setPanelMode('EDITOR');
  };

  const handleOpenQuizEditor = (quizId: string) => {
    setActiveQuizId(quizId);
    setSelectedIdx(0);
    setCsvNotice(null);
    setPanelMode('EDITOR');
  };

  const handleDeleteQuizSet = (quizId: string) => {
    if (quizSets.length <= 1) return;
    const remaining = quizSets.filter((q) => q.id !== quizId);
    setQuizSets(remaining);
    if (activeQuizId === quizId && remaining[0]) {
      setActiveQuizId(remaining[0].id);
    }
    if (user) {
      void deleteQuizForUser(user.uid, quizId).catch(() => undefined);
    }
  };

  const handleConfirmDelete = () => {
    if (!pendingDelete) return;
    if (pendingDelete.kind === 'quiz') {
      handleDeleteQuizSet(pendingDelete.quizId);
      setCsvNotice({
        type: 'ok',
        text: `ลบชุดคำถาม "${pendingDelete.title}" ถาวรเรียบร้อยแล้ว`,
      });
    } else {
      deleteQuestion(pendingDelete.index);
      setCsvNotice({
        type: 'ok',
        text: `ลบคำถามข้อที่ ${pendingDelete.index + 1} เรียบร้อยแล้ว`,
      });
    }
    setPendingDelete(null);
  };

  const handleCsvImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const text = await file.text();
    const result = parseQuizCsv(text);
    if (result.questions.length === 0) {
      setCsvNotice({
        type: 'err',
        text: result.errors[0] || 'ไม่พบคำถามที่ถูกต้องในไฟล์ CSV',
      });
      return;
    }

    const importedTitle = file.name.replace(/\.csv$/i, '') || 'ชุดคำถามนำเข้า CSV';
    if (panelMode === 'LIBRARY') {
      const newQuiz: QuizSet = {
        id: `quiz_${Date.now().toString(36)}`,
        title: importedTitle,
        description: `นำเข้าจากไฟล์ ${file.name}`,
        questions: result.questions,
      };
      setQuizSets((prev) => [...prev, newQuiz]);
      setActiveQuizId(newQuiz.id);
      setSelectedIdx(0);
      setPanelMode('EDITOR');
    } else {
      setActiveQuiz((prev) => ({
        ...prev,
        title: importedTitle || prev.title,
        questions: result.questions,
      }));
      setSelectedIdx(0);
    }

    setCsvNotice({
      type: result.errors.length > 0 ? 'err' : 'ok',
      text:
        result.errors.length > 0
          ? `นำเข้าสำเร็จ ${result.questions.length} ข้อ (มีข้อผิดพลาด ${result.errors.length} แถว: ${result.errors[0]})`
          : `นำเข้าชุดคำถามจาก CSV สำเร็จทั้งหมด ${result.questions.length} ข้อ`,
    });
  };

  const handleMediaFileUpload = async (
    kind: 'image' | 'video' | 'cover',
    file?: File
  ) => {
    if (!file) return;
    setUploadingMedia(kind);
    setCsvNotice(null);
    try {
      if (kind === 'cover') {
        const compressed = await compressImageFileToDataUrl(file);
        setActiveQuiz((prev) => ({ ...prev, coverImageUrl: compressed.dataUrl }));
        const sizeKb = Math.max(1, Math.round(compressed.approxBytes / 1024));
        setCsvNotice({
          type: 'ok',
          text: `อัปโหลดรูปภาพหน้าปกเรียบร้อยแล้ว (ย่อขนาดเหลือ ${sizeKb} KB พร้อมแสดงผลและบันทึกลง Firestore)`,
        });
      } else if (kind === 'image') {
        const compressed = await compressImageFileToDataUrl(file);
        updateQuestion({ imageUrl: compressed.dataUrl });
        const sizeKb = Math.max(1, Math.round(compressed.approxBytes / 1024));
        setCsvNotice({
          type: 'ok',
          text: `อัปโหลดรูปภาพเรียบร้อยแล้ว (ย่อขนาดเหลือ ${sizeKb} KB พร้อมแสดงผลและบันทึกลง Firestore)`,
        });
      } else {
        const localObjectUrl = URL.createObjectURL(file);
        updateQuestion({ videoUrl: localObjectUrl });
        setCsvNotice({
          type: 'ok',
          text: 'โหลดวิดีโอในเครื่องชั่วคราวแล้ว (หากต้องการให้ผู้เล่นทุกเครื่องเห็นวิดีโอด้วย แนะนำวางลิงก์ YouTube หรือ MP4 URL)',
        });
      }
    } catch (err) {
      setCsvNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการประมวลผลไฟล์สื่อ',
      });
    } finally {
      setUploadingMedia(null);
    }
  };

  const handleSaveQuiz = async () => {
    clearAuthError();
    if (estimateQuizPayloadBytes(quiz) > MAX_FIRESTORE_QUIZ_BYTES) {
      setCsvNotice({
        type: 'err',
        text: 'ขนาดรูปภาพรวมในชุดคำถามนี้เกินขีดจำกัด 1 MB ของ Firestore กรุณาลดจำนวนรูปภาพหรือใช้ลิงก์ URL แทนบางข้อ',
      });
      return;
    }

    let authedUser = user;
    if (!authedUser) {
      authedUser = await signInWithGoogle();
    }
    if (!authedUser) return;

    setSavingQuiz(true);
    try {
      const saved = await saveQuizForUser(authedUser.uid, quiz);
      setActiveQuiz(() => saved);
      setCsvNotice({
        type: 'ok',
        text: 'บันทึกชุดคำถามลงฐานข้อมูล Firebase เรียบร้อยแล้ว',
      });
    } catch (err) {
      setCsvNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'ไม่สามารถบันทึกชุดคำถามได้',
      });
    } finally {
      setSavingQuiz(false);
    }
  };

  const handleLaunchRoom = async (
    quizOverride?: QuizSet,
    modeOverride?: RoomMode,
    carryOver?: {
      previousPlayers?: FirestorePlayerDoc[];
      previousRoomCode?: string;
      teamScoringMethod?: TeamScoringMethod;
      teamNames?: Partial<TeamNames> | null;
    }
  ) => {
    soundFx.unlock();
    clearAuthError();
    const quizToLaunch = quizOverride ?? quiz;
    const modeToLaunch = modeOverride ?? selectedRoomMode;
    const scoringToLaunch = resolveTeamScoringMethod(
      carryOver?.teamScoringMethod ?? selectedTeamScoringMethod
    );
    const teamNamesToLaunch = sanitizeTeamNames(carryOver?.teamNames ?? selectedTeamNames);
    const invalidIdx = quizToLaunch.questions.findIndex(
      (q) => !q.text.trim() || q.options.some((o) => !o.trim())
    );
    if (invalidIdx !== -1) {
      setActiveQuizId(quizToLaunch.id);
      setPanelMode('EDITOR');
      setSelectedIdx(invalidIdx);
      setCsvNotice({
        type: 'err',
        text: `กรุณากรอกคำถามและตัวเลือกทั้ง 4 ข้อให้ครบในข้อที่ ${invalidIdx + 1}`,
      });
      return;
    }

    if (estimateQuizPayloadBytes(quizToLaunch) > MAX_FIRESTORE_QUIZ_BYTES) {
      setActiveQuizId(quizToLaunch.id);
      setPanelMode('EDITOR');
      setCsvNotice({
        type: 'err',
        text: 'ขนาดรูปภาพรวมในชุดคำถามนี้เกินขีดจำกัด 1 MB ของ Firestore กรุณาลดจำนวนรูปภาพหรือใช้ลิงก์ URL แทนบางข้อ',
      });
      return;
    }

    setCsvNotice(null);
    setRoomError(null);
    setLaunchingRoom(true);
    lastHostBatchWriteAtRef.current = 0;

    try {
      let authedUser = user;
      if (!authedUser) {
        authedUser = await signInWithGoogle();
      }
      if (!authedUser) {
        setLaunchingRoom(false);
        return;
      }

      const { code, quiz: cleanQuiz, carriedPlayers, teamNames, teamScoringMethod } =
        await createFirebaseRoom(authedUser.uid, quizToLaunch, modeToLaunch, {
          ...carryOver,
          teamScoringMethod: scoringToLaunch,
          teamNames: teamNamesToLaunch,
        });
      void saveQuizForUser(authedUser.uid, cleanQuiz).catch(() => undefined);
      void cleanupStaleHostRooms(authedUser.uid, {
        excludeCodes: [
          code,
          ...(carryOver?.previousRoomCode ? [carryOver.previousRoomCode] : []),
        ],
      });

      pendingCarriedPlayerIdsRef.current = carriedPlayers.map((p) => p.id);
      setPlayersDocs(carriedPlayers);
      setAnswersDocs([]);
      setRoomDoc(null);
      setSelectedTeamScoringMethod(teamScoringMethod);
      setSelectedTeamNames(teamNames);
      setDraftRedTeamName(teamNames.red);
      setDraftBlueTeamName(teamNames.blue);
      setTeamArrangeMode('manual');
      setSwappingPlayerId(null);
      setActiveLiveQuiz(cleanQuiz);
      setActiveRoomCode(code);
    } catch (err) {
      setRoomError(
        err instanceof Error ? err.message : 'ไม่สามารถสร้างห้องแข่งขันบน Firebase ได้'
      );
    } finally {
      setLaunchingRoom(false);
    }
  };

  const handleChangeLobbyQuiz = async (nextQuizId: string) => {
    if (!activeRoomCode || !roomDoc || roomDoc.phase !== 'LOBBY' || changingLobbyQuiz) return;
    if (nextQuizId === activeLiveQuiz?.id) return;

    const targetQuiz = quizSets.find((item) => item.id === nextQuizId);
    if (!targetQuiz) return;

    const invalidIdx = targetQuiz.questions.findIndex(
      (q) => !q.text.trim() || q.options.some((o) => !o.trim())
    );
    if (invalidIdx !== -1) {
      setRoomError(
        `ชุดคำถาม "${targetQuiz.title}" ยังกรอกคำถามหรือตัวเลือกไม่ครบในข้อที่ ${invalidIdx + 1}`
      );
      return;
    }

    if (estimateQuizPayloadBytes(targetQuiz) > MAX_FIRESTORE_QUIZ_BYTES) {
      setRoomError(
        `ชุดคำถาม "${targetQuiz.title}" มีขนาดรูปภาพรวมเกินขีดจำกัด 1 MB ของ Firestore`
      );
      return;
    }

    setRoomError(null);
    setChangingLobbyQuiz(true);
    lastHostBatchWriteAtRef.current = Date.now();
    try {
      const updatedQuiz = await hostUpdateLobbyQuiz({
        code: activeRoomCode,
        quiz: targetQuiz,
      });
      setActiveLiveQuiz(updatedQuiz);
      setActiveQuizId(updatedQuiz.id);
    } catch (err) {
      setRoomError(
        err instanceof Error ? err.message : 'ไม่สามารถเปลี่ยนชุดคำถามในห้องรอคอยได้'
      );
    } finally {
      setChangingLobbyQuiz(false);
    }
  };

  const copyJoinLink = async () => {
    if (!roomState) return;
    const url = `${window.location.origin}/?join=${roomState.code}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore clipboard error
    }
  };

  const handleKickLobbyPlayer = async (playerId: string) => {
    if (!activeRoomCode || kickingPlayerId === playerId) return;
    setKickingPlayerId(playerId);
    setRoomError(null);
    try {
      await hostKickFirebasePlayer({
        code: activeRoomCode,
        playerId,
        players: playersDocs,
      });
    } catch (err) {
      setRoomError(
        err instanceof Error ? err.message : 'ไม่สามารถนำผู้เล่นออกจากห้องได้'
      );
    } finally {
      setKickingPlayerId((prev) => (prev === playerId ? null : prev));
    }
  };

  const handleSwapLobbyPlayerTeam = async (playerId: string, nextTeam: 'red' | 'blue') => {
    if (!activeRoomCode || swappingPlayerId === playerId) return;
    setSwappingPlayerId(playerId);
    setRoomError(null);
    lastHostBatchWriteAtRef.current = Date.now();
    try {
      await hostSetPlayerTeamInLobby({
        code: activeRoomCode,
        playerId,
        team: nextTeam,
        players: playersDocs,
      });
    } catch (err) {
      setRoomError(
        err instanceof Error ? err.message : 'ไม่สามารถย้ายทีมผู้เล่นได้'
      );
    } finally {
      setSwappingPlayerId((prev) => (prev === playerId ? null : prev));
    }
  };

  const handleSelectEqualizationMode = async () => {
    setTeamArrangeMode('equalization');
    if (!activeRoomCode || equalizingTeams) return;
    if (computeTeamRebalanceUpdates(playersDocs).length === 0) return;

    setEqualizingTeams(true);
    setRoomError(null);
    lastHostBatchWriteAtRef.current = Date.now();
    try {
      await hostRebalanceTeamsInLobby({
        code: activeRoomCode,
        players: playersDocs,
      });
    } catch (err) {
      setRoomError(
        err instanceof Error ? err.message : 'ไม่สามารถจัดแบ่งทีมให้เท่ากันได้'
      );
    } finally {
      setEqualizingTeams(false);
    }
  };

  const handleSwitchLobbyMode = async (nextMode: RoomMode) => {
    if (
      !activeRoomCode ||
      !roomDoc ||
      roomDoc.phase !== 'LOBBY' ||
      switchingLobbyMode ||
      (roomDoc.mode === 'team' ? 'team' : 'single') === nextMode
    ) {
      return;
    }

    setSwitchingLobbyMode(true);
    setRoomError(null);
    lastHostBatchWriteAtRef.current = Date.now();
    try {
      const updated = await hostSwitchLobbyMode({
        code: activeRoomCode,
        mode: nextMode,
        players: playersDocs,
      });
      setPlayersDocs(updated);
      setSelectedRoomMode(nextMode);
      if (nextMode === 'team') {
        setTeamArrangeMode('manual');
      }
    } catch (err) {
      setRoomError(
        err instanceof Error ? err.message : 'ไม่สามารถสลับโหมดในห้องรอคอยได้'
      );
    } finally {
      setSwitchingLobbyMode(false);
    }
  };

  const handleSaveLobbyTeamSettings = async (nextParams?: {
    scoringMethod?: TeamScoringMethod;
    teamNames?: Partial<TeamNames>;
  }) => {
    if (!activeRoomCode || !roomDoc || roomDoc.phase !== 'LOBBY' || savingTeamSettings) {
      return;
    }
    const currentMethod = resolveTeamScoringMethod(roomDoc.teamScoringMethod);
    const currentNames = resolveTeamNames(roomDoc.teamNames);

    const targetMethod =
      nextParams?.scoringMethod !== undefined
        ? resolveTeamScoringMethod(nextParams.scoringMethod)
        : undefined;
    const targetNames =
      nextParams?.teamNames !== undefined
        ? sanitizeTeamNames(nextParams.teamNames)
        : undefined;

    const methodChanged = targetMethod !== undefined && targetMethod !== currentMethod;
    const namesChanged =
      targetNames !== undefined &&
      (targetNames.red !== currentNames.red || targetNames.blue !== currentNames.blue);

    if (!methodChanged && !namesChanged) {
      if (targetNames) {
        setDraftRedTeamName(currentNames.red);
        setDraftBlueTeamName(currentNames.blue);
      }
      return;
    }

    setSavingTeamSettings(true);
    setRoomError(null);
    lastHostBatchWriteAtRef.current = Date.now();
    try {
      const saved = await hostUpdateLobbyTeamSettings({
        code: activeRoomCode,
        ...(methodChanged ? { teamScoringMethod: targetMethod } : {}),
        ...(namesChanged ? { teamNames: targetNames } : {}),
      });
      if (saved.teamScoringMethod) {
        setSelectedTeamScoringMethod(saved.teamScoringMethod);
      }
      if (saved.teamNames) {
        setSelectedTeamNames(saved.teamNames);
        setDraftRedTeamName(saved.teamNames.red);
        setDraftBlueTeamName(saved.teamNames.blue);
      }
    } catch (err) {
      setRoomError(
        err instanceof Error ? err.message : 'ไม่สามารถอัปเดตการตั้งค่าทีมได้'
      );
    } finally {
      setSavingTeamSettings(false);
    }
  };

  const handleStartGameFromLobby = async () => {
    soundFx.unlock();
    if (!activeRoomCode || !activeLiveQuiz || !roomDoc || roomDoc.phase !== 'LOBBY') return;
    if (startingGameRef.current) return;

    if (!activeLiveQuiz.questions || activeLiveQuiz.questions.length === 0) {
      setRoomError('ชุดคำถามนี้ยังไม่มีข้อคำถาม กรุณาเลือกชุดคำถามอื่นก่อนเริ่มเกม');
      return;
    }

    startingGameRef.current = true;
    setStartingGame(true);
    setRoomError(null);
    lastHostBatchWriteAtRef.current = Date.now();

    try {
      let readyPlayers = latestPresenceContextRef.current.playersDocs;
      const currentMode = roomDoc.mode === 'team' ? 'team' : 'single';
      if (currentMode === 'team') {
        if (
          teamArrangeMode === 'equalization' &&
          computeTeamRebalanceUpdates(readyPlayers).length > 0
        ) {
          readyPlayers = await hostRebalanceTeamsInLobby({
            code: activeRoomCode,
            players: readyPlayers,
          });
        } else if (computeMissingTeamAssignments(readyPlayers).length > 0) {
          readyPlayers = await hostAssignMissingTeamsInLobby({
            code: activeRoomCode,
            players: readyPlayers,
          });
        }
      }

      if (roomDoc.totalQuestions !== activeLiveQuiz.questions.length) {
        const syncedQuiz = await hostUpdateLobbyQuiz({
          code: activeRoomCode,
          quiz: activeLiveQuiz,
        });
        setActiveLiveQuiz(syncedQuiz);
      }

      await hostStartOrAdvanceQuestion({
        code: activeRoomCode,
        quiz: activeLiveQuiz,
        questionIndex: 0,
        players: readyPlayers,
      });
      setNowMs(getSyncedServerNowMs());
    } catch (err) {
      setRoomError(
        err instanceof Error
          ? err.message
          : 'ไม่สามารถเริ่มเกมได้ กรุณาลองกดเริ่มเกมใหม่อีกครั้ง'
      );
    } finally {
      startingGameRef.current = false;
      setStartingGame(false);
    }
  };

  const handleDeleteMatchHistory = async (historyId: string) => {
    if (!user) return;
    await deleteMatchHistoryForUser(user.uid, historyId);
    setMatchHistory((prev) => prev.filter((item) => item.id !== historyId));
  };

  // =========================================================================
  // MODERATOR AUTHENTICATION GATE (ต้องเข้าสู่ระบบ Google / Gmail ก่อนใช้งาน)
  // =========================================================================
  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
        <header className="border-b border-slate-200 bg-white px-4 sm:px-8 py-4 flex items-center justify-between">
          <button
            type="button"
            onClick={onBackHome}
            className="min-h-[38px] px-3 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>หน้าแรก</span>
          </button>
          <span className="text-sm font-bold text-slate-500">โหมด Moderator</span>
        </header>
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-3xl bg-white border border-slate-200 shadow-sm p-8 text-center space-y-3">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-center animate-pulse">
              <ShieldCheck className="w-6 h-6 text-indigo-600" />
            </div>
            <h1 className="text-lg font-extrabold text-slate-900">กำลังตรวจสอบสิทธิ์ผู้ใช้งาน...</h1>
            <p className="text-sm text-slate-500">กรุณารอสักครู่</p>
          </div>
        </main>
      </div>
    );
  }

  if (!user) {
    const noticeMessage = sessionExpiredNotice || authError;
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
        <header className="border-b border-slate-200 bg-white px-4 sm:px-8 py-4 flex items-center justify-between">
          <button
            type="button"
            onClick={onBackHome}
            className="min-h-[38px] px-3 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>หน้าแรก</span>
          </button>
          <span className="text-sm font-bold text-slate-500">สำหรับ Moderator</span>
        </header>

        <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
          <section
            data-testid="moderator-auth-gate"
            className="w-full max-w-md rounded-3xl bg-white border border-slate-200 shadow-lg p-7 sm:p-8 space-y-6 text-center"
          >
            <div className="w-16 h-16 mx-auto rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-center">
              <ShieldCheck className="w-8 h-8 text-indigo-600" />
            </div>

            <div className="space-y-2">
              <h1 className="text-2xl font-extrabold text-slate-900">
                เข้าสู่ระบบสำหรับ Moderator
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                กรุณาเข้าสู่ระบบด้วยบัญชี Google (Gmail) ก่อนสร้างชุดคำถาม จัดการข้อสอบ หรือเปิดห้องแข่งขัน เพื่อป้องกันผู้ที่ไม่ได้รับสิทธิ์เข้าใช้งาน
              </p>
            </div>

            {noticeMessage && (
              <div
                role="alert"
                data-testid="moderator-auth-notice"
                className={`rounded-2xl border px-4 py-3 text-sm font-medium text-left flex items-start gap-2.5 ${
                  authError && !sessionExpiredNotice && authError !== 'ยกเลิกการเข้าสู่ระบบด้วย Google'
                    ? 'bg-rose-50 border-rose-200 text-rose-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{noticeMessage}</span>
              </div>
            )}

            <div className="space-y-3">
              <button
                type="button"
                data-testid="moderator-login-btn"
                onClick={() => void signInWithGoogle()}
                disabled={signingIn}
                className="w-full min-h-[48px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold text-sm inline-flex items-center justify-center gap-2.5 shadow-md shadow-indigo-600/20 transition-colors"
              >
                {signingIn ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <LogIn className="w-5 h-5" />
                )}
                <span>
                  {signingIn ? 'กำลังเปิดหน้าต่าง Google...' : 'เข้าสู่ระบบด้วย Google (Gmail)'}
                </span>
              </button>

              <button
                type="button"
                onClick={onBackHome}
                className="w-full min-h-[44px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-sm transition-colors"
              >
                กลับไปหน้าแรก
              </button>
            </div>

            <p className="text-xs text-slate-400">
              หากเคยเข้าสู่ระบบไว้แล้วจะใช้งานต่อได้ทันที และจะออกจากระบบอัตโนมัติเมื่อไม่ได้ใช้งานเกิน 60 นาที
            </p>
          </section>
        </main>
      </div>
    );
  }

  // =========================================================================
  // LIVE HOST STAGE (LOBBY / QUESTION / REVEAL / LEADERBOARD / ENDED)
  // =========================================================================
  if (activeRoomCode && roomState && activeLiveQuiz) {
    const joinUrl = `${window.location.origin}/?join=${roomState.code}`;
    const q = roomState.currentQuestion;
    const totalVotes = roomState.answerCounts.reduce((acc, v) => acc + v, 0);

    const isQuestionOrReveal = roomState.phase === 'QUESTION' || roomState.phase === 'REVEAL';

    return (
      <div
        className={`${
          isQuestionOrReveal ? 'min-h-[100dvh] md:h-[100dvh] md:overflow-hidden' : 'min-h-[100dvh]'
        } bg-slate-900 text-slate-100 flex flex-col relative`}
      >
        {roomState.phase !== 'QUESTION' && (
          <ReactionFloatingStage reactions={liveReactions} />
        )}

        {/* Top Broadcast Bar */}
        <header className="shrink-0 border-b border-slate-800 bg-slate-950/70 px-4 sm:px-8 py-2.5 sm:py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (roomState.phase === 'LOBBY' && user && activeRoomCode) {
                  void deleteFirebaseRoom(activeRoomCode, user.uid);
                }
                setActiveRoomCode(null);
                setRoomDoc(null);
                setActiveLiveQuiz(null);
                setPlayersDocs([]);
                setAnswersDocs([]);
                setTeamArrangeMode('manual');
                setSwappingPlayerId(null);
              }}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>กลับชุดคำถาม</span>
            </button>
            <div className="min-w-0">
              <h1 className="font-bold text-base sm:text-lg text-white truncate">
                {roomState.quizTitle}
              </h1>
              <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2">
                <span>รหัสห้อง {roomState.code}</span>
                <span aria-hidden="true">·</span>
                <span>
                  ผู้เล่น {roomState.totalPlayers}/{MAX_PLAYERS_PER_ROOM} คน
                </span>
                {roomState.mode === 'team' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      data-testid="host-room-mode-badge"
                      className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 border border-amber-400/40 px-2 py-0.5 text-[11px] font-bold text-amber-200"
                    >
                      <Swords className="w-3 h-3" />
                      <span>Team Battle</span>
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 ml-auto">
            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? 'เปิดเสียงเอฟเฟกต์' : 'ปิดเสียงเอฟเฟกต์'}
              className="min-h-[40px] min-w-[40px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap"
            >
              {muted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
              <span className="hidden sm:inline">{muted ? 'ปิดเสียง' : 'เสียงเปิดอยู่'}</span>
            </button>
          </div>
        </header>

        {roomError && (() => {
          let parsedError: {
            error?: string;
            operationType?: string;
            path?: string | null;
          } | null = null;
          if (roomError.trim().startsWith('{')) {
            try {
              parsedError = JSON.parse(roomError) as {
                error?: string;
                operationType?: string;
                path?: string | null;
              };
            } catch {
              parsedError = null;
            }
          }
          const startDiagnostic = getLastHostStartDiagnostic();
          return (
            <div
              role="alert"
              data-testid="host-room-error"
              className="mx-auto mt-4 max-w-2xl rounded-xl bg-red-950 border border-red-500 px-4 py-3 text-sm text-red-200 space-y-1.5"
            >
              {parsedError ? (
                <>
                  <p className="font-bold text-red-100">
                    ไม่สามารถบันทึกข้อมูลห้องได้ ({parsedError.operationType || 'write'} ·{' '}
                    {parsedError.path || activeRoomCode || ''})
                  </p>
                  <p className="text-xs text-red-200/90">
                    กรุณารีเฟรชหน้าจอ (F5) หรือสร้างห้องใหม่ หากเปิดจากลิงก์แชร์สาธารณะให้กด Publish อัปเดตแอปก่อน
                  </p>
                  <pre className="text-[11px] font-mono bg-black/30 rounded-lg p-2 overflow-x-auto text-red-200/90 whitespace-pre-wrap break-all">
                    {roomError}
                  </pre>
                  {startDiagnostic && (
                    <pre className="text-[11px] font-mono bg-black/30 rounded-lg p-2 overflow-x-auto text-amber-200/90 whitespace-pre-wrap break-all">
                      diag: {startDiagnostic}
                    </pre>
                  )}
                </>
              ) : (
                roomError
              )}
            </div>
          );
        })()}

        {/* PHASE: LOBBY */}
        {roomState.phase === 'LOBBY' && (() => {
          const isTeamMode = roomState.mode === 'team';
          const lobbyTeamNames = resolveTeamNames(roomState.teamNames);
          const lobbyScoringMethod = resolveTeamScoringMethod(roomState.teamScoringMethod);
          const filteredLobbyPlayers = filterLobbyPlayers(
            roomState.players,
            lobbyPlayerSearch
          );
          const redPlayers = isTeamMode
            ? roomState.players.filter((p) => p.team === 'red')
            : [];
          const bluePlayers = isTeamMode
            ? roomState.players.filter((p) => p.team === 'blue')
            : [];
          const filteredRedPlayers = isTeamMode
            ? filteredLobbyPlayers.filter((p) => p.team === 'red')
            : [];
          const filteredBluePlayers = isTeamMode
            ? filteredLobbyPlayers.filter((p) => p.team === 'blue')
            : [];

          const renderLobbyPlayerRow = (p: (typeof roomState.players)[number]) => {
            const isKicking = kickingPlayerId === p.id;
            const isSwapping = swappingPlayerId === p.id;
            const currentTeam = p.team === 'blue' ? 'blue' : 'red';
            const nextTeam = currentTeam === 'red' ? 'blue' : 'red';
            const showManualSwap = isTeamMode && teamArrangeMode === 'manual';

            return (
              <div
                key={p.id}
                data-testid={`lobby-list-player-${p.id}`}
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-2xl bg-slate-900/80 border border-slate-700/80"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <CuteAvatar
                    avatarId={p.avatarId}
                    poseId={p.poseId}
                    size={34}
                    lazy
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-sm text-white truncate">
                        {p.name}
                      </span>
                      {isTeamMode && (
                        <TeamBadge team={p.team} teamNames={lobbyTeamNames} compact />
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {showManualSwap && (
                    <button
                      type="button"
                      data-testid={`swap-team-${p.id}`}
                      disabled={isSwapping || isKicking}
                      onClick={() => void handleSwapLobbyPlayerTeam(p.id, nextTeam)}
                      aria-label={`ย้าย ${p.name} ไป${lobbyTeamNames[nextTeam]}`}
                      title={`ย้ายไป${lobbyTeamNames[nextTeam]}`}
                      className={`min-h-[36px] min-w-[36px] px-2 rounded-xl border disabled:opacity-50 inline-flex items-center justify-center shrink-0 transition-colors ${
                        nextTeam === 'blue'
                          ? 'border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/25 text-sky-300'
                          : 'border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/25 text-rose-300'
                      }`}
                    >
                      <ArrowLeftRight className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid={`kick-player-${p.id}`}
                    disabled={isKicking}
                    onClick={() => void handleKickLobbyPlayer(p.id)}
                    aria-label={`นำ ${p.name} ออกจากห้อง`}
                    title="นำผู้เล่นออกจากห้อง"
                    className="min-h-[36px] min-w-[36px] px-2 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/25 disabled:opacity-50 text-rose-300 inline-flex items-center justify-center shrink-0 transition-colors"
                  >
                    <UserX className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          };

          const qrPanel = (
            <section
              data-testid="host-lobby-qr-panel"
              className="lg:col-span-3 rounded-3xl bg-slate-800/80 border border-slate-700 p-4 sm:p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div className="text-center space-y-1">
                  <p className="text-xs font-medium text-indigo-300">
                    สแกน QR Code หรือกรอกรหัสห้อง 4 หลัก
                  </p>
                  <div
                    data-testid="host-room-code"
                    className="font-mono tabular-nums text-5xl xl:text-6xl font-extrabold tracking-widest text-white py-1"
                  >
                    {roomState.code}
                  </div>
                </div>

                <div className="flex justify-center">
                  {qrDataUrl ? (
                    <div className="p-2.5 bg-white rounded-2xl shadow-lg">
                      <img
                        src={qrDataUrl}
                        alt={`QR Code สำหรับเข้าห้อง ${roomState.code}`}
                        className="w-44 h-44 xl:w-48 xl:h-48"
                      />
                    </div>
                  ) : (
                    <div className="w-44 h-44 xl:w-48 xl:h-48 rounded-2xl bg-slate-700 animate-pulse" />
                  )}
                </div>

                <div className="text-[11px] text-slate-400 text-center break-all">
                  {joinUrl}
                </div>

                {/* Lobby Mode Switch (Single / Team Battle) */}
                <div className="pt-2 border-t border-slate-700/80 space-y-1.5 text-left">
                  <span className="block text-xs font-semibold text-slate-300">
                    รูปแบบการแข่งขัน
                  </span>
                  <div
                    role="group"
                    aria-label="สลับโหมด Single หรือ Team Battle ในห้องรอคอย"
                    data-testid="lobby-mode-toggle"
                    className="grid grid-cols-2 rounded-xl bg-slate-900 p-1 border border-slate-700 gap-1"
                  >
                    <button
                      type="button"
                      data-testid="lobby-mode-single"
                      aria-pressed={!isTeamMode}
                      disabled={switchingLobbyMode || launchingRoom}
                      onClick={() => void handleSwitchLobbyMode('single')}
                      className={`min-h-[38px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 ${
                        !isTeamMode
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-300 hover:text-white hover:bg-slate-800'
                      }`}
                    >
                      <User className="w-3.5 h-3.5" />
                      <span>Single</span>
                    </button>
                    <button
                      type="button"
                      data-testid="lobby-mode-team"
                      aria-pressed={isTeamMode}
                      disabled={switchingLobbyMode || launchingRoom}
                      onClick={() => void handleSwitchLobbyMode('team')}
                      className={`min-h-[38px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 ${
                        isTeamMode
                          ? 'bg-amber-500 text-slate-950 shadow-xs'
                          : 'text-slate-300 hover:text-white hover:bg-slate-800'
                      }`}
                    >
                      <Swords className="w-3.5 h-3.5" />
                      <span>Team Battle</span>
                    </button>
                  </div>
                </div>

                {/* Lobby Quiz Selector Dropdown */}
                <div className="pt-2 border-t border-slate-700/80 space-y-1.5 text-left">
                  <label
                    htmlFor="lobby-quiz-select"
                    className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-300"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                      <span>เลือกชุดคำถาม</span>
                    </span>
                    <span className="text-[11px] text-indigo-300 font-mono tabular-nums">
                      {activeLiveQuiz.questions.length} ข้อ
                    </span>
                  </label>
                  <select
                    id="lobby-quiz-select"
                    data-testid="lobby-quiz-select"
                    value={activeLiveQuiz.id}
                    disabled={changingLobbyQuiz || launchingRoom}
                    onChange={(e) => void handleChangeLobbyQuiz(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-slate-900 border border-slate-600 text-white text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
                  >
                    {(quizSets.some((item) => item.id === activeLiveQuiz.id)
                      ? quizSets
                      : [activeLiveQuiz, ...quizSets]
                    ).map((qItem) => (
                      <option key={qItem.id} value={qItem.id}>
                        {qItem.title} ({qItem.questions.length} ข้อ)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={copyJoinLink}
                  className="min-h-[44px] px-3 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  {copiedLink ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedLink ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}</span>
                </button>

                <button
                  type="button"
                  data-testid="host-start-game"
                  disabled={
                    startingGame ||
                    launchingRoom ||
                    switchingLobbyMode ||
                    changingLobbyQuiz ||
                    equalizingTeams
                  }
                  onClick={() => void handleStartGameFromLobby()}
                  className="min-h-[44px] px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 shadow-lg shadow-indigo-600/25 transition-colors whitespace-nowrap"
                >
                  {startingGame ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4 fill-current" />
                  )}
                  <span>{startingGame ? 'กำลังเริ่มเกม...' : 'เริ่มเกมเลย!'}</span>
                </button>
              </div>
            </section>
          );

          return (
            <main
              data-testid="host-lobby-main"
              className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-4 sm:py-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch"
            >
              {qrPanel}

              {isTeamMode ? (
                <>
                  {/* Top Middle + Right: Shared Header + Two Team Waiting Panels */}
                  <div className="lg:col-span-9 flex flex-col gap-3 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2.5 px-1 shrink-0">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <Users className="w-4 h-4 text-indigo-400 shrink-0" />
                          <h2 className="text-base font-bold text-white truncate">
                            ผู้เล่นในห้องรอคอย
                          </h2>
                        </div>
                        <span
                          data-testid="host-player-count"
                          className="font-mono tabular-nums text-xs font-bold text-indigo-300 shrink-0"
                        >
                          {roomState.totalPlayers} / {MAX_PLAYERS_PER_ROOM} คน
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 ml-auto">
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            data-testid="lobby-player-search"
                            value={lobbyPlayerSearch}
                            onChange={(e) => setLobbyPlayerSearch(e.target.value)}
                            placeholder="ค้นหาชื่อผู้เล่น..."
                            aria-label="ค้นหาชื่อผู้เล่นในห้องรอคอย"
                            className="w-44 sm:w-56 min-h-[38px] pl-8 pr-8 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                          {lobbyPlayerSearch && (
                            <button
                              type="button"
                              onClick={() => setLobbyPlayerSearch('')}
                              aria-label="ล้างคำค้นหาผู้เล่น"
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-0.5"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div
                          role="group"
                          aria-label="โหมดจัดทีมผู้เล่น"
                          data-testid="host-team-arrange-toggle"
                          className="inline-flex items-center rounded-xl bg-slate-800 border border-slate-700 p-1 gap-1"
                        >
                          <button
                            type="button"
                            data-testid="team-mode-manual-btn"
                            aria-pressed={teamArrangeMode === 'manual'}
                            onClick={() => setTeamArrangeMode('manual')}
                            className={`min-h-[36px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                              teamArrangeMode === 'manual'
                                ? 'bg-indigo-600 text-white shadow-sm'
                                : 'text-slate-300 hover:text-white hover:bg-slate-700/70'
                            }`}
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                            <span>Manual</span>
                          </button>
                          <button
                            type="button"
                            data-testid="team-mode-equalization-btn"
                            aria-pressed={teamArrangeMode === 'equalization'}
                            onClick={() => void handleSelectEqualizationMode()}
                            disabled={equalizingTeams}
                            className={`min-h-[36px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-60 ${
                              teamArrangeMode === 'equalization'
                                ? 'bg-indigo-600 text-white shadow-sm'
                                : 'text-slate-300 hover:text-white hover:bg-slate-700/70'
                            }`}
                          >
                            <Scale className="w-3.5 h-3.5" />
                            <span>Equalization</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Team Settings Bar: Scoring Method (Total vs Average) + Custom Team Names */}
                    <div
                      data-testid="lobby-team-settings-bar"
                      className="rounded-2xl bg-slate-800/75 border border-slate-700/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-slate-300 shrink-0">
                          กติกาคิดคะแนน:
                        </span>
                        <div
                          role="group"
                          aria-label="เลือกวิธีคิดคะแนนทีม"
                          data-testid="team-scoring-toggle"
                          className="inline-flex rounded-xl bg-slate-900 border border-slate-700 p-0.5 gap-0.5"
                        >
                          <button
                            type="button"
                            data-testid="team-scoring-total-btn"
                            aria-pressed={lobbyScoringMethod === 'total'}
                            disabled={savingTeamSettings}
                            onClick={() =>
                              void handleSaveLobbyTeamSettings({ scoringMethod: 'total' })
                            }
                            className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold transition-colors disabled:opacity-60 ${
                              lobbyScoringMethod === 'total'
                                ? 'bg-indigo-600 text-white shadow-xs'
                                : 'text-slate-300 hover:text-white hover:bg-slate-800'
                            }`}
                          >
                            คะแนนรวม
                          </button>
                          <button
                            type="button"
                            data-testid="team-scoring-average-btn"
                            aria-pressed={lobbyScoringMethod === 'average'}
                            disabled={savingTeamSettings}
                            onClick={() =>
                              void handleSaveLobbyTeamSettings({ scoringMethod: 'average' })
                            }
                            className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold transition-colors disabled:opacity-60 ${
                              lobbyScoringMethod === 'average'
                                ? 'bg-amber-500 text-slate-950 shadow-xs'
                                : 'text-slate-300 hover:text-white hover:bg-slate-800'
                            }`}
                          >
                            คะแนนเฉลี่ยต่อคน
                          </button>
                        </div>
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleSaveLobbyTeamSettings({
                            teamNames: {
                              red: draftRedTeamName,
                              blue: draftBlueTeamName,
                            },
                          });
                        }}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className="w-2.5 h-2.5 rounded-sm bg-rose-400 shrink-0"
                          />
                          <input
                            type="text"
                            data-testid="team-name-red-input"
                            aria-label="ตั้งชื่อทีมฝั่งแดง"
                            maxLength={MAX_TEAM_NAME_LEN}
                            value={draftRedTeamName}
                            onFocus={() => {
                              editingRedTeamRef.current = true;
                            }}
                            onChange={(e) => setDraftRedTeamName(e.target.value)}
                            onBlur={() => {
                              editingRedTeamRef.current = false;
                              void handleSaveLobbyTeamSettings({
                                teamNames: {
                                  red: draftRedTeamName,
                                  blue: draftBlueTeamName,
                                },
                              });
                            }}
                            placeholder={DEFAULT_TEAM_NAMES.red}
                            className="w-28 sm:w-32 min-h-[36px] px-2.5 rounded-xl bg-slate-900 border border-rose-500/45 text-xs font-semibold text-rose-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-rose-500"
                          />
                        </div>

                        <div className="flex items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className="w-2.5 h-2.5 rounded-sm bg-sky-400 shrink-0"
                          />
                          <input
                            type="text"
                            data-testid="team-name-blue-input"
                            aria-label="ตั้งชื่อทีมฝั่งน้ำเงิน"
                            maxLength={MAX_TEAM_NAME_LEN}
                            value={draftBlueTeamName}
                            onFocus={() => {
                              editingBlueTeamRef.current = true;
                            }}
                            onChange={(e) => setDraftBlueTeamName(e.target.value)}
                            onBlur={() => {
                              editingBlueTeamRef.current = false;
                              void handleSaveLobbyTeamSettings({
                                teamNames: {
                                  red: draftRedTeamName,
                                  blue: draftBlueTeamName,
                                },
                              });
                            }}
                            placeholder={DEFAULT_TEAM_NAMES.blue}
                            className="w-28 sm:w-32 min-h-[36px] px-2.5 rounded-xl bg-slate-900 border border-sky-500/45 text-xs font-semibold text-sky-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500"
                          />
                        </div>

                        <button
                          type="submit"
                          data-testid="save-team-names-btn"
                          disabled={savingTeamSettings}
                          className="min-h-[36px] px-3 rounded-xl bg-slate-700 hover:bg-slate-600 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1 transition-colors"
                        >
                          <Save className="w-3.5 h-3.5 text-emerald-400" />
                          <span>บันทึกชื่อทีม</span>
                        </button>
                      </form>
                    </div>

                    <div
                      data-testid="host-lobby-team-counts"
                      className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch"
                    >
                      {/* Red Team Panel */}
                      <section
                        data-testid="host-lobby-team-red-list"
                        className="rounded-3xl bg-slate-800/60 border border-slate-700 p-4 sm:p-5 flex flex-col min-h-[260px]"
                      >
                        <div className="inline-flex items-center gap-3 self-start rounded-full border border-rose-500/50 bg-rose-950/60 px-3 py-1 text-xs font-bold text-rose-200 mb-3 shrink-0 max-w-full">
                          <span className="truncate">{lobbyTeamNames.red}</span>
                          <span
                            data-testid="host-player-count-red"
                            className="font-mono tabular-nums shrink-0"
                          >
                            {redPlayers.length} คน
                          </span>
                        </div>

                        {redPlayers.length === 0 ? (
                          <div className="flex-1 flex flex-col items-center justify-center text-center px-3 py-8 border border-dashed border-slate-700 rounded-2xl space-y-1.5">
                            <p className="text-sm text-slate-300 font-semibold">
                              ยังไม่มีผู้เล่นในห้อง
                            </p>
                            <p className="text-xs text-slate-400">
                              รายชื่อจะปรากฏที่นี่ทันทีเมื่อมีผู้เล่นเข้าร่วม
                            </p>
                          </div>
                        ) : filteredRedPlayers.length === 0 ? (
                          <div className="flex-1 flex flex-col items-center justify-center text-center px-3 py-8 border border-dashed border-slate-700 rounded-2xl space-y-1">
                            <p className="text-sm text-slate-300 font-semibold">
                              ไม่พบผู้เล่นใน{lobbyTeamNames.red}
                            </p>
                            <p className="text-xs text-slate-400">
                              ลองค้นหาด้วยคำอื่นหรือล้างคำค้นหา
                            </p>
                          </div>
                        ) : (
                          <div className="flex-1 max-h-[300px] lg:max-h-[340px] overflow-y-auto space-y-2 pr-1">
                            {filteredRedPlayers.map(renderLobbyPlayerRow)}
                          </div>
                        )}
                      </section>

                      {/* Blue Team Panel */}
                      <section
                        data-testid="host-lobby-team-blue-list"
                        className="rounded-3xl bg-slate-800/60 border border-slate-700 p-4 sm:p-5 flex flex-col min-h-[260px]"
                      >
                        <div className="inline-flex items-center gap-3 self-start rounded-full border border-sky-500/50 bg-sky-950/60 px-3 py-1 text-xs font-bold text-sky-200 mb-3 shrink-0 max-w-full">
                          <span className="truncate">{lobbyTeamNames.blue}</span>
                          <span
                            data-testid="host-player-count-blue"
                            className="font-mono tabular-nums shrink-0"
                          >
                            {bluePlayers.length} คน
                          </span>
                        </div>

                        {bluePlayers.length === 0 ? (
                          <div className="flex-1 flex flex-col items-center justify-center text-center px-3 py-8 border border-dashed border-slate-700 rounded-2xl space-y-1.5">
                            <p className="text-sm text-slate-300 font-semibold">
                              ยังไม่มีผู้เล่นในห้อง
                            </p>
                            <p className="text-xs text-slate-400">
                              รายชื่อจะปรากฏที่นี่ทันทีเมื่อมีผู้เล่นเข้าร่วม
                            </p>
                          </div>
                        ) : filteredBluePlayers.length === 0 ? (
                          <div className="flex-1 flex flex-col items-center justify-center text-center px-3 py-8 border border-dashed border-slate-700 rounded-2xl space-y-1">
                            <p className="text-sm text-slate-300 font-semibold">
                              ไม่พบผู้เล่นใน{lobbyTeamNames.blue}
                            </p>
                            <p className="text-xs text-slate-400">
                              ลองค้นหาด้วยคำอื่นหรือล้างคำค้นหา
                            </p>
                          </div>
                        ) : (
                          <div className="flex-1 max-h-[300px] lg:max-h-[340px] overflow-y-auto space-y-2 pr-1">
                            {filteredBluePlayers.map(renderLobbyPlayerRow)}
                          </div>
                        )}
                      </section>
                    </div>
                  </div>

                  {/* Bottom Row: Full-Width Character Pose Cards Window */}
                  <div className="lg:col-span-12 min-w-0 flex">
                    <LobbyPoseStage
                      players={roomState.players}
                      roomCode={roomState.code}
                      mode={roomState.mode}
                      teamNames={lobbyTeamNames}
                      layout="wide"
                    />
                  </div>
                </>
              ) : (
                <>
                  {/* Single Mode Middle Panel: Compact Waiting Player List with Search & Kick Action */}
                  <section
                    data-testid="host-lobby-player-list"
                    className="lg:col-span-3 rounded-3xl bg-slate-800/60 border border-slate-700 p-4 sm:p-5 flex flex-col min-h-[320px] lg:min-h-[540px]"
                  >
                    <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <Users className="w-4 h-4 text-indigo-400 shrink-0" />
                        <h2 className="text-base font-bold text-white truncate">
                          ผู้เล่นในห้องรอคอย
                        </h2>
                      </div>
                      <span
                        data-testid="host-player-count"
                        className="font-mono tabular-nums text-xs font-bold text-indigo-300 shrink-0"
                      >
                        {roomState.totalPlayers} / {MAX_PLAYERS_PER_ROOM} คน
                      </span>
                    </div>

                    {roomState.players.length > 0 && (
                      <div className="relative mb-3 shrink-0">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          data-testid="lobby-player-search"
                          value={lobbyPlayerSearch}
                          onChange={(e) => setLobbyPlayerSearch(e.target.value)}
                          placeholder="ค้นหาชื่อผู้เล่น..."
                          aria-label="ค้นหาชื่อผู้เล่นในห้องรอคอย"
                          className="w-full min-h-[38px] pl-8 pr-8 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                        {lobbyPlayerSearch && (
                          <button
                            type="button"
                            onClick={() => setLobbyPlayerSearch('')}
                            aria-label="ล้างคำค้นหาผู้เล่น"
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-0.5"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}

                    {roomState.players.length === 0 ? (
                      <div className="flex-1 flex flex-col items-center justify-center text-center px-3 py-10 border border-dashed border-slate-700 rounded-2xl space-y-1.5">
                        <p className="text-sm text-slate-300 font-semibold">
                          ยังไม่มีผู้เล่นในห้อง
                        </p>
                        <p className="text-xs text-slate-400">
                          รายชื่อจะปรากฏที่นี่ทันทีเมื่อมีผู้เล่นเข้าร่วม
                        </p>
                      </div>
                    ) : filteredLobbyPlayers.length === 0 ? (
                      <div className="flex-1 flex flex-col items-center justify-center text-center px-3 py-10 border border-dashed border-slate-700 rounded-2xl space-y-1">
                        <p className="text-sm text-slate-300 font-semibold">
                          ไม่พบชื่อ "{lobbyPlayerSearch}"
                        </p>
                        <p className="text-xs text-slate-400">
                          ลองพิมพ์คำค้นหาอื่นหรือกดปุ่มล้างคำค้นหา
                        </p>
                      </div>
                    ) : (
                      <div className="flex-1 max-h-[460px] lg:max-h-[640px] overflow-y-auto space-y-2 pr-1">
                        {filteredLobbyPlayers.map(renderLobbyPlayerRow)}
                      </div>
                    )}
                  </section>

                  {/* Single Mode Right Panel: Character Pose Cards Window */}
                  <div className="lg:col-span-6 min-w-0 flex">
                    <LobbyPoseStage
                      players={roomState.players}
                      roomCode={roomState.code}
                      mode={roomState.mode}
                    />
                  </div>
                </>
              )}
            </main>
          );
        })()}

        {/* PHASE: QUESTION & REVEAL */}
        {(roomState.phase === 'QUESTION' || roomState.phase === 'REVEAL') && q && (
          <main className="flex-1 min-h-0 max-w-6xl w-full mx-auto px-4 sm:px-6 py-3 sm:py-4 flex flex-col justify-between gap-3">
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 transition-all duration-300">
                <div
                  className={`font-bold text-indigo-300 transition-all duration-300 ${
                    roomState.phase === 'REVEAL'
                      ? 'text-sm sm:text-lg'
                      : 'text-base sm:text-xl lg:text-2xl'
                  }`}
                >
                  คำถามข้อที่ {roomState.currentQuestionIndex + 1} จาก {roomState.totalQuestions}
                </div>
                <div
                  className={`font-mono tabular-nums transition-all duration-300 ${
                    roomState.phase === 'REVEAL'
                      ? 'text-base sm:text-xl font-bold text-slate-200'
                      : 'text-lg sm:text-2xl lg:text-[1.75rem] font-extrabold text-white'
                  }`}
                >
                  ส่งคำตอบแล้ว {roomState.answeredCount} / {roomState.totalPlayers} คน
                </div>
              </div>

              <div className="flex items-center gap-4">
                <CountdownClock remainingSec={roomState.remainingSec} size="lg" />
              </div>
            </div>

            <div
              className={`flex-1 min-h-0 grid gap-3 items-stretch ${
                roomState.phase === 'REVEAL' ? 'grid-cols-1 md:grid-cols-12' : 'grid-cols-1'
              }`}
            >
              <div
                className={`${
                  roomState.phase === 'REVEAL'
                    ? 'md:col-span-7 items-center md:items-start text-center md:text-left px-5 sm:px-6 py-3'
                    : 'items-center text-center px-5 sm:px-8 py-4'
                } min-h-0 rounded-2xl sm:rounded-3xl bg-slate-800/80 border border-slate-700 flex flex-col justify-center gap-2.5 overflow-hidden transition-all duration-300`}
              >
                <h2
                  className={`shrink-0 font-extrabold text-white text-balance transition-all duration-300 ${
                    roomState.phase === 'REVEAL'
                      ? 'text-lg sm:text-xl lg:text-2xl leading-snug'
                      : 'text-2xl sm:text-3xl lg:text-4xl xl:text-[2.6rem] leading-tight'
                  }`}
                >
                  {q.text}
                </h2>
                <MediaStage
                  imageUrl={q.imageUrl}
                  videoUrl={q.videoUrl}
                  hostPhase={roomState.phase === 'REVEAL' ? 'REVEAL' : 'QUESTION'}
                  align={roomState.phase === 'REVEAL' ? 'left' : 'center'}
                />
              </div>

              {roomState.phase === 'REVEAL' && (
                <div className="md:col-span-5 min-h-0 rounded-2xl sm:rounded-3xl bg-slate-800/70 border border-slate-700 p-4 flex flex-col justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm sm:text-base font-bold text-slate-200 shrink-0">
                    <BarChart3 className="w-4 h-4 text-indigo-400" />
                    <span>สถิติการตอบของผู้เล่นในข้อนี้</span>
                  </div>
                  <div className="flex-1 min-h-[120px] grid grid-cols-4 gap-3 items-end">
                    {([0, 1, 2, 3] as AnswerIndex[]).map((idx) => {
                      const count = roomState.answerCounts[idx];
                      const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                      const isCorrect = q.correctIndex === idx;
                      const style = ANSWER_STYLES[idx];
                      return (
                        <div key={idx} className="flex flex-col items-center h-full justify-end gap-1.5">
                          <span className="font-mono tabular-nums text-xs font-bold text-slate-200">
                            {count} ({pct}%)
                          </span>
                          <div className="w-full max-w-[64px] flex-1 min-h-[56px] max-h-32 bg-slate-900 rounded-t-lg flex items-end overflow-hidden">
                            <div
                              className={`w-full ${style.barClass} ${
                                count === 0 ? 'opacity-25' : isCorrect ? 'opacity-100' : 'opacity-50'
                              } transition-all duration-300`}
                              style={{ height: count === 0 ? '4px' : `${Math.max(14, pct)}%` }}
                            />
                          </div>
                          <span className="text-xs font-bold text-slate-300 flex items-center gap-1 shrink-0">
                            {style.letter}
                            {isCorrect && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="shrink-0 grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
              {([0, 1, 2, 3] as AnswerIndex[]).map((idx) => {
                const style = ANSWER_STYLES[idx];
                const isReveal = roomState.phase === 'REVEAL';
                const isCorrect = q.correctIndex === idx;

                return (
                  <div
                    key={idx}
                    className={`rounded-2xl px-4 py-3 flex items-center justify-between gap-3 transition-all ${style.bgClass} ${
                      isReveal
                        ? isCorrect
                          ? 'ring-4 ring-emerald-300 shadow-xl'
                          : 'opacity-40'
                        : ''
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-xl bg-black/20 flex items-center justify-center shrink-0">
                        <AnswerShapeIcon index={idx} className="w-4 h-4" />
                      </span>
                      <span className="font-bold text-sm sm:text-base lg:text-lg leading-snug line-clamp-2">
                        {style.letter}. {q.options[idx]}
                      </span>
                    </div>
                    {isReveal && isCorrect && (
                      <span className="inline-flex items-center gap-1 bg-white text-emerald-700 font-extrabold text-xs px-2.5 py-1 rounded-lg shrink-0">
                        <Check className="w-4 h-4" />
                        คำตอบที่ถูก
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setRoomError(null);
                  if (roomState.phase === 'QUESTION') {
                    lastHostBatchWriteAtRef.current = Date.now();
                    void hostRevealCurrentQuestion({
                      code: activeRoomCode,
                      quiz: activeLiveQuiz,
                      questionIndex: roomState.currentQuestionIndex,
                      questionEndsAt: roomState.questionEndsAt,
                      players: playersDocs,
                      answers: answersDocs,
                      targetPhase: 'ENDED',
                    }).catch((err) => {
                      setRoomError(
                        err instanceof Error ? err.message : 'ไม่สามารถจบเกมและสรุปผลได้'
                      );
                    });
                  } else {
                    void hostTransitionPhase({
                      code: activeRoomCode,
                      phase: 'ENDED',
                      quiz: activeLiveQuiz,
                      currentQuestionIndex: roomState.currentQuestionIndex,
                      players: playersDocs,
                    }).catch((err) => {
                      setRoomError(
                        err instanceof Error ? err.message : 'ไม่สามารถจบเกมและสรุปผลได้'
                      );
                    });
                  }
                }}
                className="min-h-[44px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-semibold"
              >
                จบเกมและสรุปผล
              </button>

              {roomState.phase === 'QUESTION' ? (
                <button
                  type="button"
                  data-testid="host-reveal-btn"
                  onClick={() => {
                    setRoomError(null);
                    revealingQuestionRef.current = roomState.currentQuestionIndex;
                    lastHostBatchWriteAtRef.current = Date.now();
                    void hostRevealCurrentQuestion({
                      code: activeRoomCode,
                      quiz: activeLiveQuiz,
                      questionIndex: roomState.currentQuestionIndex,
                      questionEndsAt: roomState.questionEndsAt,
                      players: playersDocs,
                      answers: answersDocs,
                      targetPhase: 'REVEAL',
                    }).catch((err) => {
                      revealingQuestionRef.current = null;
                      setRoomError(
                        err instanceof Error ? err.message : 'ไม่สามารถเฉลยคำตอบได้'
                      );
                    });
                  }}
                  className="min-h-[44px] px-6 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold inline-flex items-center gap-2"
                >
                  <span>เฉลยคำตอบทันที</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="host-leaderboard-btn"
                  onClick={() => {
                    soundFx.unlock();
                    setRoomError(null);
                    const isFinalQuestion =
                      roomState.currentQuestionIndex >= roomState.totalQuestions - 1;
                    const nextPhase = isFinalQuestion
                      ? playersDocs.length > 0
                        ? 'SHOWCASE'
                        : 'ENDED'
                      : 'LEADERBOARD';
                    void hostTransitionPhase({
                      code: activeRoomCode,
                      phase: nextPhase,
                      quiz: activeLiveQuiz,
                      currentQuestionIndex: roomState.currentQuestionIndex,
                      players: playersDocs,
                    }).catch((err) => {
                      setRoomError(
                        err instanceof Error ? err.message : 'ไม่สามารถเปลี่ยนหน้าแสดงผลได้'
                      );
                    });
                  }}
                  className="min-h-[44px] px-6 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold inline-flex items-center gap-2"
                >
                  <Trophy className="w-4 h-4" />
                  <span>
                    {roomState.currentQuestionIndex >= roomState.totalQuestions - 1
                      ? 'สรุปผลผู้ชนะทั้งหมด'
                      : 'แสดงตารางจัดอันดับสด'}
                  </span>
                </button>
              )}
            </div>
          </main>
        )}

        {/* PHASE: LEADERBOARD */}
        {roomState.phase === 'LEADERBOARD' && (
          <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-8 py-8 space-y-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-2xl font-extrabold text-white">
                  อันดับคะแนนหลังจบข้อที่ {roomState.currentQuestionIndex + 1}
                </h2>
                <p className="text-sm text-slate-400">
                  ถ่ายทอดสดไปยังหน้าจอผู้เล่นทุกคนแบบเรียลไทม์ผ่าน Firebase
                </p>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  data-testid="host-end-game-btn"
                  onClick={() => {
                    setRoomError(null);
                    void hostTransitionPhase({
                      code: activeRoomCode,
                      phase: 'ENDED',
                      quiz: activeLiveQuiz,
                      currentQuestionIndex: roomState.currentQuestionIndex,
                      players: playersDocs,
                    }).catch((err) => {
                      setRoomError(
                        err instanceof Error ? err.message : 'ไม่สามารถจบเกมและสรุปผลได้'
                      );
                    });
                  }}
                  className="min-h-[44px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-sm"
                >
                  จบเกมและสรุปผล
                </button>
                <button
                  type="button"
                  data-testid="host-next-question-btn"
                  disabled={startingGame}
                  onClick={() => {
                    if (startingGameRef.current) return;
                    startingGameRef.current = true;
                    setStartingGame(true);
                    setRoomError(null);
                    lastHostBatchWriteAtRef.current = Date.now();
                    void hostStartOrAdvanceQuestion({
                      code: activeRoomCode,
                      quiz: activeLiveQuiz,
                      questionIndex: roomState.currentQuestionIndex + 1,
                      players: playersDocs,
                    })
                      .then(() => {
                        setNowMs(getSyncedServerNowMs());
                      })
                      .catch((err) => {
                        setRoomError(
                          err instanceof Error
                            ? err.message
                            : 'ไม่สามารถไปคำถามข้อถัดไปได้ กรุณาลองใหม่อีกครั้ง'
                        );
                      })
                      .finally(() => {
                        startingGameRef.current = false;
                        setStartingGame(false);
                      });
                  }}
                  className="min-h-[44px] px-6 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-bold text-sm inline-flex items-center gap-2 shrink-0"
                >
                  {startingGame ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <span>ข้อถัดไป</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </div>

            {roomState.mode === 'team' && (
              <TeamBattleBoard
                players={roomState.players}
                scoringMethod={roomState.teamScoringMethod}
                teamNames={roomState.teamNames}
                compact={true}
              />
            )}

            <LeaderboardStage
              players={roomState.players}
              totalQuestions={roomState.currentQuestionIndex + 1}
              mode={roomState.mode}
              teamNames={roomState.teamNames}
              darkSurface={true}
            />
          </main>
        )}

        {/* PHASE: SHOWCASE (SUSPENSEFUL MODERATOR-ONLY 3 -> 2 -> 1 AWARD CEREMONY) */}
        {roomState.phase === 'SHOWCASE' && (
          <AwardShowcaseStage
            quizTitle={roomState.quizTitle}
            totalPlayers={roomState.totalPlayers}
            players={roomState.players}
            mode={roomState.mode}
            scoringMethod={roomState.teamScoringMethod}
            teamNames={roomState.teamNames}
            muted={muted}
            onComplete={() => {
              setRoomError(null);
              void hostTransitionPhase({
                code: activeRoomCode,
                phase: 'ENDED',
                quiz: activeLiveQuiz,
                currentQuestionIndex: roomState.currentQuestionIndex,
                players: playersDocs,
              }).catch((err) => {
                setRoomError(
                  err instanceof Error ? err.message : 'ไม่สามารถเปลี่ยนเข้าสู่หน้าสรุปผลได้'
                );
              });
            }}
          />
        )}

        {/* PHASE: ENDED */}
        {roomState.phase === 'ENDED' && (
          <main
            data-testid="moderator-ended-stage"
            className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-white">
                  สรุปผลการแข่งขันทั้งหมด
                </h2>
                <p className="text-sm text-slate-400">
                  {roomState.quizTitle} · ผู้เล่นทั้งหมด {roomState.totalPlayers} คน
                  {roomState.mode === 'team'
                    ? ` · โหมด Team Battle (${
                        resolveTeamScoringMethod(roomState.teamScoringMethod) === 'average'
                          ? 'คะแนนเฉลี่ย/คน'
                          : 'คะแนนรวม'
                      })`
                    : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    const csv = exportResultsToCsv(
                      roomState.players,
                      roomState.quizTitle,
                      roomState.totalQuestions,
                      roomState.mode,
                      {
                        teamNames: roomState.teamNames,
                        teamScoringMethod: roomState.teamScoringMethod,
                      }
                    );
                    downloadTextFile(`quiz-results-${roomState.code}.csv`, csv);
                  }}
                  className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold inline-flex items-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  <span>ส่งออกผลคะแนน (CSV)</span>
                </button>
                <button
                  type="button"
                  data-testid="host-reopen-room-btn"
                  disabled={launchingRoom}
                  onClick={() =>
                    void handleLaunchRoom(activeLiveQuiz, roomState.mode, {
                      previousPlayers: playersDocs,
                      previousRoomCode: activeRoomCode,
                      teamScoringMethod: roomState.teamScoringMethod,
                      teamNames: roomState.teamNames,
                    })
                  }
                  className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-sm font-bold inline-flex items-center gap-2"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>{launchingRoom ? 'กำลังเปิดห้องรอบใหม่...' : 'เปิดห้องรอบใหม่'}</span>
                </button>
                <button
                  type="button"
                  data-testid="host-fireworks-btn"
                  onClick={() => {
                    soundFx.unlock();
                    soundFx.playPodiumFanfare();
                    setFireworksBurstKey((k) => k + 1);
                  }}
                  className="min-h-[44px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold inline-flex items-center gap-2 shadow-lg shadow-amber-500/20 transition-colors"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>จุดพลุฉลอง</span>
                </button>
              </div>
            </div>

            {roomState.mode === 'team' && (
              <TeamBattleBoard
                players={roomState.players}
                showWinner={true}
                showMvp={true}
                scoringMethod={roomState.teamScoringMethod}
                teamNames={roomState.teamNames}
              />
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7">
                <PodiumStage
                  players={roomState.players}
                  mode={roomState.mode}
                  teamNames={roomState.teamNames}
                  fireworksBurstKey={fireworksBurstKey}
                  darkSurface={true}
                />
              </div>
              <div className="lg:col-span-5">
                <LeaderboardStage
                  players={roomState.players}
                  totalQuestions={roomState.totalQuestions}
                  mode={roomState.mode}
                  teamNames={roomState.teamNames}
                  isFinal={true}
                  hidePodium={true}
                  darkSurface={true}
                />
              </div>
            </div>
          </main>
        )}
      </div>
    );
  }

  // Hidden shared CSV file input used in both Library and Editor headers
  const csvFileInput = (
    <input
      ref={csvInputRef}
      type="file"
      accept=".csv,text/csv"
      onChange={handleCsvImport}
      className="hidden"
      aria-label="อัปโหลดไฟล์คำถาม CSV"
    />
  );

  // Irreversible delete confirmation modal shared between Library and Editor
  const deleteConfirmModal = pendingDelete ? (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => setPendingDelete(null)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-confirm-title"
        data-testid="delete-confirm-dialog"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl bg-white border border-slate-200 shadow-2xl p-6 space-y-5"
      >
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5 min-w-0">
            <h2
              id="delete-confirm-title"
              className="text-lg font-extrabold text-slate-900"
            >
              {pendingDelete.kind === 'quiz'
                ? 'ยืนยันการลบชุดคำถาม?'
                : `ยืนยันการลบคำถามข้อที่ ${pendingDelete.index + 1}?`}
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              คุณต้องการลบข้อมูลนี้จริงหรือไม่?{' '}
              <span className="font-bold text-rose-600">
                หากลบแล้วจะไม่สามารถนำข้อมูลกลับมาได้อีก
              </span>
            </p>
          </div>
        </div>

        <div className="rounded-2xl bg-slate-50 border border-slate-200 px-4 py-3 text-sm">
          {pendingDelete.kind === 'quiz' ? (
            <div className="space-y-0.5">
              <div className="font-bold text-slate-900 truncate">{pendingDelete.title}</div>
              <div className="text-xs text-slate-500">
                จำนวน {pendingDelete.questionCount} ข้อ
              </div>
            </div>
          ) : (
            <div className="font-medium text-slate-800 line-clamp-2">
              {pendingDelete.text}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 pt-1">
          <button
            type="button"
            data-testid="cancel-delete-btn"
            onClick={() => setPendingDelete(null)}
            className="min-h-[42px] px-5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-bold transition-colors"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            data-testid="confirm-delete-btn"
            onClick={handleConfirmDelete}
            className="min-h-[42px] px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold inline-flex items-center gap-2 shadow-sm transition-colors"
          >
            <Trash2 className="w-4 h-4" />
            <span>ยืนยันลบข้อมูล</span>
          </button>
        </div>
      </div>
    </div>
  ) : null;

  // =========================================================================
  // MODERATOR LEVEL 1: QUIZ COVER GALLERY (หน้าปกชุดคำถามแต่ละชุด)
  // =========================================================================
  if (panelMode === 'LIBRARY') {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
        {csvFileInput}
        {deleteConfirmModal}
        <MatchHistoryModal
          open={historyModalOpen}
          loading={loadingHistory}
          records={matchHistory}
          onClose={() => setHistoryModalOpen(false)}
          onDelete={handleDeleteMatchHistory}
          onExportCsv={(filename, csv) => downloadTextFile(filename, csv)}
        />

        {/* Header with buttons firmly aligned to the top-right */}
        <header className="border-b border-slate-200 bg-white px-4 sm:px-8 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <button
              type="button"
              onClick={onBackHome}
              className="min-h-[38px] px-3 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>หน้าแรก</span>
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-xl font-extrabold text-slate-900 truncate">
                คลังชุดคำถามสำหรับ Moderator
              </h1>
              <p className="text-xs text-slate-500 truncate">
                คลิกที่หน้าปกชุดคำถามเพื่อสร้าง แก้ไขคำถาม หรือเปิดห้องแข่งขัน (สูงสุด {MAX_PLAYERS_PER_ROOM} คน/ห้อง)
              </p>
            </div>
          </div>

          <div className="w-full lg:w-auto lg:ml-auto flex flex-wrap lg:flex-nowrap items-center justify-end gap-2 lg:shrink-0">
            {authReady && !user && (
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                disabled={signingIn}
                className="min-h-[38px] px-3 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <LogIn className="w-4 h-4" />
                <span>{signingIn ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ Google'}</span>
              </button>
            )}
            {user && (
              <div className="min-h-[38px] flex items-center gap-2 px-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
                <span className="truncate max-w-[120px]">
                  {user.displayName || user.email}
                </span>
                <button
                  type="button"
                  onClick={() => void signOutUser()}
                  title="ออกจากระบบ"
                  className="text-slate-500 hover:text-rose-600"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              data-testid="open-match-history-btn"
              onClick={() => setHistoryModalOpen(true)}
              className="min-h-[38px] px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <History className="w-4 h-4 text-indigo-600" />
              <span>
                ประวัติการแข่งขัน{matchHistory.length > 0 ? ` (${matchHistory.length})` : ''}
              </span>
            </button>

            <button
              type="button"
              onClick={() => downloadTextFile('quiz-template.csv', '\uFEFF' + SAMPLE_CSV_TEMPLATE)}
              className="min-h-[38px] px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4 text-slate-500" />
              <span>ตัวอย่าง CSV</span>
            </button>
            <button
              type="button"
              onClick={() => csvInputRef.current?.click()}
              className="min-h-[38px] px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Upload className="w-4 h-4 text-indigo-600" />
              <span>นำเข้าไฟล์ CSV</span>
            </button>
            <button
              type="button"
              data-testid="create-new-quiz-btn"
              onClick={handleCreateNewQuizSet}
              className="min-h-[38px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-sm whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>สร้างชุดคำถามใหม่</span>
            </button>
          </div>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-7 space-y-6">
          {(roomError || authError) && (
            <div
              role="alert"
              className="rounded-xl px-4 py-3 text-sm font-medium border bg-red-50 border-red-200 text-red-800"
            >
              {roomError || authError}
            </div>
          )}
          {csvNotice && (
            <div
              role="status"
              className={`rounded-xl px-4 py-3 text-sm font-medium border ${
                csvNotice.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {csvNotice.text}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                ชุดคำถามของคุณ ({quizSets.length} ชุด)
              </h2>
              <p className="text-xs text-slate-500">
                กดที่หน้าปกเพื่อเข้าไปสร้างหรือแก้ไขคำถาม หรือเลือกโหมดก่อนกดเปิดห้องแข่ง
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
              <span className="text-xs font-bold text-slate-600">โหมดห้องแข่งขัน:</span>
              <div
                role="group"
                aria-label="เลือกโหมดการเล่นสำหรับเปิดห้อง"
                data-testid="room-mode-toggle"
                className="inline-flex rounded-xl bg-white p-1 border border-slate-200 shadow-xs"
              >
                <button
                  type="button"
                  data-testid="room-mode-single"
                  onClick={() => setSelectedRoomMode('single')}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                    selectedRoomMode === 'single'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <User className="w-3.5 h-3.5" />
                  <span>Single (เดี่ยว)</span>
                </button>
                <button
                  type="button"
                  data-testid="room-mode-team"
                  onClick={() => setSelectedRoomMode('team')}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                    selectedRoomMode === 'team'
                      ? 'bg-amber-500 text-slate-950 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Swords className="w-3.5 h-3.5" />
                  <span>Team Battle (2 ทีม)</span>
                </button>
              </div>

              {selectedRoomMode === 'team' && (
                <div
                  role="group"
                  aria-label="เลือกวิธีคิดคะแนนทีมก่อนเปิดห้อง"
                  data-testid="prelaunch-team-scoring-toggle"
                  className="inline-flex rounded-xl bg-white p-1 border border-slate-200 shadow-xs"
                >
                  <button
                    type="button"
                    data-testid="prelaunch-scoring-total"
                    onClick={() => setSelectedTeamScoringMethod('total')}
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold transition-colors ${
                      selectedTeamScoringMethod === 'total'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    คะแนนรวม
                  </button>
                  <button
                    type="button"
                    data-testid="prelaunch-scoring-average"
                    onClick={() => setSelectedTeamScoringMethod('average')}
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold transition-colors ${
                      selectedTeamScoringMethod === 'average'
                        ? 'bg-amber-500 text-slate-950 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    เฉลี่ยต่อคน
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {quizSets.map((item, idx) => {
              const coverImg =
                item.coverImageUrl?.trim() ||
                item.questions.find((q) => Boolean(q.imageUrl?.trim()))?.imageUrl;
              const gradient = COVER_GRADIENTS[idx % COVER_GRADIENTS.length];
              const totalSec = item.questions.reduce((acc, q) => acc + (q.timeLimitSec || 20), 0);
              const totalMin = Math.max(1, Math.ceil(totalSec / 60));

              return (
                <article
                  key={item.id}
                  data-testid={`quiz-cover-card-${item.id}`}
                  className="group rounded-3xl bg-white border border-slate-200 overflow-hidden shadow-sm hover:shadow-md hover:border-indigo-300 transition-all flex flex-col"
                >
                  {/* Clickable Cover Image / Banner */}
                  <button
                    type="button"
                    onClick={() => handleOpenQuizEditor(item.id)}
                    className="relative w-full aspect-[16/9] text-left overflow-hidden focus:outline-none"
                  >
                    {coverImg ? (
                      <>
                        <img
                          src={coverImg}
                          alt={item.title}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/35 to-transparent" />
                      </>
                    ) : (
                      <div className={`w-full h-full bg-gradient-to-br ${gradient} p-5 flex flex-col justify-between relative`}>
                        <div className="w-11 h-11 rounded-2xl bg-white/15 backdrop-blur-sm border border-white/25 flex items-center justify-center">
                          <BookOpen className="w-5 h-5 text-white" />
                        </div>
                        <div className="absolute -right-6 -bottom-6 w-32 h-32 rounded-full bg-white/10" />
                        <div className="absolute right-8 top-4 w-12 h-12 rounded-2xl rotate-12 bg-white/10" />
                      </div>
                    )}

                    {/* Cover Overlay Badges & Title */}
                    <div className="absolute top-3 right-3 flex items-center gap-1.5">
                      <span className="px-2.5 py-1 rounded-lg bg-slate-950/70 backdrop-blur-sm text-white text-xs font-bold inline-flex items-center gap-1">
                        <Layers className="w-3.5 h-3.5 text-indigo-300" />
                        <span>{item.questions.length} ข้อ</span>
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-slate-950/70 backdrop-blur-sm text-white text-xs font-semibold inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-emerald-300" />
                        <span>~{totalMin} นาที</span>
                      </span>
                    </div>

                    <div className="absolute inset-x-0 bottom-0 p-4 text-white">
                      <h3 className="font-extrabold text-lg leading-snug line-clamp-2 drop-shadow-sm">
                        {item.title}
                      </h3>
                    </div>
                  </button>

                  {/* Card Details + Quick Actions */}
                  <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                    <p className="text-sm text-slate-600 line-clamp-2">
                      {item.description || 'คลิกที่หน้าปกเพื่อเพิ่มหรือแก้ไขคำถาม รูปภาพ และวิดีโอประกอบ'}
                    </p>

                    <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        data-testid={`open-quiz-editor-${item.id}`}
                        onClick={() => handleOpenQuizEditor(item.id)}
                        className="flex-1 min-h-[40px] px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5 text-indigo-600" />
                        <span>สร้าง/แก้ไขคำถาม</span>
                      </button>

                      <button
                        type="button"
                        data-testid={idx === 0 ? 'host-launch-room' : `host-launch-room-${item.id}`}
                        onClick={() => void handleLaunchRoom(item)}
                        disabled={launchingRoom || signingIn}
                        className="flex-1 min-h-[40px] px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>{launchingRoom ? 'กำลังเปิด...' : 'เปิดห้องแข่ง'}</span>
                      </button>

                      {quizSets.length > 1 && (
                        <button
                          type="button"
                          data-testid={`delete-quiz-btn-${item.id}`}
                          onClick={() =>
                            setPendingDelete({
                              kind: 'quiz',
                              quizId: item.id,
                              title: item.title,
                              questionCount: item.questions.length,
                            })
                          }
                          aria-label={`ลบชุดคำถาม ${item.title}`}
                          className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 text-slate-400 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}

            {/* Create New Quiz Cover Card */}
            <button
              type="button"
              onClick={handleCreateNewQuizSet}
              className="min-h-[260px] rounded-3xl border-2 border-dashed border-slate-300 hover:border-indigo-400 hover:bg-indigo-50/40 p-6 flex flex-col items-center justify-center text-center gap-3 transition-colors group"
            >
              <div className="w-12 h-12 rounded-2xl bg-indigo-100 text-indigo-600 group-hover:bg-indigo-600 group-hover:text-white flex items-center justify-center transition-colors">
                <Plus className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <div className="font-extrabold text-base text-slate-900">
                  สร้างชุดคำถามใหม่
                </div>
                <div className="text-xs text-slate-500">
                  สร้างชุดคำถามใหม่ตั้งแต่ต้น ใส่รูปภาพและวิดีโอได้ไม่จำกัด
                </div>
              </div>
            </button>
          </div>
        </main>
      </div>
    );
  }

  // =========================================================================
  // MODERATOR LEVEL 2: QUIZ BUILDER & CSV MANAGER (เมื่อกดเข้าหน้าปกชุดคำถาม)
  // =========================================================================
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {csvFileInput}
      {deleteConfirmModal}

      {/* Top Header with buttons firmly aligned to the top-right */}
      <header className="border-b border-slate-200 bg-white px-4 sm:px-6 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            data-testid="back-to-library-btn"
            onClick={() => {
              setPanelMode('LIBRARY');
              setCsvNotice(null);
            }}
            className="min-h-[38px] px-3 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>กลับไปที่คลัง</span>
          </button>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900 truncate">
              {quiz.title || 'แก้ไขชุดคำถาม'}
            </h1>
            <p className="text-xs text-slate-500 truncate">
              แก้ไขคำถาม ตัวเลือก รูปภาพ/วิดีโอ หรืออัปโหลด CSV ({quiz.questions.length} ข้อ)
            </p>
          </div>
        </div>

        <div className="w-full lg:w-auto lg:ml-auto flex flex-wrap lg:flex-nowrap items-center justify-end gap-2 lg:shrink-0">
          {authReady && !user && (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              disabled={signingIn}
              className="min-h-[38px] px-2.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>{signingIn ? 'กำลังเข้าสู่ระบบ...' : 'Google'}</span>
            </button>
          )}
          {user && (
            <div className="min-h-[38px] flex items-center gap-1.5 px-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
              <span className="truncate max-w-[100px]">
                {user.displayName || user.email}
              </span>
              <button
                type="button"
                onClick={() => void signOutUser()}
                title="ออกจากระบบ"
                className="text-slate-500 hover:text-rose-600"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => csvInputRef.current?.click()}
            className="min-h-[38px] px-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-indigo-600" />
            <span>นำเข้า CSV</span>
          </button>
          <button
            type="button"
            onClick={() => downloadTextFile('quiz-template.csv', '\uFEFF' + SAMPLE_CSV_TEMPLATE)}
            className="min-h-[38px] px-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500" />
            <span>ตัวอย่าง CSV</span>
          </button>
          <button
            type="button"
            onClick={() => downloadTextFile('quiz-questions.csv', exportQuizToCsv(quiz.questions))}
            className="min-h-[38px] px-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            <span>ส่งออก CSV</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSaveQuiz()}
            disabled={savingQuiz}
            className="min-h-[38px] px-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5 text-indigo-600" />
            <span>{savingQuiz ? 'กำลังบันทึก...' : 'บันทึก'}</span>
          </button>
          <div
            role="group"
            aria-label="เลือกโหมดการเล่นสำหรับเปิดห้อง"
            data-testid="editor-room-mode-toggle"
            className="inline-flex rounded-xl bg-slate-100 p-0.5 border border-slate-200 shrink-0"
          >
            <button
              type="button"
              data-testid="editor-room-mode-single"
              onClick={() => setSelectedRoomMode('single')}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition-colors ${
                selectedRoomMode === 'single'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              <span>Single</span>
            </button>
            <button
              type="button"
              data-testid="editor-room-mode-team"
              onClick={() => setSelectedRoomMode('team')}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition-colors ${
                selectedRoomMode === 'team'
                  ? 'bg-amber-500 text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Swords className="w-3.5 h-3.5" />
              <span>Team Battle</span>
            </button>
          </div>
          <button
            type="button"
            data-testid="host-launch-room"
            onClick={() => void handleLaunchRoom()}
            disabled={launchingRoom || signingIn}
            className="min-h-[38px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-sm whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{launchingRoom ? 'กำลังเปิดห้อง...' : 'เปิดห้องแข่งขัน'}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 space-y-5">
        {(roomError || authError) && (
          <div
            role="alert"
            className="rounded-xl px-4 py-3 text-sm font-medium border bg-red-50 border-red-200 text-red-800"
          >
            {roomError || authError}
          </div>
        )}
        {csvNotice && (
          <div
            role="status"
            className={`rounded-xl px-4 py-3 text-sm font-medium border ${
              csvNotice.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {csvNotice.text}
          </div>
        )}

        {/* Quiz Title, Description & Cover Image Card */}
        <section className="rounded-2xl bg-white border border-slate-200 p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-4">
            <label htmlFor="quiz-title" className="block text-xs font-bold text-slate-600 mb-1.5">
              ชื่อชุดคำถาม
            </label>
            <input
              id="quiz-title"
              type="text"
              maxLength={120}
              value={quiz.title}
              onChange={(e) => setActiveQuiz((prev) => ({ ...prev, title: e.target.value }))}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-slate-900 font-semibold text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              placeholder="เช่น ศึกชิงเจ้าความรู้ทั่วไป"
            />
          </div>
          <div className="lg:col-span-4">
            <label htmlFor="quiz-desc" className="block text-xs font-bold text-slate-600 mb-1.5">
              คำอธิบายสั้นๆ
            </label>
            <input
              id="quiz-desc"
              type="text"
              maxLength={300}
              value={quiz.description}
              onChange={(e) => setActiveQuiz((prev) => ({ ...prev, description: e.target.value }))}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              placeholder="รายละเอียดเพิ่มเติมสำหรับชุดคำถาม"
            />
          </div>
          <div className="lg:col-span-4">
            <span className="block text-xs font-bold text-slate-600 mb-1.5">
              ภาพหน้าปกชุดคำถาม (ไม่เกิน 500KB)
            </span>
            <div className="flex items-center gap-2.5">
              <div className="w-20 h-[42px] rounded-xl overflow-hidden border border-slate-200 bg-gradient-to-br from-indigo-600 via-violet-600 to-purple-700 flex items-center justify-center shrink-0">
                {quiz.coverImageUrl?.trim() ? (
                  <img
                    src={quiz.coverImageUrl}
                    alt="ภาพหน้าปกชุดคำถาม"
                    data-testid="quiz-cover-preview"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <BookOpen className="w-4 h-4 text-white/85" />
                )}
              </div>
              <label className="flex-1 min-h-[42px] px-3.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors">
                <ImageIcon className="w-4 h-4 text-indigo-600 shrink-0" />
                <span className="truncate">
                  {uploadingMedia === 'cover'
                    ? 'กำลังย่อรูป...'
                    : quiz.coverImageUrl?.trim()
                    ? 'เปลี่ยนรูปหน้าปก'
                    : 'อัปโหลดรูปหน้าปก'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  data-testid="upload-cover-input"
                  className="hidden"
                  onChange={(e) => {
                    void handleMediaFileUpload('cover', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
              {quiz.coverImageUrl?.trim() && (
                <button
                  type="button"
                  data-testid="remove-cover-btn"
                  onClick={() => setActiveQuiz((prev) => ({ ...prev, coverImageUrl: '' }))}
                  aria-label="ลบภาพหน้าปกชุดคำถาม"
                  className="min-h-[42px] px-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold whitespace-nowrap shrink-0"
                >
                  ลบรูป
                </button>
              )}
            </div>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Question List Sidebar */}
          <aside className="lg:col-span-4 rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-slate-900 text-base">
                รายการคำถาม ({quiz.questions.length} ข้อ)
              </h2>
              <button
                type="button"
                onClick={addQuestion}
                className="min-h-[36px] px-3 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold inline-flex items-center gap-1"
              >
                <Plus className="w-4 h-4" />
                <span>เพิ่มข้อ</span>
              </button>
            </div>

            <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
              {quiz.questions.map((item, idx) => {
                const active = idx === selectedIdx;
                return (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors ${
                      active
                        ? 'bg-indigo-50 border-indigo-300'
                        : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedIdx(idx)}
                      className="flex-1 text-left min-w-0 py-1"
                    >
                      <div className="text-xs font-bold text-indigo-700">
                        ข้อที่ {idx + 1} · {item.timeLimitSec} วิ
                      </div>
                      <div className="text-sm font-medium text-slate-900 truncate">
                        {item.text.trim() || '(ยังไม่ได้กรอกคำถาม)'}
                      </div>
                    </button>
                    {quiz.questions.length > 1 && (
                      <button
                        type="button"
                        data-testid={`delete-question-btn-${idx}`}
                        onClick={() =>
                          setPendingDelete({
                            kind: 'question',
                            index: idx,
                            text: item.text.trim() || `คำถามข้อที่ ${idx + 1}`,
                          })
                        }
                        aria-label={`ลบคำถามข้อที่ ${idx + 1}`}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>

          {/* Question Editor */}
          {activeQuestion && (
            <section className="lg:col-span-8 rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-extrabold text-slate-900">
                  แก้ไขคำถามข้อที่ {selectedIdx + 1}
                </h2>
                <div className="flex items-center gap-2">
                  <label htmlFor="q-time-limit" className="text-xs font-bold text-slate-600">
                    เวลาตอบคำถาม:
                  </label>
                  <select
                    id="q-time-limit"
                    value={activeQuestion.timeLimitSec}
                    onChange={(e) => updateQuestion({ timeLimitSec: Number(e.target.value) })}
                    className="px-3 py-1.5 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value={10}>10 วินาที</option>
                    <option value={15}>15 วินาที</option>
                    <option value={20}>20 วินาที</option>
                    <option value={30}>30 วินาที</option>
                    <option value={45}>45 วินาที</option>
                    <option value={60}>60 วินาที</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="q-text" className="block text-xs font-bold text-slate-600 mb-1.5">
                  ข้อความคำถาม
                </label>
                <textarea
                  id="q-text"
                  rows={2}
                  maxLength={500}
                  value={activeQuestion.text}
                  onChange={(e) => updateQuestion({ text: e.target.value })}
                  placeholder="พิมพ์คำถามความรู้ทั่วไปที่นี่..."
                  className="w-full px-4 py-3 rounded-xl border border-slate-300 text-slate-900 font-semibold text-base focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* Image & Video Media Inputs */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label htmlFor="q-image-url" className="block text-xs font-bold text-slate-600">
                    รูปภาพประกอบ (URL หรืออัปโหลดไฟล์ ย่ออัตโนมัติไม่เกิน 500KB)
                  </label>
                  <div className="flex gap-2">
                    {activeQuestion.imageUrl?.startsWith('data:image/') ? (
                      <div className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs sm:text-sm font-medium flex items-center justify-between gap-2">
                        <span className="truncate">
                          อัปโหลดรูป Base64 แล้ว (
                          {Math.max(1, Math.round((activeQuestion.imageUrl.length * 0.75) / 1024))} KB)
                        </span>
                        <button
                          type="button"
                          onClick={() => updateQuestion({ imageUrl: '' })}
                          className="text-xs font-bold text-rose-600 hover:text-rose-700 whitespace-nowrap shrink-0"
                        >
                          ลบรูป
                        </button>
                      </div>
                    ) : (
                      <input
                        id="q-image-url"
                        type="text"
                        value={activeQuestion.imageUrl || ''}
                        onChange={(e) => updateQuestion({ imageUrl: e.target.value })}
                        placeholder="https://... หรืออัปโหลดรูป"
                        className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    )}
                    <label className="min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                      <ImageIcon className="w-4 h-4" />
                      <span>{uploadingMedia === 'image' ? 'กำลังย่อรูป...' : 'อัปโหลด'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        data-testid="upload-image-input"
                        className="hidden"
                        onChange={(e) => {
                          void handleMediaFileUpload('image', e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                </div>

                <div className="space-y-2">
                  <label htmlFor="q-video-url" className="block text-xs font-bold text-slate-600">
                    วิดีโอประกอบ (YouTube / MP4 URL หรืออัปโหลด)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="q-video-url"
                      type="text"
                      value={activeQuestion.videoUrl || ''}
                      onChange={(e) => updateQuestion({ videoUrl: e.target.value })}
                      placeholder="https://youtube.com/... หรือไฟล์ MP4"
                      className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <label className="min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                      <VideoIcon className="w-4 h-4" />
                      <span>{uploadingMedia === 'video' ? 'กำลังอัปโหลด' : 'อัปโหลด'}</span>
                      <input
                        type="file"
                        accept="video/*"
                        className="hidden"
                        onChange={(e) => {
                          void handleMediaFileUpload('video', e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                </div>
              </div>

              {(activeQuestion.imageUrl || activeQuestion.videoUrl) && (
                <div className="rounded-2xl bg-slate-900 p-3">
                  <MediaStage
                    imageUrl={activeQuestion.imageUrl}
                    videoUrl={activeQuestion.videoUrl}
                    compact={true}
                  />
                </div>
              )}

              {/* 4 Answer Choices + Correct Answer Toggle */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-600">
                    ตัวเลือกคำตอบ 4 ข้อ (คลิกปุ่ม "คำตอบที่ถูก" เพื่อกำหนดเฉลย)
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {([0, 1, 2, 3] as AnswerIndex[]).map((optIdx) => {
                    const style = ANSWER_STYLES[optIdx];
                    const isCorrect = activeQuestion.correctIndex === optIdx;
                    return (
                      <div
                        key={optIdx}
                        className={`rounded-2xl border p-3 space-y-2 transition-colors ${
                          isCorrect
                            ? 'bg-emerald-50/70 border-emerald-400 ring-1 ring-emerald-400'
                            : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold ${style.bgClass}`}
                          >
                            <AnswerShapeIcon index={optIdx} className="w-3.5 h-3.5" />
                            <span>ตัวเลือก {style.letter}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => updateQuestion({ correctIndex: optIdx })}
                            aria-pressed={isCorrect}
                            className={`min-h-[32px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition-colors ${
                              isCorrect
                                ? 'bg-emerald-600 text-white'
                                : 'bg-white border border-slate-300 text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>{isCorrect ? 'คำตอบที่ถูก' : 'ตั้งเป็นเฉลย'}</span>
                          </button>
                        </div>

                        <input
                          type="text"
                          maxLength={200}
                          value={activeQuestion.options[optIdx]}
                          onChange={(e) => updateOption(optIdx, e.target.value)}
                          aria-label={`ตัวเลือก ${style.letter}`}
                          placeholder={`กรอกคำตอบ ${style.letter}`}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
};
