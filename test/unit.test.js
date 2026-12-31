process.env.TZ = 'Asia/Kolkata';
const test = require('node:test');
const assert = require('node:assert');
const { localDay, dayOf, dueLabel, isRealDay } = require('../src/dates');
const { buildLists } = require('../src/lists');
const { createClient, parseListLink } = require('../src/notion');
const { startMock, GOOD_KEY, LINK, DATABASE, DATA_SOURCE, PAGE_WITH_LIST } = require('./mock-notion');

test('India midnight: the day changes at 00:00 IST, not 00:00 UTC', () => {
  assert.equal(localDay(new Date('2026-01-05T18:29:59Z')), '2026-01-05'); // 23:59:59 IST
  assert.equal(localDay(new Date('2026-01-05T18:30:00Z')), '2026-01-06'); // 00:00:00 IST
});

test('date-only values never shift, in any time zone', () => {
  for (const tz of ['America/Los_Angeles', 'Pacific/Auckland', 'UTC', 'Asia/Kolkata']) {
    process.env.TZ = tz;
    assert.equal(dayOf('2026-01-05'), '2026-01-05');
  }
});

test('values with a time use the local day', () => {
  assert.equal(dayOf('2026-01-06T00:00:00.000+05:30'), '2026-01-06');
  assert.equal(dayOf('2026-01-05T18:30:00.000Z'), '2026-01-06');
  assert.equal(dayOf(null), null);
});

test('labels', () => {
  const today = '2026-12-31';
  const cases = [['2026-12-30', 'Overdue'], ['2026-12-31', 'Today'], ['2027-01-01', 'Tomorrow'], ['2027-01-06', '6 days'],
    ['2027-01-13', '13 days'], ['2027-01-14', '2 weeks'], ['2027-01-21', '3 weeks'], [null, 'No date']];
  for (const [day, label] of cases) assert.equal(dueLabel(day, today), label);
});

test('only real dates are accepted', () => {
  assert.ok(isRealDay('2028-02-29'));
  for (const bad of ['2027-02-29', '2027-13-01', '', 'tomorrow']) assert.ok(!isRealDay(bad));
});

test('Today and Deadlines pick and order the right tasks', () => {
  const t = (id, due, type = 'To-do', done = false) => ({ id, title: id, due, type, done });
  const lists = buildLists({ open: [
    t('nodate', null), t('today', '2026-01-06T00:00:00.000+05:30'), t('late', '2026-01-01'), t('future', '2026-01-07'),
    t('done', '2026-01-06', 'To-do', true), t('dl-far', '2026-02-20', 'Deadline'), t('dl-late', '2026-01-02', 'Deadline'), t('dl-none', null, 'Deadline')
  ].filter((x) => !x.done) }, '2026-01-06');
  assert.deepEqual(lists.today.map((x) => x.id), ['late', 'dl-late', 'today', 'dl-none', 'nodate']);
  assert.deepEqual(lists.deadlines.map((x) => x.id), ['dl-late', 'dl-far', 'dl-none']);
});

async function withClient(fn, options) {
  const mock = await startMock(options);
  const waits = [];
  const client = createClient({
    fetch: (url, o) => fetch(url.replace('https://api.notion.com', mock.base), o),
    getKey: () => GOOD_KEY,
    getSource: () => DATA_SOURCE,
    wait: async (ms) => { waits.push(ms); }
  });
  try { await fn(client, mock, waits); } finally { await mock.stop(); }
}

test('list links', () => {
  const dashed = '11111111-2222-3333-4444-555555555555';
  for (const link of [LINK, `https://www.notion.so/me/My-list-${DATABASE}`, ` https://notion.so/${dashed} `]) assert.equal(parseListLink(link)?.id, DATABASE);
  for (const bad of ['', DATABASE, `http://notion.so/${DATABASE}`, `https://evil.example/${DATABASE}`, 'https://app.notion.com/p/none', 'file:///c:/x']) assert.equal(parseListLink(bad), null);
});

test('finds the right data source from a database or a page that holds it', () => withClient(async (client, mock) => {
  assert.equal(await client.findDataSource(DATABASE, GOOD_KEY), DATA_SOURCE);
  assert.equal(await client.findDataSource(PAGE_WITH_LIST, GOOD_KEY), DATA_SOURCE);
  await assert.rejects(client.findDataSource('0'.repeat(32), GOOD_KEY), { kind: 'access' });
  await assert.rejects(client.findDataSource('other-source', GOOD_KEY), { kind: 'schema' });
  await assert.rejects(client.findDataSource(DATABASE, 'wrong'), { kind: 'auth' });
  mock.failNext = [];
}));

