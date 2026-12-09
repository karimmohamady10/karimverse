'use strict';
/* KarimVerse — Supabase sync layer: auth, pull/push, realtime, offline fallback */
(function () {
  var KV = window.KV;
  var CFG = window.KV_SUPABASE || {};
  if (!KV) return;

  var S = {
    client: null,
    session: null,
    profile: null,
    orgId: null,
    role: 'owner',
    isAdmin: true,
    status: 'off',       // off | connecting | syncing | synced | local | error | readonly
    error: '',
    lastSync: null,
    pushTimer: null,
    pushInFlight: false,
    pushQueued: false,
    flushTimer: null,
    pullInFlight: false,
    channel: null,
    gateDismissed: false,
    ready: false,
    // fingerprint of every row as the database last showed it (or as we last wrote it):
    // a row is pushed only when it differs from this, so one device never overwrites
    // another device's edit with a stale copy
    known: { departments: {}, members: {}, projects: {}, tasks: {}, leads: {}, task_history: {} },
    knownReady: false
  };

  var TABLES = ['departments', 'members', 'projects', 'tasks', 'task_history', 'leads'];

  /* ---------------- helpers ---------------- */
  function nowIso() { return new Date().toISOString(); }
  function byId(a, b) { return String(a.id).localeCompare(String(b.id)); }
  function setStatus(s, err) {
    S.status = s;
    S.error = err || '';
    paintBar();
  }

  function num(v) { return (v === null || v === undefined || isNaN(Number(v))) ? 0 : Number(v); }

  function fp(row) {
    var c = {};
    Object.keys(row).forEach(function (k) { if (k !== 'updated_at') c[k] = row[k]; });
    return JSON.stringify(c);
  }

  function remember(table, rows) {
    var map = {};
    rows.forEach(function (r) { map[r.id] = fp(r); });
    S.known[table] = map;
  }

  function dirtyRows(table, rows) {
    var known = S.known[table] || {};
    return rows.filter(function (r) { return known[r.id] !== fp(r); });
  }

  function anyDirty() {
    var st = KV.state;
    if (!st || !S.knownReady) return false;
    var org = S.orgId;
    var depts = (st.departments || []).map(function (d, i) { return rowDept(d, i, org); });
    var members = (st.members || []).map(function (m, i) { return rowMember(m, i, org); });
    var projects = (st.projects || []).map(function (p, i) { return rowProject(p, i, org); });
    var tasks = (st.tasks || []).map(function (t) { return rowTask(t, org); });
    var leads = (st.leads || []).map(function (l, i) { return rowLead(l, i, org); });
    var hist = [];
    (st.tasks || []).forEach(function (t) { (t.history || []).forEach(function (h, i) { hist.push(rowHist(t.id, h, i, org)); }); });
    return ['departments:depts', 'members:members', 'projects:projects', 'tasks:tasks', 'leads:leads', 'history:hist'].some(function (pair) {
      var parts = pair.split(':');
      var rows = { depts: depts, members: members, projects: projects, tasks: tasks, leads: leads, hist: hist }[parts[1]];
      return dirtyRows(parts[0], rows).length > 0;
    });
  }

  function escHtml(v) {
    return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /* ---------------- row <-> app object mapping ---------------- */
  function rowDept(d, i, org) {
    return { id: d.id, org_id: org, name: d.name, color: d.color || '#FFD400', desc_text: d.desc || '',
      x: num(d.x), y: num(d.y), sort: i, updated_at: nowIso() };
  }
  function appDept(r) {
    return { id: r.id, name: r.name, color: r.color || '#FFD400', desc: r.desc_text || '', x: num(r.x), y: num(r.y) };
  }
  function rowMember(m, i, org) {
    return { id: m.id, org_id: org, name: m.name, role: m.role || '', dept_id: m.deptId || null,
      type: m.type || 'demo', connected: !!m.connected, availability: m.availability || 'available',
      responsibilities: m.responsibilities || [], email: m.email || null, sort: i, updated_at: nowIso() };
  }
  function appMember(r) {
    return { id: r.id, name: r.name, role: r.role || '', deptId: r.dept_id || null, type: r.type || 'demo',
      connected: !!r.connected, availability: r.availability || 'available',
      responsibilities: r.responsibilities || [], email: r.email || undefined, createdAt: r.updated_at };
  }
  function rowProject(p, i, org) {
    return { id: p.id, org_id: org, name: p.name, client: p.client || '', status: p.status || '',
      sort: i, updated_at: nowIso() };
  }
  function appProject(r) { return { id: r.id, name: r.name, client: r.client || '', status: r.status || '' }; }

  function rowTask(t, org) {
    return { id: t.id, org_id: org, title: t.title, project_id: t.projectId || null, dept_id: t.deptId || null,
      owner_id: t.ownerId || null, due: t.due || null, status: t.status || 'new', output: t.output || '',
      deliverable: t.deliverable || '', sources: t.sources || '', review_note: t.reviewNote || '',
      checklist: Array.isArray(t.checklist) ? t.checklist : [],
      next_owner_id: t.nextOwnerId || null, created_at: t.createdAt || nowIso(), updated_at: nowIso() };
  }
  function appTask(r) {
    return { id: r.id, title: r.title, projectId: r.project_id || null, deptId: r.dept_id || null,
      ownerId: r.owner_id || null, due: r.due || null, status: r.status || 'new', output: r.output || '',
      deliverable: r.deliverable || '', sources: r.sources || '', reviewNote: r.review_note || '',
      checklist: Array.isArray(r.checklist) ? r.checklist : [],
      nextOwnerId: r.next_owner_id || null, createdAt: r.created_at, history: [] };
  }
  function rowHist(taskId, h, i, org) {
    return { id: h.id || (taskId + '#' + i), org_id: org, task_id: taskId, at: h.at || nowIso(),
      from_status: h.from || null, to_status: h.to || null, by_label: h.by || '',
      delivered: h.delivered || '', next_owner_id: h.nextOwnerId || null, note: h.note || '' };
  }
  function appHist(r) {
    return { id: r.id, at: r.at, from: r.from_status, to: r.to_status, by: r.by_label || '',
      delivered: r.delivered || '', nextOwnerId: r.next_owner_id || null, note: r.note || '' };
  }
  function rowLead(l, i, org) {
    return { id: l.id, org_id: org, name: l.name, stage: l.stage || 'جديد',
      last_contact: l.lastContact || null, next_action: l.nextAction || '',
      next_action_at: l.nextActionAt || null, notes: l.notes || '', value: l.value === undefined ? null : l.value,
      sort: i, updated_at: nowIso() };
  }
  function appLead(r) {
    return { id: r.id, name: r.name, stage: r.stage || 'جديد', lastContact: r.last_contact || null,
      nextAction: r.next_action || '', nextActionAt: r.next_action_at || null, notes: r.notes || '',
      value: r.value === undefined ? null : r.value };
  }

  /* ---------------- pull ---------------- */
  function applyRemote(state) {
    var store = KV.store;
    if (!store) return;
    store.apply(state);
  }

  function pull() {
    if (!S.client || !S.orgId || S.pullInFlight) return Promise.resolve(false);
    // local edits that have not reached the database yet win over a background pull
    if (S.pushInFlight || (S.isAdmin && anyDirty())) return Promise.resolve(false);
    S.pullInFlight = true;
    setStatus('syncing');
    var c = S.client, org = S.orgId;
    var jobs = [
      c.from('departments').select('*').eq('org_id', org).order('sort'),
      c.from('members').select('*').eq('org_id', org).order('sort'),
      c.from('projects').select('*').eq('org_id', org).order('sort'),
      c.from('tasks').select('*').eq('org_id', org).order('created_at'),
      c.from('task_history').select('*').eq('org_id', org).order('at'),
      c.from('leads').select('*').eq('org_id', org).order('sort'),
      c.from('app_settings').select('*').eq('org_id', org).maybeSingle()
    ];
    return Promise.all(jobs).then(function (res) {
      var errs = res.map(function (r) { return r.error; }).filter(Boolean);
      S.pullInFlight = false;
      if (errs.length) {
        setStatus('error', errs[0].message || 'فشل السحب');
        return false;
      }
      var d = res[0].data || [], m = res[1].data || [], p = res[2].data || [];
      var t = res[3].data || [], h = res[4].data || [], l = res[5].data || [];
      var settingsRow = res[6].data;

      var local = KV.state;
      var pending = (local && local.deleted) || {};
      function keep(rows, kind) {
        var gone = pending[kind] || [];
        return rows.filter(function (r) { return gone.indexOf(r.id) === -1; });
      }
      var next = {
        version: KV.VERSION,
        createdAt: (local && local.createdAt) || nowIso(),
        settings: local.settings,
        session: local.session,
        ui: local.ui,
        integrations: local.integrations,
        log: local.log,
        deleted: pending,           // deletions the database has not confirmed yet
        departments: keep(d.map(appDept), 'departments'),
        members: keep(m.map(appMember), 'members'),
        projects: keep(p.map(appProject), 'projects'),
        tasks: keep(t.map(appTask), 'tasks'),
        leads: keep(l.map(appLead), 'leads')
      };

      if (settingsRow && settingsRow.data) {
        var blob = settingsRow.data || {};
        if (blob.settings) next.settings = Object.assign({}, local.settings, blob.settings);
        if (blob.integrations) next.integrations = blob.integrations;
      }

      var histByTask = {};      h.forEach(function (r) {
        (histByTask[r.task_id] = histByTask[r.task_id] || []).push(appHist(r));
      });
      next.tasks.forEach(function (task) {
        task.history = (histByTask[task.id] || []).sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });
      });

      remember('departments', d.map(function (r, i) { return rowDept(appDept(r), r.sort == null ? i : r.sort, org); }));
      remember('members', m.map(function (r, i) { return rowMember(appMember(r), r.sort == null ? i : r.sort, org); }));
      remember('projects', p.map(function (r, i) { return rowProject(appProject(r), r.sort == null ? i : r.sort, org); }));
      remember('tasks', t.map(function (r) { return rowTask(appTask(r), org); }));
      remember('leads', l.map(function (r, i) { return rowLead(appLead(r), r.sort == null ? i : r.sort, org); }));
      remember('history', h.map(function (r) {
        var idx = parseInt(String(r.id).split('#').pop(), 10);
        return rowHist(r.task_id, appHist(r), isNaN(idx) ? 0 : idx, org);
      }));
      S.knownReady = true;

      var remoteEmpty = !next.departments.length && !next.members.length && !next.tasks.length;
      var localNow = KV.state;
      var localHasData = !!(localNow && (localNow.departments.length || localNow.members.length || localNow.tasks.length));

      S.lastCounts = { departments: next.departments.length, members: next.members.length,
        projects: next.projects.length, tasks: next.tasks.length, leads: next.leads.length };

      // empty cloud + data on this device: seed the cloud instead of wiping the device
      if (remoteEmpty && localHasData && S.isAdmin) {
        setStatus('synced');
        push();
        return true;
      }

      applyRemote(next);
      S.lastSync = new Date();
      setStatus('synced');
      return true;
    })['catch'](function (e) {
      S.pullInFlight = false;
      setStatus('error', (e && e.message) || 'فشل الاتصال');
      return false;
    });
  }

  /* ---------------- push ---------------- */
  function upsert(table, rows, onConflict) {
    if (!rows.length) return Promise.resolve({ error: null });
    return S.client.from(table).upsert(rows, { onConflict: onConflict || 'id' }).then(function (r) {
      return { error: r.error };
    });
  }

  /* one row per request: one bad row cannot take a whole batch with it,
     and every failure is reported instead of being swallowed */
  function upsertRows(table, rows, fails, onConflict) {
    var chain = Promise.resolve();
    rows.forEach(function (row) {
      chain = chain.then(function () {
        return S.client.from(table).upsert(row, { onConflict: onConflict || 'id' }).then(function (r) {
          if (r.error) fails.push({ table: table, id: row.id, message: r.error.message || 'خطأ' });
        })['catch'](function (e) {
          fails.push({ table: table, id: row.id, message: (e && e.message) || String(e) });
        });
      });
    });
    return chain;
  }

  /* explicit delete: only for rows the user actually removed on this device */
  function deleteRow(table, id, fails, done) {
    return S.client.from(table).delete().eq('org_id', S.orgId).eq('id', id).then(function (r) {
      if (r.error) fails.push({ table: table, id: id, message: r.error.message || 'خطأ' });
      else done.push(id);
    })['catch'](function (e) {
      fails.push({ table: table, id: id, message: (e && e.message) || String(e) });
    });
  }

  function describeFails(fails) {
    var first = fails[0] || { table: '', message: '' };
    var where = first.table === 'app_settings' ? 'الإعدادات' : first.table;
    return 'فشل حفظ ' + fails.length + ' تغيير — ' + where + ': ' + first.message;
  }

  /* row fingerprints belong to one account: clear them when the account changes */
  function resetKnown() {
    S.known = { departments: {}, members: {}, projects: {}, tasks: {}, leads: {}, task_history: {} };
    S.knownReady = false;
  }

  function drainQueuedPush() {
    if (!S.pushQueued) return;
    S.pushQueued = false;
    setTimeout(function () { push(); }, 150);
  }

  function push() {
    if (!S.client || !S.session || !S.orgId) return Promise.resolve(false);
    /* a push asked for while another one is running used to be dropped silently,
       which left the database behind the screen. Queue it instead. */
    if (S.pushInFlight) { S.pushQueued = true; return Promise.resolve(false); }
    if (!S.isAdmin) return pushMemberStatus();
    var st = KV.state;
    if (!st) return Promise.resolve(false);
    if (KV.Actions && KV.Actions.rekeyCurrent && KV.Actions.rekeyCurrent()) st = KV.state;
    S.pushInFlight = true;
    setStatus('syncing');

    var org = S.orgId;
    var depts = st.departments.map(function (d, i) { return rowDept(d, i, org); });
    var members = st.members.map(function (m, i) { return rowMember(m, i, org); });
    var projects = st.projects.map(function (p, i) { return rowProject(p, i, org); });
    var tasks = st.tasks.map(function (t) { return rowTask(t, org); });
    var leads = st.leads.map(function (l, i) { return rowLead(l, i, org); });
    var hist = [];
    st.tasks.forEach(function (t) { (t.history || []).forEach(function (h, i) { hist.push(rowHist(t.id, h, i, org)); }); });

    var settingsRow = {
      org_id: org,
      data: { settings: st.settings, integrations: st.integrations },
      updated_at: nowIso()
    };

    var pending = st.deleted || {};
    var fails = [];
    var removed = { tasks: [], leads: [], members: [], departments: [], projects: [] };

    var chain = Promise.resolve();
    function step(fn) { chain = chain.then(fn); }

    function send(table, rows) {
      var changed = S.knownReady ? dirtyRows(table, rows) : rows;
      step(function () {
        return upsertRows(table, changed, fails).then(function () {
          changed.forEach(function (r) { if (!fails.some(function (f) { return f.id === r.id && f.table === table; })) S.known[table][r.id] = fp(r); });
        });
      });
    }

    send('departments', depts);
    send('members', members);
    send('projects', projects);
    send('tasks', tasks);
    send('leads', leads);
    send('task_history', hist);
    step(function () {
      return S.client.from('app_settings').upsert([settingsRow], { onConflict: 'org_id' }).then(function (r) {
        if (r.error) fails.push({ table: 'app_settings', id: 'settings', message: r.error.message || 'خطأ' });
      })['catch'](function (e) {
        fails.push({ table: 'app_settings', id: 'settings', message: (e && e.message) || String(e) });
      });
    });
    // explicit deletions, one row at a time (deleting a task cascades its history rows)
    ['tasks', 'leads', 'members', 'departments', 'projects'].forEach(function (table) {
      (pending[table] || []).forEach(function (id) {
        step(function () { return deleteRow(table, id, fails, removed[table]); });
      });
    });

    return chain.then(function () {
      S.pushInFlight = false;
      drainQueuedPush();
      if (fails.length) {
        setStatus('error', describeFails(fails));
        return false;
      }
      var st2 = KV.state;
      if (st2 && st2.deleted) {
        Object.keys(removed).forEach(function (table) {
          var ids = removed[table];
          if (!ids.length) return;
          st2.deleted[table] = (st2.deleted[table] || []).filter(function (id) { return ids.indexOf(id) === -1; });
        });
        if (KV.store && KV.store.saveQuiet) KV.store.saveQuiet();
      }
      S.lastSync = new Date();
      setStatus('synced');
      return true;
    })['catch'](function (e) {
      S.pushInFlight = false;
      drainQueuedPush();
      setStatus('error', (e && e.message) || 'فشل الحفظ في السحابة');
      return false;
    });
  }

  /* members: the database only lets them change the status of their own task,
     through the set_task_status function. Everything else stays owner/manager only. */
  function pushMemberStatus() {
    var st = KV.state;
    var mine = (st.tasks || []).filter(function (t) {
      return !st.session || !st.session.memberId || t.ownerId === st.session.memberId;
    });
    S.pushInFlight = true;
    setStatus('syncing');
    var fails = [];
    var chain = Promise.resolve();
    mine.forEach(function (t) {
      chain = chain.then(function () {
        return S.client.rpc('set_task_status', { p_task: t.id, p_status: t.status }).then(function (r) {
          if (r.error) fails.push({ table: 'tasks', id: t.id, message: r.error.message || 'خطأ' });
        })['catch'](function (e) {
          fails.push({ table: 'tasks', id: t.id, message: (e && e.message) || String(e) });
        });
      });
    });
    return chain.then(function () {
      S.pushInFlight = false;
      if (fails.length) { setStatus('error', describeFails(fails)); return false; }
      S.lastSync = new Date();
      setStatus('synced');
      return pull();
    })['catch'](function (e) {
      S.pushInFlight = false;
      setStatus('error', (e && e.message) || 'فشل حفظ الحالة');
      return false;
    });
  }

  function pushSoon() {
    if (!S.client || !S.session || !S.orgId) return;
    clearTimeout(S.pushTimer);
    S.pushTimer = setTimeout(function () { push(); }, 600);
  }

  /* ---------------- auth ---------------- */
  function loadProfile() {
    return S.client.from('profiles').select('*').eq('id', S.session.user.id).maybeSingle()
      .then(function (r) {
        if (r.error) throw r.error;
        return r.data;
      });
  }

  function bootstrap(name) {
    return S.client.rpc('bootstrap_org', { p_name: name }).then(function (r) {
      if (r.error) throw r.error;
      return r.data;
    });
  }

  function applySessionRole() {
    var st = KV.state;
    if (!st) return;
    var role = S.profile ? S.profile.role : 'member';
    if (role === 'owner' || role === 'manager') {
      st.session.role = 'owner';
    } else if (role === 'client') {
      st.session.role = 'client';
      if (S.profile.project_id) st.session.projectId = S.profile.project_id;
    } else {
      st.session.role = 'team';
      if (S.profile && S.profile.member_id) st.session.memberId = S.profile.member_id;
    }
    if (KV.store) KV.store.saveQuiet();
  }

  function onSession(sess) {
    S.session = sess;
    setStatus('connecting');
    hideGate();
    return loadProfile().then(function (profile) {
      S.profile = profile;
      if (!profile || !profile.org_id) {
        return bootstrap((KV.state.settings && KV.state.settings.company) || 'KarimVerse').then(function (org) {
          S.orgId = org;
          return loadProfile().then(function (p2) { S.profile = p2; });
        });
      }
      S.orgId = profile.org_id;
    }).then(function () {
      S.role = (S.profile && S.profile.role) || 'member';
      S.isAdmin = S.role === 'owner' || S.role === 'manager';
      /* each account + org gets its own cache key, so a shared browser never reuses another account's copy */
      if (KV.store && KV.store.setScope && KV.store.setScope('u:' + S.session.user.id + ':o:' + S.orgId)) resetKnown();
      applySessionRole();
      return pull().then(function (ok) {
        var c = S.lastCounts || {};
        var empty = !c.departments && !c.members && !c.tasks;
        if (ok && empty && S.isAdmin) return push();
        return true;
      });
    }).then(function () {
      subscribeRealtime();
      S.ready = true;
      paintBar();
      if (KV.store) KV.store.render();
    })['catch'](function (e) {
      setStatus('error', (e && e.message) || 'فشل تحميل الحساب');
    });
  }

  function signIn(email, password) {
    setStatus('connecting');
    return S.client.auth.signInWithPassword({ email: email, password: password }).then(function (r) {
      if (r.error) { setStatus('error', r.error.message); return false; }
      return onSession(r.data.session).then(function () { return true; });
    });
  }

  function magicLink(email) {
    setStatus('connecting');
    return S.client.auth.signInWithOtp({
      email: email,
      options: { emailRedirectTo: location.origin + location.pathname }
    }).then(function (r) {
      if (r.error) { setStatus('error', r.error.message); return false; }
      setStatus('local', 'اتبعت رابط دخول على الإيميل');
      return true;
    });
  }

  function signOut() {
    return S.client.auth.signOut().then(function () {
      S.session = null; S.profile = null; S.orgId = null;
      if (S.channel) { try { S.client.removeChannel(S.channel); } catch (e) {} S.channel = null; }
      resetKnown();
      if (KV.store && KV.store.setScope) KV.store.setScope('anon');
      setStatus('off');
      showGate();
    });
  }

  function subscribeRealtime() {
    if (S.channel) return;
    try {
      S.channel = S.client.channel('karimverse-db');
      TABLES.concat(['app_settings']).forEach(function (t) {
        S.channel.on('postgres_changes', { event: '*', schema: 'public', table: t }, function () {
          if (S.pushInFlight) return;
          clearTimeout(S.realtimeTimer);
          S.realtimeTimer = setTimeout(function () { pull(); }, 700);
        });
      });
      S.channel.subscribe();
      /* safety net: if a push was ever missed, anything still unsaved goes out within 20s */
      if (!S.flushTimer) {
        S.flushTimer = setInterval(function () {
          try { if (!S.pushInFlight && S.session && S.orgId && anyDirty()) push(); } catch (e) {}
        }, 20000);
      }
    } catch (e) { /* realtime is optional */ }
  }

  /* ---------------- UI: sync bar ---------------- */
  function statusText() {
    switch (S.status) {
      case 'synced': return 'متزامن';
      case 'syncing': return 'بيزامن…';
      case 'connecting': return 'بيتصل…';
      case 'local': return 'محلي';
      case 'readonly': return 'قراءة بس';
      case 'error': return 'مشكلة في المزامنة';
      default: return 'غير متصل بالسحابة';
    }
  }

  function paintBar() {
    var bar = document.getElementById('syncbar');
    if (!bar) return;
    if (!S.session) { bar.hidden = true; bar.innerHTML = ''; return; }
    bar.hidden = false;
    var email = (S.session.user && S.session.user.email) || '';
    var roleLabel = S.isAdmin ? 'مالك' : (S.role === 'client' ? 'عميل' : 'عضو');
    var dot = S.status === 'synced' ? '#4ADE80' : (S.status === 'error' ? '#FF6B6B' : '#FFD400');
    var when = S.lastSync ? S.lastSync.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : '';
    bar.innerHTML =
      '<span class="sb-dot" style="background:' + dot + '"></span>' +
      '<span class="sb-state">' + statusText() + (when ? ' · ' + when : '') + '</span>' +
      '<span class="sb-sep">·</span>' +
      '<span class="sb-user" title="' + email + '">' + email + ' (' + roleLabel + ')</span>' +
      (S.error ? '<span class="sb-err" title="' + escHtml(S.error) + '">' + escHtml(S.error) + '</span>' : '') +
      '<span class="sb-actions">' +
      (S.isAdmin ? '<button class="sb-btn" data-sb="push">ارفع الآن</button>' : '') +
      '<button class="sb-btn" data-sb="pull">حدّث</button>' +
      '<button class="sb-btn" data-sb="out">خروج</button>' +
      '</span>';
  }

  /* ---------------- UI: auth gate ---------------- */
  function gateEl() { return document.getElementById('auth-gate'); }

  function showGate() {
    var g = gateEl();
    if (!g) return;
    if (S.gateDismissed) { g.hidden = true; return; }
    g.hidden = false;
    paintGate();
  }
  function hideGate() {
    var g = gateEl();
    if (g) g.hidden = true;
  }

  function paintGate() {
    var g = gateEl();
    if (!g) return;
    if (g.dataset.painted) { paintGateMsg(); return; }
    g.dataset.painted = '1';
    g.innerHTML =
      '<div class="gate-card">' +
      '<div class="gate-brand"><span class="gate-logo">K</span><div><strong>KarimVerse</strong>' +
      '<div class="gate-sub">دخول لحسابك عشان الشغل يتزامن بين أجهزتك</div></div></div>' +
      '<label class="gate-label">الإيميل</label>' +
      '<input id="gate-email" class="gate-input" type="email" inputmode="email" autocomplete="username" placeholder="you@example.com" dir="ltr">' +
      '<label class="gate-label">كلمة السر</label>' +
      '<input id="gate-pass" class="gate-input" type="password" autocomplete="current-password" placeholder="••••••••" dir="ltr">' +
      '<button id="gate-signin" class="gate-primary">دخول</button>' +
      '<button id="gate-magic" class="gate-link">أو ابعتلي رابط دخول على الإيميل</button>' +
      '<div id="gate-msg" class="gate-msg"></div>' +
      '<button id="gate-local" class="gate-link gate-local">استخدم التطبيق محليًا على الجهاز ده بدون حساب</button>' +
      '<p class="gate-note">لو دخلت بحساب، أي تغيير بيتحفظ في قاعدة بيانات Supabase وبيظهر على الأجهزة التانية. بدون حساب، البيانات بتفضل على الجهاز ده بس.</p>' +
      '</div>';
    paintGateMsg();
  }

  function paintGateMsg() {
    var m = document.getElementById('gate-msg');
    if (!m) return;
    if (S.status === 'error' && S.error) { m.textContent = S.error; m.className = 'gate-msg err'; }
    else if (S.status === 'connecting') { m.textContent = 'بيتصل…'; m.className = 'gate-msg'; }
    else if (S.error) { m.textContent = S.error; m.className = 'gate-msg err'; }
    else { m.textContent = ''; m.className = 'gate-msg'; }
  }

  /* ---------------- wiring ---------------- */
  function wire() {
    document.addEventListener('click', function (ev) {
      var t = ev.target.closest('[data-sb]');
      if (t) {
        var act = t.getAttribute('data-sb');
        if (act === 'push') push();
        if (act === 'pull') pull();
        if (act === 'out') signOut();
        return;
      }
      var id = ev.target.id;
      if (id === 'gate-signin') {
        var e = (document.getElementById('gate-email') || {}).value || '';
        var p = (document.getElementById('gate-pass') || {}).value || '';
        if (!e || !p) { S.status = 'error'; S.error = 'اكتب الإيميل وكلمة السر'; paintGateMsg(); return; }
        signIn(e.trim(), p);
      }
      if (id === 'gate-magic') {
        var e2 = (document.getElementById('gate-email') || {}).value || '';
        if (!e2) { S.status = 'error'; S.error = 'اكتب الإيميل الأول'; paintGateMsg(); return; }
        magicLink(e2.trim());
      }
      if (id === 'gate-local') {
        if (KV.store && KV.store.setScope) KV.store.setScope('anon');
        S.gateDismissed = true;
        hideGate();
        setStatus('local');
      }
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && (ev.target.id === 'gate-pass' || ev.target.id === 'gate-email')) {
        var b = document.getElementById('gate-signin');
        if (b) b.click();
      }
    });

    // push on every local commit
    KV.afterCommit = function () { pushSoon(); };

    // re-sync when the tab comes back
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && S.session && S.status !== 'syncing') pull();
    });
    window.addEventListener('online', function () { if (S.session) { pull(); } });
    window.addEventListener('offline', function () { setStatus('local', 'النت مقطوع'); });
  }

  function init() {
    wire();
    if (!window.supabase || !CFG.url || !CFG.key) {
      setStatus('local');
      return;
    }
    try {
      S.client = window.supabase.createClient(CFG.url, CFG.key, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      });
    } catch (e) {
      setStatus('error', 'مكتبة Supabase مش محمّلة');
      return;
    }
    S.client.auth.getSession().then(function (r) {
      var sess = r.data && r.data.session;
      if (sess) return onSession(sess);
      showGate();
      setStatus('off');
      return true;
    })['catch'](function () { showGate(); setStatus('off'); });

    S.client.auth.onAuthStateChange(function (ev, sess) {
      if (ev === 'SIGNED_OUT') {
        S.session = null; S.profile = null; S.orgId = null;
        resetKnown();
        if (KV.store && KV.store.setScope) KV.store.setScope('anon');
        showGate(); setStatus('off'); return;
      }
      if (sess && (!S.session || S.session.user.id !== sess.user.id)) onSession(sess);
    });

    window.KVSync = {
      status: function () { return S; },
      pull: pull,
      push: push,
      signOut: signOut
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(init, 0); });
  } else {
    setTimeout(init, 0);
  }
})();
