// "Open Tidelist": the start screen the first time, then the settings.
// Everything typed or loaded is shown through textContent, never as HTML.
const api = window.widget;
const $ = (id) => document.getElementById(id);
let state = null;
let tab = location.hash.slice(1) || 'look';
let step = 0;
let connecting = false;    // the Notion form is open
let offer = 0;             // unfinished tasks that could be copied across
let message = '';
let autoStart = true;
const openCards = new Set(); // cards whose options are unfolded

const button = (text, onclick, kind = 'button', props = {}) => h(`button.${kind}`, { type: 'button', onclick, ...props }, text);

async function run(node, promise) {
  node.disabled = true;
  const result = await promise.catch(() => ({ ok: false, message: 'Something went wrong.' }));
  node.disabled = false;
  message = result.message || '';
  if (result.copy) offer = result.copy;
  render();
  return result;
}

// ---------- tasks and data ----------

const PLACES = { laptop: 'this laptop', notion: 'Notion' };

function storageChoice(kind, title, text) {
  const input = h('input', { type: 'radio', name: 'storage', value: kind, checked: connecting ? kind === 'notion' : state.storage === kind });
  input.onchange = async () => {
    message = '';
    offer = 0;
    if (kind === 'notion' && !state.connected) { connecting = true; render(); return; }
    connecting = false;
    $('offer')?.remove(); // an offer from the last switch no longer fits
    if (kind !== state.storage) await run(input, api.useStorage(kind)); else render();
  };
  return h('label.choice', {}, input, h('span', {}, h('strong', {}, title), h('span.quiet', {}, text)));
}

function notionForm() {
  const key = h('input', { id: 'key', type: 'password', placeholder: 'Notion key', 'aria-label': 'Notion key', autocomplete: 'off', spellcheck: false });
  const link = h('input', { id: 'list-link', type: 'text', placeholder: 'Link to your list', 'aria-label': 'Link to your list', autocomplete: 'off', spellcheck: false, value: state.listUrl });
  const error = h('p.message', { id: 'connect-error', role: 'alert', hidden: true });
  const go = h('button.primary', { id: 'connect', type: 'submit' }, 'Connect');
  const form = h('form.box', { id: 'notion-form', noValidate: true },
    h('p', {}, 'The key is tested, then stored encrypted on this laptop.'), key, link, error,
    h('div.actions', {}, go, button('Cancel', () => { connecting = false; render(); }, 'link')),
    h('ol.quiet', {},
      h('li', {}, button('Create a connection in Notion', () => api.openKeyPage(), 'link'), ' that can read, update and insert content, and copy its key (Notion calls it an API token).'),
      h('li', {}, 'Open your list, choose ••• then Connections, and add it.'),
      h('li', {}, 'Copy the list’s link from Share.'),
      h('li', {}, 'The list needs Task (title), Done (checkbox), Due (date) and Type (select: To-do, Deadline).')));
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    go.textContent = 'Testing…';
    error.hidden = true;
    const result = await api.connect(key.value, link.value).catch(() => ({ ok: false, message: 'Something went wrong. Try again.' }));
    go.disabled = false;
    go.textContent = 'Connect';
    if (!result.ok) {
      error.textContent = result.kind === 'access' ? `${result.message} Do step 2 below, then try again.` : result.message;
      error.hidden = false;
      return;
    }
    key.value = '';
    connecting = false;
    offer = result.copy || 0;
    message = 'Notion is connected.';
    render();
  };
  return form;
}

function copyOffer() {
  const many = offer === 1 ? '1 unfinished task' : `${offer} unfinished tasks`;
  const go = button(`Copy to ${PLACES[state.storage]}`, async () => {
    const result = await run(go, api.copyAcross());
    if (result.ok) { offer = 0; message = `${result.copied} copied to ${PLACES[state.storage]}.`; render(); }
  }, 'primary', { id: 'copy' });
  return h('div.box', { id: 'offer' },
    h('p', {}, `You have ${many} ${state.storage === "notion" ? 'on this laptop' : 'in Notion'}. Copy to ${PLACES[state.storage]}? The originals stay where they are.`),
    h('div.actions', {}, go, button('Not now', () => { offer = 0; render(); }, 'link')));
}

function storageSection() {
  return [
    storageChoice('laptop', 'On this laptop', 'No account needed. Tasks stay on this laptop and do not sync.'),
    storageChoice('notion', 'In a Notion list', 'Tasks sync with your own Notion list. You need a Notion key.'),
    connecting ? notionForm() : null,
    offer ? copyOffer() : null
  ];
}

