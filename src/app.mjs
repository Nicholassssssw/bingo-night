import { toCanvas } from 'qrcode';
import { changeGame, createRoom, denied, readRoom, watchConnection, watchRoom } from './firebase-client.mjs';
import { historyOf, letterFor, letters, parseRoomCode, randomBelow, roomLifetime, validRoomCode } from './game.mjs';

const byId = id => document.getElementById(id);
const shell = byId('shell');
const lobby = byId('lobby');
const game = byId('game');
const joinForm = byId('join-form');
const codeInput = byId('join-code');
const createButton = byId('create');
const resumeButton = byId('resume');
const lobbyMessage = byId('lobby-message');
const gameMessage = byId('game-message');
const spinButton = byId('spin');
const revealButton = byId('reveal');
const resetButton = byId('reset');
const resetDialog = byId('reset-dialog');
const invite = byId('invite');
const inviteSite = byId('invite-site');
const qrLink = byId('qr-link');
const shareMessage = byId('share-message');
const drawHistory = byId('draw-history');
const network = byId('network');
const draw = byId('draw');
const cells = new Map();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const hostRoomStorage = 'bingo-night.latest-room';

let room = null;
let unwatch = null;
let loading = false;
let pending = false;
let online = false;
let clockOffset = 0;
let animation = null;
let expiryTimer = null;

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

function roomUrl(code) {
  const url = new URL(location.pathname, location.origin);
  if (code) url.searchParams.set('room', code);
  return url;
}

async function showInvite(currentRoom, formattedCode) {
  const site = roomUrl();
  const guest = roomUrl(currentRoom.code);
  invite.hidden = !currentRoom.host;
  qrLink.hidden = true;
  tell(shareMessage);
  if (!currentRoom.host) return;

  inviteSite.href = site.href;
  inviteSite.replaceChildren(site.host + '/', document.createElement('wbr'), site.pathname.slice(1));
  byId('invite-code').textContent = formattedCode;
  byId('preview-note').hidden = !__BINGO_EMULATOR__;
  qrLink.href = guest.href;
  try {
    const canvas = byId('room-qr');
    await toCanvas(canvas, guest.href, { width: 256, margin: 4, errorCorrectionLevel: 'M' });
    canvas.removeAttribute('style');
    if (room === currentRoom) qrLink.hidden = false;
  } catch {
    if (room === currentRoom) tell(shareMessage, '請使用上方網址及房號加入。');
  }
}

function setLobbyLoading(working) {
  loading = working;
  for (const field of [codeInput, joinForm.querySelector('button'), createButton, resumeButton]) field.disabled = working;
}

