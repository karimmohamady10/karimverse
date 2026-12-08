'use strict';
/* KarimVerse — views: today, leads, team, settings, project + forms */
(function () {
  var KV = window.KV, UI = KV.UI, S = KV.store, esc = KV.util.esc, U = KV.util;

  function taskRow(t) {
    var d = UI.dueMeta(t);
    var m = S.member(t.ownerId);
    return '<button class="trow" data-act="open-task:' + t.id + '">' +
      '<span class="tr-main"><b>' + esc(t.title) + '</b><small>' + esc(S.projectName(t.projectId)) + ' · ' + esc(S.deptName(t.deptId)) + '</small></span>' +
      '<span class="tr-side">' + (m ? '<span class="tr-owner">' + esc(m.name) + '</span>' : '') +
      '<span class="kc-due ' + d.cls + '">' + esc(d.text) + '</span>' + UI.statusPill(t.status) + '</span>' +
      '</button>';
  }

  /* ---------- today ---------- */
  KV.renderToday = function () {
    var b = S.todayBoard();
    var st = S.state;
    var dateStr = new Date().toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    function block(title, hint, items, tone) {
      return '<article class="today-card ' + tone + '">' +
        '<header><h3>' + esc(title) + '</h3><b>' + items.length + '</b></header>' +
        '<p class="muted sm">' + esc(hint) + '</p>' +
        (items.length ? '<div class="tlist">' + items.map(taskRow).join('') + '</div>' : '<p class="empty">تمام — مفيش حاجة هنا</p>') +
        '</article>';
    }
    return '<section class="today-view">' +
      '<div class="view-head"><div><h2>لوحة اليوم</h2><p class="muted">' + esc(dateStr) + '</p></div>' +
      '<div class="head-actions"><button class="btn primary" data-act="add-task">+ مهمة جديدة</button></div></div>' +
      '<div class="today-grid">' +
        block('متأخر', 'مهام عدّى موعدها ولسه مخلصتش', b.overdue, 'late') +
        block('المطلوب اليوم', 'موعدها النهارده', b.dueToday, 'now') +
        block('بينتظر قرارك', 'مهام في المراجعة — محتاجة موافقة أو تعديل', b.decisions, 'decide') +
      '</div>' +
      '<article class="today-card summary"><header><h3>ملخص سريع</h3></header>' +
        '<div class="stats">' +
          stat(st.tasks.filter(function (t) { return t.status === 'active'; }).length, 'قيد التنفيذ') +
          stat(st.tasks.filter(function (t) { return t.status === 'new'; }).length, 'جديدة') +
          stat(st.tasks.filter(function (t) { return t.status === 'done'; }).length, 'مكتملة') +
          stat(st.members.length, 'أعضاء') +
          stat(st.leads.filter(function (l) { return l.stage !== 'مرفوض'; }).length, 'عملاء محتملين') +
        '</div></article>' +
      '</section>';
  };
  function stat(n, label) { return '<div class="stat"><b>' + n + '</b><span>' + esc(label) + '</span></div>'; }

  /* ---------- leads ---------- */
  KV.renderLeads = function () {
    var st = S.state;
    if (!st.settings.showLeads) {
      return '<section class="empty-view"><h2>قسم العملاء مخفي</h2><p class="muted">الأهداف الحالية مش محتاجة متابعة مبيعات. تقدر تظهره من الإعدادات.</p>' +
        '<button class="btn primary" data-act="set-setting:showLeads:true">إظهار قسم العملاء</button></section>';
    }
    var cards = st.leads.map(function (l) {
      var late = l.nextActionAt && U.daysBetween(l.nextActionAt, U.todayISO()) > 0;
      return '<article class="lead-card">' +
        '<header><h3>' + esc(l.name) + '</h3><span class="stage s-' + esc(l.stage) + '">' + esc(l.stage) + '</span></header>' +
        (l.notes ? '<p class="lead-notes">' + esc(l.notes) + '</p>' : '') +
        '<dl class="lead-meta">' +
          '<div><dt>آخر تواصل</dt><dd>' + esc(U.fmtDate(l.lastContact)) + '</dd></div>' +
          '<div><dt>الإجراء التالي</dt><dd>' + esc(l.nextAction || 'مش محدد') + '</dd></div>' +
          '<div><dt>ميعاده</dt><dd class="' + (late ? 'late' : '') + '">' + esc(U.fmtDate(l.nextActionAt)) + (late ? ' · متأخر' : '') + '</dd></div>' +
        '</dl>' +
        '<footer class="lead-foot"><button class="btn ghost sm" data-act="edit-lead:' + l.id + '">تعديل</button>' +
        '<button class="btn danger-ghost sm" data-act="del-lead:' + l.id + '">حذف</button></footer>' +
        '</article>';
    }).join('');
    return '<section class="leads-view">' +
      '<div class="view-head"><div><h2>العملاء المحتملين</h2><p class="muted">المرحلة، آخر تواصل، الإجراء التالي وموعده.</p></div>' +
      '<div class="head-actions"><button class="btn primary" data-act="add-lead">+ عميل محتمل</button></div></div>' +
      (st.leads.length ? '<div class="leads-grid">' + cards + '</div>' : '<p class="empty">مفيش عملاء مسجلين لسه</p>') +
      '</section>';
  };

  /* ---------- team ---------- */
  KV.renderTeam = function () {
    var st = S.state;
    var f = st.ui.teamFilter;
    var members = st.members.filter(function (m) { return f === 'all' || m.type === f; });
    var cards = members.map(function (m) {
      var open = S.openTasksOf(m.id);
      var last = S.lastUpdateOf(m.id);
      return '<article class="team-card" data-act="open-member:' + m.id + '">' +
        '<header>' + UI.avatar(m, 44) + '<div><h3>' + esc(m.name) + '</h3><p>' + esc(m.role) + '</p></div>' +
        '<span class="badge b-av ' + m.availability + '">' + esc(KV.AVAIL[m.availability]) + '</span></header>' +
        '<div class="team-badges">' + UI.typeBadge(m) + '<span class="badge b-dept" style="--dc:' + (S.dept(m.deptId) || {}).color + '">' + esc(S.deptName(m.deptId)) + '</span></div>' +
        '<p class="team-resp">' + esc((m.responsibilities || []).join(' · ') || 'مفيش مسؤوليات مسجلة') + '</p>' +
        '<footer class="team-foot"><span><b>' + open.length + '</b> مهمة مفتوحة</span>' +
        '<span class="muted sm">' + (last ? esc(U.fmtWhen(last.at)) : '') + '</span></footer>' +
        '</article>';
    }).join('');
    var filters = [{ v: 'all', l: 'الكل' }, { v: 'human', l: 'حسابات حقيقية' }, { v: 'demo', l: 'شخصيات عرض' }, { v: 'ai', l: 'مساعد AI' }];
    return '<section class="team-view">' +
      '<div class="view-head"><div><h2>الفريق</h2><p class="muted">كل واحد هنا متسجل بنوعه: حساب حقيقي، شخصية عرض، أو مساعد AI.</p></div>' +
      '<div class="head-actions">' +
        '<div class="seg">' + filters.map(function (x) {
          return '<button class="seg-btn' + (f === x.v ? ' on' : '') + '" data-act="team-filter:' + x.v + '">' + x.l + '</button>';
        }).join('') + '</div>' +
        '<button class="btn primary" data-act="add-member">+ عضو</button></div></div>' +
      '<div class="team-grid">' + cards + '</div>' +
      '<p class="note-box">الشخصيات اللي عليها شارة «شخصية عرض» بيانات تجريبية مش موظفين حقيقيين، وتقدر تحذفها أو تعدّلها من غير ما يأثر على أي شغل حقيقي. مساعد الـAI مش مربوط بأي خدمة، فمفيش أي مهمة بتتنفذ أو بتتبعت منه لوحده.</p>' +
      '</section>';
  };

  /* ---------- settings ---------- */
  KV.renderSettings = function () {
    var st = S.state, s = st.settings;
    var accentSwatches = ['#FFD400', '#4EA1FF', '#7BE495', '#FF6B6B', '#C77DFF', '#FFB86B'];
    var ints = KV.INTEGRATIONS.map(function (meta) {
      var row = st.integrations.filter(function (i) { return i.id === meta.id; })[0] || {};
      return '<div class="int-row"><span class="int-ico">' + meta.icon + '</span>' +
        '<div class="int-txt"><b>' + esc(meta.name) + '</b><small>' + esc(meta.desc) + '</small></div>' +
        '<span class="badge b-off">غير متصل</span>' +
        '<button class="btn ghost sm" data-act="request-int:' + meta.id + '"' + (row.requestedAt ? ' disabled' : '') + '>' +
        (row.requestedAt ? 'اتطلب' : 'طلب ربط') + '</button></div>';
    }).join('');
    var depts = st.departments.map(function (d) {
      return '<div class="dept-row"><span class="dept-swatch" style="background:' + d.color + '"></span>' +
        '<div class="int-txt"><b>' + esc(d.name) + '</b><small>' + esc(d.desc || '') + '</small></div>' +
        '<button class="btn ghost sm" data-act="edit-dept:' + d.id + '">تعديل</button>' +
        '<button class="btn danger-ghost sm" data-act="del-dept:' + d.id + '">حذف</button></div>';
    }).join('');
    return '<section class="settings-view">' +
      '<div class="view-head"><div><h2>الإعدادات</h2><p class="muted">كل حاجة هنا بتتحفظ على الجهاز فورًا.</p></div></div>' +

      '<article class="set-card"><h3>هوية الشركة</h3>' +
        '<form data-form="settings" class="form-grid">' +
          UI.field('اسم الشركة', UI.input('company', s.company)) +
          UI.field('الوصف القصير', UI.input('tagline', s.tagline)) +
          UI.field('المجال والخدمات', UI.textarea('field', s.field, 2)) +
          '<div class="field"><span>لون الهوية</span><div class="swatches">' + accentSwatches.map(function (c) {
            return '<button type="button" class="sw' + (c === s.accent ? ' on' : '') + '" style="--sw:' + c + '" data-act="set-setting:accent:' + c + '" aria-label="' + c + '"></button>';
          }).join('') + '<input type="color" class="inp color" name="accent" value="' + esc(s.accent) + '"></div></div>' +
          '<div class="form-foot"><button class="btn primary" type="submit">حفظ الهوية</button></div>' +
        '</form></article>' +

      '<article class="set-card"><h3>شكل المقر</h3>' +
        '<div class="set-row"><div><b>تنظيم المكتب</b><p class="muted sm">مفتوح: ديسكات على رجّات ملوّنة. غرف: فواصل بين الأقسام.</p></div>' +
          '<div class="seg"><button class="seg-btn' + (s.layout === 'open' ? ' on' : '') + '" data-act="set-setting:layout:open">مفتوح</button>' +
          '<button class="seg-btn' + (s.layout === 'rooms' ? ' on' : '') + '" data-act="set-setting:layout:rooms">غرف</button></div></div>' +
        '<div class="set-row"><div><b>أرضية المقر</b></div><div class="seg">' +
          [['dark', 'أسود'], ['wood', 'خشب'], ['blueprint', 'مخطط']].map(function (f) {
            return '<button class="seg-btn' + (s.floor === f[0] ? ' on' : '') + '" data-act="set-setting:floor:' + f[0] + '">' + f[1] + '</button>';
          }).join('') + '</div></div>' +
        '<div class="set-row"><div><b>قسم العملاء</b><p class="muted sm">الأهداف الحالية فيها مبيعات، فالقسم ظاهر. اقفله لو مش محتاجه.</p></div>' +
          '<div class="seg"><button class="seg-btn' + (s.showLeads ? ' on' : '') + '" data-act="set-setting:showLeads:true">ظاهر</button>' +
          '<button class="seg-btn' + (!s.showLeads ? ' on' : '') + '" data-act="set-setting:showLeads:false">مخفي</button></div></div>' +
      '</article>' +

      '<article class="set-card"><h3>الصلاحيات</h3>' +
        '<p class="muted sm">الوضع الحالي: <b>' + esc(S.sessionLabel()) + '</b>. المالك بيدير كل حاجة، الفريق بيشوف شغله بس، والعميل بيشوف مشروعه ومخرجاته بس.</p>' +
        '<div class="set-row"><div><b>بدّل الوضع</b></div><button class="btn ghost" data-act="session">تغيير الوضع</button></div>' +
        '<ul class="perm-list">' +
          '<li><b>المالك</b> — إعدادات، أعضاء، أقسام، بيانات، وكل المهام.</li>' +
          '<li><b>عضو فريق</b> — يشوف مهامه هو وبس ويغيّر حالتها، من غير إعدادات ولا حذف.</li>' +
          '<li><b>عميل</b> — صفحة مشروعه ومخرجاته، قراءة بس.</li>' +
        '</ul></article>' +

      '<article class="set-card"><h3>التكاملات</h3>' +
        '<p class="muted sm">كل التكاملات دي لسه غير متصلة. مفيش رسالة بتتبعت ولا محتوى بيتنشر ولا بيانات خارجية بتتغير من غير موافقة صريحة.</p>' +
        ints + '</article>' +

      '<article class="set-card"><h3>الأقسام</h3>' + depts +
        '<div class="form-foot"><button class="btn ghost" data-act="add-dept">+ قسم جديد</button></div></article>' +

      '<article class="set-card"><h3>البيانات</h3>' +
        '<p class="muted sm">لما تكون داخل بحساب، أي تغيير بيتحفظ في قاعدة بيانات Supabase وبيظهر على الأجهزة التانية بعد التحديث. من غير حساب، البيانات بتفضل على الجهاز ده بس (localStorage) كنسخة مؤقتة. التصدير بيعمل ملف JSON تقدر ترجعه في أي وقت.</p>' +
        '<div class="data-actions">' +
          '<button class="btn ghost" data-act="export-data">تصدير البيانات</button>' +
          '<button class="btn ghost" data-act="import-data">استيراد ملف</button>' +
          '<button class="btn ghost" data-act="clear-demo">شيل بيانات العرض</button>' +
          '<button class="btn danger-ghost" data-act="reset-demo">رجّع البيانات التجريبية</button>' +
        '</div>' +
        '<input type="file" id="import-file" accept="application/json,.json" hidden>' +
        '<p class="muted sm" style="margin-top:12px">آخر حفظ: ' + esc(U.fmtWhen(new Date().toISOString())) + ' · ' + st.members.length + ' عضو · ' + st.tasks.length + ' مهمة</p>' +
      '</article>' +
      '</section>';
  };

  /* ---------- client project view ---------- */
  KV.renderProject = function () {
    var st = S.state;
    var p = S.project(st.session.projectId) || st.projects[0];
    if (!p) return '<section class="empty-view"><h2>مفيش مشروع متاح</h2></section>';
    var tasks = st.tasks.filter(function (t) { return t.projectId === p.id; });
    return '<section class="project-view">' +
      '<div class="view-head"><div><h2>' + esc(p.name) + '</h2><p class="muted">' + esc(p.client || '') + ' · ' + esc(p.status) + '</p></div>' +
      '<span class="badge b-av available">عرض العميل — قراءة بس</span></div>' +
      '<article class="set-card"><h3>المخرجات وحالة الشغل</h3>' +
        (tasks.length ? '<div class="tlist">' + tasks.map(function (t) {
          return '<div class="trow static"><span class="tr-main"><b>' + esc(t.title) + '</b><small>' + (t.output ? esc(t.output) : '') + '</small></span>' +
            '<span class="tr-side">' + UI.statusPill(t.status) + '</span></div>';
        }).join('') + '</div>' : '<p class="empty">مفيش مهام على المشروع ده</p>') +
      '</article>' +
      '<p class="note-box">العميل بيشوف المشروع والمخرجات بس. مفيش تفاصيل داخلية ولا بيانات فريق ولا إعدادات.</p>' +
      '</section>';
  };

  /* ---------- forms ---------- */
  var UI2 = UI;

  UI2.memberForm = function (m) {
    var st = S.state;
    var deptOpts = st.departments.map(function (d) { return { value: d.id, label: d.name }; });
    var typeOpts = [{ value: 'demo', label: 'شخصية عرض (بيانات تجريبية)' }, { value: 'human', label: 'موظف حقيقي له حساب' }, { value: 'ai', label: 'مساعد AI' }];
    var avOpts = Object.keys(KV.AVAIL).map(function (k) { return { value: k, label: KV.AVAIL[k] }; });
    var body =
      UI2.field('الاسم أو الدور', UI2.input('name', m && m.name, 'text', 'required placeholder="مثال: دور التصميم"')) +
      UI2.field('المسمى', UI2.input('role', m && m.role, 'text', 'placeholder="مثال: مصمم جرافيك"')) +
      '<div class="two">' + UI2.field('القسم', UI2.select('deptId', deptOpts, m && m.deptId)) +
      UI2.field('النوع', UI2.select('type', typeOpts, (m && m.type) || 'demo')) + '</div>' +
      UI2.field('المسؤوليات', UI2.textarea('responsibilities', m && (m.responsibilities || []).join('\n'), 3), 'كل مسؤولية في سطر') +
      UI2.field('حالة التوفر', UI2.select('availability', avOpts, (m && m.availability) || 'available'), 'بتتظبط بإيدك — مفيش مصدر حقيقي');
    UI2.modal({ title: m ? 'تعديل عضو' : 'إضافة عضو', form: m ? 'member-edit' : 'member-add', body: body, submitLabel: m ? 'حفظ' : 'أضف العضو' });
    if (m) document.querySelector('#modal-root form').dataset.id = m.id;
  };

  UI2.taskForm = function (t, preset) {
    var st = S.state;
    preset = preset || {};
    var projOpts = st.projects.map(function (p) { return { value: p.id, label: p.name }; });
    var ownerOpts = st.members.map(function (m) { return { value: m.id, label: m.name + (m.type === 'demo' ? ' (عرض)' : '') }; });
    var deptOpts = st.departments.map(function (d) { return { value: d.id, label: d.name }; });
    var statusOpts = KV.STATUS.map(function (s) { return { value: s.id, label: s.label }; });
    var ownerId = (t && t.ownerId) || preset.ownerId || st.session.memberId;
    var owner = S.member(ownerId);
    var body =
      UI2.field('عنوان المهمة', UI2.input('title', t && t.title, 'text', 'required placeholder="مثال: تسليم صفحة المنتج"')) +
      '<div class="two">' + UI2.field('المشروع', UI2.select('projectId', projOpts, (t && t.projectId) || preset.projectId || (projOpts[0] && projOpts[0].value))) +
      UI2.field('المسؤول عن التسليم', UI2.select('ownerId', ownerOpts, ownerId)) + '</div>' +
      '<div class="two">' + UI2.field('القسم', UI2.select('deptId', deptOpts, (t && t.deptId) || (owner && owner.deptId) || preset.deptId)) +
      UI2.field('الموعد', UI2.input('due', (t && t.due) || U.dayOffset(1), 'date')) + '</div>' +
      UI2.field('الحالة', UI2.select('status', statusOpts, (t && t.status) || 'new')) +
      UI2.field('المخرج المطلوب', UI2.textarea('output', t && t.output, 2), 'إيه اللي المفروض يتسلّم بالظبط') +
      (t ? '<div class="handoff-box"><h4>لو المهمة بتنتقل قسم تاني</h4>' +
        UI2.field('إيه اللي اتسلّم؟', UI2.textarea('delivered', '', 2), 'مطلوب لو غيّرت القسم') +
        UI2.field('مين عليه الخطوة الجاية؟', UI2.select('nextOwnerId', [{ value: '', label: 'مفيش تغيير' }].concat(ownerOpts), t.nextOwnerId || '')) +
        '</div>' : '');
    UI2.modal({ title: t ? 'تعديل مهمة' : 'مهمة جديدة', form: t ? 'task-edit' : 'task-add', body: body, submitLabel: t ? 'حفظ' : 'أضف المهمة' });
    var f = document.querySelector('#modal-root form');
    if (t) f.dataset.id = t.id;
    if (preset.ownerId) f.dataset.presetOwner = preset.ownerId;
  };

  UI2.handoffForm = function (taskId, toStatus) {
    var t = S.task(taskId);
    if (!t) return;
    var st = S.state;
    var ownerOpts = [{ value: '', label: 'مفيش — هتفضل على نفس المسؤول' }].concat(
      st.members.filter(function (m) { return m.id !== t.ownerId; }).map(function (m) { return { value: m.id, label: m.name }; }));
    var body =
      '<p class="modal-lead">بتحوّل «' + esc(t.title) + '» لـ<b>' + esc(S.statusMeta(toStatus).label) + '</b>. سجّل التسليم عشان يبقى واضح إيه اللي اتعمل ومين عليه الخطوة الجاية.</p>' +
      UI2.field('إيه اللي اتسلّم؟', UI2.textarea('delivered', '', 3), 'مطلوب — مثال: الصفحة جاهزة + لينك المعاينة') +
      UI2.field('مين عليه الخطوة الجاية؟', UI2.select('nextOwnerId', ownerOpts, t.nextOwnerId || '')) +
      '<label class="check"><input type="checkbox" name="reassign" value="1"> انقل مسؤولية المهمة للشخص ده</label>';
    UI2.modal({ title: 'تسليم المهمة', form: 'handoff', body: body, submitLabel: 'سجّل التسليم وانقل' });
    var f = document.querySelector('#modal-root form');
    f.dataset.id = taskId;
    f.dataset.to = toStatus;
  };

  UI2.leadForm = function (l) {
    var stageOpts = KV.STAGES.map(function (s) { return { value: s, label: s }; });
    var body =
      UI2.field('اسم العميل أو الشركة', UI2.input('name', l && l.name, 'text', 'required')) +
      '<div class="two">' + UI2.field('المرحلة', UI2.select('stage', stageOpts, (l && l.stage) || 'جديد')) +
      UI2.field('آخر تواصل', UI2.input('lastContact', (l && l.lastContact) || U.todayISO(), 'date')) + '</div>' +
      UI2.field('الإجراء التالي', UI2.input('nextAction', l && l.nextAction, 'text', 'placeholder="مثال: متابعة الردود"')) +
      UI2.field('ميعاد الإجراء التالي', UI2.input('nextActionAt', (l && l.nextActionAt) || U.dayOffset(3), 'date')) +
      UI2.field('ملاحظات', UI2.textarea('notes', l && l.notes, 2));
    UI2.modal({ title: l ? 'تعديل عميل محتمل' : 'عميل محتمل جديد', form: l ? 'lead-edit' : 'lead-add', body: body, submitLabel: 'حفظ' });
    if (l) document.querySelector('#modal-root form').dataset.id = l.id;
  };

  UI2.deptForm = function (d) {
    var body =
      UI2.field('اسم القسم', UI2.input('name', d && d.name, 'text', 'required')) +
      UI2.field('وصف قصير', UI2.input('desc', d && d.desc, 'text')) +
      UI2.field('اللون', UI2.input('color', (d && d.color) || '#4EA1FF', 'color'));
    UI2.modal({ title: d ? 'تعديل قسم' : 'قسم جديد', form: d ? 'dept-edit' : 'dept-add', body: body, submitLabel: 'حفظ' });
    if (d) document.querySelector('#modal-root form').dataset.id = d.id;
  };

  UI2.sessionForm = function () {
    var st = S.state;
    var memberOpts = st.members.map(function (m) { return { value: m.id, label: m.name }; });
    var projOpts = st.projects.map(function (p) { return { value: p.id, label: p.name }; });
    var body =
      '<p class="modal-lead">غيّر الوضع عشان تشوف التطبيق زي ما كل نوع مستخدم هيشوفه. ده بيغيّر الصلاحيات فعلًا، مش شكل بس.</p>' +
      UI2.field('الوضع', UI2.select('role', [{ value: 'owner', label: 'المالك — كل حاجة' }, { value: 'team', label: 'عضو فريق — شغله بس' }, { value: 'client', label: 'عميل — مشروعه بس' }], st.session.role)) +
      UI2.field('لو الوضع «عضو فريق»: مين؟', UI2.select('memberId', memberOpts, st.session.memberId)) +
      UI2.field('لو الوضع «عميل»: أنهي مشروع؟', UI2.select('projectId', projOpts, st.session.projectId));
    UI2.modal({ title: 'وضع الاستخدام', form: 'session', body: body, submitLabel: 'طبّق' });
  };

  UI2.confirmForm = function (opts) {
    UI2.modal({
      title: opts.title, form: opts.form, danger: true, submitLabel: opts.submitLabel || 'أيوة، اعملها',
      body: '<p class="modal-lead">' + esc(opts.text) + '</p>'
    });
    var f = document.querySelector('#modal-root form');
    if (opts.id) f.dataset.id = opts.id;
  };
})();
