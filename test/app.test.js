// End-to-end test: the real app, a mock Notion, sample tasks. Needs Playwright.
// `node test/app.test.js 1` and `... 2` (up to 8) run one part each, which can go side by side.
process.env.TZ = 'Asia/Kolkata';
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { _electron } = require('playwright');
const { startMock, GOOD_KEY, LINK, DATA_SOURCE } = require('./mock-notion');
const { localDay } = require('../src/dates');

const root = path.join(__dirname, '..');
const out = path.join(root, 'test-output');
let clock = null; // the day the app is told it is, where a test sets one
const day = (n) => { const d = clock ? new Date(clock) : new Date(); d.setDate(d.getDate() + n); return localDay(d); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let mock;
let data;

async function launch(extra = {}, args = [], waitForCards = true) {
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
  if (opened.page) { if (waitForCards) await opened.page.waitForSelector('.card:not([hidden])'); }
  else await opened.panel.waitForSelector('#title:not(:empty)');
  return opened;
}
// For when no card is on, so there is nothing to wait for.
async function launchBare() {
  return launch({}, [], false);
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
  for (let i = 0; i < 5 && !p.isClosed(); i++) { await p.click('#continue').catch(() => {}); await sleep(250); }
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
  await until(async () => /^Offline · saved/.test(await s.page.textContent('#status-note')), 'offline note');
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
  await until(async () => /^Offline/.test(await s.page.textContent('#status-note')), 'offline after restart');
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
  await until(async () => (await s.page.textContent('#status-note')) === '', 'online again');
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
  assert.equal(await s.page.locator('#today-list .coral').count(), 2);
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
const pressed = () => s.app.evaluate(() => globalThis.t.pressed.splice(0));
const settingsFile = () => JSON.parse(fs.readFileSync(path.join(data, 'settings.json')));
const edit = (change) => { const f = settingsFile(); change(f); fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify(f)); };
const cardIn = (f, id) => f.cards.find((c) => c.id === id);
const setCard = (id, patch) => edit((f) => Object.assign(cardIn(f, id), patch, { options: { ...cardIn(f, id).options, ...patch.options } }));
const order = () => s.page.evaluate(() => [...document.querySelectorAll('.card')].map((c) => c.id));
const visible = (id) => s.page.locator(`#${id}`).isVisible();
const songTitle = () => s.page.textContent('#song-title');
const fits = async () => {
  await sleep(300);
  const w = await s.app.evaluate(({ BrowserWindow, screen }) => { const b = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'Tidelist cards').getBounds(); return { b, a: screen.getDisplayMatching(b).workArea }; });
  assert.ok(w.b.x >= w.a.x && w.b.y >= w.a.y && w.b.x + w.b.width <= w.a.x + w.a.width && w.b.y + w.b.height <= w.a.y + w.a.height, JSON.stringify(w));
  const inside = await s.page.evaluate(() => [...document.querySelectorAll('.card:not([hidden])')].every((c) => { const r = c.getBoundingClientRect(); return r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; }));
  assert.ok(inside, `every card is inside the window ${JSON.stringify([w, await s.page.evaluate(() => [innerWidth, innerHeight, document.getElementById('app').style.cssText, ...[...document.querySelectorAll('.card:not([hidden])')].map((c) => { const r = c.getBoundingClientRect(); return [c.id, r.left, r.top, r.right, r.bottom].map((v) => (v.toFixed ? Math.round(v) : v)).join(' '); })])])}`);
  const overlap = await s.page.evaluate(() => { const b = [...document.querySelectorAll('.card:not([hidden])')].map((c) => c.getBoundingClientRect()); return b.some((x, i) => b.some((y, k) => k > i && x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1)); });
  assert.ok(!overlap, 'cards do not overlap');
};

test('connect (part 3)', connect);

const withLater = () => [...sample(), ...[30, 40, 50].map((n) => mock.page({ id: `more${n}`, title: `Later deadline ${n}`, due: day(n), type: 'Deadline' }))];
test('new users get Today, Deadlines and Moon; nothing runs for the cards that are off', async () => {
  clock = '2026-12-31T19:00:00+05:30';
  mock.tasks = withLater();
  s = await launch({ TEST_NOW: clock });
  await until(async () => (await names(s.page)).length === 3, 'list');
  clock = null;
  assert.deepEqual(await order(), ['today', 'deadlines', 'moon']);
  assert.equal(await s.app.evaluate(() => globalThis.t.helpers), 0);
});

test('moon: 42% lit and waning on 31 Dec 2026; southern view; moon only', async () => {
  assert.equal(await s.page.textContent('#moon-name'), 'Waning crescent');
  assert.equal(await s.page.textContent('#moon-lit'), '42% lit');
  assert.equal(await s.page.textContent('#moon-next'), 'New moon in 8 days');
  await shot(s.page, '20-moon');
  await s.app.close();
  setCard('moon', { options: { detail: 'moon', view: 'south' } });
  s = await launch({ TEST_NOW: '2026-12-31T19:00:00+05:30' });
  assert.ok(await s.page.locator('#moon .details').isHidden());
  assert.equal(await s.page.getAttribute('#moon svg > g', 'transform'), 'rotate(180)');
  await s.app.close();
});