const backupName = (b) => (b.day
  ? new Date(`${b.day}T12:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  : 'Before the last restore');

function dataSection() {
  const laptop = state.storage === 'laptop';
  const pick = h('select', { id: 'backup', 'aria-label': 'Backup' }, state.backups.map((b) => h('option', { value: b.name }, `${backupName(b)} (${b.open} unfinished)`)));
  const restore = button('Restore…', () => {
    const b = state.backups.find((x) => x.name === pick.value);
    confirmBox.replaceChildren(
      h('p', {}, `Replace your current list with “${backupName(b)}”? Your current list is saved first, so you can go back.`),
      h('div.actions', {}, button('Restore this backup', (e) => run(e.target, api.restoreBackup(b.name)), 'primary', { id: 'restore-yes' }), button('Cancel', () => { confirmBox.hidden = true; }, 'link')));
    confirmBox.hidden = false;
  }, 'button', { id: 'restore' });
  const confirmBox = h('div.box', { hidden: true });
  const exp = button('Export tasks…', () => run(exp, api.exportTasks()), 'button', { id: 'export' });
  const imp = button('Import tasks…', () => run(imp, api.importTasks()), 'button', { id: 'import' });
  return [
    h('h2', {}, 'Where tasks are saved'),
    ...storageSection(),
    state.storage === 'notion' && !connecting ? h('div.actions', {}, button('Change Notion key', () => { connecting = true; message = ''; render(); }, 'link', { id: 'change-key' })) : null,
    h('h2', {}, 'Export and import'),
    h('p.quiet', {}, laptop
      ? `${WARNING} Importing only adds tasks; it never changes the ones you have.`
      : 'Export saves a copy of your unfinished Notion tasks. Import works when tasks are saved on this laptop.'),
    h('div.actions', {}, exp, laptop ? imp : null),
    laptop ? h('h2', {}, 'Restore a backup') : null,
    laptop ? h('p.quiet', {}, state.backups.length ? 'A copy is kept for each of the last 7 days you used Tidelist, as the list was at the start of that day.' : 'The first backup is made tomorrow.') : null,
    laptop && state.backups.length ? h('div.actions', {}, pick, restore) : null,
    laptop ? confirmBox : null
  ];
}

// ---------- look ----------

const THEMES = [['Deep sea', '#182534'], ['Charcoal', '#25282E'], ['Sage', '#DDE7DA'], ['Sand', '#F3E9DB'], ['Blush', '#F5DEE3'], ['Lavender', '#DFDCF3']];

function segmented(name, label, choices, value, pick) {
  return h('fieldset.segmented', {}, h('legend', {}, label), h('div', {}, ...choices.map(([v, text]) => {
    const input = h('input', { type: 'radio', name, value: String(v), checked: v === value });
    input.onchange = () => pick(v);
    return h('label', {}, input, h('span', {}, text));
  })));
}

// Saves and shows at once. The page is not redrawn, so a slider can keep moving.
function setLook(patch) {
  state.look = { ...state.look, ...patch };
  api.saveLook(state.look);
  drawPreview();
}

function slider(name, label, max, unit) {
  const out = h('output', {}, `${state.look[name]}${unit}`);
  const input = h('input', { type: 'range', id: `look-${name}`, min: 0, max, value: state.look[name] });
  input.oninput = () => { out.textContent = `${input.value}${unit}`; setLook({ [name]: Number(input.value) }); };
  return h('label.slider', {}, h('span', {}, label), input, out);
}

function colours(name, value, pick, first) {
  const custom = !(first && value === null) && !THEMES.some(([, c]) => c.toLowerCase() === value?.toLowerCase());
  const option = (text, c) => {
    const input = h('input', { type: 'radio', name, value: c || 'theme', checked: !custom && (c?.toLowerCase() || null) === (value?.toLowerCase() || null) });
    input.onchange = () => { pick(c); render(); };
    const dot = h('i');
    if (c) dot.style.background = c;
    return h('label.swatch', { title: text }, input, dot, h('span', {}, text));
  };
  const own = h('input', { type: 'color', value: value || state.look.colour, 'aria-label': 'Your own colour' });
  const code = h('input.hex', { type: 'text', value: (value || state.look.colour).toUpperCase(), maxLength: 7, spellcheck: false, autocomplete: 'off', 'aria-label': 'Hex colour' });
  const ownLabel = h(`label.swatch${custom ? '.chosen' : ''}`, { title: 'Your own colour' }, own, h('span', {}, 'Your own'));
  const swatches = h('div.swatches', {}, first ? option(first, null) : null, ...THEMES.map(([text, c]) => option(text, c)), ownLabel);
  own.oninput = () => { code.value = own.value.toUpperCase(); pick(own.value); };
  own.onchange = () => { pick(own.value); render(); };
  // Follows the typing without redrawing, so the next click is not lost.
  const use = (c) => {
    code.removeAttribute('aria-invalid');
    own.value = c;
    let known = false;
    for (const radio of swatches.querySelectorAll('input[type="radio"]')) { radio.checked = radio.value.toLowerCase() === c; known ||= radio.checked; }
    ownLabel.classList.toggle('chosen', !known);
    pick(c);
  };
  code.oninput = () => { const c = window.colour.readHex(code.value); if (c && code.value.trim().length > 5) use(c); };
  code.onchange = () => {
    const c = window.colour.readHex(code.value);
    if (!c) { code.setAttribute('aria-invalid', 'true'); return; }
    code.value = c.toUpperCase();
    use(c);
  };
  return h('div.colours', {}, swatches, h('label.hex-row', {}, h('span', {}, 'Hex'), code));
}

function lookControls() {
  const { look } = state;
  return h('div.controls-column', {},
    h('h2', {}, 'Theme'),
    colours('theme', look.colour, (c) => setLook({ colour: c })),
    slider('transparency', 'Transparency', 100, '%'),
    slider('corners', 'Corners', 28, ' px'),
    segmented('text', 'Text size', [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], look.text, (v) => setLook({ text: v })),
    segmented('textColour', 'Text colour', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], look.textColour, (v) => setLook({ textColour: v })),
    segmented('columns', 'Columns', [[1, 'One'], [2, 'Two'], [3, 'Three'], [4, 'Four']], look.columns, (v) => setLook({ columns: v })),
    h('p.quiet', {}, 'Tidelist uses fewer if they do not all fit, and more if the cards get too tall for your screen.'),
    segmented('side', 'Side of the screen', [['left', 'Left'], ['right', 'Right']], look.side, (v) => setLook({ side: v })),
    h('div.actions', {}, button('Reset to default', () => { setLook(state.defaultLook); render(); }, 'button', { id: 'reset-look' })));
}

const lookSection = () => [h('div.with-preview', {}, lookControls(), previewBox)];

// ---------- live preview ----------

const nothing = async () => ({ ok: true });
const previewApi = new Proxy({}, { get: () => nothing }); // the preview never changes anything
const previewRoot = h('div.board');
const previewScale = h('div', {}, previewRoot);
const previewBox = h('div.preview', { 'aria-hidden': 'true', inert: true }, previewScale);
const preview = createBoard(previewRoot, {
  api: previewApi, onScreen: false,
  onSize(width, height) { // small enough to see every card
    if (width) previewScale.style.zoom = Math.min(0.65, (previewBox.clientWidth - 32) / width, (previewBox.clientHeight - 32) / height);
  }
});

function drawPreview() {
  const row = (id, title, extra = {}) => ({ id, title, ticked: false, undo: false, overdue: false, ...extra });
  const { show, coral } = state.cards.find((c) => c.id === 'deadlines').options;
  const later = (n) => { const d = new Date(`${state.today}T12:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
  const deadline = (id, title, n, left) => row(id, title, { label: show === 'date' ? later(n) : left, soon: n <= 2, coral: n < 0 || (coral > 0 && n <= coral) });
  const kept = state.cards.find((c) => c.id === 'today').options.finished === 'midnight';
  const cards = state.cards.map((c) => (c.id === 'countdown' && !c.options.items.length
    ? { ...c, options: { items: [{ name: 'Holiday', date: '2027-08-14', yearly: true }] } } : c));
  const due = { 1: [row('g', 'Return the books')], 2: [row('e', 'Assignment', { deadline: true })], 4: [row('h', 'Call the dentist')], 6: [row('f', 'Application', { deadline: true })] };
  const week = Array.from({ length: 8 }, (_, n) => {
    const d = new Date(`${state.today}T12:00`);
    d.setDate(d.getDate() + n);
    return { day: `day-${n}`, label: `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${d.getDate()}`, tasks: n ? due[n] || [] : [row('a', 'Reply to emails')] };
  });
  const minutes = state.cards.find((c) => c.id === 'timer').options.work;
  preview.render({
    look: state.look, cards, ...state.room,
    data: {
      today: state.today, moon: state.moon, note: { text: 'Books to return', version: 0 },
      pet: { now: null, next: { text: 'Drink water', at: Date.now() + 24 * 60000 } },
      timer: { phase: 'work', running: false, started: false, left: minutes * 60000, total: minutes * 60000 },
      playing: { song: { title: 'A song', artist: 'An artist', playing: true, prev: true, toggle: true, next: true, art: null, artId: 0 } },
      tasks: {
        loaded: true, refreshing: false, problem: null, notice: null, week,
        today: [row('a', 'Reply to emails'), row('b', 'Buy a notebook', { overdue: true }), row('c', 'Finish the draft', { steps: [{ id: '1', title: 'Check the sources', done: true }, { id: '2', title: 'Write the ending', done: false }] }), ...(kept ? [row('d', 'Water the plants', { ticked: true })] : [])],
        deadlines: [deadline('e', 'Assignment', 2, '2 days'), deadline('f', 'Application', 6, '6 days')]
      }
    }
  });
}

// ---------- cards ----------

function saveCards() {
  api.saveCards(state.cards);
  drawPreview();
}

function moveCard(from, to) {
  if (to < 0 || to >= state.cards.length || from === to) return;
  const [card] = state.cards.splice(from, 1);
  state.cards.splice(to, 0, card);
  saveCards();
  render();
  document.querySelector(`[data-card="${card.id}"] .grip`)?.focus();
}

function dates(card, option, name) {
  const items = card.options[name];
  const rows = items.map((item) => ({ ...item }));
  while (rows.length < option.dates) rows.push({ name: '', date: '', yearly: false });
  const keep = () => {
    card.options[name] = rows.filter((r) => r.name.trim() && r.date).map((r) => ({ ...r }));
    saveCards();
  };
  return h('fieldset.dates', {}, h('legend', {}, option.label), ...rows.map((r, i) => {
    const text = h('input', { type: 'text', value: r.name, maxLength: 80, placeholder: 'Name', 'aria-label': `Name ${i + 1}` });
    const date = h('input', { type: 'date', value: r.date, 'aria-label': `Date ${i + 1}` });
    const yearly = h('input', { type: 'checkbox', checked: r.yearly });
    text.oninput = () => { r.name = text.value; keep(); };
    date.oninput = () => { r.date = date.value; keep(); };
    yearly.onchange = () => { r.yearly = yearly.checked; keep(); };
    return h('div.date-row', {}, text, date, h('label.check', {}, yearly, 'Every year'),
      button('Clear', () => { Object.assign(r, { name: '', date: '', yearly: false }); keep(); render(); }, 'link', { 'aria-label': `Clear ${i + 1}` }));
  }));
}

function check(label, value, set) {
  const input = h('input', { type: 'checkbox', checked: value });
  input.onchange = () => set(input.checked);
  return h('label.check', {}, input, label);
}

function cardOptions(card, meta) {
  const title = h('input', { type: 'text', value: card.title, maxLength: 40, placeholder: meta.name, 'aria-label': 'Title' });
  title.oninput = () => { card.title = title.value; saveCards(); };
  const id = card.id;
  return h('div.options', {},
    ...Object.entries(meta.options).map(([name, option]) => {
      const set = (v) => { card.options[name] = v; saveCards(); };
      if (option.dates) return dates(card, option, name);
      if (option.reminders) return reminders(card, option, name);
      if (option.zones) return zones(card, option, name);
      if (option.toggle) return check(option.label, card.options[name], set);
      return segmented(`${id}-${name}`, option.label, option.choices, card.options[name], set);
    }),
    segmented(`${id}-size`, 'Size', [[false, 'Normal'], [true, 'Compact']], card.compact, (v) => { card.compact = v; saveCards(); }),
    h('label.field', {}, h('span', {}, 'Title'), title),
    check('Hide the title', card.hideTitle, (v) => { card.hideTitle = v; saveCards(); }),
    h('fieldset.segmented', {}, h('legend', {}, 'Colour'), colours(`${id}-colour`, card.colour, (c) => { card.colour = c; saveCards(); }, 'Match theme')));
}

const EVERY = [[10, '10 minutes'], [15, '15 minutes'], [20, '20 minutes'], [30, '30 minutes'], [45, '45 minutes'], [60, '1 hour'], [90, '1½ hours'], [120, '2 hours'], [180, '3 hours'], [240, '4 hours']];
function reminders(card, option, name) {
  const rows = card.options[name].map((r) => ({ ...r }));
  while (rows.length < option.reminders) rows.push({ text: '', every: 30 });
  const keep = () => {
    card.options[name] = rows.filter((r) => r.text.trim()).map((r) => ({ ...r }));
    saveCards();
  };
  return h('fieldset.dates', {}, h('legend', {}, option.label), ...rows.map((r, i) => {
    const text = h('input', { type: 'text', value: r.text, maxLength: 80, placeholder: 'Remind me to', 'aria-label': `Reminder ${i + 1}` });
    text.oninput = () => { r.text = text.value; };
    text.onchange = keep; // not on every key, as each change starts it again
    const every = h('select', { 'aria-label': `How often ${i + 1}` }, EVERY.map(([v, label]) => h('option', { value: v }, `Every ${label}`)));
    every.value = r.every;
    every.onchange = () => { r.every = Number(every.value); keep(); };
    return h('div.reminder-row', {}, text, every, button('Clear', () => { r.text = text.value = ''; keep(); }, 'link', { 'aria-label': `Clear reminder ${i + 1}` }));
  }));
}

let cityList = null;
function zones(card, option, name) {
  cityList ||= CARDS.get('clock').cities();
  const chosen = card.options[name].map((z) => ({ ...z }));
  const value = (z) => `${z.name}|${z.zone}`;
  return h('fieldset.dates', {}, h('legend', {}, option.label), ...Array.from({ length: option.zones }, (_, i) => {
    const now = chosen[i];
    const list = now && !cityList.some((c) => value(c) === value(now)) ? [now, ...cityList] : cityList;
    const pick = h('select', { 'aria-label': `Place ${i + 1}`, 'data-zone': i }, h('option', { value: '' }, 'None'),
      list.map((c) => h('option', { value: value(c) }, c.zone.includes('/') ? `${c.name} (${c.zone.split('/')[0]})` : c.name)));
    pick.value = now ? value(now) : '';
    pick.onchange = () => {
      const [place, zone] = pick.value.split('|');
      chosen[i] = zone ? { name: place, zone } : null;
      card.options[name] = chosen.filter(Boolean);
      saveCards();
    };
    return pick;
  }));
}

let dragged = null;
function cardList(withOptions) {
  return h('ul.cards', { id: 'card-list' }, ...state.cards.map((card, index) => {
    const meta = CARDS.get(card.id);
    const name = card.title || meta.name;
    const grip = h('button.grip', { type: 'button', title: 'Drag to reorder, or use the arrow keys', 'aria-label': `Move ${name}` }, '⠿');
    grip.onkeydown = (e) => {
      const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (by) { e.preventDefault(); moveCard(index, index + by); }
    };
    const on = check(name, card.on, (v) => { card.on = v; saveCards(); });
    const item = h('li', { 'data-card': card.id }, h('div.card-row', {}, grip, on,
      withOptions ? button(openCards.has(card.id) ? 'Close' : 'Options', () => {
        if (!openCards.delete(card.id)) openCards.add(card.id);
        render();
      }, 'link', { 'aria-expanded': String(openCards.has(card.id)), 'aria-label': `Options for ${name}` }) : null),
    withOptions && openCards.has(card.id) ? cardOptions(card, meta) : null);
    // Draggable only by its grip, so text fields inside still work.
    grip.onmousedown = () => { item.draggable = true; };
    item.ondragstart = (e) => { dragged = card.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', card.id); item.classList.add('dragged'); };
    item.ondragend = () => { dragged = null; item.draggable = false; item.classList.remove('dragged'); };
    item.ondragover = (e) => { if (dragged) { e.preventDefault(); item.classList.toggle('over', dragged !== card.id); } };
    item.ondragleave = () => item.classList.remove('over');
    item.ondrop = (e) => {
      e.preventDefault();
      item.classList.remove('over');
      const from = state.cards.findIndex((c) => c.id === dragged);
      if (from >= 0) moveCard(from, index);
    };
    return item;
  }));
}

const cardsSection = () => [h('p.quiet', {}, 'Drag a card by its handle to change the order.'), cardList(true)];

// ---------- icon prompt ----------

const iconWish = { idea: '', names: '', tile: false };
function iconsSection() {
  const { colour, textColour } = state.look;
  const palette = window.colour.palette(colour, textColour, 0);
  const text = h('textarea', { id: 'icon-prompt', readOnly: true, rows: 14, 'aria-label': 'Prompt' });
  const said = h('span.quiet', { role: 'status' });
  const write = () => { text.value = window.icons.iconPrompt(palette, iconWish); said.textContent = ''; };
  const field = (label, name, placeholder) => {
    const input = h('input', { type: 'text', id: `icon-${name}`, value: iconWish[name], maxLength: 400, placeholder });
    input.oninput = () => { iconWish[name] = input.value; write(); };
    return h('label.field', {}, h('span', {}, label), input);
  };
  const copy = button('Copy prompt', async () => {
    const result = await api.copyText(text.value).catch(() => ({ ok: false }));
    said.textContent = result.ok ? 'Copied' : 'Not copied. Select the text and press Ctrl+C.';
  }, 'primary', { id: 'copy-prompt' });
  write();
  return [h('div.icon-maker', {},
    h('p.quiet', {}, 'Writes a prompt in your card colours. Paste it into an AI that makes images. Tidelist itself sends nothing.'),
    h('div.chips', {}, ...[['Cards', palette.card], ['Outlines', palette.accent], ['Details', palette.muted], ['Highlights', palette.text]].map(([name, c]) => {
      const dot = h('i');
      dot.style.background = c;
      return h('span', {}, dot, `${name} ${c.toUpperCase()}`);
    })),
    field('Theme', 'idea', 'the sea'),
    field('Folders, with commas between them', 'names', 'Documents, Projects, Music'),
    segmented('icon-tile', 'Background', [[false, 'Transparent'], [true, 'Card colour']], iconWish.tile, (v) => { iconWish.tile = v; write(); }),
    text,
    h('div.actions', {}, copy, said),
    h('p.quiet', {}, 'Windows folder icons need .ico files, so ask for those too, or convert the PNGs.'))];
}

// ---------- pages ----------

const WARNING = 'Tasks on this laptop do not sync. Export them before you uninstall Tidelist or change laptops.';
const TABS = [['look', 'Look', lookSection], ['cards', 'Cards', cardsSection], ['icons', 'Icon prompt', iconsSection], ['data', 'Tasks and data', dataSection]];
const STEPS = [
  ['Where should your tasks be saved?', () => [...storageSection(), h('p.quiet', {}, `${WARNING} You can change this later.`)]],
  ['Which cards do you want?', () => [h('p.quiet', {}, 'You can change these, and their options, at any time.'), cardList(false)]],
  ['Pick a look', lookSection]
];

function render() {
  if (!state) return;
  const setup = !state.setupDone;
  if (!TABS.some(([id]) => id === tab)) tab = TABS[0][0];
  const main = document.querySelector('main');
  const top = main.scrollTop;
  const [, title, section] = setup ? [null, ...STEPS[step]] : TABS.find(([id]) => id === tab);
  $('tabs').hidden = setup;
  $('tabs').replaceChildren(...TABS.map(([id, name]) => h('button', {
    type: 'button', role: 'tab', id: `tab-${id}`, 'aria-selected': String(id === tab),
    onclick: () => { tab = id; message = ''; connecting = false; render(); }
  }, name)));
  $('step').hidden = !setup;
  $('step').textContent = `Step ${step + 1} of ${STEPS.length}`;
  $('title').textContent = title;
  $('content').replaceChildren(...section().filter(Boolean), h('p.message', { id: 'message', role: 'status' }, message));
  $('footer').hidden = !setup;
  if (setup) {
    const last = step === STEPS.length - 1;
    const auto = h('input', { type: 'checkbox', id: 'autostart', checked: autoStart, onchange: (e) => { autoStart = e.target.checked; } });
    const next = button(last ? 'Put it on my desktop' : 'Next', async () => {
      message = '';
      if (!last) { step++; main.scrollTop = 0; render(); $('title').focus(); return; }
      const result = await run(next, api.finishSetup({ autoStart }));
      if (result.ok) window.close();
    }, 'primary', { id: 'continue', disabled: connecting });
    $('footer').replaceChildren(
      step ? button('Back', () => { step--; message = ''; render(); }, 'button', { id: 'back' }) : '',
      h('span.grow'), last ? h('label.check', {}, auto, 'Start with Windows') : '', next);
  }
  main.scrollTop = top;
  if (previewBox.isConnected) drawPreview();
}

api.onTab((next) => { tab = next; message = ''; render(); });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());
api.onPanel((next) => {
  const busy = connecting && state; // do not wipe a form that is being filled in
  state = next;
  if (!busy) render();
});
api.panelReady();
