import { initializeApp } from 'firebase/app';
import { browserSessionPersistence, connectAuthEmulator, initializeAuth, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import {
  connectDatabaseEmulator, forceWebSockets, get, getDatabase, onValue, ref, runTransaction,
  serverTimestamp, set,
} from 'firebase/database';
import { initialState, newRoomCode, nextState } from './game.mjs';

const emulator = __BINGO_EMULATOR__;
const boothEmail = 'caller@bingo-night.invalid';
const app = initializeApp(__FIREBASE_CONFIG__);
forceWebSockets();
const db = getDatabase(app);
if (emulator) connectDatabaseEmulator(db, '127.0.0.1', 9000);

let auth;
function roomState(code) {
  return ref(db, 'rooms/' + code + '/public');
}

export function denied(error) {
  return /permission[_-]denied/i.test(error?.code || error?.message || '');
}

function boothAuth() {
  if (!auth) {
    auth = initializeAuth(app, { persistence: browserSessionPersistence });
    if (emulator) connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  }
  return auth;
}

export async function callerSession() {
  const auth = boothAuth();
  await auth.authStateReady();
  const user = auth.currentUser;
  if (user?.email !== boothEmail) return false;
  try {
    return (await get(ref(db, 'access/caller'))).val() === user.uid;
  } catch (error) {
    if (denied(error)) return false;
    throw error;
  }
}

export async function signInCaller(password) {
  const auth = boothAuth();
  await signInWithEmailAndPassword(auth, boothEmail, password);
  if (await callerSession()) return;
  await signOut(auth);
  throw Error('This identity does not have caller access.');
}

export function signOutCaller() {
  return signOut(boothAuth());
}

export async function createRoom() {
  const host = boothAuth().currentUser;
  if (!host) throw Error('Caller sign-in is required.');
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const code = newRoomCode();
    try {
      const timestamp = serverTimestamp();
      await set(ref(db, 'rooms/' + code), { owner: host.uid, public: initialState(timestamp) });
      return code;
    } catch (error) {
      if (!denied(error) || attempt === 3) throw error;
    }
  }
}

export async function readRoom(code, host) {
  if (host) {
    const user = boothAuth().currentUser;
    if (!user) return null;
    const owner = await get(ref(db, 'rooms/' + code + '/owner'));
    if (owner.val() !== user.uid) return null;
  }
  return (await get(roomState(code))).val();
}

export function watchRoom(code, update, onError) {
  return onValue(roomState(code), snapshot => update(snapshot.val()), onError);
}

export function watchConnection(update) {
  const stopConnection = onValue(ref(db, '.info/connected'), snapshot => update('online', snapshot.val() === true));
  const stopClock = onValue(ref(db, '.info/serverTimeOffset'), snapshot => update('clock', snapshot.val() || 0));
  return () => {
    stopConnection();
    stopClock();
  };
}

export function changeGame(code, expected, intent) {
  return runTransaction(roomState(code), state => {
    if (!state || state.revision !== expected.revision || state.createdAt !== expected.createdAt) return;
    return nextState(state, intent, serverTimestamp());
  }, { applyLocally: false });
}