test('follows every page of results', () => withClient(async (client, mock) => {
  mock.tasks = Array.from({ length: 250 }, (_, i) => mock.page({ id: `t${i}`, title: `T${i}` }));
  assert.equal((await client.listOpenTasks()).length, 250);
  assert.equal(mock.log.length, 3);
}));

test('waits for Retry-After on 429 and 529, then succeeds', () => withClient(async (client, mock, waits) => {
  mock.failNext = [{ status: 429, headers: { 'retry-after': '7' } }, { status: 529, headers: { 'retry-after': '3' } }];
  await client.addTask({ title: 'x', due: '2026-01-06', type: 'To-do' });
  assert.ok(waits.includes(7000) && waits.some((w) => w >= 3000 && w < 7000));
  assert.equal(mock.tasks.length, 1);
}));

test('gives up when limited for too long or blocked, and never repeats a failed write', () => withClient(async (client, mock) => {
  mock.failNext = [{ status: 429, headers: { 'retry-after': '600' } }];
  await assert.rejects(client.listOpenTasks(), { kind: 'busy' });
  mock.failNext = [{ status: 429, code: 'public_api_request_blocked' }];
  await assert.rejects(client.listOpenTasks(), { kind: 'busy' });
  mock.failNext = [{ status: 500 }];
  await assert.rejects(client.addTask({ title: 'x', due: '2026-01-06', type: 'To-do' }), { kind: 'server' });
  assert.equal(mock.log.length, 3);
}));

test('new tasks are sent as date-only values', () => withClient(async (client, mock) => {
  await client.addTask({ title: 'x', due: '2026-01-06', type: 'Deadline' });
  assert.deepEqual(mock.log[0].body.properties.Due, { date: { start: '2026-01-06' } });
  assert.equal(mock.log[0].version, '2026-03-11');
}));

test('moon: 31 Dec 2026 evening, and published new and full moons', () => {
  const { moonAt, next } = require('../src/moon');
  const m = moonAt(Date.parse('2026-12-31T19:00:00+05:30'));
  assert.deepEqual([m.name, m.percent, m.waxing, m.next], ['Waning crescent', 42, false, 'New moon in 8 days']);
  for (const [angle, when] of [[0, '2000-01-06T18:14Z'], [180, '2000-01-21T04:40Z'], [0, '2024-04-08T18:21Z'], [180, '2025-09-07T18:09Z'], [0, '2026-08-12T17:37Z'], [180, '2026-03-03T11:38Z']]) {
    const real = Date.parse(when);
    assert.ok(Math.abs(next(angle, real - 5 * 864e5) - real) < 10 * 60000, when);
  }
});

test('moon: every six hours for two years gives a sensible answer', () => {
  const { moonAt } = require('../src/moon');
  for (let t = Date.parse('2027-01-01T00:00Z'), i = 0; i < 2 * 366 * 4; i++, t += 6 * 36e5) {
    const m = moonAt(t);
    assert.ok(m.name && m.lit >= 0 && m.lit <= 1 && m.nextAt > t && m.nextAt - t < 16 * 864e5, new Date(t).toISOString());
  }
});

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLocal } = require('../src/local');
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tidelist-'));

test('laptop file: 7 daily backups, taken before the first change of the day', async () => {
  const dir = tempDir();
  const RealDate = Date;
  let shift = 0;
  global.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + shift); } static now() { return RealDate.now() + shift; } };
  try {
    for (let i = 0; i < 10; i++) {
      shift = i * 864e5;
      await createLocal(dir).addTask({ title: `Day ${i}`, due: null, type: 'To-do' });
    }
  } finally { global.Date = RealDate; }
  const names = fs.readdirSync(path.join(dir, 'backups')).sort();
  assert.equal(names.length, 7);
  const newest = JSON.parse(fs.readFileSync(path.join(dir, 'backups', names.at(-1))));
  assert.equal(newest.tasks.length, 9); // without day 9's own task
});

