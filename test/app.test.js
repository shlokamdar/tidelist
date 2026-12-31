// End-to-end test: the real app, a mock Notion, sample tasks. Needs Playwright.
// `node test/app.test.js 1` and `... 2` (3, 4) run one part each, which can go side by side.
process.env.TZ = 'Asia/Kolkata';
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { _electron } = require('playwright');
const { startMock, GOOD_KEY, LINK, DATA_SOURCE } = require('./mock-notion');
const { localDay } = require('../src/dates');

const root = path.join(__dirname, '..');
const out = path.join(root, 'test-output');
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localDay(d); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let mock;
let data;

async function launch(extra = {}, args = []) {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: [path.join(__dirname, 'harness-main.js'), ...(process.platform === 'linux' ? ['--no-sandbox', '--password-store=basic'] : []), ...args],
    // Linux takes the locale from here; on Windows the app's own `lang` switch sets it.
    env: { ...process.env, LANGUAGE: 'en_GB', TEST_DATA: data, TEST_BASE: mock.base, ...extra }
  });
  const opened = { app, page: null, panel: null };
  const add = (p) => { p.setDefaultTimeout(6000); if (p.url().includes('panel.html')) opened.panel = p; else opened.page = p; };
  add(await app.firstWindow());
  app.on('window', (p) => { p.waitForURL(/html/).then(() => add(p), () => {}); });
  if (opened.page) await opened.page.waitForSelector('.card:not([hidden])');
  else await opened.panel.waitForSelector('#title:not(:empty)');
  return opened;
}
async function openPanel(tab) {
  s.panel = null;
  await s.page.evaluate((t) => window.widget.openPanel(t), tab);
  await until(() => s.panel, 'panel');
  await s.panel.waitForSelector('#content > *');
  return s.panel;
}
// Goes through the start screen from wherever it is.
async function finishSetup() {
  const p = s.panel;
  for (let i = 0; i < 5 && !p.isClosed(); i++) { await p.click('#next').catch(() => {}); await sleep(250); }
  await until(() => s.page, 'widget');
  await s.page.waitForSelector('.card:not([hidden])');
}
async function chooseNotion(p, key = GOOD_KEY) {
  await p.check('input[value="notion"]');
  await p.fill('#list-link', LINK);
  await p.fill('#key', key);
  await p.press('#key', 'Enter');
}
const shot = async (page, name) => { await sleep(150); await page.screenshot({ path: path.join(out, `${name}.png`), omitBackground: true }); };
const names = (page, list = 'today-list') => page.locator(`#${list} .name`).allTextContents();
const until = async (fn, what) => {
  for (let i = 0; i < 100; i++) { if (await fn()) return; await sleep(100); }
  throw new Error(`Timed out: ${what}`);
};
const setBase = (app, base) => app.evaluate((_e, b) => { globalThis.t.base = b; }, base);
const bounds = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
const refresh = (page) => page.evaluate(() => window.widget.refresh());

const sample = () => [
  mock.page({ id: 'a', title: 'Sample: reply to emails', due: day(0) }),
  mock.page({ id: 'b', title: 'Sample: revise one topic', due: day(0) }),
  mock.page({ id: 'c', title: 'Sample: finish draft', due: null }),
  mock.page({ id: 'd', title: 'Sample assignment', due: day(2), type: 'Deadline' }),
  mock.page({ id: 'e', title: 'Sample application', due: day(6), type: 'Deadline' }),
  mock.page({ id: 'f', title: 'Sample club event', due: day(22), type: 'Deadline' })
];

const tests = [];
let half = 1;
const test = (name, fn) => tests.push([name, fn, half]);
let s;

test('first run: On this laptop is preselected; a wrong key is refused and not saved', async () => {
  s = await launch();
  assert.ok(await s.panel.isChecked('input[value="laptop"]'));
  await shot(s.panel, '01-start');
  await chooseNotion(s.panel, 'ntn_wrong_key_123456');
  await s.panel.waitForSelector('#connect-error:not([hidden])');
  assert.match(await s.panel.textContent('#connect-error'), /did not accept/);
  assert.ok(!fs.existsSync(path.join(data, 'key.bin')));
});

