'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

/**
 * Menemukan Claude Code CLI tanpa memakai shell (agar argumen tidak diinterpretasi shell).
 * Urutan: AJA_CLAUDE_CMD -> installer native resmi (~/.local/bin/claude[.exe]) -> PATH (.exe) ->
 * instalasi npm (claude.cmd) dijalankan lewat Node bawaan Electron (ELECTRON_RUN_AS_NODE).
 * Mengembalikan { cmd, prefixArgs, env } atau null.
 */
function resolveClaudeCommand({ platform = process.platform, env = process.env, execPath = process.execPath } = {}) {
  if (env.AJA_CLAUDE_CMD) return { cmd: env.AJA_CLAUDE_CMD, prefixArgs: [], env: {} };
  const exe = platform === 'win32' ? 'claude.exe' : 'claude';
  const candidates = [path.join(os.homedir(), '.local', 'bin', exe)];
  if (platform === 'win32' && env.LOCALAPPDATA) candidates.push(path.join(env.LOCALAPPDATA, 'Programs', 'claude', exe));
  for (const dir of String(env.PATH || env.Path || '').split(path.delimiter)) if (dir) candidates.push(path.join(dir, exe));
  for (const c of candidates) if (isFile(c)) return { cmd: c, prefixArgs: [], env: {} };
  if (platform === 'win32') {
    const npmRoots = [env.APPDATA && path.join(env.APPDATA, 'npm')];
    for (const dir of String(env.PATH || env.Path || '').split(path.delimiter)) npmRoots.push(dir);
    for (const root of npmRoots.filter(Boolean)) {
      const cli = path.join(root, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
      if (isFile(cli)) return { cmd: execPath, prefixArgs: [cli], env: { ELECTRON_RUN_AS_NODE: '1' } };
    }
  }
  return null;
}

function isFile(p) { try { return fs.statSync(p).isFile(); } catch (_) { return false; } }

module.exports = { resolveClaudeCommand };
