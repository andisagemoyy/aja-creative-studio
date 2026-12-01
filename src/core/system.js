'use strict';
const fs = require('fs');
const os = require('os');
const dns = require('dns');

function freeDiskMb(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const s = fs.statfsSync(dir);
    return Math.floor((s.bavail * s.bsize) / 1048576);
  } catch (_) { return null; }
}

let lastCpu = null;
function cpuPercent() {
  const cpus = os.cpus();
  const t = cpus.reduce((a, c) => { const tot = Object.values(c.times).reduce((x, y) => x + y, 0); a.total += tot; a.idle += c.times.idle; return a; }, { total: 0, idle: 0 });
  let pct = null;
  if (lastCpu) { const dt = t.total - lastCpu.total, di = t.idle - lastCpu.idle; pct = dt > 0 ? Math.round((1 - di / dt) * 100) : 0; }
  lastCpu = t;
  return pct;
}

function resources(outputDir) {
  const total = os.totalmem(), free = os.freemem();
  return {
    cpu: cpuPercent(),
    memUsedPct: Math.round((1 - free / total) * 100),
    memTotalGb: +(total / 1073741824).toFixed(1),
    appMemMb: Math.round(process.memoryUsage().rss / 1048576),
    diskFreeMb: freeDiskMb(outputDir),
  };
}

function checkInternet(host = 'ai-animation-engine-studio.netlify.app', timeoutMs = 6000) {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), timeoutMs);
    dns.lookup(host, (err) => { clearTimeout(t); resolve(!err); });
  });
}

module.exports = { freeDiskMb, resources, checkInternet };
