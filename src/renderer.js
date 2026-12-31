// Draws the cards. Task text only ever goes in through textContent, never as HTML.
const $ = (id) => document.getElementById(id);
const api = window.widget;
const MAX_TODAY = 8.5 * 48;
const MAX_DEADLINES = 4; // rows shown before the card scrolls
let state = null;
let media = null; // song details stay in this variable and on screen
let errorTimer;
let setupShown = false;
let actionError = null; // a tick or undo that was not saved

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(id, text) {
  $(id).textContent = text || '';
  $(id).hidden = !text;
}

function nameCell(title) {
  const name = el('span', 'name', title);
  name.title = title;
  return name;
}

function todayRow(task) {
  const row = el('li', task.ticked ? 'row ticked' : 'row');
  const box = el('button', 'box');
  box.type = 'button';
  box.dataset.key = `box-${task.id}`;
  box.setAttribute('role', 'checkbox');
  box.setAttribute('aria-checked', String(task.ticked));
  box.setAttribute('aria-label', task.title);
  box.onclick = () => act(task.ticked ? api.undo(task.id) : api.tick(task.id));
  row.append(box, nameCell(task.title));
  if (task.ticked) {
    const undo = el('button', 'link', 'Undo');
    undo.type = 'button';
    undo.dataset.key = `undo-${task.id}`;
    undo.onclick = () => act(api.undo(task.id));
    row.append(undo);
  } else if (task.overdue) {
    row.append(el('span', 'when overdue', 'Overdue'));
  }
  return row;
}

function deadlineRow(task) {
  const row = el('li', task.ticked ? 'row ticked' : 'row');
  const kind = task.overdue ? ' overdue' : task.soon ? ' soon' : '';
  row.append(nameCell(task.title), el('span', `when${task.ticked ? '' : kind}`, task.ticked ? 'Done' : task.label));
  return row;
}

const messageRow = (text) => { const r = el('li', 'row quiet'); r.append(el('span', 'name', text)); return r; };
const loadingRow = (width) => {
  const r = el('li', 'row');
  const bar = el('div', 'bar');
  bar.style.width = `${width}px`;
  r.append(bar);
  return r;
};

function fill(list, rows) {
  const focused = document.activeElement?.dataset?.key;
  const top = list.scrollTop;
  list.replaceChildren(...rows);
  list.scrollTop = top;
  if (focused) [...list.querySelectorAll('[data-key]')].find((n) => n.dataset.key === focused)?.focus();
}

async function act(promise) {
  actionError = null;
  clearTimeout(errorTimer);
  const result = await promise.catch(() => ({ ok: false, message: 'Something went wrong.' }));
  if (!result.ok) {
    actionError = result.message;
    errorTimer = setTimeout(() => { actionError = null; render(); }, 10000);
  }
  render();
}

