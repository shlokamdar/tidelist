{
  const R = 32;
  const card = {
    id: 'moon', name: 'Moon', on: true, service: 'moon', hideTitle: true,
    options: {
      detail: { label: 'Show', choices: [['details', 'With details'], ['moon', 'Moon only']], value: 'details' },
      view: { label: 'Seen from', choices: [['north', 'Northern half of the world'], ['south', 'Southern half']], value: 'north' }
    },
    create({ h, svg }) {
      const lit = svg('path', { id: 'lit' });
      const clip = svg('path');
      const face = svg('g', {},
        svg('circle', { class: 'dark', r: R }),
        svg('clipPath', { id: 'lit-area' }, clip),
        svg('g', { class: 'craters', 'clip-path': 'url(#lit-area)' },
          ...[[-14, -12, 6], [-19, 9, 3.5], [-7, 17, 5], [12, -16, 4], [17, 6, 6.5], [4, 1, 3]].map(([cx, cy, r]) => svg('circle', { cx, cy, r }))),
        lit);
      const drawing = svg('svg', { class: 'art', viewBox: '-36 -36 72 72', role: 'img' }, face);
      const name = h('div.line#moon-name');
      const percent = h('div.line.quiet#moon-lit');
      const next = h('div.line.quiet#moon-next');
      const details = h('div.details', {}, name, percent, next);
      return {
        content: [h('div.media', {}, drawing, details)],
        update({ moon }, options) {
          if (!moon) return;
          // The bright edge is half the outline; the inner edge is half an ellipse.
          const side = moon.waxing ? 1 : 0; // right side bright while waxing, seen from the north
          const inner = moon.lit > 0.5 ? side : 1 - side;
          const shape = `M0 ${-R}A${R} ${R} 0 0 ${side} 0 ${R}A${(Math.abs(1 - 2 * moon.lit) * R).toFixed(2)} ${R} 0 0 ${inner} 0 ${-R}Z`;
          lit.setAttribute('d', shape);
          clip.setAttribute('d', shape);
          face.setAttribute('transform', options.view === 'south' ? 'rotate(180)' : '');
          drawing.setAttribute('aria-label', `${moon.name}, ${moon.percent}% lit`);
          name.textContent = moon.name;
          percent.textContent = `${moon.percent}% lit`;
          next.textContent = moon.next;
          details.hidden = options.detail === 'moon';
        }
      };
    }
  };
  if (typeof module === 'object') module.exports = card; else registerCard(card);
}
