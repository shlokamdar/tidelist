const { app, BrowserWindow, Tray, Menu, clipboard, dialog, ipcMain, net, powerMonitor, safeStorage, screen, session, shell, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createClient, parseListLink } = require('./notion');
const { createLocal } = require('./local');
const { createTasks } = require('./tasks');
const { writeSafe } = require('./files');
const { createMedia } = require('./media');
const { createStore } = require('./store');
const { createNote } = require('./note');
const { createTimer } = require('./timer');
const { createReminders } = require('./reminders');
const { moonAt } = require('./moon');
const { CARDS, DEFAULT_LOOK, cleanLook, cleanCards } = require('./settings');
const { localDay } = require('./dates');
const desktop = require('./desktop');

const KEY_PAGE_URL = 'https://www.notion.so/profile/integrations';
const PAGE = pathToFileURL(path.join(__dirname, 'index.html')).href;
const PANEL = pathToFileURL(path.join(__dirname, 'panel.html')).href;
const WIDTH = 372;       // of one card, as in cards saved before columns existed
const MARGIN = 36;

let win = null;
let panel = null;        // the "Open Tidelist" window
let tray = null;
let store = null;
let settings = {};
let key = null;          // stays in this process
let client = null;
let local = null;
let tasks = null;
let note = null;
let services = {};       // what the cards need; each runs only while a card uses it
let dayTimer = null;
let saveTimer = null;
let testingKey = false;  // Notion may be contacted while a new key is tried
let media = null;
let timer = null;        // the focus timer
let reminders = null;    // the pet's
let raised = false;      // brought to the front on request, until it loses focus
let quitting = false;
let size = { width: WIDTH, height: 300 };
let empty = false;       // no card to show, so no window either
let placed = null;       // where we last put the window ourselves
let today = localDay();

// The app used to be called Notion Desk Widget. Whoever has that folder keeps using it.
if (!app.commandLine.hasSwitch('user-data-dir')) {
  const old = path.join(app.getPath('appData'), 'Notion Desk Widget');
  app.setPath('userData', fs.existsSync(path.join(old, 'settings.json')) ? old : path.join(app.getPath('appData'), 'Tidelist'));
}
app.commandLine.appendSwitch('lang', 'en-GB'); // dates typed as dd/mm/yyyy

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => (settings.setupDone ? showWidget() : openPanel()));
  app.on('before-quit', () => { quitting = true; media?.stop(); note?.flush(); flushSettings(); });
  app.on('window-all-closed', () => { /* stay in the tray */ });
  app.whenReady().then(start);
}

async function start() {
  app.setAppUserModelId('notion-desk-widget'); // kept, so Start with Windows has one entry only
  Menu.setApplicationMenu(null);
  lockDownNetwork();

  store = createStore(app.getPath('userData'), safeStorage);
  settings = store.settings();
  key = await store.loadKey();
  client = createClient({ fetch: (url, options) => net.fetch(url, options), getKey: () => key, getSource: () => settings.dataSourceId });
  local = createLocal(app.getPath('userData'));
  if (settings.setupDone === undefined) {
    // From before other storage existed: a Notion list stays as it is.
    const before = !!settings.dataSourceId; // even if the key cannot be read right now
    Object.assign(settings, { setupDone: before, storage: before ? 'notion' : 'laptop' });
    // Version 1.1 had music and the moon in one card. Now they are two.
    const on = settings.musicAndMoon !== false;
    if (before) settings.cards = [{ id: 'today' }, { id: 'deadlines' }, { id: 'moon', on }, { id: 'playing', on, options: { hideIdle: true } }];
    delete settings.musicAndMoon;
  }
  settings.look = cleanLook(settings.look);
  settings.cards = cleanCards(settings.cards);
  save({});
  tasks = createTasks({ store, local, notion: client, settings: () => settings, saveSettings: save, onChange: push });
  keepAutoStart();

  const helperDir = app.isPackaged ? process.resourcesPath : path.join(__dirname, '../helper/target/x86_64-pc-windows-gnu/release');
  media = createMedia({ helper: path.join(helperDir, 'media-helper.exe'), onChange: pushMedia });
  note = createNote({ store, clearNightly: () => optionsOf('note').nightly, onChange: push });
  timer = createTimer({ lengths: () => optionsOf('timer'), onChange: push, onEnd: timeIsUp });
  reminders = createReminders({ list: () => optionsOf('pet').reminders, idleSeconds: () => powerMonitor.getSystemIdleTime(), onChange: push, onDue: petCalls });
  let moonTimer;
  services = {
    tasks,
    moon: { start() { moonTimer = setInterval(push, 10 * 60 * 1000); }, stop() { clearInterval(moonTimer); } },
    playing: media,
    note,
    timer,
    pet: reminders
  };

  registerIpc();
  createTray();
  runServices();
  if (settings.setupDone) createWindow(); else openPanel();
  desktop.keep(() => win, () => raised);

  powerMonitor.on('resume', () => { onWake(); push(); });
  for (const e of ['display-metrics-changed', 'display-added', 'display-removed']) screen.on(e, () => { place(); push(); });
}

