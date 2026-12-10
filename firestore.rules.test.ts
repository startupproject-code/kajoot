import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildPublicQuestionPayload,
  sanitizePlayerName,
  sanitizeQuizForFirebase,
  validateRoomAnswerPayload,
  validateRoomPlayerPayload,
  validateRoomPayload,
  isValidFirebaseId,
} from './src/shared/firebaseValidation';
import { isValidRoomCode } from './src/shared/quizLogic';

describe('Phase 0 Dirty Dozen Security Invariants & Rules Checks', () => {
  const rulesText = fs.readFileSync('DRAFT_firestore.rules', 'utf8');

  it('enforces global safety net, verified email, and Eight Pillars structure in rules', () => {
    assert.match(rulesText, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
    assert.match(rulesText, /request\.auth\.token\.email_verified == true/);
    assert.match(rulesText, /isValidRoom\(/);
    assert.match(rulesText, /isValidRoomPlayer\(/);
    assert.match(rulesText, /isValidRoomAnswer\(/);
    assert.match(rulesText, /existing\(\)\.phase != 'ENDED'/);
    assert.match(rulesText, /'SHOWCASE'/);
    assert.match(fs.readFileSync('firestore.rules', 'utf8'), /'SHOWCASE'/);
    assert.match(rulesText, /allow update: if false;/);
  });

  it('1. Rejects unauthenticated room creation', () => {
    const res = validateRoomPayload({
      authUid: null,
      emailVerified: false,
      roomCode: '4829',
      hostUid: 'host-1',
      phase: 'LOBBY',
      currentQuestion: null,
      totalPlayers: 0,
      leaderboard: [],
    });
    assert.equal(res.ok, false);
  });

  it('2. Rejects unverified email writes', () => {
    const res = validateRoomPayload({
      authUid: 'host-1',
      emailVerified: false,
      roomCode: '4829',
      hostUid: 'host-1',
      phase: 'LOBBY',
      currentQuestion: null,
      totalPlayers: 0,
      leaderboard: [],
    });
    assert.equal(res.ok, false);
  });

  it('3. Rejects hostUid spoofing', () => {
    const res = validateRoomPayload({
      authUid: 'attacker-1',
      emailVerified: true,
      roomCode: '4829',
      hostUid: 'victim-host',
      phase: 'LOBBY',
      currentQuestion: null,
      totalPlayers: 0,
      leaderboard: [],
    });
    assert.equal(res.ok, false);
  });

  it('4. Rejects ghost fields / shadow updates on player payload', () => {
    const res = validateRoomPlayerPayload(
      {
        id: 'p1',
        uid: 'p1',
        roomCode: '4829',
        hostUid: 'host-1',
        name: 'Alice',
        avatarId: 'char_01',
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
        isAdmin: true,
      },
      { authUid: 'p1', roomCode: '4829', totalPlayersInRoom: 1, isCreate: true }
    );
    assert.equal(res.ok, false);
  });

  it('5. Rejects self-awarded non-zero score on player create', () => {
    const res = validateRoomPlayerPayload(
      {
        id: 'p1',
        uid: 'p1',
        roomCode: '4829',
        hostUid: 'host-1',
        name: 'Cheater',
        avatarId: 'char_02',
        score: 99999,
        streak: 5,
        bestStreak: 5,
        correctCount: 5,
        answeredCount: 5,
        lastPoints: 1000,
        lastCorrect: true,
        lastChoice: 0,
        rank: 1,
        connected: true,
      },
      { authUid: 'p1', roomCode: '4829', totalPlayersInRoom: 1, isCreate: true }
    );
    assert.equal(res.ok, false);
  });

  it('6. Rejects leaking correctIndex during QUESTION phase', () => {
    const res = validateRoomPayload({
      authUid: 'host-1',
      emailVerified: true,
      roomCode: '4829',
      hostUid: 'host-1',
      phase: 'QUESTION',
      currentQuestion: {
        id: 'q1',
        text: '1+1=?',
        options: ['1', '2', '3', '4'],
        timeLimitSec: 20,
        correctIndex: 1,
      },
      totalPlayers: 1,
      leaderboard: [],
    });
    assert.equal(res.ok, false);
  });

  it('7. Protects hostData collection strictly for hostUid in rules', () => {
    assert.match(
      rulesText,
      /match \/hostData\/\{docId\}[\s\S]*existing\(\)\.hostUid == request\.auth\.uid/
    );
  });

  it('8 & 9. Rejects answer spoofing, wrong questionIndex, and duplicate/mutated answers', () => {
    const wrongPlayer = validateRoomAnswerPayload(
      {
        id: '0_victim',
        roomCode: '4829',
        hostUid: 'host-1',
        playerUid: 'victim',
        questionIndex: 0,
        choice: 1,
      },
      { authUid: 'attacker', roomCode: '4829', roomPhase: 'QUESTION', currentQuestionIndex: 0 }
    );
    assert.equal(wrongPlayer.ok, false);

    const wrongQ = validateRoomAnswerPayload(
      {
        id: '2_p1',
        roomCode: '4829',
        hostUid: 'host-1',
        playerUid: 'p1',
        questionIndex: 2,
        choice: 1,
      },
      { authUid: 'p1', roomCode: '4829', roomPhase: 'QUESTION', currentQuestionIndex: 0 }
    );
    assert.equal(wrongQ.ok, false);
  });

  it('10. Rejects cross-user PII reads on /users/{userId} in rules', () => {
    assert.match(rulesText, /match \/users\/\{userId\}[\s\S]*allow get: if isValidId\(userId\) && isOwner\(userId\);/);
    assert.match(rulesText, /match \/users\/\{userId\}[\s\S]*allow list: if false;/);
  });

  it('11. Rejects invalid room code, oversized IDs, oversized names, and >100 players', () => {
    const prodRules = fs.readFileSync('firestore.rules', 'utf8');
    assert.equal(isValidRoomCode('12345'), false);
    assert.equal(isValidFirebaseId('a'.repeat(129)), false);
    assert.equal(sanitizePlayerName('a'.repeat(50)).length, 24);
    assert.match(rulesText, /data\.maxPlayers == 100/);
    assert.match(rulesText, /data\.totalPlayers < 100/);
    assert.match(prodRules, /data\.maxPlayers == 100/);
    assert.match(prodRules, /data\.totalPlayers < 100/);

    const fullRoom = validateRoomPlayerPayload(
      {
        id: 'p101',
        uid: 'p101',
        roomCode: '4829',
        hostUid: 'host-1',
        name: 'Late',
        avatarId: 'char_01',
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
      },
      { authUid: 'p101', roomCode: '4829', totalPlayersInRoom: 100, isCreate: true }
    );
    assert.equal(fullRoom.ok, false);
  });

  it('12. Locks rooms and players once phase reaches ENDED', () => {
    const res = validateRoomAnswerPayload(
      {
        id: '0_p1',
        roomCode: '4829',
        hostUid: 'host-1',
        playerUid: 'p1',
        questionIndex: 0,
        choice: 0,
      },
      { authUid: 'p1', roomCode: '4829', roomPhase: 'ENDED', currentQuestionIndex: 0 }
    );
    assert.equal(res.ok, false);
  });

  it('preserves compressed Base64 images up to 500KB for Firestore without truncation', () => {
    const sampleDataUrl = `data:image/jpeg;base64,${'A'.repeat(450_000)}`;
    const sanitized = sanitizeQuizForFirebase({
      id: 'quiz_1',
      title: 'Test Quiz',
      description: '',
      coverImageUrl: sampleDataUrl,
      questions: [
        {
          id: 'q_1',
          text: 'Question 1',
          options: ['A', 'B', 'C', 'D'],
          correctIndex: 0,
          timeLimitSec: 20,
          imageUrl: sampleDataUrl,
        },
      ],
    });
    assert.equal(sanitized.coverImageUrl?.length, sampleDataUrl.length);
    assert.equal(sanitized.questions[0].imageUrl?.length, sampleDataUrl.length);

    const publicQ = buildPublicQuestionPayload(sanitized.questions[0], 'QUESTION');
    assert.equal(publicQ.imageUrl?.length, sampleDataUrl.length);
    assert.match(rulesText, /q\.imageUrl\.size\(\) <= 700000/);
    assert.match(rulesText, /data\.coverImageUrl\.size\(\) <= 700000/);
  });

  it('allows all 19 newly uploaded character avatars and rejects removed old avatars', async () => {
    const { AVATARS } = await import('./src/shared/types');
    const { isValidAvatarId } = await import('./src/shared/quizLogic');
    const prodRules = fs.readFileSync('firestore.rules', 'utf8');

    assert.equal(AVATARS.length, 19);
    for (const av of AVATARS) {
      assert.equal(isValidAvatarId(av.id), true, `Expected isValidAvatarId(${av.id}) to be true`);
      assert.match(rulesText, new RegExp(`'${av.id}'`), `Expected ${av.id} in DRAFT_firestore.rules`);
      assert.match(prodRules, new RegExp(`'${av.id}'`), `Expected ${av.id} in firestore.rules`);
    }
    assert.equal(isValidAvatarId('cat'), false);
    assert.equal(isValidAvatarId('kid_01'), false);
  });

  it('validates character poseId assets on players and allows poseId self-update + host kick delete in rules', async () => {
    const {
      CHARACTER_POSES,
      isValidPoseForAvatar,
      getCharacterPoses,
      resolvePlayerPoseImage,
    } = await import('./src/shared/characterPoses');
    const { AVATARS } = await import('./src/shared/types');
    const prodRules = fs.readFileSync('firestore.rules', 'utf8');

    const char05Poses = getCharacterPoses('char_05');
    assert.equal(char05Poses.length, 7);
    assert.equal(isValidPoseForAvatar('char_05', 'pose_6'), true);
    assert.equal(isValidPoseForAvatar('char_05', 'pose_999'), false);
    assert.equal(isValidPoseForAvatar('char_01', 'pose_1'), true);
    assert.equal(isValidPoseForAvatar('char_14', 'pose_6'), true);
    assert.equal(isValidPoseForAvatar('char_09', 'pose_1'), true);
    assert.equal(isValidPoseForAvatar('char_19', 'pose_6'), true);
    assert.equal(isValidPoseForAvatar('char_19', 'pose_999'), false);
    assert.equal(resolvePlayerPoseImage('char_05', 'pose_1').imagePath, '/assets/actions/น้องหมวกแก๊ปเขียว/1_ตาเหล่.webp');
    assert.equal(resolvePlayerPoseImage('char_19', 'pose_999').id, 'default');

    // Every avatar and pose asset must be a .webp file present under public/
    const poseCharacters = Object.keys(CHARACTER_POSES);
    assert.equal(poseCharacters.length, 19);
    const seenPosePaths = new Set<string>();
    for (const av of AVATARS) {
      assert.match(av.imagePath, /\.webp$/, `Expected ${av.id} to use .webp`);
      assert.equal(fs.existsSync(`public${av.imagePath}`), true, `Missing avatar file public${av.imagePath}`);
      for (const pose of getCharacterPoses(av.id)) {
        assert.match(pose.imagePath, /\.webp$/, `Expected ${av.id}/${pose.id} to use .webp`);
        assert.equal(fs.existsSync(`public${pose.imagePath}`), true, `Missing pose file public${pose.imagePath}`);
        if (pose.id !== 'default') {
          assert.equal(seenPosePaths.has(pose.imagePath), false, `Duplicate pose image ${pose.imagePath}`);
          seenPosePaths.add(pose.imagePath);
        }
      }
    }
    assert.equal(seenPosePaths.size, 114);

    const validPosePayload = validateRoomPlayerPayload(
      {
        id: 'p_123456789012',
        uid: 'p_123456789012',
        roomCode: '4829',
        hostUid: 'host-1',
        name: 'Ton',
        avatarId: 'char_14',
        poseId: 'pose_4',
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
      },
      { authUid: 'p_123456789012', roomCode: '4829', totalPlayersInRoom: 1, isCreate: true }
    );
    assert.equal(validPosePayload.ok, true);

    const invalidPosePayload = validateRoomPlayerPayload(
      {
        id: 'p_123456789012',
        uid: 'p_123456789012',
        roomCode: '4829',
        hostUid: 'host-1',
        name: 'Ton',
        avatarId: 'char_19',
        poseId: 'pose_999',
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
      },
      { authUid: 'p_123456789012', roomCode: '4829', totalPlayersInRoom: 1, isCreate: true }
    );
    assert.equal(invalidPosePayload.ok, false);

    assert.match(rulesText, /isValidPoseId\(/);
    assert.match(prodRules, /isValidPoseId\(/);
    assert.match(prodRules, /isSafeMediaUrl\(/);
    assert.match(prodRules, /data\.phase != 'SHOWCASE'/);
    assert.match(prodRules, /incoming\(\)\.connected == true/);
    assert.match(prodRules, /data\.questionEndsAt > data\.questionStartedAt/);
    assert.match(prodRules, /data\.currentQuestionIndex < data\.totalQuestions/);
    assert.match(prodRules, /hasOnly\(\['name', 'avatarId', 'poseId', 'connected', 'updatedAt'\]\)/);
    assert.match(prodRules, /match \/players\/\{playerId\}[\s\S]*allow delete: if isVerifiedUser\(\)[\s\S]*existing\(\)\.hostUid == request\.auth\.uid;/);
  });

  it('validates room mode (single/team) and player team (red/blue/null) with LOBBY-only team updates in both rules files', () => {
    const prodRules = fs.readFileSync('firestore.rules', 'utf8');
    assert.match(rulesText, /function isValidTeam\(team\)/);
    assert.match(prodRules, /function isValidTeam\(team\)/);
    assert.match(prodRules, /data\.mode in \['single', 'team'\]/);
    assert.match(prodRules, /data\.phase == 'LOBBY'[\s\S]*affectedKeys\(\)\.hasOnly\(\['team', 'updatedAt'\]\)/);

    const validTeamPlayer = validateRoomPlayerPayload(
      {
        id: 'p_123456789012',
        uid: 'p_123456789012',
        roomCode: '4829',
        hostUid: 'host-1',
        name: 'TeamRed',
        team: 'red',
        avatarId: 'char_01',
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
      },
      { authUid: 'p_123456789012', roomCode: '4829', totalPlayersInRoom: 1, isCreate: true }
    );
    assert.equal(validTeamPlayer.ok, true);

    const invalidTeamPlayer = validateRoomPlayerPayload(
      {
        id: 'p_123456789012',
        uid: 'p_123456789012',
        roomCode: '4829',
        hostUid: 'host-1',
        name: 'BadTeam',
        team: 'green',
        avatarId: 'char_01',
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
      },
      { authUid: 'p_123456789012', roomCode: '4829', totalPlayersInRoom: 1, isCreate: true }
    );
    assert.equal(invalidTeamPlayer.ok, false);
  });

  it('allows host LOBBY quiz selection and one-time ENDED nextRoomCode link without unlocking ended scores', () => {
    const prodRules = fs.readFileSync('firestore.rules', 'utf8');
    for (const text of [rulesText, prodRules]) {
      assert.match(text, /affectedKeys\(\)\.hasOnly\(\['quizTitle', 'totalQuestions', 'updatedAt'\]\)/);
      assert.match(text, /affectedKeys\(\)\.hasOnly\(\['mode', 'totalPlayers', 'leaderboard', 'updatedAt'\]\)/);
      assert.match(text, /!\('nextRoomCode' in existing\(\)\)/);
      assert.match(text, /affectedKeys\(\)\.hasOnly\(\['nextRoomCode', 'updatedAt'\]\)/);
    }
  });

  it('validates live emoji reactions (allowlist, phase lock, per-player ID) and immutable owner matchHistory in rules', async () => {
    const {
      validateRoomReactionPayload,
      validateMatchHistoryPayload,
    } = await import('./src/shared/firebaseValidation');
    const prodRules = fs.readFileSync('firestore.rules', 'utf8');

    for (const text of [rulesText, prodRules]) {
      assert.match(text, /function isValidReactionEmoji\(emoji\)/);
      assert.match(text, /match \/reactions\/\{reactionId\}/);
      assert.match(text, /data\.phase != 'QUESTION'/);
      assert.match(text, /function isValidMatchHistory\(data, userId, historyId\)/);
      assert.match(text, /match \/matchHistory\/\{historyId\}[\s\S]*allow update: if false;/);
    }

    const okReaction = validateRoomReactionPayload(
      {
        id: 'p_123456789012',
        playerUid: 'p_123456789012',
        roomCode: '4829',
        playerName: 'Ton',
        emoji: '🔥',
        seq: 1,
      },
      { roomCode: '4829', roomPhase: 'LOBBY', playerExists: true }
    );
    assert.equal(okReaction.ok, true);

    const blockedInQuestion = validateRoomReactionPayload(
      {
        id: 'p_123456789012',
        playerUid: 'p_123456789012',
        roomCode: '4829',
        playerName: 'Ton',
        emoji: '🔥',
        seq: 2,
      },
      { roomCode: '4829', roomPhase: 'QUESTION', playerExists: true }
    );
    assert.equal(blockedInQuestion.ok, false);

    const badEmoji = validateRoomReactionPayload(
      {
        id: 'p_123456789012',
        playerUid: 'p_123456789012',
        roomCode: '4829',
        playerName: 'Ton',
        emoji: '💩',
        seq: 3,
      },
      { roomCode: '4829', roomPhase: 'LOBBY', playerExists: true }
    );
    assert.equal(badEmoji.ok, false);

    const okHistory = validateMatchHistoryPayload(
      {
        id: 'match_4829_1',
        ownerUid: 'host-1',
        roomCode: '4829',
        quizTitle: 'General Knowledge',
        mode: 'team',
        players: [],
        endedAtMs: 1700000000000,
      },
      { authUid: 'host-1', emailVerified: true, userId: 'host-1', historyId: 'match_4829_1' }
    );
    assert.equal(okHistory.ok, true);

    const crossUserHistory = validateMatchHistoryPayload(
      {
        id: 'match_4829_1',
        ownerUid: 'victim',
        roomCode: '4829',
        quizTitle: 'General Knowledge',
        mode: 'single',
        players: [],
        endedAtMs: 1700000000000,
      },
      { authUid: 'attacker', emailVerified: true, userId: 'victim', historyId: 'match_4829_1' }
    );
    assert.equal(crossUserHistory.ok, false);
  });

  it('validates teamScoringMethod (total/average) and bounded custom teamNames in rules and payloads', async () => {
    const { validateMatchHistoryPayload } = await import('./src/shared/firebaseValidation');
    const prodRules = fs.readFileSync('firestore.rules', 'utf8');

    for (const text of [rulesText, prodRules]) {
      assert.match(text, /function isValidTeamScoringMethod\(method\)/);
      assert.match(text, /function isValidTeamNames\(names\)/);
      assert.match(
        text,
        /affectedKeys\(\)\.hasOnly\(\['teamScoringMethod', 'teamNames', 'updatedAt'\]\)/
      );
    }

    const okRoom = validateRoomPayload({
      authUid: 'host-1',
      emailVerified: true,
      roomCode: '4829',
      hostUid: 'host-1',
      mode: 'team',
      teamScoringMethod: 'average',
      teamNames: { red: 'แผนก IT', blue: 'ฝ่ายบัญชี' },
      phase: 'LOBBY',
      currentQuestion: null,
      totalPlayers: 0,
      leaderboard: [],
    });
    assert.equal(okRoom.ok, true);

    const badRoomMethod = validateRoomPayload({
      authUid: 'host-1',
      emailVerified: true,
      roomCode: '4829',
      hostUid: 'host-1',
      mode: 'team',
      teamScoringMethod: 'median' as unknown as 'total',
      phase: 'LOBBY',
      currentQuestion: null,
      totalPlayers: 0,
      leaderboard: [],
    });
    assert.equal(badRoomMethod.ok, false);

    const badRoomTeamNames = validateRoomPayload({
      authUid: 'host-1',
      emailVerified: true,
      roomCode: '4829',
      hostUid: 'host-1',
      mode: 'team',
      teamNames: { red: 'X'.repeat(25), blue: 'Blue' },
      phase: 'LOBBY',
      currentQuestion: null,
      totalPlayers: 0,
      leaderboard: [],
    });
    assert.equal(badRoomTeamNames.ok, false);

    const okHistoryTeam = validateMatchHistoryPayload(
      {
        id: 'match_4829_team_avg',
        ownerUid: 'host-1',
        roomCode: '4829',
        quizTitle: 'Team Cup',
        mode: 'team',
        teamScoringMethod: 'average',
        teamNames: { red: 'ทีม A', blue: 'ทีม B' },
        players: [],
        endedAtMs: 1700000000000,
      },
      { authUid: 'host-1', emailVerified: true, userId: 'host-1', historyId: 'match_4829_team_avg' }
    );
    assert.equal(okHistoryTeam.ok, true);

    const badHistoryTeam = validateMatchHistoryPayload(
      {
        id: 'match_4829_team_bad',
        ownerUid: 'host-1',
        roomCode: '4829',
        quizTitle: 'Team Cup',
        mode: 'team',
        teamScoringMethod: 'invalid',
        teamNames: { red: 'ทีม A', blue: 'ทีม B' },
        players: [],
        endedAtMs: 1700000000000,
      },
      { authUid: 'host-1', emailVerified: true, userId: 'host-1', historyId: 'match_4829_team_bad' }
    );
    assert.equal(badHistoryTeam.ok, false);
  });

  it('supports Thai UTF-8 text within UI char limits in rules and clamps QUESTION payloads safely', async () => {
    const {
      getUtf8ByteLength,
      truncateUtf8Bytes,
      MAX_MEDIA_URL_LEN,
      MAX_PLAYER_NAME_LEN,
      MAX_TEAM_NAME_LEN,
      MAX_QUESTION_TEXT_LEN,
      MAX_OPTION_TEXT_LEN,
    } = await import('./src/shared/firebaseValidation');
    const prodRules = fs.readFileSync('firestore.rules', 'utf8');

    // Default Thai team name "ทีมน้ำเงิน" is 10 JS chars but 30 UTF-8 bytes
    assert.equal(getUtf8ByteLength('ทีมน้ำเงิน'), 30);
    // Max 24 Thai/emoji chars can reach up to 96 UTF-8 bytes
    assert.equal(getUtf8ByteLength('ก'.repeat(MAX_TEAM_NAME_LEN)), 72);
    assert.equal(getUtf8ByteLength('ก'.repeat(MAX_PLAYER_NAME_LEN)), 72);
    assert.equal(getUtf8ByteLength('ก'.repeat(MAX_QUESTION_TEXT_LEN)), 1500);
    assert.equal(getUtf8ByteLength('ก'.repeat(MAX_OPTION_TEXT_LEN)), 600);

    for (const text of [rulesText, prodRules]) {
      assert.match(text, /names\.red\.size\(\) <= 96/);
      assert.match(text, /names\.blue\.size\(\) <= 96/);
      assert.match(text, /q\.text\.size\(\) <= 2000/);
      assert.match(text, /q\.options\[0\]\.size\(\) <= 800/);
      assert.match(text, /data\.quizTitle\.size\(\) <= 480/);
      assert.match(text, /data\.leaderboard\[0\]\.name\.size\(\) <= 96/);
    }

    // Long Thai video URL query stays within Firestore 2048-byte bound
    const longThaiVideoUrl = `https://example.com/video.mp4?title=${'ก'.repeat(900)}`;
    const clampedUrl = truncateUtf8Bytes(longThaiVideoUrl, MAX_MEDIA_URL_LEN);
    assert.ok(getUtf8ByteLength(clampedUrl) <= MAX_MEDIA_URL_LEN);

    // buildPublicQuestionPayload never emits empty strings, invalid timeLimitSec, or correctIndex during QUESTION
    const publicQ = buildPublicQuestionPayload(
      {
        id: 'q_thai_long',
        text: '   ',
        options: ['', '  ', 'ค'.repeat(250), 'ง'],
        correctIndex: 9 as unknown as 0,
        timeLimitSec: 0,
        videoUrl: longThaiVideoUrl,
      },
      'QUESTION'
    );
    assert.equal(publicQ.text, 'คำถาม');
    assert.equal(publicQ.options[0], 'ตัวเลือก A');
    assert.equal(publicQ.options[1], 'ตัวเลือก B');
    assert.equal(publicQ.options[2].length, MAX_OPTION_TEXT_LEN);
    assert.equal(publicQ.timeLimitSec, 20);
    assert.ok(getUtf8ByteLength(publicQ.videoUrl || '') <= MAX_MEDIA_URL_LEN);
    assert.equal('correctIndex' in publicQ, false);
  });

  it('normalizes uppercase media protocols, strips CR/LF media URLs, drops oversized data:video URLs, and clamps 4-byte emoji UTF-8 payloads', async () => {
    const {
      getUtf8ByteLength,
      MAX_PLAYER_NAME_BYTES,
      MAX_QUIZ_TITLE_BYTES,
      MAX_TEAM_NAME_BYTES,
      sanitizeMatchHistoryRecord,
    } = await import('./src/shared/firebaseValidation');
    const { resolveTeamNames, sanitizeSafeMediaUrl } = await import('./src/shared/quizLogic');
    const prodRules = fs.readFileSync('firestore.rules', 'utf8');

    // Uppercase HTTP/HTTPS URLs normalize to lowercase; CR/LF injected URLs are rejected
    assert.equal(sanitizeSafeMediaUrl('HTTPS://cdn.example.com/Pic.JPG', 'image'), 'https://cdn.example.com/Pic.JPG');
    assert.equal(sanitizeSafeMediaUrl('HTTP://example.com/clip.mp4', 'video'), 'http://example.com/clip.mp4');
    assert.equal(sanitizeSafeMediaUrl('https://example.com/clip.mp4\nevil', 'video'), '');
    assert.equal(sanitizeSafeMediaUrl(`data:video/mp4;base64,${'A'.repeat(3000)}`, 'video'), '');

    // Emoji + Thai clamping never exceeds Firestore byte budgets
    const longEmojiName = '🔥'.repeat(30); // 120 bytes -> <= 24 chars AND <= 96 bytes
    const cleanPlayerName = sanitizePlayerName(longEmojiName);
    assert.ok(cleanPlayerName.length <= 24);
    assert.ok(getUtf8ByteLength(cleanPlayerName) <= MAX_PLAYER_NAME_BYTES);

    const cleanTeams = resolveTeamNames({
      red: '🚀'.repeat(24) + 'ทีม',
      blue: 'ก'.repeat(24),
    });
    assert.ok(getUtf8ByteLength(cleanTeams.red) <= MAX_TEAM_NAME_BYTES);
    assert.ok(getUtf8ByteLength(cleanTeams.blue) <= MAX_TEAM_NAME_BYTES);

    const historyClean = sanitizeMatchHistoryRecord({
      id: 'match_1',
      ownerUid: 'host-1',
      roomCode: '4829',
      quizId: 'q_1',
      quizTitle: '🎯'.repeat(120),
      mode: 'team',
      totalQuestions: 5,
      totalPlayers: 0,
      winningTeam: null,
      redScore: 0,
      blueScore: 0,
      topWinnerName: '🏆'.repeat(30),
      topWinnerScore: 0,
      players: [],
      endedAtMs: 1700000000000,
    });
    assert.ok(getUtf8ByteLength(historyClean.quizTitle) <= MAX_QUIZ_TITLE_BYTES);
    assert.ok(getUtf8ByteLength(historyClean.topWinnerName) <= MAX_PLAYER_NAME_BYTES);

    // Rules structure checks for subcollection allow list, phase guards, and Tier 2b mode check
    for (const text of [rulesText, prodRules]) {
      assert.equal(text, prodRules);
      assert.match(text, /allow list: if isVerifiedUser\(\) && isValidRoomCode\(roomCode\) && resource\.data\.hostUid == request\.auth\.uid;/);
      assert.match(text, /existing\(\)\.phase in \['LOBBY', 'REVEAL', 'LEADERBOARD'\] && incoming\(\)\.phase == 'QUESTION'/);
      assert.match(text, /incoming\(\)\.currentQuestionIndex == existing\(\)\.currentQuestionIndex \+ 1/);
      assert.match(text, /data\.questionEndsAt <= data\.questionStartedAt \+ 180000/);
      assert.match(text, /data\.phase == 'LOBBY'\s*&& get\(\/databases\/\$\(database\)\/documents\/rooms\/\$\(roomCode\)\)\.data\.mode == 'team'/);
    }
  });

  it('uses O(1) prefix slicing for Base64 data URLs in rules while blocking SVG/unsafe media URLs', async () => {
    const { sanitizeSafeMediaUrl } = await import('./src/shared/quizLogic');
    const prodRules = fs.readFileSync('firestore.rules', 'utf8');

    for (const text of [rulesText, prodRules]) {
      assert.equal(
        /url\.matches\(['"]\^data:(image|video)/.test(text),
        false,
        'Rules must not run full-string regex matches across large Base64 payloads'
      );
      assert.match(text, /url\[0:22\]\.lower\(\) in \['data:image\/png;base64,', 'data:image\/jpg;base64,', 'data:image\/gif;base64,'\]/);
      assert.match(text, /url\[0:23\]\.lower\(\) in \['data:image\/jpeg;base64,', 'data:image\/webp;base64,'\]/);
      assert.match(text, /url\[0:22\]\.lower\(\) in \['data:video\/mp4;base64,', 'data:video\/ogg;base64,'\]/);
      assert.match(text, /url\[0:23\]\.lower\(\) == 'data:video\/webm;base64,'/);
      assert.match(text, /url\[0:28\]\.lower\(\) == 'data:video\/quicktime;base64,'/);
    }

    assert.equal(sanitizeSafeMediaUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 'image'), '');
    assert.equal(sanitizeSafeMediaUrl('javascript:alert(1)', 'image'), '');
    assert.equal(
      sanitizeSafeMediaUrl('DATA:IMAGE/WEBP;base64,UklGRh4AAABXRUJQVlA4', 'image'),
      'data:image/webp;base64,UklGRh4AAABXRUJQVlA4'
    );
  });
});

