import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearActiveRoomFromPlayerSession,
  PLAYER_SESSION_MAX_AGE_MS,
  PLAYER_SESSION_STORAGE_KEY,
  readPlayerSession,
  recordSubmittedChoiceInSession,
  savePlayerSession,
  StorageLike,
} from './playerSession';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, val) => {
      map.set(key, val);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe('playerSession', () => {
  it('persists active room session and submitted choices across reloads', () => {
    const storage = createMemoryStorage();
    savePlayerSession(
      {
        roomCode: '4829',
        hostUid: 'host_abc_123',
        name: 'น้องมินท์',
        avatarId: 'char_02',
        poseId: 'default',
      },
      storage,
      10_000
    );
    recordSubmittedChoiceInSession('4829', 0, 2, storage, 11_000);

    const restored = readPlayerSession(storage, 20_000);
    assert.ok(restored);
    assert.equal(restored.roomCode, '4829');
    assert.equal(restored.hostUid, 'host_abc_123');
    assert.equal(restored.name, 'น้องมินท์');
    assert.equal(restored.avatarId, 'char_02');
    assert.deepEqual(restored.submittedChoices, { '0': 2 });
  });

  it('clears active roomCode on leave while keeping saved player name and avatar', () => {
    const storage = createMemoryStorage();
    savePlayerSession(
      {
        roomCode: '1234',
        hostUid: 'host_1',
        name: 'ก้อง',
        avatarId: 'char_05',
        poseId: 'default',
      },
      storage,
      10_000
    );
    recordSubmittedChoiceInSession('1234', 1, 3, storage, 12_000);

    clearActiveRoomFromPlayerSession(storage, 15_000);

    const afterClear = readPlayerSession(storage, 16_000);
    assert.ok(afterClear);
    assert.equal(afterClear.roomCode, '');
    assert.equal(afterClear.hostUid, '');
    assert.deepEqual(afterClear.submittedChoices, {});
    assert.equal(afterClear.name, 'ก้อง');
    assert.equal(afterClear.avatarId, 'char_05');
  });

  it('expires old roomCode after max session age while preserving profile prefill', () => {
    const storage = createMemoryStorage();
    savePlayerSession(
      {
        roomCode: '9001',
        hostUid: 'host_9',
        name: 'ฟ้า',
        avatarId: 'char_03',
        poseId: 'default',
      },
      storage,
      1_000
    );

    const expired = readPlayerSession(storage, 1_000 + PLAYER_SESSION_MAX_AGE_MS + 1);
    assert.ok(expired);
    assert.equal(expired.roomCode, '');
    assert.equal(expired.hostUid, '');
    assert.equal(expired.name, 'ฟ้า');
    assert.equal(expired.avatarId, 'char_03');
  });

  it('resets submittedChoices when switching to a different room', () => {
    const storage = createMemoryStorage();
    savePlayerSession(
      {
        roomCode: '1111',
        hostUid: 'host_1',
        name: 'บีม',
        avatarId: 'char_01',
        poseId: 'default',
      },
      storage,
      1_000
    );
    recordSubmittedChoiceInSession('1111', 0, 1, storage, 2_000);

    savePlayerSession(
      {
        roomCode: '2222',
        hostUid: 'host_1',
        name: 'บีม',
        avatarId: 'char_01',
        poseId: 'default',
      },
      storage,
      3_000
    );

    const next = readPlayerSession(storage, 4_000);
    assert.ok(next);
    assert.equal(next.roomCode, '2222');
    assert.deepEqual(next.submittedChoices, {});
    assert.ok(storage.getItem(PLAYER_SESSION_STORAGE_KEY));
  });
});