function save(patch) {
  Object.assign(settings, patch);
  store.saveSettings(settings);
}

// Sliders send many changes a second, so these reach the disk a moment later.
function saveSoon(patch) {
  Object.assign(settings, patch);
  saveTimer ||= setTimeout(flushSettings, 200);
}
function flushSettings() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  store.saveSettings(settings);
}

const connected = () => !!key && !!settings.dataSourceId;

function openList() {
  const link = parseListLink(settings.listUrl);
  if (link) shell.openExternal(link.url);
}

const optionsOf = (id) => settings.cards.find((c) => c.id === id).options;

// Starts what the visible cards need and stops the rest.
const running = new Set();
function runServices() {
  const on = settings.setupDone ? settings.cards.filter((c) => c.on) : [];
  const needed = new Set(on.map((c) => CARDS.get(c.id).service).filter(Boolean));
  for (const name of running) if (!needed.has(name)) { running.delete(name); services[name].stop(); }
  for (const name of needed) if (!running.has(name)) { running.add(name); services[name].start(); }
  clearInterval(dayTimer);
  dayTimer = on.length ? setInterval(checkDay, 20000) : null;
}

function checkDay() {
  if (localDay() === today) return;
  today = localDay();
  if (running.has('note')) note.newDay();
  push();
  refresh();
}

const notionOn = () => settings.storage === 'notion' && connected();

function refresh() { return tasks?.refresh(); }

function onWake() {
  // Wi-Fi often needs a few seconds after waking.
  for (const delay of [2000, 15000]) setTimeout(refresh, delay);
}

// Pages may load only the app's own files. Notion is called from this process, and
// only while it is in use.
function lockDownNetwork() {
  const s = session.defaultSession;
  s.setSpellCheckerEnabled(false);
  s.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  s.setPermissionCheckHandler(() => false);
  s.webRequest.onBeforeRequest((details, done) => {
    const notion = details.url.startsWith('https://api.notion.com/') && (settings.storage === 'notion' || testingKey);
    done({ cancel: !notion && !/^(file|devtools):/.test(details.url) });
  });
}

// ---------- window ----------

const webPreferences = () => ({
  preload: path.join(__dirname, 'preload.js'),
  contextIsolation: true, sandbox: true, nodeIntegration: false,
  spellcheck: false, devTools: !app.isPackaged
});

function lockPage(w) {
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
}

// The ordinary window with the start screen and settings.
function openPanel(tab) {
  if (panel) {
    if (tab) panel.webContents.send('panel-tab', tab);
    panel.show();
    panel.focus();
    return;
  }
  panel = new BrowserWindow({
    width: 920, height: 720, minWidth: 640, minHeight: 480, show: false,
    title: 'Tidelist', backgroundColor: '#111A25', autoHideMenuBar: true,
    ...(process.platform === 'win32' ? { icon: path.join(__dirname, 'icon.ico') } : {}),
    webPreferences: webPreferences()
  });
  lockPage(panel);
  panel.once('ready-to-show', () => panel.show());
  panel.on('closed', () => { panel = null; });
  panel.loadURL(PANEL + (tab ? `#${tab}` : ''));
}

function pushPanel() {
  panel?.webContents.send('panel-state', {
    setupDone: settings.setupDone, storage: settings.storage, connected: connected(), listUrl: settings.listUrl || '',
    backups: settings.storage === 'laptop' ? local.backups() : [], autoStart: settings.autoStart !== false,
    look: settings.look, defaultLook: DEFAULT_LOOK, cards: settings.cards, moon: moonAt(), today: localDay(), room: room()
  });
}

