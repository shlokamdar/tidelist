// Starts the real app with a throwaway data folder and Notion calls sent to the
// local mock. The shipped code has no switch for this: it all happens here.
const { app, dialog, nativeImage, net, Tray, safeStorage, session, shell } = require('electron');

app.commandLine.appendSwitch('user-data-dir', process.env.TEST_DATA);
app.setPath('userData', process.env.TEST_DATA);
globalThis.t = { base: process.env.TEST_BASE, login: [], opened: [], outside: [] };

if (process.env.TEST_NOW) {
  const RealDate = Date;
  const shift = RealDate.parse(process.env.TEST_NOW) - RealDate.now();
  globalThis.Date = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + shift); }
    static now() { return RealDate.now() + shift; }
  };
}
// A stand-in for media-helper.exe. TEST_NO_HELPER leaves the real call in, which fails here.
const childProcess = require('node:child_process');
if (!process.env.TEST_NO_HELPER) {
  const { EventEmitter } = require('node:events');
  const { PassThrough } = require('node:stream');
  Object.assign(t, { pressed: [], helpers: 0, running: 0 });
  childProcess.spawn = () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
    child.stdin.on('data', (d) => t.pressed.push(String(d).trim()));
    child.stdin.on('finish', () => { t.running--; });
    t.helpers++;
    t.running++;
    t.send = (song) => child.stdout.write(`${JSON.stringify({ song })}\n`);
    t.crash = () => child.emit('exit', 1);
    return child;
  };
}
// Five quiet minutes pass in three seconds.
const realTimeout = setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, ms === 5 * 60 * 1000 ? 3000 : ms, ...a);
t.picture = (w, h) => {
  const px = Buffer.alloc(w * h * 4, 255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([150 - (y * 90) / h, 90 + (x * 60) / w, 60 + (x * 160) / w], (y * w + x) * 4);
  return nativeImage.createFromBitmap(px, { width: w, height: h }).toPNG().toString('base64');
};
dialog.showSaveDialog = async () => ({ canceled: false, filePath: t.file });
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [t.file] });
const setMenu = Tray.prototype.setContextMenu;
Tray.prototype.setContextMenu = function (menu) { t.menu = menu; return setMenu.call(this, menu); };
const realFetch = net.fetch.bind(net);
net.fetch = (url, options) => {
  if (!url.startsWith('https://api.notion.com/v1/')) t.outside.push(url);
  return realFetch(url.replace('https://api.notion.com', t.base), options);
};
Object.defineProperty(app, 'isPackaged', { value: true });
app.setLoginItemSettings = (s) => t.login.push(s);
app.getLoginItemSettings = () => ({ openAtLogin: true });
shell.openExternal = async (url) => { t.opened.push(url); };
app.whenReady().then(() => {
  if (process.platform === 'linux') safeStorage.setUsePlainTextEncryption(true);
  // The app blocks everything except Notion, so let only the local mock through as well.
  const { webRequest } = session.defaultSession;
  const real = webRequest.onBeforeRequest.bind(webRequest);
  webRequest.onBeforeRequest = (fn) => real((d, done) => (/^http:\/\/127\.0\.0\.1:/.test(d.url) ? done({}) : fn(d, done)));
});
require('../src/main.js');
