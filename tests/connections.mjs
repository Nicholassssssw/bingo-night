import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { initialState, newRoomCode } from '../src/game.mjs';

const live = process.argv.includes('--live');
const liveConfig = live ? JSON.parse(await readFile('firebase.web.json', 'utf8')) : null;
const authOrigin = live ? 'https://identitytoolkit.googleapis.com' : 'http://127.0.0.1:9099';
const dbOrigin = live ? liveConfig.databaseURL : 'http://127.0.0.1:9000';
const namespace = 'demo-bingo-night-default-rtdb';
const serverTime = { '.sv': 'timestamp' };

function authRequest(operation, fields) {
  const prefix = live ? '' : '/identitytoolkit.googleapis.com';
  const url = new URL(prefix + '/v1/accounts:' + operation, authOrigin);
  url.searchParams.set('key', live ? liveConfig.apiKey : 'emulator-only');
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...fields, returnSecureToken: true }),
  });
}

function createTestIdentity() {
  return allowed(authRequest('signUp', {
    email: crypto.randomUUID() + '@bingo-night.invalid',
    password: crypto.randomUUID(),
  }), 'Create the emulator test identity');
}

function request(path, { method = 'GET', token, data } = {}) {
  const url = new URL(path + '.json', dbOrigin);
  if (!live) url.searchParams.set('ns', namespace);
  const headers = data === undefined ? {} : { 'Content-Type': 'application/json' };
  if (token === 'owner' && !live) headers.Authorization = 'Bearer owner';
  else if (token) url.searchParams.set('auth', token);
  return fetch(url, {
    method,
    headers,
    body: data === undefined ? undefined : JSON.stringify(data),
  });
}

async function allowed(request, label) {
  const response = await request;
  assert.equal(response.status, 200, label);
  return response.json();
}

function blocked(response, label) {
  assert.ok(response.status === 401 || response.status === 403, label + ': ' + response.status);
}

let host;
let other;
if (live) {
  process.stdin.setEncoding('utf8');
  let password = '';
  for await (const chunk of process.stdin) password += chunk;
  assert.ok(password, 'Pass the booth password on stdin through a secure prompt.');
  host = await allowed(authRequest('signInWithPassword', {
    email: 'caller@bingo-night.invalid', password: password.trimEnd(),
  }), 'Caller can sign in to the live booth');
  const signup = await authRequest('signUp', {
    email: crypto.randomUUID() + '@bingo-night.invalid', password: crypto.randomUUID(),
  });
  assert.equal(signup.status, 400, 'Visitors cannot create a Firebase login');
} else {
  [host, other] = await Promise.all([createTestIdentity(), createTestIdentity()]);
  await allowed(request('/access/caller', { method: 'PUT', token: 'owner', data: host.localId }), 'Set the emulator caller');
}
assert.equal(await allowed(request('/access/caller', { token: host.idToken }), 'Caller access is readable by the caller'), host.localId);
blocked(await request('/access/caller'), 'Visitors cannot read caller access');
const root = '/rooms/' + newRoomCode();
const statePath = root + '/public';
const initial = { owner: host.localId, public: initialState(serverTime) };
blocked(await request(root, { method: 'PUT', data: initial }), 'Guest cannot create a room without host Auth');
await allowed(await request(root, { method: 'PUT', token: host.idToken, data: initial }), 'Host creates room');
if (other) {
  const differentRoom = '/rooms/' + newRoomCode();
  blocked(await request(differentRoom, { method: 'PUT', token: other.idToken, data: { ...initial, owner: other.localId } }),
    'A password account without caller access cannot make a room');
  blocked(await request(root, { method: 'PUT', token: other.idToken, data: initial }), 'Another identity cannot claim an active room');
}
blocked(await request('/rooms'), 'Guests cannot list rooms');
blocked(await request(root), 'Guest cannot read private room record');
if (other) blocked(await request(root + '/owner', { token: other.idToken }), 'Another identity cannot see room owner');
assert.equal(await allowed(await request(root + '/owner', { token: host.idToken }), 'Host can resume'), host.localId);

let state = await allowed(await request(statePath), 'Player reads the room by code');
assert.equal(state.history, ',');
assert.equal(state.owner, undefined);

function change(fields, token) {
  return request(statePath, {
    method: 'PATCH', token,
    data: { revision: state.revision + 1, updatedAt: serverTime, ...fields },
  });
}

await wait(200);
blocked(await change({ phase: 'rolling' }), 'Player cannot start a spin');
if (other) blocked(await change({ phase: 'rolling' }, other.idToken), 'Another authenticated account cannot start a spin');
blocked(await change({ last: '01', history: ',01,' }, host.idToken), 'Host cannot record a number before starting a spin');
await allowed(await change({ phase: 'rolling' }, host.idToken), 'Host can start spin');
state = await allowed(await request(statePath), 'Player sees spin');
assert.equal(state.phase, 'rolling');
assert.equal(state.history, ',');

await wait(200);
blocked(await change({ phase: 'ready', last: '76', history: ',76,' }, host.idToken), 'Out-of-range number rejected');
blocked(await change({ phase: 'ready', last: '01', history: ',01,02,' }, host.idToken), 'Multiple numbers in one reveal rejected');
await allowed(await change({ phase: 'ready', last: '01', history: ',01,' }, host.idToken), 'Host can reveal one ball');
state = await allowed(await request(statePath), 'Player sees reveal');
assert.equal(state.last, '01');
assert.equal(state.history, ',01,');

await wait(200);
await allowed(await change({ phase: 'rolling' }, host.idToken), 'Host starts second spin');
state = await allowed(await request(statePath), 'Player sees second spin');
await wait(200);
blocked(await change({ phase: 'ready', last: '01', history: ',01,01,' }, host.idToken), 'Repeated number rejected');
await allowed(await change({ phase: 'ready', last: '75', history: ',01,75,' }, host.idToken), 'Host reveals second ball');
state = await allowed(await request(statePath), 'Rejoining player gets full history');
assert.equal(state.history, ',01,75,');

await wait(200);
blocked(await change({ phase: 'ready', last: '00', history: ',', round: 2 }), 'Player cannot reset');
await allowed(await change({ phase: 'ready', last: '00', history: ',', round: 2 }, host.idToken), 'Host can reset');
state = await allowed(await request(statePath), 'Player sees reset');
assert.equal(state.round, 2);
assert.equal(state.history, ',');
console.log('Caller sign-in, player access, and draw transition checks passed.');