test('laptop file: a failed write changes nothing, in memory or on disk', async () => {
  const dir = tempDir();
  const local = createLocal(dir);
  await local.addTask({ title: 'Safe', type: 'To-do' });
  const rename = fs.renameSync;
  fs.renameSync = () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); };
  try { await assert.rejects(local.addTask({ title: 'Lost', type: 'To-do' }), { kind: 'disk' }); } finally { fs.renameSync = rename; }
  assert.deepEqual((await local.listOpenTasks()).map((t) => t.title), ['Safe']);
  assert.deepEqual((await createLocal(dir).listOpenTasks()).map((t) => t.title), ['Safe']);
});

test('laptop file: restore only accepts real backup names', () => {
  assert.throws(() => createLocal(tempDir()).restore('../../settings.json'));
});

test('colours: text can be read on every theme and on odd colours', () => {
  const { palette, contrast } = require('../src/colour');
  const themes = ['#182534', '#25282E', '#DDE7DA', '#F3E9DB', '#F5DEE3', '#DFDCF3', '#777777', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#808000', '#000000', '#ffffff'];
  for (const card of themes) {
    for (const see of [0, 50, 100]) {
      const c = palette(card, 'auto', see);
      for (const name of ['text', 'muted', 'accent', 'coral']) assert.ok(contrast(c[name], c.card) >= 4.5, `${name} on ${card}: ${contrast(c[name], c.card)}`);
      assert.ok(contrast(c.onAccent, c.accent) >= 4.5, `onAccent on ${card}`);
      assert.ok(c.alpha > 0);
      if (see >= 50) assert.ok(c.outline);
    }
  }
  assert.ok(palette('#F3E9DB', 'light', 0).outline, 'a hard-to-read choice gets an outline');
  assert.equal(palette('#182534', 'auto', 0).outline, null);
});

test('settings: anything odd in the file falls back to something safe', () => {
  const { cleanLook, cleanCards, DEFAULT_LOOK } = require('../src/settings');
  assert.deepEqual(cleanLook('nonsense'), DEFAULT_LOOK);
  assert.deepEqual(cleanLook({ transparency: 400, corners: -3, colour: 'url(x)', columns: 9 }), { ...DEFAULT_LOOK, transparency: 100, corners: 0 });
  const cards = cleanCards([{ id: 'note', on: true }, { id: 'evil' }, { id: 'note' }, null, { id: 'countdown', options: { items: [{ name: 'a', date: '2027-02-30' }, ...Array(5).fill({ name: 'b', date: '2027-02-10' })] } }]);
  assert.deepEqual(cards.map((c) => c.id), ['note', 'countdown', 'today', 'deadlines', 'moon', 'playing', 'week', 'clock', 'timer', 'pet']);
  assert.equal(cards[1].options.items.length, 3);
});

test('countdown: leap day birthdays and year ends', () => {
  const { daysLeft, countLabel } = require('../src/cards/countdown');
  assert.equal(daysLeft({ date: '2024-02-29', yearly: true }, '2027-02-27'), 1);
  assert.equal(daysLeft({ date: '2024-02-29', yearly: true }, '2028-02-28'), 1);
  assert.equal(daysLeft({ date: '2000-01-01', yearly: true }, '2026-12-31'), 1);
  assert.equal(daysLeft({ date: '2000-12-31', yearly: true }, '2026-12-31'), 0);
  assert.deepEqual([-1, 0, 1, 40, -9].map(countLabel), ['Yesterday', 'Today', 'Tomorrow', '40 days', '9 days ago']);
});

test('now playing: a helper that cannot start does not stop the app', () => {
  const { createMedia } = require('../src/media');
  const media = createMedia({ helper: `${__filename}/not-a-folder/helper.exe`, onChange() {} });
  media.start();
  assert.deepEqual(media.view(), { song: null });
  media.stop();
});

// A small copy of how Windows stacks windows: the first in the list is in front.
function fakeWindows(iconsIn) {
  const w = new Map(); // handle -> { cls, top, min }
  let stack = [];
  let front = 0;
  let icons = iconsIn;
  let puts = 0;
  let refuse = null;
  const add = (h, cls, top = false) => { w.set(h, { cls, top, min: false }); };
  const place = (h, after) => {
    stack = stack.filter((x) => x !== h);
    const me = w.get(h);
    const firstNormal = () => { const i = stack.findIndex((x) => !w.get(x).top); return i < 0 ? stack.length : i; };
    if (after === -2 || (after === 1 && me.top)) { me.top = false; stack.splice(firstNormal(), 0, h); } // as seen on Windows 11: only to the front of the apps
    else if (after === 1) { me.top = false; stack.push(h); if (w.get(stack.at(-2))?.cls === 'Progman' && h !== 20) stack.splice(-2, 2, h, stack.at(-2)); }
    else if (after === -1) { me.top = true; stack.unshift(h); }
    else { me.top = w.get(after).top; stack.splice(stack.indexOf(after) + 1, 0, h); }
    if (after === 0) stack.splice(firstNormal(), 0, h);
  };
  add(10, 'Shell_TrayWnd', true); add(20, 'Progman'); add(21, 'WorkerW'); add(30, 'Chrome_WidgetWin_1'); add(40, 'Notepad'); add(41, 'CabinetWClass');
  stack = [10, 40, 41, 30, 21, 20];
  front = 40;
  const raise = (h) => { stack = stack.filter((x) => x !== h); const i = stack.findIndex((x) => !w.get(x).top); stack.splice(i < 0 ? stack.length : i, 0, h); };
  return {
    api: {
      find(after, cls, parent = 0) {
        if (parent) return cls === 'SHELLDLL_DefView' && parent === icons ? 99 : 0;
        return stack.slice(after ? stack.indexOf(after) + 1 : 0).find((h) => w.get(h).cls === cls) || 0;
      },
      behind: (h) => stack[stack.indexOf(h) + 1] || 0,
      inFront: (h) => stack[stack.indexOf(h) - 1] || 0,
      foreground: () => front, className: (h) => w.get(h).cls, topmost: (h) => w.get(h).top,
      minimised: (h) => w.get(h).min, visible: () => true, restore: (h) => { w.get(h).min = false; },
      helper: (h) => h === 30, cloaked: () => false,
      put(h, after) { puts++; if (after === refuse) return false; place(h, after); return true; }
    },
    showDesktop(host) { icons = host; raise(host); front = host; },
    raise(h) { raise(h); front = h; },
    openApp(h, host) { icons = host; if (host === 20) { stack = stack.filter((x) => x !== 20); stack.push(20); } else { stack = stack.filter((x) => x !== 21); stack.splice(-1, 0, 21); } raise(h); front = h; },
    click(h) { front = h; },
    refuse(h) { refuse = h; },
    sink(h) { stack = stack.filter((x) => x !== h); stack.push(h); },
    inFrontOf: (a, b) => stack.indexOf(a) < stack.indexOf(b),
    puts: () => puts
  };
}

for (const [name, resting, lifted] of [['newer Windows 11', 20, 20], ['Windows 10 and older 11', 20, 21]]) {
  test(`Win+D keeps the cards in view: ${name}`, () => {
    const { createKeeper } = require('../src/desktop');
    const f = fakeWindows(resting);
    const keeper = createKeeper(f.api, () => 30);
    keeper.settle();
    for (const app of [40, 41]) assert.ok(f.inFrontOf(app, 30), 'behind apps at first');
    for (let round = 0; round < 3; round++) {
      f.showDesktop(lifted);
      assert.ok(f.inFrontOf(lifted, 30), 'Windows covers the cards');
      keeper.look();
      assert.ok(f.inFrontOf(30, lifted), 'the cards are in front of the desktop again');
      assert.ok(f.inFrontOf(10, 30), 'and behind the taskbar');
      f.click(30); // ticking a task while the desktop shows
      keeper.settle();
      f.click(lifted);
      keeper.settle();
      const before = f.puts();
      for (let i = 0; i < 20; i++) keeper.look();
      assert.equal(f.puts(), before, 'no flicker');
      assert.ok(f.inFrontOf(30, lifted));
      f.openApp(40, resting);
      keeper.look();
      assert.ok(f.inFrontOf(40, 30) && f.inFrontOf(41, 30), 'behind apps again');
      const after = f.puts();
      for (let i = 0; i < 20; i++) keeper.look();
      assert.equal(f.puts(), after, 'settled');
    }
  });
}

test('the cards never cover an app, even if Windows leaves the desktop lifted', () => {
  const { createKeeper } = require('../src/desktop');
  const f = fakeWindows(20);
  const keeper = createKeeper(f.api, () => 30);
  f.showDesktop(20);
  keeper.look();
  f.raise(41);
  for (let i = 0; i < 5; i++) { keeper.look(); assert.ok(f.inFrontOf(41, 30)); }
});

test('Win+D works when Windows still names the covered app, and refuses a place behind the taskbar', () => {
  const { createKeeper } = require('../src/desktop');
  const f = fakeWindows(20);
  const keeper = createKeeper(f.api, () => 30);
  keeper.settle();
  f.refuse(10);
  f.showDesktop(20);
  f.click(40); // covered by the desktop, but still named as in use
  keeper.look();
  assert.ok(f.inFrontOf(30, 20));
});

test('the Windows calls are declared in a way the library accepts', () => {
  const koffi = require('koffi');
  for (const p of Object.values(require('../src/desktop').PROTOTYPES)) assert.ok(koffi.proto(p));
});

test('subtasks survive export and import, and files from version 2.0 still open', async () => {
  const { createLocal } = require('../src/local');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tidelist-'));
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'tidelist-'));
  fs.writeFileSync(path.join(dir, 'laptop-tasks.json'), JSON.stringify({ app: 'tidelist', version: 1, tasks: [{ id: 'x', title: 'Old', due: '2027-01-02', type: 'To-do' }] }));
  const a = createLocal(dir);
  assert.deepEqual((await a.listOpenTasks())[0].steps, []);
  await a.addStep('x', 'One');
  await a.updateTask('x', { due: null });
  const b = createLocal(other);
  assert.equal(b.importText(a.exportText()).added, 1);
  const got = (await b.listOpenTasks())[0];
  assert.deepEqual([got.title, got.due, got.steps.map((s) => s.title)], ['Old', null, ['One']]);
});