test('a key that cannot see the list explains what to do', async () => {
  mock.noAccess = true;
  await s.panel.fill('#key', GOOD_KEY);
  await s.panel.press('#key', 'Enter');
  await until(async () => /cannot see/.test(await s.panel.textContent('#connect-error')), 'access message');
  await shot(s.panel, '03-no-access');
  mock.noAccess = false;
});

test('a good key connects, turns on Start with Windows and is stored encrypted only', async () => {
  mock.tasks = sample();
  await s.panel.press('#key', 'Enter');
  await s.panel.waitForSelector('#notion-form', { state: 'detached' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'settings.json'))).dataSourceId, DATA_SOURCE);
  await finishSetup();
  await until(async () => (await names(s.page)).length === 3, 'list');
  assert.deepEqual(await names(s.page), ['Sample: reply to emails', 'Sample: revise one topic', 'Sample: finish draft']);
  assert.deepEqual(await s.page.locator('#deadline-list .when').allTextContents(), ['2 days', '6 days', '3 weeks']);
  const login = await s.app.evaluate(() => globalThis.t.login);
  assert.equal(login.length, 1);
  assert.equal(login[0].openAtLogin, true);
  for (const f of fs.readdirSync(data, { recursive: true })) {
    const p = path.join(data, String(f));
    if (fs.lstatSync(p).isFile()) assert.ok(!fs.readFileSync(p).includes(GOOD_KEY), `key found in ${f}`);
  }
});

test('window: right place, secure settings, not on top, not in the taskbar', async () => {
  const w = await s.app.evaluate(({ BrowserWindow, screen }) => {
    const b = BrowserWindow.getAllWindows()[0];
    return { b: b.getBounds(), a: screen.getPrimaryDisplay().workArea, top: b.isAlwaysOnTop(), p: b.webContents.getLastWebPreferences() };
  });
  assert.equal(w.b.x + w.b.width, w.a.x + w.a.width - 36);
  assert.equal(w.b.y, w.a.y + 36);
  assert.equal(w.top, false);
  assert.ok(w.p.contextIsolation && w.p.sandbox && !w.p.nodeIntegration);
  assert.equal(await s.page.evaluate(() => typeof require + typeof process), 'undefinedundefined');
  assert.equal(await s.page.evaluate(() => fetch('https://example.com').then(() => 'ok', () => 'blocked')), 'blocked');
});

test('tick, undo and tick again', async () => {
  const done = () => mock.tasks.find((t) => t.id === 'a').properties.Done.checkbox;
  await s.page.click('[data-key="box-a"]');
  await s.page.waitForSelector('[data-key="undo-a"]');
  await shot(s.page, '04-ticked');
  await until(done, 'saved as done');
  await s.page.click('[data-key="undo-a"]');
  await until(() => !done(), 'undone in Notion');
  await sleep(1500);
  assert.equal((await names(s.page))[0], 'Sample: reply to emails');
  assert.equal(await s.page.locator('.ticked').count(), 0);
  await s.page.click('[data-key="box-a"]');
  const start = Date.now();
  await until(async () => (await names(s.page)).length === 2, 'row leaves after 5 seconds');
  const took = Date.now() - start;
  assert.ok(took > 4300 && took < 6000, `undo window was ${took} ms`);
  assert.ok(done());
});

test('add a task: To-do, due today, date only', async () => {
  await s.page.fill('#task-title', '<b>Call</b> the bank & ask');
  await s.page.press('#task-title', 'Enter');
  await until(async () => (await s.page.inputValue('#task-title')) === '', 'input cleared');
  assert.ok((await names(s.page)).includes('<b>Call</b> the bank & ask')); // shown as plain text
  assert.equal(await s.page.locator('#today-list b').count(), 0);
  const p = mock.log.findLast((l) => l.url === '/v1/pages').body.properties;
  assert.deepEqual([p.Due, p.Type], [{ date: { start: day(0) } }, { select: { name: 'To-do' } }]);
});

test('add a deadline: asks for name and date', async () => {
  await s.page.click('#deadline-open');
  await s.page.fill('#deadline-title', 'Tomorrow deadline');
  await s.page.press('#deadline-title', 'Enter');
  await s.page.waitForSelector('#deadline-error:not([hidden])');
  await shot(s.page, '05-deadline-form');
  await s.page.fill('#deadline-date', day(1));
  await s.page.click('#deadline-save');
  await until(async () => (await names(s.page, 'deadline-list'))[0] === 'Tomorrow deadline', 'sorted first');
  assert.equal(await s.page.locator('#deadline-list .when').first().textContent(), 'Tomorrow');
});