function buildBoard() {
  const board = byId('board');
  for (const [index, letter] of Array.from(letters).entries()) {
    const column = document.createElement('div');
    column.className = 'column';
    const heading = document.createElement('strong');
    heading.textContent = letter;
    column.append(heading);
    for (let row = 1; row <= 15; row += 1) {
      const number = index * 15 + row;
      const cell = document.createElement('span');
      cell.className = 'cell';
      cell.textContent = number;
      cells.set(number, cell);
      column.append(cell);
    }
    board.append(column);
  }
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
  const available = connected && room.host && !pending;
  network.dataset.online = String(connected);
  network.textContent = connected ? '已連線' : '重新連線中';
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
  byId('round').textContent = '第 ' + state.round + ' 局';
  if (!rolling) setBall(current);
  showRolling(rolling);

  const previous = rolling ? history : history.slice(0, -1);
  const labels = previous.map(number => {
    const label = document.createElement('li');
    label.textContent = letterFor(number) + ' ' + number;
    return label;
  });
  drawHistory.replaceChildren(...labels);
  drawHistory.hidden = labels.length === 0;
  byId('history-empty').hidden = labels.length > 0;

  const called = new Set(history);
  for (const [number, cell] of cells) {
    cell.classList.toggle('called', called.has(number));
    cell.classList.toggle('latest', number === current && !rolling);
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
  invite.hidden = true;
  delete shell.dataset.role;
  lobby.hidden = false;
  resumeButton.hidden = !validRoomCode(savedRoom());
  history.replaceState(null, '', roomUrl());
  tell(lobbyMessage, message);
  codeInput.focus();
}

function scheduleExpiry() {
  clearTimeout(expiryTimer);
  if (!room) return;
  expiryTimer = setTimeout(() => leaveRoom('房間已到期，請主持人開一個新房間。'),
    Math.max(0, room.state.createdAt + roomLifetime - serverNow()));
}

function showRoom(code, host, state) {
  const currentRoom = { code, host, state };
  room = currentRoom;
  lobby.hidden = true;
  game.hidden = false;
  shell.dataset.role = game.dataset.role = host ? 'host' : 'player';
  byId('role').textContent = host ? '主持人' : '玩家';
  const formattedCode = code.slice(0, 4) + ' ' + code.slice(4);
  byId('room-code').textContent = formattedCode;
  byId('host-controls').hidden = !host;
  showInvite(currentRoom, formattedCode);
  tell(gameMessage);
  history.replaceState(null, '', roomUrl(host ? '' : code));
  renderRoom();
  scheduleExpiry();

  unwatch = watchRoom(code, latest => {
    if (room !== currentRoom) return;
    if (!latest || latest.createdAt !== state.createdAt || isExpired(latest)) {
      leaveRoom('房間已到期，請向主持人確認房號。');
      return;
    }
    currentRoom.state = latest;
    renderRoom();
  }, () => {
    if (room === currentRoom) leaveRoom('房間已關閉或無法連線。');
  });
}

async function openRoom(code, host) {
  if (loading) return;
  if (!validRoomCode(code)) {
    tell(lobbyMessage, '請輸入 8 位數房號。');
    codeInput.focus();
    return;
  }
  setLobbyLoading(true);
  tell(lobbyMessage, '正在連接房間…');
  try {
    const state = await readRoom(code, host);
    if (!state || isExpired(state)) {
      tell(lobbyMessage, '找不到房間。請核對房號，或請主持人開一個新房間。');
      return;
    }
    showRoom(code, host, state);
  } catch (error) {
    tell(lobbyMessage, denied(error)
      ? '找不到房間。請核對房號，或請主持人開一個新房間。'
      : '暫時無法連接。請檢查網絡後再試。');
  } finally {
    setLobbyLoading(false);
  }
}

joinForm.addEventListener('submit', event => {
  event.preventDefault();
  openRoom(parseRoomCode(codeInput.value), false);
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
    showRoom(code, true, state);
  } catch {
    tell(lobbyMessage, '暫時無法開房。請檢查網絡後再試。');
  } finally {
    setLobbyLoading(false);
  }
});

resumeButton.addEventListener('click', () => openRoom(savedRoom(), true));
byId('leave').addEventListener('click', () => leaveRoom());
resetButton.addEventListener('click', () => {
  resetDialog.returnValue = '';
  resetDialog.showModal();
});
resetDialog.addEventListener('close', () => {
  if (resetDialog.returnValue === 'reset') submitIntent('reset');
});

async function submitIntent(intent) {
  if (!room?.host || !online || pending || isExpired(room.state)) return;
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

spinButton.addEventListener('click', () => submitIntent('spin'));
revealButton.addEventListener('click', () => submitIntent('reveal'));

byId('share').addEventListener('click', async () => {
  if (!room?.host) return;
  const url = roomUrl(room.code);
  try {
    await navigator.clipboard.writeText(url.href);
    tell(shareMessage, '已複製房間連結。');
  } catch {
    tell(shareMessage, '請分享上方網址及房號。');
  }
});

buildBoard();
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

resumeButton.hidden = !validRoomCode(savedRoom());
const linkedCode = parseRoomCode(new URLSearchParams(location.search).get('room') || '');
if (validRoomCode(linkedCode)) {
  codeInput.value = linkedCode;
  openRoom(linkedCode, false);
}
