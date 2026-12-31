// Turns the saved task list into what the two cards show.
const { dayOf, daysBetween, dueLabel } = require('./dates');

function buildLists(tasks, today) {
  const open = tasks
    .filter((t) => !t.done)
    .map((t) => ({ ...t, day: dayOf(t.due) }));
  const byDay = (a, b) =>
    (a.day || '9999').localeCompare(b.day || '9999') || a.title.localeCompare(b.title, undefined, { numeric: true });

  return {
    today: open
      .filter((t) => !t.day || daysBetween(today, t.day) <= 0)
      .sort(byDay)
      .map((t) => ({ id: t.id, title: t.title, overdue: !!t.day && t.day < today })),
    deadlines: open
      .filter((t) => t.type === 'Deadline')
      .sort(byDay)
      .map((t) => {
        const days = t.day ? daysBetween(today, t.day) : null;
        return {
          id: t.id, title: t.title, label: dueLabel(t.day, today),
          overdue: days !== null && days < 0,
          soon: days !== null && days >= 0 && days <= 2
        };
      })
  };
}

module.exports = { buildLists };
