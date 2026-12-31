{
  const card = {
    id: 'deadlines', name: 'Deadlines', on: true, service: 'tasks',
    options: {
      range: { label: 'Which deadlines', choices: [[7, 'Next 7 days'], [30, 'Next 30 days'], ['all', 'All']], value: 'all' },
      show: { label: 'Show', choices: [['left', 'Days left'], ['date', 'Date']], value: 'left' },
      coral: { label: 'Turn coral', choices: [[0, 'When overdue'], [1, '1 day before'], [3, '3 days before']], value: 0 }
    },
    create(ui) {
      const { h, api } = ui;
      const open = h('button#deadline-open', { type: 'button', 'aria-label': 'Add a deadline', title: 'Add a deadline', 'aria-expanded': 'false' }, '+');
      const title = h('input#deadline-title', { type: 'text', maxLength: 500, placeholder: 'Deadline name', 'aria-label': 'Deadline name', autocomplete: 'off' });
      const date = h('input#deadline-date', { type: 'date', 'aria-label': 'Due date' });
      const save = h('button.primary#deadline-save', { type: 'submit' }, 'Add');
      const cancel = h('button#deadline-cancel', { type: 'button' }, 'Cancel');
      const error = h('p.message#deadline-error', { role: 'alert', hidden: true });
      const form = h('form#deadline-form', { noValidate: true, hidden: true }, title, h('div.buttons', {}, date, save, cancel), error);
      const list = h('ul.list#deadline-list', { 'aria-label': 'Deadlines' });

      const say = (text) => { error.textContent = text; error.hidden = !text; ui.layout(); };
      function toggle(show) {
        form.hidden = !show;
        open.setAttribute('aria-expanded', String(show));
        say('');
        if (show) title.focus();
      }
      open.onclick = () => toggle(form.hidden);
      cancel.onclick = () => { form.reset(); toggle(false); };
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (save.disabled) return;
        save.disabled = true;
        say('');
        const result = await api.addDeadline(title.value, date.value).catch(() => ({ ok: false, message: 'Not saved. Something went wrong.' }));
        save.disabled = false;
        if (result.ok) { form.reset(); toggle(false); } else say(result.message);
      };

      let last = null;
      const editor = createTaskEditor(ui, 'deadline', () => show());
      const row = (task) => h(`li.row${task.ticked ? '.ticked' : ''}`, {},
        editor.name(task),
        editor.count(task),
        h(`span.when${task.ticked ? '' : task.coral ? '.coral' : task.soon ? '.soon' : ''}`, {}, task.ticked ? 'Done' : task.label));

      return {
        content: [form, list], aside: open, scroller: list,
        rows: () => 4, // so the cards below stay in view
        update({ tasks }) { last = tasks; show(); }
      };

      function show() {
        const tasks = last;
        if (!tasks) return;
        if (tasks.loaded) ui.fill(list, tasks.deadlines.length ? editor.rows(tasks.deadlines, row) : [ui.messageRow('No deadlines')]);
        else ui.fill(list, tasks.refreshing ? [170, 210].map(ui.loadingRow) : [ui.messageRow('Not loaded')]);
        ui.layout();
      }
    }
  };
  if (typeof module === 'object') module.exports = card; else registerCard(card);
}
