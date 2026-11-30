const { contextBridge, ipcRenderer } = require('electron');

async function invoke(action, ...args) {
  const result = await ipcRenderer.invoke('review:' + action, ...args);
  if (result.error) throw new Error(result.error);
  return result.value;
}

contextBridge.exposeInMainWorld('ugphoneDesktop', {
  account: () => invoke('account'),
  connect: token => invoke('connect', token),
  disconnect: () => invoke('disconnect'),
  start: (owner, url, limit) => invoke('start', owner, url, limit),
  run: (owner, id) => invoke('run', owner, id),
  comments: (owner, id) => invoke('comments', owner, id),
  copy: text => invoke('copy', text),
});
