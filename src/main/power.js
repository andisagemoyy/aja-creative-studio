'use strict';
// Mencegah Windows sleep selama produksi aktif; dilepas otomatis ketika produksi selesai/berhenti.
class PowerGuard {
  constructor(powerSaveBlocker, getSettings, logger) { this.psb = powerSaveBlocker; this.getSettings = getSettings; this.logger = logger; this.id = null; }
  acquire() {
    if (!this.getSettings().preventSleep || this.id != null) return;
    this.id = this.psb.start('prevent-app-suspension');
    this.logger.info('power', 'Mode sleep Windows dicegah selama produksi.');
  }
  release() {
    if (this.id == null) return;
    if (this.psb.isStarted(this.id)) this.psb.stop(this.id);
    this.id = null;
    this.logger.info('power', 'Pengaturan daya dikembalikan normal.');
  }
  active() { return this.id != null && this.psb.isStarted(this.id); }
}
module.exports = { PowerGuard };
