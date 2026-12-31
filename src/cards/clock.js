{
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const two = (n) => String(n).padStart(2, '0');

  function clockText(d, format) {
    const hour = d.getHours();
    return {
      time: format === '24' ? `${two(hour)}:${two(d.getMinutes())}` : `${hour % 12 || 12}:${two(d.getMinutes())}`,
      half: format === '24' ? '' : hour < 12 ? 'am' : 'pm',
      date: `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`
    };
  }

  const formats = new Map();
  // What a clock on the wall shows there: { year, month, day, hour, minute }.
  function wallTime(now, zone) {
    if (!formats.has(zone)) {
      formats.set(zone, new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }));
    }
    return Object.fromEntries(formats.get(zone).formatToParts(now).map(({ type, value }) => [type, Number(value)]));
  }

  // The time in another place, and how it differs from here.
  function zoneText(now, zone, format) {
    const p = wallTime(now, zone);
    const there = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    const here = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
    const gap = Math.round((there - here) / 60000);
    const days = Math.floor(there / 864e5) - Math.floor(here / 864e5);
    const size = Math.abs(gap);
    const hours = `${gap < 0 ? '−' : '+'}${Math.floor(size / 60)}${size % 60 ? `:${two(size % 60)}` : ''} h`;
    const day = days > 0 ? 'Tomorrow' : days < 0 ? 'Yesterday' : '';
    return {
      time: format === '24' ? `${two(p.hour)}:${two(p.minute)}` : `${p.hour % 12 || 12}:${two(p.minute)} ${p.hour < 12 ? 'am' : 'pm'}`,
      gap: [day, gap ? hours : 'Same time'].filter(Boolean).join(', ')
    };
  }

  function isZone(zone) {
    try { return typeof zone === 'string' && !!new Intl.DateTimeFormat('en-GB', { timeZone: zone }); } catch { return false; }
  }

  // The time zone list names one city for each zone. These are other cities people look for.
  const MORE = {
    'Asia/Kolkata': ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Kolkata', 'Mumbai', 'Pune'], 'Asia/Shanghai': ['Beijing', 'Shenzhen'], 'Asia/Dubai': ['Abu Dhabi'],
    'Asia/Ho_Chi_Minh': ['Hanoi', 'Ho Chi Minh City'], 'Asia/Karachi': ['Islamabad', 'Lahore'], 'Asia/Kathmandu': ['Kathmandu'], 'Asia/Yangon': ['Yangon'], 'Asia/Tokyo': ['Osaka'],
    'Australia/Sydney': ['Canberra'], 'Australia/Melbourne': ['Geelong'], 'Pacific/Auckland': ['Wellington'],
    'America/New_York': ['Atlanta', 'Boston', 'Miami', 'Washington DC'], 'America/Chicago': ['Austin', 'Dallas', 'Houston'], 'America/Los_Angeles': ['Las Vegas', 'San Francisco', 'Seattle'],
    'America/Toronto': ['Montreal', 'Ottawa'], 'America/Edmonton': ['Calgary'], 'America/Sao_Paulo': ['Rio de Janeiro'],
    'Europe/London': ['Edinburgh', 'Manchester'], 'Europe/Berlin': ['Frankfurt', 'Hamburg', 'Munich'], 'Europe/Madrid': ['Barcelona'], 'Europe/Rome': ['Milan'], 'Europe/Zurich': ['Geneva'], 'Europe/Kyiv': ['Kyiv'],
    'Africa/Johannesburg': ['Cape Town'], UTC: ['UTC']
  };
  const OLD = /\/(Calcutta|Katmandu|Rangoon|Saigon|Kiev)$/; // named properly above

  function cities() {
    const list = Intl.supportedValuesOf('timeZone').filter((z) => z.includes('/') && !/^Etc\//.test(z) && !OLD.test(z))
      .map((zone) => ({ zone, name: zone.split('/').pop().replaceAll('_', ' ') }));
    for (const [zone, names] of Object.entries(MORE)) for (const name of names) if (!list.some((c) => c.name === name)) list.push({ zone, name });
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  const card = {
    id: 'clock', name: 'Clock and date', on: false, service: null, hideTitle: true, clockText, zoneText, isZone, cities,
    options: {
      format: { label: 'Clock', choices: [['12', '12-hour'], ['24', '24-hour']], value: '12' },
      date: { label: 'Show the date', toggle: true, value: true },
      zones: { label: 'Other places', zones: 3, value: [] }
    },
    create({ h }) {
      const time = h('span#clock-time');
      const half = h('span#clock-half');
      const date = h('div#clock-date');
      const places = h('ul#clock-zones', { 'aria-label': 'Other places', hidden: true });
      let options = null;
      let rows = [];
      let shown = '';
      const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };
      const show = () => {
        if (!options) return;
        const now = new Date();
        const text = clockText(now, options.format);
        put(time, text.time);
        put(half, text.half);
        put(date, text.date);
        for (const row of rows) {
          const there = zoneText(now, row.zone, options.format);
          put(row.gap, there.gap);
          put(row.time, there.time);
        }
      };
      const timer = setInterval(show, 1000);
      document.addEventListener('visibilitychange', show); // at once when uncovered
      return {
        content: [h('div.clock', {}, h('div', {}, time, half), date), places],
        update(_data, next) {
          options = next;
          date.hidden = !next.date;
          const wanted = JSON.stringify(next.zones);
          if (wanted !== shown) {
            shown = wanted;
            rows = next.zones.map(({ zone }) => ({ zone, gap: h('span.gap'), time: h('span.zone-time') }));
            places.replaceChildren(...rows.map((r, i) => h('li', {}, h('span.zone-name', {}, next.zones[i].name), r.gap, r.time)));
            places.hidden = !rows.length;
          }
          show();
        },
        destroy() { clearInterval(timer); document.removeEventListener('visibilitychange', show); }
      };
    }
  };
  if (typeof module === 'object') module.exports = card; else registerCard(card);
}