test('at most 4 deadlines and the chosen number of tasks show before scrolling', async () => {
  mock.tasks = withLater(); // back to the real date
  mock.tasks.push(...[1, 2, 3, 4].map((n) => mock.page({ id: `t${n}`, title: `Extra ${n}`, due: day(0) })));
  setCard('today', { options: { rows: 3 } });
  s = await launch();
  await until(async () => (await names(s.page)).length === 7, 'list');
  await sleep(300);
  const rows = (id) => s.page.evaluate((i) => { const d = document.getElementById(i); return Math.round((d.clientHeight / d.children[0].offsetHeight) * 10) / 10; }, id);
  assert.equal(await rows('today-list'), 3);
  assert.equal(await rows('deadline-list'), 4);
  await s.app.close();
});

test('deadline options: next 7 days, dates, coral 3 days before', async () => {
  setCard('deadlines', { options: { range: 7, show: 'date', coral: 3 } });
  s = await launch();
  await until(async () => (await names(s.page, 'deadline-list')).length === 2, 'two within 7 days');
  const label = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  assert.ok((await s.page.locator('#deadline-list .when').first().textContent()).startsWith(label(2)));
  assert.equal(await s.page.locator('#deadline-list .coral').count(), 1);
  await s.app.close();
  setCard('deadlines', { options: { range: 'all', show: 'left', coral: 0 } });
});

test('finished tasks can stay until midnight, survive a restart and be reopened', async () => {
  setCard('today', { options: { rows: 8, finished: 'midnight' } });
  s = await launch({ TEST_NOW: '2027-01-05T18:28:00Z' });
  await until(async () => (await names(s.page)).length > 3, 'list');
  await s.page.click('[data-key="box-a"]');
  await sleep(5600);
  assert.equal(await s.page.locator('.ticked').count(), 1);
  assert.equal(await s.page.locator('text=Undo').count(), 0);
  await s.app.close();
  s = await launch({ TEST_NOW: '2027-01-05T18:28:20Z' });
  await until(async () => (await s.page.locator('.ticked').count()) === 1, 'still there');
  await s.page.click('.ticked .box');
  await until(async () => (await s.page.locator('.ticked').count()) === 0, 'reopened');
  await until(() => !mock.tasks.find((t) => t.id === 'a').properties.Done.checkbox, 'reopened in Notion');
  await s.page.click('[data-key="box-a"]');
  await until(() => mock.tasks.find((t) => t.id === 'a').properties.Done.checkbox, 'done again');
  await s.app.close();
  s = await launch({ TEST_NOW: '2027-01-05T18:31:00Z' }); // past midnight in India
  await until(async () => (await names(s.page)).length > 3, 'list next day');
  assert.equal(await s.page.locator('.ticked').count(), 0);
  await s.app.close();
  setCard('today', { options: { finished: 'hide' } });
});

test('now playing: art, title, artist and buttons that work', async () => {
  setCard('playing', { on: true });
  s = await launch();
  assert.equal(await songTitle(), 'Nothing playing');
  assert.equal(await s.app.evaluate(() => globalThis.t.helpers), 1);
  await song({ wide: true });
  await until(() => s.page.locator('#art').isVisible(), 'art');
  assert.deepEqual([await songTitle(), await s.page.textContent('#song-artist')], ['Midnight City', 'M83']);
  assert.equal(await s.page.getAttribute('#toggle', 'aria-label'), 'Pause');
  await shot(s.page, '21-playing');
  for (const id of ['prev', 'toggle', 'next']) await s.page.click(`#${id}`);
  await until(async () => (await s.app.evaluate(() => globalThis.t.pressed.length)) === 3, 'three presses');
  assert.deepEqual(await pressed(), ['prev', 'toggle', 'next']);
});

test('a long title with no art and unsupported buttons; broken art shows the note', async () => {
  await song({ title: 'A really long live version title that goes on and on (Remastered 2026, Official Video) <b>x</b>', artist: 'An artist with a rather long name as well, featuring several others', prev: false, next: false });
  await until(() => s.page.locator('#no-art').isVisible(), 'music note');
  assert.ok(!(await s.page.locator('#art').isVisible()));
  assert.ok(await s.page.evaluate(() => { const t = document.getElementById('song-title'); return t.scrollWidth > t.clientWidth && getComputedStyle(t).textOverflow === 'ellipsis'; }));
  assert.equal(await s.page.locator('#playing b').count(), 0);
  assert.deepEqual(await s.page.evaluate(() => ['prev', 'toggle', 'next'].map((i) => document.getElementById(i).disabled)), [true, false, true]);
  await s.page.evaluate(() => { window.widget.press('next'); window.widget.press('rm -rf'); });
  await sleep(300);
  assert.deepEqual(await pressed(), []);
  await shot(s.page, '22-long-no-art');
  await song({ art: Buffer.from('not a picture').toString('base64') });
  await sleep(400);
  assert.ok(await s.page.locator('#no-art').isVisible());
});

