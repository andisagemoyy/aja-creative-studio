'use strict';
/* Kantor virtual 2D pixel art. Semua aset digambar dengan kode (orisinal, tanpa aset pihak ketiga).
   Pose karakter HANYA mengikuti status nyata dari proses utama (working / meeting / standby / error). */
(function () {
  const W = 480, H = 270, SCALE = 2;
  const ROOMS = [
    { id: 'ceo', name: 'CEO Room', wall: '#3b3f6b', floor: ['#2a2d45', '#2f3350'] },
    { id: 'manager', name: 'Manager Room', wall: '#2f5a8a', floor: ['#23344a', '#27394f'] },
    { id: 'research', name: 'Research Dept.', wall: '#1f7a6e', floor: ['#1d3533', '#213a38'] },
    { id: 'script', name: 'Scriptwriting', wall: '#6b4c9a', floor: ['#2d2640', '#322a47'] },
    { id: 'creative', name: 'Creative Dept.', wall: '#a05a3c', floor: ['#3a2a24', '#402e27'] },
    { id: 'animation', name: 'Animation Studio', wall: '#9a3a55', floor: ['#382129', '#3e252d'] },
    { id: 'rendering', name: 'Rendering Room', wall: '#8a7224', floor: ['#33301f', '#383422'] },
    { id: 'qc', name: 'Quality Control', wall: '#2f7a3e', floor: ['#1f3324', '#233827'] },
    { id: 'library', name: 'Content Library', wall: '#6d5446', floor: ['#30281f', '#352c23'] },
    { id: 'meeting', name: 'Meeting Room', wall: '#3a6f8f', floor: ['#22303a', '#26353f'] },
  ];
  const RW = 96, RH = 135;
  ROOMS.forEach((r, i) => { r.x = (i % 5) * RW; r.y = Math.floor(i / 5) * RH; });
  const room = (id) => ROOMS.find((r) => r.id === id);
  const meetSeats = [[-26, -6], [26, -6], [-26, 18], [26, 18], [-10, -14], [10, -14], [-10, 26], [10, 26]];

  let ctx, canvas, emps = [], light = false, active = true, last = 0, t = 0, onClick = null, raf = null;
  const actors = {}; // id -> {x,y,tx,ty,walking,dir}

  function deskPos(r) { return { x: r.x + RW / 2, y: r.y + 78 }; }
  function seatFor(e, i) {
    const r = room(e.status === 'meeting' ? 'meeting' : e.room);
    if (e.status === 'meeting') { const s = meetSeats[i % meetSeats.length]; return { x: r.x + RW / 2 + s[0], y: r.y + 80 + s[1] }; }
    const d = deskPos(r);
    if (e.status === 'error') return { x: d.x + 22, y: d.y + 10 };
    return { x: d.x, y: d.y + 12 };
  }

  function px(x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), w, h); }

  function drawRoom(r) {
    for (let yy = r.y + 24; yy < r.y + RH; yy += 8) for (let xx = r.x; xx < r.x + RW; xx += 8) px(xx, yy, 8, 8, ((xx + yy) / 8) % 2 ? r.floor[0] : r.floor[1]);
    px(r.x, r.y, RW, 24, r.wall); px(r.x, r.y + 22, RW, 2, 'rgba(0,0,0,.35)');
    px(r.x + RW - 1, r.y, 1, RH, '#0b0e13'); px(r.x, r.y + RH - 1, RW, 1, '#0b0e13');
    ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.font = '7px monospace'; ctx.textBaseline = 'top';
    ctx.fillText(r.name, r.x + 4, r.y + 3);
    // jendela & dekorasi dinding
    px(r.x + 76, r.y + 12, 16, 9, '#9fd3ff'); px(r.x + 83, r.y + 12, 1, 9, r.wall);
    // tanaman
    px(r.x + 6, r.y + RH - 22, 8, 8, '#6d4c41'); px(r.x + 5, r.y + RH - 32, 10, 10, '#3fa34d'); px(r.x + 8, r.y + RH - 36, 4, 5, '#56c264');
  }

  function drawDesk(r, owner) {
    const d = deskPos(r);
    const working = owner && owner.status === 'working';
    px(d.x - 20, d.y - 2, 40, 10, '#8d6e63'); px(d.x - 20, d.y + 8, 40, 2, '#5d4037');
    px(d.x - 18, d.y + 10, 3, 8, '#5d4037'); px(d.x + 15, d.y + 10, 3, 8, '#5d4037');
    // monitor
    px(d.x - 9, d.y - 16, 18, 13, '#20242c');
    const scr = working ? (Math.floor(t * 4) % 2 ? '#3dd6b5' : '#35c0a3') : '#2c3442';
    px(d.x - 8, d.y - 15, 16, 10, scr);
    if (working) for (let i = 0; i < 3; i++) px(d.x - 6, d.y - 13 + i * 3, 4 + ((Math.floor(t * 6) + i * 3) % 9), 1, '#e9fff9');
    px(d.x - 2, d.y - 3, 4, 2, '#20242c');
    // kursi
    px(d.x - 6, d.y + 18, 12, 4, '#37474f');
  }

  function drawRoomProps(r) {
    const e = (id) => emps.find((x) => x.id === id);
    if (r.id === 'ceo') { px(r.x + 18, r.y + 66, 60, 12, '#4e342e'); px(r.x + 40, r.y + 54, 16, 11, '#1b1f29'); px(r.x + 41, r.y + 55, 14, 8, '#5c6bc0'); ctx.fillStyle = '#ffd54a'; ctx.font = '7px monospace'; ctx.fillText('CEO', r.x + 42, r.y + 82); px(r.x + 40, r.y + 92, 16, 6, '#263238'); }
    if (r.id === 'meeting') { px(r.x + 22, r.y + 66, 52, 30, '#795548'); px(r.x + 24, r.y + 68, 48, 26, '#8d6e63'); px(r.x + 30, r.y + 30, 36, 18, '#eceff1'); px(r.x + 34, r.y + 34, 20, 2, '#90a4ae'); px(r.x + 34, r.y + 39, 26, 2, '#90a4ae'); }
    if (r.id === 'rendering') { const on = e('rex') && e('rex').status === 'working'; for (let i = 0; i < 2; i++) { px(r.x + 8 + i * 12, r.y + 34, 10, 34, '#263238'); for (let j = 0; j < 5; j++) px(r.x + 10 + i * 12, r.y + 38 + j * 6, 2, 2, on && (Math.floor(t * 5) + j + i) % 3 === 0 ? '#76ff03' : '#33691e'); } }
    if (r.id === 'library') { for (let i = 0; i < 2; i++) { px(r.x + 6 + i * 22, r.y + 30, 20, 36, '#5d4037'); const cols = ['#e57373', '#64b5f6', '#ffd54f', '#81c784', '#ba68c8']; for (let j = 0; j < 3; j++) for (let k = 0; k < 5; k++) px(r.x + 8 + i * 22 + k * 3, r.y + 33 + j * 11, 2, 8, cols[(k + j + i) % 5]); } }
    if (r.id === 'qc') { px(r.x + 70, r.y + 34, 18, 22, '#cfd8dc'); px(r.x + 72, r.y + 37, 14, 3, '#30a46c'); px(r.x + 72, r.y + 42, 14, 3, '#30a46c'); px(r.x + 72, r.y + 47, 9, 3, '#e5484d'); }
    if (r.id === 'animation') { px(r.x + 70, r.y + 32, 20, 26, '#fafafa'); px(r.x + 74, r.y + 40, 6, 6, '#ffb74d'); px(r.x + 81, r.y + 44, 5, 8, '#7986cb'); }
    if (r.id === 'research') { px(r.x + 72, r.y + 34, 16, 20, '#455a64'); px(r.x + 74, r.y + 36, 12, 16, '#b2dfdb'); }
    if (r.id === 'script') { px(r.x + 72, r.y + 40, 14, 10, '#fff8e1'); px(r.x + 74, r.y + 43, 10, 1, '#8d6e63'); px(r.x + 74, r.y + 46, 7, 1, '#8d6e63'); }
    if (r.id === 'creative') { px(r.x + 70, r.y + 32, 18, 22, '#3e2723'); px(r.x + 72, r.y + 34, 14, 18, '#ffe0b2'); px(r.x + 74, r.y + 38, 5, 5, '#ef5350'); px(r.x + 79, r.y + 44, 5, 5, '#42a5f5'); }
    if (r.id === 'manager') { px(r.x + 70, r.y + 32, 20, 16, '#eceff1'); for (let i = 0; i < 4; i++) px(r.x + 73 + i * 4, r.y + 44 - i * 3, 3, 2 + i * 3, '#5b8def'); }
  }

  function drawActor(e, a) {
    const x = Math.round(a.x), y = Math.round(a.y);
    const sitting = !a.walking && e.status !== 'error';
    px(x - 5, y + 9, 10, 2, 'rgba(0,0,0,.35)');
    const step = a.walking ? Math.floor(t * 8) % 2 : 0;
    if (!sitting) { px(x - 3, y + 3, 2, 6 + (step ? -1 : 0), '#263238'); px(x + 1, y + 3, 2, 6 + (step ? 0 : -1), '#263238'); }
    else { px(x - 3, y + 3, 6, 3, '#263238'); }
    px(x - 4, y - 4, 8, 8, e.color);
    const typing = e.status === 'working' && !a.walking;
    const arm = typing ? (Math.floor(t * 10) % 2) : 0;
    px(x - 6, y - 3 + arm, 2, 5, e.color); px(x + 4, y - 3 + (typing ? 1 - arm : 0), 2, 5, e.color);
    px(x - 3, y - 10, 6, 6, '#f1c27d');
    px(x - 3, y - 11, 6, 2, '#3b2a20'); px(x - 4, y - 10, 1, 3, '#3b2a20');
    px(x - 2 + (a.dir < 0 ? 0 : 1), y - 8, 1, 1, '#111'); px(x + (a.dir < 0 ? 0 : 1), y - 8, 1, 1, '#111');
    ctx.font = '6px monospace'; ctx.textBaseline = 'top';
    const w = ctx.measureText(e.name).width; px(x - w / 2 - 2, y + 12, w + 4, 8, 'rgba(0,0,0,.6)');
    ctx.fillStyle = '#ffffff'; ctx.fillText(e.name, x - w / 2, y + 13);
    // indikator status
    const dot = { working: '#22c3a6', meeting: '#7c5cff', standby: '#8d97a8', error: '#e5484d' }[e.status] || '#8d97a8';
    px(x + 5, y - 13, 3, 3, dot);
    if (e.status === 'standby' && !a.walking) { px(x + 8, y - 1, 3, 3, '#eceff1'); px(x + 11, y, 1, 2, '#eceff1'); }
    const bubble = bubbleText(e);
    if (bubble) drawBubble(x, y - 16, bubble, e.status === 'error');
  }

  function bubbleText(e) {
    if (e.status === 'standby') return null;
    if (e.status === 'error') return '! ' + short(e.task, 24);
    if (e.status === 'meeting') return 'Rapat: ' + short(e.task, 20);
    return short(e.task, 26) + (e.progress != null ? ` ${e.progress}%` : '');
  }
  function short(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function drawBubble(x, y, text, err) {
    ctx.font = '6px monospace';
    const w = Math.min(120, ctx.measureText(text).width + 6);
    let bx = Math.round(x - w / 2); bx = Math.max(2, Math.min(W - w - 2, bx));
    px(bx, y - 10, w, 9, err ? '#ffebee' : '#ffffff'); px(x - 1, y - 1, 3, 2, err ? '#ffebee' : '#ffffff');
    ctx.fillStyle = err ? '#c62828' : '#1b1f29'; ctx.fillText(text, bx + 3, y - 9, w - 6);
  }

  function update(dt) {
    let mi = 0;
    for (const e of emps) {
      const target = seatFor(e, e.status === 'meeting' ? mi++ : 0);
      let a = actors[e.id];
      if (!a) a = actors[e.id] = { x: target.x, y: target.y, dir: 1, walking: false };
      const dx = target.x - a.x, dy = target.y - a.y, dist = Math.hypot(dx, dy);
      if (light || dist < 1) { a.x = target.x; a.y = target.y; a.walking = false; continue; }
      const sp = 60 * dt;
      // berjalan lewat koridor: horizontal dulu lalu vertikal (sederhana)
      if (Math.abs(dx) > 1) { a.x += Math.sign(dx) * Math.min(sp, Math.abs(dx)); a.dir = Math.sign(dx); }
      else a.y += Math.sign(dy) * Math.min(sp, Math.abs(dy));
      a.walking = true;
    }
  }

  function draw() {
    ctx.save(); ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0); ctx.imageSmoothingEnabled = false;
    px(0, 0, W, H, '#0b0e13');
    for (const r of ROOMS) drawRoom(r);
    for (const r of ROOMS) { drawRoomProps(r); if (!['ceo', 'meeting'].includes(r.id)) drawDesk(r, emps.find((e) => e.room === r.id)); }
    const sorted = emps.slice().sort((a, b) => (actors[a.id] ? actors[a.id].y : 0) - (actors[b.id] ? actors[b.id].y : 0));
    for (const e of sorted) if (actors[e.id]) drawActor(e, actors[e.id]);
    ctx.restore();
  }

  function frame(ts) {
    raf = null;
    if (!active || document.hidden) return;
    const fps = light ? 4 : 24;
    if (ts - last >= 1000 / fps) { const dt = Math.min(0.1, (ts - last) / 1000 || 0); last = ts; t += dt; update(dt); draw(); }
    raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf && active && !document.hidden) raf = requestAnimationFrame(frame); }

  function hit(ev) {
    const rect = canvas.getBoundingClientRect();
    // canvas memakai object-fit: contain -> hitung area gambar sebenarnya
    const ratio = Math.min(rect.width / canvas.width, rect.height / canvas.height);
    const dw = canvas.width * ratio, dh = canvas.height * ratio;
    const ox = rect.left + (rect.width - dw) / 2, oy = rect.top + (rect.height - dh) / 2;
    const lx = ((ev.clientX - ox) / dw) * W, ly = ((ev.clientY - oy) / dh) * H;
    for (const e of emps) { const a = actors[e.id]; if (a && Math.abs(lx - a.x) < 9 && ly > a.y - 14 && ly < a.y + 20) return e.id; }
    return null;
  }

  window.Office = {
    init(c, opts = {}) {
      canvas = c; ctx = c.getContext('2d'); onClick = opts.onClick;
      c.addEventListener('click', (ev) => { const id = hit(ev); if (id && onClick) onClick(id); });
      document.addEventListener('visibilitychange', kick);
      kick();
    },
    setEmployees(list) { emps = list || []; kick(); },
    setLight(v) { light = !!v; kick(); },
    setActive(v) { active = !!v; kick(); },
  };
})();