test('a failed save keeps the text; a failed tick puts the task back', async () => {
  mock.failWrites = 500;
  await s.page.fill('#task-title', 'Keep this text');
  await s.page.press('#task-title', 'Enter');
  await s.page.waitForSelector('#task-error:not([hidden])');
  assert.equal(await s.page.inputValue('#task-title'), 'Keep this text');
  await s.page.click('[data-key="box-b"]');
  await s.page.waitForSelector('#banner:not([hidden])');
  assert.ok((await names(s.page)).includes('Sample: revise one topic'));
  await shot(s.page, '06-save-failed');
  mock.failWrites = null;
  await s.page.press('#task-title', 'Enter');
  await until(async () => (await s.page.inputValue('#task-title')) === '', 'second try works');
});

test('offline shows the saved list and keeps typed text', async () => {
  const before = await names(s.page);
  await setBase(s.app, 'http://127.0.0.1:1');
  await refresh(s.page);
  await until(async () => /^Offline · saved/.test(await s.page.textContent('#note')), 'offline note');
  assert.deepEqual(await names(s.page), before);
  await s.page.fill('#task-title', 'Typed offline');
  await s.page.press('#task-title', 'Enter');
  await s.page.waitForSelector('#task-error:not([hidden])');
  assert.equal(await s.page.inputValue('#task-title'), 'Typed offline');
  await shot(s.page, '07-offline');
});

test('moving it is remembered; restart while offline keeps key, list and position', async () => {
  await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setPosition(300, 120));
  await sleep(900);
  await s.app.close();
  s = await launch({ TEST_BASE: 'http://127.0.0.1:1' });
  await until(async () => /^Offline/.test(await s.page.textContent('#note')), 'offline after restart');
  assert.ok((await names(s.page)).includes('Sample: revise one topic'));
  const b = await bounds(s.app);
  assert.deepEqual([b.x, b.y], [300, 120]);
});

test('only one copy runs', async () => {
  const { spawn } = require('node:child_process');
  const second = spawn(require('electron'), [path.join(__dirname, 'harness-main.js'), '--no-sandbox'], { env: { ...process.env, TEST_DATA: data, TEST_BASE: mock.base } });
  const code = await Promise.race([new Promise((r) => second.on('exit', r)), sleep(10000).then(() => 'still running')]);
  if (code === 'still running') second.kill();
  assert.equal(code, 0);
});

test('refreshes after waking', async () => {
  await setBase(s.app, mock.base);
  const before = mock.log.length;
  await s.app.evaluate(({ powerMonitor }) => { powerMonitor.emit('resume'); });
  await until(() => mock.log.length > before, 'query after wake');
  await until(async () => (await s.page.textContent('#note')) === '', 'online again');
});

test('overdue, no date and long names', async () => {
  mock.tasks = [
    mock.page({ id: 'o', title: 'Late task', due: day(-3) }),
    mock.page({ id: 'l', title: 'A very long task name that keeps going well past the edge of the card so it has to wrap and then stop politely after two lines', due: `${day(0)}T00:00:00.000+05:30` }),
    mock.page({ id: 'u', title: 'Supercalifragilisticexpialidocious_without_any_spaces_at_all_in_it' }),
    mock.page({ id: 'x', title: 'Overdue report', due: day(-1), type: 'Deadline' }),
    mock.page({ id: 'y', title: 'Due today', due: day(0), type: 'Deadline' }),
    mock.page({ id: 'z', title: 'A long deadline name that also needs more than a single line to fit', due: day(13), type: 'Deadline' })
  ];
  await sleep(200);
  await refresh(s.page);
  await until(async () => (await names(s.page)).includes('Late task'), 'new list');
  assert.deepEqual(await s.page.locator('#deadline-list .when').allTextContents(), ['Overdue', 'Today', '13 days']);
  assert.equal(await s.page.locator('#today-list .overdue').count(), 2);
  assert.equal(await s.page.evaluate(() => document.documentElement.scrollWidth <= 372), true);
  await shot(s.page, '08-overdue-long');
});