test('pause and closing the tab keep the song for 5 minutes, then nothing plays', async () => {
  await song({ wide: true, playing: false });
  await until(async () => (await s.page.getAttribute('#toggle', 'aria-label')) === 'Play', 'play icon');
  await sleep(1200);
  assert.equal(await songTitle(), 'Midnight City');
  await until(async () => (await songTitle()) === 'Nothing playing', 'quiet');
  await song({ playing: true });
  await until(async () => (await songTitle()) === 'Midnight City', 'back');
  await sleep(3400);
  assert.equal(await songTitle(), 'Midnight City');
  await s.app.evaluate(() => globalThis.t.send(null));
  await until(() => s.page.evaluate(() => ['prev', 'toggle', 'next'].every((i) => document.getElementById(i).disabled)), 'all grey');
  assert.equal(await songTitle(), 'Midnight City');
  await until(async () => (await songTitle()) === 'Nothing playing', 'quiet again');
  await s.app.close();
});

test('now playing options: no art, no buttons, hidden when nothing plays; a missing helper is harmless', async () => {
  setCard('playing', { options: { art: false, buttons: false, hideIdle: true } });
  s = await launch();
  await until(async () => (await names(s.page)).length > 3, 'list');
  assert.ok(!(await visible('playing')));
  await song();
  await until(() => visible('playing'), 'shows for a song');
  assert.ok(!(await visible('toggle')) && !(await visible('no-art')));
  await s.app.close();
  setCard('playing', { options: { art: true, buttons: true, hideIdle: false } });
  s = await launch({ TEST_NO_HELPER: '1' });
  await sleep(500);
  assert.equal(await songTitle(), 'Nothing playing');
  await s.app.close();
});

test('song details never reach the disk or Notion', async () => {
  s = await launch();
  await song({ title: 'ZzSecretSongTitle', artist: 'ZzSecretArtist' });
  await until(async () => (await songTitle()) === 'ZzSecretSongTitle', 'song');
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

test('countdown: sorted, yearly, past dates', async () => {
  setCard('countdown', { on: true, options: { items: [{ name: 'Trip', date: '2027-02-10', yearly: false }, { name: 'Birthday', date: '1999-01-01', yearly: true }, { name: 'Exam', date: '2026-12-29', yearly: false }] } });
  s = await launch({ TEST_NOW: '2026-12-31T19:00:00+05:30' });
  await until(async () => (await names(s.page, 'countdown-list')).length === 3, 'three dates');
  assert.deepEqual(await names(s.page, 'countdown-list'), ['Birthday', 'Trip', 'Exam']);
  assert.deepEqual(await s.page.locator('#countdown-list .when').allTextContents(), ['Tomorrow', '41 days', '2 days ago']);
  await s.app.close();
});

test('quick note saves as you type, survives a restart, and can clear every night', async () => {
  setCard('note', { on: true, options: { size: 'large' } });
  s = await launch({ TEST_NOW: '2027-01-05T12:00:00Z' });
  await s.page.click('#note-text');
  await s.page.keyboard.type('Return books\n<b>and</b> keys', { delay: 15 });
  await refresh(s.page); // other updates must not disturb typing
  await s.page.keyboard.type('!');
  await s.app.close();
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'note.json'))).text, 'Return books\n<b>and</b> keys!');
  s = await launch({ TEST_NOW: '2027-01-06T12:00:00Z' });
  assert.equal(await s.page.inputValue('#note-text'), 'Return books\n<b>and</b> keys!');
  await s.app.close();
  setCard('note', { options: { nightly: true } });
  s = await launch({ TEST_NOW: '2027-01-07T12:00:00Z' });
  assert.equal(await s.page.inputValue('#note-text'), '');
  assert.ok(!JSON.stringify(mock.log).includes('Return books'));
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
  // The old music and moon card becomes two cards.
  assert.deepEqual(JSON.parse(fs.readFileSync(old)).cards.filter((c) => c.on).map((c) => c.id), ['today', 'deadlines', 'moon', 'playing']);
  await s.app.close();
});

half = 5;
const pick = (p, name, value) => p.check(`input[name="${name}"][value="${value}"]`, { force: true });
const slide = (p, id, value) => p.evaluate(([i, v]) => { const e = document.getElementById(i); e.value = v; e.dispatchEvent(new Event('input')); }, [id, value]);
const css = (id, name) => s.page.evaluate(([i, n]) => getComputedStyle(document.getElementById(i)).getPropertyValue(n).trim(), [id, name]);
const cardsWindow = () => s.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'Tidelist cards'); return { ...w.getBounds(), visible: w.isVisible() }; });

test('connect (part 5)', connect);

