// Windows only: keeps the cards behind other windows, but in front of the
// desktop. "Show desktop" (Win+D) lifts the desktop itself above every normal
// window, cards included. Windows sends no message about that, so this looks a
// few times a second, and lifts the cards just above the desktop while it lasts.
// If anything here is unavailable the cards still work as a normal window.
const HWND_BOTTOM = 1;
const HWND_TOPMOST = -1;
const FLAGS = 0x0001 | 0x0002 | 0x0010 | 0x0200; // NOSIZE | NOMOVE | NOACTIVATE | NOOWNERZORDER
const GW_HWNDNEXT = 2; // the window behind
const GW_HWNDPREV = 3; // the window in front
const GWL_EXSTYLE = -20;
const WS_EX_TOPMOST = 0x8;
const WS_EX_TOOLWINDOW = 0x80;
const WS_POPUP = 0x80000000;
const SW_SHOWNOACTIVATE = 4;
const LOOK_MS = 150;
const SHELL = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd']);

const PROTOTYPES = {
  FindWindowExW: 'intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, str16 cls, str16 name)',
  GetWindow: 'intptr_t __stdcall GetWindow(intptr_t hwnd, uint cmd)',
  GetForegroundWindow: 'intptr_t __stdcall GetForegroundWindow()',
  GetClassNameW: 'int __stdcall GetClassNameW(intptr_t hwnd, _Out_ uint16_t *text, int max)',
  GetWindowLongW: 'int __stdcall GetWindowLongW(intptr_t hwnd, int index)',
  IsIconic: 'int __stdcall IsIconic(intptr_t hwnd)',
  IsWindowVisible: 'int __stdcall IsWindowVisible(intptr_t hwnd)',
  ShowWindow: 'int __stdcall ShowWindow(intptr_t hwnd, int cmd)',
  SetWindowPos: 'int __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int cx, int cy, uint flags)',
  CreateWindowExW: 'intptr_t __stdcall CreateWindowExW(uint ex, str16 cls, str16 name, uint style, int x, int y, int w, int h, intptr_t parent, intptr_t menu, intptr_t instance, intptr_t param)'
};

function loadUser32() {
  if (process.platform !== 'win32') return null;
  try {
    const user32 = require('koffi').load('user32.dll');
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
      minimised: (h) => f.IsIconic(h) !== 0,
      visible: (h) => f.IsWindowVisible(h) !== 0,
      restore: (h) => { f.ShowWindow(h, SW_SHOWNOACTIVATE); },
      put: (h, after) => { f.SetWindowPos(h, after, 0, 0, 0, 0, FLAGS); },
      createMarker: () => handle(f.CreateWindowExW(WS_EX_TOOLWINDOW, 'Static', null, WS_POPUP, 0, 0, 0, 0, 0, 0, 0, 0))
    };
  } catch {
    return null;
  }
}

// api: the calls above. card: gives the handle of the cards' window, or 0.
function createKeeper(api, card) {
  let marker = 0;    // an invisible window kept right behind the lifted desktop
  let lifted = false;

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

  // An app is being used, so the cards belong at the back whatever else is true.
  function appInFront(me) {
    const h = api.foreground();
    return !!h && h !== me && api.visible(h) && !api.minimised(h) && !api.topmost(h) && !SHELL.has(api.className(h));
  }

  // In front of the desktop, but behind the taskbar and everything else on top.
  function lift(me, icons) {
    if (api.minimised(me)) api.restore(me);
    let above = api.inFront(icons);
    for (let n = 0; above && n < 2000 && (above === me || !api.topmost(above)); n++) above = api.inFront(above);
    api.put(me, above || HWND_TOPMOST);
  }

  function look() {
    const me = card();
    if (!me) { lifted = false; return; }
    const icons = desktop();
    const show = !!icons && !appInFront(me) && isBehind(lifted ? marker : me, icons);
    if (show === lifted) return;
    if (show) {
      marker ||= api.createMarker();
      if (!marker) return;
      api.put(marker, icons);
      lift(me, icons);
    } else {
      api.put(me, HWND_BOTTOM);
    }
    lifted = show;
  }

  return {
    look,
    // Called when the cards get or lose focus, or appear.
    settle() {
      const me = card();
      if (me && !lifted) api.put(me, HWND_BOTTOM);
      look();
    }
  };
}

let keeper = null;

// Starts keeping the window that `current` returns in its place.
function keep(current) {
  const api = loadUser32();
  if (!api) return;
  keeper = createKeeper(api, () => {
    const win = current();
    return win && !win.isDestroyed() && win.isVisible() ? Number(win.getNativeWindowHandle().readBigInt64LE(0)) : 0;
  });
  setInterval(() => { try { keeper.look(); } catch { /* keep running */ } }, LOOK_MS);
}

function settle() {
  try { keeper?.settle(); } catch { /* keep running */ }
}

module.exports = { keep, settle, createKeeper, PROTOTYPES };
