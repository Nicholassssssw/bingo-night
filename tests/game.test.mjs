import assert from 'node:assert/strict';
import { test } from 'node:test';
import { historyOf, initialState, letterFor, nextState, validRoomCode } from '../src/game.mjs';

test('the host must start and reveal each ball, with no repeats across all 75 balls', () => {
  let state = initialState(1);
  assert.equal(nextState(state, 'reveal', 2), undefined);
  for (let index = 1; index <= 75; index += 1) {
    const spin = nextState(state, 'spin', index * 2);
    assert.equal(spin.history, state.history);
    assert.equal(nextState(spin, 'spin', index * 2), undefined);
    state = nextState(spin, 'reveal', index * 2 + 1);
    assert.equal(historyOf(state).length, index);
  }
  assert.deepEqual(historyOf(state).sort((left, right) => left - right), Array.from({ length: 75 }, (_, index) => index + 1));
  assert.equal(nextState(state, 'spin', 155), undefined);
  const reset = nextState(state, 'reset', 156);
  assert.equal(reset.round, 2);
  assert.deepEqual(historyOf(reset), []);
  assert.equal(reset.revision, 151);
});

test('room-code and column boundaries', () => {
  assert.equal(validRoomCode('48260951'), true);
  assert.equal(validRoomCode('4826'), false);
  assert.equal(validRoomCode('4826/951'), false);
  assert.deepEqual([1, 15, 16, 30, 31, 45, 46, 60, 61, 75].map(letterFor), ['B', 'B', 'I', 'I', 'N', 'N', 'G', 'G', 'O', 'O']);
});
