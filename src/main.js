const { app, BrowserWindow, Tray, Menu, dialog, ipcMain, net, powerMonitor, safeStorage, screen, session, shell, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createClient, parseListLink } = require('./notion');
const { createLocal } = require('./local');
const { createTasks } = require('./tasks');
const { writeSafe } = require('./files');
const { createMedia } = require('./media');
const { createStore } = require('./store');
const { localDay } = require('./dates');
const desktop = require('./desktop');

const KEY_PAGE_URL = 'https://www.notion.so/profile/integrations';
const PAGE = pathToFileURL(path.join(__dirname, 'index.html')).href;
const PANEL = pathToFileURL(path.join(__dirname, 'panel.html')).href;
const WIDTH = 372;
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
let testingKey = false;  // Notion may be contacted while a new key is tried
let media = null;
let raised = false;      // brought to the front on request, until it loses focus
let quitting = false;
let height = 300;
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
  app.on('before-quit', () => { quitting = true; media?.stop(); });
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
    // From before other storage existed: a working Notion connection stays as it is.
    save({ setupDone: connected(), storage: connected() ? 'notion' : 'laptop' });
  }
  tasks = createTasks({ store, local, notion: client, settings: () => settings, saveSettings: save, onChange: push });
  if (settings.setupDone) tasks.start();
  keepAutoStart();

  const helperDir = app.isPackaged ? process.resourcesPath : path.join(__dirname, '../helper/target/x86_64-pc-windows-gnu/release');
  media = createMedia({ helper: path.join(helperDir, 'media-helper.exe'), onChange: pushMedia });
  if (settings.musicAndMoon !== false) media.start();

  registerIpc();
  createTray();
  if (settings.setupDone) createWindow(); else openPanel();

  setInterval(() => { if (localDay() !== today) { today = localDay(); push(); refresh(); } }, 20000);
  powerMonitor.on('resume', () => { onWake(); pushMedia(); });
  for (const e of ['display-metrics-changed', 'display-added', 'display-removed']) screen.on(e, () => { place(); push(); });
}

function save(patch) {
  Object.assign(settings, patch);
  store.saveSettings(settings);
}

const connected = () => !!key && !!settings.dataSourceId;

function openList() {
  const link = parseListLink(settings.listUrl);
  if (link) shell.openExternal(link.url);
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
    backups: settings.storage === 'laptop' ? local.backups() : [], autoStart: settings.autoStart !== false
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: WIDTH, height, show: false,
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

  win.on('focus', () => { if (!raised) desktop.sendToBottom(win); });
  win.on('blur', () => { raised = false; desktop.sendToBottom(win); });
  win.on('minimize', () => { win.restore(); desktop.sendToBottom(win); });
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
    desktop.attachToDesktop(win);
    win.showInactive();
    desktop.sendToBottom(win);
  });
  win.loadURL(PAGE);
}

function rememberPosition() {
  if (!win) return;
  const { x, y } = win.getBounds();
  // Ignore moves we made ourselves (allow for rounding at 125% or 150% scaling).
  if (placed && Math.abs(x - placed.x) <= 2 && Math.abs(y - placed.y) <= 2) return;
  settings.position = { x, y };
  store.saveSettings(settings);
  place();
}

function area() {
  const p = settings.position;
  const d = p ? screen.getDisplayNearestPoint({ x: p.x + Math.round(WIDTH / 2), y: p.y + 30 }) : screen.getPrimaryDisplay();
  return d.workArea;
}

const maxHeight = () => Math.max(300, area().height - 2 * MARGIN);

function place() {
  if (!win) return;
  const a = area();
  const p = settings.position || { x: a.x + a.width - WIDTH - MARGIN, y: a.y + MARGIN };
  const h = Math.min(height, maxHeight());
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
  placed = { x: clamp(p.x, a.x, a.x + a.width - WIDTH), y: clamp(p.y, a.y, a.y + a.height - h) };
  win.setBounds({ ...placed, width: WIDTH, height: h });
}

function showWidget() {
  if (!win) return;
  raised = true;
  win.show();
  win.moveTop();
  win.focus();
}

function push() {
  if (!win) return;
  win.webContents.send('state', {
    maxHeight: maxHeight(),
    ...tasks.view()
  });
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
    { label: 'Open Tidelist', click: () => openPanel() },
    { label: 'Refresh', enabled: notionOn(), click: refresh },
    { label: 'Open list in Notion', enabled: notionOn(), click: openList },
    { type: 'separator' },
    { label: 'Start with Windows', type: 'checkbox', checked: !!settings.autoStart, click: (item) => setAutoStart(item.checked) },
    { label: 'Show music and moon', type: 'checkbox', checked: settings.musicAndMoon !== false, click: (item) => setMusicAndMoon(item.checked) },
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

function setMusicAndMoon(on) {
  settings.musicAndMoon = on;
  store.saveSettings(settings);
  if (on) media.start(); else media.stop();
  pushMedia();
  updateTray();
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
  on('refresh', refresh);
  on('menu', () => tray?.popUpContextMenu());
  on('open-list', openList);
  on('open-key-page', () => shell.openExternal(KEY_PAGE_URL));
  on('open-panel', (tab) => openPanel(/^[a-z]+$/.test(tab) ? tab : undefined));
  on('panel-ready', pushPanel);
  on('dismiss-notice', () => tasks.dismissNotice());
  on('height', (px) => {
    if (!Number.isFinite(px) || px < 1) return;
    const next = Math.ceil(px);
    if (next !== height) { height = next; place(); }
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
  tasks.start();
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