test('the cards stay in front of the wallpaper even where "the back" is behind it', () => {
  const { createKeeper } = require('../src/desktop');
  const f = fakeWindows(20);
  const put = f.api.put;
  f.api.put = (h, after) => { const ok = put(h, after); if (after === 1) f.sink(h); return ok; };
  const keeper = createKeeper(f.api, () => 30);
  keeper.settle();
  assert.ok(f.inFrontOf(30, 20) && f.inFrontOf(40, 30));
  f.showDesktop(20);
  keeper.look();
  assert.ok(f.inFrontOf(30, 20));
  f.openApp(40, 20);
  keeper.look();
  keeper.look();
  assert.ok(f.inFrontOf(30, 20) && f.inFrontOf(40, 30));
});

test('the cards go back behind the apps when Win+D is pressed again, or if anything else brings them forward', () => {
  const { createKeeper } = require('../src/desktop');
  const f = fakeWindows(20);
  let raised = false;
  const keeper = createKeeper(f.api, () => 30, () => raised);
  keeper.settle();
  f.showDesktop(20);
  keeper.look();
  f.openApp(41, 20);
  keeper.look();
  assert.ok(f.inFrontOf(40, 30) && f.inFrontOf(41, 30) && f.inFrontOf(30, 20));
  f.raise(30);
  f.click(41);
  keeper.look();
  assert.ok(f.inFrontOf(40, 30) && f.inFrontOf(41, 30));
  raised = true; // "Show" in the tray is meant to bring them forward
  f.raise(30);
  keeper.look();
  assert.ok(f.inFrontOf(30, 41));
});

