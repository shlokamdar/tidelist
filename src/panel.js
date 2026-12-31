// "Open Tidelist": the start screen the first time, then the settings.
// Everything typed or loaded is shown through textContent, never as HTML.
const api = window.widget;
const $ = (id) => document.getElementById(id);
let state = null;
let tab = location.hash.slice(1) || 'data';
let step = 0;
let connecting = false;    // the Notion form is open
let offer = 0;             // unfinished tasks that could be copied across
let message = '';
let autoStart = true;

// h('button.primary', { onclick }, 'Text', child, ...)
function h(what, props = {}, ...children) {
  const [tag, ...classes] = what.split('.');
  const node = document.createElement(tag);
  if (classes.length) node.className = classes.join(' ');
  for (const [name, value] of Object.entries(props)) {
    if (name in node && !name.startsWith('aria')) node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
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
      ? 'Tasks on this laptop do not sync. Export them before you uninstall Tidelist or change laptops. Importing only adds tasks; it never changes the ones you have.'
      : 'Export saves a copy of your unfinished Notion tasks. Import works when tasks are saved on this laptop.'),
    h('div.actions', {}, exp, laptop ? imp : null),
    laptop ? h('h2', {}, 'Restore a backup') : null,
    laptop ? h('p.quiet', {}, state.backups.length ? 'A copy is kept for each of the last 7 days you used Tidelist, as the list was at the start of that day.' : 'The first backup is made tomorrow.') : null,
    laptop && state.backups.length ? h('div.actions', {}, pick, restore) : null,
    laptop ? confirmBox : null
  ];
}

// ---------- pages ----------

const TABS = [['data', 'Tasks and data', dataSection]];
const STEPS = [['Where should your tasks be saved?', () => [...storageSection(), h('p.quiet', {}, 'Tasks on this laptop do not sync. Export them before you uninstall Tidelist or change laptops. You can change this later.')]]];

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
      if (!last) { step++; main.scrollTop = 0; render(); return; }
      const result = await run(next, api.finishSetup({ autoStart }));
      if (result.ok) window.close();
    }, 'primary', { id: 'next', disabled: connecting });
    $('footer').replaceChildren(
      step ? button('Back', () => { step--; message = ''; render(); }, 'button', { id: 'back' }) : '',
      h('span.grow'), last ? h('label.check', {}, auto, 'Start with Windows') : '', next);
  }
  main.scrollTop = top;
}

api.onTab((next) => { tab = next; render(); });
api.onPanel((next) => {
  const busy = connecting && state; // do not wipe a form that is being filled in
  state = next;
  if (!busy) render();
});
api.panelReady();
