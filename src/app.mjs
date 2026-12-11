import { toCanvas } from 'qrcode';
import {
  callerSession, changeGame, createRoom, denied, readRoom, signInCaller, signOutCaller, watchConnection, watchRoom,
} from './firebase-client.mjs';
import { historyOf, letterFor, parseRoomCode, randomBelow, roomLifetime, validRoomCode } from './game.mjs';

const byId = id => document.getElementById(id);
const booth = document.body.dataset.view === 'booth';
const shell = byId('shell');
const lobby = byId('lobby');
const game = byId('game');
const joinForm = byId('join-form');
const codeInput = byId('join-code');
const boothLogin = byId('booth-login');
const boothMenu = byId('booth-menu');
const passwordInput = byId('booth-password');
const createButton = byId('create');
const resumeButton = byId('resume');
const lobbyMessage = byId('lobby-message');
const gameMessage = byId('game-message');
const spinButton = byId('spin');
const revealButton = byId('reveal');
const resetButton = byId('reset');
const resetDialog = byId('reset-dialog');
const drawHistory = byId('draw-history');
const network = byId('network');
const draw = byId('draw');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const hostRoomStorage = 'bingo-night.booth-room';

let room = null;
let unwatch = null;
let loading = false;
let pending = false;
let online = false;
let clockOffset = 0;
let animation = null;
let expiryTimer = null;
let renderedHistory = null;

function rememberRoom(code) {
  try {
    localStorage.setItem(hostRoomStorage, code);
  } catch {
    // Storage can be unavailable in some private browsing configurations.
  }
}

function savedRoom() {
  try {
    return localStorage.getItem(hostRoomStorage) || '';
  } catch {
    return '';
  }
}

function tell(element, text = '') {
  element.hidden = !text;
  if (element.textContent !== text) element.textContent = text;
}

function playerUrl(code, parameter = 'room') {
  const url = new URL(booth ? '../' : './', location.href);
  if (code) url.searchParams.set(parameter, code);
  return url;
}

async function showRoomQr(currentRoom) {
  const link = byId('room-qr');
  const canvas = link.querySelector('canvas');
  const destination = playerUrl(currentRoom.code, 'code').href;
  link.hidden = true;
  try {
    await toCanvas(canvas, destination, { scale: 6, margin: 4, errorCorrectionLevel: 'M' });
    canvas.removeAttribute('style');
  } catch {
    return; // The room number is still available for manual entry.
  }
  if (room !== currentRoom) return;
  link.href = destination;
  link.hidden = false;
}

function setLobbyLoading(working) {
  loading = working;
  for (const field of lobby.querySelectorAll('button, input')) field.disabled = working;
}

function showBoothMenu(signedIn) {
  boothLogin.hidden = signedIn;
  boothMenu.hidden = !signedIn;
  resumeButton.hidden = !validRoomCode(savedRoom());
}

function setBall(number) {
  byId('letter').textContent = number ? letterFor(number) : 'READY';
  byId('number').textContent = number || '–';
}

function showRolling(rolling) {
  draw.classList.toggle('rolling', rolling);
  if (!rolling || reducedMotion.matches) {
    clearInterval(animation);
    animation = null;
  } else if (animation === null) {
    animation = setInterval(() => setBall(randomBelow(75) + 1), 90);
  }
}

function serverNow() {
  return Date.now() + clockOffset;
}

function isExpired(state) {
  return state.createdAt + roomLifetime <= serverNow();
}

function renderControls() {
  if (!room) return;
  const connected = online && !isExpired(room.state);
  network.dataset.online = String(connected);
  network.textContent = connected ? '已連線' : '重新連線中';
  if (!booth) return;

  const available = connected && !pending;
  spinButton.disabled = !available || room.state.phase !== 'ready' || room.state.history.length >= 226;
  revealButton.disabled = !available || room.state.phase !== 'rolling';
  resetButton.disabled = !available;
}

function renderRoom() {
  const { state } = room;
  const history = historyOf(state);
  const rolling = state.phase === 'rolling';
  const current = history.at(-1);
  const summary = rolling ? '攪珠中' : current ? '最新號碼 ' + letterFor(current) + ' ' + current : '等待攪珠';
  if (byId('state').textContent !== summary) byId('state').textContent = summary;
  byId('count').textContent = history.length;
  if (!rolling) setBall(current);
  showRolling(rolling);

  if (renderedHistory !== state.history) {
    const labels = history.map((number, index) => {
      const label = document.createElement('li');
      label.textContent = letterFor(number) + ' ' + number;
      if (index === history.length - 1) label.setAttribute('aria-current', 'true');
      return label;
    });
    drawHistory.replaceChildren(...labels);
    drawHistory.hidden = labels.length === 0;
    drawHistory.scrollTop = drawHistory.scrollHeight;
    renderedHistory = state.history;
  }
  renderControls();
}

function leaveRoom(message = '') {
  unwatch?.();
  unwatch = null;
  room = null;
  clearTimeout(expiryTimer);
  showRolling(false);
  game.hidden = true;
  byId('active-code').hidden = true;
  delete shell.dataset.role;
  lobby.hidden = false;
  tell(lobbyMessage, message);
  if (booth) {
    createButton.focus();
  } else {
    history.replaceState(null, '', playerUrl());
    codeInput.focus();
  }
}

function scheduleExpiry() {
  clearTimeout(expiryTimer);
  if (!room) return;
  expiryTimer = setTimeout(() => leaveRoom('房間已到期，請使用新房號。'),
    Math.max(0, room.state.createdAt + roomLifetime - serverNow()));
}

