{
  const days = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
  const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

  // Whole days from today to the date, or to its next yearly return.
  function daysLeft({ date, yearly }, today) {
    if (!yearly) return days(date) - days(today);
    const on = (year) => {
      const rest = date.slice(5) === '02-29' && !isLeap(year) ? '02-28' : date.slice(5);
      return days(`${String(year).padStart(4, '0')}-${rest}`) - days(today);
    };
    const year = Number(today.slice(0, 4));
    return on(year) >= 0 ? on(year) : on(year + 1);
  }

  function countLabel(n) {
    if (n === 0) return 'Today';
    if (n === 1) return 'Tomorrow';
    if (n === -1) return 'Yesterday';
    return n > 0 ? `${n} days` : `${-n} days ago`;
  }

  const card = {
    id: 'countdown', name: 'Countdown', on: false, service: null, daysLeft, countLabel,
    options: { items: { label: 'Dates to count down to', dates: 3, value: [] } },
    create({ h, api, fill }) {
      const list = h('ul.list#countdown-list', { 'aria-label': 'Countdowns' });
      return {
        content: [list], scroller: list, rows: () => 3,
        update({ today }, options) {
          if (!today) return;
          const rows = options.items.map((item) => ({ ...item, n: daysLeft(item, today) })).sort((a, b) => (a.n < 0) - (b.n < 0) || a.n - b.n);
          fill(list, rows.length
            ? rows.map((r) => h('li.row', {}, h('span.name', { title: r.name }, r.name), h(`span.when${r.n >= 0 && r.n <= 2 ? '.soon' : ''}`, {}, countLabel(r.n))))
            : [h('li.row', {}, h('button.link', { type: 'button', onclick: () => api.openPanel('cards') }, 'Add a countdown'))]);
        }
      };
    }
  };
  if (typeof module === 'object') module.exports = card; else registerCard(card);
}