test('look changes show instantly and survive a restart', async () => {
  s = await launch();
  const p = await openPanel('look');
  await shot(p, '40-look');
  await pick(p, 'theme', '#DDE7DA');
  await slide(p, 'look-transparency', 40);
  await slide(p, 'look-corners', 6);
  await until(async () => (await css('today', '--card')) === '#dde7da', 'colour');
  assert.equal(await css('today', '--alpha'), '0.6');
  assert.equal(await css('today', 'border-top-left-radius'), '6px');
  assert.equal(await css('today', '--text'), '#1B232D');
  await pick(p, 'side', 'left');
  await until(async () => (await cardsWindow()).x === 36, 'left side');
  await pick(p, 'text', 'large');
  await sleep(300);
  await s.app.close();
  s = await launch();
  await until(async () => (await css('today', '--card')) === '#dde7da', 'colour after restart');
  assert.equal((await cardsWindow()).x, 36);
  assert.equal(await css('today', '--alpha'), '0.6');
  await openPanel('look');
  await s.panel.click('#reset-look');
  await until(async () => (await css('today', '--card')) === '#182534', 'reset');
  assert.equal(await css('today', '--muted'), '#A6B4C5');
  const b = await cardsWindow();
  assert.ok(b.x > 1000, 'back on the right');
});

test('hex colour, and the icon prompt that follows it', async () => {
  const p = s.panel;
  await p.fill('.hex', '#3A1');
  await p.press('.hex', 'Enter');
  await until(async () => (await css('today', '--card')) === '#33aa11', 'short form');
  await p.fill('.hex', '203040');
  await until(async () => (await css('today', '--card')) === '#203040', 'as typed');
  assert.ok(await p.evaluate(() => document.querySelector('.swatch.chosen') && !document.querySelector('.swatches :checked')));
  await p.fill('.hex', 'nope');
  await p.press('.hex', 'Enter');
  assert.equal(await p.getAttribute('.hex', 'aria-invalid'), 'true');
  assert.equal(await css('today', '--card'), '#203040');
  await shot(p, '47-hex');
  await p.click('#tab-icons');
  await p.fill('#icon-names', 'Documents, Music');
  const text = await p.inputValue('#icon-prompt');
  assert.ok(text.includes('#203040') && text.includes('2. Music'));
  await p.click('#copy-prompt');
  await until(async () => (await p.textContent('.icon-maker [role="status"]')) === 'Copied', 'copied');
  assert.equal((await s.app.evaluate(({ clipboard }) => clipboard.readText())).replaceAll('\r', ''), text);
  await shot(p, '48-icons');
  await p.click('#tab-look');
  await p.click('.swatch[title="Deep sea"]');
  await until(async () => (await css('today', '--card')) === '#182534', 'back');
  assert.equal(await p.inputValue('.hex'), '#182534');
});

test('two columns', async () => {
  await pick(s.panel, 'columns', '2');
  await until(async () => (await cardsWindow()).width === 768, 'wider');
  await fits();
  await pick(s.panel, 'columns', '1');
  await until(async () => (await cardsWindow()).width === 372, 'one again');
});

test('cards: turn on, reorder by keys and by drag, rename, own colour, compact, hide title', async () => {
  const p = s.panel;
  await p.click('#tab-cards');
  await p.click('[data-card="note"] .card-row input');
  await until(() => visible('note'), 'note appears');
  await p.focus('[data-card="note"] .grip');
  for (let i = 0; i < 5; i++) await p.keyboard.press('ArrowUp');
  await until(async () => (await order())[0] === 'note', 'first by keys');
  await p.locator('[data-card="moon"] .grip').dragTo(p.locator('[data-card="note"]'));
  await until(async () => (await order())[0] === 'moon', 'first by drag');
  await p.click('[data-card="today"] .link');
  await p.fill('[data-card="today"] input[type="text"]', 'My <i>day</i>');
  await until(async () => (await s.page.textContent('#today-title')) === 'My <i>day</i>', 'renamed');
  await pick(p, 'today-colour', '#F5DEE3');
  await until(async () => (await css('today', '--card')) === '#f5dee3', 'swatch');
  const hex = p.locator('[data-card="today"] .hex');
  await hex.click(); // it can really be reached, not only filled in
  assert.equal(await hex.evaluate((e) => getComputedStyle(e).opacity), '1');
  await hex.fill('#102030');
  await until(async () => (await css('today', '--card')) === '#102030', 'own hex');
  await p.locator('[data-card="today"] .options').screenshot({ path: path.join(out, '41-options.png') });
  await hex.fill('#F5DEE3');
  await pick(p, 'today-size', 'true');
  await until(async () => (await css('today', '--card')) === '#f5dee3', 'own colour');
  assert.equal(await css('deadlines', '--card'), '#182534');
  await p.check('[data-card="today"] >> text=Hide the title');
  await until(() => s.page.evaluate(() => document.getElementById('today').matches('.compact.untitled')), 'compact, no title');
  await shot(p, '41-cards');
  await shot(s.page, '42-mixed');
  await fits();
});

