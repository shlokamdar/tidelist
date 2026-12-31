{
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function clockText(d, format) {
    const hour = d.getHours();
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return {
      time: format === '24' ? `${String(hour).padStart(2, '0')}:${minutes}` : `${hour % 12 || 12}:${minutes}`,
      half: format === '24' ? '' : hour < 12 ? 'am' : 'pm',
      date: `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`
    };
  }

  const card = {
    id: 'clock', name: 'Clock and date', on: false, service: null, hideTitle: true, clockText,
    options: {
      format: { label: 'Clock', choices: [['12', '12-hour'], ['24', '24-hour']], value: '12' },
      date: { label: 'Show the date', toggle: true, value: true }
    },
    create({ h }) {
      const time = h('span#clock-time');
      const half = h('span#clock-half');
      const date = h('div#clock-date');
      let options = null;
      const show = () => {
        if (!options) return;
        const now = clockText(new Date(), options.format);
        for (const [el, text] of [[time, now.time], [half, now.half], [date, now.date]]) if (el.textContent !== text) el.textContent = text;
      };
      const timer = setInterval(show, 1000);
      document.addEventListener('visibilitychange', show); // at once when uncovered
      return {
        content: [h('div.clock', {}, h('div', {}, time, half), date)],
        update(_data, next) { options = next; date.hidden = !next.date; show(); },
        destroy() { clearInterval(timer); document.removeEventListener('visibilitychange', show); }
      };
    }
  };
  if (typeof module === 'object') module.exports = card; else registerCard(card);
}