function createWindow() {
  win = new BrowserWindow({
    ...size, show: false,
    frame: false, transparent: true, hasShadow: false, thickFrame: false,
    resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: false,
    title: 'Tidelist',
    ...(process.platform === 'win32' ? { type: 'toolbar', icon: path.join(__dirname, 'icon.ico') } : {}),
    webPreferences: webPreferences()
  });
  place();

  lockPage(win);
  win.webContents.on('render-process-gone', () => { if (!quitting) setTimeout(() => win?.reload(), 1000); });

  win.on('focus', () => { if (!raised) desktop.settle(); });
  win.on('blur', () => { raised = false; desktop.settle(); });
  win.on('minimize', () => { win.restore(); desktop.settle(); });
  win.on('query-session-end', () => { quitting = true; });
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  win.on('closed', () => {
    win = null;
    if (!quitting) setTimeout(() => { if (!win) createWindow(); }, 3000); // e.g. Explorer restarted
  });
  win.on('system-context-menu', (e) => { e.preventDefault(); tray?.popUpContextMenu(); });

  let moveTimer;
  win.on('move', () => { clearTimeout(moveTimer); moveTimer = setTimeout(rememberPosition, 400); });

  win.once('ready-to-show', () => {
    if (!empty) win.showInactive();
    desktop.settle();
  });
  win.loadURL(PAGE);
}

function rememberPosition() {
  if (!win) return;
  const { x, y } = win.getBounds();
  // Ignore moves we made ourselves (allow for rounding at 125% or 150% scaling).
  if (placed && Math.abs(x - placed.x) <= 2 && Math.abs(y - placed.y) <= 2) return;
  save({ position: { x, y, width: size.width } });
  place();
}

function area() {
  const p = settings.position;
  const d = p ? screen.getDisplayNearestPoint({ x: p.x + Math.round((p.width || WIDTH) / 2), y: p.y + 30 }) : screen.getPrimaryDisplay();
  return d.workArea;
}

// The most room the cards may take, so they never run off the screen.
const room = () => ({ maxWidth: Math.max(200, area().width - 2 * MARGIN), maxHeight: Math.max(200, area().height - 2 * MARGIN) });

function place() {
  if (!win) return;
  const a = area();
  const width = Math.min(size.width, a.width);
  const height = Math.min(size.height, a.height);
  let { x, y } = settings.position || { x: settings.look.side === 'left' ? a.x + MARGIN : a.x + a.width - width - MARGIN, y: a.y + MARGIN };
  if (settings.position) {
    // On the right half of the screen the right edge stays put when the width changes.
    const old = settings.position.width || WIDTH;
    if (x + old / 2 > a.x + a.width / 2) x += old - width;
  }
  const clamp = (v, low, high) => Math.round(Math.max(low, Math.min(v, Math.max(low, high))));
  placed = { x: clamp(x, a.x, a.x + a.width - width), y: clamp(y, a.y, a.y + a.height - height) };
  win.setBounds({ ...placed, width, height });
}

function resize(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) return;
  const was = empty;
  empty = width < 1 || height < 1;
  if (empty) { win?.hide(); return; }
  const next = { width: Math.ceil(width), height: Math.ceil(height) };
  if (next.width !== size.width || next.height !== size.height) { size = next; place(); }
  if (was && win) { win.showInactive(); desktop.settle(); }
}

function showWidget() {
  if (!win || empty) { openPanel(empty ? 'cards' : undefined); return; }
  raised = true;
  win.show();
  win.moveTop();
  win.focus();
}

function push() {
  if (!win) return;
  win.webContents.send('state', {
    ...room(), look: settings.look, cards: settings.cards,
    data: { today: localDay(), tasks: tasksView(), moon: running.has('moon') ? moonAt() : null, note: running.has('note') ? note.view() : null, timer: running.has('timer') ? timer.view() : null, pet: running.has('pet') ? reminders.view() : null }
  });
}

// Tasks whose subtasks were folded away (or, in This week, unfolded).
const flipped = () => (Array.isArray(settings.flipped) ? settings.flipped : []);
function fold(key) {
  if (typeof key !== 'string' || !/^(today|deadline|week)-.{1,100}$/s.test(key)) return;
  const old = flipped();
  save({ flipped: old.includes(key) ? old.filter((k) => k !== key) : [...old, key].slice(-300) });
  push();
}

function tasksView() {
  const { range, show, coral } = optionsOf('deadlines');
  return { ...tasks.view({ keepFinished: optionsOf('today').finished === 'midnight', range, show, coral }), flipped: flipped() };
}

// A message by the tray icon, since the cards are often covered.
function tell(title, content) { if (process.platform === 'win32') tray?.displayBalloon({ title, content }); }

function timeIsUp(phase, { work, rest }) {
  if (phase === 'work') tell('Time for a break', `You focused for ${work} minutes. Your ${rest}-minute break has started.`);
  else tell('Break over', 'Start the timer again when you are ready.');
}