test('this week, clock and focus timer; three and four columns', async () => {
  const p = s.panel;
  for (const id of ['week', 'clock', 'timer']) {
    await p.click(`[data-card="${id}"] .card-row input`);
    await until(() => visible(id), id);
  }
  assert.equal(await s.page.locator('#week-list .day:not(:empty)').count(), 7);
  assert.match(await s.page.textContent('#clock-time'), /^\d{1,2}:\d\d$/);
  await p.click('[data-card="clock"] .link');
  await p.selectOption('[data-zone="0"]', 'Melbourne|Australia/Melbourne');
  await p.selectOption('[data-zone="1"]', 'New York|America/New_York');
  await until(async () => (await s.page.locator('#clock-zones li').count()) === 2, 'other places');
  assert.deepEqual(await s.page.locator('.zone-name').allTextContents(), ['Melbourne', 'New York']);
  assert.match(await s.page.locator('.gap').first().textContent(), /\+[45]:30 h$/); // from India, winter or summer
  await shot(p, '49-zones');
  await p.click('[data-card="clock"] .link');
  assert.equal(await s.page.textContent('#timer-time'), '25:00');
  await s.page.click('#timer-toggle');
  await until(async () => /^24:5\d$/.test(await s.page.textContent('#timer-time')), 'counting down');
  await s.page.click('#timer-toggle');
  assert.equal(await s.page.textContent('#timer-phase'), 'Focus, paused');
  await s.page.click('#timer-reset');
  await until(async () => (await s.page.textContent('#timer-time')) === '25:00', 'reset');
  await p.click('#tab-look');
  for (const [n, width] of [['3', 1164], ['4', 1560]]) {
    await pick(p, 'columns', n);
    await until(async () => (await cardsWindow()).width === width, `${n} columns`);
    await fits();
  }
  await shot(p, '45-four-columns');
  await shot(s.page, '46-four-columns-cards');
  await pick(p, 'columns', '1');
  await fits();
  await p.click('#tab-cards');
  for (const id of ['week', 'clock', 'timer']) await p.click(`[data-card="${id}"] .card-row input`);
  await until(async () => !(await visible('week')), 'off again');
});

test('a task in This week opens for editing', async () => {
  await s.page.evaluate((d) => window.widget.addDeadline('Sample essay', d), day(3));
  await s.panel.click('[data-card="week"] .card-row input');
  const name = s.page.locator('#week-list .name', { hasText: 'Sample essay' });
  await name.click();
  await s.page.fill('#week-list .edit-title', 'Sample essay, final');
  await s.page.press('#week-list .edit-title', 'Enter');
  await until(async () => (await names(s.page, 'week-list')).includes('Sample essay, final'), 'renamed');
  await s.panel.click('[data-card="week"] .card-row input');
});

test('countdown is set up in the settings window', async () => {
  const p = s.panel;
  await p.click('[data-card="countdown"] .card-row input');
  await p.click('[data-card="countdown"] .link');
  await p.fill('[data-card="countdown"] [aria-label="Name 1"]', 'Holiday');
  await p.fill('[data-card="countdown"] [aria-label="Date 1"]', day(10));
  await until(async () => (await names(s.page, 'countdown-list'))[0] === 'Holiday', 'on the card');
  assert.equal(await s.page.locator('#countdown-list .when').textContent(), '10 days');
});

test('a deadline can still be added when the title is hidden', async () => {
  await s.panel.click('[data-card="deadlines"] .link');
  await s.panel.check('[data-card="deadlines"] >> text=Hide the title');
  await until(() => s.page.evaluate(() => document.getElementById('deadlines').matches('.untitled')), 'hidden');
  await s.page.click('#deadline-open');
  assert.ok(await visible('deadline-title'));
  await s.page.click('#deadline-cancel');
});

test('all cards on, with long lists, fit the screen at every text size and scaling', async () => {
  await s.app.close();
  mock.tasks = Array.from({ length: 30 }, (_, i) => mock.page({ id: `n${i}`, title: `Task number ${i + 1}`, due: day(0), type: i % 2 ? 'Deadline' : 'To-do' }));
  edit((f) => { f.look = {}; f.cards = f.cards.map((c) => ({ ...c, on: true, compact: false, hideTitle: false, colour: null, title: '' })); });
  for (const scale of ['1', '1.5', '2']) {
    for (const text of ['small', 'large']) {
      edit((f) => { f.look = { text }; });
      s = await launch({}, [`--force-device-scale-factor=${scale}`]);
      await until(async () => (await names(s.page)).length === 30, 'list');
      await song({ wide: true });
      await fits();
      if (text === 'large') await shot(s.page, `43-all-${scale}`);
      await openTask('Task number 1');
      await fits();
      assert.ok(await s.page.evaluate(() => { const l = document.getElementById('today-list'); return l.clientHeight >= Math.min(l.querySelector('.editor').offsetHeight, 150); }), 'an open task has room');
      await shot(s.page, `44-open-${scale}-${text}`);
      await s.app.close();
    }
  }
  edit((f) => { f.look = {}; });
});

