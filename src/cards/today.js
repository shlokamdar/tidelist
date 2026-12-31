{
  const card = {
    id: 'today', name: 'Today', on: true, service: 'tasks',
    options: {
      rows: { label: 'Show before scrolling', choices: [[3, '3 tasks'], [5, '5 tasks'], [8, '8 tasks']], value: 8 },
      finished: { label: 'Finished tasks', choices: [['hide', 'Hide'], ['midnight', 'Keep until midnight']], value: 'hide' }
    },
    create(ui) {
      const { h, api } = ui;
      const note = h('span#status-note', { role: 'status' });
      const bannerText = h('span#banner-text');
      const bannerAction = h('button.link#banner-action', { type: 'button' });
      const banner = h('div.banner#banner', { role: 'alert', hidden: true }, bannerText, bannerAction);
      const list = h('ul.list#today-list', { 'aria-label': 'Tasks for today' });
      const input = h('input#task-title', { type: 'text', maxLength: 500, placeholder: 'Add a task', 'aria-label': 'Add a task', autocomplete: 'off' });
      const error = h('p.message#task-error', { role: 'alert', hidden: true });
      const form = h('form.add#task-form', { noValidate: true }, h('span.plus', { 'aria-hidden': 'true' }, '+'), input);
      const editor = createTaskEditor(ui, 'today', () => show());
      let last = null;
      let actionError = null;
      let timer;

      const say = (text) => { error.textContent = text; error.hidden = !text; ui.layout(); };
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (!input.value.trim() || input.readOnly) return;
        input.readOnly = true; // the text stays visible until it is saved
        say('');
        const result = await api.addTask(input.value).catch(() => ({ ok: false, message: 'Not saved. Something went wrong.' }));
        input.readOnly = false;
        if (result.ok) input.value = '';
        else say(`${result.message} Press Enter to try again.`);
        input.focus();
      };
      input.oninput = () => { if (!error.hidden) say(''); };

      async function act(promise) {
        actionError = null;
        clearTimeout(timer);
        const result = await promise.catch(() => ({ ok: false, message: 'Something went wrong.' }));
        if (!result.ok) {
          actionError = result.message;
          timer = setTimeout(() => { actionError = null; show(); }, 10000);
        }
        show();
      }

      function row(task) {
        const click = () => act(task.ticked ? api.undo(task.id) : api.tick(task.id));
        return h(`li.row${task.ticked ? '.ticked' : ''}`, {},
          h('button.box', { type: 'button', 'data-key': `box-${task.id}`, role: 'checkbox', 'aria-checked': String(task.ticked), 'aria-label': task.title, onclick: click }),
          editor.name(task),
          editor.count(task),
          task.undo ? h('button.link', { type: 'button', 'data-key': `undo-${task.id}`, onclick: click }, 'Undo') : null,
          task.overdue && !task.ticked ? h('span.when.coral', {}, 'Overdue') : null);
      }

      function status({ problem, savedAt, loaded, refreshing, notice }) {
        let text = actionError || '';
        let action = null;
        note.textContent = !problem ? '' : `${problem.kind === 'offline' ? 'Offline' : 'Not updated'}${loaded && savedAt ? ` · saved ${ui.savedTime(savedAt)}` : ''}`;
        if (!text && problem) {
          if (problem.kind === 'auth') { text = problem.message; action = ['Change key', () => api.openPanel('data')]; }
          else if (problem.kind === 'access') { text = `${problem.message} In Notion, choose ••• then Connections.`; action = ['Open list', api.openList]; }
          else if (problem.kind !== 'offline') { text = problem.message; action = ['Try again', api.refresh]; }
          else if (!loaded) { text = 'Cannot reach Notion, and there is no saved list yet.'; action = ['Try again', api.refresh]; }
        }
        if (!text && notice) { text = notice; action = ['OK', api.dismissNotice]; }
        banner.hidden = !text;
        bannerText.textContent = text;
        bannerAction.hidden = !action;
        bannerAction.disabled = refreshing;
        if (action) { bannerAction.textContent = action[0]; bannerAction.onclick = () => action[1](); }
      }

      function show() {
        const tasks = last;
        if (!tasks) return;
        status(tasks);
        if (tasks.loaded) ui.fill(list, tasks.today.length ? editor.rows(tasks.today, row) : [ui.messageRow('Nothing left for today')]);
        else ui.fill(list, tasks.refreshing ? [190, 230, 150].map(ui.loadingRow) : []);
        ui.layout();
      }

      return {
        content: [banner, list, form, error], aside: note, scroller: list,
        update(data) { last = data.tasks; show(); },
        rows: (options) => options.rows,
        destroy() { clearTimeout(timer); }
      };
    }
  };
  if (typeof module === 'object') module.exports = card; else registerCard(card);
}