test('the date field uses day/month/year', async () => {
  assert.match(await s.page.evaluate(() => new Date(2027, 0, 6).toLocaleDateString()), /^0?6\/0?1\/2027$/);
});

test('0 tasks', async () => {
  mock.tasks = [];
  await refresh(s.page);
  await until(async () => (await names(s.page))[0] === 'Nothing left for today', 'empty state');
  await shot(s.page, '09-empty');
});

test('30 tasks scroll and stay on screen', async () => {
  mock.tasks = Array.from({ length: 30 }, (_, i) => mock.page({ id: `n${i}`, title: `Task number ${i + 1}`, due: day(0), type: i % 2 ? 'Deadline' : 'To-do' }));
  await refresh(s.page);
  await until(async () => (await names(s.page)).length === 30, '30 rows');
  await sleep(400);
  const fits = await s.app.evaluate(({ BrowserWindow, screen }) => {
    const b = BrowserWindow.getAllWindows()[0].getBounds(); const a = screen.getPrimaryDisplay().workArea;
    return b.y + b.height <= a.y + a.height;
  });
  assert.ok(fits);
  assert.ok(await s.page.evaluate(() => document.getElementById('app').offsetHeight <= window.innerHeight));
  await shot(s.page, '10-thirty');
});

test('a key that stops working shows Change key; setup can be cancelled', async () => {
  mock.failNext = [{ status: 401 }];
  await refresh(s.page);
  await until(async () => (await s.page.textContent('#banner-action')) === 'Change key', 'auth banner');
  await shot(s.page, '11-key-rejected');
  s.panel = null;
  await s.page.click('#banner-action');
  await until(() => s.panel, 'settings open');
  await s.panel.click('#change-key');
  await s.panel.waitForSelector('#notion-form');
  assert.equal(await s.panel.inputValue('#key'), '');
  await s.panel.close();
});

test('only Notion was contacted, and quitting works', async () => {
  assert.deepEqual(await s.app.evaluate(() => globalThis.t.outside), []);
  await s.app.close();
});

half = 2;
async function connect() {
  mock.tasks = sample();
  s = await launch();
  await chooseNotion(s.panel);
  await s.panel.waitForSelector('#notion-form', { state: 'detached' });
  await finishSetup();
  await s.app.close();
}
test('connect (part 2)', connect);

test('first load: skeleton, then offline with nothing saved', async () => {
  fs.rmSync(path.join(data, 'tasks.json'));
  mock.delay = 2500;
  s = await launch();
  await s.page.waitForSelector('.bar');
  await shot(s.page, '12-loading');
  mock.delay = 0;
  await s.page.waitForSelector('#today-list .name');
  await s.app.close();
  fs.rmSync(path.join(data, 'tasks.json'));
  s = await launch({ TEST_BASE: 'http://127.0.0.1:1' });
  await until(async () => /no saved list/.test(await s.page.textContent('#banner-text')), 'offline with nothing saved');
  await shot(s.page, '13-offline-empty');
  await s.app.close();
});

test('midnight in India: tomorrow becomes today while running', async () => {
  mock.tasks = [mock.page({ id: 'm', title: 'Due on the 6th', due: '2027-01-06' }), mock.page({ id: 'd', title: 'Deadline on the 6th', due: '2027-01-06', type: 'Deadline' })];
  s = await launch({ TEST_NOW: '2027-01-05T18:29:50Z' }); // 23:59:50 IST
  await until(async () => (await s.page.locator('#deadline-list .when').allTextContents())[0] === 'Tomorrow', 'Tomorrow before midnight');
  assert.deepEqual(await names(s.page), ['Nothing left for today']);
  for (let i = 0; i < 4 && (await names(s.page)).length < 2; i++) await until(async () => (await names(s.page)).length === 2, 'rollover').catch(() => {});
  assert.deepEqual((await names(s.page)).sort(), ['Deadline on the 6th', 'Due on the 6th']);
  assert.equal(await s.page.locator('#deadline-list .when').first().textContent(), 'Today');
  await s.page.fill('#task-title', 'Just after midnight');
  await s.page.press('#task-title', 'Enter');
  await until(async () => (await s.page.inputValue('#task-title')) === '', 'added');
  assert.equal(mock.log.findLast((l) => l.url === '/v1/pages').body.properties.Due.date.start, '2027-01-06');
  await s.app.close();
});

