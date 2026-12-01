'use strict';
/* global Office */
const api = window.aja;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (iso) => { try { return new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; } };
const fmtDate = (iso) => { try { return new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }); } catch (_) { return ''; } };

let INFO = null, SETTINGS = null, STATE = null, EMPS = [], CURRENT_PAGE = 'office', OPEN_EMP = null;

function toast(msg, ms = 3500) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms); }
function modal(html) { $('modalCard').innerHTML = html; $('modal').hidden = false; }
function closeModal() { $('modal').hidden = true; $('modalCard').innerHTML = ''; }
$('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
function confirmBox(title, body, okLabel = 'Lanjutkan') {
  return new Promise((resolve) => {
    modal(`<h2>${esc(title)}</h2><p>${esc(body)}</p><div class="controls"><button class="btn" id="cbNo">Batal</button><button class="btn primary" id="cbYes">${esc(okLabel)}</button></div>`);
    $('cbNo').onclick = () => { closeModal(); resolve(false); };
    $('cbYes').onclick = () => { closeModal(); resolve(true); };
  });
}

// ---------- navigasi ----------
function go(page) {
  CURRENT_PAGE = page;
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.page === page));
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('on', p.id === 'page-' + page));
  Office.setActive(page === 'office');
  if (page === 'library') loadLibrary();
  if (page === 'credit') loadCredit();
  if (page === 'logs') loadLogs();
  if (page === 'meeting') loadMeetings();
  if (page === 'settings') fillSettings();
  if (page === 'dashboard') fillProdSettings();
}
document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => go(b.dataset.page)));
document.querySelectorAll('[data-goto]').forEach((b) => (b.onclick = () => go(b.dataset.goto)));

// ---------- tombol produksi ----------
async function work() {
  if (STATE && STATE.running) return toast('Produksi sedang berjalan.');
  setWorkBusy(true);
  let r = await api.invoke('production:start', {});
  if (r && r.needsDecision) {
    const cont = await confirmBox('Ada sesi yang belum selesai', 'Lanjutkan sesi sebelumnya? Pilih Batal untuk memulai sesi baru (video yang sudah selesai tetap aman).', 'LANJUTKAN PRODUKSI');
    r = cont ? await api.invoke('production:continue', { sessionId: r.sessionId }) : await api.invoke('production:start', { forceNew: true });
  }
  if (!r || !r.ok) { toast((r && r.error) || 'Gagal memulai'); setWorkBusy(false); }
  else toast('Karyawan mulai bekerja.');
  refresh();
}
function setWorkBusy(b) { for (const id of ['workBtn', 'workBtnOffice']) { const el = $(id); el.disabled = b; el.classList.toggle('busy', b); el.textContent = b ? '⏳ SEDANG BEKERJA…' : '▶ KERJA SEKARANG'; } }
$('workBtn').onclick = work; $('workBtnOffice').onclick = work;
$('pauseBtn').onclick = async () => { const r = await api.invoke('production:pause'); toast(r.ok ? 'Jeda diminta: video yang sedang diproses diselesaikan dulu.' : r.error); };
$('stopBtn').onclick = async () => { if (!(await confirmBox('Hentikan produksi?', 'Proses saat ini dihentikan. Video yang terputus setelah dikirim ke mesin butuh konfirmasi sebelum diulang.', 'STOP'))) return; const r = await api.invoke('production:stop'); toast(r.ok ? 'Produksi dihentikan.' : r.error); };
$('continueBtn').onclick = async () => {
  const s = STATE && STATE.session;
  if (!s) return toast('Tidak ada sesi untuk dilanjutkan.');
  const r = await api.invoke('production:continue', { sessionId: s.id });
  toast(r.ok ? 'Produksi dilanjutkan.' : r.error);
};
$('retryBtn').onclick = async () => {
  let r = await api.invoke('production:retry', {});
  if (r.needsConfirmation) {
    const ok = await confirmBox('Konfirmasi penggunaan kuota', `${r.error}\n\nVideo: ${r.videos.map((v) => v.title).join(', ')}`, 'Ya, ulangi');
    if (!ok) return;
    r = await api.invoke('production:retry', { confirmPaid: true });
  }
  toast(r.ok ? `Mengulang ${r.count} video.` : r.error);
};
$('openOutBtn').onclick = () => api.invoke('setup:openFolderRoot');

