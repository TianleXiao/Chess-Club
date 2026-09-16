/* Omni Board Studio - Account System (login / register / kick handling / WS)
 * API base: same-origin when served via chess.xiaotianle.top (backend 8124);
 * fallback to https://chess.xiaotianle.top when on CF Pages. */
(function () {
  'use strict';
  var API = (location.hostname === 'chess.xiaotianle.top' ? '' : 'https://chess.xiaotianle.top');
  var TOKEN_KEY = 'oc_token';
  var USER_KEY = 'oc_user';
  var ws = null;
  var wsRetry = 0;
  var pollTimer = null;
  var locked = false;

  function getTok() { try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; } }
  function setTok(t) { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch (e) {} }
  function getUser() { try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch (e) { return null; } }
  function setUser(u) { try { u ? localStorage.setItem(USER_KEY, JSON.stringify(u)) : localStorage.removeItem(USER_KEY); } catch (e) {} }

  function api(path, opt) {
    opt = opt || {};
    var headers = { 'Content-Type': 'application/json' };
    var t = getTok();
    if (t) headers['Authorization'] = 'Bearer ' + t;
    return fetch(API + path, { method: opt.method || 'GET', headers: headers, body: opt.body ? JSON.stringify(opt.body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, data: d }; }); });
  }

  /* ---------- UI: glass modal (matches site theme) ---------- */
  function css() {
    var s = document.createElement('style');
    s.textContent = [
      '.oc-modal-wrap{position:fixed;inset:0;background:rgba(3,3,5,.72);backdrop-filter:blur(14px);display:none;align-items:center;justify-content:center;z-index:9999;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}',
      '.oc-modal-wrap.on{display:flex}',
      '.oc-card{background:rgba(20,20,25,.92);border:1px solid rgba(255,255,255,.1);border-radius:20px;padding:34px 32px;width:min(360px,90vw);color:#f5f5f7;box-shadow:0 24px 80px rgba(0,0,0,.6)}',
      '.oc-card h2{font-size:20px;font-weight:700;margin-bottom:4px;letter-spacing:.02em}',
      '.oc-card .sub{color:#888899;font-size:13px;margin-bottom:22px}',
      '.oc-card input{width:100%;box-sizing:border-box;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:12px 14px;color:#f5f5f7;font-size:14px;margin-bottom:12px;outline:none;transition:border .2s}',
      '.oc-card input:focus{border-color:rgba(160,160,255,.6)}',
      '.oc-btn{width:100%;background:#fff;color:#0a0a0f;border:none;border-radius:12px;padding:12px;font-size:15px;font-weight:600;cursor:pointer;transition:transform .15s,opacity .15s}',
      '.oc-btn:hover{transform:translateY(-1px);opacity:.92}',
      '.oc-btn:disabled{opacity:.5;cursor:default;transform:none}',
      '.oc-alt{margin-top:14px;text-align:center;font-size:13px;color:#888899}',
      '.oc-alt a{color:#fff;cursor:pointer;text-decoration:underline}',
      '.oc-err{color:#ff7a85;font-size:13px;margin:-4px 0 10px;display:none}',
      '.oc-msg{font-size:14px;color:#f5f5f7;line-height:1.7;margin-bottom:18px}',
      '.oc-userchip{position:fixed;top:14px;right:16px;z-index:9998;display:flex;align-items:center;gap:10px;background:rgba(20,20,25,.8);border:1px solid rgba(255,255,255,.12);border-radius:999px;padding:7px 14px;font-size:13px;color:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;backdrop-filter:blur(12px)}',
      '.oc-userchip .dot{width:7px;height:7px;border-radius:50%;background:#3ddc84;box-shadow:0 0 8px #3ddc84}',
      '.oc-userchip button{background:none;border:none;color:#888899;font-size:12px;cursor:pointer;padding:0}',
      '.oc-userchip button:hover{color:#fff}'
    ].join('');
    document.head.appendChild(s);
  }

  var modal, chip;
  function buildUI() {
    if (document.getElementById('ocModal')) return;
    css();
    modal = document.createElement('div');
    modal.id = 'ocModal';
    modal.className = 'oc-modal-wrap';
    modal.innerHTML =
      '<div class="oc-card">' +
      '  <div id="ocFormArea">' +
      '    <h2 id="ocTitle">登录</h2>' +
      '    <div class="sub" id="ocSub">登录后即可同步你的棋局记录</div>' +
      '    <div class="oc-err" id="ocErr"></div>' +
      '    <input id="ocUser" placeholder="用户名" autocomplete="username" maxlength="32">' +
      '    <input id="ocPass" type="password" placeholder="密码（至少 4 位）" autocomplete="current-password">' +
      '    <button class="oc-btn" id="ocGo">登 录</button>' +
      '    <div class="oc-alt" id="ocAlt">还没有账号？<a id="ocSwitch">注册</a></div>' +
      '  </div>' +
      '  <div id="ocKickArea" style="display:none">' +
      '    <h2>账号已异地登录</h2>' +
      '    <div class="oc-msg">该账号已在其他设备登录，如非本人操作请及时修改密码。</div>' +
      '    <button class="oc-btn" id="ocKickOk">知道了</button>' +
      '  </div>' +
      '</div>';
    document.body.appendChild(modal);

    chip = document.createElement('div');
    chip.className = 'oc-userchip';
    chip.style.display = 'none';
    chip.innerHTML = '<span class="dot"></span><span id="ocChipName"></span><button id="ocLogout">退出</button>';
    document.body.appendChild(chip);

    var mode = 'login';
    function setMode(m) {
      mode = m;
      document.getElementById('ocTitle').textContent = m === 'login' ? '登录' : '注册';
      document.getElementById('ocSub').textContent = m === 'login' ? '登录后即可同步你的棋局记录' : '创建一个账号，密码至少 4 位';
      document.getElementById('ocGo').textContent = m === 'login' ? '登 录' : '注 册';
      document.getElementById('ocAlt').innerHTML = m === 'login'
        ? '还没有账号？<a id="ocSwitch">注册</a>'
        : '已有账号？<a id="ocSwitch">去登录</a>';
      document.getElementById('ocSwitch').onclick = function () { setMode(mode === 'login' ? 'register' : 'login'); };
    }
    document.getElementById('ocSwitch').onclick = function () { setMode(mode === 'login' ? 'register' : 'login'); };

    function go() {
      var u = document.getElementById('ocUser').value.trim();
      var p = document.getElementById('ocPass').value;
      var err = document.getElementById('ocErr');
      err.style.display = 'none';
      if (!u || !p) { err.textContent = '请输入用户名和密码'; err.style.display = 'block'; return; }
      var btn = document.getElementById('ocGo');
      btn.disabled = true;
      api(mode === 'login' ? '/api/login' : '/api/register', { method: 'POST', body: { username: u, password: p } })
        .then(function (r) {
          if (r.status === 200) {
            setTok(r.data.token);
            setUser(r.data.user);
            onAuthed();
          } else {
            err.textContent = r.data.code === 'EXISTS' ? '用户名已被占用' : (r.data.error || '出错了，请重试');
            err.style.display = 'block';
          }
        })
        .catch(function () { err.textContent = '网络错误，请检查连接后重试'; err.style.display = 'block'; })
        .then(function () { btn.disabled = false; });
    }
    document.getElementById('ocGo').onclick = go;
    modal.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });

    document.getElementById('ocKickOk').onclick = function () { showKick(false); };
    chip.querySelector('#ocLogout').onclick = function () {
      api('/api/logout', { method: 'POST' }).catch(function () {});
      setTok(null); setUser(null);
      if (ws) { try { ws.close(); } catch (e) {} ws = null; }
      chip.style.display = 'none';
      showLogin();
    };
  }

  function showLogin() {
    document.getElementById('ocKickArea').style.display = 'none';
    document.getElementById('ocFormArea').style.display = '';
    modal.classList.add('on');
    setTimeout(function () { document.getElementById('ocUser').focus(); }, 60);
  }
  function showKick(on) {
    if (on) {
      document.getElementById('ocFormArea').style.display = 'none';
      document.getElementById('ocKickArea').style.display = '';
      modal.classList.add('on');
    } else {
      modal.classList.remove('on');
    }
  }

  /* ---------- WebSocket: kick detection ---------- */
  function openWS() {
    var t = getTok();
    if (!t) return;
    try {
      var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(proto + '//' + (API ? new URL(API).hostname : location.host) + '/ws?token=' + encodeURIComponent(t));
      ws.onmessage = function (ev) {
        var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (m.type === 'KICKED') handleKicked();
      };
      ws.onopen = function () {
        wsRetry = 0;
        try { ws.send(JSON.stringify({ type: 'PING' })); } catch (e) {}
      };
      ws.onclose = function () {
        ws = null;
        if (!locked) {
          wsRetry = Math.min(wsRetry + 1, 5);
          setTimeout(openWS, Math.min(2000 * wsRetry, 15000));
        }
      };
      ws.onerror = function () { try { ws.close(); } catch (e) {} };
    } catch (e) {}
  }

  function handleKicked() {
    locked = true;
    setTok(null); setUser(null);
    chip.style.display = 'none';
    if (ws) { try { ws.close(); } catch (e) {} ws = null; }
    clearInterval(pollTimer);
    // Lock inputs on this page so a kicked user doesn't keep mutating game state.
    var ifr = document.querySelector('iframe.active, iframe');
    if (ifr && ifr.contentWindow) {
      try {
        ifr.contentWindow.document.body.style.pointerEvents = 'none';
      } catch (e) {}
    }
    document.body.style.pointerEvents = 'none';
    modal.style.pointerEvents = 'auto';
    showKick(true);
  }

  /* ---------- fetch interceptor: 401 SESSION_KICKED ---------- */
  var rawFetch = window.fetch;
  window.fetch = function (input, init) {
    var path = typeof input === 'string' ? input : (input && input.url) || '';
    if (path.indexOf('/api/') !== -1) {
      init = init || {};
      var headers = init.headers || {};
      var t = getTok();
      if (t && headers['Authorization'] === undefined) headers['Authorization'] = 'Bearer ' + t;
      init.headers = headers;
      return rawFetch(input, init).then(function (r) {
        if (r.status === 401 && path.indexOf('/api/me') !== -1) {
          r.clone().json().then(function (d) {
            if (d && d.code === 'SESSION_KICKED') handleKicked();
          }).catch(function () {});
        }
        return r;
      });
    }
    return rawFetch(input, init);
  };

  /* ---------- lifecycle ---------- */
  function onAuthed() {
    var u = getUser();
    modal.classList.remove('on');
    chip.style.display = 'flex';
    chip.querySelector('#ocChipName').textContent = u ? u.username : '';
    openWS();
    // periodic session check
    clearInterval(pollTimer);
    pollTimer = setInterval(function () {
      api('/api/me').then(function (r) {
        if (r.status === 401 && r.data.code === 'SESSION_KICKED') handleKicked();
      }).catch(function () {});
    }, 30000);
  }

  function boot() {
    buildUI();
    var t = getTok();
    if (t) {
      api('/api/me').then(function (r) {
        if (r.status === 200) {
          if (r.data.user) setUser(r.data.user);
          onAuthed();
        } else if (r.data.code === 'SESSION_KICKED') {
          handleKicked();
        } else {
          setTok(null); setUser(null);
          showLogin();
        }
      }).catch(function () {
        // API unreachable (e.g. offline CF Pages) — don't block the site.
        showLogin();
      });
    } else {
      showLogin();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // Expose for debugging
  window.OCAuth = { getTok: getTok, getUser: getUser };
})();
