(function () {
  "use strict";
  var activeKey = "jlptpwa:active-account";
  var welcomeKey = "jlptpwa:account-welcome-dismissed";
  var api = new URL("api/", document.baseURI);
  var account = read(activeKey);
  if (!account || !Number.isInteger(account.id) || typeof account.username !== "string") account = null;
  var record = account && read(accountKey(account.id));
  var signedOut = !account && pendingLogin();
  var available = !!account || signedOut, busy = false, conflict = null, timer, changed, onAvailable, needsLogin = false, status = "";

  function accountKey(id) { return "jlptpwa:account:" + id; }
  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); }
    catch (err) { return null; }
  }
  function pendingLogin() {
    var preference = read(welcomeKey);
    if (preference === "guest") return false;
    if (preference === "login") return true;
    // Older versions left account records behind and loaded the guest view after logout.
    try {
      for (var i = 0; i < localStorage.length; i++) {
        if (/^jlptpwa:account:\d+$/.test(localStorage.key(i))) return true;
      }
    } catch (err) { /* Storage may be unavailable. */ }
    return false;
  }
  function write(next) {
    localStorage.setItem(accountKey(account.id), JSON.stringify(next));
    record = next;
  }
  function emit(message) {
    status = message;
    updatePanel();
  }
  async function request(path, body) {
    var response = await fetch(new URL(path, api), {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(8000)
    });
    if (!(response.headers.get("Content-Type") || "").includes("application/json")) throw Error("no_server");
    return { code: response.status, data: await response.json() };
  }
  function schedule(delay) {
    if (!account) return;
    clearTimeout(timer);
    timer = setTimeout(sync, delay);
  }
  function applyRemote(remote) {
    if (!remote.state) return;
    write({ state: remote.state, revision: remote.revision, dirty: false });
    changed(remote.state);
  }
  async function sync() {
    if (!account || busy || conflict) return;
    if (!navigator.onLine) {
      emit("오프라인입니다. 연결되면 이 기기의 기록을 백업합니다.");
      return;
    }
    busy = true;
    try {
      var initial = record;
      var result = initial && initial.dirty
        ? await request("sync", { accountId: account.id, state: initial.state, revision: initial.revision })
        : await request("sync");
      if (result.code === 401 || (result.data.account && result.data.account.id !== account.id)) {
        needsLogin = true;
        emit("온라인 백업을 계속하려면 다시 로그인하세요.");
        var form = document.getElementById("sync-form");
        if (form) form.hidden = false;
        return;
      }
      if (result.code === 409 && result.data.state) {
        conflict = result.data;
        emit("다른 기기와 이 기기에 각각 새 기록이 있습니다. 설정에서 보관할 기록을 선택하세요.");
        return;
      }
      if (result.code !== 200) throw Error("sync");
      needsLogin = false;
      if (initial && initial.dirty) {
        write({ state: record.state, revision: result.data.revision, dirty: record !== initial });
      } else if (result.data.state && (!record || result.data.revision !== record.revision)) {
        if (record !== initial && record.dirty) {
          conflict = result.data;
          emit("다른 기기와 이 기기에 각각 새 기록이 있습니다. 설정에서 보관할 기록을 선택하세요.");
          return;
        }
        if (document.body.classList.contains("in-session") || document.activeElement.matches("input, select")) return;
        applyRemote(result.data);
      }
      emit(record && record.dirty ? "이 기기의 변경을 백업하는 중입니다." :
        record ? "계정에 백업됐습니다." : "계정에 연결됐습니다. 학습한 기록을 자동으로 백업합니다.");
    } catch (err) {
      emit("PC 서버에 연결하거나 저장하지 못했습니다. 기록은 이 기기에 남아 있으며 다시 시도합니다.");
    } finally {
      busy = false;
      schedule(record && record.dirty && status.includes("백업하는 중") ? 200 : 15000);
    }
  }
  async function discover() {
    try {
      var result = await request("sync");
      available = result.code === 401 || result.code === 200;
      if (available) {
        onAvailable();
        if (document.getElementById("sync-panel")) mount();
      }
    } catch (err) { /* 정적 배포에는 계정 서버가 없습니다. */ }
  }
  var errors = {
    credentials: "아이디나 비밀번호를 확인하세요. 아이디는 영문 소문자·숫자·._- 3~32자, 비밀번호는 12~128자입니다.",
    username_taken: "이미 사용 중인 아이디입니다.",
    rate: "요청이 많습니다. 잠시 뒤 다시 시도하세요."
  };
  async function signIn(event) {
    event.preventDefault();
    if (busy) return;
    var form = event.currentTarget;
    var mode = event.submitter && event.submitter.value === "register" ? "register" : "login";
    var username = form.elements.username.value.trim().toLowerCase();
    var password = form.elements.password.value;
    var guest = mode === "register" && !account && read("jlptpwa:v1");
    var migrate = guest && confirm("이 기기의 기존 학습 기록을 새 계정에 복사할까요?");
    busy = true;
    setDisabled(form, true);
    try {
      var result = await request(mode, { username: username, password: password });
      if (result.code !== 200) {
        emit(errors[result.data.error] || "가입 또는 로그인하지 못했습니다.");
        return;
      }
      var owner = result.data.account;
      var existing = read(accountKey(owner.id));
      if (!existing && (result.data.state || migrate)) {
        localStorage.setItem(accountKey(owner.id), JSON.stringify({
          state: migrate ? guest : result.data.state, revision: result.data.revision, dirty: !!migrate
        }));
      }
      localStorage.setItem(activeKey, JSON.stringify(owner));
      if (location.hash === "#/account") history.replaceState(null, "", "#/home");
      location.reload();
    } catch (err) {
      emit("가입 또는 로그인 결과를 이 기기에 저장하지 못했습니다. PC 연결과 브라우저 저장 공간을 확인하세요.");
    } finally {
      form.elements.password.value = "";
      busy = false;
      setDisabled(form, false);
    }
  }
  function setDisabled(form, disabled) {
    Array.from(form.querySelectorAll("button")).forEach(function (button) { button.disabled = disabled; });
  }
  async function signOut() {
    if (busy) return;
    busy = true;
    try {
      var result = await request("logout", {});
      if (result.code !== 200) throw Error("logout");
      localStorage.setItem(welcomeKey, JSON.stringify("login"));
      localStorage.removeItem(activeKey);
      history.replaceState(null, "", "#/account");
      location.reload();
    } catch (err) {
      emit("PC에 연결되면 다시 로그아웃해 주세요.");
    } finally { busy = false; }
  }
  function resolveConflict(useRemote) {
    if (!conflict || busy) return;
    if (useRemote && !confirm("PC에 저장된 기록을 사용할까요? 이 기기의 현재 기록은 이전 기록으로 보관합니다.")) return;
    if (!useRemote && !confirm("이 기기의 기록으로 계정의 최신 백업을 바꿀까요?")) return;
    var remote = conflict;
    try {
      if (useRemote) {
        localStorage.setItem("jlptpwa:before-import:" + account.id, JSON.stringify(record.state));
        applyRemote(remote);
      } else write({ state: record.state, revision: remote.revision, dirty: true });
      conflict = null;
      schedule(0);
      updatePanel();
    } catch (err) {
      emit("기록을 저장하지 못했습니다. 브라우저 저장 공간을 확인하세요.");
    }
  }
  function updatePanel() {
    var hint = document.getElementById("sync-status");
    var choices = document.getElementById("sync-conflict");
    if (hint) hint.textContent = status;
    if (choices) choices.hidden = !conflict;
  }
  function mount() {
    var panel = document.getElementById("sync-panel");
    if (!panel || !available) return;
    panel.hidden = false;
    panel.innerHTML = '<p class="section-title">계정 백업</p><div class="card">' +
      '<p class="muted">이 PC에 아이디별로 학습 기록을 저장합니다. 연결이 없을 때도 이 기기에서 공부할 수 있습니다.</p>' +
      '<p id="sync-owner"></p><p id="sync-status" role="status"></p>' +
      '<form id="sync-form" ' + (account && !needsLogin ? 'hidden' : '') + '>' +
      '<div class="set-row"><label for="sync-user">아이디</label><input class="sel" id="sync-user" name="username" autocomplete="username" autocapitalize="none" required maxlength="32"></div>' +
      '<div class="set-row"><label for="sync-pass">비밀번호</label><input class="sel" id="sync-pass" name="password" type="password" autocomplete="current-password" required minlength="12" maxlength="128"></div>' +
      '<div class="row"><button class="btn small" value="login">로그인</button> <button class="btn small secondary" value="register">가입</button></div></form>' +
      (account ? '<button class="btn small secondary" id="sync-logout">로그아웃</button>' : '') +
      '<div id="sync-conflict" hidden><button class="btn small secondary" id="sync-remote">PC 기록 사용</button> ' +
      '<button class="btn small secondary" id="sync-local">이 기기 기록 사용</button></div></div>';
    document.getElementById("sync-owner").textContent = account ? account.username + " 계정" : "";
    document.getElementById("sync-form").addEventListener("submit", signIn);
    var logout = document.getElementById("sync-logout");
    if (logout) logout.addEventListener("click", signOut);
    document.getElementById("sync-remote").addEventListener("click", function () { resolveConflict(true); });
    document.getElementById("sync-local").addEventListener("click", function () { resolveConflict(false); });
    updatePanel();
  }
  function drawLeaderboard(panel, board) {
    var joined = !!board.nickname;
    panel.innerHTML = '<p class="section-title">이번 주 학습 순위</p><div class="card">' +
      '<p class="small muted" id="rank-period"></p>' +
      (joined ? '<p id="rank-mine"></p><table class="tbl" id="rank-table" hidden><thead><tr><th>순위</th><th>별명</th><th>푼 문제</th></tr></thead><tbody></tbody></table>' : '') +
      '<form id="rank-form"><div class="set-row"><label for="rank-nick">공개 별명</label><input id="rank-nick" class="sel" required minlength="2" maxlength="16" autocomplete="off"></div>' +
      '<p class="small muted">참여하면 다른 참가자에게 별명과 이번 주 풀이 수가 표시됩니다.</p>' +
      '<div class="row"><button class="btn small">' + (joined ? "별명 변경" : "순위 참여") + '</button>' +
      (joined ? ' <button class="btn small ghost" id="rank-leave" type="button">참여 끄기</button>' : '') +
      '</div></form><p id="rank-status" class="small" role="status"></p></div>';
    panel.querySelector("#rank-period").textContent =
      board.weekStart.slice(5).replace("-", "/") + " ~ " + board.weekEnd.slice(5).replace("-", "/") + " · 월요일마다 새로 시작";
    var input = panel.querySelector("#rank-nick");
    input.value = board.nickname || "";
    if (joined) {
      var mine = board.mine;
      panel.querySelector("#rank-mine").textContent = mine && mine.rank ?
        "내 순위 " + mine.rank + "위 · " + mine.total + "문제" : "이번 주 첫 문제를 풀면 순위에 올라갑니다.";
      var table = panel.querySelector("#rank-table");
      table.hidden = !board.entries.length;
      board.entries.forEach(function (entry) {
        var row = table.tBodies[0].insertRow();
        row.insertCell().textContent = entry.rank;
        row.insertCell().textContent = entry.nickname + (entry.mine ? " (나)" : "");
        row.insertCell().textContent = entry.total;
      });
    }
    var form = panel.querySelector("#rank-form");
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      saveLeaderboard(panel, form, input.value.trim());
    });
    var leave = panel.querySelector("#rank-leave");
    if (leave) leave.addEventListener("click", function () { saveLeaderboard(panel, form, null); });
  }
  async function saveLeaderboard(panel, form, nickname) {
    setDisabled(form, true);
    var hint = panel.querySelector("#rank-status");
    try {
      var result = await request("leaderboard", { nickname: nickname });
      if (result.code === 200) {
        drawLeaderboard(panel, result.data);
        panel.querySelector("#rank-status").textContent = nickname === null ? "순위 참여를 껐습니다." : "공개 별명을 저장했습니다.";
      } else if (result.code === 409) hint.textContent = "다른 참가자가 쓰는 별명입니다.";
      else if (result.code === 400) hint.textContent = "별명은 한글·영문·숫자·밑줄·하이픈 2~16자로 입력하세요.";
      else if (result.code === 401) hint.textContent = "설정에서 다시 로그인하세요.";
      else throw Error("leaderboard");
    } catch (err) {
      hint.textContent = "PC 서버에 연결하지 못했습니다. 연결한 뒤 다시 시도하세요.";
    } finally {
      setDisabled(form, false);
    }
  }
  async function mountLeaderboard() {
    var panel = document.getElementById("leaderboard-panel");
    if (!panel || !account) return;
    try {
      var result = await request("leaderboard");
      if (result.code !== 200 || !panel.isConnected) return;
      panel.hidden = false;
      drawLeaderboard(panel, result.data);
    } catch (err) { /* Individual statistics remain available offline. */ }
  }
  window.StudySync = {
    scope: function (key) { return account ? key + ":" + account.id : key; },
    load: function (key) { return account ? record && record.state : read(key); },
    save: function (key, state) {
      if (!account) return localStorage.setItem(key, JSON.stringify(state));
      write({ state: JSON.parse(JSON.stringify(state)), revision: record ? record.revision : 0, dirty: true });
      emit("이 기기에 저장했습니다. 계정에 백업할 예정입니다.");
      schedule(650);
    },
    // 서버가 받은 신고의 rid만 돌려준다. 로그인하지 않았으면 보내지 않는다.
    sendReports: async function (list) {
      if (!account || !navigator.onLine) return [];
      var result = await request("reports", { reports: list });
      return result.code === 200 && Array.isArray(result.data.saved) ? result.data.saved : [];
    },
    mount: mount,
    mountLeaderboard: mountLeaderboard,
    requiresLogin: function () { return signedOut; },
    showWelcome: function () { return available && !account && !read(welcomeKey); },
    dismissWelcome: function () {
      signedOut = false;
      try { localStorage.setItem(welcomeKey, JSON.stringify("guest")); }
      catch (err) { /* Learning remains available without storage. */ }
    },
    start: function (onRemote, onReady) {
      changed = onRemote;
      onAvailable = onReady;
      if (account) schedule(0);
      else if (window.isSecureContext && location.protocol === "https:") discover();
      window.addEventListener("online", function () { if (account) schedule(0); else if (location.protocol === "https:") discover(); });
      document.addEventListener("visibilitychange", function () { if (!document.hidden) schedule(0); });
      window.addEventListener("storage", function (event) {
        if (event.key === activeKey) location.reload();
      });
    }
  };
})();
