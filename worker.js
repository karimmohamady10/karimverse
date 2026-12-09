'use strict';
/* KarimVerse — طبقة التشغيل: بتشغّل مهام الأقسام واحدة واحدة
   عبر نفس الـedge function (المفتاح فضل على السيرفر). */
(function () {
  var KV = window.KV;
  var FN_URL = (window.KV_SUPABASE && window.KV_SUPABASE.url ? window.KV_SUPABASE.url : '') + '/functions/v1/worker';
  var ANON = (window.KV_SUPABASE && window.KV_SUPABASE.key) || '';
  var running = false;

  function toast(msg, kind) { try { KV.UI.toast(msg, kind || 'info'); } catch (e) {} }

  function authClient() {
    try {
      var st = window.KVSync && window.KVSync.status ? window.KVSync.status() : null;
      if (st && st.client) return st.client;
    } catch (e) {}
    return null;
  }
  function storedToken() {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf('-auth-token') === -1) continue;
        var v = JSON.parse(localStorage.getItem(k) || 'null');
        if (v && v.access_token) return v.access_token;
        if (v && v.currentSession && v.currentSession.access_token) return v.currentSession.access_token;
      }
    } catch (e) {}
    return null;
  }
  function token() {
    var c = authClient();
    if (!c || !c.auth) return Promise.resolve(storedToken());
    return c.auth.getSession().then(function (r) {
      return r && r.data && r.data.session ? r.data.session.access_token : storedToken();
    }).catch(function () { return storedToken(); });
  }

  function setWorking(taskId, ownerId) {
    KV.Actions.setUI({ working: taskId ? { taskId: taskId, ownerId: ownerId, startedAt: Date.now() } : null });
  }
  function setError(taskId, message) {
    KV.Actions.setUI({ workError: taskId ? { taskId: taskId, message: message } : null });
  }

  function openTasks() {
    var st = KV.store.state;
    return st.tasks.filter(function (t) { return t.status === 'new' || t.status === 'active'; })
      .sort(function (a, b) { return String(a.due || '').localeCompare(String(b.due || '')); });
  }

  function brief() {
    var st = KV.store.state;
    return JSON.stringify({
      today: KV.util.todayISO(),
      departments: st.departments.map(function (d) { return d.name; }),
      team: st.members.map(function (m) { return m.name + ' (' + m.role + ')'; }),
      openTasks: openTasks().slice(0, 12).map(function (t) { return t.title; })
    });
  }

  function workOne(task) {
    if (!task) return Promise.resolve({ ok: false, error: 'المهمة مش موجودة' });
    if (running) { toast('فيه شغل شغال بالفعل', 'warn'); return Promise.resolve({ ok: false, error: 'busy' }); }
    running = true;
    var st = KV.store.state;
    var dept = st.departments.filter(function (d) { return d.id === task.deptId; })[0] || null;
    var owner = st.members.filter(function (m) { return m.id === task.ownerId; })[0] || null;
    setError(null);
    setWorking(task.id, task.ownerId);
    if (task.status !== 'active') {
      KV.Actions.moveTask(task.id, 'active', { by: 'مساعد AI', note: 'بدء التنفيذ' });
    }
    var payload = {
      mode: 'work',
      task: {
        id: task.id,
        title: task.title,
        status: task.status,
        due: task.due,
        dept: dept ? dept.name : '',
        owner: owner ? owner.name : '',
        ownerRole: owner ? owner.role : '',
        project: KV.store.projectName(task.projectId)
      },
      context: brief()
    };
    function post(attempt) {
      return token().then(function (tk) {
        if (!tk) throw new Error('محتاج تكون داخل بحسابك');
        return fetch(FN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'apikey': ANON, 'Authorization': 'Bearer ' + tk },
          body: JSON.stringify(payload)
        });
      }).then(function (res) {
        /* 429 = rate limit on the free tier, 502/503 = model busy: wait and try again
           instead of killing the queue */
        var retryable = res.status === 429 || res.status === 502 || res.status === 503;
        if (retryable && attempt < 5) {
          var wait = [1500, 4000, 9000, 15000][attempt - 1] || 15000;
          toast('الموديل مشغول — هستنى ' + Math.round(wait / 1000) + ' ثانية وأجرب تاني', 'warn');
          return new Promise(function (done) { setTimeout(done, wait); }).then(function () { return post(attempt + 1); });
        }
        return res.text().then(function (t) {
          var d = null;
          try { d = JSON.parse(t); } catch (e) {}
          if (!res.ok) throw new Error((d && (d.error || d.message)) || ('فشل الاتصال (' + res.status + ')'));
          if (!d || !d.deliverable) throw new Error('الرد جه من غير تسليم');
          return d;
        });
      });
    }
    return post(1).then(function (d) {
      KV.Actions.updateTask(task.id, { output: d.deliverable });
      KV.Actions.moveTask(task.id, 'review', { delivered: d.deliverable.slice(0, 600), by: 'مساعد AI', note: 'تسليم آلي' });
      setWorking(null);
      running = false;
      try { if (window.KVSync && window.KVSync.push) window.KVSync.push(); } catch (e) {}
      toast('خلصت «' + task.title + '» وراحت للمراجعة', 'ok');
      return { ok: true, taskId: task.id };
    })['catch'](function (e) {
      var msg = (e && e.message) ? e.message : 'خطأ غير معروف';
      setWorking(null);
      setError(task.id, msg);
      running = false;
      toast('وقف الشغل: ' + msg, 'warn');
      return { ok: false, error: msg };
    });
  }

  function runBoard() {
    if (running) { toast('فيه شغل شغال بالفعل', 'warn'); return; }
    var q = openTasks();
    if (!q.length) { toast('مفيش مهام مفتوحة تشتغل', 'info'); return; }
    toast('بدأت على ' + q.length + ' مهمة، واحدة واحدة', 'info');
    var i = 0;
    function next() {
      if (i >= q.length) { toast('خلصت كل المهام المفتوحة', 'ok'); return; }
      var t = q[i++];
      workOne(t).then(function (r) { if (r && r.ok) setTimeout(next, 400); });
    }
    next();
  }

  window.KVWorker = { runBoard: runBoard, workOne: workOne, isRunning: function () { return running; }, openTasks: openTasks };
})();
