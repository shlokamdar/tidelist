// The only bridge between the page and the main process. There is no way to
// read the Notion key back through it.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('widget', {
  onState: (fn) => { ipcRenderer.on('state', (_e, state) => fn(state)); },
  onMedia: (fn) => { ipcRenderer.on('media', (_e, media) => fn(media)); },
  press: (command) => ipcRenderer.send('press', command),
  ready: () => ipcRenderer.send('ready'),
  height: (px) => ipcRenderer.send('height', px),
  connect: (key, link) => ipcRenderer.invoke('connect', key, link),
  cancelSetup: () => ipcRenderer.send('cancel-setup'),
  changeKey: () => ipcRenderer.send('change-key'),
  openList: () => ipcRenderer.send('open-list'),
  openKeyPage: () => ipcRenderer.send('open-key-page'),
  refresh: () => ipcRenderer.send('refresh'),
  menu: () => ipcRenderer.send('menu'),
  addTask: (title) => ipcRenderer.invoke('add-task', title),
  addDeadline: (title, date) => ipcRenderer.invoke('add-deadline', title, date),
  tick: (id) => ipcRenderer.invoke('tick', id),
  undo: (id) => ipcRenderer.invoke('undo', id)
});
