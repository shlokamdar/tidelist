// Shows a task's subtasks under it, and opens a task inside its card to edit it.
// Used by the Today, Deadlines and This week cards. Text only ever goes in as text, never as HTML.
function createTaskEditor(ui, prefix, redraw, { folded = false } = {}) {
  const { h, svg, api } = ui;
  let open = null; // { id, el, update }

  const failed = () => ({ ok: false, message: 'Not saved. Something went wrong.' });

  function build(task) {
    const id = task.id;
    const key = (name) => ({ 'data-key': `${prefix}-${name}` });
    const title = h('input.edit-title', { type: 'text', maxLength: 500, value: task.title, 'aria-label': 'Task name', autocomplete: 'off', ...key('title') });
    const date = h('input.edit-date', { type: 'date', value: task.day || '', 'aria-label': 'Due date', ...key('date') });
    const deadline = h('input', { type: 'checkbox', checked: task.deadline, ...key('deadline') });
    const hint = h('p.message.quiet', { hidden: true });
    const save = h('button.primary', { type: 'submit', ...key('save') }, 'Save');
    const close = h('button', { type: 'button', onclick: () => toggle(null), ...key('close') }, 'Close');
    const error = h('p.message', { role: 'alert', hidden: true });
    const list = h('ul.steps', { 'aria-label': 'Subtasks' });
    const step = h('input', { type: 'text', maxLength: 500, placeholder: 'Add a subtask', 'aria-label': 'Add a subtask', autocomplete: 'off', ...key('step') });
    const stepForm = h('form.add', { noValidate: true }, h('span.plus', { 'aria-hidden': 'true' }, '+'), step);
    const form = h('form.edit-form', { noValidate: true }, title,
      h('div.buttons', {}, date, h('label.edit-check', {}, deadline, 'Deadline')), hint, h('div.buttons', {}, save, close));
    const el = h('li.editor', {}, list, stepForm, form, error);
    let shown = null;

    const say = (text) => { error.textContent = text || ''; error.hidden = !text; ui.layout(); };
    const run = async (promise) => {
      const result = await promise.catch(failed);
      say(result.ok ? '' : result.message);
      return result.ok;
    };

    function explain() {
      hint.hidden = deadline.checked || !date.value || date.value <= ui.today();
      hint.textContent = 'It will show in Today when this date comes.';
      ui.layout();
    }
    date.oninput = deadline.onchange = explain;

    form.onsubmit = async (e) => {
      e.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      const ok = await run(api.editTask(id, { title: title.value, due: date.value || null, deadline: deadline.checked }));
      save.disabled = false;
      if (ok && open?.id === id) toggle(null);
    };
    stepForm.onsubmit = async (e) => {
      e.preventDefault();
      if (!step.value.trim() || step.readOnly) return;
      step.readOnly = true; // the text stays visible until it is saved
      if (await run(api.addStep(id, step.value))) step.value = '';
      step.readOnly = false;
      step.focus();
    };
    el.onkeydown = (e) => { if (e.key === 'Escape') toggle(null); };

    function update(now) {
      const next = JSON.stringify(now.steps);
      if (next === shown) return;
      shown = next;
      step.disabled = !now.steps;
      step.placeholder = now.steps ? 'Add a subtask' : 'Loading subtasks';
      ui.fill(list, (now.steps || []).map((x) => h(`li.step${x.done ? '.ticked' : ''}`, {},
        h('button.box', { type: 'button', role: 'checkbox', 'aria-checked': String(x.done), 'aria-label': x.title, onclick: () => run(api.setStep(id, x.id, !x.done)), ...key(`tick-${x.id}`) }),
        h('span.name', { title: x.title }, x.title),
        h('button.remove', { type: 'button', title: 'Remove', 'aria-label': `Remove ${x.title}`, onclick: () => run(api.removeStep(id, x.id)), ...key(`remove-${x.id}`) }, '×'))));
    }

    update(task);
    explain();
    api.openSteps(id).then((r) => { if (!r.ok) say(r.message); }, () => {});
    return { id, el, update };
  }

  function toggle(task) {
    open = task && open?.id !== task.id ? build(task) : null;
    redraw();
    open?.el.scrollIntoView({ block: 'nearest' });
  }

  // Subtasks show unless they are folded away; main remembers which were flipped.
  const foldKey = (task) => `${prefix}-${task.id}`;
  const isFolded = (task) => ui.flipped().includes(foldKey(task)) !== folded;

  let trouble = null; // { id, message }: a subtask that could not be saved
  let timer;
  async function tickStep(task, step) {
    clearTimeout(timer);
    const had = trouble;
    trouble = null;
    if (had) redraw();
    const result = await api.setStep(task.id, step.id, !step.done).catch(failed);
    if (result.ok) return;
    trouble = { id: task.id, message: result.message };
    timer = setTimeout(() => { trouble = null; redraw(); }, 10000);
    redraw();
  }

  function under(task) {
    if (task.ticked || !task.steps?.length || isFolded(task)) return [];
    const rows = task.steps.map((x) => h(`li.sub${x.done ? '.ticked' : ''}`, {},
      h('button.box', { type: 'button', role: 'checkbox', 'aria-checked': String(x.done), 'aria-label': x.title, 'data-key': `${prefix}-sub-${task.id}-${x.id}`, onclick: () => tickStep(task, x) }),
      h('span.sub-name', { title: x.title }, x.title)));
    if (trouble?.id === task.id) rows.push(h('li.sub', {}, h('p.message', { role: 'alert' }, trouble.message)));
    if (task.last !== false) rows.at(-1).classList.add('end');
    return rows;
  }

  return {
    // The task's name; a click opens or closes it.
    name(task) {
      if (task.ticked) return h('span.name', { title: task.title }, task.title);
      const click = () => toggle(task);
      return h('span.name.opens', {
        title: `${task.title}\nClick to edit or add subtasks`, role: 'button', tabIndex: 0, 'data-key': `${prefix}-name-${task.id}`,
        'aria-expanded': String(open?.id === task.id), onclick: click,
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); click(); } }
      }, task.title);
    },
    // How many subtasks are done; a click folds them away or shows them again.
    count(task) {
      if (!task.steps?.length) return null;
      const done = task.steps.filter((x) => x.done).length;
      const shown = !isFolded(task);
      return h('button.count', {
        type: 'button', title: shown ? 'Hide subtasks' : 'Show subtasks', 'aria-expanded': String(shown), disabled: task.ticked || open?.id === task.id,
        'aria-label': `Subtasks, ${done} of ${task.steps.length} done`, 'data-key': `${prefix}-count-${task.id}`, onclick: () => api.fold(foldKey(task))
      }, `${done}/${task.steps.length}`, svg('svg', { viewBox: '0 0 12 12', 'aria-hidden': 'true' }, svg('path', { d: 'M2.5 4.5L6 8l3.5-3.5' })));
    },
    // Puts the open task's details under its row.
    rows(tasks, row) {
      if (open && !tasks.some((t) => t.id === open.id && !t.ticked)) open = null; // done or gone
      return tasks.flatMap((t) => {
        if (open?.id !== t.id) {
          const [el, steps] = [row(t), under(t)];
          el.classList.toggle('with-steps', steps.length > 0);
          return [el, ...steps];
        }
        open.update(t);
        return [row(t), open.el];
      });
    }
  };
}
