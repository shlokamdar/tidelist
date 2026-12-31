const { app, BrowserWindow, Tray, Menu, ipcMain, net, powerMonitor, safeStorage, screen, session, shell, nativeImage } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createClient, parseListLink } = require('./notion');
const { createModel } = require('./model');
const { createMedia } = require('./media');
const { createStore } = require('./store');
const { localDay } = require('./dates');
const desktop = require('./desktop');

const KEY_PAGE_URL = 'https://www.notion.so/profile/integrations';
const PAGE = pathToFileURL(path.join(__dirname, 'index.html')).href;
const REFRESH_MS = 5 * 60 * 1000;
const WIDTH = 372;
const MARGIN = 36;

let win = null;
let tray = null;
let store = null;
let settings = {};
let key = null;          // stays in this process
let client = null;
let model = null;
let media = null;
let setupOpen = false;
let raised = false;      // brought to the front on request, until it loses focus
let quitting = false;
let height = 300;
let placed = null;       // where we last put the window ourselves
let today = localDay();

app.commandLine.appendSwitch('lang', 'en-GB'); // dates typed as dd/mm/yyyy

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWidget());
  app.on('before-quit', () => { quitting = true; media?.stop(); });
  app.on('window-all-closed', () => { /* stay in the tray */ });
  app.whenReady().then(start);
}

async function start() {
  app.setAppUserModelId('notion-desk-widget');
  Menu.setApplicationMenu(null);
  lockDownNetwork();

  store = createStore(app.getPath('userData'), safeStorage);
  settings = store.settings();
  key = await store.loadKey();
  client = createClient({ fetch: (url, options) => net.fetch(url, options), getKey: () => key, getSource: () => settings.dataSourceId });
  setupOpen = !connected();
  if (connected()) startModel(store.cache());
  keepAutoStart();

  const helperDir = app.isPackaged ? process.resourcesPath : path.join(__dirname, '../helper/target/x86_64-pc-windows-gnu/release');
  media = createMedia({ helper: path.join(helperDir, 'media-helper.exe'), onChange: pushMedia });
  if (settings.musicAndMoon !== false) media.start();

  registerIpc();
  createTray();
  createWindow();

  setInterval(refresh, REFRESH_MS);
  setInterval(() => { if (localDay() !== today) { today = localDay(); push(); refresh(); } }, 20000);
  powerMonitor.on('resume', () => { onWake(); pushMedia(); });
  for (const e of ['display-metrics-changed', 'display-added', 'display-removed']) screen.on(e, () => { place(); push(); });
}

function startModel(cache) {
  model?.dispose();
  model = createModel({ client, cache, saveCache: store.saveCache, onChange: push });
  model.refresh();
}

const connected = () => !!key && !!settings.dataSourceId;

function openList() {
  const link = parseListLink(settings.listUrl);
  if (link) shell.openExternal(link.url);
}

function refresh() { return connected() ? model?.refresh() : undefined; }

function onWake() {
  // Wi-Fi often needs a few seconds after waking.
  for (const delay of [2000, 15000]) setTimeout(refresh, delay);
}

// The page itself may load only its own files. Notion is called from this process.
function lockDownNetwork() {
  const s = session.defaultSession;
  s.setSpellCheckerEnabled(false);
  s.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  s.setPermissionCheckHandler(() => false);
  s.webRequest.onBeforeRequest((details, done) => {
    done({ cancel: !/^(file:|devtools:|https:\/\/api\.notion\.com\/)/.test(details.url) });
  });
}

// ---------- window ----------

function createWindow() {
  win = new BrowserWindow({
    width: WIDTH, height, show: false,
    frame: false, transparent: true, hasShadow: false, thickFrame: false,
    resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: false,
    title: 'Notion Desk Widget',
    ...(process.platform === 'win32' ? { type: 'toolbar', icon: path.join(__dirname, 'icon.ico') } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      spellcheck: false, devTools: !app.isPackaged
    }
  });
  place();

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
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
    if (setupOpen) showWidget();
    else { win.showInactive(); desktop.sendToBottom(win); }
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
    screen: setupOpen ? 'setup' : 'cards',
    canCancel: connected(),
    listUrl: settings.listUrl || '',
    maxHeight: maxHeight(),
    ...(model ? model.view() : {})
  });
}

