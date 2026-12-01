'use strict';
const { EventEmitter } = require('events');
const { EMPLOYEES } = require('../core/constants');

/**
 * Status karyawan virtual. Hanya diubah oleh orchestrator ketika ada proses NYATA yang berjalan.
 * Kantor 2D di renderer membaca status ini; tidak ada animasi "bekerja" tanpa proses nyata.
 */
class EmployeeBoard extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    this.state = {};
    for (const e of EMPLOYEES) this.state[e.id] = { ...e, status: 'standby', task: 'Standby', progress: null, videoId: null, since: Date.now(), lastResult: null };
  }
  set(id, { status, task, progress = null, videoId = null, log = true, level = 'info', result } = {}) {
    const cur = this.state[id];
    if (!cur) return;
    Object.assign(cur, { status: status || cur.status, task: task || cur.task, progress, videoId, since: Date.now() });
    if (result !== undefined) cur.lastResult = result;
    if (log && task) this.store.logActivity(id, task, { videoId, level });
    this.emit('change', this.snapshot());
  }
  progress(id, progress, task) {
    const cur = this.state[id]; if (!cur) return;
    cur.progress = progress; if (task) cur.task = task;
    this.emit('change', this.snapshot());
  }
  standby(id, task = 'Standby') { this.set(id, { status: 'standby', task, log: false }); }
  allStandby() { for (const id of Object.keys(this.state)) this.state[id] = { ...this.state[id], status: 'standby', task: 'Standby', progress: null, videoId: null, since: Date.now() }; this.emit('change', this.snapshot()); }
  snapshot() { return Object.values(this.state).map((e) => ({ ...e })); }
}

module.exports = { EmployeeBoard };