for (const scale of [1.25, 1.5, 2]) {
  test(`display scaling ${scale * 100}%`, async () => {
    mock.tasks = sample();
    const saved = JSON.parse(fs.readFileSync(path.join(data, 'settings.json')));
    delete saved.position;
    fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify(saved));
    s = await launch({}, [`--force-device-scale-factor=${scale}`]);
    await until(async () => (await names(s.page)).length === 3, 'list');
    await sleep(500);
    const r = await s.app.evaluate(({ BrowserWindow, screen }) => ({ b: BrowserWindow.getAllWindows()[0].getBounds(), a: screen.getPrimaryDisplay().workArea }));
    assert.ok(Math.abs(r.b.x + r.b.width - (r.a.x + r.a.width - 36)) <= 1 && r.b.y + r.b.height <= r.a.y + r.a.height, JSON.stringify(r));
    await shot(s.page, `14-scale-${scale * 100}`);
    await s.app.close();
  });
}

half = 3;
const song = (extra) => s.app.evaluate((_e, x) => {
  const { wide, ...rest } = x;
  globalThis.t.send({ title: 'Midnight City', artist: 'M83', playing: true, prev: true, toggle: true, next: true, art: wide ? globalThis.t.picture(320, 180) : '', ...rest });
}, extra || {});
const shown = (id) => s.page.evaluate((i) => !document.getElementById(i).classList.contains('off') && !document.getElementById('extra').hidden, id);
const pressed = () => s.app.evaluate(() => globalThis.t.pressed.splice(0));

test('connect (part 3)', connect);

test('moon shows when nothing plays: 42% lit and waning on 31 Dec 2026', async () => {
  mock.tasks = [...sample(), ...[30, 40, 50].map((n) => mock.page({ id: `more${n}`, title: `Later deadline ${n}`, due: day(n), type: 'Deadline' }))];
  s = await launch({ TEST_NOW: '2026-12-31T19:00:00+05:30' });
  await until(() => shown('moon'), 'moon');
  assert.equal(await s.page.textContent('#moon-name'), 'Waning crescent');
  assert.equal(await s.page.textContent('#moon-lit'), '42% lit');
  assert.equal(await s.page.textContent('#moon-next'), 'New moon in 8 days');
  await until(async () => (await names(s.page)).length === 3, 'list');
  await sleep(1300);
  await shot(s.page, '20-moon');
});

test('at most 4 deadlines show before scrolling', async () => {
  const r = await s.page.evaluate(() => { const d = document.getElementById('deadline-list'); return { shown: d.clientHeight / d.children[0].offsetHeight, all: d.children.length }; });
  assert.equal(r.all, 6);
  assert.ok(Math.abs(r.shown - 4) < 0.05, `${r.shown} rows`);
});

test('playing: art, title, artist and buttons that work', async () => {
  await song({ wide: true });
  await until(() => shown('music'), 'music');
  await until(() => s.page.locator('#art').isVisible(), 'art');
  assert.deepEqual([await s.page.textContent('#song-title'), await s.page.textContent('#song-artist')], ['Midnight City', 'M83']);
  assert.equal(await s.page.getAttribute('#toggle', 'aria-label'), 'Pause');
  await sleep(1300);
  await shot(s.page, '21-playing');
  for (const id of ['prev', 'toggle', 'next']) await s.page.click(`#${id}`);
  await until(async () => (await s.app.evaluate(() => globalThis.t.pressed.length)) === 3, 'three presses');
  assert.deepEqual(await pressed(), ['prev', 'toggle', 'next']);
});

test('skip to a long title with no art and unsupported buttons', async () => {
  await song({ title: 'A really long live version title that goes on and on (Remastered 2026, Official Video) <b>x</b>', artist: 'An artist with a rather long name as well, featuring several others', prev: false, next: false });
  await until(() => s.page.locator('#no-art').isVisible(), 'music note');
  assert.ok(!(await s.page.locator('#art').isVisible()));
  assert.ok(await s.page.evaluate(() => { const t = document.getElementById('song-title'); return t.scrollWidth > t.clientWidth && getComputedStyle(t).textOverflow === 'ellipsis'; }));
  assert.equal(await s.page.locator('#extra b').count(), 0);
  assert.deepEqual(await s.page.evaluate(() => ['prev', 'toggle', 'next'].map((i) => document.getElementById(i).disabled)), [true, false, true]);
  await s.page.evaluate(() => { window.widget.press('next'); window.widget.press('rm -rf'); });
  await sleep(300);
  assert.deepEqual(await pressed(), []);
  await shot(s.page, '22-long-no-art');
});

