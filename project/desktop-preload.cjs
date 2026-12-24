const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('odigoDesktop', {
    getVersion: () => ipcRenderer.invoke('odigo:installed-version'),
});
