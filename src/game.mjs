export const numbers = Array.from({ length: 75 }, (_, index) => index + 1);
export const roomLifetime = 24 * 60 * 60 * 1000;
export const letters = 'BINGO';

export function letterFor(number) {
  return letters[Math.floor((number - 1) / 15)];
}

export function parseRoomCode(value) {
  return value.replace(/\s/g, '');
}

export function validRoomCode(value) {
  return /^[1-9][0-9]{7}$/.test(value);
}

export function randomBelow(limit) {
  const buffer = new Uint32Array(1);
  const cutoff = 2 ** 32 - (2 ** 32 % limit);
  do {
    crypto.getRandomValues(buffer);
  } while (buffer[0] >= cutoff);
  return buffer[0] % limit;
}

export function newRoomCode() {
  return String(10000000 + randomBelow(90000000));
}

export function initialState(timestamp) {
  return {
    phase: 'ready', history: ',', last: '00', revision: 0, round: 1,
    createdAt: timestamp, updatedAt: timestamp,
  };
}

export function historyOf(state) {
  return state.history.split(',').slice(1, -1).map(Number);
}

export function nextState(state, intent, timestamp) {
  const updated = { ...state, revision: state.revision + 1, updatedAt: timestamp };
  if (intent === 'reset') {
    return { ...updated, phase: 'ready', history: ',', last: '00', round: state.round + 1 };
  }

  const drawn = new Set(historyOf(state));
  if (drawn.size === numbers.length) return;

  if (intent === 'spin' && state.phase === 'ready') {
    return { ...updated, phase: 'rolling' };
  }

  if (intent === 'reveal' && state.phase === 'rolling') {
    const available = numbers.filter(number => !drawn.has(number));
    const last = String(available[randomBelow(available.length)]).padStart(2, '0');
    return { ...updated, phase: 'ready', last, history: state.history + last + ',' };
  }
}
