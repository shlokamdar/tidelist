{
  const card = {
    id: 'week', name: 'This week', on: false, service: 'tasks',
    options: {
      from: { label: 'Start from', choices: [['tomorrow', 'Tomorrow'], ['today', 'Today']], value: 'tomorrow' },
      free: { label: 'Show days with nothing due', toggle: true, value: true }
    },
    create(ui) {
      const { h } = ui;
      const list = h('ul.list#week-list', { 'aria-label': 'Tasks this week' });
      const editor = createTaskEditor(ui, 'week', () => show(), { folded: true }); // Today and Deadlines show subtasks already
      let last = null;

      function row(task) {
        const day = h('span.day', {}, task.first ? task.label : '');
        const end = task.last ? '.end' : '';
        if (task.free) return h(`li.row.free${end}`, {}, day, h('span.name', {}, 'Nothing due'));
        return h(`li.row${end}${task.ticked ? '.ticked' : ''}`, {}, day, editor.name(task), editor.count(task),
          task.deadline ? h('span.when', {}, 'Deadline') : null);
      }

      function show() {
        if (!last) return;
        const [tasks, options] = last;
        const days = (tasks.week || []).slice(options.from === 'today' ? 0 : 1).slice(0, 7);
        const rows = days.flatMap(({ day, label, tasks: due }) => {
          const items = due.length ? due : options.free ? [{ id: `free-${day}`, free: true }] : [];
          return items.map((t, i) => ({ ...t, label, first: i === 0, last: i === items.length - 1 }));
        });
        if (tasks.loaded) ui.fill(list, rows.length ? editor.rows(rows, row) : [ui.messageRow('Nothing due this week')]);
        else ui.fill(list, tasks.refreshing ? [170, 210, 150].map(ui.loadingRow) : [ui.messageRow('Not loaded')]);
        ui.layout();
      }

      return {
        content: [list], scroller: list, rows: () => 12,
        update({ tasks }, options) { last = tasks ? [tasks, options] : null; show(); }
      };
    }
  };
  if (typeof module === 'object') module.exports = card; else registerCard(card);
}
