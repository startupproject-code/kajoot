# QuizArena Live — Security Specification

## 1. Data Invariants
1. **Identity & Verification Invariant**: Moderator accounts, private user profiles (`/users/{userId}`), saved quizzes (`/users/{userId}/quizzes/{quizId}`), room lifecycle controls (`/rooms/{roomCode}`), and answer keys (`/rooms/{roomCode}/hostData/{docId}`) strictly require an authenticated user with a verified email (`request.auth != null && request.auth.token.email_verified == true`). Guest players join live rooms via 4-digit PIN / QR code without Google Sign-In (`players/{playerId}` and `answers/{answerId}` allow bounded guest writes).
2. **PII Isolation Invariant**: User email addresses and account details live exclusively under `/users/{userId}` and are readable/writable only by `userId == request.auth.uid`. Public room state (`/rooms/{roomCode}`), player docs (`/rooms/{roomCode}/players/{playerId}`), and answers contain zero PII.
3. **Host Authority & Answer Key Isolation**: Quiz answer keys (`correctIndex` for all questions) live under `/rooms/{roomCode}/hostData/{docId}` readable only by `hostUid`. During `phase == 'QUESTION'`, `rooms/{roomCode}.currentQuestion` must omit `correctIndex` and include valid `questionStartedAt` / `questionEndsAt` (`questionEndsAt > questionStartedAt`).
4. **Score Integrity Invariant (Tiered Identity)**: Players can only create their own player doc with zeroed initial stats (`score == 0`, `streak == 0`, `bestStreak == 0`, `correctCount == 0`, `answeredCount == 0`, `lastPoints == 0`, `lastCorrect == null`, `lastChoice == null`, `rank == 1`, `connected == true`) and may only update `name`, `avatarId`, `poseId` (`default` or `pose_1`..`pose_6`), `connected`, and `updatedAt`. Only the Room Host (`hostUid`) may update player scores, streaks, ranks, or remove disconnected/kicked players.
5. **Immutable Single-Submission Answer Invariant**: Answer IDs must equal `${questionIndex}_${playerUid}` and can only be created once while the parent room exists in `phase == 'QUESTION'` for the matching `currentQuestionIndex` and an active player document exists. Updates to existing answers are forbidden (`allow update: if false`).
6. **100-Player Capacity & Terminal Lock**: Rooms cap `maxPlayers == 100`, `totalPlayers <= 100`, and `leaderboard.size() <= 100`. Player creation is blocked once `phase == 'SHOWCASE'` or `phase == 'ENDED'`. Once a room reaches `phase == 'ENDED'`, no further updates to the room, its players, or its answers are permitted.
7. **Server Timestamp & Safe Media URL Integrity**: `createdAt`, `updatedAt`, `joinedAt`, and `submittedAt` must equal `request.time`. Media fields (`coverImageUrl`, `imageUrl`, `videoUrl`) reject `javascript:` and `data:image/svg+xml` payloads.
8. **Bounded Live Reaction Invariant**: Guest reactions live at `/rooms/{roomCode}/reactions/{playerUid}` (at most 1 document per joined player, `<= 100` docs per room), accept only curated allowlisted emojis, and are blocked while `room.phase == 'QUESTION'`.
9. **Immutable Owner-Only Match History Invariant**: Completed match snapshots under `/users/{userId}/matchHistory/{historyId}` are readable, creatable, and deletable exclusively by the verified owner (`ownerUid == userId == request.auth.uid`) and cannot be edited after creation (`allow update: if false`).
10. **Host-Only Team Configuration Invariant**: `teamScoringMethod` (`'total'` | `'average'`) and `teamNames` (`red`/`blue`, 1–24 chars each) may only be configured by the verified Room Host (`hostUid == request.auth.uid`) during `phase == 'LOBBY'` (or at room creation), and remain locked once the match starts.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Room Create**: `request.auth == null` creating `/rooms/4829` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: `request.auth.token.email_verified == false` writing `/users/{uid}` -> `PERMISSION_DENIED`.
3. **Host UID Spoofing**: Creating `/rooms/4829` with `hostUid: "victim-uid"` != `request.auth.uid` -> `PERMISSION_DENIED`.
4. **Ghost Field / Shadow Update**: Creating or updating `/rooms/4829/players/{uid}` with extra field `isAdmin: true` or invalid `poseId` -> `PERMISSION_DENIED`.
5. **Self-Awarded Score Cheat**: Player updating own `/rooms/4829/players/{uid}` with `score: 99999` or `rank: 1` -> `PERMISSION_DENIED`.
6. **Leaking Correct Answer Early**: Host updating `/rooms/4829` to `phase: "QUESTION"` with `currentQuestion.correctIndex: 1` -> `PERMISSION_DENIED`.
7. **Non-Host Answer Key Snooping**: Player calling `get` on `/rooms/4829/hostData/quiz` -> `PERMISSION_DENIED`.
8. **Answer Spoof / Double Submit**: Player creating `/rooms/4829/answers/0_otherUid` or submitting for `questionIndex: 2` when room is on `currentQuestionIndex: 0` -> `PERMISSION_DENIED`.
9. **Answer Mutation After Lock**: Player updating `/rooms/4829/answers/0_{uid}` to change `choice` -> `PERMISSION_DENIED`.
10. **PII Cross-User Read**: User A calling `get` on `/users/userB` -> `PERMISSION_DENIED`.
11. **Room Capacity / Oversized ID Poisoning**: Creating `/rooms/invalid_123456` or `/rooms/4829/players/{uid}` when `room.totalPlayers >= 100`, `room.phase == 'SHOWCASE'`, or `name.length > 24` -> `PERMISSION_DENIED`.
12. **Post-ENDED Terminal Mutation**: Host or player attempting to mutate `/rooms/4829` or `/rooms/4829/players/{uid}` after `existing().phase == 'ENDED'` -> `PERMISSION_DENIED`.
