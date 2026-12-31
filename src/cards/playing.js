{
  const PLAY = 'M8 5.5v13l10.5-6.5z';
  const PAUSE = 'M8.5 6v12M15.5 6v12';
  const SIZE = 144;
  const card = {
    id: 'playing', name: 'Now playing', on: false, service: 'playing', hideTitle: true,
    options: {
      art: { label: 'Album art', toggle: true, value: true },
      buttons: { label: 'Buttons', toggle: true, value: true },
      hideIdle: { label: 'Hide the card when nothing plays', toggle: true, value: false }
    },
    create({ h, svg, api }) {
      const canvas = h('canvas#art', { width: SIZE, height: SIZE, hidden: true });
      const note = svg('svg', { id: 'no-art', viewBox: '0 0 72 72', 'aria-hidden': 'true' },
        svg('path', { d: 'M29 47V24l18-4v23M29 30l18-4' }), svg('circle', { cx: 24.5, cy: 47, r: 4.5 }), svg('circle', { cx: 42.5, cy: 43, r: 4.5 }));
      const art = h('div.art', {}, canvas, note);
      const title = h('div.line#song-title');
      const artist = h('div.line.quiet#song-artist');
      const icon = svg('path');
      const control = (id, label, path) => h(`button#${id}`, { type: 'button', 'aria-label': label, onclick: () => api.press(id) }, svg('svg', { viewBox: '0 0 24 24' }, path));
      const buttons = {
        prev: control('prev', 'Previous', svg('path', { d: 'M18 6v12l-9-6zM6.5 6v12' })),
        toggle: control('toggle', 'Play', icon),
        next: control('next', 'Next', svg('path', { d: 'M6 6v12l9-6zM17.5 6v12' }))
      };
      const controls = h('div.controls', {}, ...Object.values(buttons));
      let shownArt = null;

      function showNote(on) { canvas.hidden = on; note.toggleAttribute('hidden', !on); }

      async function drawArt(song) {
        if (song.artId === shownArt) return;
        shownArt = song.artId;
        // Decoded here, inside the sandbox, so the page needs no image permission.
        const picture = song.art ? await createImageBitmap(new Blob([song.art])).catch(() => null) : null;
        if (shownArt !== song.artId) return; // the song changed meanwhile
        canvas.width = SIZE; // wipes the old picture
        if (picture) {
          const side = Math.min(picture.width, picture.height); // centre crop to a square
          canvas.getContext('2d').drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
          picture.close();
        }
        showNote(!picture);
      }

      return {
        content: [h('div.media', {}, art, h('div.details', {}, title, artist, controls))],
        update({ playing }, options) {
          const song = playing?.song || null;
          art.hidden = !options.art;
          controls.hidden = !options.buttons;
          title.textContent = title.title = song ? song.title : 'Nothing playing';
          artist.textContent = artist.title = song ? song.artist : '';
          for (const [id, b] of Object.entries(buttons)) b.disabled = !song?.[id];
          icon.setAttribute('d', song?.playing ? PAUSE : PLAY);
          buttons.toggle.setAttribute('aria-label', song?.playing ? 'Pause' : 'Play');
          if (song) drawArt(song);
          else { shownArt = null; canvas.width = SIZE; showNote(true); }
          return !!song || !options.hideIdle; // false hides the card
        }
      };
    }
  };
  if (typeof module === 'object') module.exports = card; else registerCard(card);
}
