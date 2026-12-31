// Windows only: keeps the cards behind other windows, but in front of the
// desktop. "Show desktop" (Win+D) lifts the desktop itself above every normal
// window, cards included. Windows sends no message about that, so this looks a
// few times a second, and lifts the cards just above the desktop while it lasts.
// If anything here is unavailable the cards still work as a normal window.
const HWND_BOTTOM = 1;
const HWND_TOPMOST = -1;
const HWND_NOTOPMOST = -2;
const TRIES = 10;
const FLAGS = 0x0001 | 0x0002 | 0x0010 | 0x0200; // NOSIZE | NOMOVE | NOACTIVATE | NOOWNERZORDER
const GW_HWNDNEXT = 2; // the window behind
const GW_HWNDPREV = 3; // the window in front
const GWL_EXSTYLE = -20;
const WS_EX_TOPMOST = 0x8;
const WS_EX_TOOLWINDOW = 0x80;
const WS_EX_NOACTIVATE = 0x08000000;
const DWMWA_CLOAKED = 14; // drawn nowhere, though Windows calls it visible
const SW_SHOWNOACTIVATE = 4;
const LOOK_MS = 150;
const SHELL = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'Windows.UI.Core.CoreWindow',
  'XamlExplorerHostIslandWindow', 'ForegroundStaging', 'MultitaskingViewFrame', 'TaskListThumbnailWnd']);

const PROTOTYPES = {
  FindWindowExW: 'intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, str16 cls, str16 name)',
  GetWindow: 'intptr_t __stdcall GetWindow(intptr_t hwnd, uint cmd)',
  GetForegroundWindow: 'intptr_t __stdcall GetForegroundWindow()',
  GetClassNameW: 'int __stdcall GetClassNameW(intptr_t hwnd, _Out_ uint16_t *text, int max)',
  GetWindowLongW: 'int __stdcall GetWindowLongW(intptr_t hwnd, int index)',
  IsIconic: 'int __stdcall IsIconic(intptr_t hwnd)',
  IsWindowVisible: 'int __stdcall IsWindowVisible(intptr_t hwnd)',
  ShowWindow: 'int __stdcall ShowWindow(intptr_t hwnd, int cmd)',
  SetWindowPos: 'int __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int cx, int cy, uint flags)'
};

function loadUser32() {
  if (process.platform !== 'win32') return null;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    let cloak = null;
    try { cloak = koffi.load('dwmapi.dll').func('int __stdcall DwmGetWindowAttribute(intptr_t hwnd, uint what, _Out_ int *value, uint size)'); } catch { /* not needed */ }
    const f = Object.fromEntries(Object.entries(PROTOTYPES).map(([name, p]) => [name, user32.func(p)]));
    const handle = (h) => Number(h); // the library returns a number or a BigInt
    return {
      find: (after, cls, parent = 0) => handle(f.FindWindowExW(parent, after, cls, null)),
      behind: (h) => handle(f.GetWindow(h, GW_HWNDNEXT)),
      inFront: (h) => handle(f.GetWindow(h, GW_HWNDPREV)),
      foreground: () => handle(f.GetForegroundWindow()),
      className(h) {
        const text = new Uint16Array(64);
        return String.fromCharCode(...text.subarray(0, f.GetClassNameW(h, text, 64)));
      },
      topmost: (h) => (f.GetWindowLongW(h, GWL_EXSTYLE) & WS_EX_TOPMOST) !== 0,
      helper: (h) => (f.GetWindowLongW(h, GWL_EXSTYLE) & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) !== 0,
      cloaked(h) { const v = [0]; return !!cloak && cloak(h, DWMWA_CLOAKED, v, 4) === 0 && v[0] !== 0; },
      minimised: (h) => f.IsIconic(h) !== 0,
      visible: (h) => f.IsWindowVisible(h) !== 0,
      restore: (h) => { f.ShowWindow(h, SW_SHOWNOACTIVATE); },
      put: (h, after) => f.SetWindowPos(h, after, 0, 0, 0, 0, FLAGS) !== 0
    };
  } catch (err) {
    problem = String(err?.message || err);
    return null;
  }
}

