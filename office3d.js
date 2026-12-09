'use strict';
/* KarimVerse — 3D office renderer (canvas 2D, orthographic projection, no dependencies) */
(function () {
  var KV = (window.KV = window.KV || {});
  var ROOM = { w: 9.5, d: 8, cx: 4.75, cy: 4, wallH: 2.3 };

  var canvas = null, ctx = null, host = null;
  var failed = false, drew = false, drawErrors = 0, watchdog = null;
  var W = 0, H = 0, dpr = 1;
  var cam = { yaw: 0.52, pitch: 0.62, zoom: 1, scale: 60 };
  var originX = 0, originY = 0;
  var state = null;
  var selected = null, hovered = null;
  var hits = [];
  var dirty = true, raf = null, needFit = true;
  /* ---------- motion (idle bob, walking, meeting) ---------- */
  var motion = { t: 0, last: 0, frame: 1000 / 30, reduced: false, agents: {} };
  try { motion.reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}
  function clampIn(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function meetingActive() {
    if (!state || !state.tasks) return false;
    return state.tasks.some(function (t) {
      if (t.status === 'done') return false;
      return /اجتماع|meeting/i.test((t.title || '') + ' ' + (t.output || '') + ' ' + (t.type || ''));
    });
  }
  function meetingSeat(m) {
    var idx = state.members.indexOf(m);
    if (idx < 0) idx = 0;
    var seats = [[4.75 - 0.75, 3.55 + 1.15], [4.75 + 0.75, 3.55 + 1.15], [4.75 - 1.35, 3.55], [4.75 + 1.35, 3.55], [4.75 - 0.75, 3.55 - 1.1], [4.75 + 0.75, 3.55 - 1.1]];
    return seats[idx % seats.length];
  }
  function wanderTarget(m, hx, hy) {
    var r = Math.random();
    var t;
    if (r < 0.5) t = [hx + (Math.random() - 0.5) * 1.5, hy + (Math.random() - 0.5) * 1.1];
    else if (r < 0.84 && state.departments.length > 1) {
      var others = state.departments.filter(function (d) { return d.id !== m.deptId; });
      var d = others[Math.floor(Math.random() * others.length)] || state.departments[0];
      t = [d.x + (Math.random() - 0.5) * 1.2, d.y + 0.95 + Math.random() * 0.5];
    } else t = [4.75 + (Math.random() - 0.5) * 1.3, 3.55 + 0.95 + Math.random() * 0.5];
    return [clampIn(t[0], 0.7, 8.8), clampIn(t[1], 0.7, 7.3)];
  }
  function agentPos(m, hx, hy, working) {
    var now = motion.t;
    var a = motion.agents[m.id];
    if (!a) {
      a = motion.agents[m.id] = {
        x: hx, y: hy, hx: hx, hy: hy, fx: hx, fy: hy, tx: hx, ty: hy,
        t0: 0, dur: 0, walking: false, phase: Math.random() * 6.283,
        speed: 0.7 + Math.random() * 0.7, next: now + 1500 + Math.random() * 6000, bob: 0
      };
    }
    a.hx = hx; a.hy = hy;
    if (working) { /* بيشتغل: قاعد على مكتبه وبيلف حواليه علامة شغل */
      a.walking = false;
      a.x += (hx - a.x) * 0.12; a.y += (hy - a.y) * 0.12;
      a.bob = Math.sin(now / 520 + a.phase) * 0.012;
      return { x: a.x, y: a.y, bob: a.bob };
    }
    var seat = meetingActive() ? meetingSeat(m) : null;
    if (motion.reduced) { a.x = seat ? seat[0] : hx; a.y = seat ? seat[1] : hy; return { x: a.x, y: a.y, bob: 0 }; }
    if (a.walking) {
      var k = a.dur > 0 ? (now - a.t0) / a.dur : 1;
      if (k >= 1) { k = 1; a.walking = false; a.next = now + 5000 + Math.random() * 8000; }
      var e = k < 0.5 ? 2 * k * k : -1 + (4 - 2 * k) * k;
      a.x = a.fx + (a.tx - a.fx) * e;
      a.y = a.fy + (a.ty - a.fy) * e;
      a.bob = Math.abs(Math.sin(now / 110)) * 0.022;
    } else {
      a.bob = Math.sin(now / (760 / a.speed) + a.phase) * 0.018;
      if (seat) { a.x += (seat[0] - a.x) * 0.06; a.y += (seat[1] - a.y) * 0.06; }
      else if (!a.walking && now >= a.next) {
        var dest = wanderTarget(m, hx, hy);
        var dist = Math.sqrt(Math.pow(dest[0] - a.x, 2) + Math.pow(dest[1] - a.y, 2));
        if (dist > 0.3) { a.fx = a.x; a.fy = a.y; a.tx = dest[0]; a.ty = dest[1]; a.t0 = now; a.dur = Math.max(700, dist * 780); a.walking = true; }
        a.next = now + 4000 + Math.random() * 7000;
      }
    }
    return { x: a.x, y: a.y, bob: a.bob };
  }
  var pointers = new Map();
  var drag = null, pinch = null, ro = null, winBound = false;

  function palette(i) {
    var p = ['#FFD400', '#4EA1FF', '#FF6B6B', '#7BE495', '#C77DFF', '#FFB86B', '#9CA3AF', '#5EEAD4'];
    return p[Math.abs(i) % p.length];
  }
  function shade(hex, f) {
    var h = hex.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    r = Math.max(0, Math.min(255, Math.round(r * f)));
    g = Math.max(0, Math.min(255, Math.round(g * f)));
    b = Math.max(0, Math.min(255, Math.round(b * f)));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  function rgba(hex, a) {
    var h = hex.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return 'rgba(' + parseInt(h.slice(0, 2), 16) + ',' + parseInt(h.slice(2, 4), 16) + ',' + parseInt(h.slice(4, 6), 16) + ',' + a + ')';
  }

  function project(x, y, z) {
    var cyw = Math.cos(cam.yaw), syw = Math.sin(cam.yaw);
    var x1 = x * cyw - y * syw;
    var y1 = x * syw + y * cyw;
    var cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    return {
      x: originX + x1 * cam.scale,
      y: originY + (y1 * cp - z * sp) * cam.scale,
      d: y1 * sp + z * cp
    };
  }
  function viewDir() {
    var sp = Math.sin(cam.pitch), cp = Math.cos(cam.pitch);
    return { x: Math.sin(cam.yaw) * sp, y: Math.cos(cam.yaw) * sp, z: cp };
  }

  function poly(pts, fill, stroke, lw) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
  }

  /* a 3D box: center (cx,cy), footprint w x d, height h, base z0 */
  function drawBox(cx, cy, w, d, h, z0, color, opt) {
    opt = opt || {};
    var v = viewDir();
    var x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - d / 2, y1 = cy + d / 2, z1 = z0 + h;
    var A = project(x0, y0, z0), B = project(x1, y0, z0), C = project(x1, y1, z0), D = project(x0, y1, z0);
    var A2 = project(x0, y0, z1), B2 = project(x1, y0, z1), C2 = project(x1, y1, z1), D2 = project(x0, y1, z1);
    var line = opt.line || 'rgba(0,0,0,0.45)';
    // side faces
    if (v.y > 0) poly([A, B, B2, A2], shade(color, 0.62), line);      // north face (y0)
    if (v.y < 0) poly([D, C, C2, D2], shade(color, 0.62), line);      // south face
    if (v.x > 0) poly([A, D, D2, A2], shade(color, 0.78), line);      // west face (x0)
    if (v.x < 0) poly([B, C, C2, B2], shade(color, 0.78), line);      // east face
    poly([A2, B2, C2, D2], shade(color, 1.12), line);                 // top
    if (opt.glow) {
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = opt.glow;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(A2.x, A2.y); ctx.lineTo(B2.x, B2.y); ctx.lineTo(C2.x, C2.y); ctx.lineTo(D2.x, D2.y);
      ctx.closePath(); ctx.stroke();
      ctx.restore();
    }
  }

  function drawRug(cx, cy, w, d, color, alpha, ring) {
    var A = project(cx - w / 2, cy - d / 2, 0.012), B = project(cx + w / 2, cy - d / 2, 0.012),
      C = project(cx + w / 2, cy + d / 2, 0.012), D = project(cx - w / 2, cy + d / 2, 0.012);
    poly([A, B, C, D], rgba(color, alpha || 0.12), ring ? rgba(color, 0.9) : rgba(color, 0.35), ring ? 2.5 : 1);
  }

  function textBillboard(x, y, z, text, opt) {
    opt = opt || {};
    var p = project(x, y, z);
    ctx.save();
    ctx.font = (opt.weight || '700') + ' ' + (opt.size || 12) + 'px "Segoe UI", Tahoma, "Noto Sans Arabic", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.direction = 'rtl';
    var tw = ctx.measureText(text).width;
    if (opt.pill) {
      var padX = 8, hgt = (opt.size || 12) + 10;
      roundRect(p.x - tw / 2 - padX, p.y - hgt / 2, tw + padX * 2, hgt, 8);
      ctx.fillStyle = opt.pillBg || 'rgba(10,10,10,0.82)';
      ctx.fill();
      ctx.strokeStyle = opt.pillLine || 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = opt.color || '#F5F5F5';
    ctx.fillText(text, p.x, p.y + 0.5);
    ctx.restore();
  }

  function roundRect(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  /* ---------- figures ---------- */
  function drawFigure(m, x, y, bob, working) {
    var bz = bob || 0;
    var p0 = project(x, y, bz);
    var top = project(x, y, 1.62 + bz);
    var hpx = Math.max(28, p0.y - top.y);
    var unit = hpx / 1.62;              // px per world unit (vertical)
    var bodyW = unit * 0.5;
    var col = m.color || palette(m._ci || 0);
    var sel = selected && selected.type === 'member' && selected.id === m.id;
    var hov = hovered && hovered.type === 'member' && hovered.id === m.id;

    // shadow
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.ellipse(p0.x, p0.y, unit * 0.42, unit * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
    var ringCol = m.type === 'human' ? 'rgba(255,255,255,0.55)' : m.type === 'ai' ? 'rgba(96,165,250,0.8)' : 'rgba(255,255,255,0.28)';
    ctx.strokeStyle = sel ? ((state && state.settings.accent) || '#FFD400') : ringCol;
    ctx.lineWidth = sel ? 2.5 : 1.4;
    if (m.type === 'demo') ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.ellipse(p0.x, p0.y, unit * (sel ? 0.55 : 0.46), unit * (sel ? 0.22 : 0.18), 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    var baseY = p0.y;
    var bodyH = unit * 0.82;
    var bodyTop = baseY - bodyH;
    // legs hint
    ctx.fillStyle = shade(col, 0.45);
    roundRect(p0.x - bodyW * 0.32, bodyTop + bodyH * 0.62, bodyW * 0.2, bodyH * 0.42, 2);
    ctx.fill();
    roundRect(p0.x + bodyW * 0.12, bodyTop + bodyH * 0.62, bodyW * 0.2, bodyH * 0.42, 2);
    ctx.fill();
    // torso
    ctx.fillStyle = col;
    roundRect(p0.x - bodyW / 2, bodyTop, bodyW, bodyH * 0.72, bodyW * 0.28);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // head
    var headR = unit * 0.19;
    var headY = bodyTop - headR * 0.9;
    ctx.fillStyle = '#E8D5C4';
    ctx.beginPath();
    ctx.arc(p0.x, headY, headR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.stroke();
    // hair cap
    ctx.fillStyle = '#1f1f1f';
    ctx.beginPath();
    ctx.arc(p0.x, headY - headR * 0.18, headR, Math.PI * 1.08, Math.PI * 2.02);
    ctx.fill();
    // availability dot
    var avCol = m.availability === 'available' ? '#4ADE80' : m.availability === 'busy' ? '#FFB020' : '#9CA3AF';
    ctx.fillStyle = avCol;
    ctx.beginPath();
    ctx.arc(p0.x + bodyW * 0.62, headY + headR * 0.2, Math.max(2.5, unit * 0.055), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0A0A0A';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // working spinner above the head
    if (working) {
      var sp = (motion.t || 0) / 260;
      ctx.save();
      ctx.strokeStyle = '#FFD400';
      ctx.lineWidth = Math.max(2, unit * 0.06);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(p0.x, headY - headR - 10, Math.max(5, unit * 0.16), sp, sp + 2.1);
      ctx.stroke();
      ctx.restore();
    }
    // name label
    var labelY = headY - headR - 9;
    if (unit > 22 || hov || sel) {
      var lp = { x: p0.x, y: labelY };
      ctx.save();
      ctx.font = '700 ' + Math.max(10, Math.min(13, unit * 0.26)) + 'px "Segoe UI", Tahoma, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.direction = 'rtl';
      var tw = ctx.measureText(m.name).width;
      roundRect(lp.x - tw / 2 - 7, lp.y - 9, tw + 14, 18, 9);
      ctx.fillStyle = sel ? ((state && state.settings.accent) || '#FFD400') : 'rgba(10,10,10,0.85)';
      ctx.fill();
      ctx.strokeStyle = sel ? 'transparent' : 'rgba(255,255,255,0.14)';
      ctx.stroke();
      ctx.fillStyle = sel ? '#0A0A0A' : '#F5F5F5';
      ctx.fillText(m.name, lp.x, lp.y + 0.5);
      ctx.restore();
    }

    hits.push({ type: 'member', id: m.id, x: p0.x - bodyW * 0.9, y: headY - headR - 20, w: bodyW * 1.8, h: baseY - headY + headR + 24 });
  }

  /* ---------- scene ---------- */
  function floorColors() {
    var s = (state && state.settings.floor) || 'dark';
    if (s === 'wood') return { base: '#241a12', line: '#3a2a1c', edge: '#0f0a07' };
    if (s === 'blueprint') return { base: '#0b1a26', line: '#16364d', edge: '#050d14' };
    return { base: '#131313', line: '#232323', edge: '#070707' };
  }

  function drawScene() {
    hits = [];
    var accent = (state && state.settings.accent) || '#FFD400';
    var fc = floorColors();

    // background
    var g = ctx.createRadialGradient(W * 0.5, H * 0.35, 40, W * 0.5, H * 0.5, Math.max(W, H) * 0.85);
    g.addColorStop(0, '#111111');
    g.addColorStop(1, '#050505');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // floor
    var A = project(0, 0, 0), B = project(ROOM.w, 0, 0), C = project(ROOM.w, ROOM.d, 0), D = project(0, ROOM.d, 0);
    poly([A, B, C, D], fc.base, fc.edge, 2);
    ctx.save();
    ctx.strokeStyle = fc.line;
    ctx.lineWidth = 1;
    for (var i = 0; i <= ROOM.w; i += 0.95) {
      var a = project(i, 0, 0.005), b = project(i, ROOM.d, 0.005);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    for (var j = 0; j <= ROOM.d; j += 0.95) {
      var c = project(0, j, 0.005), d2 = project(ROOM.w, j, 0.005);
      ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(d2.x, d2.y); ctx.stroke();
    }
    ctx.restore();

    // rugs (department zones)
    state.departments.forEach(function (dep) {
      var isSel = selected && selected.type === 'dept' && selected.id === dep.id;
      drawRug(dep.x, dep.y, 2.7, 2.3, dep.color, isSel ? 0.2 : 0.1, isSel);
      hits.push(rugHit(dep));
    });

    // meeting room rug + entrance mat
    drawRug(4.75, 3.55, 2.5, 1.7, '#FFFFFF', 0.05, selected && selected.type === 'meeting');
    var mat = project(8.25, 7.5, 0.012);
    hits.push({ type: 'meeting', id: 'meeting', x: mat.x - 40, y: mat.y - 14, w: 80, h: 28 });

    // walls
    var wallCol = state.settings.floor === 'blueprint' ? '#16394b' : state.settings.floor === 'wood' ? '#33261a' : '#242424';
    drawBox(ROOM.w / 2, 0.06, ROOM.w, 0.12, ROOM.wallH, 0, wallCol);
    drawBox(ROOM.w / 2, 0.06, ROOM.w, 0.16, 0.06, ROOM.wallH, shade(accent, 0.75));
    drawBox(0.06, ROOM.d / 2, 0.12, ROOM.d, ROOM.wallH, 0, shade(wallCol, 0.88));
    drawBox(0.06, ROOM.d / 2, 0.16, ROOM.d, 0.06, ROOM.wallH, shade(accent, 0.6));

    // wall sign
    textBillboard(ROOM.w / 2, 0.12, 1.95, (state.settings.company || 'KarimVerse'), { size: 20, pill: true, pillBg: 'rgba(255,212,0,0.12)', pillLine: rgba(accent, 0.6), color: accent });

    // task board on the back wall (drawn in perspective)
    var boardX = 6.9, boardW = 2.4, boardH = 1.0, boardZ = 0.72, boardY = 0.16;
    var bx0 = boardX - boardW / 2, bx1 = boardX + boardW / 2;
    var bTL = project(bx0, boardY, boardZ + boardH), bTR = project(bx1, boardY, boardZ + boardH);
    var bBL = project(bx0, boardY, boardZ), bBR = project(bx1, boardY, boardZ);
    function onBoard(u, v) {
      return {
        x: bTL.x + (bTR.x - bTL.x) * u + (bBL.x - bTL.x) * v,
        y: bTL.y + (bTR.y - bTL.y) * u + (bBL.y - bTL.y) * v
      };
    }
    poly([bTL, bTR, bBR, bBL], '#0c0c0c', rgba(accent, 0.7), 2);
    var counts = ['new', 'active', 'review', 'done'].map(function (st) {
      return state.tasks.filter(function (t) { return t.status === st; }).length;
    });
    var maxC = Math.max.apply(null, counts.concat([1]));
    for (var k = 0; k < 4; k++) {
      var u0 = 0.07 + k * 0.235, u1 = u0 + 0.17;
      var v1 = 0.86, v0 = 0.86 - (counts[k] / maxC) * 0.66;
      if (counts[k] === 0) v0 = 0.83;
      poly([onBoard(u0, v0), onBoard(u1, v0), onBoard(u1, v1), onBoard(u0, v1)], KV.STATUS[k].color, null);
    }
    var bt = onBoard(0.5, -0.16);
    ctx.save();
    ctx.font = '700 12px "Segoe UI", Tahoma, sans-serif';
    ctx.textAlign = 'center';
    ctx.direction = 'rtl';
    ctx.fillStyle = '#F5F5F5';
    ctx.fillText('لوحة المهام', bt.x, bt.y - 6);
    ctx.restore();
    var bq = [bTL, bTR, bBR, bBL];
    hits.push({
      type: 'board', id: 'board',
      x: Math.min.apply(null, bq.map(function (p) { return p.x; })) - 6,
      y: Math.min.apply(null, bq.map(function (p) { return p.y; })) - 24,
      w: Math.max.apply(null, bq.map(function (p) { return p.x; })) - Math.min.apply(null, bq.map(function (p) { return p.x; })) + 12,
      h: Math.max.apply(null, bq.map(function (p) { return p.y; })) - Math.min.apply(null, bq.map(function (p) { return p.y; })) + 30
    });

    // reception counter
    var rec = { x: 8.25, y: 6.05 };
    var recD = project(rec.x, rec.y, 0);
    pushObject(recD.d, function () {
      drawBox(rec.x, rec.y, 1.5, 0.62, 0.55, 0, '#2a2a2a');
      drawBox(rec.x, rec.y - 0.1, 1.3, 0.42, 0.06, 0.56, shade(accent, 0.9));
      drawBox(rec.x + 0.55, rec.y + 0.1, 0.22, 0.3, 0.5, 0, '#3a3a3a');
      textBillboard(rec.x, rec.y, 0.85, 'استقبال', { size: 12, pill: true, color: '#EDEDED' });
    });
    hits.push({ type: 'reception', id: 'reception', x: recD.x - 60, y: recD.y - 70, w: 120, h: 80 });

    // meeting table + chairs
    var mt = { x: 4.75, y: 3.55 };
    var mtD = project(mt.x, mt.y, 0);
    pushObject(mtD.d, function () {
      drawBox(mt.x, mt.y, 1.9, 0.9, 0.06, 0.68, '#3a2f1e');
      drawBox(mt.x, mt.y, 0.3, 0.3, 0.68, 0, '#241d13');
      [-0.75, 0.75].forEach(function (dx) {
        drawBox(mt.x + dx, mt.y - 0.75, 0.42, 0.42, 0.42, 0, '#2f2f2f');
        drawBox(mt.x + dx, mt.y + 0.75, 0.42, 0.42, 0.42, 0, '#2f2f2f');
      });
      textBillboard(mt.x, mt.y, 1.38, 'غرفة الاجتماعات', { size: 12, pill: true, color: '#EDEDED' });
    });

    // department desks + members
    state.departments.forEach(function (dep) {
      var mem = state.members.filter(function (m) { return m.deptId === dep.id; });
      var n = Math.max(1, Math.min(4, mem.length));
      var slots = n === 1 ? [[0, 0]] : n === 2 ? [[-0.6, 0], [0.6, 0]] : [[-0.62, -0.35], [0.62, -0.35], [-0.62, 0.55], [0.62, 0.55]];
      var isSel = selected && selected.type === 'dept' && selected.id === dep.id;
      var deskD = project(dep.x, dep.y, 0);
      pushObject(deskD.d - 0.001, function () {
        slots.forEach(function (s) {
          var dx = dep.x + s[0], dy = dep.y + s[1];
          drawBox(dx, dy, 1.0, 0.55, 0.62, 0, '#262626', { glow: isSel ? rgba(dep.color, 0.5) : null });
          drawBox(dx, dy - 0.08, 0.34, 0.05, 0.26, 0.63, '#101010'); // monitor
          drawBox(dx - 0.32, dy + 0.22, 0.3, 0.3, 0.36, 0, '#1f1f1f'); // chair
        });
      });
      // partitions when layout = rooms
      if (state.settings.layout === 'rooms') {
        var partD = project(dep.x, dep.y, 0);
        pushObject(partD.d - 0.02, function () {
          drawBox(dep.x, dep.y - 1.12, 2.72, 0.07, 0.95, 0, shade(dep.color, 0.55));
          drawBox(dep.x - 1.36, dep.y, 0.07, 2.32, 0.95, 0, shade(dep.color, 0.45));
        });
      }
      // department sign
      var signD = project(dep.x, dep.y, 0);
      pushObject(signD.d, function () {
        textBillboard(dep.x, dep.y, 2.05, dep.name, {
          size: 13, pill: true,
          pillBg: isSel ? dep.color : 'rgba(10,10,10,0.85)',
          color: isSel ? '#0A0A0A' : dep.color,
          pillLine: rgba(dep.color, 0.55)
        });
      });
      // members
      mem.forEach(function (m, idx) {
        var s = slots[idx % slots.length];
        var mx = dep.x + s[0] + (idx >= slots.length ? 0.5 : 0);
        var my = dep.y + s[1] + 0.52;
        m._ci = state.members.indexOf(m);
        var pD = project(mx, my, 0);
        var isWorking = !!(state.ui && state.ui.working && state.ui.working.ownerId === m.id);
        var mv = agentPos(m, mx, my, isWorking);
        pushObject(pD.d + 0.002, function () { drawFigure(m, mv.x, mv.y, mv.bob, isWorking); });
      });
    });

    // plants
    [[0.55, 0.55], [8.95, 0.6], [0.55, 7.5]].forEach(function (pt) {
      var d = project(pt[0], pt[1], 0);
      pushObject(d.d, function () {
        drawBox(pt[0], pt[1], 0.32, 0.32, 0.3, 0, '#3a2a1c');
        var p = project(pt[0], pt[1], 0.75);
        ctx.save();
        ctx.fillStyle = '#2f6b3d';
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, cam.scale * 0.2, cam.scale * 0.26, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#3f8a4f';
        ctx.beginPath();
        ctx.ellipse(p.x - cam.scale * 0.06, p.y - cam.scale * 0.05, cam.scale * 0.13, cam.scale * 0.17, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
    });

    // sort + draw objects
    objects.sort(function (a, b) { return a.d - b.d; });
    objects.forEach(function (o) { o.draw(); });
    objects = [];
  }

  var objects = [];
  function pushObject(d, draw) { objects.push({ d: d, draw: draw }); }

  function rugHit(dep) {
    var c = project(dep.x, dep.y, 0.02);
    return { type: 'dept', id: dep.id, x: c.x - cam.scale * 1.2, y: c.y - cam.scale * 0.8, w: cam.scale * 2.4, h: cam.scale * 1.6 };
  }

  /* ---------- camera / layout ---------- */
  function fit() {
    var saved = cam.scale;
    cam.scale = 1; originX = 0; originY = 0;
    var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    [[0, 0], [ROOM.w, 0], [ROOM.w, ROOM.d], [0, ROOM.d]].forEach(function (p) {
      [0, ROOM.wallH].forEach(function (z) {
        var q = projectRaw(p[0], p[1], z);
        if (q.x < minX) minX = q.x; if (q.x > maxX) maxX = q.x;
        if (q.y < minY) minY = q.y; if (q.y > maxY) maxY = q.y;
      });
    });
    cam.scale = saved;
    var rw = Math.max(0.001, maxX - minX), rh = Math.max(0.001, maxY - minY);
    var pad = Math.min(34, W * 0.035);
    var base = Math.min((W - pad * 2) / rw, (H - pad) / rh) * 1.12;
    cam.scale = Math.max(12, base * cam.zoom);
    originX = W / 2 - ((minX + maxX) / 2) * cam.scale;
    originY = H / 2 - ((minY + maxY) / 2) * cam.scale;
  }
  function projectRaw(x, y, z) {
    var cyw = Math.cos(cam.yaw), syw = Math.sin(cam.yaw);
    var x1 = x * cyw - y * syw;
    var y1 = x * syw + y * cyw;
    var cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    return { x: x1 * cam.scale, y: (y1 * cp - z * sp) * cam.scale };
  }

  /* if the office cannot be drawn on this device (no 2d context, a draw error,
     or nothing on screen after a moment) hand over to the 2D board with a message */
  function fail(reason) {
    if (failed) return;
    failed = true;
    if (raf) { cancelAnimationFrame(raf); raf = null; }
    if (watchdog) { clearTimeout(watchdog); watchdog = null; }
    try {
      if (window.KV && typeof KV.ui3DFail === 'function') KV.ui3DFail(reason);
    } catch (e) { console.error('3D fallback failed', e); }
  }

  function resize() {
    if (!canvas || !host) return;
    var r = host.getBoundingClientRect();
    W = Math.max(320, Math.round(r.width));
    H = Math.max(320, Math.round(r.height));
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fit();
    needFit = false;
    dirty = true;
  }

  function draw() {
    if (!ctx) return;
    if (needFit) { fit(); needFit = false; }
    ctx.clearRect(0, 0, W, H);
    drew = true;
    if (!state) { dirty = false; return; }
    drawScene();
    drawMinimap();
    dirty = false;
  }

  function loop(ts) {
    if (canvas && !document.body.contains(canvas)) { raf = null; return; }
    raf = requestAnimationFrame(loop);
    if (document.hidden) return;                       /* no work while the tab is in the background */
    var now = ts || (window.performance && performance.now ? performance.now() : Date.now());
    if (!motion.last) motion.last = now;
    var dt = now - motion.last;
    if (dt < motion.frame) return;                     /* capped at ~30fps so his phone keeps up */
    motion.last = now - (dt % motion.frame);
    motion.t = now;
    if (!dirty && motion.reduced) return;              /* reduced motion: only redraw when something changed */
    try {
      draw();
    } catch (e) {
      drawErrors += 1;
      console.error('office draw failed', e);
      if (drawErrors >= 3) fail('draw-error');
    }
  }
  function invalidate() { dirty = true; needFit = true; }

  /* ---------- minimap ---------- */
  var mini = null;
  function drawMinimap() {
    if (!mini) return;
    var mctx = mini.getContext('2d');
    var mw = mini.width, mh = mini.height;
    mctx.clearRect(0, 0, mw, mh);
    mctx.fillStyle = 'rgba(10,10,10,0.7)';
    mctx.fillRect(0, 0, mw, mh);
    var pad = 8;
    var sx = (mw - pad * 2) / ROOM.w, sy = (mh - pad * 2) / ROOM.d;
    // note: minimap is north-up (y=0 at top)
    function mp(x, y) { return { x: pad + x * sx, y: pad + y * sy }; }
    mctx.strokeStyle = 'rgba(255,255,255,0.18)';
    mctx.strokeRect(pad, pad, ROOM.w * sx, ROOM.d * sy);
    state.departments.forEach(function (dep) {
      var p = mp(dep.x, dep.y);
      var sel = selected && selected.type === 'dept' && selected.id === dep.id;
      mctx.fillStyle = dep.color;
      mctx.globalAlpha = sel ? 0.95 : 0.45;
      mctx.fillRect(p.x - 1.25 * sx, p.y - 1.1 * sy, 2.5 * sx, 2.2 * sy);
      mctx.globalAlpha = 1;
      if (sel) {
        mctx.strokeStyle = dep.color;
        mctx.lineWidth = 2;
        mctx.strokeRect(p.x - 1.25 * sx, p.y - 1.1 * sy, 2.5 * sx, 2.2 * sy);
      }
    });
    var mcx = mp(4.75, 3.55);
    mctx.strokeStyle = 'rgba(255,255,255,0.35)';
    mctx.lineWidth = 1;
    mctx.strokeRect(mcx.x - 1.1 * sx, mcx.y - 0.75 * sy, 2.2 * sx, 1.5 * sy);
    state.members.forEach(function (m, mi) {
      var dep = state.departments.filter(function (d) { return d.id === m.deptId; })[0];
      if (!dep) return;
      var p = mp(dep.x + ((mi % 3) - 1) * 0.45, dep.y + (Math.floor(mi / 3) % 2) * 0.4);
      mctx.fillStyle = '#F5F5F5';
      mctx.beginPath();
      mctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
      mctx.fill();
    });
    mctx.fillStyle = 'rgba(255,255,255,0.35)';
    mctx.font = '9px Tahoma';
    mctx.textAlign = 'center';
    mctx.direction = 'rtl';
    mctx.fillText('خريطة المقر', mw / 2, mh - 1);
  }

  /* ---------- input ---------- */
  function hitAt(x, y) {
    for (var i = hits.length - 1; i >= 0; i--) {
      var h = hits[i];
      if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h;
    }
    return null;
  }

  function bind() {
    canvas.addEventListener('pointerdown', function (e) {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        drag = { x: e.clientX, y: e.clientY, yaw: cam.yaw, pitch: cam.pitch, moved: false };
      } else if (pointers.size === 2) {
        var pts = Array.from(pointers.values());
        pinch = { dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), zoom: cam.zoom };
        drag = null;
      }
    });
    canvas.addEventListener('pointermove', function (e) {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        var pts = Array.from(pointers.values());
        var d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        cam.zoom = Math.max(0.55, Math.min(2.6, pinch.zoom * (d / pinch.dist)));
        invalidate();
        return;
      }
      if (drag) {
        var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
        cam.yaw = drag.yaw + dx * 0.007;
        cam.pitch = Math.max(0.28, Math.min(1.2, drag.pitch + dy * 0.004));
        invalidate();
        return;
      }
      var r = canvas.getBoundingClientRect();
      var h = hitAt(e.clientX - r.left, e.clientY - r.top);
      var changed = (h && h.type) + ':' + (h && h.id) !== (hovered && hovered.type) + ':' + (hovered && hovered.id);
      hovered = h;
      canvas.style.cursor = h ? 'pointer' : 'grab';
      if (changed) invalidate();
    });
    function endPointer(e) {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (drag && !drag.moved) {
        var r = canvas.getBoundingClientRect();
        var h = hitAt(e.clientX - r.left, e.clientY - r.top);
        if (h) {
          selected = { type: h.type, id: h.id };
          invalidate();
          if (KV.office && KV.office.onPick) KV.office.onPick(h);
        } else {
          selected = null;
          invalidate();
          if (KV.office && KV.office.onPick) KV.office.onPick(null);
        }
      }
      drag = null;
    }
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('pointerleave', function (e) { pointers.delete(e.pointerId); });
    canvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      cam.zoom = Math.max(0.55, Math.min(2.6, cam.zoom * (1 - e.deltaY * 0.0012)));
      invalidate();
    }, { passive: false });
  }

  /* ---------- api ---------- */
  var api = {
    mount: function (el, minimapEl) {
      host = el;
      canvas = el.querySelector('canvas');
      mini = minimapEl || null;
      failed = false; drew = false; drawErrors = 0;
      if (!canvas) return fail('no-canvas');
      try { ctx = canvas.getContext('2d'); } catch (e) { ctx = null; }
      if (!ctx) return fail('no-2d-context');
      try {
        resize();
        draw();
      } catch (e) {
        console.error('office mount failed', e);
        return fail('mount-error');
      }
      bind();
      if (raf) cancelAnimationFrame(raf);
      loop();
      if (ro) ro.disconnect();
      if (window.ResizeObserver) { ro = new ResizeObserver(function () { resize(); }); ro.observe(host); }
      if (!winBound) { window.addEventListener('resize', resize); winBound = true; }
      if (watchdog) clearTimeout(watchdog);
      watchdog = setTimeout(function () {
        watchdog = null;
        var w = canvas ? canvas.width : 0, h = canvas ? canvas.height : 0;
        if (!drew || w < 2 || h < 2) fail('no-frame');
      }, 2500);
    },
    setState: function (s) { state = s; invalidate(); },
    select: function (sel) { selected = sel; invalidate(); },
    zoom: function (f) { cam.zoom = Math.max(0.55, Math.min(2.6, cam.zoom * f)); invalidate(); },
    rotate: function (d) { cam.yaw += d; invalidate(); },
    reset: function () { cam.yaw = 0.52; cam.pitch = 0.62; cam.zoom = 1; invalidate(); },
    resize: resize,
    invalidate: invalidate,
    onPick: null,
    get selected() { return selected; }
  };
  KV.office = api;
})();