// ---------- status & render ----------
async function refresh() {
  STATE = await api.invoke('state:get');
  EMPS = STATE.employees; Office.setEmployees(EMPS);
  renderStatus();
}
function renderStatus() {
  if (!STATE) return;
  setWorkBusy(STATE.running);
  const s = STATE.session, st = STATE.stats;
  const active = EMPS.filter((e) => e.status === 'working' || e.status === 'meeting').length;
  const vids = STATE.videos || [];
  const sessDone = vids.filter((v) => v.status === 'Completed').length, sessFail = vids.filter((v) => v.status === 'Failed').length;
  const queued = vids.filter((v) => ['Pending', 'Ready', 'Writing'].includes(v.status)).length;
  const cards = [
    ['Karyawan', EMPS.length], ['Aktif', active], ['Standby', EMPS.length - active], ['Target sesi', s ? s.target : SETTINGS.target],
    ['Selesai (sesi)', sessDone], ['Gagal (sesi)', sessFail], ['Antrean', queued], ['Total selesai', st.completed], ['Panggilan AI sesi', s ? s.ai_calls : 0],
  ];
  $('statCards').innerHTML = cards.map(([k, v]) => `<div class="card"><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('');
  $('hudStats').innerHTML = [['Aktif', active], ['Selesai', sessDone], ['Gagal', sessFail], ['Antrean', queued]].map(([k, v]) => `<div class="card"><b>${v}</b><span>${k}</span></div>`).join('');
  $('sessionLabel').textContent = s ? `Sesi #${s.id} · ${s.status}${STATE.running ? ' · berjalan' : ''}${STATE.power ? ' · sleep dicegah' : ''}` : 'Standby';
  $('pauseBtn').disabled = !STATE.running; $('stopBtn').disabled = !STATE.running;
  $('continueBtn').disabled = STATE.running || !s || !['paused', 'interrupted', 'quota_exhausted'].includes(s.status);
  $('retryBtn').disabled = STATE.running || !(st.failed + st.interrupted);
  $('queueList').innerHTML = vids.length ? vids.map((v) => `<div class="qi"><span class="muted">#${v.seq}</span><div class="t"><b>${esc(v.title || '(menunggu naskah)')}</b><span class="muted small">${esc(INFO.categories[v.category] || v.category)}${v.error ? ' · ' + esc(v.error) : ''}</span></div><span class="st ${esc(v.status)}">${esc(v.status)}</span></div>`).join('') : '<div class="muted">Belum ada sesi. Tekan KERJA SEKARANG.</div>';
  // banner resume
  const b = $('resumeBanner');
  if (!STATE.running && s && ['interrupted', 'paused', 'quota_exhausted'].includes(s.status)) {
    const unfinished = vids.filter((v) => !['Completed', 'Failed'].includes(v.status)).length;
    const conf = vids.filter((v) => v.needs_confirmation).length;
    b.hidden = false;
    b.innerHTML = `<span>⚠️ Sesi #${s.id} belum selesai (${esc(s.status)}): ${unfinished} video belum selesai${conf ? `, ${conf} perlu konfirmasi kuota` : ''}. ${esc(s.note || '')}</span><button class="btn primary" id="bannerContinue">LANJUTKAN PRODUKSI</button>`;
    $('bannerContinue').onclick = () => $('continueBtn').click();
  } else b.hidden = true;
  if (OPEN_EMP) showEmployee(OPEN_EMP, true);
}

function actRow(a) { const emp = EMPS.find((e) => e.id === a.employee); return `<div class="act ${esc(a.level || '')}"><span class="when">${fmtTime(a.created_at || a.at)}</span><span class="who" style="color:${emp ? emp.color : 'inherit'}">${esc((emp && emp.name) || a.employee)}</span><span>${esc(a.message)}</span></div>`; }
async function loadRecent() { const rows = await api.invoke('activity:list', { limit: 40 }); $('recentActivity').innerHTML = rows.map(actRow).join('') || '<div class="muted">Belum ada aktivitas.</div>'; }

// ---------- detail karyawan ----------
async function showEmployee(id, quiet) {
  OPEN_EMP = id;
  const d = await api.invoke('employee:detail', { id });
  if (!d.ok) return;
  const e = d.employee;
  const statusLabel = { working: 'Bekerja', meeting: 'Rapat (batch Claude)', standby: 'Standby', error: 'Kendala' }[e.status] || e.status;
  let ai = '';
  if (e.usesAI && d.aiUsage) {
    const tot = d.aiUsage.reduce((a, p) => ({ calls: a.calls + p.calls, i: a.i + p.input_tokens, o: a.o + p.output_tokens }), { calls: 0, i: 0, o: 0 });
    ai = `<p class="small">Konsumsi AI (seluruh tim kreatif, 1 batch bersama): ${tot.calls} panggilan · ${tot.i.toLocaleString('id-ID')} token input · ${tot.o.toLocaleString('id-ID')} token output</p>`;
  } else if (!e.usesAI) ai = '<p class="small muted">Karyawan ini memakai program biasa, tidak memakai kredit AI.</p>';
  $('empPanel').hidden = false;
  $('empPanel').innerHTML = `<button class="close" id="empClose">✕</button><h2 style="color:${e.color}">${esc(e.name)}</h2><div class="muted">${esc(e.role)}</div>
    <p><span class="st">${esc(statusLabel)}</span></p><p><b>Tugas saat ini:</b> ${esc(e.task)}</p>
    ${e.progress != null ? `<div class="bar"><i style="width:${Number(e.progress)}%"></i></div><div class="small muted">${Number(e.progress)}%</div>` : '<div class="small muted">Progress: tidak tersedia untuk tahap ini</div>'}
    ${e.lastResult ? `<p class="small"><b>Hasil terakhir:</b> ${esc(typeof e.lastResult === 'string' ? e.lastResult : JSON.stringify(e.lastResult).slice(0, 300))}</p>` : ''}
    ${ai}<h4>Riwayat aktivitas</h4><div class="activity">${d.history.map(actRow).join('') || '<div class="muted">Belum ada.</div>'}</div>`;
  $('empClose').onclick = () => { $('empPanel').hidden = true; OPEN_EMP = null; };
  if (!quiet) $('empPanel').scrollTop = 0;
}

// ---------- pengaturan produksi ----------
function fillProdSettings() {
  const s = SETTINGS;
  $('companyName').textContent = s.companyName;
  document.querySelectorAll('#targetSeg button').forEach((b) => b.classList.toggle('on', Number(b.dataset.v) === s.target));
  $('targetCustom').value = [1, 3, 5, 10].includes(s.target) ? '' : s.target;
  const comp = s.composition || {};
  const cats = { ...INFO.categories, campuran: 'Campuran otomatis' };
  $('compEditor').innerHTML = Object.entries(cats).map(([k, v]) => `<label>${esc(v)}<input type="number" min="0" max="50" data-cat="${k}" value="${comp[k] || 0}"></label>`).join('');
  const sum = () => { const n = [...document.querySelectorAll('#compEditor input')].reduce((a, i) => a + (Number(i.value) || 0), 0); $('compSum').textContent = `Total komposisi: ${n} video. ${n < currentTarget() ? 'Sisa slot diisi bergiliran dari komposisi.' : n > currentTarget() ? 'Kelebihan akan dipotong sesuai target.' : ''}`; };
  document.querySelectorAll('#compEditor input').forEach((i) => (i.oninput = sum)); sum();
  $('customTheme').value = s.customTheme || ''; $('durationSec').value = s.durationSec; $('narratorTone').value = s.narratorTone; $('creativeDirection').value = s.creativeDirection || '';
  $('presetStyle').innerHTML = Object.entries(INFO.engineOptions.style).map(([k, v]) => `<option value="${k}" ${s.preset.style === k ? 'selected' : ''}>${esc(v)}</option>`).join('');
  $('presetMusic').innerHTML = Object.entries(INFO.engineOptions.music).map(([k, v]) => `<option value="${k}" ${s.preset.music === k ? 'selected' : ''}>${esc(v)}</option>`).join('');
}
let pickedTarget = null;
function currentTarget() { const c = Number($('targetCustom').value); return c > 0 ? c : pickedTarget || SETTINGS.target; }
document.querySelectorAll('#targetSeg button').forEach((b) => (b.onclick = () => { pickedTarget = Number(b.dataset.v); $('targetCustom').value = ''; document.querySelectorAll('#targetSeg button').forEach((x) => x.classList.toggle('on', x === b)); }));
$('saveProdSettings').onclick = async () => {
  const composition = {}; document.querySelectorAll('#compEditor input').forEach((i) => { const n = Number(i.value) || 0; if (n > 0) composition[i.dataset.cat] = n; });
  const r = await api.invoke('settings:set', { target: currentTarget(), composition, customTheme: $('customTheme').value, durationSec: Number($('durationSec').value), narratorTone: $('narratorTone').value, creativeDirection: $('creativeDirection').value, preset: { ...SETTINGS.preset, style: $('presetStyle').value, music: $('presetMusic').value } });
  if (r.ok) { SETTINGS = { ...SETTINGS, ...r.settings }; toast('Pengaturan produksi disimpan.'); renderStatus(); } else toast(r.error);
};

// ---------- rapat ----------
$('meetingRun').onclick = async () => {
  const text = $('meetingText').value.trim(); if (!text) return;
  $('meetingRun').disabled = true; $('meetingResult').innerHTML = '<p class="muted">ALEX sedang menerjemahkan instruksi (1 panggilan Claude)…</p>';
  const r = await api.invoke('meeting:run', { instruction: text });
  $('meetingRun').disabled = false;
  if (!r.ok) { $('meetingResult').innerHTML = `<p class="bad-t">${esc(r.error)}</p>`; return; }
  renderMeetingResult(r.id, r.result);
  loadMeetings();
};
function renderMeetingResult(id, m) {
  $('meetingResult').innerHTML = `<div class="panel"><b>Hasil rapat</b><p>${esc(m.summary)}</p><table><tr><th>Target</th><td>${m.target} video</td></tr><tr><th>Komposisi</th><td>${esc(Object.entries(m.composition).map(([k, v]) => `${INFO.categories[k] || k}: ${v}`).join(', '))}</td></tr>${m.custom_theme ? `<tr><th>Tema custom</th><td>${esc(m.custom_theme)}</td></tr>` : ''}<tr><th>Arahan kreatif</th><td>${esc(m.creative_direction)}</td></tr>${m.excluded_categories.length ? `<tr><th>Dikecualikan</th><td>${esc(m.excluded_categories.join(', '))}</td></tr>` : ''}</table><button class="btn primary" id="applyMeeting">Terapkan ke produksi berikutnya</button></div>`;
  $('applyMeeting').onclick = async () => { const r = await api.invoke('meeting:apply', { id }); if (r.ok) { SETTINGS = { ...SETTINGS, ...r.settings }; toast('Arahan rapat diterapkan.'); loadMeetings(); } else toast(r.error); };
}
async function loadMeetings() {
  const rows = await api.invoke('meeting:list');
  $('meetingHistory').innerHTML = rows.map((m) => `<div class="act"><span class="when">${fmtDate(m.created_at)}</span><span>${esc(m.instruction)}<br><span class="small ${m.result && m.result.error ? 'bad-t' : 'muted'}">${esc(m.result ? m.result.error || m.result.summary : '')}${m.applied ? ' · diterapkan' : ''}</span></span></div>`).join('') || '<div class="muted">Belum ada rapat.</div>';
}

// ---------- library ----------
let libTimer = null;
['libSearch', 'libCategory', 'libStatus'].forEach((id) => ($(id).oninput = () => { clearTimeout(libTimer); libTimer = setTimeout(loadLibrary, 250); }));
async function loadLibrary() {
  const rows = await api.invoke('library:list', { q: $('libSearch').value, category: $('libCategory').value, status: $('libStatus').value });
  const visible = rows.filter((v) => v.title);
  $('libGrid').innerHTML = visible.map((v) => `<div class="lib-item" data-id="${esc(v.id)}"><div class="thumb" data-thumb="${esc(v.id)}">${v.status === 'Completed' ? '' : esc(v.status)}</div><div class="meta"><b>${esc(v.title)}</b><span class="muted small">${esc(INFO.categories[v.category] || v.category)} · ${v.duration ? v.duration.toFixed(1) + ' dtk' : '-'} · ${v.width ? v.width + '×' + v.height : '-'}</span><br><span class="muted small">${fmtDate(v.completed_at || v.created_at)}</span> <span class="st ${esc(v.status)}">${esc(v.status)}</span></div></div>`).join('') || '<div class="muted">Belum ada konten. Hasil produksi nyata akan tampil di sini.</div>';
  document.querySelectorAll('.lib-item').forEach((el) => (el.onclick = () => openVideo(el.dataset.id, visible)));
  for (const v of visible.filter((x) => x.folder)) {
    api.invoke('library:media', { id: v.id }).then((m) => { const el = document.querySelector(`[data-thumb="${v.id}"]`); if (el && m.thumb) el.style.backgroundImage = `url("${m.thumb}")`; });
  }
}
async function openVideo(id, list) {
  const v = list.find((x) => x.id === id); if (!v) return;
  const m = await api.invoke('library:media', { id });
  const tags = (v.hashtags || []).join(' ');
  modal(`<div class="detail"><div>${m.video ? `<video src="${esc(m.video)}" controls preload="metadata"></video>` : '<div class="pre">File video tidak tersedia.</div>'}</div>
    <div><h2>${esc(v.title)}</h2><p class="muted">${esc(INFO.categories[v.category] || v.category)} · ${v.duration ? v.duration.toFixed(1) + ' dtk' : '-'} · ${v.width ? v.width + '×' + v.height : '-'} · audio: ${v.has_audio == null ? '-' : v.has_audio ? 'ada' : 'tidak ada'} · <span class="st ${esc(v.status)}">${esc(v.status)}</span></p>
    ${v.error ? `<p class="bad-t">${esc(v.error)}</p>` : ''}
    <h4>Naskah narator</h4><div class="pre">${esc(v.narration)}</div>
    <h4>Arahan visual</h4><div class="pre">${esc(v.visual)}\n\n${esc(v.character_direction)}</div>
    <h4>Caption</h4><div class="pre">${esc(v.caption)}\n\n${esc(tags)}</div>
    ${v.qc ? `<h4>Pemeriksaan teknis VERA</h4><ul class="check-list">${v.qc.checks.map((c) => `<li class="${c.ok ? 'ok-t' : 'bad-t'}">${c.ok ? '✔' : '✖'} ${esc(c.name)}: ${esc(c.detail)}</li>`).join('')}</ul>` : ''}
    <div class="controls"><button class="btn" id="vCopy">Salin caption</button><button class="btn" id="vOpen">Buka lokasi file</button><button class="btn" id="vExport">Ekspor file</button><button class="btn danger" id="vDel">Hapus</button><button class="btn" id="vClose">Tutup</button></div></div></div>`);
  $('vCopy').onclick = async () => { await api.invoke('library:copy', { text: `${v.caption}\n\n${tags}` }); toast('Caption disalin.'); };
  $('vOpen').onclick = async () => { const r = await api.invoke('library:openFolder', { id }); if (!r.ok) toast(r.error); };
  $('vExport').onclick = async () => { const r = await api.invoke('library:export', { id }); if (r.ok) toast('Disimpan ke ' + r.path); else if (!r.cancelled) toast(r.error); };
  $('vDel').onclick = async () => { const r = await api.invoke('library:delete', { id }); if (r.ok) { closeModal(); toast('Video dihapus.'); loadLibrary(); } else if (!r.cancelled) toast(r.error); };
  $('vClose').onclick = closeModal;
}

// ---------- credit ----------
async function loadCredit() {
  const u = await api.invoke('ai:usage');
  const prov = { 'claude-cli': 'Claude Code CLI (langganan)', 'anthropic-api': 'Anthropic API' };
  const rows = u.byProvider.map((p) => `<tr><td>${esc(prov[p.provider] || p.provider)}</td><td>${p.calls}</td><td>${p.ok_calls}</td><td>${p.failed_calls}</td><td>${p.input_tokens.toLocaleString('id-ID')}</td><td>${p.output_tokens.toLocaleString('id-ID')}</td><td>${p.cost_usd ? '$' + p.cost_usd.toFixed(4) : '-'}</td></tr>`).join('');
  $('creditBody').innerHTML = `<div class="panel"><h3>Claude</h3><p class="small muted">Penyedia aktif: ${esc(prov[u.provider])}. Batas: ${u.limits.maxAiCallsPerSession} panggilan/sesi${u.provider === 'anthropic-api' ? `, anggaran $${u.limits.apiBudgetUsdPerSession}/sesi` : ''}. Biaya untuk paket langganan adalah ESTIMASI setara API dari Claude Code, bukan tagihan. Persentase sisa kuota Claude Pro/Max tidak disediakan oleh mekanisme resmi sehingga tidak ditampilkan.</p>
    <table><tr><th>Penyedia</th><th>Panggilan</th><th>Berhasil</th><th>Gagal</th><th>Token input</th><th>Token output</th><th>Estimasi biaya</th></tr>${rows || '<tr><td colspan="7" class="muted">Belum ada panggilan.</td></tr>'}</table>
    <p class="small">Batch produksi berhasil: <b>${u.batches}</b> · Percobaan ulang AI: <b>${u.retries}</b></p></div>
    <div class="panel"><h3>Mesin generator (AI Animation Engine)</h3><p>Proses produksi dijalankan: <b>${u.engine.runs || 0}</b> · berhasil: <b>${u.engine.ok_runs || 0}</b></p><p class="small muted">Mesin berjalan di browser Anda; tidak ada biaya Claude untuk tahap ini.</p></div>
    <div class="panel"><h3>ElevenLabs (suara ANDISA)</h3><p>Produksi dengan narasi ElevenLabs: <b>${u.engine.eleven_runs || 0}</b></p><p class="small muted">Sisa karakter/kuota ElevenLabs tidak dapat dibaca aplikasi karena API key tersimpan di website mesin, bukan di aplikasi ini. Periksa di dashboard ElevenLabs Anda.</p></div>
    <div class="panel"><h3>Panggilan terakhir</h3><table><tr><th>Waktu</th><th>Tujuan</th><th>Model</th><th>Token in/out</th><th>Status</th></tr>${u.recent.map((c) => `<tr><td>${fmtDate(c.created_at)}</td><td>${esc(c.purpose)}</td><td>${esc(c.model)}</td><td>${c.input_tokens ?? '-'} / ${c.output_tokens ?? '-'}</td><td class="${c.ok ? 'ok-t' : 'bad-t'}">${c.ok ? 'ok' : esc(c.error)}</td></tr>`).join('')}</table></div>`;
}

// ---------- logs ----------
$('logEmp').onchange = loadLogs;
async function loadLogs() { const rows = await api.invoke('activity:list', { employee: $('logEmp').value, limit: 400 }); $('logList').innerHTML = rows.map(actRow).join('') || '<div class="muted">Belum ada aktivitas.</div>'; }

// ---------- settings ----------
function fillSettings() {
  const s = SETTINGS;
  $('sAiProvider').value = s.aiProvider; $('sCliModel').value = s.cliModel; $('sApiModel').value = s.apiModel;
  $('sMaxAi').value = s.maxAiCallsPerSession; $('sBudget').value = s.apiBudgetUsdPerSession; $('sAiTimeout').value = s.aiTimeoutSec;
  $('sBrowserMode').value = s.browserMode; $('sBrowserChannel').value = s.browserChannel;
  $('sLoadTimeout').value = s.pageLoadTimeoutSec; $('sProduceTimeout').value = s.produceTimeoutSec; $('sRenderTimeout').value = s.renderTimeoutSec;
  $('sRequireAndisa').checked = s.requireAndisa; $('sAutoRetrySubmit').checked = s.autoRetryAfterSubmit;
  $('sOutputDir').value = s.outputDir; $('sPreventSleep').checked = s.preventSleep; $('sDeepDecode').checked = s.deepDecodeCheck;
  $('sTheme').value = s.theme; $('sLight').checked = s.lightAnimation; $('sSound').checked = s.notificationSound;
  $('keyStatus').textContent = s.hasApiKey ? 'API key tersimpan (terenkripsi).' : 'Belum ada API key. Hanya diperlukan jika memilih Anthropic API.';
}
$('saveSettings').onclick = async () => {
  if ($('sAiProvider').value === 'anthropic-api' && SETTINGS.aiProvider !== 'anthropic-api') {
    const ok = await confirmBox('Gunakan Anthropic API berbayar?', `Panggilan AI akan ditagihkan ke akun API Anda (batas $${$('sBudget').value} per sesi). Aplikasi tidak pernah beralih ke API berbayar secara otomatis.`, 'Ya, gunakan API');
    if (!ok) return;
  }
  const r = await api.invoke('settings:set', {
    aiProvider: $('sAiProvider').value, cliModel: $('sCliModel').value, apiModel: $('sApiModel').value, maxAiCallsPerSession: Number($('sMaxAi').value), apiBudgetUsdPerSession: Number($('sBudget').value), aiTimeoutSec: Number($('sAiTimeout').value),
    browserMode: $('sBrowserMode').value, browserChannel: $('sBrowserChannel').value, pageLoadTimeoutSec: Number($('sLoadTimeout').value), produceTimeoutSec: Number($('sProduceTimeout').value), renderTimeoutSec: Number($('sRenderTimeout').value),
    requireAndisa: $('sRequireAndisa').checked, autoRetryAfterSubmit: $('sAutoRetrySubmit').checked, preventSleep: $('sPreventSleep').checked, deepDecodeCheck: $('sDeepDecode').checked,
    theme: $('sTheme').value, lightAnimation: $('sLight').checked, notificationSound: $('sSound').checked,
  });
  if (r.ok) { SETTINGS = { ...SETTINGS, ...r.settings }; applyTheme(); toast('Settings disimpan.'); } else toast(r.error);
};
$('saveKey').onclick = async () => { const r = await api.invoke('secret:set', { name: 'anthropicApiKey', value: $('sApiKey').value }); $('sApiKey').value = ''; if (r.ok) { SETTINGS.hasApiKey = r.has; fillSettings(); toast('API key disimpan terenkripsi.'); } else toast(r.error); };
$('clearKey').onclick = async () => { await api.invoke('secret:set', { name: 'anthropicApiKey', value: '' }); SETTINGS.hasApiKey = false; fillSettings(); toast('API key dihapus.'); };
$('chooseFolder').onclick = async () => { const r = await api.invoke('setup:chooseFolder'); if (r.ok) { SETTINGS.outputDir = r.outputDir; fillSettings(); } };
$('openEngine').onclick = async () => { const r = await api.invoke('setup:openEngine'); $('voiceStatus').textContent = r.ok ? 'Browser AJA dibuka. Di tab "Suara & Musik" pilih ElevenLabs, tempel API key Anda, cari "ANDISA", lalu tekan Hubungkan. Setelah itu klik "Periksa suara ANDISA".' : r.error; };
$('checkVoice').onclick = async () => { $('voiceStatus').textContent = 'Memeriksa…'; const r = await api.invoke('setup:checkVoice'); $('voiceStatus').textContent = !r.ok ? r.error : r.andisa ? `✔ ANDISA terhubung (${r.voice.voiceName}).` : `✖ ANDISA belum terhubung. Sumber narasi: ${r.voice.source}, suara: ${r.voice.voiceName || '-'}, API key ElevenLabs: ${r.voice.hasKey ? 'ada' : 'belum'}.`; };
$('openSetup').onclick = () => runSetup();

function applyTheme() { document.documentElement.dataset.theme = SETTINGS.theme === 'light' ? 'light' : 'dark'; Office.setLight(SETTINGS.lightAnimation); }

// ---------- first run setup ----------
async function runSetup() {
  modal('<h2>First Run Setup</h2><p class="muted">Memeriksa komponen…</p>');
  const c = await api.invoke('setup:check');
  const li = (ok, label, detail) => `<li class="${ok ? 'ok-t' : 'bad-t'}">${ok ? '✔' : '✖'} <b>${esc(label)}</b> ${esc(detail || '')}</li>`;
  modal(`<h2>First Run Setup</h2><ul class="check-list">
    ${li(c.internet, '1. Koneksi internet', c.internet ? 'tersambung' : 'tidak dapat menghubungi website mesin')}
    ${li(c.claudeCli.installed, '2. Claude Code CLI', c.claudeCli.installed ? c.claudeCli.version : 'belum terpasang')}
    <li>3. Login Claude: jalankan <code>claude</code> di PowerShell lalu ketik <code>/login</code> (mekanisme resmi). <button class="btn" id="suTestAi">Uji koneksi Claude</button> <span id="suAi" class="small"></span></li>
    <li>4–6. Website mesin, profil browser khusus AJA & suara ANDISA: <button class="btn" id="suEngine">Buka mesin di browser AJA</button> <button class="btn" id="suVoice">Periksa ANDISA</button> <span id="suVoiceRes" class="small"></span></li>
    <li>7. Folder produksi: <code>${esc(c.outputDir)}</code> <button class="btn" id="suFolder">Ubah</button></li>
    ${li(c.ffmpeg.ok, '8. FFmpeg/FFprobe (dikemas)', c.ffmpeg.ok ? 'siap' : c.ffmpeg.error || 'tidak ditemukan')}
    ${li(c.safeStorage, 'Penyimpanan aman Windows', c.safeStorage ? 'tersedia' : 'tidak tersedia')}
    <li>9. Uji produksi 1 video memakai kuota nyata: atur target 1 di Dashboard lalu tekan KERJA SEKARANG. Langkah ini hanya dijalankan atas keputusan CEO.</li></ul>
    ${!c.claudeCli.installed ? '<p class="warn-t small">Pasang Claude Code dengan installer resmi: buka PowerShell lalu jalankan <code>irm https://claude.ai/install.ps1 | iex</code>, kemudian buka ulang aplikasi.</p>' : ''}
    <div class="controls"><button class="btn primary" id="suDone">Selesai</button></div>`);
  $('suTestAi').onclick = async () => { $('suAi').textContent = 'Menguji (1 panggilan kecil)…'; const r = await api.invoke('setup:testAi'); $('suAi').textContent = r.ok ? '✔ Claude merespons.' : '✖ ' + r.error; };
  $('suEngine').onclick = () => api.invoke('setup:openEngine').then((r) => ($('suVoiceRes').textContent = r.ok ? 'Browser dibuka. Hubungkan ElevenLabs di tab Suara & Musik.' : r.error));
  $('suVoice').onclick = async () => { const r = await api.invoke('setup:checkVoice'); $('suVoiceRes').textContent = !r.ok ? r.error : r.andisa ? '✔ ANDISA terhubung.' : '✖ ANDISA belum terhubung.'; };
  $('suFolder').onclick = async () => { const r = await api.invoke('setup:chooseFolder'); if (r.ok) { SETTINGS.outputDir = r.outputDir; runSetup(); } };
  $('suDone').onclick = async () => { await api.invoke('setup:complete'); SETTINGS.firstRunDone = true; closeModal(); };
}

// ---------- event dari proses utama ----------
api.on('status', (st) => { STATE = { ...STATE, ...st }; renderStatus(); loadRecent(); if (CURRENT_PAGE === 'library') loadLibrary(); });
api.on('employees', (list) => { EMPS = list; if (STATE) STATE.employees = list; Office.setEmployees(list); if (OPEN_EMP) showEmployee(OPEN_EMP, true); });
api.on('activity', () => { loadRecent(); if (CURRENT_PAGE === 'logs') loadLogs(); });
api.on('notify', (n) => toast(`${n.title}: ${n.body}`, 5000));
api.on('resources', (r) => {
  $('resInfo').textContent = `CPU ${r.cpu ?? '-'}% · RAM ${r.memUsedPct}% · App ${r.appMemMb} MB · Disk ${r.diskFreeMb != null ? (r.diskFreeMb / 1024).toFixed(1) + ' GB' : '-'}`;
});
window.addEventListener('online', () => setConn(true)); window.addEventListener('offline', () => setConn(false));
function setConn(on) { const c = $('connStatus'); c.textContent = on ? '● Online' : '● Offline'; c.className = 'pill ' + (on ? 'ok' : 'bad'); }

// ---------- boot ----------
(async function boot() {
  INFO = await api.invoke('app:info');
  SETTINGS = await api.invoke('settings:get');
  $('version').textContent = `Versi ${INFO.version}`;
  $('libCategory').innerHTML += Object.entries(INFO.categories).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  $('logEmp').innerHTML += INFO.employees.map((e) => `<option value="${e.id}">${esc(e.name)} — ${esc(e.role)}</option>`).join('');
  Office.init($('office'), { onClick: (id) => showEmployee(id) });
  applyTheme(); setConn(navigator.onLine);
  await refresh(); loadRecent(); fillProdSettings();
  if (INFO.recovered && INFO.recovered.length) toast(`${INFO.recovered.length} pekerjaan terputus terdeteksi. Gunakan LANJUTKAN PRODUKSI.`, 7000);
  if (!SETTINGS.firstRunDone) runSetup();
})();
