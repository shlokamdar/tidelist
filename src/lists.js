// Turns the saved task list into what the Today, Deadlines and This week cards show.
const { dayOf, daysBetween, dueLabel, dateLabel, addDays, weekdayLabel } = require('./dates');

function buildLists({ open, ticked = [], finished = [] }, today, options = {}) {
  const { keepFinished = false, range = 'all', show = 'left', coral = 0 } = options;
  const row = (state) => (t) => ({ ...t, state, day: dayOf(t.due) });
  const active = [...open.map(row('open')), ...ticked.map(row('ticked'))];
  const byDay = (a, b) =>
    (a.day || '9999').localeCompare(b.day || '9999') || a.title.localeCompare(b.title, undefined, { numeric: true });
  const marks = (t) => ({ ticked: t.state !== 'open', undo: t.state === 'ticked' });

  return {
    today: [
      ...active.filter((t) => !t.day || t.day <= today).sort(byDay),
      ...(keepFinished ? finished.map(row('finished')).sort(byDay) : [])
    ].map((t) => ({ id: t.id, title: t.title, overdue: !!t.day && t.day < today, ...marks(t) })),

    deadlines: active
      .filter((t) => t.type === 'Deadline')
      .map((t) => ({ ...t, days: t.day ? daysBetween(today, t.day) : null }))
      .filter((t) => range === 'all' || (t.days !== null && t.days <= range))
      .sort(byDay)
      .map((t) => ({
        id: t.id, title: t.title, ...marks(t),
        label: show === 'date' && t.day ? dateLabel(t.day, today) : dueLabel(t.day, today),
        coral: t.days !== null && (t.days < 0 || (coral > 0 && t.days <= coral)),
        soon: t.days !== null && t.days >= 0 && t.days <= 2
      })),

    // Today and the seven days after it, each with what is due.
    week: Array.from({ length: 8 }, (_, n) => {
      const day = addDays(today, n);
      return {
        day, label: weekdayLabel(day),
        tasks: active.filter((t) => t.day === day).sort(byDay).map((t) => ({ id: t.id, title: t.title, ...marks(t) }))
      };
    })
  };
}

module.exports = { buildLists };
