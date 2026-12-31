// Shows the chosen cards, in order and in the chosen look, and makes them fit.
// The widget and the live preview in the settings window both use this.
// Text only ever goes in as text, never as HTML.
const CARDS = new Map();
function registerCard(card) { CARDS.set(card.id, card); }

// h('button.link#id', { onclick }, 'Text', child, ...)
function h(what, props = {}, ...children) {
  const [, tag, rest] = /^(\w+)(.*)$/.exec(what);
  const node = document.createElement(tag);
  for (const [part, kind, name] of rest.matchAll(/([.#])([\w-]+)/g)) if (part && kind === '.') node.classList.add(name); else node.id = name;
  for (const [name, value] of Object.entries(props)) {
    if (name in node && !name.includes('-')) node[name] = value; else node.setAttribute(name, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

// onScreen: false for the preview, which is scaled down as a whole.
function createBoard(root, { api, onSize = () => {}, onScreen = true }) {
  const WIDTH = 372;
  const SIDE_GAP = 24;
  const TEXT = { small: 0.875, medium: 1, large: 1.15 };
  const live = new Map(); // id -> what the card made
  let view = null;
  let queued = false;

  const ui = {
    h, svg, api,
    today: () => view.data.today,
    flipped: () => view.data.tasks?.flipped || [],
    layout() { if (!queued) { queued = true; queueMicrotask(() => { queued = false; layout(); }); } },
    messageRow: (text) => h('li.row.quiet', {}, h('span.name', {}, text)),
    loadingRow(width) { const bar = h('div.bar'); bar.style.width = `${width}px`; return h('li.row', {}, bar); },
    // Replaces a list's rows but keeps the scroll position and keyboard focus.
    fill(list, rows) {
      const key = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;
      const top = list.scrollTop;
      list.replaceChildren(...rows);
      list.scrollTop = top;
      if (key) [...list.querySelectorAll('[data-key]')].find((n) => n.dataset.key === key)?.focus();
    },
    savedTime(ms) {
      const d = new Date(ms);
      const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
      return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${time}`;
    }
  };

  function make(card) {
    const made = card.create(ui);
    const heading = h('h1', { id: `${card.id}-title` });
    const header = h('header', {}, heading, made.aside);
    const body = h('div.body', {}, header, ...made.content);
    const el = h(`section.card#${card.id}`, { 'aria-label': card.name }, body);
    return { ...made, el, heading };
  }

  function style(el, look, settings) {
    const c = window.colour.palette(settings.colour || look.colour, look.textColour, look.transparency);
    for (const name of ['card', 'text', 'muted', 'line', 'accent', 'coral', 'onAccent', 'alpha']) el.style.setProperty(`--${name}`, c[name]);
    el.style.setProperty('--outline', c.outline || 'transparent');
    el.style.setProperty('--corners', `${look.corners}px`);
    el.style.colorScheme = c.text.startsWith('#F') || c.text.startsWith('#E') ? 'dark' : 'light';
    el.classList.toggle('outlined', !!c.outline);
    el.classList.toggle('compact', settings.compact);
    el.classList.toggle('untitled', settings.hideTitle);
  }

  function render(next) {
    view = next;
    const wanted = view.cards.filter((c) => c.on && CARDS.has(c.id));
    for (const [id, made] of live) {
      if (!wanted.some((c) => c.id === id)) { made.destroy?.(); made.el.remove(); live.delete(id); }
    }
    let before = null;
    for (const settings of wanted) {
      const card = CARDS.get(settings.id);
      if (!live.has(card.id)) live.set(card.id, make(card));
      const made = live.get(card.id);
      made.settings = settings;
      made.heading.textContent = settings.title || card.name;
      style(made.el, view.look, settings);
      made.el.hidden = made.update(view.data, settings.options) === false;
      // Move a card only when the order really changed, so typing is not interrupted.
      const place = before ? before.nextSibling : root.firstChild;
      if (place !== made.el) root.insertBefore(made.el, place);
      before = made.el;
    }
    layout();
  }

  // Shares out `room` between lists, taking from the longest first.
  function share(cards, room) {
    const wants = cards.map((c) => c.want);
    if (wants.reduce((a, b) => a + b, 0) <= room) return wants;
    let [low, high] = [0, Math.max(...wants)];
    const at = (level) => cards.map((c) => Math.min(c.want, Math.max(c.least, level)));
    for (let i = 0; i < 20; i++) {
      const middle = (low + high) / 2;
      if (at(middle).reduce((a, b) => a + b, 0) > room) high = middle; else low = middle;
    }
    return at(low);
  }

  // The height of the first `count` rows, with whatever belongs under them.
  function heightOf(list, count) {
    let sum = 0;
    for (const row of list.children) {
      if (!row.matches('.sub, .editor') && count-- === 0) break;
      sum += row.offsetHeight;
    }
    return sum;
  }

  // Never cuts a row in half, so a shortened list still looks tidy.
  function wholeRows(c, height) {
    if (!c.rows || height >= c.want || c.editor) return height;
    let sum = 0;
    for (const row of c.scroller.children) {
      if (sum && sum + row.offsetHeight > height + 1) break;
      sum += row.offsetHeight;
    }
    return Math.min(sum, c.want);
  }

  function arrange(cards, columns, gap, maxHeight, leastRows) {
    const stacks = Array.from({ length: columns }, () => ({ cards: [], height: 0 }));
    for (const c of cards) {
      c.least = Math.min(c.want, Math.max(c.row * leastRows, c.editor)); // keep an open task usable
      const stack = stacks.reduce((a, b) => (b.height < a.height ? b : a)); // the shorter column
      stack.cards.push(c);
      stack.height += c.fixed + c.want + gap;
    }
    let height = 0;
    for (const stack of stacks) {
      const fixed = stack.cards.reduce((sum, c) => sum + c.fixed, 0) + gap * Math.max(0, stack.cards.length - 1);
      const heights = share(stack.cards, maxHeight - fixed);
      stack.cards.forEach((c, i) => { c.list = wholeRows(c, heights[i]); });
      height = Math.max(height, fixed + heights.reduce((a, b) => a + b, 0));
    }
    return { stacks: stacks.filter((s) => s.cards.length), gap, height };
  }

  function layout() {
    if (!view) return;
    const zoom = TEXT[view.look.text];
    const width = WIDTH / zoom; // bigger text, same card width
    const [maxWidth, maxHeight] = [view.maxWidth / zoom, view.maxHeight / zoom];
    const cards = [...live.values()].filter((c) => !c.el.hidden)
      .sort((a, b) => view.cards.indexOf(a.settings) - view.cards.indexOf(b.settings));
    if (!cards.length) { onSize(0, 0); return; }

    root.style.zoom = 1;
    for (const c of cards) {
      c.el.style.width = `${width}px`;
      const list = c.scroller;
      c.row = c.settings.compact ? 38 : 48;
      if (!list) { c.fixed = c.el.offsetHeight; c.want = c.editor = 0; continue; }
      c.top = list.scrollTop;
      list.style.maxHeight = 'none';
      const natural = list.offsetHeight;
      const limit = c.rows ? heightOf(list, c.rows(c.settings.options)) : natural;
      c.natural = natural;
      c.editor = list.querySelector('.editor')?.offsetHeight || 0;
      c.want = Math.min(natural, limit);
      c.fixed = c.el.offsetHeight - natural;
    }

    // Try the chosen layout first, then tighter ones, then more columns.
    const most = Math.max(1, Math.min(cards.length, Math.floor((maxWidth + SIDE_GAP + 0.5) / (width + SIDE_GAP))));
    const chosen = Math.min(view.look.columns, most);
    const tries = [[chosen, chosen > 1 ? SIDE_GAP : 50, 3], [chosen, 24, 2]];
    for (let n = Math.max(2, chosen); n <= most; n++) tries.push([n, 24, 2], [n, 12, 1]);
    tries.push([chosen, 12, 1]);
    let plan = null;
    for (const [columns, gap, rows] of tries) {
      const candidate = arrange(cards, columns, gap, maxHeight, rows);
      if (!plan || candidate.height < plan.height) plan = candidate;
      if (candidate.height <= maxHeight + 0.5) { plan = candidate; break; }
    }
    if (plan.height > maxHeight + 0.5) plan = arrange(cards, plan.stacks.length, plan.gap, maxHeight, 1);

    let bottom = 0;
    plan.stacks.forEach((stack, column) => {
      let y = 0;
      for (const c of stack.cards) {
        if (c.scroller) {
          c.scroller.style.maxHeight = `${c.list}px`;
          c.el.classList.toggle('cut', c.natural > c.list + 1);
          c.scroller.scrollTop = c.top;
        }
        c.el.style.left = `${column * (width + SIDE_GAP)}px`;
        c.el.style.top = `${y}px`;
        y += c.el.offsetHeight + plan.gap;
      }
      bottom = Math.max(bottom, y - plan.gap);
    });
    const across = plan.stacks.length * (width + SIDE_GAP) - SIDE_GAP;
    // Last resort on very small screens: make everything a little smaller.
    const shrink = Math.min(1, maxHeight / bottom, maxWidth / across);
    root.style.width = `${across}px`;
    root.style.height = `${bottom}px`;
    root.style.zoom = zoom * shrink;
    // Zoomed text can come out a pixel or two taller than measured, so go by what is drawn.
    const top = root.getBoundingClientRect().top;
    const drawn = Math.max(...cards.map((c) => c.el.getBoundingClientRect().bottom - top));
    onSize(across * zoom * shrink, onScreen ? Math.max(bottom * zoom * shrink, drawn) : bottom * zoom * shrink);
  }

  return { render, layout };
}