test('the cards go back even if Windows names the taskbar as in use when the apps return', () => {
  const { createKeeper } = require('../src/desktop');
  const f = fakeWindows(20);
  const keeper = createKeeper(f.api, () => 30);
  keeper.settle();
  f.showDesktop(20);
  keeper.look();
  for (let i = 0; i < 10; i++) keeper.look();
  assert.ok(f.inFrontOf(30, 20), 'stays while the desktop shows');
  f.openApp(40, 20);
  f.click(10);
  keeper.look();
  assert.ok(f.inFrontOf(40, 30) && f.inFrontOf(30, 20));
});

test('This week lists today and the next seven days, across a new year and without shifting', () => {
  const { week } = buildLists({ open: [
    { id: 'a', title: 'Late', due: '2026-12-30', type: 'To-do' },
    { id: 'b', title: 'Now', due: '2026-12-31', type: 'To-do' },
    { id: 'c', title: 'Next', due: '2027-01-01', type: 'Deadline' },
    { id: 'd', title: 'Last', due: '2027-01-07', type: 'To-do' },
    { id: 'e', title: 'Too far', due: '2027-01-08', type: 'To-do' },
    { id: 'f', title: 'No date', due: null, type: 'To-do' }
  ] }, '2026-12-31');
  assert.deepEqual(week.map((d) => d.label), ['Thu 31', 'Fri 1', 'Sat 2', 'Sun 3', 'Mon 4', 'Tue 5', 'Wed 6', 'Thu 7']);
  assert.deepEqual(week.map((d) => d.tasks.map((t) => t.id).join()), ['b', 'c', '', '', '', '', '', 'd']);
});