test('all cards off: no window, nothing running, and the settings bring them back', async () => {
  edit((f) => { f.cards = f.cards.map((c) => ({ ...c, on: false })); });
  const calls = mock.log.length;
  s = await launchBare();
  await sleep(700);
  assert.equal((await cardsWindow()).visible, false);
  assert.equal(mock.log.length, calls);
  assert.equal(await s.app.evaluate(() => globalThis.t.helpers), 0);
  const p = await openPanel('cards');
  await p.click('[data-card="moon"] .card-row input');
  await until(async () => (await cardsWindow()).visible, 'back');
  await s.app.close();
});

test('at 100% transparency everything can still be clicked', async () => {
  mock.tasks = sample();
  edit((f) => { f.look = { transparency: 100 }; f.cards = f.cards.map((c) => ({ ...c, on: ['today', 'deadlines'].includes(c.id) })); });
  s = await launch();
  await until(async () => (await names(s.page)).length === 3, 'list');
  assert.equal(await css('today', '--alpha'), '0.01');
  await s.page.click('#today-list .box >> nth=0');
  await until(async () => (await s.page.locator('.ticked').count()) === 1, 'ticked');
  await s.page.click('#deadline-open');
  assert.ok(await visible('deadline-title'));
  await s.app.close();
});

half = 6;
test('first launch: three steps with a live preview, then the widget appears', async () => {
  s = await launchBare();
  await until(() => s.panel, 'start window');
  const p = s.panel;
  assert.equal(await p.textContent('#step'), 'Step 1 of 3');
  assert.ok(await p.isChecked('input[value="laptop"]'));
  assert.ok(/do not sync/.test(await p.textContent('#content')));
  await p.click('#continue');
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('#card-list li')].map((l) => [l.dataset.card, l.querySelector('input').checked])),
    [['today', true], ['deadlines', true], ['moon', true], ['playing', false], ['countdown', false], ['note', false], ['week', false], ['clock', false], ['timer', false], ['pet', false]]);
  await p.click('[data-card="countdown"] input');
  await p.click('[data-card="moon"] input');
  await shot(p, '50-step-cards');
  await p.click('#continue');
  const preview = () => p.evaluate(() => [...document.querySelectorAll('.preview .card')].map((c) => [c.id, c.style.getPropertyValue('--card')]));
  await until(async () => (await preview()).length === 3, 'preview');
  await pick(p, 'theme', '#DFDCF3');
  await until(async () => (await preview()).every(([, c]) => c === '#dfdcf3'), 'preview follows');
  await pick(p, 'columns', '2');
  await sleep(300);
  assert.ok(await p.evaluate(() => { const b = document.querySelector('.preview').getBoundingClientRect(); return [...document.querySelectorAll('.preview .card')].every((c) => { const r = c.getBoundingClientRect(); return r.left >= b.left && r.right <= b.right && r.bottom <= b.bottom; }); }), 'preview fits');
  await shot(p, '51-step-look');
  await p.click('#back');
  assert.ok(await p.isChecked('[data-card="countdown"] input'));
  await p.click('#continue');
  await p.uncheck('#autostart');
  assert.equal(await p.textContent('#continue'), 'Put it on my desktop');
  await p.click('#continue');
  await until(async () => { s.page = s.app.windows().find((w) => /index\.html/.test(w.url())); return !!s.page; }, 'widget');
  await until(async () => (await order()).length === 3, 'cards');
  assert.deepEqual(await order(), ['today', 'deadlines', 'countdown']);
  assert.equal(await css('today', '--card'), '#dfdcf3');
  assert.equal(mock.log.length, 0, 'nothing was sent anywhere');
  const f = settingsFile();
  assert.deepEqual([f.setupDone, f.storage, f.autoStart], [true, 'laptop', false]);
  await s.page.fill('#task-title', 'First task');
  await s.page.press('#task-title', 'Enter');
  await until(async () => (await names(s.page))[0] === 'First task', 'task');
});

test('"Open Tidelist" reopens Look, Cards, Tasks and data', async () => {
  const p = await openPanel();
  assert.deepEqual(await p.locator('#tabs button').allTextContents(), ['Look', 'Cards', 'Icon prompt', 'Tasks and data']);
  await p.click('#tab-data');
  assert.ok(/before you uninstall/.test(await p.textContent('#content')));
  await s.app.close();
});

half = 7;
const openTask = async (title, list = 'today-list') => { await s.page.locator(`#${list} .opens`, { hasText: title }).first().click(); await s.page.waitForSelector(`#${list} .editor`); };
const steps = () => s.page.locator('.editor .step .name').allTextContents();
const addStep = async (text) => { const n = (await steps()).length; await s.page.fill('[aria-label="Add a subtask"]', text); await s.page.press('[aria-label="Add a subtask"]', 'Enter'); await until(async () => (await steps()).length === n + 1, `subtask ${text}`); };
const laptopTasks = () => JSON.parse(fs.readFileSync(path.join(data, 'laptop-tasks.json'))).tasks;