function petCalls(texts) {
  const { pet, message } = optionsOf('pet');
  if (message) tell(`Your ${pet} says`, texts.join('\n'));
}

function pushMedia() { win?.webContents.send('media', media.view()); }

// ---------- tray ----------

function createTray() {
  // Windows picks the right size out of the .ico for the current scaling.
  const icon = path.join(__dirname, 'icon.ico');
  tray = new Tray(process.platform === 'win32' ? icon : nativeImage.createEmpty());
  tray.setToolTip('Tidelist');
  tray.on('click', showWidget);
  updateTray();
}

function trayItems() {
  return [
    { label: 'Show', enabled: !!settings.setupDone, click: showWidget },
    { label: `Tidelist ${app.getVersion()}`, enabled: false },
    { label: 'Open Tidelist', click: () => openPanel() },
    { label: 'Refresh', enabled: notionOn(), click: refresh },
    { label: 'Open list in Notion', enabled: notionOn(), click: openList },
    { type: 'separator' },
    { label: 'Start with Windows', type: 'checkbox', checked: !!settings.autoStart, click: (item) => setAutoStart(item.checked) },
    { label: 'Reset position', click: resetPosition },
    { label: 'Change Notion key', enabled: settings.storage === 'notion', click: () => openPanel('data') },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() }
  ];
}

function updateTray() { tray.setContextMenu(Menu.buildFromTemplate(trayItems())); }

function resetPosition() {
  delete settings.position;
  store.saveSettings(settings);
  place();
  showWidget();
}

function setAutoStart(on) {
  settings.autoStart = on;
  store.saveSettings(settings);
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: on, path: process.execPath });
  updateTray();
}

// If the folder was moved, point Windows at the new place.
function keepAutoStart() {
  if (settings.autoStart && app.isPackaged && !app.getLoginItemSettings({ path: process.execPath }).openAtLogin) {
    app.setLoginItemSettings({ openAtLogin: true, path: process.execPath });
  }
}

// ---------- messages from the page ----------

function registerIpc() {
  // Only the main pages of our own two windows may ask for anything.
  const trusted = (e) => [win, panel].some((w) => w && e.sender === w.webContents && e.senderFrame === w.webContents.mainFrame) && e.senderFrame.url.startsWith('file:');
  const on = (name, fn) => ipcMain.on(name, (e, ...args) => { if (trusted(e)) fn(...args); });
  const handle = (name, fn) => ipcMain.handle(name, (e, ...args) => {
    if (!trusted(e)) throw new Error('blocked');
    return fn(...args);
  });
  const model = () => tasks.model();
  const off = { ok: false, message: 'Tasks are turned off.' };

  on('ready', () => { push(); pushMedia(); });
  on('press', (command) => media.press(command));
  on('timer', (command) => { if (running.has('timer')) timer.press(command); });
  on('pet', (command) => { if (running.has('pet')) reminders.press(command); });
  on('fold', fold);
  on('refresh', refresh);
  on('menu', () => tray?.popUpContextMenu());
  on('open-list', openList);
  on('open-key-page', () => shell.openExternal(KEY_PAGE_URL));
  on('open-panel', (tab) => openPanel(/^[a-z]+$/.test(tab) ? tab : undefined));
  on('panel-ready', pushPanel);
  on('dismiss-notice', () => tasks.dismissNotice());
  on('size', (width, height) => resize(width, height));
  on('save-note', (text) => { if (running.has('note')) note.set(text); });
  on('save-look', (raw) => {
    const look = cleanLook(raw);
    if (look.side !== settings.look.side) delete settings.position; // go to that side
    saveSoon({ look });
    place();
    push();
  });
  on('save-cards', (raw) => {
    saveSoon({ cards: cleanCards(raw) });
    if (running.has('note')) note.newDay();
    runServices();
    push();
    pushMedia();
  });

  handle('copy-text', (text) => { // only ever written, never read
    if (typeof text !== 'string' || text.length > 5000) return { ok: false };
    clipboard.writeText(text);
    return { ok: true };
  });
  handle('connect', connect);
  handle('add-task', (title) => (model() ? model().addTask(title) : off));
  handle('add-deadline', (title, date) => (model() ? model().addDeadline(title, date) : off));
  handle('tick', (id) => (model() ? model().tick(String(id)) : off));
  handle('use-storage', async (kind) => {
    if (!['laptop', 'notion'].includes(kind)) return { ok: false, message: 'Unknown choice.' };
    if (kind === 'notion' && !connected()) return { ok: false, message: 'Connect Notion first.' };
    return changed(await tasks.switchTo(kind));
  });
  handle('copy-across', async () => changed(await tasks.copyAcross()));
  handle('export-tasks', exportTasks);
  handle('import-tasks', importTasks);
  handle('restore-backup', restoreBackup);
  handle('finish-setup', finishSetup);
  handle('edit-task', (id, change) => (model() ? model().edit(String(id), change || {}) : off));
  handle('open-steps', (id) => (model() ? model().openSteps(String(id)) : off));
  handle('add-step', (id, title) => (model() ? model().addStep(String(id), title) : off));
  handle('set-step', (id, stepId, done) => (model() ? model().setStep(String(id), String(stepId), done === true) : off));
  handle('remove-step', (id, stepId) => (model() ? model().removeStep(String(id), String(stepId)) : off));
  handle('undo', (id) => (model() ? model().undo(String(id)) : off));
}

