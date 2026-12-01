'use strict';
// Demo Electron sungguhan terhadap MOCK mesin + CLI Claude PALSU. Jalankan: xvfb-run node test/electron-demo.js <outDir>
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { Store } = require('../src/core/db');
const { mergeSettings } = require('../src/core/settings');
const { startMockServer } = require('./helpers');
(async () => {
  const out = path.resolve(process.argv[2] || 'demo-shots');
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
  const ud = path.join(out, 'userdata');
  const mock = await startMockServer();
  const st = new Store(path.join(ud, 'aja-studio.db'));
  st.setSetting('settings', mergeSettings({ outputDir: path.join(out, 'AJA Creative Studio'), engineUrl: mock.url + '?voice=1', browserMode: 'background', browserChannel: 'chrome', target: Number(process.env.DEMO_TARGET || 2), composition: { galau: 1, motivasi: 1 }, firstRunDone: true, minFreeDiskMb: 10 }));
  st.close();
  const electron = path.join(__dirname, '..', 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
  const p = spawn(electron, [path.join(__dirname, '..'), '--no-sandbox'], { env: { ...process.env, AJA_USER_DATA: ud, AJA_SMOKE_SHOTS_DIR: out, AJA_CLAUDE_CMD: path.join(__dirname, 'fixtures', 'fake-claude.js'), }, stdio: 'inherit' });
  p.on('close', (code) => { mock.server.close(); console.log('electron exit', code, fs.readdirSync(out).filter((f) => f.endsWith('.png')).length, 'screenshots'); process.exit(code || 0); });
})();
