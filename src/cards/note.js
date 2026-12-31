{
  const card = {
    id: 'note', name: 'Quick note', on: false, service: 'note',
    options: {
      size: { label: 'Text size', choices: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], value: 'medium' },
      nightly: { label: 'Clear the note every night', toggle: true, value: false }
    },
    create({ h, api }) {
      const area = h('textarea#note-text', { placeholder: 'Write something', 'aria-label': 'Quick note', maxLength: 20000, spellcheck: false });
      let version = null;
      area.oninput = () => api.saveNote(area.value);
      return {
        content: [area], scroller: area,
        update({ note }, options) {
          area.dataset.size = options.size;
          // Only a change made by the app itself (such as clearing) replaces what is typed.
          if (note && note.version !== version) { version = note.version; area.value = note.text; }
        }
      };
    }
  };
  if (typeof module === 'object') module.exports = card; else registerCard(card);
}
