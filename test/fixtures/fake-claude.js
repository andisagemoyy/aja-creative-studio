#!/usr/bin/env node
// CLI Claude PALSU khusus pengujian. Meniru format `claude -p --output-format json`.
// Menghasilkan konten deterministik; BUKAN keluaran Claude sungguhan.
const fs = require('fs');
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('0.0.0 (fake-claude for tests)'); process.exit(0); }
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const mode = process.env.FAKE_CLAUDE_MODE || 'ok';
  const counter = process.env.FAKE_CLAUDE_COUNTER;
  if (counter) fs.appendFileSync(counter, 'x');
  if (mode === 'quota') { process.stdout.write(JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'Claude usage limit reached. Your limit will reset at 5pm.' })); process.exit(1); }
  const sys = args[args.indexOf('--system-prompt') + 1] || '';
  let structured;
  if (/ALEX/.test(sys)) {
    structured = { target: 5, composition: { laki_laki: 3, motivasi: 2 }, creative_direction: 'Fokus pada laki-laki yang kehilangan arah hidup.', excluded_categories: ['horor'], summary: 'Lima video: tiga kehidupan laki-laki, dua motivasi. Tanpa horor.' };
  } else if (/Balas \{"ok": true\}/.test(input)) {
    structured = { ok: true };
  } else {
    const slots = [...input.matchAll(/^(\d+)\. kategori="([a-z_]+)"/gm)].map((m) => ({ n: Number(m[1]), c: m[2] }));
    const run = Date.now().toString(36);
    structured = { videos: slots.map((s) => {
      const bad = mode === 'bad-first' && s.n === 1 && !fs.existsSync(process.env.FAKE_CLAUDE_COUNTER + '.retried');
      if (bad && process.env.FAKE_CLAUDE_COUNTER) fs.writeFileSync(process.env.FAKE_CLAUDE_COUNTER + '.retried', '1');
      const para = (k) => `Paragraf ${k} cerita nomor ${s.n} tentang ${s.c}. Ia berjalan pulang di bawah hujan, mengingat semua janji yang pernah ia ucapkan pada dirinya sendiri dan pada orang yang ia sayangi.`;
      return {
        slot: s.n, category: s.c, theme: `Tema uji ${s.c} ${s.n}`, title: `Judul Uji ${s.c} ${s.n} ${run}`, audience: 'Dewasa muda 18-30',
        narration: bad ? '[Adegan 1] terlalu pendek' : [1, 2, 3, 4].map(para).join('\n\n'),
        visual_description: 'Kota malam berhujan, lampu jalan kuning, palet biru tua.', character_direction: 'Pemuda berjaket abu-abu berjalan pelan, menunduk.',
        target_duration_sec: 45, caption: 'Kadang pulang adalah perjalanan paling jauh.', hashtags: ['#galau', 'cerita', '#animasi', '#fyp'], style: 'soft', music: 'auto',
      };
    }) };
  }
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: structured, total_cost_usd: 0.0123, usage: { input_tokens: 1200, output_tokens: 3400 } }));
});