async function connect(input, link) {
  const candidate = String(input ?? '').trim();
  if (!/^[\x21-\x7e]{10,500}$/.test(candidate)) return { ok: false, message: 'That does not look like a Notion key. Copy the whole key and paste it again.' };
  const list = parseListLink(link);
  if (!list) return { ok: false, message: 'That does not look like a Notion list link. In Notion, open the list and copy its link.' };
  let source;
  let found;
  testingKey = true;
  try {
    source = await client.findDataSource(list.id, candidate);
    found = await client.listOpenTasks({ key: candidate, source });
  } catch (err) {
    return { ok: false, kind: err.kind, message: err.kind ? err.message : 'Something went wrong. Try again.' };
  } finally {
    testingKey = false;
  }
  try {
    await store.saveKey(candidate);
  } catch {
    return { ok: false, message: 'Windows could not encrypt the key, so it was not saved.' };
  }
  key = candidate;
  save({ listUrl: list.url, dataSourceId: source });
  store.saveCache({ tasks: found, savedAt: Date.now() });
  if (settings.storage === 'notion') { await tasks.reopen(); return changed({ ok: true, copy: 0 }); }
  return changed(await tasks.switchTo('notion'));
}

function changed(result) {
  updateTray();
  push();
  pushPanel();
  return result;
}

function finishSetup(options) {
  save({ setupDone: true });
  setAutoStart(options?.autoStart !== false);
  runServices();
  if (!win) createWindow(); else push();
  updateTray();
  pushPanel();
  return { ok: true };
}

// ---------- export, import and backups ----------

async function exportTasks() {
  const pick = await dialog.showSaveDialog(panel, {
    title: 'Export tasks', defaultPath: path.join(app.getPath('documents'), `tidelist-tasks-${localDay()}.json`),
    filters: [{ name: 'Tidelist tasks', extensions: ['json'] }]
  });
  if (pick.canceled || !pick.filePath) return { ok: false, message: '' };
  try {
    writeSafe(pick.filePath, await tasks.exportText());
    return { ok: true, message: `Saved as ${path.basename(pick.filePath)}.` };
  } catch (err) {
    return { ok: false, message: `Not exported. ${err.kind ? err.message : 'The file could not be saved there.'}` };
  }
}

async function importTasks() {
  if (settings.storage !== 'laptop') return { ok: false, message: 'Import works when tasks are saved on this laptop.' };
  const pick = await dialog.showOpenDialog(panel, { title: 'Import tasks', properties: ['openFile'], filters: [{ name: 'Tidelist tasks', extensions: ['json'] }] });
  if (pick.canceled || !pick.filePaths.length) return { ok: false, message: '' };
  try {
    if (fs.statSync(pick.filePaths[0]).size > 20 * 1024 * 1024) throw new Error('too big');
    const { added, same, different } = local.importText(fs.readFileSync(pick.filePaths[0], 'utf8'));
    await tasks.reopen();
    const parts = [`${added} added`];
    if (same) parts.push(`${same} already here`);
    if (different) parts.push(`${different} differ from yours, so yours were kept`);
    return changed({ ok: true, message: `${parts.join(', ')}.` });
  } catch {
    return { ok: false, message: 'Nothing was imported. That file is not a Tidelist export.' };
  }
}

async function restoreBackup(name) {
  if (settings.storage !== 'laptop') return { ok: false, message: 'Backups are for tasks saved on this laptop.' };
  try {
    const count = local.restore(String(name));
    await tasks.reopen();
    return changed({ ok: true, message: `Restored. ${count} unfinished ${count === 1 ? 'task' : 'tasks'}. Your earlier list is under "Before the last restore".` });
  } catch {
    return { ok: false, message: 'Not restored. Your current list is unchanged.' };
  }
}
