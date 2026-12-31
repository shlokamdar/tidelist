{
  // Line drawings in a box from -36 to 36.
  const PETS = {
    whale: {
      lines: ['M-30 6C-30 -9 -16 -16 -2 -14C10 -12 14 0 23 -4C20 -10 21 -16 25 -20C27 -16 30 -14 35 -14C34 -8 30 -4 26 -3C27 10 12 20 -6 20C-20 20 -30 16 -30 6Z', 'M-29 9C-20 13 -9 12 -1 7', 'M2 13C4 17 9 18 13 16', 'M-10 -19C-10 -25 -14 -28 -18 -26M-10 -19C-10 -25 -6 -28 -2 -26'],
      eyes: [[-18, 1]]
    },
    octopus: {
      lines: ['M-17 6C-23 -14 -14 -28 0 -28C14 -28 23 -14 17 6', 'M-17 6C-18 14 -24 17 -29 12M-11 9C-10 20 -15 26 -21 23M-4 10C-3 20 -4 26 -8 29M4 10C3 20 4 26 8 29M11 9C10 20 15 26 21 23M17 6C18 14 24 17 29 12', 'M-4 1C-2 4 2 4 4 1'],
      eyes: [[-8, -6], [8, -6]]
    },
    cat: {
      lines: ['M-21 -6L-20 -27L-8 -18C-3 -20 3 -20 8 -18L20 -27L21 -6C25 9 15 22 0 22C-15 22 -25 9 -21 -6Z', 'M0 8C0 13 -6 14 -8 10M0 8C0 13 6 14 8 10M-2.500 5.500L0 8L2.500 5.500', 'M-19 5L-32 2M-19 10L-31 12M19 5L32 2M19 10L31 12'],
      eyes: [[-9, -2], [9, -2]]
    }
  };

  function untilText(at, now) {
    const minutes = Math.max(1, Math.ceil((at - now) / 60000));
    if (minutes < 60) return `in ${minutes} min`;
    return `in ${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
  }

  const card = {
    id: 'pet', name: 'Pet', on: false, service: 'pet', hideTitle: true, untilText,
    options: {
      pet: { label: 'Your pet', choices: [['whale', 'Whale'], ['octopus', 'Octopus'], ['cat', 'Cat']], value: 'whale' },
      reminders: { label: 'Reminders', reminders: 5, value: [{ text: 'Look away from the screen', every: 30 }, { text: 'Drink water', every: 60 }] },
      message: { label: 'Show a Windows message too, in case the cards are covered', toggle: true, value: true }
    },
    // When to remind is worked out in src/reminders.js; this only shows it.
    create({ h, svg, api }) {
      const body = svg('g');
      const drawing = svg('svg', { class: 'art', viewBox: '-36 -36 72 72' }, body);
      const animal = h('button#pet-animal', { type: 'button', 'aria-label': 'Your pet', onclick: () => move('hop') }, drawing);
      const first = h('div#pet-first');
      const second = h('div.line.quiet#pet-second');
      const third = h('div.line.quiet#pet-third');
      const answer = h('div.pet-buttons', { hidden: true },
        h('button#pet-done', { type: 'button', onclick: () => api.pet('done') }, 'Done'),
        h('button.link#pet-later', { type: 'button', onclick: () => api.pet('later') }, 'In 5 min'));
      const box = h('div.details', { role: 'status' }, first, second, third, answer);
      let last = null;
      let kind = null;
      let shown = null;

      // Short movements now and then, so the card costs nothing in between.
      function move(name) {
        animal.classList.remove('hop', 'call', 'blink');
        void animal.offsetWidth; // start again from the beginning
        animal.classList.add(name);
      }
      animal.addEventListener('animationend', (e) => { if (e.target === animal || animal.classList.contains('blink')) animal.classList.remove('hop', 'call', 'blink'); });

      const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };
      function show() {
        if (!last) return;
        const { now, next } = last;
        first.classList.toggle('line', !now);
        put(first, now || (next ? 'Next reminder' : 'No reminders yet'));
        put(second, next ? next.text : 'Add some in Open Tidelist, Cards.');
        put(third, next ? untilText(next.at, Date.now()) : '');
        second.hidden = third.hidden = !!now;
        answer.hidden = !now;
      }
      let beats = 0;
      const timer = setInterval(() => {
        show();
        beats++;
        if (last?.now ? beats % 4 === 0 : beats % 3 === 0) move(last?.now ? 'call' : beats % 9 === 0 ? 'hop' : 'blink');
      }, 5000);
      document.addEventListener('visibilitychange', show);

      return {
        content: [h('div.media', {}, animal, box)],
        update({ pet }, options) {
          if (options.pet !== kind) {
            kind = options.pet;
            const { lines, eyes } = PETS[kind];
            body.replaceChildren(...lines.map((d) => svg('path', { d })), svg('g', { class: 'eyes' }, ...eyes.map(([cx, cy]) => svg('circle', { cx, cy, r: 2 }))));
          }
          if (!pet) return;
          last = pet;
          show();
          if (pet.now && pet.now !== shown) move('call');
          shown = pet.now;
        },
        destroy() { clearInterval(timer); document.removeEventListener('visibilitychange', show); }
      };
    }
  };
  if (typeof module === 'object') module.exports = card; else registerCard(card);
}