function pushMedia() { win?.webContents.send('media', media.view()); }

// ---------- tray ----------

function createTray() {
  // Windows picks the right size out of the .ico for the current scaling.
  const icon = path.join(__dirname, 'icon.ico');
  tray = new Tray(process.platform === 'win32' ? icon : nativeImage.createEmpty());
  tray.setToolTip('Notion Desk Widget');
  tray.on('click', showWidget);
  updateTray();
}

function trayItems() {
  return [
    { label: 'Show', click: showWidget },
    { label: 'Refresh', enabled: connected(), click: refresh },
    { label: 'Open list in Notion', enabled: connected(), click: openList },
    { type: 'separator' },
    { label: 'Start with Windows', type: 'checkbox', checked: !!settings.autoStart, click: (item) => setAutoStart(item.checked) },
    { label: 'Show music and moon', type: 'checkbox', checked: settings.musicAndMoon !== false, click: (item) => setMusicAndMoon(item.checked) },
    { label: 'Reset position', click: resetPosition },
    { label: 'Change Notion key', click: openSetup },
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

function openSetup() {
  setupOpen = true;
  push();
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
  // Only our own window's main page may ask for anything.
  const trusted = (e) => !!win && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame && e.senderFrame.url.startsWith('file:');
  const on = (name, fn) => ipcMain.on(name, (e, ...args) => { if (trusted(e)) fn(...args); });
  const handle = (name, fn) => ipcMain.handle(name, (e, ...args) => {
    if (!trusted(e)) throw new Error('blocked');
    return fn(...args);
  });
  const notConnected = { ok: false, message: 'Connect Notion first.' };

  on('ready', () => { push(); pushMedia(); });
  on('press', (command) => media.press(command));
  on('refresh', refresh);
  on('menu', () => tray?.popUpContextMenu());
  on('open-list', openList);
  on('open-key-page', () => shell.openExternal(KEY_PAGE_URL));
  on('change-key', openSetup);
  on('cancel-setup', () => { if (connected()) { setupOpen = false; push(); } });
  on('height', (px) => {
    if (!Number.isFinite(px) || px < 1) return;
    const next = Math.ceil(px);
    if (next !== height) { height = next; place(); }
  });

  handle('connect', connect);
  handle('add-task', (title) => (model ? model.addTask(title) : notConnected));
  handle('add-deadline', (title, date) => (model ? model.addDeadline(title, date) : notConnected));
  handle('tick', (id) => (model ? model.tick(String(id)) : notConnected));
  handle('undo', (id) => (model ? model.undo(String(id)) : notConnected));
}

async function connect(input, link) {
  const candidate = String(input ?? '').trim();
  if (!/^[\x21-\x7e]{10,500}$/.test(candidate)) return { ok: false, message: 'That does not look like a Notion key. Copy the whole key and paste it again.' };
  const list = parseListLink(link);
  if (!list) return { ok: false, message: 'That does not look like a Notion list link. In Notion, open the list and copy its link.' };
  let source;
  let tasks;
  try {
    source = await client.findDataSource(list.id, candidate);
    tasks = await client.listOpenTasks({ key: candidate, source });
  } catch (err) {
    return { ok: false, kind: err.kind, message: err.kind ? err.message : 'Something went wrong. Try again.' };
  }
  try {
    await store.saveKey(candidate);
  } catch {
    return { ok: false, message: 'Windows could not encrypt the key, so it was not saved.' };
  }
  const firstTime = settings.autoStart === undefined;
  key = candidate;
  settings.listUrl = list.url;
  settings.dataSourceId = source;
  store.saveSettings(settings);
  setupOpen = false;
  const cache = { tasks, savedAt: Date.now() };
  store.saveCache(cache);
  startModel(cache);
  if (firstTime) setAutoStart(true);
  updateTray();
  push();
  return { ok: true };
}
