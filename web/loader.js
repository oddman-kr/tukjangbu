/* 툭장부 웹: 대출관리·자산관리 화면을 툭장부 계정·가족 가계부와 연결해요.
 * - 계획(대출·수입지출 계획·통장·자산·할 일 등)은 household_plan 표에 가족마다 1개로 저장
 * - 실제 내역(S.tx)은 앱과 같은 transactions 표를 그대로 써요 → 웹에서 쓰면 앱에, 앱에서 쓰면 웹에 보여요
 */
(function () {
  var URL = 'https://tognnsgghtmnwfwksegp.supabase.co', KEY = 'sb_publishable_VaTsnqKViXWOaoh3SmTd3g_VceRqIa9', SKEY = 'tuk_sb_session';
  var ctx = { hh: null, me: null, members: [], ledger: null, version: null, last: {}, recLast: {}, sig: '' };
  function getSess() { try { return JSON.parse(localStorage.getItem(SKEY) || 'null'); } catch (e) { return null; } }
  function setSess(s) { try { if (s) localStorage.setItem(SKEY, JSON.stringify(s)); else localStorage.removeItem(SKEY); } catch (e) {} }
  function fromToken(o) { if (!o || !o.access_token) return null; return { access_token: o.access_token, refresh_token: o.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (Number(o.expires_in) || 3600), user: o.user || null }; }
  var refreshing = null;
  function token() {
    var s = getSess(); if (!s) return Promise.resolve(null);
    if (s.expires_at - 60 > Date.now() / 1000) return Promise.resolve(s.access_token);
    if (!refreshing) refreshing = fetch(URL + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: s.refresh_token }) })
      .then(function (r) { return r.json(); }).then(function (o) { var n = fromToken(o); if (n) setSess(n); refreshing = null; return n ? n.access_token : null; })
      .catch(function () { refreshing = null; return s.access_token; });
    return refreshing;
  }
  function req(path, opt) {
    opt = opt || {};
    return token().then(function (tk) {
      var h = { apikey: KEY, 'Content-Type': 'application/json' }; if (tk) h.Authorization = 'Bearer ' + tk;
      Object.keys(opt.headers || {}).forEach(function (k) { h[k] = opt.headers[k]; });
      return fetch(URL + path, { method: opt.method || 'GET', headers: h, body: opt.body == null ? undefined : JSON.stringify(opt.body) });
    }).then(function (r) {
      if (opt.raw) return r;
      return r.text().then(function (t) { var o = null; try { o = t ? JSON.parse(t) : null; } catch (e) { o = t; }
        if (!r.ok) throw Object.assign(new Error((o && (o.message || o.msg || o.error_description)) || ('요청 실패 (' + r.status + ')')), { code: (o && o.code) || r.status, status: r.status });
        return o; });
    });
  }
  function q(t, query) { return req('/rest/v1/' + t + (query ? '?' + query : '')); }
  function rpc(n, a) { return req('/rest/v1/rpc/' + n, { method: 'POST', body: a || {} }); }
  function jwtSub(t) { try { var p = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); while (p.length % 4) p += '='; return JSON.parse(decodeURIComponent(escape(atob(p)))).sub || null; } catch (e) { return null; } }
  function uid() { var s = getSess(); if (!s) return null; return (s.user && s.user.id) || (s.access_token ? jwtSub(s.access_token) : null); }
  function ymd(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function isUuid(s) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s)); }
  function byClient(id) { return isUuid(id) ? 'or=(client_id.eq.' + encodeURIComponent(id) + ',id.eq.' + encodeURIComponent(id) + ')' : 'client_id=eq.' + encodeURIComponent(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var inApp = !!window.NativeApp || /[?&]app=1/.test(location.search);

  /* ---------- 화면: 로그인 필요·안내 ---------- */
  function screen(title, body, btn, go) {
    document.body.innerHTML = '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;font-family:Noto Sans KR,system-ui,sans-serif;background:#f2f4f6">' +
      '<div style="background:#fff;border-radius:24px;padding:32px 28px;max-width:400px;width:100%;text-align:center;box-shadow:0 8px 30px rgba(0,0,0,.06)">' +
      '<div style="width:64px;height:64px;border-radius:18px;margin:0 auto 14px;background:linear-gradient(135deg,#5B8BF5,#2347BF);color:#fff;font-size:30px;font-weight:900;display:grid;place-items:center">툭</div>' +
      '<h1 style="font-size:22px;margin:0 0 8px;color:#191f28">' + title + '</h1><p style="color:#6b7684;margin:0 0 20px;line-height:1.6;font-size:15px">' + body + '</p>' +
      (btn ? '<button id="tukGo" style="width:100%;min-height:52px;border:0;border-radius:14px;background:#3366E6;color:#fff;font-size:16px;font-weight:700;cursor:pointer">' + btn + '</button>' : '') + '</div></div>';
    var b = document.getElementById('tukGo'); if (b) b.onclick = go;
  }
  function toLogin() { try { localStorage.setItem('tuk_next', 'web' + (location.hash || '')); } catch (e) {} location.href = '../v2/' + (inApp ? '?app=1' : ''); }

  /* ---------- 내역 변환 (앱 ↔ 웹, 웹은 만원 단위) ---------- */
  function whoOf(memberId, names) {
    var m = ctx.members.filter(function (x) { return x.id === memberId; })[0]; if (!m) return 'c';
    if (m.display_name === names.a) return 'a'; if (m.display_name === names.b) return 'b'; return 'c';
  }
  function memberOf(who, names) {
    var n = who === 'a' ? names.a : who === 'b' ? names.b : null;
    var m = n ? ctx.members.filter(function (x) { return x.display_name === n; })[0] : null;
    return (m || ctx.me).id;
  }
  function toWeb(r, names) {
    var w = r.web || {}, o = { id: r.client_id || r.id, date: r.date, io: w.io || (r.type === '수입' ? 'in' : 'out'), name: r.description || r.category || '', amt: Math.round(Number(r.amount_base || r.amount) || 0) / 10000,
      cat: w.cat || r.category || '기타', sub: w.sub || '', who: whoOf(r.member_id, names), acct: w.acct || '', tags: w.tags || [], memo: (r.memo && r.memo !== '정기 지출') ? r.memo : '' };
    if (w.src) o.src = w.src;
    return o;
  }
  function toRow(t, S) {
    var cat = (S.cats || []).filter(function (c) { return c.n === t.cat; })[0];
    var acct = (S.accounts || []).filter(function (a) { return a.id === t.acct; })[0];
    var won = Math.round((Number(t.amt) || 0) * 10000);
    return { member_id: memberOf(t.who, S.names || {}), date: t.date, type: t.io === 'in' ? '수입' : (cat && cat.g === 'save' ? '저축' : '지출'), category: String(t.cat || '기타').slice(0, 40),
      amount: Math.abs(won), amount_base: Math.abs(won), scope: '공용', description: String(t.name || t.cat || '').slice(0, 100), method: acct ? acct.name : String(t.acct || ''), memo: String(t.memo || '').slice(0, 300),
      web: { io: t.io || 'out', cat: t.cat || '', sub: t.sub || '', acct: t.acct || '', tags: t.tags || [], src: t.src || null } };
  }

  /* ---------- 수입·지출 계획 ↔ 앱 정기지출(recurring) ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function recToItem(r, names) {
    var w = r.web || {}, base = w.item ? JSON.parse(JSON.stringify(w.item)) : { id: r.client_id || r.id, who: 'c', kind: '고정', sub: '' };
    base.id = r.client_id || r.id; base.name = r.description || base.name || r.category || '';
    base.amt = Math.round(Number(r.amount) || 0) / 10000; base.cat = r.category || base.cat || '기타';
    var st = String(r.starts_on || ''), day = Number(st.slice(8)) || r.day || base.day || null;
    if (r.cycle === '년') { base.cycle = 'y'; base.mon = Number(st.slice(5, 7)) || base.mon || 1; } else base.cycle = 'm';
    if (day) base.day = day;
    if (r.member_id) { base.who = whoOf(r.member_id, names); }
    base.auto = r.active !== false;
    return { list: w.list || (r.type === '수입' ? 'incomes' : 'expenses'), item: base, ord: typeof w.ord === 'number' ? w.ord : 9999 };
  }
  function itemToRec(x, list, ord, S) {
    var cat = (S.cats || []).filter(function (c) { return c.n === x.cat; })[0];
    var acct = (S.accounts || []).filter(function (a) { return a.id === x.acct; })[0];
    var day = Math.min(31, Math.max(1, Number(x.day) || 1)), yr = x.cycle === 'y';
    var who = x.who === 'a' || x.who === 'b' ? memberOf(x.who, S.names || {}) : null;
    var amt = Math.round((Number(x.amt) || 0) * 10000);
    var auto = x.auto !== false && amt > 0 && !!x.day && (list === 'incomes' || x.kind !== '변동');
    return { type: list === 'incomes' ? '수입' : (cat && cat.g === 'save' ? '저축' : '지출'), category: String(x.cat || '기타').slice(0, 40), description: String(x.name || x.cat || '').slice(0, 100),
      amount: amt, day: day, method: acct ? acct.name : (x.dmemo || ''), scope: '공용', member_id: who, active: auto, cycle: yr ? '년' : '월', every: 1,
      starts_on: '2026-' + pad(yr ? Math.min(12, Math.max(1, Number(x.mon) || 1)) : 1) + '-' + pad(day), web: { list: list, ord: ord, item: x } };
  }
  function recSnap(S) { var m = {}; ['incomes', 'expenses'].forEach(function (l) { (S[l] || []).forEach(function (x, i) { m[x.id] = JSON.stringify([l, i, x]); }); }); return m; }
  function saveRecs(S) {
    var now = recSnap(S), jobs = [];
    ['incomes', 'expenses'].forEach(function (l) { (S[l] || []).forEach(function (x, i) {
      if (!x.id) return;
      var row = itemToRec(x, l, i, S);
      if (!ctx.recLast[x.id]) { row.household_id = ctx.hh; row.client_id = String(x.id).slice(0, 60);
        jobs.push(req('/rest/v1/recurring', { method: 'POST', body: [row], headers: { Prefer: 'return=minimal' } }).catch(function (e) { if (String(e.code) !== '23505') throw e; return req('/rest/v1/recurring?household_id=eq.' + ctx.hh + '&' + byClient(x.id), { method: 'PATCH', body: row, headers: { Prefer: 'return=minimal' } }); })); }
      else if (ctx.recLast[x.id] !== now[x.id]) jobs.push(req('/rest/v1/recurring?household_id=eq.' + ctx.hh + '&' + byClient(x.id), { method: 'PATCH', body: row, headers: { Prefer: 'return=minimal' } }));
    }); });
    Object.keys(ctx.recLast).forEach(function (id) { if (!now[id]) jobs.push(req('/rest/v1/recurring?household_id=eq.' + ctx.hh + '&' + byClient(id), { method: 'DELETE', headers: { Prefer: 'return=minimal' } })); });
    return Promise.all(jobs).then(function () { ctx.recLast = now; });
  }
  function snap(list) { var m = {}; (list || []).forEach(function (t) { m[t.id] = JSON.stringify(t); }); return m; }

  /* ---------- 서버에 바뀐 게 있는지 (다른 기기·앱에서 저장했는지) ---------- */
  function signature() {
    return Promise.all([
      q('household_plan', 'select=version&household_id=eq.' + ctx.hh),
      q('recurring', 'select=id,amount,active&household_id=eq.' + ctx.hh + '&order=id&limit=500').then(function (r) { return (r || []).map(function (x) { return x.id.slice(0, 8) + x.amount + (x.active ? 1 : 0); }).join(','); }),
      req('/rest/v1/transactions?select=updated_at&household_id=eq.' + ctx.hh + '&order=updated_at.desc&limit=1', { raw: true, headers: { Prefer: 'count=exact' } })
        .then(function (r) { return r.json().then(function (j) { return (r.headers.get('content-range') || '') + '|' + ((j && j[0] && j[0].updated_at) || ''); }); })
    ]).then(function (a) { return ((a[0] && a[0][0] && a[0][0].version) || 0) + '|' + a[1] + '|' + a[2]; });
  }
  var busy = false;
  function watch() {
    setInterval(check, 30000);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') check(); });
  }
  function check() {
    if (busy || window.TUK.dirty || document.visibilityState === 'hidden') return;
    signature().then(function (sg) { if (ctx.sig && sg !== ctx.sig && !window.TUK.dirty && !busy) {
      try { sessionStorage.setItem('dp-restore', JSON.stringify({ y: window.scrollY, v: ((document.querySelector('.view:not([hidden])') || {}).id || 'v-summary').slice(2), c: 0, f: null, t: Date.now() })); } catch (e) {}
      location.reload(); } }).catch(function () {});
  }

  /* ---------- 저장: 계획은 문서로, 내역은 하나씩 ---------- */
  function save(S) {
    busy = true;
    var doc = JSON.parse(JSON.stringify(S)), tx = doc.tx || []; delete doc.tx;
    return rpc('save_plan', { p_household: ctx.hh, p_data: doc, p_version: ctx.version }).then(function (r) {
      if (!r || !r.ok) { if (r && r.conflict) throw Object.assign(new Error('conflict'), { code: 'conflict' }); throw new Error('저장 실패'); }
      ctx.version = r.version;
      return saveRecs(S).then(function () {
      var now = snap(tx), jobs = [];
      tx.forEach(function (t) {
        if (!(Number(t.amt) > 0) || !t.date) return;
        if (!ctx.last[t.id]) { var row = toRow(t, S); row.id = (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, function () { return (Math.random() * 16 | 0).toString(16); })); row.household_id = ctx.hh; row.client_id = String(t.id); row.ledger_id = ctx.ledger; row.source = 'manual';
          jobs.push(req('/rest/v1/transactions', { method: 'POST', body: [row], headers: { Prefer: 'return=minimal' } }).catch(function (e) { if (String(e.code) !== '23505') throw e; })); }
        else if (ctx.last[t.id] !== now[t.id]) jobs.push(req('/rest/v1/transactions?household_id=eq.' + ctx.hh + '&' + byClient(t.id), { method: 'PATCH', body: toRow(t, S), headers: { Prefer: 'return=minimal' } }));
      });
      Object.keys(ctx.last).forEach(function (id) { if (!now[id]) jobs.push(req('/rest/v1/transactions?household_id=eq.' + ctx.hh + '&' + byClient(id), { method: 'PATCH', body: { deleted_at: new Date().toISOString() }, headers: { Prefer: 'return=minimal' } })); });
      return Promise.all(jobs).then(function () { ctx.last = now; return signature(); }).then(function (sg) { ctx.sig = sg; busy = false; });
      });
    }).catch(function (e) { busy = false; throw e; });
  }

  /* ---------- 시작 ---------- */
  function boot() {
    var u = uid();
    if (!u) return screen('툭장부 웹', '대출관리·자산관리는 툭장부 계정으로 로그인하면 앱과 같은 가계부로 쓸 수 있어요.', '툭장부 계정으로 로그인', toLogin);
    q('members', 'select=*&user_id=eq.' + u + '&order=joined_at.asc').then(function (rows) {
      if (!rows || !rows.length) return screen('가족 가계부가 아직 없어요', '툭장부 앱에서 가계부를 먼저 만들어 주세요.', '툭장부로 가기', function () { location.href = '../v2/'; });
      ctx.me = rows[0]; ctx.hh = ctx.me.household_id;
      if (ctx.me.role === 'child') return screen('어른 가족만 볼 수 있어요', '대출관리·자산관리는 부모님 계정에서만 열려요.', '툭장부로 돌아가기', function () { location.href = '../v2/'; });
      var since = new Date(); since.setMonth(since.getMonth() - 13); since.setDate(1);
      return Promise.all([
        q('members', 'select=id,display_name,role,user_id,created_at&household_id=eq.' + ctx.hh + '&order=created_at.asc'),
        q('households', 'select=name&id=eq.' + ctx.hh),
        q('ledgers', 'select=id&household_id=eq.' + ctx.hh + '&is_default=eq.true'),
        q('household_plan', 'select=data,version&household_id=eq.' + ctx.hh),
        q('transactions', 'select=id,client_id,member_id,date,type,category,amount,amount_base,description,method,memo,web&household_id=eq.' + ctx.hh + '&deleted_at=is.null&date=gte.' + ymd(since) + '&order=date.desc&limit=5000'),
        q('recurring', 'select=*&household_id=eq.' + ctx.hh + '&order=created_at.asc')
      ]).then(function (a) {
        ctx.members = a[0] || []; ctx.hhName = (a[1] && a[1][0] && a[1][0].name) || ''; ctx.ledger = (a[2] && a[2][0] && a[2][0].id) || null;
        var plan = a[3] && a[3][0], base = JSON.parse(document.getElementById('data').textContent);
        var S = plan && plan.data && Object.keys(plan.data).length ? plan.data : base;
        ctx.version = plan ? plan.version : null;
        var adults = ctx.members.filter(function (m) { return m.role !== 'child'; });
        if (!S.names || !plan) S.names = { a: (adults[0] || ctx.me).display_name, b: (adults[1] || {}).display_name || '가족' };
        S.cats = S.cats || base.cats;
        // 앱에서 만든 분류가 웹에 없으면 덧붙여요
        (a[4] || []).forEach(function (r) { var c = (r.web && r.web.cat) || r.category; if (c && !S.cats.some(function (x) { return x.n === c; })) S.cats.push(r.type === '수입' ? { n: c, c: '#74b816', t: 'inc', subs: [] } : { n: c, c: '#adb5bd', g: r.type === '저축' ? 'save' : 'want', subs: [] }); });
        S.tx = (a[4] || []).map(function (r) { return toWeb(r, S.names); });
        // 수입·지출 계획: 정기지출 표가 기준(앱에서 고쳐도 같이 바뀌어요). 처음 한 번은 계획 문서의 목록을 옮겨요
        var recs = a[5] || [], fromPlan = recs.some(function (r) { return r.web && r.web.list; });
        var mapped = recs.map(function (r) { return recToItem(r, S.names); });
        if (fromPlan || !(S.incomes || []).length && !(S.expenses || []).length) {
          S.incomes = []; S.expenses = [];
          mapped.sort(function (x, y) { return x.ord - y.ord; }).forEach(function (m) { (m.list === 'incomes' ? S.incomes : S.expenses).push(m.item); });
          ctx.recLast = recSnap(S);
        } else {
          ctx.recLast = {};
          mapped.forEach(function (m) { var arr = m.list === 'incomes' ? S.incomes : S.expenses; if (!arr.some(function (x) { return x.id === m.item.id; })) arr.push(m.item); });
          mapped.forEach(function (m) { ctx.recLast[m.item.id] = 'app'; }); // 앱에서 만든 항목은 첫 저장 때 웹 정보만 덧붙여요
        }
        if (!fromPlan && ((S.incomes || []).length || (S.expenses || []).length)) setTimeout(function () { saveRecs(S).catch(function () {}); }, 1500); // 계획을 정기지출로 바로 옮겨요
        S.sample = false;
        ctx.last = snap(S.tx);
        window.TUK.draftKey = 'debtplan-draft-' + ctx.hh;
        document.getElementById('data').textContent = JSON.stringify(S).replace(/</g, '\\u003c');
        var main = document.getElementById('mainjs'), sc = document.createElement('script'); sc.textContent = main.textContent; main.parentNode.insertBefore(sc, main.nextSibling);
        topbar(); signature().then(function (sg) { ctx.sig = sg; }); watch();
      });
    }).catch(function (e) {
      if (e && (e.status === 401 || e.code === 'PGRST301')) { setSess(null); return boot(); }
      screen('불러오지 못했어요', esc(e && e.message || '인터넷 연결을 확인해 주세요.'), '다시 시도', function () { location.reload(); });
    });
  }
  function topbar() {
    var br = document.querySelector('header.top .brand'); if (!br) return;
    br.innerHTML = '<span style="display:inline-grid;place-items:center;width:28px;height:28px;border-radius:8px;background:linear-gradient(135deg,#5B8BF5,#2347BF);color:#fff;font-size:15px;font-weight:900;margin-right:8px;vertical-align:-6px">툭</span>툭장부 <span style="font-weight:600;color:#8b95a1;font-size:14px">' + esc(ctx.hhName) + '</span>';
    var row = br.parentNode, back = document.createElement('button');
    back.type = 'button'; back.textContent = inApp ? '← 툭장부' : '툭장부 앱 화면'; back.className = 'ghost'; back.style.order = '-1';
    back.onclick = function () { location.href = '../v2/' + (inApp ? '?app=1' : ''); };
    if (inApp) row.insertBefore(back, br); else { var out = document.createElement('button'); out.type = 'button'; out.className = 'ghost'; out.textContent = '로그아웃'; out.onclick = function () { setSess(null); location.href = '../v2/'; }; row.appendChild(back); row.appendChild(out); }
  }
  window.TUK = { draftKey: 'debtplan-draft', save: save, dirty: false, ctx: ctx };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