function savedTime(ms) {
  const d = new Date(ms);
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${time}`;
}

function renderStatus() {
  const { problem, savedAt, loaded, refreshing } = state;
  let note = '';
  let text = actionError || '';
  let action = null;
  if (problem?.kind === 'offline') note = 'Offline';
  else if (problem) note = 'Not updated';
  if (note && loaded && savedAt) note += ` · saved ${savedTime(savedAt)}`;
  if (!text && problem) {
    if (problem.kind === 'auth') { text = problem.message; action = ['Change key', api.changeKey]; }
    else if (problem.kind === 'access') { text = `${problem.message} In Notion, choose ••• then Connections.`; action = ['Open list', api.openList]; }
    else if (problem.kind !== 'offline') { text = problem.message; action = ['Try again', api.refresh]; }
    else if (!loaded) { text = 'Cannot reach Notion, and there is no saved list yet.'; action = ['Try again', api.refresh]; }
  }
  $('note').textContent = note;
  $('banner').hidden = !text;
  $('banner-text').textContent = text;
  $('banner-action').hidden = !action;
  $('banner-action').disabled = refreshing;
  if (action) { $('banner-action').textContent = action[0]; $('banner-action').onclick = () => action[1](); }
}

function render() {
  if (!state) return;
  const setup = state.screen === 'setup';
  $('setup').hidden = !setup;
  $('today').hidden = $('deadlines').hidden = setup;
  $('extra').hidden = setup || !media;
  $('setup-cancel').hidden = !state.canCancel;
  if (setup && !setupShown) $('list-link').value = state.listUrl;
  setupShown = setup;
  if (!setup) {
    renderStatus();
    if (state.loaded) {
      fill($('today-list'), state.today.length ? state.today.map(todayRow) : [messageRow('Nothing left for today')]);
      fill($('deadline-list'), state.deadlines.length ? state.deadlines.map(deadlineRow) : [messageRow('No deadlines')]);
    } else if (state.refreshing) {
      fill($('today-list'), [190, 230, 150].map(loadingRow));
      fill($('deadline-list'), [170, 210].map(loadingRow));
    } else {
      fill($('today-list'), []);
      fill($('deadline-list'), [messageRow('Not loaded')]);
    }
  }
  fit();
}

// Long lists scroll inside their card, so the widget never outgrows the screen.
function fit() {
  if (!state) return;
  const [t, d] = [$('today-list'), $('deadline-list')];
  const scroll = [t.scrollTop, d.scrollTop];
  t.style.maxHeight = d.style.maxHeight = 'none';
  const natural = [t.offsetHeight, d.offsetHeight];
  const free = state.maxHeight - ($('app').offsetHeight - natural[0] - natural[1]);
  const four = [...d.children].slice(0, MAX_DEADLINES).reduce((sum, row) => sum + row.offsetHeight, 0);
  let deadlines = Math.min(natural[1], four);
  let today = Math.min(natural[0], MAX_TODAY);
  if (today + deadlines > free) {
    deadlines = Math.min(deadlines, Math.max(free * 0.4, free - today));
    today = Math.min(today, free - deadlines);
  }
  t.style.maxHeight = `${Math.max(48, today)}px`;
  d.style.maxHeight = `${Math.max(48, deadlines)}px`;
  t.classList.toggle('cut', natural[0] > today);
  [t.scrollTop, d.scrollTop] = scroll;
  api.height($('app').offsetHeight);
}

// ---------- music and moon ----------

const PLAY = 'M8 5.5v13l10.5-6.5z';
const PAUSE = 'M8.5 6v12M15.5 6v12';
let shownArt = null;

async function drawArt(song) {
  if (song.artId === shownArt) return;
  shownArt = song.artId;
  const canvas = $('art');
  let picture = null;
  // Decoded here, inside the sandbox, so the page still needs no image permission.
  if (song.art) picture = await createImageBitmap(new Blob([song.art])).catch(() => null);
  if (shownArt !== song.artId) return; // the song changed meanwhile
  if (picture) {
    const side = Math.min(picture.width, picture.height); // centre crop to a square
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
    picture.close();
  }
  canvas.hidden = !picture;
  $('no-art').toggleAttribute('hidden', !!picture);
}

function clearSong() {
  if (media?.song) return;
  for (const id of ['song-title', 'song-artist']) { $(id).textContent = ''; $(id).title = ''; }
  $('art').width = 144; // resizing wipes the picture
  $('art').hidden = true;
  $('no-art').toggleAttribute('hidden', false);
  shownArt = null;
}

function renderSong(song) {
  $('song-title').textContent = $('song-title').title = song.title;
  $('song-artist').textContent = $('song-artist').title = song.artist;
  for (const id of ['prev', 'toggle', 'next']) $(id).disabled = !song[id];
  $('toggle-icon').setAttribute('d', song.playing ? PAUSE : PLAY);
  $('toggle').setAttribute('aria-label', song.playing ? 'Pause' : 'Play');
  drawArt(song);
}

function renderMoon(moon) {
  // The lit edge is half the outline; the inner edge is half an ellipse.
  const r = 32;
  const side = moon.waxing ? 1 : 0; // seen from India: right side lit while waxing
  const inner = moon.lit > 0.5 ? side : 1 - side;
  const shape = `M0 ${-r}A${r} ${r} 0 0 ${side} 0 ${r}A${(Math.abs(1 - 2 * moon.lit) * r).toFixed(2)} ${r} 0 0 ${inner} 0 ${-r}Z`;
  $('lit').setAttribute('d', shape);
  $('lit-clip').setAttribute('d', shape);
  $('moon-name').textContent = moon.name;
  $('moon-lit').textContent = `${moon.percent}% lit`;
  $('moon-next').textContent = moon.next;
}

function renderMedia() {
  if (media?.song) renderSong(media.song);
  if (media?.moon) { renderMoon(media.moon); setTimeout(clearSong, 1300); } // after the fade
  $('music').classList.toggle('off', !media?.song);
  $('moon').classList.toggle('off', !media?.moon);
  if (!media) clearSong();
  if (state) { $('extra').hidden = state.screen === 'setup' || !media; fit(); }
}

for (const id of ['prev', 'toggle', 'next']) $(id).onclick = () => api.press(id);

// ---------- forms ----------

const SOMETHING = { ok: false, message: 'Not saved. Something went wrong.' };

$('task-form').onsubmit = async (e) => {
  e.preventDefault();
  const input = $('task-title');
  if (!input.value.trim() || input.readOnly) return;
  input.readOnly = true; // the text stays visible until Notion has it
  show('task-error', '');
  const result = await api.addTask(input.value).catch(() => SOMETHING);
  input.readOnly = false;
  if (result.ok) input.value = '';
  else show('task-error', `${result.message} Press Enter to try again.`);
  input.focus();
  fit();
};
$('task-title').oninput = () => { show('task-error', ''); fit(); };

function toggleDeadlineForm(open) {
  $('deadline-form').hidden = !open;
  $('deadline-open').setAttribute('aria-expanded', String(open));
  show('deadline-error', '');
  if (open) $('deadline-title').focus();
  fit();
}
$('deadline-open').onclick = () => toggleDeadlineForm($('deadline-form').hidden);
$('deadline-cancel').onclick = () => { $('deadline-form').reset(); toggleDeadlineForm(false); };
$('deadline-form').onsubmit = async (e) => {
  e.preventDefault();
  if ($('deadline-save').disabled) return;
  $('deadline-save').disabled = true;
  show('deadline-error', '');
  const result = await api.addDeadline($('deadline-title').value, $('deadline-date').value).catch(() => SOMETHING);
  $('deadline-save').disabled = false;
  if (result.ok) { $('deadline-form').reset(); toggleDeadlineForm(false); }
  else show('deadline-error', result.message);
  fit();
};

$('setup-form').onsubmit = async (e) => {
  e.preventDefault();
  const button = $('connect');
  if (button.disabled) return;
  button.disabled = true;
  button.textContent = 'Testing…';
  show('setup-error', '');
  const result = await api.connect($('key').value, $('list-link').value).catch(() => ({ ok: false, message: 'Something went wrong. Try again.' }));
  button.disabled = false;
  button.textContent = 'Connect';
  if (result.ok) { $('key').value = ''; actionError = null; }
  else show('setup-error', result.kind === 'access' ? `${result.message} Do step 2 below, then try again.` : result.message);
  fit();
};
$('setup-cancel').onclick = () => { $('key').value = ''; show('setup-error', ''); api.cancelSetup(); };
$('open-keys').onclick = () => api.openKeyPage();

window.addEventListener('contextmenu', (e) => { e.preventDefault(); api.menu(); });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());
window.addEventListener('online', () => api.refresh());

api.onState((next) => { state = next; render(); });
api.onMedia((next) => { media = next; renderMedia(); });
api.ready();
