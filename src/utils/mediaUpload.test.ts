import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compactQuizImagesForRoom, MAX_IMAGE_DATA_URL_CHARS } from './mediaUpload';
import { QuizSet } from '../shared/types';

describe('mediaUpload compaction helpers', () => {
  it('caps MAX_IMAGE_DATA_URL_CHARS strictly below Firestore 64 KiB threshold', () => {
    assert.ok(MAX_IMAGE_DATA_URL_CHARS <= 48_000);
    assert.ok(MAX_IMAGE_DATA_URL_CHARS < 65_536);
  });

  it('preserves HTTPS and compact data URLs without unnecessary re-encoding', async () => {
    const sampleQuiz: QuizSet = {
      id: 'qset_1',
      title: 'Test Quiz',
      description: 'Desc',
      coverImageUrl: 'https://example.com/cover.png',
      questions: [
        {
          id: 'q1',
          text: 'Question 1',
          options: ['A', 'B', 'C', 'D'],
          correctIndex: 0,
          timeLimitSec: 20,
          imageUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
        },
      ],
    };

    const res = await compactQuizImagesForRoom(sampleQuiz);
    assert.equal(res.changed, false);
    assert.equal(res.quiz, sampleQuiz);
  });
});
