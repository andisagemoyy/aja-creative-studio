'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// Hanya kanal yang terdaftar yang bisa dipanggil renderer. Tidak ada akses Node/shell langsung.
const INVOKE = [
  'app:info', 'state:get', 'settings:get', 'settings:set', 'production:start', 'production:continue', 'production:pause',
  'production:stop', 'production:retry', 'meeting:run', 'meeting:apply', 'meeting:list', 'library:list', 'library:delete',
  'library:openFolder', 'library:export', 'library:copy', 'library:media', 'ai:usage', 'activity:list', 'employee:detail',
  'setup:check', 'setup:openEngine', 'setup:checkVoice', 'setup:chooseFolder', 'setup:openFolderRoot', 'secret:set', 'secret:status',
  'setup:testAi', 'setup:complete',
];
const EVENTS = ['status', 'employees', 'activity', 'notify', 'resources'];

contextBridge.exposeInMainWorld('aja', {
  invoke: (channel, payload) => {
    if (!INVOKE.includes(channel)) return Promise.reject(new Error('Kanal tidak diizinkan: ' + channel));
    return ipcRenderer.invoke(channel, payload);
  },
  on: (event, cb) => {
    if (!EVENTS.includes(event)) return () => {};
    const h = (_e, data) => cb(data);
    ipcRenderer.on('evt:' + event, h);
    return () => ipcRenderer.removeListener('evt:' + event, h);
  },
});
