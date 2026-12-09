'use strict';
/* KarimVerse — data layer: state, seed, actions, permissions, persistence */
(function () {
  var KV = (window.KV = window.KV || {});

  KV.KEY = 'karimverse.state.v1';                 /* legacy single key: dropped on load */
  KV.scope = 'anon';                               /* 'anon' or 'u:<user id>:o:<org id>' */
  KV.storageKey = function (scope) { return KV.KEY + '::' + (scope || KV.scope || 'anon'); };
  KV.VERSION = 1;

  KV.STATUS = [
    { id: 'new', label: 'جديدة', color: '#9CA3AF' },
    { id: 'active', label: 'قيد التنفيذ', color: '#FFD400' },
    { id: 'review', label: 'بانتظار المراجعة', color: '#FFA53B' },
    { id: 'done', label: 'مكتملة', color: '#4ADE80' }
  ];
  KV.STAGES = ['جديد', 'تم التواصل', 'رد', 'اجتماع', 'عرض سعر', 'عميل', 'مرفوض'];
  KV.TYPES = {
    demo: { label: 'شخصية عرض', hint: 'بيانات تجريبية قابلة للحذف — مش موظف حقيقي' },
    human: { label: 'موظف حقيقي', hint: 'له حساب ويشوف الشغل المسموح له' },
    ai: { label: 'مساعد AI', hint: 'بيتشاف كمساعد متصل بس لما يبقى مربوط فعليًا' }
  };
  KV.AVAIL = { available: 'متاح', busy: 'مشغول', away: 'بعيد' };

  KV.INTEGRATIONS = [
    { id: 'youtube', name: 'YouTube Studio', desc: 'رفع وجدولة الشورتس', icon: '▶' },
    { id: 'gumroad', name: 'Gumroad', desc: 'بيع المنتجات الرقمية', icon: 'G' },
    { id: 'nafezly', name: 'Nafezly', desc: 'عروض الشغل الحر', icon: 'N' },
    { id: 'githubpages', name: 'GitHub Pages', desc: 'نشر صفحات الديمو', icon: '⌥' },
    { id: 'gmail', name: 'Gmail', desc: 'إيميلات العملاء', icon: '✉' },
    { id: 'gdrive', name: 'Google Drive', desc: 'الملفات والمجلدات', icon: '▲' },
    { id: 'shopify', name: 'Shopify', desc: 'متاجر الدفع عند الاستلام', icon: 'S' }
  ];

  /* ---------- helpers ---------- */
  function uid(p) { return p + '-' + Math.random().toString(36).slice(2, 8); }

  /* explicit deletions are recorded so the sync layer can remove exactly those rows
     from the database (never "delete everything missing on this device") */
  function tombstone(kind, id) {
    state.deleted = state.deleted || { tasks: [], leads: [], members: [], departments: [], projects: [] };
    state.deleted[kind] = state.deleted[kind] || [];
    if (state.deleted[kind].indexOf(id) === -1) state.deleted[kind].push(id);
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function isoDay(dt) { return dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate()); }
  function todayISO() { return isoDay(new Date()); }
  function dayOffset(n) { var t = new Date(); t.setHours(12, 0, 0, 0); t.setDate(t.getDate() + n); return isoDay(t); }
  function nowISO() { return new Date().toISOString(); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDate(v) {
    if (!v) return 'بدون موعد';
    var parts = String(v).slice(0, 10).split('-');
    if (parts.length !== 3) return v;
    return parts[2] + '/' + parts[1] + '/' + parts[0];
  }
  function fmtWhen(v) {
    if (!v) return '';
    var dt = new Date(v);
    if (isNaN(dt)) return v;
    return fmtDate(isoDay(dt)) + ' · ' + pad(dt.getHours()) + ':' + pad(dt.getMinutes());
  }
  function daysBetween(a, b) {
    var d1 = new Date(a + 'T00:00:00'), d2 = new Date(b + 'T00:00:00');
    return Math.round((d2 - d1) / 86400000);
  }
  KV.util = { uid: uid, esc: esc, todayISO: todayISO, dayOffset: dayOffset, nowISO: nowISO, fmtDate: fmtDate, fmtWhen: fmtWhen, daysBetween: daysBetween, isoDay: isoDay };

  /* ---------- seed ---------- */
  function seed() {
    var depts = [
      { id: 'd-admin', name: 'إدارة', color: '#FFD400', desc: 'قرارات وأولويات ومتابعة التسليم', x: 1.6, y: 1.7 },
      { id: 'd-ops', name: 'تشغيل', color: '#4EA1FF', desc: 'تنظيم اليوم والملفات والتقارير', x: 4.5, y: 1.7 },
      { id: 'd-video', name: 'إنتاج فيديو', color: '#FF6B6B', desc: 'سكريبت وتعليق صوتي ومونتاج', x: 7.4, y: 1.7 },
      { id: 'd-dev', name: 'تطوير ومتاجر', color: '#7BE495', desc: 'لاندنج بيج وبورتفوليو ومتاجر', x: 1.6, y: 5.2 },
      { id: 'd-sales', name: 'تسويق ومبيعات', color: '#C77DFF', desc: 'إيميلات وعروض وعملاء محتملين', x: 4.5, y: 5.2 },
      { id: 'd-support', name: 'خدمة عملاء', color: '#FFB86B', desc: 'ردود ومتابعة تسليم ودعم', x: 7.4, y: 5.2 }
    ];

    var members = [
      { id: 'm-owner', name: 'كريم محمدي', role: 'المالك', deptId: 'd-admin', type: 'human', connected: true, availability: 'available',
        responsibilities: ['قرارات الشغل والأسعار', 'مراجعة أي حاجة بتتنشر قبل ما تخرج', 'التواصل المباشر مع العملاء'], createdAt: nowISO() },
      { id: 'm-admin', name: 'دور الإدارة', role: 'مدير مشروعات (دور تجريبي)', deptId: 'd-admin', type: 'demo', availability: 'busy',
        responsibilities: ['ترتيب أولويات الأسبوع', 'متابعة التسليم', 'تجميع القرارات اللي محتاجة كريم'], createdAt: nowISO() },
      { id: 'm-ops', name: 'دور التشغيل', role: 'منسق تشغيل (دور تجريبي)', deptId: 'd-ops', type: 'demo', availability: 'available',
        responsibilities: ['تنظيم الملفات والمجلدات', 'متابعة مواعيد اليوم', 'تجهيز تقارير الأسبوع'], createdAt: nowISO() },
      { id: 'm-video', name: 'دور إنتاج الفيديو', role: 'منتج فيديو (دور تجريبي)', deptId: 'd-video', type: 'demo', availability: 'busy',
        responsibilities: ['كتابة السكريبت', 'تعليق صوتي', 'مونتاج ورندر الفيديوهات'], createdAt: nowISO() },
      { id: 'm-dev', name: 'دور التطوير', role: 'مطور واجهات ومتاجر (دور تجريبي)', deptId: 'd-dev', type: 'demo', availability: 'available',
        responsibilities: ['لاندنج بيج وبورتفوليو', 'متاجر بالدفع عند الاستلام', 'رفع صفحات الديمو'], createdAt: nowISO() },
      { id: 'm-sales', name: 'دور المبيعات', role: 'تسويق ومبيعات (دور تجريبي)', deptId: 'd-sales', type: 'demo', availability: 'away',
        responsibilities: ['إيميلات الديمو', 'متابعة الردود', 'تسجيل سجل عدم الإرسال'], createdAt: nowISO() },
      { id: 'm-support', name: 'دور خدمة العملاء', role: 'خدمة عملاء (دور تجريبي)', deptId: 'd-support', type: 'demo', availability: 'available',
        responsibilities: ['الرد على استفسارات المنصات', 'متابعة التسليم', 'تجميع الأسئلة المتكررة'], createdAt: nowISO() },
      { id: 'm-ai', name: 'مساعد AI', role: 'مساعد ذكي (غير مربوط)', deptId: 'd-ops', type: 'ai', connected: false, availability: 'away',
        responsibilities: ['مفيش ربط فعلي لسه — أي مهمة بتتسجل هنا بإيدك'], createdAt: nowISO() }
    ];

    var projects = [
      { id: 'p-shop', name: 'متجر «حبر» (تجريبي)', client: 'عميل تجريبي ١', status: 'قيد التسليم' },
      { id: 'p-demos', name: 'صفحات ديمو تجريبية', client: 'عملاء تجريبيون', status: 'شغال' },
      { id: 'p-videos', name: 'قناة «ليل» (تجريبية)', client: 'قناة تجريبية', status: 'شغال' },
      { id: 'p-shorts', name: 'شورتس «جرّب» (تجريبية)', client: 'قناة تجريبية', status: 'شغال' },
      { id: 'p-digital', name: 'منتجات رقمية تجريبية', client: 'بيع مباشر', status: 'شغال' },
      { id: 'p-internal', name: 'KarimVerse', client: 'داخلي', status: 'تجريبي' }
    ];

    function H(at, from, to, by, delivered, nextOwnerId) {
      return { at: at, from: from, to: to, by: by, delivered: delivered || '', nextOwnerId: nextOwnerId || null, note: '' };
    }

    var tasks = [
      { id: 't-1', title: 'تسليم صفحة منتج في متجر تجريبي', projectId: 'p-shop', deptId: 'd-dev', ownerId: 'm-dev',
        due: dayOffset(0), status: 'active', output: 'صفحة منتج جاهزة للمراجعة + لينك معاينة', createdAt: nowISO(), history: [], nextOwnerId: 'm-owner' },
      { id: 't-2', title: 'نشر شورت تجريبي النهارده', projectId: 'p-shorts', deptId: 'd-video', ownerId: 'm-video',
        due: dayOffset(0), status: 'new', output: 'شورت منشور + اللينك', createdAt: nowISO(), history: [] },
      { id: 't-3', title: 'حلقة جديدة من سلسلة تجريبية', projectId: 'p-videos', deptId: 'd-video', ownerId: 'm-video',
        due: dayOffset(2), status: 'active', output: 'فيديو قصير، رندر نهائي', createdAt: nowISO(), history: [] },
      { id: 't-4', title: 'دفعة إيميلات ديمو لـ12 عميل تجريبي', projectId: 'p-demos', deptId: 'd-sales', ownerId: 'm-sales',
        due: dayOffset(-1), status: 'active', output: '12 إيميل جاهز للإرسال بعد موافقة المالك', createdAt: nowISO(), history: [] },
      { id: 't-5', title: 'مراجعة تصميم صفحة ديمو', projectId: 'p-demos', deptId: 'd-dev', ownerId: 'm-dev',
        due: dayOffset(0), status: 'review', output: 'قرار: نوافق على التصميم أو نعدّل', createdAt: nowISO(), nextOwnerId: 'm-owner',
        history: [H(nowISO(), 'active', 'review', 'دور التطوير', 'الصفحة اتعملت بتصميم مبدئي + نسخة موبايل', 'm-owner')] },
      { id: 't-6', title: 'تحديث أسعار منتجات رقمية (تجريبي)', projectId: 'p-digital', deptId: 'd-ops', ownerId: 'm-ops',
        due: dayOffset(3), status: 'new', output: 'لستة أسعار محدثة + تحديث المتجر', createdAt: nowISO(), history: [] },
      { id: 't-7', title: 'متابعة عروض شغل حر (تجريبي)', projectId: 'p-demos', deptId: 'd-support', ownerId: 'm-support',
        due: dayOffset(1), status: 'active', output: 'رد على أي عرض جديد + لستة العروض الشغالة', createdAt: nowISO(), history: [] },
      { id: 't-8', title: 'صفحة عرض متجر تجريبي', projectId: 'p-demos', deptId: 'd-sales', ownerId: 'm-sales',
        due: dayOffset(-3), status: 'done', output: 'صفحة منشورة على لينك تجريبي', createdAt: nowISO(), history: [
          H(nowISO(), 'active', 'review', 'دور المبيعات', 'النص والعرض النهائي جاهز', 'm-dev'),
          H(nowISO(), 'review', 'done', 'دور التطوير', 'الصفحة اتنشرت على لينك تجريبي', null)
        ] },
      { id: 't-9', title: 'تقرير نسبة الرد على دفعة تجريبية', projectId: 'p-demos', deptId: 'd-admin', ownerId: 'm-admin',
        due: dayOffset(2), status: 'new', output: 'نسبة الرد + أي إيميل اتسجل في سجل عدم الإرسال', createdAt: nowISO(), history: [] },
      { id: 't-10', title: 'الموافقة على قالب إيميل ديمو', projectId: 'p-demos', deptId: 'd-admin', ownerId: 'm-owner',
        due: dayOffset(1), status: 'review', output: 'قرار نهائي: نوافق على القالب أو نعدّل', createdAt: nowISO(), nextOwnerId: 'm-owner',
        history: [H(nowISO(), 'active', 'review', 'دور الإدارة', 'قالب الإيميل جاهز ومستني موافقة المالك قبل أي إرسال', 'm-owner')] }
    ];

    var leads = [
      { id: 'l-1', name: 'عميل تجريبي ١', stage: 'عميل', lastContact: dayOffset(-8), nextAction: 'متابعة بعد التسليم', nextActionAt: dayOffset(3), notes: 'متجر تجريبي — بيانات وهمية' },
      { id: 'l-2', name: 'عميل تجريبي ٢', stage: 'تم التواصل', lastContact: dayOffset(-1), nextAction: 'متابعة الردود على الدفعة', nextActionAt: dayOffset(2), notes: 'كل إيميل ليه صفحة ديمو' },
      { id: 'l-3', name: 'عميل تجريبي ٣', stage: 'رد', lastContact: dayOffset(-2), nextAction: 'مكالمة 15 دقيقة', nextActionAt: dayOffset(1), notes: 'طلب تعديل في التصميم' },
      { id: 'l-4', name: 'عميل تجريبي ٤', stage: 'عرض سعر', lastContact: dayOffset(-4), nextAction: 'متابعة العرض', nextActionAt: dayOffset(4), notes: 'مهتم بالباقة الشهرية' }
    ];

    return {
      version: KV.VERSION,
      createdAt: nowISO(),
      deleted: { tasks: [], leads: [], members: [], departments: [], projects: [] },
      settings: {
        company: 'KarimVerse',
        tagline: 'مقر افتراضي لإدارة الشغل',
        field: 'تطوير مواقع ومتاجر · إنتاج فيديو · نشر · منتجات رقمية',
        accent: '#FFD400',
        layout: 'open',
        floor: 'dark',
        showLeads: true,
        showDemoData: true
      },
      session: { role: 'owner', memberId: 'm-owner', projectId: 'p-shop' },
      ui: { view: 'office', mode: '3d', quickNav: true, taskDept: 'all', taskOwner: 'all', teamFilter: 'all' },
      departments: depts,
      members: members,
      projects: projects,
      tasks: tasks,
      leads: leads,
      integrations: KV.INTEGRATIONS.map(function (i) { return { id: i.id, connected: false, requestedAt: null }; }),
      log: [
        { at: nowISO(), text: 'اتعمل المقر الافتراضي ببيانات تجريبية معلّمة', memberId: null, kind: 'system' },
        { at: nowISO(), text: 'دور التطوير سلّم «مراجعة تصميم صفحة ديمو» للمراجعة', memberId: 'm-dev', kind: 'handoff' }
      ]
    };
  }

  /* ---------- store ---------- */
  var state = null;
  var listeners = [];

  function migrate(s) {
    if (!s || typeof s !== 'object') return null;
    if (!s.settings || !s.members || !s.tasks) return null;
    s.version = KV.VERSION;
    s.session = s.session || { role: 'owner', memberId: 'm-owner', projectId: 'p-shop' };
    s.ui = s.ui || { view: 'office', mode: '3d', quickNav: true, taskDept: 'all', taskOwner: 'all', teamFilter: 'all' };
    s.projects = s.projects || [];
    s.leads = s.leads || [];
    s.log = s.log || [];
    s.integrations = s.integrations || KV.INTEGRATIONS.map(function (i) { return { id: i.id, connected: false }; });
    s.deleted = s.deleted || { tasks: [], leads: [], members: [], departments: [], projects: [] };
    (s.tasks || []).forEach(function (t) {
      if (typeof t.deliverable !== 'string') t.deliverable = '';
      if (typeof t.sources !== 'string') t.sources = '';
      if (typeof t.reviewNote !== 'string') t.reviewNote = '';
      if (!Array.isArray(t.checklist)) t.checklist = [];
    });
    return s;
  }

  /* the demo seed uses fixed ids, which already exist in the app's own org.
     a different org gets its own ids so its first save cannot collide with them. */
  var SEED_ID = /^[dmptl]-[a-z0-9]+$/;
  function rekey(src, suf) {
    suf = suf || ('-' + Math.random().toString(36).slice(2, 6));
    var map = {};
    ['departments', 'members', 'projects', 'tasks', 'leads'].forEach(function (k) {
      (src[k] || []).forEach(function (row) {
        if (row && row.id && SEED_ID.test(row.id) && !map[row.id]) map[row.id] = row.id + suf;
      });
    });
    function rid(id) { return id && map[id] ? map[id] : id; }
    (src.departments || []).forEach(function (d) { d.id = rid(d.id); });
    (src.members || []).forEach(function (m) { m.id = rid(m.id); m.deptId = rid(m.deptId); });
    (src.projects || []).forEach(function (p) { p.id = rid(p.id); });
    (src.leads || []).forEach(function (l) { l.id = rid(l.id); });
    (src.tasks || []).forEach(function (t) {
      t.id = rid(t.id); t.deptId = rid(t.deptId); t.ownerId = rid(t.ownerId);
      t.projectId = rid(t.projectId); t.nextOwnerId = rid(t.nextOwnerId);
      (t.history || []).forEach(function (h) { h.nextOwnerId = rid(h.nextOwnerId); });
    });
    if (src.session) { src.session.memberId = rid(src.session.memberId); src.session.projectId = rid(src.session.projectId); }
    src.rekeyedFor = 'suf:' + suf;
    return src;
  }

  /* a guest or demo board carries the fixed demo ids. pushing those into another
     org violates RLS, so give them this org's own ids before the first push. */
  function rekeyCurrent() {
    var org = String(KV.scope || '').split(':o:')[1] || '';
    if (!org || org === 'anon' || org === '00000000-0000-0000-0000-000000000001') return false;
    var tag = 'suf:-' + org.slice(0, 8);
    if (state.rekeyedFor === tag) return false;
    var copy = JSON.parse(JSON.stringify(state));
    var next = rekey(copy, '-' + org.slice(0, 8));
    next.rekeyedFor = tag;
    state = next;
    commit();
    return true;
  };

  function load() {
    var raw = null;
    try { raw = window.localStorage.getItem(KV.storageKey()); } catch (e) { raw = null; }
    /* the old single key held whatever account was last signed in on this browser,
       so it is dropped instead of being reused as the anonymous demo */
    if (KV.scope === 'anon') {
      try { window.localStorage.removeItem(KV.KEY); } catch (e) {}
    }
    var parsed = null;
    if (raw) { try { parsed = JSON.parse(raw); } catch (e) { parsed = null; } }
    var built = parsed ? migrate(parsed) : null;
    if (!built) {
      built = seed();
      var orgNow = String(KV.scope || '').split(':o:')[1] || '';
      if (KV.scope !== 'anon' && orgNow && orgNow !== '00000000-0000-0000-0000-000000000001') built = rekey(built, '-' + orgNow.slice(0, 8));
    }
    state = built;
    KV.state = state;
    if (!parsed) save();
    return state;
  }

  function save() {
    try {
      window.localStorage.setItem(KV.storageKey(), JSON.stringify(state));
      return true;
    } catch (e) {
      console.error('save failed', e);
      return false;
    }
  }

  function emit() { listeners.forEach(function (fn) { try { fn(state); } catch (e) { console.error(e); } }); }
  function subscribe(fn) { listeners.push(fn); }

  function commit() {
    save();
    emit();
    if (typeof KV.afterCommit === 'function') { try { KV.afterCommit(); } catch (e) { console.error(e); } }
  }

  /* ---------- lookups ---------- */
  function member(id) { return state.members.filter(function (m) { return m.id === id; })[0] || null; }
  function dept(id) { return state.departments.filter(function (d) { return d.id === id; })[0] || null; }
  function project(id) { return state.projects.filter(function (p) { return p.id === id; })[0] || null; }
  function task(id) { return state.tasks.filter(function (t) { return t.id === id; })[0] || null; }
  function lead(id) { return state.leads.filter(function (l) { return l.id === id; })[0] || null; }
  function statusMeta(id) { return KV.STATUS.filter(function (s) { return s.id === id; })[0] || KV.STATUS[0]; }
  function memberName(id) { var m = member(id); return m ? m.name : 'غير محدد'; }
  function deptName(id) { var d = dept(id); return d ? d.name : 'بدون قسم'; }
  function projectName(id) { var p = project(id); return p ? p.name : 'بدون مشروع'; }
  function tasksOf(memberId) { return state.tasks.filter(function (t) { return t.ownerId === memberId; }); }
  function openTasksOf(memberId) { return tasksOf(memberId).filter(function (t) { return t.status !== 'done'; }); }
  function lastUpdateOf(memberId) {
    var rows = state.log.filter(function (l) { return l.memberId === memberId; });
    return rows.length ? rows[rows.length - 1] : null;
  }

  /* ---------- permissions ---------- */
  var RIGHTS = {
    owner: { all: true },
    team: { tasks: true, office: true, team: true, leads: false, settings: false, members: false, depts: false, data: false },
    client: { project: true }
  };
  function can(what) {
    var r = state.session.role;
    if (r === 'owner') return true;
    var set = RIGHTS[r] || {};
    return !!set[what];
  }
  function sessionLabel() {
    var r = state.session.role;
    if (r === 'owner') return 'المالك';
    if (r === 'team') { var m = member(state.session.memberId); return m ? m.name : 'عضو فريق'; }
    var p = project(state.session.projectId); return p ? p.client || p.name : 'عميل';
  }

  /* ---------- logging ---------- */
  function log(text, memberId, kind) {
    state.log.push({ at: nowISO(), text: text, memberId: memberId || null, kind: kind || 'info' });
    if (state.log.length > 120) state.log = state.log.slice(-120);
  }

  /* ---------- actions ---------- */
  var Actions = {};
  Actions.rekeyCurrent = rekeyCurrent;

  Actions.setSettings = function (patch) {
    if (!can('settings')) return { ok: false, error: 'الإعدادات للمالك بس' };
    Object.keys(patch).forEach(function (k) { state.settings[k] = patch[k]; });
    commit();
    return { ok: true };
  };

  Actions.setSession = function (patch) {
    Object.keys(patch).forEach(function (k) { state.session[k] = patch[k]; });
    commit();
    return { ok: true };
  };

  Actions.setUI = function (patch) {
    Object.keys(patch).forEach(function (k) { state.ui[k] = patch[k]; });
    commit();
    return { ok: true };
  };

  Actions.addMember = function (data) {
    if (!can('members')) return { ok: false, error: 'الإضافة للمالك بس' };
    if (!data.name || !data.name.trim()) return { ok: false, error: 'اكتب اسم أو دور العضو' };
    var m = {
      id: uid('m'),
      name: data.name.trim(),
      role: (data.role || '').trim() || 'بدون مسمى',
      deptId: data.deptId || (state.departments[0] && state.departments[0].id) || null,
      type: data.type || 'demo',
      connected: data.type === 'human',
      availability: data.availability || 'available',
      responsibilities: (data.responsibilities || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean),
      createdAt: nowISO()
    };
    state.members.push(m);
    log('اتضاف عضو جديد: ' + m.name, m.id, 'member');
    commit();
    return { ok: true, member: m };
  };

  Actions.updateMember = function (id, patch) {
    if (!can('members') && !(state.session.role === 'team' && state.session.memberId === id)) {
      return { ok: false, error: 'مش مسموح في الوضع الحالي' };
    }
    var m = member(id);
    if (!m) return { ok: false, error: 'العضو مش موجود' };
    Object.keys(patch).forEach(function (k) { m[k] = patch[k]; });
    log('اتعدلت بيانات ' + m.name, m.id, 'member');
    commit();
    return { ok: true, member: m };
  };

  Actions.deleteMember = function (id) {
    if (!can('members')) return { ok: false, error: 'الحذف للمالك بس' };
    var m = member(id);
    if (!m) return { ok: false, error: 'العضو مش موجود' };
    if (m.id === 'm-owner') return { ok: false, error: 'مينفعش تحذف المالك' };
    var open = openTasksOf(id);
    if (open.length) return { ok: false, error: 'عنده ' + open.length + ' مهمة مفتوحة — انقلها الأول' };
    state.members = state.members.filter(function (x) { return x.id !== id; });
    tombstone('members', id);
    log('اتحذف العضو: ' + m.name, null, 'member');
    commit();
    return { ok: true };
  };

  Actions.addDept = function (data) {
    if (!can('depts')) return { ok: false, error: 'الأقسام للمالك بس' };
    if (!data.name || !data.name.trim()) return { ok: false, error: 'اكتب اسم القسم' };
    var d = {
      id: uid('d'), name: data.name.trim(), color: data.color || '#FFD400',
      desc: (data.desc || '').trim(), x: data.x || 4.5, y: data.y || 3.5
    };
    state.departments.push(d);
    log('اتضاف قسم: ' + d.name, null, 'dept');
    commit();
    return { ok: true, dept: d };
  };

  Actions.updateDept = function (id, patch) {
    if (!can('depts')) return { ok: false, error: 'الأقسام للمالك بس' };
    var d = dept(id);
    if (!d) return { ok: false, error: 'القسم مش موجود' };
    Object.keys(patch).forEach(function (k) { d[k] = patch[k]; });
    commit();
    return { ok: true };
  };

  Actions.deleteDept = function (id) {
    if (!can('depts')) return { ok: false, error: 'الأقسام للمالك بس' };
    var used = state.members.filter(function (m) { return m.deptId === id; });
    if (used.length) return { ok: false, error: 'فيه ' + used.length + ' عضو في القسم ده' };
    state.departments = state.departments.filter(function (d) { return d.id !== id; });
    tombstone('departments', id);
    commit();
    return { ok: true };
  };

  Actions.addTask = function (data) {
    if (!can('tasks')) return { ok: false, error: 'مش مسموح في الوضع الحالي' };
    if (!data.title || !data.title.trim()) return { ok: false, error: 'اكتب عنوان المهمة' };
    var ownerId = data.ownerId || state.session.memberId;
    var owner = member(ownerId);
    var t = {
      id: uid('t'),
      title: data.title.trim(),
      projectId: data.projectId || (state.projects[0] && state.projects[0].id) || null,
      deptId: (owner && owner.deptId) || data.deptId || null,
      ownerId: ownerId,
      due: data.due || dayOffset(1),
      status: data.status || 'new',
      output: (data.output || '').trim(),
      createdAt: nowISO(),
      history: [],
      nextOwnerId: null
    };
    state.tasks.push(t);
    log('اتضافت مهمة: ' + t.title + ' على ' + memberName(ownerId), ownerId, 'task');
    commit();
    return { ok: true, task: t };
  };

  Actions.updateTask = function (id, patch, handoff) {
    if (!can('tasks')) return { ok: false, error: 'مش مسموح في الوضع الحالي' };
    var t = task(id);
    if (!t) return { ok: false, error: 'المهمة مش موجودة' };
    if (state.session.role === 'team' && t.ownerId !== state.session.memberId) {
      return { ok: false, error: 'المهمة دي مش عليك' };
    }
    var deptChanged = patch.deptId && patch.deptId !== t.deptId;
    if (deptChanged && handoff) {
      if (!handoff.delivered || !handoff.delivered.trim()) return { ok: false, error: 'اكتب إيه اللي اتسلّم قبل النقل' };
      t.history.push({
        at: nowISO(), from: t.status, to: t.status, by: handoff.by || sessionLabel(),
        delivered: handoff.delivered.trim(), nextOwnerId: handoff.nextOwnerId || null, note: 'انتقال قسم'
      });
      t.nextOwnerId = handoff.nextOwnerId || t.nextOwnerId;
      log('اتنقلت «' + t.title + '» من ' + deptName(t.deptId) + ' لـ ' + deptName(patch.deptId), t.ownerId, 'handoff');
    }
    Object.keys(patch).forEach(function (k) { t[k] = patch[k]; });
    commit();
    return { ok: true, task: t };
  };

  /* the worker writes here: the deliverable, its sources, and the automatic checks.
     the requested output (t.output) is never overwritten. */
  Actions.setDeliverable = function (id, d) {
    var t = task(id);
    if (!t) return { ok: false, error: 'المهمة مش موجودة' };
    t.deliverable = (d && d.deliverable) || '';
    t.sources = (d && d.sources) || '';
    t.checklist = (d && Array.isArray(d.checklist)) ? d.checklist : [];
    t.deliveredAt = nowISO();
    commit();
    return { ok: true, task: t };
  };

  Actions.approve = function (id, opts) {
    opts = opts || {};
    var t = task(id);
    if (!t) return { ok: false, error: 'المهمة مش موجودة' };
    var what = (t.deliverable || t.output || '').trim();
    if (!what) return { ok: false, error: 'مفيش تسليم تعتمده' };
    t.reviewNote = '';
    return Actions.moveTask(id, 'done', { delivered: what.slice(0, 600), by: opts.by || sessionLabel(), note: 'اعتماد' });
  };

  Actions.reject = function (id, opts) {
    opts = opts || {};
    var t = task(id);
    if (!t) return { ok: false, error: 'المهمة مش موجودة' };
    var reason = (opts.reason || '').trim();
    if (!reason) return { ok: false, error: 'اكتب سبب الرفض عشان العامل يعيد الشغل' };
    t.reviewNote = reason;
    var r = Actions.moveTask(id, 'active', { delivered: (t.deliverable || '').slice(0, 400), by: opts.by || sessionLabel(), note: 'رفض: ' + reason });
    return r;
  };

  Actions.moveTask = function (id, status, opts) {
    opts = opts || {};
    if (!can('tasks')) return { ok: false, error: 'مش مسموح في الوضع الحالي' };
    var t = task(id);
    if (!t) return { ok: false, error: 'المهمة مش موجودة' };
    if (state.session.role === 'team' && t.ownerId !== state.session.memberId) {
      return { ok: false, error: 'المهمة دي مش عليك' };
    }
    if (t.status === status) return { ok: false, error: 'المهمة في نفس الحالة' };
    if ((status === 'review' || status === 'done') && !(opts.delivered || '').trim()) {
      return { ok: false, error: 'اكتب إيه اللي اتسلّم' };
    }
    var from = t.status;
    t.history.push({
      id: t.id + '#h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      at: nowISO(), from: from, to: status, by: opts.by || sessionLabel(),
      delivered: (opts.delivered || '').trim(), nextOwnerId: opts.nextOwnerId || null, note: opts.note || ''
    });
    if (opts.nextOwnerId) {
      t.nextOwnerId = opts.nextOwnerId;
      if (opts.reassign) {
        var old = t.ownerId;
        t.ownerId = opts.nextOwnerId;
        log('«' + t.title + '» انتقلت من ' + memberName(old) + ' لـ ' + memberName(t.ownerId), t.ownerId, 'handoff');
      }
    }
    if (status === 'done') t.nextOwnerId = null;
    t.status = status;
    log('«' + t.title + '» بقت ' + statusMeta(status).label, t.ownerId, 'status');
    commit();
    return { ok: true, task: t };
  };

  Actions.deleteTask = function (id) {
    if (!can('tasks')) return { ok: false, error: 'مش مسموح' };
    state.tasks = state.tasks.filter(function (t) { return t.id !== id; });
    tombstone('tasks', id);
    log('اتحذفت مهمة', null, 'task');
    commit();
    return { ok: true };
  };

  Actions.addLead = function (data) {
    if (!can('leads')) return { ok: false, error: 'العملاء المحتملين للمالك بس' };
    if (!data.name || !data.name.trim()) return { ok: false, error: 'اكتب اسم العميل أو الشركة' };
    var l = {
      id: uid('l'), name: data.name.trim(), stage: data.stage || 'جديد',
      lastContact: data.lastContact || todayISO(), nextAction: (data.nextAction || '').trim(),
      nextActionAt: data.nextActionAt || dayOffset(3), notes: (data.notes || '').trim()
    };
    state.leads.push(l);
    log('اتضاف عميل محتمل: ' + l.name, null, 'lead');
    commit();
    return { ok: true, lead: l };
  };

  Actions.updateLead = function (id, patch) {
    if (!can('leads')) return { ok: false, error: 'العملاء المحتملين للمالك بس' };
    var l = lead(id);
    if (!l) return { ok: false, error: 'مش موجود' };
    Object.keys(patch).forEach(function (k) { l[k] = patch[k]; });
    commit();
    return { ok: true, lead: l };
  };

  Actions.deleteLead = function (id) {
    if (!can('leads')) return { ok: false, error: 'العملاء المحتملين للمالك بس' };
    state.leads = state.leads.filter(function (l) { return l.id !== id; });
    tombstone('leads', id);
    commit();
    return { ok: true };
  };

  Actions.addProject = function (data) {
    if (!can('members')) return { ok: false, error: 'المشاريع للمالك بس' };
    if (!data.name || !data.name.trim()) return { ok: false, error: 'اكتب اسم المشروع' };
    var p = { id: uid('p'), name: data.name.trim(), client: (data.client || '').trim(), status: 'شغال' };
    state.projects.push(p);
    commit();
    return { ok: true, project: p };
  };

  Actions.requestIntegration = function (id) {
    if (!can('settings')) return { ok: false, error: 'الإعدادات للمالك بس' };
    var it = state.integrations.filter(function (i) { return i.id === id; })[0];
    if (!it) return { ok: false, error: 'مش موجود' };
    it.requestedAt = nowISO();
    var meta = KV.INTEGRATIONS.filter(function (i) { return i.id === id; })[0];
    log('طلب ربط ' + (meta ? meta.name : id) + ' — محتاج موافقة كريم', null, 'integration');
    commit();
    return { ok: true };
  };

  Actions.exportJSON = function () { return JSON.stringify(state, null, 2); };

  Actions.importJSON = function (text) {
    if (!can('data')) return { ok: false, error: 'البيانات للمالك بس' };
    var parsed;
    try { parsed = JSON.parse(text); } catch (e) { return { ok: false, error: 'الملف مش JSON صالح' }; }
    var m = migrate(parsed);
    if (!m) return { ok: false, error: 'الملف مش نسخة من بيانات KarimVerse' };
    state = m; KV.state = state; commit();
    return { ok: true };
  };

  Actions.resetDemo = function () {
    if (!can('data')) return { ok: false, error: 'البيانات للمالك بس' };
    state = seed(); KV.state = state; commit();
    return { ok: true };
  };

  Actions.clearDemoData = function () {
    if (!can('data')) return { ok: false, error: 'البيانات للمالك بس' };
    var demoIds = state.members.filter(function (m) { return m.type === 'demo'; }).map(function (m) { return m.id; });
    var goneTasks = state.tasks.filter(function (t) { return demoIds.indexOf(t.ownerId) !== -1; }).map(function (t) { return t.id; });
    state.tasks = state.tasks.filter(function (t) { return demoIds.indexOf(t.ownerId) === -1; });
    goneTasks.forEach(function (id) { tombstone('tasks', id); });
    demoIds.forEach(function (id) { tombstone('members', id); });
    state.members = state.members.filter(function (m) { return m.type !== 'demo'; });
    state.settings.showDemoData = false;
    log('اتشالت بيانات العرض التجريبية', null, 'data');
    commit();
    return { ok: true, removed: demoIds.length };
  };

  /* derived views */
  function todayBoard() {
    var today = todayISO();
    var open = state.tasks.filter(function (t) { return t.status !== 'done'; });
    return {
      overdue: open.filter(function (t) { return t.due && daysBetween(t.due, today) > 0; }),
      dueToday: open.filter(function (t) { return t.due === today; }),
      decisions: state.tasks.filter(function (t) { return t.status === 'review'; })
    };
  }

  KV.store = {
    load: load, save: save, subscribe: subscribe, commit: commit,
    get state() { return state; },
    scope: function () { return KV.scope; },
    /* switching account (or to the anonymous demo) swaps the cache key and the
       in-memory workspace together, so nothing from the previous account stays on screen */
    setScope: function (scope) {
      var next = scope || 'anon';
      if (KV.scope === next) return false;
      KV.scope = next;
      state = null;
      load();
      emit();
      return true;
    },
    apply: function (next) {
      var fixed = migrate(next);
      state = fixed || next;
      KV.state = state;
      save();
      emit();
    },
    saveQuiet: function () { save(); },
    render: function () { emit(); },
    emit: emit,
    member: member, dept: dept, project: project, task: task, lead: lead,
    statusMeta: statusMeta, memberName: memberName, deptName: deptName, projectName: projectName,
    tasksOf: tasksOf, openTasksOf: openTasksOf, lastUpdateOf: lastUpdateOf,
    can: can, sessionLabel: sessionLabel, todayBoard: todayBoard,
    seed: seed
  };
  KV.Actions = Actions;
})();
