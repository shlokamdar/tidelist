// The widget's page: passes what the main process sends on to the cards.
{
  const api = window.widget;
  const board = createBoard(document.getElementById('app'), { api, onSize: (width, height) => api.size(width, height) });
  let view = null;
  let playing = null; // song details stay in this variable and on screen

  const show = () => { if (view) board.render({ ...view, data: { ...view.data, playing } }); };
  api.onState((next) => { view = next; show(); });
  api.onMedia((next) => { playing = next; show(); });

  window.addEventListener('contextmenu', (e) => { e.preventDefault(); api.menu(); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());
  window.addEventListener('online', () => api.refresh());
  api.ready();
}