test('broken art falls back to the note', async () => {
  await song({ art: Buffer.from('not a picture').toString('base64') });
  await sleep(400);
  assert.ok(await s.page.locator('#no-art').isVisible());
});

test('pause keeps the song, then the moon after 5 quiet minutes; playing brings it back', async () => {
  await song({ wide: true, playing: false });
  await until(async () => (await s.page.getAttribute('#toggle', 'aria-label')) === 'Play', 'play icon');
  assert.ok(await shown('music'));
  await sleep(1500);
  assert.ok(await shown('music'));
  await until(() => shown('moon'), 'moon after the wait');
  await sleep(1600);
  assert.equal(await s.page.textContent('#song-title'), '');
  await song({ playing: true });
  await until(() => shown('music'), 'music again');
  await sleep(3500);
  assert.ok(await shown('music'), 'a playing song never turns into the moon');
});

test('closing the tab greys the buttons, then shows the moon', async () => {
  await s.app.evaluate(() => globalThis.t.send(null));
  await until(() => s.page.evaluate(() => ['prev', 'toggle', 'next'].every((i) => document.getElementById(i).disabled)), 'all grey');
  assert.ok(await shown('music'));
  await sleep(1300);
  await shot(s.page, '23-tab-closed');
  await until(() => shown('moon'), 'moon');
});

test('tray item turns it off and on, and restart remembers', async () => {
  await song();
  const item = () => s.app.evaluate(({ Menu }) => globalThis.t.menu.items.find((i) => i.label === 'Show music and moon').checked);
  const click = () => s.app.evaluate(() => { const i = globalThis.t.menu.items.find((x) => x.label === 'Show music and moon'); i.click(); });
  assert.equal(await item(), true);
  await click();
  await until(() => s.page.locator('#extra').isHidden(), 'hidden');
  assert.equal(await s.app.evaluate(() => globalThis.t.running), 0);
  await s.app.close();
  s = await launch();
  await sleep(500);
  assert.ok(await s.page.locator('#extra').isHidden());
  assert.equal(await item(), false);
  await click();
  await until(() => shown('moon'), 'back on');
});

test('song details never reach the disk or Notion', async () => {
  await song({ title: 'ZzSecretSongTitle', artist: 'ZzSecretArtist' });
  await until(async () => (await s.page.textContent('#song-title')) === 'ZzSecretSongTitle', 'song');
  await refresh(s.page);
  await sleep(800);
  await s.app.close();
  assert.ok(!JSON.stringify(mock.log).includes('ZzSecret'));
  for (const f of fs.readdirSync(data, { recursive: true })) {
    const p = path.join(data, String(f));
    if (!fs.lstatSync(p).isFile()) continue;
    const bytes = fs.readFileSync(p);
    assert.ok(!bytes.includes('ZzSecret') && !bytes.includes(Buffer.from('ZzSecret', 'utf16le')), `song found in ${f}`);
  }
});

test('a missing helper still leaves the moon', async () => {
  s = await launch({ TEST_NO_HELPER: '1' });
  await until(() => shown('moon'), 'moon');
  await s.app.close();
});

test('all three cards fit a small laptop screen at 150%', async () => {
  mock.tasks = Array.from({ length: 30 }, (_, i) => mock.page({ id: `n${i}`, title: `Task number ${i + 1}`, due: day(0), type: i % 2 ? 'Deadline' : 'To-do' }));
  s = await launch({}, ['--force-device-scale-factor=1.5']);
  await song({ wide: true });
  await until(async () => (await names(s.page)).length === 30, 'list');
  await sleep(1500);
  const r = await s.page.evaluate(() => ({ bottom: document.getElementById('extra').getBoundingClientRect().bottom, inner: window.innerHeight }));
  assert.ok(r.bottom <= r.inner + 0.5, JSON.stringify(r));
  const w = await s.app.evaluate(({ BrowserWindow, screen }) => ({ b: BrowserWindow.getAllWindows()[0].getBounds(), a: screen.getPrimaryDisplay().workArea }));
  assert.ok(w.b.y + w.b.height <= w.a.y + w.a.height);
  await shot(s.page, '24-small-screen');
  await s.app.close();
});