function showRoom(code, state) {
  const currentRoom = { code, state };
  room = currentRoom;
  lobby.hidden = true;
  game.hidden = false;
  shell.dataset.role = game.dataset.role = booth ? 'host' : 'player';
  byId('room-code').textContent = code.slice(0, 4) + ' ' + code.slice(4);
  byId('active-code').hidden = false;
  tell(gameMessage);
  if (booth) showRoomQr(currentRoom);
  else history.replaceState(null, '', playerUrl(code));
  renderRoom();
  scheduleExpiry();

  unwatch = watchRoom(code, latest => {
    if (room !== currentRoom) return;
    if (!latest || latest.createdAt !== state.createdAt || isExpired(latest)) {
      leaveRoom('房間已到期，請確認最新房號。');
      return;
    }
    currentRoom.state = latest;
    renderRoom();
  }, () => {
    if (room === currentRoom) leaveRoom('房間已關閉或無法連線。');
  });
}

async function openRoom(code) {
  if (loading) return;
  if (!validRoomCode(code)) {
    tell(lobbyMessage, '請輸入 8 位數房號。');
    codeInput?.focus();
    return;
  }
  setLobbyLoading(true);
  tell(lobbyMessage, '正在連接房間…');
  const missing = '找不到房間。請核對房號，或使用新房號。';
  try {
    const state = await readRoom(code, booth);
    if (!state || isExpired(state)) {
      tell(lobbyMessage, missing);
      return;
    }
    showRoom(code, state);
  } catch (error) {
    tell(lobbyMessage, denied(error) ? missing : '暫時無法連接。請檢查網絡後再試。');
  } finally {
    setLobbyLoading(false);
  }
}

async function submitIntent(intent) {
  if (!booth || !room || !online || pending || isExpired(room.state)) return;
  const currentRoom = room;
  const expected = room.state;
  pending = true;
  tell(gameMessage);
  renderControls();
  try {
    const delay = Math.max(0, expected.updatedAt + 200 - serverNow());
    if (delay) await new Promise(resolve => setTimeout(resolve, Math.min(delay, 1000)));
    if (room !== currentRoom || !online) return;
    const result = await changeGame(currentRoom.code, expected, intent);
    if (!result.committed && room === currentRoom) {
      tell(gameMessage, '房間狀態已更新，請再試。');
    }
  } catch {
    if (room === currentRoom) tell(gameMessage, '未能送出操作。請檢查連線後再試。');
  } finally {
    pending = false;
    renderControls();
  }
}

function setupBooth() {
  setLobbyLoading(true);
  callerSession().then(showBoothMenu, () => showBoothMenu(false)).finally(() => setLobbyLoading(false));

  boothLogin.addEventListener('submit', async event => {
    event.preventDefault();
    if (loading) return;
    setLobbyLoading(true);
    tell(lobbyMessage, '正在登入…');
    const password = passwordInput.value;
    passwordInput.value = '';
    try {
      await signInCaller(password);
      showBoothMenu(true);
      tell(lobbyMessage);
    } catch (error) {
      const message = error?.code === 'auth/too-many-requests'
        ? '登入次數過多，請稍後再試。'
        : '登入失敗。請核對攪珠室密碼後再試。';
      tell(lobbyMessage, message);
    } finally {
      setLobbyLoading(false);
      if (!boothLogin.hidden) passwordInput.focus();
    }
  });

  createButton.addEventListener('click', async () => {
    if (loading) return;
    setLobbyLoading(true);
    tell(lobbyMessage, '正在開房…');
    try {
      const code = await createRoom();
      rememberRoom(code);
      resumeButton.hidden = false;
      const state = await readRoom(code, true);
      if (!state) throw Error('New room could not be read.');
      showRoom(code, state);
    } catch {
      tell(lobbyMessage, '暫時無法開房。請檢查網絡後再試。');
    } finally {
      setLobbyLoading(false);
    }
  });

  byId('logout').addEventListener('click', async () => {
    setLobbyLoading(true);
    try {
      await signOutCaller();
      showBoothMenu(false);
      tell(lobbyMessage);
    } catch {
      tell(lobbyMessage, '未能登出，請再試。');
    } finally {
      setLobbyLoading(false);
      if (!boothLogin.hidden) passwordInput.focus();
    }
  });

  resumeButton.addEventListener('click', () => openRoom(savedRoom()));
  resetButton.addEventListener('click', () => {
    resetDialog.returnValue = '';
    resetDialog.showModal();
  });
  resetDialog.addEventListener('close', () => {
    if (resetDialog.returnValue === 'reset') submitIntent('reset');
  });
  spinButton.addEventListener('click', () => submitIntent('spin'));
  revealButton.addEventListener('click', () => submitIntent('reveal'));
}

function setupPlayer() {
  joinForm.addEventListener('submit', event => {
    event.preventDefault();
    openRoom(parseRoomCode(codeInput.value));
  });
  const params = new URLSearchParams(location.search);
  const linkedCode = parseRoomCode(params.get('room') || '');
  if (validRoomCode(linkedCode)) {
    codeInput.value = linkedCode;
    openRoom(linkedCode);
    return;
  }
  const prefilledCode = parseRoomCode(params.get('code') || '');
  if (validRoomCode(prefilledCode)) codeInput.value = prefilledCode;
}

byId('leave').addEventListener('click', () => leaveRoom());
const stopConnection = watchConnection((key, value) => {
  if (key === 'online') {
    online = value;
    renderControls();
  } else {
    clockOffset = value;
    scheduleExpiry();
  }
});
window.addEventListener('pagehide', event => {
  if (!event.persisted) stopConnection();
});

if (booth) setupBooth();
else setupPlayer();
