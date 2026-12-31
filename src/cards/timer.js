{
  const R = 32;
  const ROUND = 2 * Math.PI * R;
  const card = {
    id: 'timer', name: 'Focus timer', on: false, service: 'timer', hideTitle: true,
    options: {
      work: { label: 'Focus for', choices: [[15, '15 min'], [25, '25 min'], [50, '50 min']], value: 25 },
      rest: { label: 'Break for', choices: [[5, '5 min'], [10, '10 min']], value: 5 }
    },
    // The countdown itself runs in src/timer.js; this only shows it.
    create({ h, svg, api }) {
      const ring = svg('circle', { id: 'timer-ring', r: R, transform: 'rotate(-90)', 'stroke-dasharray': ROUND });
      const drawing = svg('svg', { class: 'art', viewBox: '-36 -36 72 72', 'aria-hidden': 'true' }, svg('circle', { class: 'dark', r: R }), ring);
      const time = h('div#timer-time', { role: 'timer' });
      const phase = h('div.line.quiet#timer-phase');
      const shape = svg('path');
      const button = (id, label, path, command) => h(`button#${id}`, { type: 'button', 'aria-label': label, title: label, onclick: () => api.timer(command) },
        svg('svg', { viewBox: '0 0 22 22' }, path));
      const toggle = button('timer-toggle', 'Start', shape, 'toggle');
      const reset = button('timer-reset', 'Reset', svg('path', { d: 'M5 11a6 6 0 1 0 2-4.5M7 3v3.8h3.8' }), 'reset');
      let last = null;

      function show() {
        if (!last) return;
        const left = last.running ? Math.max(0, last.endsAt - Date.now()) : last.left;
        const seconds = Math.ceil(left / 1000);
        time.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
        ring.setAttribute('stroke-dashoffset', (ROUND * (1 - left / last.total)).toFixed(2));
      }
      const tick = setInterval(() => { if (last?.running) show(); }, 250);
      document.addEventListener('visibilitychange', show);
      return {
        content: [h('div.media', {}, drawing, h('div.details', {}, time, phase), h('div.controls', {}, toggle, reset))],
        update({ timer }) {
          if (!timer) return;
          last = timer;
          const label = timer.running ? 'Pause' : 'Start';
          toggle.title = label;
          toggle.setAttribute('aria-label', label);
          shape.setAttribute('d', timer.running ? 'M8 5v12M14 5v12' : 'M7.5 5l9 6-9 6z');
          reset.disabled = !timer.started;
          phase.textContent = `${timer.phase === 'work' ? 'Focus' : 'Break'}${timer.started && !timer.running ? ', paused' : ''}`;
          show();
        },
        destroy() { clearInterval(tick); document.removeEventListener('visibilitychange', show); }
      };
    }
  };
  if (typeof module === 'object') module.exports = card; else registerCard(card);
}
