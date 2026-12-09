'use strict';
/* KarimVerse — المساعد الذكي.
   بينادي Supabase Edge Function اسمها assistant، والمفتاح بتاع الموديل
   متخزن في Supabase secrets ومش موجود في أي ملف هنا. */
(function () {
  var KV = window.KV;
  var FN_URL = (window.KV_SUPABASE && window.KV_SUPABASE.url ? window.KV_SUPABASE.url : '') + '/functions/v1/assistant';
  var ANON = (window.KV_SUPABASE && window.KV_SUPABASE.key) || '';
  var history = [];
  var busy = false;
  var connected = false;
  var built = false;
  var el = {};

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function today() { try { return KV.util.todayISO(); } catch (e) { return new Date().toISOString().slice(0, 10); } }

  function snapshot() {
    var st = KV.store.state;
    var tasks = st.tasks.slice(0, 80).map(function (t) {
      return { id: t.id, title: t.title, status: t.status, owner: t.ownerId, dept: t.deptId, due: t.due };
    });
    return JSON.stringify({
      today: today(),
      me: { memberId: st.session && st.session.memberId, role: st.session && st.session.role, name: st.session && st.session.name },
      statuses: KV.STATUS.map(function (s) { return s.id + '=' + s.label; }),
      departments: st.departments.map(function (d) { return { id: d.id, name: d.name }; }),
      members: st.members.map(function (m) { return { id: m.id, name: m.name, role: m.role, dept: m.deptId, type: m.type, avail: m.availability }; }),
      tasks: tasks,
      leads: st.leads.length
    });
  }

  function build() {
    if (built) return;
    built = true;
    var wrap = document.createElement('div');
    wrap.className = 'ai-root';
    wrap.innerHTML =
      '<button class="ai-fab" id="ai-fab" type="button" aria-label="افتح مساعد AI"><span class="ai-fab-dot"></span>مساعد AI</button>' +
      '<section class="ai-panel" id="ai-panel" hidden aria-label="مساعد AI">' +
      '  <header class="ai-head">' +
      '    <div><strong>مساعد AI</strong><span class="ai-state" id="ai-state">غير متصل</span></div>' +
      '    <button class="ai-x" id="ai-x" type="button" aria-label="اقفل">✕</button>' +
      '  </header>' +
      '  <div class="ai-log" id="ai-log"></div>' +
      '  <form class="ai-form" id="ai-form">' +
      '    <input class="inp ai-inp" id="ai-inp" type="text" autocomplete="off" placeholder="اسألني عن الشغل…" />' +
      '    <button class="btn btn-primary ai-send" id="ai-send" type="submit">ابعت</button>' +
      '  </form>' +
      '</section>';
    document.body.appendChild(wrap);
    el.fab = document.getElementById('ai-fab');
    el.panel = document.getElementById('ai-panel');
    el.log = document.getElementById('ai-log');
    el.state = document.getElementById('ai-state');
    el.form = document.getElementById('ai-form');
    el.inp = document.getElementById('ai-inp');
    el.send = document.getElementById('ai-send');
    el.fab.addEventListener('click', open);
    document.getElementById('ai-x').addEventListener('click', close);
    el.form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = (el.inp.value || '').trim();
      if (!v) return;
      el.inp.value = '';
      send(v);
    });
    if (localStorage.getItem('kv_ai_ok') === '1') setState(true, 'متصل');
  }

  function open() {
    build();
    el.panel.hidden = false;
    document.body.classList.add('ai-open');
    if (!el.log.childElementCount) {
      sys('اسألني عن مهامك: مين مشغول بإيه، إيه المتأخر، إيه اللي جاي. وتقدر تقولي «اعمل مهمة…» أو «خلّي مهمة … مكتملة».');
    }
    setTimeout(function () { try { el.inp.focus(); } catch (e) {} }, 60);
  }
  function close() {
    if (el.panel) el.panel.hidden = true;
    document.body.classList.remove('ai-open');
  }

  function setState(ok, text) {
    connected = ok;
    if (!built) return;
    el.state.textContent = text || (ok ? 'متصل' : 'غير متصل');
    el.state.className = 'ai-state ' + (ok ? 'on' : 'off');
    el.fab.classList.toggle('on', ok);
    try {
      var st = KV.store.state;
      var m = st.members.filter(function (x) { return x.type === 'ai'; })[0];
      if (m && !!m.connected !== ok) {
        KV.Actions.updateMember(m.id, { connected: ok, role: ok ? 'مساعد ذكي · Gemini' : 'مساعد ذكي (غير مربوط)' });
      }
    } catch (e) {}
  }

  function bubble(kind, text) {
    var d = document.createElement('div');
    d.className = 'ai-msg ai-' + kind;
    d.innerHTML = '<span>' + esc(text) + '</span>';
    el.log.appendChild(d);
    el.log.scrollTop = el.log.scrollHeight;
    return d;
  }
  function sys(t) { bubble('sys', t); }

  function runAction(a) {
    try {
      if (a.type === 'create_task') {
        var r = KV.Actions.addTask({
          title: a.title,
          ownerId: a.ownerId || (KV.store.state.session && KV.store.state.session.memberId),
          due: a.due,
          status: a.status || 'new'
        });
        if (r && r.ok) { bubble('sys', 'اتعملت مهمة: ' + a.title); try { if (window.KVSync && window.KVSync.push) window.KVSync.push(); } catch (e) {} }
        else bubble('err', 'مقدرتش أعمل المهمة: ' + ((r && r.error) || 'سبب غير معروف'));
      } else if (a.type === 'set_status') {
        var r2 = KV.Actions.moveTask(a.taskId, a.status, {
          delivered: (a.delivered || '').trim() || 'تحديث من مساعد AI',
          by: 'مساعد AI'
        });
        if (r2 && r2.ok) { bubble('sys', 'اتغيرت حالة «' + r2.task.title + '» لـ ' + a.status); try { if (window.KVSync && window.KVSync.push) window.KVSync.push(); } catch (e) {} }
        else bubble('err', 'مقدرتش أغير الحالة: ' + ((r2 && r2.error) || 'سبب غير معروف'));
      } else {
        bubble('err', 'أمر غير معروف: ' + (a.type || 'بدون نوع'));
      }
    } catch (e) {
      bubble('err', 'تنفيذ الأمر فشل: ' + e.message);
    }
  }

  function send(text) {
    build();
    if (busy) return;
    busy = true;
    bubble('user', text);
    history.push({ role: 'user', text: text });
    el.send.disabled = true;
    var thinking = bubble('ai', '…بفكر');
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
      var client = authClient();
      if (!client || !client.auth) return Promise.resolve(storedToken());
      return client.auth.getSession().then(function (r) {
        return r && r.data && r.data.session ? r.data.session.access_token : storedToken();
      }).catch(function () { return storedToken(); });
    }

    token().then(function (tk) {
      if (!tk) throw new Error('لازم تكون داخل بحسابك في التطبيق عشان المساعد يشتغل');
      return fetch(FN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'apikey': ANON, 'Authorization': 'Bearer ' + tk },
        body: JSON.stringify({ messages: history.slice(-10), context: snapshot() })
      });
    }).then(function (res) {
      return res.text().then(function (t) {
        var data = null;
        try { data = JSON.parse(t); } catch (e) {}
        if (!res.ok) {
          var msg = (data && (data.error || data.message)) || ('فشل الاتصال (' + res.status + ')');
          if (data && data.detail) msg += ' — ' + String(data.detail).slice(0, 120);
          throw new Error(msg);
        }
        if (!data) throw new Error('رد غير مفهوم من السيرفر');
        return data;
      });
    }).then(function (data) {
      thinking.remove();
      var reply = data.reply || '(رد فاضي)';
      bubble('ai', reply);
      history.push({ role: 'assistant', text: reply });
      setState(true, 'متصل · ' + (data.model || 'Gemini'));
      localStorage.setItem('kv_ai_ok', '1');
      if (data.action) runAction(data.action);
    }).catch(function (e) {
      thinking.remove();
      var m = (e && e.message) ? e.message : 'خطأ غير معروف';
      bubble('err', 'المساعد مش قادر يرد: ' + m);
      setState(false, 'غير متصل');
      try { localStorage.removeItem('kv_ai_ok'); } catch (er) {}
    }).then(function () {
      busy = false;
      el.send.disabled = false;
    });
  }

  window.KVAssistant = { open: open, close: close, send: send, isConnected: function () { return connected; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();
