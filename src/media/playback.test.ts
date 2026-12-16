import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadOptions, nearestThumb, whisperProgress, clipRange } from './playback.ts';

test('a new file clears both loop marks and applies the saved track preferences', () => {
  assert.equal(
    loadOptions(12, { a: 'eng', s: 'pt-BR' }),
    'start=12,ab-loop-a=no,ab-loop-b=no,alang=eng,slang=pt-BR'
  );
  assert.equal(loadOptions(0, { s: 'no' }), 'start=0,ab-loop-a=no,ab-loop-b=no,sid=no');
  assert.equal(loadOptions(0, { a: 'en,start=5', s: 'unknown' }), loadOptions(0));
});

test('preview prefers the closest available frame and clamps the right edge', () => {
  const frames: string[] = [];
  frames[3] = 'earlier';
  frames[5] = 'later';
  frames[9] = 'end';
  assert.equal(nearestThumb(frames, 10, 0.4), 'earlier');
  assert.equal(nearestThumb(frames, 10, 0.5), 'later');
  assert.equal(nearestThumb(frames, 10, 1), 'end');
  assert.equal(nearestThumb(frames, 10, 0), undefined);
  assert.equal(nearestThumb(frames, 0, 1), undefined);
});

test('Whisper accepts both progress formats and waits for the saved file', () => {
  assert.equal(whisperProgress('progress = 100%', 0), 99);
  assert.equal(whisperProgress('progress = 32 %', 0), 32);
  assert.equal(whisperProgress('[00:12.000 --> 00:15.000]', 60), 25);
  assert.equal(whisperProgress('--> 01:00:00,000', 7200), 50);
  assert.equal(whisperProgress('--> 00:10.000', 0), null);
  assert.equal(whisperProgress('loading model', 100), null);
});

test('clip marks can start at zero or be set in reverse order', () => {
  assert.deepEqual(clipRange(8, 0), { start: 0, end: 8 });
  assert.deepEqual(clipRange(2, 4), { start: 2, end: 4 });
  assert.equal(clipRange(null, 3), null);
  assert.equal(clipRange(0, null), null);
});