test('the clock in both formats', () => {
  const { clockText } = require('../src/cards/clock');
  const at = (h, m) => new Date(2026, 11, 31, h, m);
  assert.deepEqual(clockText(at(0, 5), '12'), { time: '12:05', half: 'am', date: 'Thursday, 31 December' });
  assert.equal(clockText(at(12, 0), '12').half, 'pm');
  assert.equal(clockText(at(0, 5), '24').time, '00:05');
  assert.equal(clockText(at(17, 8), '24').time, '17:08');
});

test('focus timer: start, pause, go on, break by itself, then ready again', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { createTimer } = require('../src/timer');
  const ended = [];
  const lengths = { work: 25, rest: 5 };
  const timer = createTimer({ lengths: () => lengths, onChange: () => {}, onEnd: (phase) => ended.push(phase) });
  const minutes = (n) => t.mock.timers.tick(n * 60000);
  assert.equal(timer.view().started, false);
  timer.press('toggle');
  minutes(10);
  timer.press('toggle');
  assert.equal(timer.view().left, 15 * 60000);
  minutes(60); // paused: nothing happens
  assert.deepEqual(ended, []);
  timer.press('toggle');
  minutes(15);
  assert.deepEqual(ended, ['work']);
  assert.ok(timer.view().running && timer.view().phase === 'rest');
  minutes(5);
  assert.deepEqual(ended, ['work', 'rest']);
  assert.equal(timer.view().started, false);
  lengths.work = 50;
  assert.equal(timer.view().left, 50 * 60000);
  timer.press('toggle');
  timer.stop(); // the card was turned off
  minutes(60);
  assert.equal(ended.length, 2);
  timer.press('nonsense');
  assert.equal(timer.view().running, false);
});

test('other places: right time, day and difference, including half hours and summer time', () => {
  const { zoneText, cities, isZone } = require('../src/cards/clock');
  // Worked out from this computer's own zone, so it holds wherever the test runs.
  const gapTo = (now, minutes) => minutes + now.getTimezoneOffset();
  const name = (m) => (m ? `${m < 0 ? '−' : '+'}${Math.floor(Math.abs(m) / 60)}${Math.abs(m) % 60 ? `:${String(Math.abs(m) % 60).padStart(2, '0')}` : ''} h` : 'Same time');
  const january = new Date('2027-01-05T20:10:00Z');
  const july = new Date('2027-07-05T20:10:00Z');
  for (const [now, zone, minutes, time] of [[january, 'Asia/Kolkata', 330, '01:40'], [january, 'Australia/Melbourne', 660, '07:10'], [july, 'Australia/Melbourne', 600, '06:10'], [january, 'America/New_York', -300, '15:10'], [july, 'America/New_York', -240, '16:10']]) {
    const there = zoneText(now, zone, '24');
    assert.equal(there.time, time);
    assert.ok(there.gap.endsWith(name(gapTo(now, minutes))), `${zone}: ${there.gap}`);
  }
  assert.equal(zoneText(january, 'Asia/Kolkata', '12').time, '1:40 am');
  const names = cities().map((c) => c.name);
  for (const n of ['Mumbai', 'Kolkata', 'Melbourne', 'New York', 'San Francisco', 'Kathmandu', 'UTC']) assert.ok(names.includes(n), n);
  assert.equal(new Set(cities().map((c) => `${c.name}|${c.zone}`)).size, cities().length);
  assert.ok(cities().every((c) => isZone(c.zone)));
  assert.ok(!isZone('Mars/Base') && !isZone(null));
  const saved = require('../src/settings').cleanCards([{ id: 'clock', options: { zones: [{ name: 'X', zone: 'Mars/Base' }, { name: 'Melbourne', zone: 'Australia/Melbourne' }] } }])[0];
  assert.deepEqual(saved.options.zones, [{ name: 'Melbourne', zone: 'Australia/Melbourne' }]);
});