half = 4;
const local = () => JSON.parse(fs.readFileSync(path.join(data, 'laptop-tasks.json'))).tasks;
const said = (p, re) => until(async () => re.test(await p.textContent('#message')), String(re));
const addTask = async (title) => {
  await s.page.fill('#task-title', title);
  await s.page.press('#task-title', 'Enter');
  await until(async () => (await s.page.inputValue('#task-title')) === '', `added ${title}`);
};

test('new user: tasks are saved on the laptop, with no contact with Notion', async () => {
  const calls = mock.log.length;
  fs.renameSync(data, `${data}-other`); // a truly empty folder
  fs.mkdirSync(data);
  s = await launch();
  await finishSetup();
  assert.deepEqual(await names(s.page), ['Nothing left for today']);
  await addTask('Buy milk');
  await addTask('Water plants');
  await s.page.click('#deadline-open');
  await s.page.fill('#deadline-title', 'Essay');
  await s.page.fill('#deadline-date', day(1));
  await s.page.click('#deadline-save');
  await until(async () => (await names(s.page, 'deadline-list'))[0] === 'Essay', 'deadline');
  assert.deepEqual(local().map((t) => [t.title, t.due, t.type, t.done]), [['Buy milk', day(0), 'To-do', false], ['Water plants', day(0), 'To-do', false], ['Essay', day(1), 'Deadline', false]]);
  await s.page.locator('.box').first().click();
  await until(() => local()[0].done, 'done in the file');
  await s.page.click('text=Undo');
  await until(() => !local()[0].done, 'undone in the file');
  assert.equal(mock.log.length, calls);
  assert.equal(await s.page.evaluate(() => fetch('https://api.notion.com/v1/users').then(() => 'ok', () => 'blocked')), 'blocked');
});

test('laptop tasks survive a restart', async () => {
  await s.app.close();
  s = await launch();
  await until(async () => (await names(s.page)).includes('Buy milk'), 'tasks back');
});

test('export, then import adds only what is new and changes nothing', async () => {
  const p = await openPanel('data');
  const file = path.join(data, 'export.json');
  await s.app.evaluate((_e, f) => { globalThis.t.file = f; }, file);
  await p.click('#export');
  await said(p, /Saved as export.json/);
  const saved = JSON.parse(fs.readFileSync(file));
  assert.equal(saved.tasks.length, 3);
  saved.tasks[0].title = 'Changed elsewhere';
  saved.tasks.push({ title: '<i>From a friend</i>', due: day(0), type: 'To-do', area: 'Uni' }, { nonsense: true });
  fs.writeFileSync(file, JSON.stringify(saved));
  await p.click('#import');
  await said(p, /1 added, 2 already here, 1 differ/);
  assert.equal(local()[0].title, 'Buy milk');
  assert.equal(local().length, 4);
  assert.ok((await names(s.page)).includes('<i>From a friend</i>'));
  const before = fs.readFileSync(path.join(data, 'laptop-tasks.json'), 'utf8');
  fs.writeFileSync(file, '{broken');
  await p.click('#import');
  await said(p, /Nothing was imported/);
  assert.equal(fs.readFileSync(path.join(data, 'laptop-tasks.json'), 'utf8'), before);
});

test('restore a backup, and undo the restore', async () => {
  fs.mkdirSync(path.join(data, 'backups'), { recursive: true });
  fs.writeFileSync(path.join(data, 'backups', `tasks-${day(-1)}.json`), JSON.stringify({ tasks: [{ title: 'From yesterday' }] }));
  await s.panel.close();
  const p = await openPanel('data');
  await p.selectOption('#backup', `tasks-${day(-1)}.json`);
  await p.click('#restore');
  await shot(p, '30-data');
  await p.click('#restore-yes');
  await said(p, /Restored. 1 unfinished task/);
  await until(async () => (await names(s.page))[0] === 'From yesterday', 'restored list shows');
  await p.selectOption('#backup', 'before-last-restore.json');
  await p.click('#restore');
  await p.click('#restore-yes');
  await until(() => local().length === 4, 'back again');
});

