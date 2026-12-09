'use strict';
/* KarimVerse — UI shell, office views, task board */
(function () {
  var KV = (window.KV = window.KV || {});
  var S = KV.store, esc = KV.util.esc, U = KV.util;
  var UI = (KV.UI = {});

  /* ---------- small helpers ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  UI.toast = function (msg, kind) {
    var root = document.getElementById('toast-root');
    if (!root) return;
    var t = document.createElement('div');
    t.className = 'toast ' + (kind || 'ok');
    t.textContent = msg;
    root.appendChild(t);
    setTimeout(function () { t.classList.add('show'); }, 10);
    setTimeout(function () {
      t.classList.remove('show');
      setTimeout(function () { t.remove(); }, 250);
    }, 3200);
  };

  UI.closeModal = function () {
    var root = document.getElementById('modal-root');
    if (root) root.innerHTML = '';
    document.body.classList.remove('modal-open');
  };

  UI.modal = function (opts) {
    var root = document.getElementById('modal-root');
    var body = opts.body || '';
    root.innerHTML =
      '<div class="scrim" data-act="close-modal"></div>' +
      '<div class="modal ' + (opts.size || '') + '" role="dialog" aria-modal="true">' +
      '<header class="modal-head"><h2>' + esc(opts.title) + '</h2><button class="icon-btn" data-act="close-modal" aria-label="إغلاق">✕</button></header>' +
      '<form class="modal-body" data-form="' + esc(opts.form || 'generic') + '">' + body +
      (opts.submit === false ? '' : '<footer class="modal-foot">' +
        '<button type="button" class="btn ghost" data-act="close-modal">إلغاء</button>' +
        '<button type="submit" class="btn primary ' + (opts.danger ? 'danger' : '') + '">' + esc(opts.submitLabel || 'حفظ') + '</button>' +
        '</footer>') +
      '</form></div>';
    document.body.classList.add('modal-open');
    var first = $('input,textarea,select', root);
    if (first) setTimeout(function () { first.focus(); }, 60);
  };

  var currentDrawer = null;
  UI.refreshDrawer = function () {
    if (!currentDrawer) return;
    var d = currentDrawer;
    if (d.type === 'member') UI.openMember(d.id);
    else if (d.type === 'task') UI.openTask(d.id);
    else if (d.type === 'dept') UI.openDept(d.id);
  };
  UI.drawer = function (html) {
    var d = document.getElementById('drawer');
    var scrim = document.getElementById('scrim');
    d.innerHTML = html;
    d.hidden = false;
    scrim.hidden = false;
    requestAnimationFrame(function () { d.classList.add('open'); });
  };
  UI.closeDrawer = function () {
    currentDrawer = null;
    var d = document.getElementById('drawer');
    var scrim = document.getElementById('scrim');
    if (!d) return;
    d.classList.remove('open');
    scrim.hidden = true;
    setTimeout(function () { d.hidden = true; d.innerHTML = ''; }, 180);
  };

  UI.field = function (label, inner, hint) {
    return '<label class="field"><span>' + esc(label) + '</span>' + inner +
      (hint ? '<small class="hint">' + esc(hint) + '</small>' : '') + '</label>';
  };
  UI.input = function (name, value, type, extra) {
    return '<input class="inp" name="' + name + '" type="' + (type || 'text') + '" value="' + esc(value == null ? '' : value) + '" ' + (extra || '') + '>';
  };
  UI.textarea = function (name, value, rows) {
    return '<textarea class="inp" name="' + name + '" rows="' + (rows || 3) + '">' + esc(value || '') + '</textarea>';
  };
  UI.select = function (name, options, value) {
    return '<select class="inp" name="' + name + '">' + options.map(function (o) {
      var v = o.value != null ? o.value : o, l = o.label != null ? o.label : o;
      return '<option value="' + esc(v) + '"' + (String(v) === String(value) ? ' selected' : '') + '>' + esc(l) + '</option>';
    }).join('') + '</select>';
  };

  function typeBadge(m) {
    var t = KV.TYPES[m.type] || KV.TYPES.demo;
    var cls = m.type === 'human' ? 'b-human' : m.type === 'ai' ? 'b-ai' : 'b-demo';
    var label = t.label;
    if (m.type === 'ai') label += m.connected ? ' · متصل' : ' · غير متصل';
    return '<span class="badge ' + cls + '">' + esc(label) + '</span>';
  }
  UI.typeBadge = typeBadge;

  function statusPill(id) {
    var s = S.statusMeta(id);
    return '<span class="pill" style="--pc:' + s.color + '">' + esc(s.label) + '</span>';
  }
  UI.statusPill = statusPill;

  function dueMeta(t) {
    var today = U.todayISO();
    if (!t.due) return { text: 'بدون موعد', cls: '' };
    if (t.status === 'done') return { text: U.fmtDate(t.due), cls: '' };
    var diff = U.daysBetween(t.due, today);
    if (diff > 0) return { text: 'متأخر ' + diff + (diff === 1 ? ' يوم' : ' يوم'), cls: 'late' };
    if (diff === 0) return { text: 'النهارده', cls: 'today' };
    if (diff === -1) return { text: 'بكرة', cls: '' };
    return { text: U.fmtDate(t.due), cls: '' };
  }
  UI.dueMeta = dueMeta;

  function avatar(m, size) {
    var col = m.color || deptColor(m.deptId) || '#FFD400';
    var init = (m.name || '؟').trim().charAt(0);
    return '<span class="avatar ' + (m.type === 'demo' ? 'av-demo' : m.type === 'ai' ? 'av-ai' : 'av-human') + '" style="--ac:' + col + ';--sz:' + (size || 34) + 'px">' + esc(init) + '</span>';
  }
  UI.avatar = avatar;
  function deptColor(id) { var d = S.dept(id); return d ? d.color : null; }

  /* ---------- shell ---------- */
  var NAV = [
    { id: 'office', label: 'المقر', icon: '⌂' },
    { id: 'tasks', label: 'المهام', icon: '☑' },
    { id: 'today', label: 'اليوم', icon: '☀' },
    { id: 'leads', label: 'العملاء', icon: '◎' },
    { id: 'team', label: 'الفريق', icon: '⚇' },
    { id: 'settings', label: 'الإعدادات', icon: '⚙' }
  ];

  function visibleNav() {
    var st = S.state;
    if (st.session.role === 'client') return [{ id: 'project', label: 'مشروعي', icon: '▤' }];
    if (st.session.role === 'team') return NAV.filter(function (n) { return ['office', 'tasks', 'today', 'team'].indexOf(n.id) !== -1; });
    return NAV.filter(function (n) { return n.id !== 'leads' || st.settings.showLeads; });
  }

  UI.renderTopbar = function () {
    var st = S.state;
    var role = st.session.role;
    var roleLabel = S.sessionLabel();
    var mode = st.ui.mode === '2d' ? '2D' : '3D';
    var el = document.getElementById('topbar');
    el.innerHTML =
      '<div class="brand">' +
        '<div class="brand-mark">' + esc((st.settings.company || 'KV').slice(0, 2).toUpperCase()) + '</div>' +
        '<div class="brand-txt"><strong>' + esc(st.settings.company) + '</strong>' +
        '<span>' + esc(st.settings.tagline || 'مقر افتراضي') + ' · نسخة تجريبية</span></div>' +
      '</div>' +
      '<div class="top-actions">' +
        (role === 'owner' ? '<button class="chip" data-act="toggle-view" title="بدّل بين المقر 3D واللوحة 2D">' + mode + ' / ' + (mode === '3D' ? '2D' : '3D') + '</button>' : '') +
        '<button class="chip role-chip" data-act="session"><span class="dot-role"></span>' + esc(roleLabel) + ' <span class="caret">▾</span></button>' +
      '</div>';
  };

  UI.renderTabs = function () {
    var st = S.state, cur = st.ui.view;
    var items = visibleNav();
    if (items.every(function (i) { return i.id !== cur; })) { cur = items[0].id; st.ui.view = cur; }
    document.getElementById('tabs').innerHTML = items.map(function (n) {
      return '<button class="tab' + (n.id === cur ? ' active' : '') + '" data-act="nav:' + n.id + '">' + n.label + '</button>';
    }).join('');
    document.getElementById('bottomnav').innerHTML = items.map(function (n) {
      return '<button class="bn' + (n.id === cur ? ' active' : '') + '" data-act="nav:' + n.id + '"><span class="bn-ico">' + n.icon + '</span><span>' + n.label + '</span></button>';
    }).join('');
  };

  /* ---------- office ---------- */
  function quickNavHTML() {
    var st = S.state;
    var depts = st.departments.map(function (d) {
      var n = st.members.filter(function (m) { return m.deptId === d.id; }).length;
      return '<button class="qn-chip" data-act="open-dept:' + d.id + '"><i style="background:' + d.color + '"></i>' + esc(d.name) + ' <b>' + n + '</b></button>';
    }).join('');
    var mem = st.members.map(function (m) {
      var av = m.availability === 'available' ? 'av-on' : m.availability === 'busy' ? 'av-busy' : 'av-away';
      return '<button class="qn-chip qn-person" data-act="open-member:' + m.id + '"><i class="' + av + '"></i>' + esc(m.name) + '</button>';
    }).join('');
    return '<div class="qn-group"><span class="qn-title">الأقسام</span>' + depts + '</div>' +
      '<div class="qn-group"><span class="qn-title">الفريق</span>' + mem + '</div>';
  }

  /* called by the 3D renderer when it cannot draw on this device */
  KV.ui3DFail = function (reason) {
    var st = S.state;
    var was3D = st.ui.mode !== '2d';
    st.ui.mode = '2d';
    st.ui.officeFail = reason || 'unknown';
    S.commit();
    if (was3D) UI.toast('المقر 3D مش قادر يرسم على الجهاز ده — فتحنالك لوحة 2D', 'warn');
  };

  UI.renderOffice = function () {
    var st = S.state;
    if (st.ui.mode === '2d') return renderOffice2D();
    return '<section class="office-view" id="office-host">' +
      '<canvas id="office-canvas"></canvas>' +
      '<div class="hud hud-top">' +
        '<div class="minimap-card"><canvas id="minimap" width="176" height="126"></canvas></div>' +
        '<div class="office-controls">' +
          '<button class="ctl" data-act="office-zoom-in" aria-label="تكبير">＋</button>' +
          '<button class="ctl" data-act="office-zoom-out" aria-label="تصغير">－</button>' +
          '<button class="ctl" data-act="office-rot-l" aria-label="تدوير">↺</button>' +
          '<button class="ctl" data-act="office-rot-r" aria-label="تدوير">↻</button>' +
          '<button class="ctl wide" data-act="office-reset">إعادة الضبط</button>' +
        '</div>' +
      '</div>' +
      '<div class="hud hud-bottom' + (st.ui.quickNav ? '' : ' collapsed') + '">' +
        '<button class="qn-toggle" data-act="toggle-quicknav">' + (st.ui.quickNav ? 'إخفاء القائمة' : 'قائمة سريعة') + '</button>' +
        '<div class="quicknav">' + quickNavHTML() + '</div>' +
      '</div>' +
      '<p class="office-hint">اسحب لتدوير المقر · عجلة الماوس أو إصبعين للتكبير · دوس على أي شخص أو قسم</p>' +
      '</section>';
  };

  function renderOffice2D() {
    var st = S.state;
    var zones = st.departments.map(function (d) {
      var mem = st.members.filter(function (m) { return m.deptId === d.id; });
      var tasks = st.tasks.filter(function (t) { return t.deptId === d.id && t.status !== 'done'; });
      var counts = KV.STATUS.map(function (s) {
        var c = st.tasks.filter(function (t) { return t.deptId === d.id && t.status === s.id; }).length;
        return c ? '<span class="mini-count" style="--pc:' + s.color + '">' + s.label + ' ' + c + '</span>' : '';
      }).join('');
      return '<article class="zone" style="--zc:' + d.color + '">' +
        '<header class="zone-head"><span class="zone-dot"></span><h3>' + esc(d.name) + '</h3>' +
        '<button class="link" data-act="open-dept:' + d.id + '">تفاصيل</button></header>' +
        '<p class="zone-desc">' + esc(d.desc || '') + '</p>' +
        '<div class="zone-members">' + (mem.length ? mem.map(function (m) {
          return '<button class="member-chip" data-act="open-member:' + m.id + '">' + avatar(m, 24) + esc(m.name) + typeBadge(m) + '</button>';
        }).join('') : '<span class="muted">مفيش حد في القسم ده</span>') + '</div>' +
        '<div class="mini-counts">' + counts + '</div>' +
        '<div class="zone-tasks">' + (tasks.length ? tasks.slice(0, 4).map(function (t) {
          return '<button class="zone-task" data-act="open-task:' + t.id + '"><span class="zt-title">' + esc(t.title) + '</span>' + statusPill(t.status) + '</button>';
        }).join('') : '<span class="muted">مفيش مهام مفتوحة</span>') + '</div>' +
        '</article>';
    }).join('');
    return '<section class="office2d">' +
      (st.ui.officeFail ? '<div class="office-warn"><strong>المقر 3D مش قادر يرسم على الجهاز ده</strong>' +
        '<span>فتحنا لك لوحة 2D بنفس الوظائف. تقدر تجرب 3D تاني من زرار «3D / 2D» فوق.</span></div>' : '') +
      '<div class="office2d-head"><div><h2>لوحة المقر 2D</h2><p class="muted">نفس الوظائف بالكامل — أخف على الموبايل والأجهزة البطيئة</p></div>' +
      '<button class="btn ghost" data-act="toggle-view">افتح المقر 3D</button></div>' +
      '<div class="zones">' + zones + '</div>' +
      '<div class="zone meeting-zone"><header class="zone-head"><span class="zone-dot" style="background:#9CA3AF"></span><h3>غرفة الاجتماعات</h3></header>' +
      '<p class="zone-desc">مكان مراجعة التسليم والقرارات اللي محتاجة كريم.</p>' +
      '<div class="zone-tasks">' + st.tasks.filter(function (t) { return t.status === 'review'; }).map(function (t) {
        return '<button class="zone-task" data-act="open-task:' + t.id + '"><span class="zt-title">' + esc(t.title) + '</span>' + statusPill(t.status) + '</button>';
      }).join('') + '</div></div>' +
      '</section>';
  }

  /* ---------- tasks ---------- */
  UI.renderTasks = function () {
    var st = S.state;
    var deptF = st.ui.taskDept, ownerF = st.ui.taskOwner;
    var list = st.tasks.filter(function (t) {
      if (deptF !== 'all' && t.deptId !== deptF) return false;
      if (ownerF !== 'all' && t.ownerId !== ownerF) return false;
      if (st.session.role === 'team' && t.ownerId !== st.session.memberId) return false;
      return true;
    });
    var deptOpts = [{ value: 'all', label: 'كل الأقسام' }].concat(st.departments.map(function (d) { return { value: d.id, label: d.name }; }));
    var ownerOpts = [{ value: 'all', label: 'كل الفريق' }].concat(st.members.map(function (m) { return { value: m.id, label: m.name }; }));
    var cols = KV.STATUS.map(function (s) {
      var items = list.filter(function (t) { return t.status === s.id; });
      return '<div class="kcol" data-drop="' + s.id + '">' +
        '<header class="kcol-head"><span class="kdot" style="background:' + s.color + '"></span><h3>' + s.label + '</h3><b>' + items.length + '</b></header>' +
        '<div class="kcol-body">' + (items.length ? items.map(taskCard).join('') : '<p class="kempty">مفيش مهام هنا</p>') + '</div>' +
        '</div>';
    }).join('');

    return '<section class="tasks-view">' +
      '<div class="view-head">' +
        '<div><h2>لوحة المهام</h2><p class="muted">اسحب الكارت بين الأعمدة، أو افتح المهمة وانقلها من جوه.</p></div>' +
        '<div class="head-actions">' +
          '<select class="inp sm" data-act="filter-dept">' + deptOpts.map(function (o) { return '<option value="' + esc(o.value) + '"' + (o.value === deptF ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('') + '</select>' +
          '<select class="inp sm" data-act="filter-owner">' + ownerOpts.map(function (o) { return '<option value="' + esc(o.value) + '"' + (o.value === ownerF ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('') + '</select>' +
          '<button class="btn" data-act="work-all">ابدأ الشغل</button>' +
          '<button class="btn primary" data-act="add-task">+ مهمة جديدة</button>' +
        '</div>' +
      '</div>' +
      '<div class="kanban">' + cols + '</div>' +
      '</section>';
  };

  function linkify(text) {
    return esc(text).replace(/(https?:\/\/[^\s<]+)/g, function (u) {
      return '<a href="' + u + '" target="_blank" rel="noopener">' + u + '</a>';
    }).replace(/\n/g, '<br>');
  }

  function taskCard(t) {
    var d = dueMeta(t);
    var m = S.member(t.ownerId);
    var ui = S.state.ui || {};
    var working = ui.working && ui.working.taskId === t.id;
    var err = ui.workError && ui.workError.taskId === t.id ? ui.workError.message : '';
    var canRun = t.status === 'new' || t.status === 'active';
    return '<article class="kcard' + (working ? ' working' : '') + '" draggable="true" data-task="' + t.id + '" data-act="open-task:' + t.id + '">' +
      '<div class="kc-top">' + statusPill(t.status) + '<span class="kc-due ' + d.cls + '">' + esc(d.text) + '</span></div>' +
      '<h4>' + esc(t.title) + '</h4>' +
      '<p class="kc-proj">' + esc(S.projectName(t.projectId)) + '</p>' +
      (t.output ? '<p class="kc-out">المطلوب: ' + esc(t.output) + '</p>' : '') +
      (t.deliverable ? '<p class="kc-del">التسليم: ' + esc(t.deliverable.slice(0, 150)) + (t.deliverable.length > 150 ? '…' : '') + '</p>' : '') +
      (t.checklist && t.checklist.length ? '<p class="kc-chk ' + (t.checklist.filter(function (c) { return c.ok; }).length === t.checklist.length ? 'ok' : 'no') + '">تحقق: ' + t.checklist.filter(function (c) { return c.ok; }).length + '/' + t.checklist.length + '</p>' : '') +
      (working ? '<p class="kc-work"><span class="kc-spin"></span> شغال دلوقتي…</p>' : '') +
      (err ? '<p class="kc-err">الموديل رجّع خطأ: ' + esc(err) + '</p>' : '') +
      '<footer class="kc-foot">' +
        '<span class="kc-owner">' + (m ? avatar(m, 22) + esc(m.name) : 'بدون مسؤول') + '</span>' +
        '<span class="kc-dept" style="--dc:' + (deptColor(t.deptId) || '#666') + '">' + esc(S.deptName(t.deptId)) + '</span>' +
      '</footer>' +
      (canRun ? '<button class="btn sm kc-run" data-act="work-task:' + t.id + '">' + (working ? 'شغال…' : 'ابدأ الشغل') + '</button>' : '') +
      '</article>';
  }

  /* ---------- drawers ---------- */
  UI.openMember = function (id) {
    var st = S.state, m = S.member(id);
    if (!m) return;
    currentDrawer = { type: 'member', id: id };
    var tasks = S.tasksOf(id);
    var open = tasks.filter(function (t) { return t.status !== 'done'; });
    var last = S.lastUpdateOf(id);
    var canManage = S.can('members') || (st.session.role === 'team' && st.session.memberId === id);
    var avOpts = Object.keys(KV.AVAIL).map(function (k) { return { value: k, label: KV.AVAIL[k] }; });
    var html = '<div class="drawer-head">' +
      '<div class="dh-left">' + avatar(m, 48) + '<div><h2>' + esc(m.name) + '</h2><p>' + esc(m.role) + '</p></div></div>' +
      '<button class="icon-btn" data-act="close-drawer">✕</button></div>' +
      '<div class="drawer-badges">' + typeBadge(m) +
        '<span class="badge b-dept" style="--dc:' + (deptColor(m.deptId) || '#666') + '">' + esc(S.deptName(m.deptId)) + '</span>' +
        '<span class="badge b-av ' + m.availability + '">' + esc(KV.AVAIL[m.availability] || '') + '</span></div>' +
      '<p class="type-hint">' + esc((KV.TYPES[m.type] || {}).hint || '') + '</p>' +
      '<section class="dsec"><h3>المسؤوليات</h3>' +
        (m.responsibilities && m.responsibilities.length ? '<ul class="resp">' + m.responsibilities.map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') + '</ul>' : '<p class="muted">مفيش مسؤوليات مسجلة</p>') +
      '</section>' +
      '<section class="dsec"><h3>المهام الحالية <b>' + open.length + '</b></h3>' +
        (open.length ? '<div class="dlist">' + open.map(function (t) {
          return '<button class="drow" data-act="open-task:' + t.id + '"><span class="dr-title">' + esc(t.title) + '</span>' + statusPill(t.status) + '</button>';
        }).join('') + '</div>' : '<p class="muted">مفيش مهام مفتوحة</p>') +
      '</section>' +
      '<section class="dsec"><h3>آخر تحديث</h3><p class="muted">' +
        (last ? esc(last.text) + ' · ' + esc(U.fmtWhen(last.at)) : 'مفيش تحديث مسجل') + '</p></section>' +
      '<section class="dsec"><h3>حالة التوفر</h3><p class="muted">بتتظبط بإيدك، مفيش مصدر حقيقي بيغيّرها.</p>' +
        '<div class="seg">' + avOpts.map(function (o) {
          return '<button class="seg-btn' + (m.availability === o.value ? ' on' : '') + '" data-act="set-avail:' + m.id + ':' + o.value + '"' + (canManage ? '' : ' disabled') + '>' + o.label + '</button>';
        }).join('') + '</div></section>' +
      '<footer class="drawer-foot">' +
        '<button class="btn primary" data-act="add-task:' + m.id + '"' + (S.can('tasks') ? '' : ' disabled') + '>أسند مهمة</button>' +
        (canManage ? '<button class="btn ghost" data-act="edit-member:' + m.id + '">تعديل</button>' : '') +
        (S.can('members') && m.id !== 'm-owner' ? '<button class="btn danger-ghost" data-act="del-member:' + m.id + '">حذف</button>' : '') +
      '</footer>';
    UI.drawer(html);
  };

  UI.openTask = function (id) {
    var t = S.task(id);
    if (!t) return;
    currentDrawer = { type: 'task', id: id };
    var d = dueMeta(t);
    var owner = S.member(t.ownerId);
    var nextOwner = t.nextOwnerId ? S.member(t.nextOwnerId) : null;
    var canMove = S.can('tasks') && (S.state.session.role !== 'team' || t.ownerId === S.state.session.memberId);
    var moves = KV.STATUS.filter(function (s) { return s.id !== t.status; }).map(function (s) {
      return '<button class="btn ghost sm" data-act="move:' + t.id + ':' + s.id + '"' + (canMove ? '' : ' disabled') + '>' + s.label + '</button>';
    }).join('');
    var hist = t.history.length ? t.history.slice().reverse().map(function (h) {
      return '<li class="tl">' +
        '<div class="tl-top"><span class="pill" style="--pc:' + S.statusMeta(h.from).color + '">' + S.statusMeta(h.from).label + '</span>' +
        '<span class="arrow">←</span><span class="pill" style="--pc:' + S.statusMeta(h.to).color + '">' + S.statusMeta(h.to).label + '</span></div>' +
        '<p class="tl-meta">' + esc(h.by || '') + ' · ' + esc(U.fmtWhen(h.at)) + '</p>' +
        (h.delivered ? '<p class="tl-del"><b>اتسلّم:</b> ' + esc(h.delivered) + '</p>' : '') +
        (h.nextOwnerId ? '<p class="tl-next"><b>الخطوة الجاية على:</b> ' + esc(S.memberName(h.nextOwnerId)) + '</p>' : '') +
        '</li>';
    }).join('') : '<p class="muted">مفيش تسليمات مسجلة</p>';

    var html = '<div class="drawer-head"><div class="dh-left"><div><h2>' + esc(t.title) + '</h2>' +
      '<p>' + esc(S.projectName(t.projectId)) + ' · ' + esc(S.deptName(t.deptId)) + '</p></div></div>' +
      '<button class="icon-btn" data-act="close-drawer">✕</button></div>' +
      '<div class="drawer-badges">' + statusPill(t.status) + '<span class="badge b-due ' + d.cls + '">' + esc(d.text) + '</span>' +
      (t.output ? '<span class="badge b-out">مطلوب</span>' : '') +
      (t.deliverable ? '<span class="badge b-deliv">تسليم</span>' : '') + '</div>' +
      '<section class="dsec"><h3>المطلوب من المهمة</h3><p>' + (t.output ? esc(t.output) : '<span class="muted">مش محدد</span>') + '</p></section>' +
      '<section class="dsec"><h3>التسليم</h3>' +
        (t.deliverable ? '<div class="deliv">' + esc(t.deliverable).replace(/\n/g, '<br>') + '</div>' : '<p class="muted">لسه مفيش تسليم</p>') +
        (t.sources ? '<div class="srcs"><b>المصادر:</b> ' + linkify(t.sources) + '</div>' : '') +
        (t.checklist && t.checklist.length ? '<ul class="chk">' + t.checklist.map(function (c) {
          return '<li class="' + (c.ok ? 'ok' : 'no') + '">' + (c.ok ? '✓' : '✕') + ' ' + esc(c.label) + '</li>';
        }).join('') + '</ul>' : '') +
        (t.reviewNote ? '<p class="rej-note"><b>سبب الرفض الأخير:</b> ' + esc(t.reviewNote) + '</p>' : '') +
      '</section>' +
      (t.status === 'review' && S.can('tasks') ?
        '<section class="dsec review-sec"><h3>المراجعة</h3>' +
          '<button class="btn primary wide" data-act="approve:' + t.id + '">اعتماد التسليم ✓</button>' +
          '<textarea id="reject-reason" class="rej-input" rows="3" placeholder="سبب الرفض — العامل هيعيد الشغل بناءً عليه"></textarea>' +
          '<button class="btn danger-ghost wide" data-act="reject:' + t.id + '">رفض وإعادة التنفيذ ↺</button>' +
        '</section>' : '') +
      '<section class="dsec"><h3>المسؤول عن التسليم</h3>' +
        '<button class="drow" data-act="open-member:' + t.ownerId + '">' + (owner ? avatar(owner, 28) + esc(owner.name) + typeBadge(owner) : 'بدون مسؤول') + '</button>' +
        (nextOwner ? '<p class="tl-next"><b>الخطوة الجاية على:</b> ' + esc(nextOwner.name) + '</p>' : '') +
      '</section>' +
      '<section class="dsec"><h3>النقل بين الحالات</h3><div class="move-row">' + moves + '</div>' +
        '<p class="hint">النقل لـ«بانتظار المراجعة» أو «مكتملة» بيسأل: إيه اللي اتسلّم ومين عليه الخطوة الجاية.</p></section>' +
      '<section class="dsec"><h3>سجل التسليم</h3><ul class="timeline">' + hist + '</ul></section>' +
      '<footer class="drawer-foot">' +
        (S.can('tasks') ? '<button class="btn primary" data-act="edit-task:' + t.id + '">تعديل</button>' : '') +
        (S.can('tasks') ? '<button class="btn danger-ghost" data-act="del-task:' + t.id + '">حذف</button>' : '') +
      '</footer>';
    UI.drawer(html);
  };

  UI.openDept = function (id) {
    var d = S.dept(id);
    if (!d) return;
    currentDrawer = { type: 'dept', id: id };
    var mem = S.state.members.filter(function (m) { return m.deptId === id; });
    var tasks = S.state.tasks.filter(function (t) { return t.deptId === id; });
    var open = tasks.filter(function (t) { return t.status !== 'done'; });
    var html = '<div class="drawer-head"><div class="dh-left"><span class="dept-swatch" style="background:' + d.color + '"></span>' +
      '<div><h2>' + esc(d.name) + '</h2><p>' + esc(d.desc || '') + '</p></div></div>' +
      '<button class="icon-btn" data-act="close-drawer">✕</button></div>' +
      '<div class="drawer-badges"><span class="badge b-dept" style="--dc:' + d.color + '">' + open.length + ' مهمة مفتوحة</span>' +
      '<span class="badge b-av available">' + mem.length + ' عضو</span></div>' +
      '<section class="dsec"><h3>الفريق</h3>' + (mem.length ? '<div class="dlist">' + mem.map(function (m) {
        return '<button class="drow" data-act="open-member:' + m.id + '">' + avatar(m, 28) + esc(m.name) + typeBadge(m) + '</button>';
      }).join('') + '</div>' : '<p class="muted">مفيش حد في القسم ده</p>') + '</section>' +
      '<section class="dsec"><h3>المهام</h3>' + (tasks.length ? '<div class="dlist">' + tasks.map(function (t) {
        return '<button class="drow" data-act="open-task:' + t.id + '"><span class="dr-title">' + esc(t.title) + '</span>' + statusPill(t.status) + '</button>';
      }).join('') + '</div>' : '<p class="muted">مفيش مهام</p>') + '</section>' +
      '<footer class="drawer-foot">' +
        (S.can('tasks') ? '<button class="btn primary" data-act="add-task-dept:' + d.id + '">مهمة للقسم</button>' : '') +
        (S.can('members') ? '<button class="btn ghost" data-act="edit-dept:' + d.id + '">تعديل القسم</button>' : '') +
      '</footer>';
    UI.drawer(html);
  };
})();