test('hex colours are read with or without #, and nothing else is', () => {
  const { readHex } = require('../src/colour');
  assert.equal(readHex(' 9CBDEB '), '#9cbdeb');
  assert.equal(readHex('#abc'), '#aabbcc');
  for (const bad of ['', '#12', '#12345', 'red', '#12345g', 'url(x)']) assert.equal(readHex(bad), null);
});

test('icon prompt uses the palette, the folders and the background; the website has the same code', () => {
  const { iconPrompt } = require('../src/icons');
  const { palette } = require('../src/colour');
  const text = iconPrompt(palette('#182534', 'auto', 0), { idea: 'sea animals', names: 'Documents, , Music' });
  for (const part of ['set of 2 icons', 'Theme: sea animals', '1. Documents\n2. Music', '#9CBDEB', '#A6B4C5', '#ECEEF1', '#182534', 'fully transparent']) assert.ok(text.includes(part), part);
  assert.ok(iconPrompt(palette('#F3E9DB', 'auto', 0), { tile: true }).includes('rounded square in #F3E9DB'));
  for (const f of ['colour.js', 'icons.js']) assert.equal(fs.readFileSync(path.join(__dirname, '../docs', f), 'utf8'), fs.readFileSync(path.join(__dirname, '../src', f), 'utf8'), `copy src/${f} to docs/`);
});

test('the pet reminds on time, waits while you are away, and starts again after Done, Later or sleep', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const { createReminders } = require('../src/reminders');
  let list = [{ text: 'Look away', every: 30 }, { text: 'Drink water', every: 60 }];
  let idle = 0;
  const said = [];
  const pet = createReminders({ list: () => list, idleSeconds: () => idle, onChange: () => {}, onDue: (texts) => said.push(texts.join('+')) });
  const minutes = (n) => { for (let i = 0; i < n * 12; i++) t.mock.timers.tick(5000); };
  pet.start();
  minutes(29);
  assert.deepEqual(said, []);
  assert.equal(pet.view().next.text, 'Look away');
  minutes(1);
  assert.deepEqual(said, ['Look away']);
  assert.equal(pet.view().now, 'Look away');
  pet.press('done');
  assert.equal(pet.view().now, null);
  minutes(30); // both at once: one message
  assert.equal(said.length, 2);
  assert.deepEqual(said[1].split('+').sort(), ['Drink water', 'Look away']);
  pet.press('later');
  assert.ok(pet.view().now, 'the other one is still waiting');
  pet.press('done');
  minutes(5);
  assert.equal(said.length, 3);
  pet.press('done');
  idle = 600;
  minutes(90);
  assert.equal(said.length, 3, 'nobody there');
  idle = 0;
  minutes(1);
  assert.equal(said.length, 4, 'back again');
  pet.press('done'); pet.press('done');
  t.mock.timers.setTime(Date.now() + 8 * 3600000); // asleep overnight
  minutes(1);
  assert.equal(said.length, 4, 'no pile-up after sleep');
  list = [{ text: 'Stretch', every: 10 }];
  assert.equal(pet.view().next.text, 'Stretch');
  list = [];
  assert.deepEqual(pet.view(), { now: null, next: null });
  pet.stop();
});

test('reminder settings are cleaned, and an empty list stays empty', () => {
  const { cleanCards } = require('../src/settings');
  const pet = (reminders) => cleanCards([{ id: 'pet', options: { reminders } }])[0].options.reminders;
  assert.deepEqual(pet(undefined).map((r) => r.every), [30, 60]);
  assert.deepEqual(pet([]), []);
  assert.deepEqual(pet([{ text: ' Stretch ', every: 45 }, { text: '', every: 5 }, { text: 'x', every: 0 }, { text: 'y', every: '30' }]), [{ text: 'Stretch', every: 45 }]);
  const { untilText } = require('../src/cards/pet');
  assert.equal(untilText(90 * 60000, 0), 'in 1 h 30 min');
  assert.equal(untilText(1000, 0), 'in 1 min');
});
