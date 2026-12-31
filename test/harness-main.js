// Starts the real app with a throwaway data folder and Notion calls sent to the
// local mock. The shipped code has no switch for this: it all happens here.
const { app, net, safeStorage, session, shell } = require('electron');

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
