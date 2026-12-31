// Windows only: keeps the widget behind other windows. Electron has no
// "always at the bottom" option, so this calls user32.dll. If anything here is
// unavailable the widget still works as a normal window.
let api = null;

if (process.platform === 'win32') {
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    api = {
      FindWindow: user32.func('intptr_t __stdcall FindWindowW(str16 cls, str16 name)'),
      SetWindowPos: user32.func('bool __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int cx, int cy, uint flags)'),
      SetWindowLongPtr: user32.func('intptr_t __stdcall SetWindowLongPtrW(intptr_t hwnd, int index, intptr_t value)')
    };
  } catch {
    api = null;
  }
}

const HWND_BOTTOM = 1;
const GWLP_HWNDPARENT = -8;
// NOSIZE | NOMOVE | NOACTIVATE | NOOWNERZORDER
const FLAGS = 0x0001 | 0x0002 | 0x0010 | 0x0200;

const handleOf = (win) => win.getNativeWindowHandle().readBigInt64LE(0);

function sendToBottom(win) {
  if (!api || win.isDestroyed()) return;
  try { api.SetWindowPos(handleOf(win), HWND_BOTTOM, 0, 0, 0, 0, FLAGS); } catch { /* keep running */ }
}

// Makes the desktop the widget's owner, so "Show desktop" (Win+D) should leave it visible.
function attachToDesktop(win) {
  if (!api) return;
  try {
    const desktop = api.FindWindow('Progman', null);
    if (desktop) api.SetWindowLongPtr(handleOf(win), GWLP_HWNDPARENT, desktop);
  } catch { /* keep running */ }
}

module.exports = { sendToBottom, attachToDesktop, available: () => !!api };