test('laptop: edit a task, and add, tick and remove subtasks', async () => {
  s = await launchBare();
  await until(() => s.panel, 'start window');
  await finishSetup();
  await s.page.fill('#task-title', 'Pack for trip');
  await s.page.press('#task-title', 'Enter');
  await until(async () => (await names(s.page)).length === 1, 'task');
  await openTask('Pack for trip');
  for (const x of ['Charger', '<b>Passport</b>', 'Socks']) await addStep(x);
  assert.equal(await s.page.locator('.editor b').count(), 0);
  await s.page.locator('.step .box').first().click();
  await until(async () => (await s.page.textContent('#today-list .count')) === '1/3', '1/3');
  await s.page.locator('.step .remove').nth(2).click();
  await until(async () => (await steps()).length === 2, 'removed');
  await shot(s.page, '60-editor');
  await s.page.fill('#today-list .edit-title', 'Pack for the beach');
  await addStep('Hat'); // must not lose the half-typed name
  assert.equal(await s.page.inputValue('#today-list .edit-title'), 'Pack for the beach');
  await s.page.press('#today-list .edit-title', 'Enter');
  await until(async () => (await names(s.page))[0] === 'Pack for the beach', 'renamed');
  assert.equal(await s.page.locator('.editor').count(), 0);
  await openTask('Pack for the beach');
  await addStep('Sunscreen'); // straight after a rename
  await refresh(s.page);
  await sleep(500);
  assert.deepEqual(await steps(), ['Charger', '<b>Passport</b>', 'Hat', 'Sunscreen']);
  await s.page.fill('#today-list .edit-title', '   ');
  await s.page.press('#today-list .edit-title', 'Enter');
  await until(async () => /Type a name/.test(await s.page.locator('.editor').textContent()), 'needs a name');
  await s.page.keyboard.press('Escape');
  assert.equal(await s.page.locator('.editor').count(), 0);
  await s.app.close();
  assert.deepEqual(laptopTasks()[0].steps.map((x) => [x.title, x.done]), [['Charger', true], ['<b>Passport</b>', false], ['Hat', false], ['Sunscreen', false]]);
  s = await launch();
  await until(async () => (await s.page.locator('#today-list .count').count()) === 1, 'after restart');
});

test('subtasks show under the task, can be ticked there, and fold away for good', async () => {
  const subs = () => s.page.locator('#today-list .sub-name').allTextContents();
  assert.deepEqual(await subs(), ['Charger', '<b>Passport</b>', 'Hat', 'Sunscreen']);
  assert.equal(await s.page.locator('#today-list .sub b').count(), 0);
  await s.page.locator('#today-list .sub .box').nth(2).click();
  await until(async () => (await s.page.textContent('#today-list .count')) === '2/4', 'ticked');
  await until(() => laptopTasks()[0].steps[2].done, 'saved');
  await shot(s.page, '62-subtasks');
  await s.page.locator('#today-list .sub .box').nth(2).click();
  await until(async () => (await s.page.textContent('#today-list .count')) === '1/4', 'back');
  await s.page.click('#today-list .count');
  await until(async () => (await subs()).length === 0, 'folded');
  await sleep(300);
  await s.app.close();
  s = await launch();
  await until(async () => (await s.page.locator('#today-list .count').count()) === 1, 'after restart');
  assert.deepEqual(await subs(), []);
  await s.page.click('#today-list .count');
  await until(async () => (await subs()).length === 4, 'unfolded');
});

test('laptop: a new date and Deadline move the task to the other card', async () => {
  await openTask('Pack for the beach');
  await s.page.fill('#today-list .edit-date', day(3));
  assert.ok(await s.page.locator('text=It will show in Today when this date comes.').isVisible());
  await s.page.check('.edit-check input');
  await s.page.click('.editor .primary');
  await until(async () => (await names(s.page, 'deadline-list'))[0] === 'Pack for the beach', 'in Deadlines');
  assert.equal(await s.page.locator('#deadline-list .when').textContent(), '3 days');
  await openTask('Pack for the beach', 'deadline-list');
  assert.equal((await steps()).length, 4);
  await shot(s.page, '61-editor-deadline');
  await s.page.keyboard.press('Escape');
});