test('switch to Notion and copy unfinished tasks; originals stay; repeating adds no doubles', async () => {
  mock.tasks = [mock.page({ id: 'n1', title: 'Already in Notion', due: day(0) }), mock.page({ id: 'n2', title: 'Buy milk', due: day(0) })];
  const p = s.panel;
  await chooseNotion(p);
  await p.waitForSelector('#offer');
  assert.match(await p.textContent('#offer'), /3 unfinished tasks on this laptop/);
  assert.equal(mock.tasks.length, 2); // nothing copied before saying yes
  await shot(p, '31-copy-offer');
  await p.click('#copy');
  await said(p, /3 copied to Notion/);
  assert.equal(mock.tasks.length, 5);
  assert.equal(mock.tasks.find((t) => /friend/.test(t.properties.Task.title[0].plain_text)).properties.Area.select.name, 'Uni');
  assert.equal(local().length, 4);
  await until(async () => (await names(s.page)).includes('Already in Notion'), 'Notion list shows');
  await p.check('input[value="laptop"]');
  await p.waitForSelector('#offer');
  assert.match(await p.textContent('#offer'), /1 unfinished task in Notion/);
  await p.click('#copy');
  await said(p, /1 copied to this laptop/);
  assert.equal(mock.tasks.length, 5);
  assert.equal(local().length, 5);
  const calls = mock.log.length;
  await addTask('Back on the laptop');
  await refresh(s.page);
  await sleep(500);
  assert.equal(mock.log.length, calls, 'Notion is left alone');
  await p.check('input[value="notion"]'); // the saved key still works
  await p.waitForSelector('#offer');
  assert.match(await p.textContent('#offer'), /1 unfinished task on this laptop/);
  await p.check('input[value="laptop"]');
  await s.app.close();
});

test('a damaged file falls back to the newest backup and is kept', async () => {
  fs.writeFileSync(path.join(data, 'laptop-tasks.json'), '{"tasks":[{"tit');
  for (const f of fs.readdirSync(path.join(data, 'backups'))) if (f !== `tasks-${day(-1)}.json`) fs.rmSync(path.join(data, 'backups', f));
  s = await launch();
  await until(async () => /was damaged/.test(await s.page.textContent('#banner-text')), 'notice');
  assert.deepEqual(await names(s.page), ['From yesterday']);
  assert.ok(fs.readdirSync(data).some((f) => f.startsWith('laptop-tasks.damaged-')));
  await s.page.click('#banner-action');
  await until(() => s.page.locator('#banner').isHidden(), 'dismissed');
  await s.app.close();
});

test('the setup from version 1 keeps working', async () => {
  fs.rmSync(data, { recursive: true });
  fs.renameSync(`${data}-other`, data);
  mock.tasks = sample();
  const old = path.join(data, 'settings.json');
  const saved = JSON.parse(fs.existsSync(old) ? fs.readFileSync(old) : '{}');
  if (!saved.dataSourceId) { s = await launch(); await chooseNotion(s.panel); await s.panel.waitForSelector('#notion-form', { state: 'detached' }); await finishSetup(); await s.app.close(); }
  const v2 = JSON.parse(fs.readFileSync(old));
  fs.writeFileSync(old, JSON.stringify({ autoStart: true, listUrl: v2.listUrl, dataSourceId: v2.dataSourceId, position: { x: 200, y: 90 } }));
  s = await launch();
  assert.equal(s.panel, null);
  await until(async () => (await names(s.page)).length === 3, 'Notion tasks');
  const b = await bounds(s.app);
  assert.deepEqual([b.x, b.y], [200, 90]);
  await s.app.close();
});

(async () => {
  fs.mkdirSync(out, { recursive: true });
  data = fs.mkdtempSync(path.join(out, 'data-'));
  mock = await startMock();
  let failed = 0;
  const only = Number(process.argv[2]);
  const chosen = tests.filter((t) => !only || t[2] === only);
  for (const [name, fn, part] of chosen) {
    if (part > 1 && !only && name.startsWith('connect')) continue; // already connected

    try { await fn(); console.log(`PASS  ${name}`); }
    catch (err) { failed++; console.log(`FAIL  ${name}\n      ${String(err.message).split('\n').slice(0, 6).join('\n      ')}`); if (process.env.BAIL) break; }
  }
  await s?.app.close().catch(() => {});
  await mock.stop();
  console.log(`${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
