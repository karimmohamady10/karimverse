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

  /* فحص التسليم قبل ما يروح للمراجعة: لينكات، أرقام، أسماء، خلط حروف */
  function checks(task, deliverable, sources, links) {
    var out = [];
    var ref = [task.title, task.output, task.deliverable, task.sources, brief()].join(' ');
    var refLower = ref.toLowerCase();

    out.push({ id: 'src', label: 'فيه مصادر مكتوبة', ok: !!(sources || '').trim() });

    var list = (links || []).map(function (u) {
      if (u && typeof u === 'object') return u;
      return { url: String(u), status: 0, ok: false, unverified: true };
    });
    /* السيرفر بيفتح كل لينك ويرجع الستاتس، والقاعدة: 200 بس */
    var good = list.filter(function (u) {
      if (u.unverified) {
        try { var x = new URL(u.url); return !!x.hostname && x.hostname.indexOf('.') > 0; } catch (e) { return false; }
      }
      return u.status === 200;
    });
    var bad = list.filter(function (u) { return good.indexOf(u) === -1; });
    out.push({
      id: 'links',
      label: list.length
        ? ('اللينكات فتحت: ' + good.length + '/' + list.length + (bad.length ? ' (' + bad[0].status + ')' : ''))
        : 'مفيش لينكات في التسليم',
      ok: list.length ? good.length === list.length : true
    });

    var nums = String(deliverable || '').match(/[0-9]+/g) || [];
    var foreign = [];
    nums.forEach(function (n) { if (n.length > 1 && ref.indexOf(n) === -1 && foreign.indexOf(n) === -1) foreign.push(n); });
    out.push({
      id: 'nums',
      label: foreign.length ? ('أرقام مش من المهمة: ' + foreign.slice(0, 4).join('، ')) : 'الأرقام كلها من المهمة',
      ok: foreign.length === 0
    });

    var lat = String(deliverable || '').match(/[A-Za-z][A-Za-z0-9&.\-]{2,}/g) || [];
    var unknown = [];
    lat.forEach(function (w) { if (refLower.indexOf(w.toLowerCase()) === -1 && unknown.indexOf(w) === -1) unknown.push(w); });
    out.push({
      id: 'names',
      label: unknown.length ? ('أسماء إنجليزية مش من المهمة: ' + unknown.slice(0, 4).join('، ')) : 'مفيش أسماء مخترعة',
      ok: unknown.length === 0
    });

    var glued = /[\u0621-\u064A][A-Za-z]|[A-Za-z][\u0621-\u064A]/.test(String(deliverable || ''));
    out.push({ id: 'mix', label: glued ? 'فيه حروف إنجليزي جوه كلمة عربية' : 'مفيش خلط حروف', ok: !glued });
    return out;
  }

  function workOne(task, opts) {
    opts = opts || {};
    if (!task) return Promise.resolve({ ok: false, error: 'المهمة مش موجودة' });
    if (running) { toast('فيه شغل شغال بالفعل', 'warn'); return Promise.resolve({ ok: false, error: 'busy' }); }
    running = true;
    var st = KV.store.state;
    var dept = st.departments.filter(function (d) { return d.id === task.deptId; })[0] || null;
    var owner = st.members.filter(function (m) { return m.id === task.ownerId; })[0] || null;
    var revision = (opts.reason || '').trim();
    setError(null);
    setWorking(task.id, task.ownerId);
    if (task.status !== 'active') {
      KV.Actions.moveTask(task.id, 'active', { by: 'مساعد AI', note: revision ? 'إعادة تنفيذ بعد الرفض' : 'بدء التنفيذ' });
    }
    var payload = {
      mode: 'work',
      task: {
        id: task.id,
        title: task.title,
        status: task.status,
        due: task.due,
        output: task.output || '',
        dept: dept ? dept.name : '',
        owner: owner ? owner.name : '',
        ownerRole: owner ? owner.role : '',
        project: KV.store.projectName(task.projectId)
      },
      context: brief(),
      revision: revision,
      previous: revision ? (task.deliverable || '') : ''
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
      var deliverable = String(d.deliverable || '').trim();
      if (!deliverable) throw new Error('الرد جه من غير تسليم');
      var sources = String(d.sources || '').trim();
      var arts = Array.isArray(d.artifacts) ? d.artifacts : [];
      var artErrs = Array.isArray(d.artifactErrors) ? d.artifactErrors : [];
      if (arts.length) {
        var okArts = arts.filter(function (a) { return a.status === 200; }).length;
        sources += (sources ? '\n' : '') + 'ملفات حقيقية: ' + okArts + '/' + arts.length + '\n' + arts.map(function (a) { return a.url; }).join('\n');
      }
      var list = checks(task, deliverable, sources, d.links || []);
      if (artErrs.length) list.push({ id: 'files', label: 'رفع الملفات: ' + artErrs[0].slice(0, 60), ok: false });
      var passed = list.filter(function (c) { return c.ok; }).length;
      KV.Actions.setDeliverable(task.id, { deliverable: deliverable, sources: sources, checklist: list });
      KV.Actions.moveTask(task.id, 'review', {
        delivered: deliverable.slice(0, 600), by: 'مساعد AI',
        note: (revision ? 'تسليم بعد إعادة (' : 'تسليم آلي (') + passed + '/' + list.length + ')'
      });
      setWorking(null);
      running = false;
      try { if (window.KVSync && window.KVSync.push) window.KVSync.push(); } catch (e) {}
      toast('خلصت «' + task.title + '» — تحقق ' + passed + '/' + list.length + ' وراحت للمراجعة', passed === list.length ? 'ok' : 'warn');
      return { ok: true, taskId: task.id, passed: passed, total: list.length };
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

  /* رفض التسليم: يرجع المهمة للتنفيذ ويكتب السبب، والعامل يعيد الشغل بالسبب ده */
  function redo(taskId, reason) {
    var t = KV.store.task(taskId);
    if (!t) return Promise.resolve({ ok: false, error: 'المهمة مش موجودة' });
    var why = (reason || '').trim();
    if (!why) return Promise.resolve({ ok: false, error: 'اكتب سبب الرفض الأول' });
    var r = KV.Actions.reject(taskId, { reason: why, by: 'كريم' });
    if (!r || r.ok === false) return Promise.resolve({ ok: false, error: (r && r.error) || 'مش قادر أرفض' });
    try { if (window.KVSync && window.KVSync.push) window.KVSync.push(); } catch (e) {}
    toast('رجعت للتنفيذ بملاحظتك، بيعيد الشغل دلوقتي', 'info');
    return workOne(KV.store.task(taskId), { reason: why });
  }

  window.KVWorker = { runBoard: runBoard, workOne: workOne, redo: redo, checks: checks, isRunning: function () { return running; }, openTasks: openTasks };
})();
