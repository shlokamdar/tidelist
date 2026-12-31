// The only bridge between the page and the main process. There is no way to
// read the Notion key back through it.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('widget', {
  onState: (fn) => { ipcRenderer.on('state', (_e, state) => fn(state)); },
  onMedia: (fn) => { ipcRenderer.on('media', (_e, media) => fn(media)); },
  press: (command) => ipcRenderer.send('press', command),
  ready: () => ipcRenderer.send('ready'),
  size: (width, height) => ipcRenderer.send('size', width, height),
  saveNote: (text) => ipcRenderer.send('save-note', text),
  saveLook: (look) => ipcRenderer.send('save-look', look),
  saveCards: (cards) => ipcRenderer.send('save-cards', cards),
  connect: (key, link) => ipcRenderer.invoke('connect', key, link),
  openPanel: (tab) => ipcRenderer.send('open-panel', tab),
  dismissNotice: () => ipcRenderer.send('dismiss-notice'),
  onPanel: (fn) => { ipcRenderer.on('panel-state', (_e, state) => fn(state)); },
  onTab: (fn) => { ipcRenderer.on('panel-tab', (_e, tab) => fn(tab)); },
  panelReady: () => ipcRenderer.send('panel-ready'),
  useStorage: (kind) => ipcRenderer.invoke('use-storage', kind),
  copyAcross: () => ipcRenderer.invoke('copy-across'),
  exportTasks: () => ipcRenderer.invoke('export-tasks'),
  importTasks: () => ipcRenderer.invoke('import-tasks'),
  restoreBackup: (name) => ipcRenderer.invoke('restore-backup', name),
  finishSetup: (options) => ipcRenderer.invoke('finish-setup', options),
  openList: () => ipcRenderer.send('open-list'),
  openKeyPage: () => ipcRenderer.send('open-key-page'),
  refresh: () => ipcRenderer.send('refresh'),
  menu: () => ipcRenderer.send('menu'),
  addTask: (title) => ipcRenderer.invoke('add-task', title),
  addDeadline: (title, date) => ipcRenderer.invoke('add-deadline', title, date),
  tick: (id) => ipcRenderer.invoke('tick', id),
  editTask: (id, change) => ipcRenderer.invoke('edit-task', id, change),
  openSteps: (id) => ipcRenderer.invoke('open-steps', id),
  addStep: (id, title) => ipcRenderer.invoke('add-step', id, title),
  setStep: (id, stepId, done) => ipcRenderer.invoke('set-step', id, stepId, done),
  removeStep: (id, stepId) => ipcRenderer.invoke('remove-step', id, stepId),
  undo: (id) => ipcRenderer.invoke('undo', id)
});
