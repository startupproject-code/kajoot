import fs from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AVATARS } from './types';
import {
  FIREWORKS_DURATION_MS,
  PODIUM_SECOND_ASSETS,
  PODIUM_STAGE_IMAGE,
  PODIUM_THIRD_ASSETS,
  PODIUM_WINNER_ASSETS,
  resolvePodiumCharacterAsset,
} from './podiumAssets';

describe('podiumAssets', () => {
  it('stores optimized .webp stage and all 19 assets for 1st, 2nd, and 3rd places on disk', () => {
    assert.equal(FIREWORKS_DURATION_MS, 5000);
    assert.match(PODIUM_STAGE_IMAGE, /\.webp$/);
    assert.equal(fs.existsSync(`public${PODIUM_STAGE_IMAGE}`), true);

    assert.equal(Object.keys(PODIUM_WINNER_ASSETS).length, AVATARS.length);
    for (const av of AVATARS) {
      const assetPath = PODIUM_WINNER_ASSETS[av.id];
      assert.ok(assetPath, `Missing winner asset for ${av.id}`);
      assert.match(assetPath, /\.webp$/);
      assert.equal(fs.existsSync(`public${assetPath}`), true, `Missing file public${assetPath}`);
    }

    assert.equal(Object.keys(PODIUM_SECOND_ASSETS).length, AVATARS.length);
    for (const av of AVATARS) {
      const assetPath = PODIUM_SECOND_ASSETS[av.id];
      assert.ok(assetPath, `Missing 2nd-place asset for ${av.id}`);
      assert.match(assetPath, /\.webp$/);
      assert.equal(fs.existsSync(`public${assetPath}`), true, `Missing file public${assetPath}`);
    }

    assert.equal(Object.keys(PODIUM_THIRD_ASSETS).length, AVATARS.length);
    for (const av of AVATARS) {
      const assetPath = PODIUM_THIRD_ASSETS[av.id];
      assert.ok(assetPath, `Missing 3rd-place asset for ${av.id}`);
      assert.match(assetPath, /\.webp$/);
      assert.equal(fs.existsSync(`public${assetPath}`), true, `Missing file public${assetPath}`);
    }
  });

  it('uses dedicated full-body assets for all 19 characters in 1st, 2nd, and 3rd places', () => {
    for (const [id, expectedPath] of Object.entries(PODIUM_WINNER_ASSETS)) {
      const first = resolvePodiumCharacterAsset(id as typeof AVATARS[number]['id'], 1);
      assert.equal(first.isFullBodyWinner, true);
      assert.equal(first.imagePath, expectedPath);
    }

    for (const [id, expectedPath] of Object.entries(PODIUM_SECOND_ASSETS)) {
      const second = resolvePodiumCharacterAsset(id as typeof AVATARS[number]['id'], 2);
      assert.equal(second.isFullBodyWinner, true);
      assert.equal(second.imagePath, expectedPath);
    }

    for (const [id, expectedPath] of Object.entries(PODIUM_THIRD_ASSETS)) {
      const third = resolvePodiumCharacterAsset(id as typeof AVATARS[number]['id'], 3);
      assert.equal(third.isFullBodyWinner, true);
      assert.equal(third.imagePath, expectedPath);
    }

    for (const av of AVATARS) {
      for (const place of [1, 2, 3] as const) {
        const resolved = resolvePodiumCharacterAsset(av.id, place);
        assert.match(resolved.imagePath, /\.webp$/);
        assert.equal(fs.existsSync(`public${resolved.imagePath}`), true);
      }
    }
  });
});