test('Notion: subtasks are the checklist on the task page; edits send only what changed', async () => {
  mock.tasks = sample();
  mock.addStep('a', 'From Notion', true);
  const p = await openPanel('data');
  await chooseNotion(p);
  await p.waitForSelector('#notion-form', { state: 'detached' });
  await until(async () => (await s.page.locator('#today-list .count').first().textContent().catch(() => '')) === '1/1', 'count without opening');
  await openTask('Sample: reply to emails');
  assert.deepEqual(await steps(), ['From Notion']);
  await addStep('Second');
  assert.equal(mock.steps.a.length, 2);
  await s.page.locator('.step .box').nth(1).click();
  await until(() => mock.steps.a[1].to_do.checked, 'ticked in Notion');
  await s.page.locator('.step .remove').first().click();
  await until(() => mock.steps.a.length === 1, 'removed in Notion');
  mock.log.length = 0;
  await s.page.fill('#today-list .edit-title', 'Sample: answer emails');
  await s.page.press('#today-list .edit-title', 'Enter');
  await until(() => mock.tasks[0].properties.Task.title[0].plain_text === 'Sample: answer emails', 'renamed in Notion');
  const sent = mock.log.find((l) => l.method === 'PATCH');
  assert.deepEqual(Object.keys(sent.body.properties), ['Task']);
  await until(async () => (await names(s.page)).includes('Sample: answer emails'), 'renamed on the card');
});

test('Notion: a subtask ticked on the card is saved, and a failure is explained and taken back', async () => {
  const box = s.page.locator('#today-list .sub .box').first();
  await until(async () => (await box.count()) === 1, 'shown');
  const before = mock.steps.a[0].to_do.checked;
  mock.failWrites = 400;
  await box.click();
  await until(async () => /Not saved/.test(await s.page.locator('#today-list').textContent()), 'message');
  assert.equal(await box.getAttribute('aria-checked'), String(before));
  mock.failWrites = null;
  await box.click();
  await until(() => mock.steps.a[0].to_do.checked === !before, 'saved in Notion');
  assert.ok(!/Not saved/.test(await s.page.locator('#today-list').textContent()));
  await box.click();
  await until(() => mock.steps.a[0].to_do.checked === before, 'and back');
});

test('Notion: a failed save keeps what was typed and puts a tick back', async () => {
  await openTask('Sample: answer emails');
  mock.failWrites = 400;
  await s.page.locator('.step .box').first().click();
  await until(async () => /Not saved/.test(await s.page.locator('.editor').textContent()), 'message');
  assert.equal(await s.page.locator('.step .box').first().getAttribute('aria-checked'), 'true');
  await s.page.fill('#today-list .edit-title', 'Not lost');
  await s.page.press('#today-list .edit-title', 'Enter');
  await sleep(800);
  assert.equal(await s.page.inputValue('#today-list .edit-title'), 'Not lost');
  mock.failWrites = null;
  await s.page.keyboard.press('Escape');
});

test('subtasks are copied when switching from Notion to the laptop', async () => {
  await s.panel.click('input[value="laptop"]');
  await s.panel.click('#copy');
  await until(() => laptopTasks().some((t) => t.title === 'Sample: answer emails'), 'copied');
  assert.deepEqual(laptopTasks().find((t) => t.title === 'Sample: answer emails').steps.map((x) => [x.title, x.done]), [['Second', true]]);
  await s.app.close();
});

half = 8;
test('pet: choose an animal, set a reminder, and answer it', async () => {
  s = await launchBare();
  await until(() => s.panel, 'start window');
  await finishSetup();
  const p = await openPanel('cards');
  await p.click('[data-card="pet"] .card-row input');
  await until(() => visible('pet'), 'pet');
  assert.equal(await s.page.textContent('#pet-second'), 'Look away from the screen');
  await p.click('[data-card="pet"] .link');
  await pick(p, 'pet-pet', 'octopus');
  await until(async () => (await s.page.locator('#pet .eyes circle').count()) === 2, 'octopus');
  await p.fill('[aria-label="Reminder 3"]', 'Stretch <b>now</b>');
  await p.selectOption('[aria-label="How often 3"]', '10');
  await until(async () => (await s.page.textContent('#pet-second')) === 'Stretch <b>now</b>', 'soonest is shown');
  assert.equal(await s.page.textContent('#pet-third'), 'in 10 min');
  await p.locator('[data-card="pet"] .options').screenshot({ path: path.join(out, '47-pet-options.png') });
  // Eleven minutes pass in the app, a minute at a time so it does not look like sleep.
  await s.app.evaluate(({ powerMonitor }) => { powerMonitor.getSystemIdleTime = () => 0; const real = Date.now; let n = 0; globalThis.realNow = real; Date.now = () => real() + Math.min(n, 11) * 60000; globalThis.stepper = setInterval(() => { n++; }, 5000); });
  for (let i = 0; i < 70 && !(await s.page.isVisible('#pet-done')); i++) await sleep(1000);
  assert.equal(await s.page.textContent('#pet-first'), 'Stretch <b>now</b>');
  await fits();
  await s.page.locator('#pet').screenshot({ path: path.join(out, '47-pet-calls.png') });
  await s.page.click('#pet-done');
  await until(async () => !(await s.page.isVisible('#pet-done')), 'answered');
  await s.app.evaluate(() => { clearInterval(globalThis.stepper); Date.now = globalThis.realNow; });
  await p.click('[data-card="pet"] .link');
  await p.click('[data-card="pet"] .card-row input');
  await until(async () => !(await visible('pet')), 'off');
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
