'use strict';
/* KarimVerse — bootstrap, routing, events */
(function () {
  var KV = window.KV, UI = KV.UI, S = KV.store, A = KV.Actions, esc = KV.util.esc, U = KV.util;
  var lastDrag = 0;

  function render() {
    var st = S.state;
    document.documentElement.style.setProperty('--accent', st.settings.accent || '#FFD400');
    UI.renderTopbar();
    UI.renderTabs();
    var view = st.ui.view;
    var main = document.getElementById('view');
    var html = '';
    if (view === 'office') html = UI.renderOffice();
    else if (view === 'tasks') html = UI.renderTasks();
    else if (view === 'today') html = KV.renderToday();
    else if (view === 'leads') html = KV.renderLeads();
    else if (view === 'team') html = KV.renderTeam();
    else if (view === 'settings') html = KV.renderSettings();
    else if (view === 'project') html = KV.renderProject();
    main.innerHTML = html;
    main.className = 'view view-' + view;
    UI.refreshDrawer();
    if (view === 'office') {
      KV.office.setState(st);
      if (st.ui.mode !== '2d') {
        var host = document.getElementById('office-host');
        if (host) KV.office.mount(host, document.getElementById('minimap'));
      }
    }
  }

  var VIEWS = ['office', 'tasks', 'today', 'leads', 'team', 'settings', 'project'];
  function nav(view, keepHash) {
    S.state.ui.view = view;
    S.save();
    if (!keepHash && location.hash !== '#' + view) {
      try { history.replaceState(null, '', '#' + view); } catch (e) {}
    }
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------- office picking ---------- */
  KV.office.onPick = function (hit) {
    if (!hit) { UI.closeDrawer(); return; }
    if (hit.type === 'member') UI.openMember(hit.id);
    else if (hit.type === 'dept') UI.openDept(hit.id);
    else if (hit.type === 'board') nav('tasks');
    else if (hit.type === 'meeting') { UI.toast('غرفة الاجتماعات — مكان مراجعة التسليم', 'info'); nav('today'); }
    else if (hit.type === 'reception') UI.toast('الاستقبال: هنا بتستقبل العملاء الجدد', 'info');
  };

  /* ---------- click routing ---------- */
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el) return;
    if (Date.now() - lastDrag < 220) return;
    var parts = el.getAttribute('data-act').split(':');
    var act = parts[0], id = parts[1], val = parts.slice(2).join(':');
    var st = S.state;

    switch (act) {
      case 'nav': nav(id); break;
      case 'session': UI.sessionForm(); break;
      case 'close-modal': UI.closeModal(); break;
      case 'close-drawer': UI.closeDrawer(); break;
      case 'toggle-view':
        if (st.ui.mode === '3d') A.setUI({ mode: '2d' });
        else A.setUI({ mode: '3d', officeFail: '' });
        break;
      case 'work-all': KVWorker.runBoard(); break;
      case 'work-task': KVWorker.workOne(S.task(id)); break;
      case 'approve': {
        var ap = A.approve(id);
        if (!ap || ap.ok === false) { UI.toast((ap && ap.error) || 'مش قادر أعتمد', 'warn'); break; }
        try { if (window.KVSync && window.KVSync.push) window.KVSync.push(); } catch (e) {}
        UI.closeDrawer();
        UI.toast('اتعمد التسليم واتقفلت المهمة', 'ok');
        break;
      }
      case 'reject': {
        var ta = document.getElementById('reject-reason');
        var why = ta ? String(ta.value || '').trim() : '';
        if (!why) { UI.toast('اكتب سبب الرفض الأول عشان يعرف يعيد إيه', 'warn'); if (ta) ta.focus(); break; }
        UI.closeDrawer();
        UI.toast('رفضت التسليم، بيعيد الشغل بملاحظتك', 'info');
        KVWorker.redo(id, why);
        break;
      }
      case 'toggle-quicknav':
        A.setUI({ quickNav: !st.ui.quickNav });
        break;
      case 'office-zoom-in': KV.office.zoom(1.15); break;
      case 'office-zoom-out': KV.office.zoom(0.87); break;
      case 'office-rot-l': KV.office.rotate(-0.22); break;
      case 'office-rot-r': KV.office.rotate(0.22); break;
      case 'office-reset': KV.office.reset(); break;

      case 'open-member': KV.office.select({ type: 'member', id: id }); UI.openMember(id); break;
      case 'open-dept': KV.office.select({ type: 'dept', id: id }); UI.openDept(id); break;
      case 'open-task': UI.openTask(id); break;

      case 'add-member': if (guard('members')) UI.memberForm(null); break;
      case 'edit-member': UI.memberForm(S.member(id)); break;
      case 'del-member':
        if (!guard('members')) break;
        UI.confirmForm({
          title: 'حذف عضو', form: 'del-member', id: id, submitLabel: 'احذف',
          text: 'هتحذف «' + S.memberName(id) + '» نهائي. لو عليه مهام مفتوحة لازم تنقلها الأول.'
        });
        break;
      case 'set-avail':
        if (!S.can('members') && !(st.session.role === 'team' && st.session.memberId === id)) { UI.toast('مش مسموح في الوضع الحالي', 'warn'); break; }
        A.updateMember(id, { availability: val });
        UI.openMember(id);
        break;

      case 'add-task': if (guard('tasks')) UI.taskForm(null, { ownerId: id || null }); break;
      case 'add-task-dept': if (guard('tasks')) UI.taskForm(null, { deptId: id }); break;
      case 'edit-task': if (guard('tasks')) UI.taskForm(S.task(id)); break;
      case 'del-task':
        if (!guard('tasks')) break;
        UI.confirmForm({ title: 'حذف مهمة', form: 'del-task', id: id, submitLabel: 'احذف', text: 'هتحذف المهمة وسجل التسليم بتاعها نهائي.' });
        break;
      case 'move':
        doMove(id, val);
        break;

      case 'add-lead': if (guard('leads')) UI.leadForm(null); break;
      case 'edit-lead': if (guard('leads')) UI.leadForm(S.lead(id)); break;
      case 'del-lead':
        if (!guard('leads')) break;
        UI.confirmForm({ title: 'حذف عميل محتمل', form: 'del-lead', id: id, submitLabel: 'احذف', text: 'هتحذف العميل من السجل.' });
        break;

      case 'add-dept': if (guard('depts')) UI.deptForm(null); break;
      case 'edit-dept': if (guard('depts')) UI.deptForm(S.dept(id)); break;
      case 'del-dept':
        if (!guard('depts')) break;
        UI.confirmForm({ title: 'حذف قسم', form: 'del-dept', id: id, submitLabel: 'احذف', text: 'هتحذف القسم «' + S.deptName(id) + '».' });
        break;

      case 'set-setting':
        if (!guard('settings')) break;
        var patch = {}; patch[id] = val === 'true' ? true : val === 'false' ? false : val;
        A.setSettings(patch);
        break;

      case 'request-int':
        if (!guard('settings')) break;
        var res = A.requestIntegration(id);
        if (res.ok) UI.toast('اتسجل طلب ربط — محتاج موافقة كريم وربط خارجي فعلي', 'info');
        break;

      case 'export-data': exportData(); break;
      case 'import-data': { var f = document.getElementById('import-file'); if (f) f.click(); break; }
      case 'clear-demo':
        if (!guard('data')) break;
        UI.confirmForm({ title: 'شيل بيانات العرض', form: 'clear-demo', submitLabel: 'شيلها', text: 'هتشيل كل الشخصيات التجريبية والمهام اللي عليها. الحسابات الحقيقية والمشاريع تفضل.' });
        break;
      case 'reset-demo':
        if (!guard('data')) break;
        UI.confirmForm({ title: 'رجّع البيانات التجريبية', form: 'reset-demo', submitLabel: 'رجّعها', text: 'هتستبدل كل البيانات الحالية بالبيانات التجريبية الأصلية. متعملش كده لو دخلت شغل حقيقي.' });
        break;

      case 'team-filter': A.setUI({ teamFilter: id }); break;
      default: break;
    }
  });

  function guard(what) {
    if (S.can(what)) return true;
    UI.toast('الوضع الحالي (' + S.sessionLabel() + ') مش مسموح له بالإجراء ده', 'warn');
    return false;
  }

  function doMove(id, to) {
    var t = S.task(id);
    if (!t) return;
    if (!S.can('tasks')) { UI.toast('مش مسموح في الوضع الحالي', 'warn'); return; }
    if (t.status === to) return;
    if (to === 'review' || to === 'done') { UI.handoffForm(id, to); return; }
    var res = A.moveTask(id, to, {});
    if (res.ok) { UI.toast('المهمة بقت «' + S.statusMeta(to).label + '»'); if (!document.getElementById('drawer').hidden) UI.openTask(id); }
    else UI.toast(res.error, 'warn');
  }

  /* ---------- change routing ---------- */
  document.addEventListener('change', function (e) {
    var el = e.target;
    if (el.id === 'import-file') {
      var file = el.files && el.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var res = A.importJSON(String(reader.result));
        if (res.ok) { UI.toast('اتستوردت البيانات'); render(); }
        else UI.toast(res.error, 'warn');
      };
      reader.readAsText(file);
      return;
    }
    var act = el.getAttribute('data-act');
    if (act === 'filter-dept') A.setUI({ taskDept: el.value });
    else if (act === 'filter-owner') A.setUI({ taskOwner: el.value });
  });

  /* ---------- forms ---------- */
  document.addEventListener('submit', function (e) {
    var form = e.target.closest('form[data-form]');
    if (!form) return;
    e.preventDefault();
    var kind = form.getAttribute('data-form');
    var v = {};
    new FormData(form).forEach(function (val, key) { v[key] = typeof val === 'string' ? val : val; });
    var res;

    switch (kind) {
      case 'settings':
        res = A.setSettings({ company: v.company, tagline: v.tagline, field: v.field, accent: v.accent || S.state.settings.accent });
        break;
      case 'member-add':
        res = A.addMember(v);
        break;
      case 'member-edit':
        res = A.updateMember(form.dataset.id, {
          name: v.name, role: v.role, deptId: v.deptId, type: v.type, availability: v.availability,
          responsibilities: (v.responsibilities || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean)
        });
        break;
      case 'task-add':
        res = A.addTask(v);
        break;
      case 'task-edit': {
        var t = S.task(form.dataset.id);
        var deptChanged = v.deptId && t && v.deptId !== t.deptId;
        if (deptChanged && !(v.delivered || '').trim()) {
          UI.toast('غيّرت القسم — اكتب إيه اللي اتسلّم الأول', 'warn');
          return;
        }
        res = A.updateTask(form.dataset.id, {
          title: v.title, projectId: v.projectId, ownerId: v.ownerId, deptId: v.deptId,
          due: v.due, status: v.status, output: v.output
        }, deptChanged ? { delivered: v.delivered, nextOwnerId: v.nextOwnerId || null, by: S.sessionLabel() } : null);
        break;
      }
      case 'handoff':
        res = A.moveTask(form.dataset.id, form.dataset.to, {
          delivered: v.delivered, nextOwnerId: v.nextOwnerId || null, reassign: v.reassign === '1'
        });
        break;
      case 'lead-add':
        res = A.addLead(v);
        break;
      case 'lead-edit':
        res = A.updateLead(form.dataset.id, v);
        break;
      case 'dept-add':
        res = A.addDept(v);
        break;
      case 'dept-edit':
        res = A.updateDept(form.dataset.id, v);
        break;
      case 'session':
        res = A.setSession({ role: v.role, memberId: v.memberId, projectId: v.projectId });
        break;
      case 'del-member': res = A.deleteMember(form.dataset.id); break;
      case 'del-task': res = A.deleteTask(form.dataset.id); break;
      case 'del-lead': res = A.deleteLead(form.dataset.id); break;
      case 'del-dept': res = A.deleteDept(form.dataset.id); break;
      case 'clear-demo': res = A.clearDemoData(); break;
      case 'reset-demo': res = A.resetDemo(); break;
      default: res = { ok: true };
    }
    if (!res) return;
    if (!res.ok) { UI.toast(res.error, 'warn'); return; }
    UI.closeModal();
    UI.toast('اتحفظ');
    render();
    if (kind === 'member-edit') UI.openMember(form.dataset.id);
  });

  /* ---------- drag & drop on the kanban ---------- */
  document.addEventListener('dragstart', function (e) {
    var card = e.target.closest('.kcard');
    if (!card) return;
    e.dataTransfer.setData('text/plain', card.dataset.task);
    e.dataTransfer.effectAllowed = 'move';
    card.classList.add('dragging');
  });
  document.addEventListener('dragend', function (e) {
    var card = e.target.closest('.kcard');
    if (card) card.classList.remove('dragging');
    Array.prototype.forEach.call(document.querySelectorAll('.kcol.over'), function (c) { c.classList.remove('over'); });
    lastDrag = Date.now();
  });
  document.addEventListener('dragover', function (e) {
    var col = e.target.closest('.kcol');
    if (!col) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    col.classList.add('over');
  });
  document.addEventListener('dragleave', function (e) {
    var col = e.target.closest('.kcol');
    if (col) col.classList.remove('over');
  });
  document.addEventListener('drop', function (e) {
    var col = e.target.closest('.kcol');
    if (!col) return;
    e.preventDefault();
    col.classList.remove('over');
    lastDrag = Date.now();
    var id = e.dataTransfer.getData('text/plain');
    if (id) doMove(id, col.dataset.drop);
  });

  /* ---------- export / keyboard ---------- */
  function exportData() {
    var blob = new Blob([A.exportJSON()], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'karimverse-' + U.todayISO() + '.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    UI.toast('اتصدّر ملف البيانات');
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { UI.closeModal(); UI.closeDrawer(); }
  });

  /* ---------- self test ---------- */
  function runSelfTest() {
    var params = new URLSearchParams(location.search);
    var phase = params.get('selftest');
    if (!phase) return false;
    var results = [];
    function step(name, fn) {
      try { var ok = fn(); results.push({ name: name, ok: !!ok }); }
      catch (err) { results.push({ name: name, ok: false, err: String(err) }); }
    }
    if (phase === '1') {
      var memberId, taskId;
      step('add member', function () {
        var r = A.addMember({ name: 'عضو اختبار', role: 'اختبار', deptId: S.state.departments[0].id, type: 'human', responsibilities: 'اختبار الحفظ' });
        memberId = r.member && r.member.id; return r.ok && !!memberId;
      });
      step('assign task to new member', function () {
        var r = A.addTask({ title: 'مهمة اختبار الحفظ', projectId: S.state.projects[0].id, ownerId: memberId, due: U.todayISO(), status: 'new', output: 'حفظ بعد إعادة التحميل' });
        taskId = r.task && r.task.id; return r.ok && !!taskId;
      });
      step('move to review without handoff note is rejected', function () {
        var r = A.moveTask(taskId, 'review', {}); return r.ok === false;
      });
      step('move to review with handoff note', function () {
        var r = A.moveTask(taskId, 'review', { delivered: 'اتسلّم في الاختبار', nextOwnerId: 'm-owner' });
        return r.ok && r.task.status === 'review' && r.task.history.length === 1;
      });
      step('saved in localStorage', function () {
        var raw = localStorage.getItem(KV.storageKey()); if (!raw) return false;
        var s = JSON.parse(raw);
        return s.members.some(function (m) { return m.id === memberId; }) && s.tasks.some(function (t) { return t.id === taskId && t.status === 'review'; });
      });
      try { localStorage.setItem('kv.selftest', JSON.stringify({ memberId: memberId, taskId: taskId, results: results })); } catch (e) {}
      setTimeout(function () { location.replace(location.pathname + '?selftest=2'); }, 400);
      return true;
    }
    if (phase === '2') {
      var saved = {};
      try { saved = JSON.parse(localStorage.getItem('kv.selftest') || '{}'); } catch (e) {}
      step('state persisted after reload: member', function () { return S.state.members.some(function (m) { return m.id === saved.memberId; }); });
      step('state persisted after reload: task in review', function () {
        var t = S.task(saved.taskId); return t && t.status === 'review' && t.history.length === 1;
      });
      step('handoff recorded who delivered what and next owner', function () {
        var t = S.task(saved.taskId); var h = t.history[0];
        return h.delivered === 'اتسلّم في الاختبار' && h.nextOwnerId === 'm-owner';
      });
      step('role switch blocks settings for team', function () {
        A.setSession({ role: 'team', memberId: saved.memberId });
        var blocked = A.setSettings({ company: 'X' }).ok === false;
        A.setSession({ role: 'owner', memberId: 'm-owner' });
        return blocked;
      });
      var all = (saved.results || []).concat(results);
      var pass = all.every(function (r) { return r.ok; });
      var box = document.createElement('pre');
      box.id = 'selftest-out';
      box.textContent = (pass ? 'SELFTEST PASS' : 'SELFTEST FAIL') + '\n' + all.map(function (r) {
        return (r.ok ? 'PASS ' : 'FAIL ') + r.name + (r.err ? ' — ' + r.err : '');
      }).join('\n');
      box.style.cssText = 'position:fixed;inset-inline-start:8px;bottom:8px;z-index:9999;background:#000;color:#0f0;font:12px monospace;padding:8px;max-width:520px;white-space:pre-wrap;border:1px solid #333';
      document.body.appendChild(box);
      document.title = pass ? 'SELFTEST PASS' : 'SELFTEST FAIL';
      return true;
    }
    return false;
  }

  /* ---------- boot ---------- */
  function boot() {
    var fresh = true;
    try { fresh = !window.localStorage.getItem(KV.storageKey()); } catch (e) {}
    S.load();
    if (fresh && window.innerWidth < 820) { S.state.ui.mode = '2d'; S.save(); }
    var h = (location.hash || '').replace('#', '');
    if (VIEWS.indexOf(h) !== -1) S.state.ui.view = h;
    S.subscribe(function () { render(); });
    render();
    if (!runSelfTest()) {
      // first-run hint
      if (!sessionStorage.getItem('kv.hint')) {
        sessionStorage.setItem('kv.hint', '1');
        setTimeout(function () { UI.toast('أهلًا — دوس على أي شخص في المقر تشوف شغله', 'info'); }, 900);
      }
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