// api: the calls above. card: gives the handle of the cards' window, or 0.
function createKeeper(api, card, raised = () => false) {
  let lifted = false;
  let tries = 0; // how often the cards were sent back without it working
  const history = []; // what the windows did lately, for the report

  // The window that holds the desktop icons: Progman, or a WorkerW.
  function desktop() {
    const holds = (h) => api.find(0, 'SHELLDLL_DefView', h) !== 0;
    const progman = api.find(0, 'Progman');
    if (progman && holds(progman)) return progman;
    for (let h = api.find(0, 'WorkerW'), n = 0; h && n < 50; h = api.find(h, 'WorkerW'), n++) if (holds(h)) return h;
    return 0;
  }

  function isBehind(h, other) {
    for (let next = api.behind(other), n = 0; next && n < 2000; next = api.behind(next), n++) if (next === h) return true;
    return false;
  }

  const isApp = (h) => api.visible(h) && !api.minimised(h) && !api.topmost(h) && !api.helper(h)
    && !api.cloaked(h) && !SHELL.has(api.className(h));

  // Are the cards in front of an app that is in front of the desktop?
  function overApps(me, icons) {
    for (let h = api.behind(me), n = 0; h && h !== icons && n < 2000; h = api.behind(h), n++) if (isApp(h)) return true;
    return false;
  }

  // Is an app being used? One that the desktop covers does not count: right
  // after Win+D, Windows can still name the covered app as the one in use.
  function appInFront(me, icons) {
    const h = api.foreground();
    return !!h && h !== me && isApp(h) && !isBehind(h, icons);
  }

  // In front of the desktop, but behind the taskbar and everything else on top.
  function lift(me, icons) {
    if (api.minimised(me)) api.restore(me);
    api.put(me, HWND_TOPMOST);
    // Windows refuses a place behind some of its own windows, so try the next one.
    for (let h = api.inFront(icons), n = 0; h && n < 2000; h = api.inFront(h), n++) {
      if (h !== me && api.topmost(h) && api.put(me, h)) break;
    }
    if (isBehind(me, icons)) api.put(me, HWND_TOPMOST);
  }

  // Behind every app, but never behind the desktop itself.
  function sendBack(me, icons) {
    // In two steps: from "always on top", Windows only goes as far as in front of the apps.
    if (api.topmost(me)) api.put(me, HWND_NOTOPMOST);
    api.put(me, HWND_BOTTOM);
    if (!icons || !isBehind(me, icons)) return;
    const next = api.inFront(icons);
    if (next && !api.topmost(next)) api.put(me, next);
  }

  function look() {
    const me = card();
    if (!me) { lifted = false; return; }
    const icons = desktop();
    const covered = !!icons && isBehind(me, icons);
    const busy = !!icons && appInFront(me, icons);
    const over = !!icons && !lifted && !covered && !raised() && overApps(me, icons);
    if (!over) tries = 0;
    note(me, icons, covered, busy, over);
    if (lifted && (busy || !icons || overApps(me, icons))) { // the apps are back
      sendBack(me, icons);
      lifted = false;
    } else if (covered && busy) {
      sendBack(me, icons);
    } else if (over && tries < TRIES) {
      tries++;
      sendBack(me, icons);
    } else if (covered && !busy) {
      lift(me, icons);
      lifted = true;
    }
  }

  // Only kinds of windows are noted, never their titles.
  function note(me, icons, covered, busy, over) {
    const name = (h) => (h ? api.className(h) : 'none');
    const front = api.foreground();
    const last = history.at(-1);
    const state = [front, icons, covered, busy, over, lifted, api.minimised(me), api.topmost(me)].join();
    if (last?.state === state) return;
    const list = [];
    for (let h = icons || me, n = 0; h && n < 12; h = api.inFront(h)) if (api.visible(h)) { list.unshift(`${h === me ? 'CARDS' : name(h)}${api.topmost(h) ? '^' : ''}${api.minimised(h) ? '_' : ''}`); n++; }
    history.push({ state, line: `${new Date().toISOString().slice(11, 23)} in use: ${name(front)} | icons: ${name(icons)} | covered ${covered} app ${busy} over apps ${over} lifted ${lifted} | cards minimised ${api.minimised(me)} top ${api.topmost(me)} | front to back: ${list.join(' > ')}` });
    if (history.length > 40) history.shift();
  }

  return {
    look,
    // Called when the cards get or lose focus, or appear.
    settle() {
      const me = card();
      if (me && !lifted) sendBack(me, desktop());
      look();
    },
    report: () => history.map((e) => e.line).join('\n')
  };
}

let keeper = null;
let problem = '';

// Starts keeping the window that `current` returns in its place.
function keep(current, raised) {
  const api = loadUser32();
  if (!api) { problem ||= 'Windows calls are not available.'; return; }
  keeper = createKeeper(api, () => {
    const win = current();
    return win && !win.isDestroyed() && win.isVisible() ? Number(win.getNativeWindowHandle().readBigInt64LE(0)) : 0;
  }, raised);
  setInterval(() => { try { keeper.look(); } catch (err) { problem = String(err?.message || err); } }, LOOK_MS);
}

function settle() {
  try { keeper?.settle(); } catch (err) { problem = String(err?.message || err); }
}

const report = () => `${problem ? `Problem: ${problem}\n` : ''}${keeper?.report() || 'Nothing noted yet.'}`;

module.exports = { keep, settle, report, createKeeper, PROTOTYPES };
