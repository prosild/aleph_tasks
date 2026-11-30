let inviteToken = "";
function readInvite() {
  if (!location.hash.startsWith("#enroll=")) return false;
  inviteToken = new URLSearchParams(location.hash.slice(1)).get("enroll") || "";
  history.replaceState(history.state, "", location.pathname + location.search);
  return true;
}
readInvite();

const byId = (id) => document.getElementById(id);
const loginPanel = byId("login");
const invitePanel = byId("invite");
const accountPanel = byId("account");
const dashboard = byId("dashboard");
const passkeysList = byId("passkeys");
const materialsList = byId("materials");
const addForm = byId("add-form");
const inviteForm = byId("invite-form");
const notice = byId("notice");
const dateFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long" });

const checking = "로그인 상태를 확인하는 중입니다.";
const sessionExpired = "로그인 세션이 끝났습니다. 패스키로 다시 로그인해 주세요.";
const checkFailed = "로그인 상태를 확인하지 못했습니다. 다시 시도해 주세요.";
let accountId = null;
let operation = null;
let logoutUnconfirmed = false;

class ApiError extends Error {
  constructor(status) {
    super();
    this.status = status;
  }
}

async function request(action, signal, data) {
  signal.throwIfAborted();
  const options = {
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  };
  if (data !== undefined) {
    options.method = "POST";
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(data);
  }
  const response = await fetch(`/api/t08?action=${action}`, options);
  if (!response.ok) throw new ApiError(response.status);
  const result = await response.json();
  signal.throwIfAborted();
  return result;
}

function setNotice(message) {
  notice.textContent = message;
}

function clearPrivate() {
  accountId = null;
  dashboard.hidden = true;
  accountPanel.hidden = true;
  byId("account-name").textContent = "";
  materialsList.replaceChildren();
  passkeysList.replaceChildren();
  addForm.reset();
}

function showSignedOut(message = "", focus = false) {
  clearPrivate();
  accountPanel.hidden = !logoutUnconfirmed;
  loginPanel.hidden = logoutUnconfirmed || Boolean(inviteToken);
  invitePanel.hidden = logoutUnconfirmed || !inviteToken;
  setNotice(message);
  if (focus) {
    const target = logoutUnconfirmed ? "logout-button" : inviteToken ? "invite-title" : "login-title";
    byId(target).focus();
  }
}

function setButtonsBusy(busy) {
  for (const button of document.querySelectorAll("button")) {
    if (busy) button.setAttribute("aria-disabled", "true");
    else button.removeAttribute("aria-disabled");
  }
}

async function run(task, onError) {
  if (operation) return;
  const controller = new AbortController();
  operation = controller;
  setButtonsBusy(true);
  try {
    await task(controller.signal);
  } catch (error) {
    if (!controller.signal.aborted) onError(error);
  } finally {
    if (operation === controller) {
      operation = null;
      setButtonsBusy(false);
    }
  }
}

function hasPasskeySupport(mode) {
  if (!window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials) return false;
  if (mode === "register") return typeof PublicKeyCredential.parseCreationOptionsFromJSON === "function";
  return typeof PublicKeyCredential.parseRequestOptionsFromJSON === "function";
}

function explainPasskeyError(error, fallback) {
  if (error.name === "NotAllowedError" || error.name === "AbortError") {
    return "패스키 요청을 취소했거나 완료하지 않았습니다. 계속하려면 버튼을 다시 누르고 기기 인증을 마쳐 주세요.";
  }
  if (error.name === "InvalidStateError") {
    return "이 저장 위치에 이미 등록된 패스키가 있을 수 있습니다. 다른 저장 위치, 기기 또는 보안 키를 선택해 다시 시도해 주세요.";
  }
  return fallback;
}

async function passkeyResponse(mode, options, signal) {
  const registration = mode === "register";
  const publicKey = registration
    ? PublicKeyCredential.parseCreationOptionsFromJSON(options)
    : PublicKeyCredential.parseRequestOptionsFromJSON(options);
  const credential = registration
    ? await navigator.credentials.create({ publicKey, signal })
    : await navigator.credentials.get({ publicKey, signal });
  signal.throwIfAborted();
  if (!credential) throw new DOMException("", "NotAllowedError");
  return credential.toJSON();
}

function renderMaterials(materials) {
  const items = materials.map((material) => {
    const item = document.createElement("li");
    const title = document.createElement("h3");
    title.textContent = material.title;
    const body = document.createElement("p");
    body.className = "material-body";
    body.textContent = material.body;
    item.append(title, body);
    return item;
  });
  materialsList.replaceChildren(...items);
}

function renderPasskeys(passkeys) {
  const items = passkeys.map((passkey) => {
    const item = document.createElement("li");
    item.className = "passkey";
    const description = document.createElement("div");
    const name = document.createElement("h3");
    name.textContent = passkey.name;
    const time = document.createElement("time");
    time.dateTime = passkey.createdAt;
    time.textContent = dateFormat.format(new Date(passkey.createdAt));
    description.append(name, time);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "secondary";
    remove.textContent = "삭제";
    remove.setAttribute("aria-label", `삭제: ${passkey.name}`);
    remove.disabled = passkeys.length === 1;
    remove.addEventListener("click", () => deletePasskey(passkey.id));
    item.append(description, remove);
    return item;
  });
  passkeysList.replaceChildren(...items);
}

async function showDashboard(account, signal, focus = false) {
  const [{ materials }, { passkeys }] = await Promise.all([
    request("materials", signal),
    request("passkeys", signal),
  ]);
  signal.throwIfAborted();
  renderMaterials(materials);
  renderPasskeys(passkeys);
  accountId = account.id;
  byId("account-name").textContent = account.displayName;
  loginPanel.hidden = true;
  invitePanel.hidden = true;
  accountPanel.hidden = false;
  dashboard.hidden = false;
  setNotice(inviteToken ? "초대받은 계정의 첫 패스키를 등록하려면 먼저 로그아웃해 주세요." : "");
  if (focus) byId("materials-title").focus();
}

function isUnauthorized(error) {
  return error instanceof ApiError && error.status === 401;
}

function refreshSession() {
  if (logoutUnconfirmed) return;
  run(async (signal) => {
    const session = await request("session", signal);
    if (!session.authenticated) {
      const expired = accountId !== null;
      if (expired || (loginPanel.hidden && invitePanel.hidden)) {
        showSignedOut(expired ? sessionExpired : "", expired);
      }
    } else if (session.account.id !== accountId) {
      clearPrivate();
      await showDashboard(session.account, signal);
    }
  }, (error) => {
    showSignedOut(isUnauthorized(error) && accountId !== null ? sessionExpired : checkFailed);
  });
}

byId("login-button").addEventListener("click", () => {
  run(async (signal) => {
    if (!hasPasskeySupport("login")) {
      setNotice("이 환경에서는 패스키 로그인을 사용할 수 없습니다. 최신 브라우저에서 HTTPS 주소로 열어 주세요.");
      return;
    }
    setNotice("패스키를 선택해 주세요.");
    const { flowId, options } = await request("login-options", signal, {});
    const response = await passkeyResponse("login", options, signal);
    const { account } = await request("login-verify", signal, { flowId, response });
    await showDashboard(account, signal, true);
  }, (error) => {
    setNotice(explainPasskeyError(error, "로그인을 완료하지 못했습니다. 등록된 패스키로 다시 시도해 주세요."));
  });
});

function registerPasskey(event, input, first) {
  event.preventDefault();
  let registered = false;
  run(async (signal) => {
    if (!hasPasskeySupport("register")) {
      setNotice("이 환경에서는 패스키를 등록할 수 없습니다. 최신 브라우저에서 HTTPS 주소로 열어 주세요.");
      return;
    }
    const name = input.value.trim();
    if (!name) {
      setNotice("패스키 이름을 입력해 주세요.");
      input.focus();
      return;
    }
    if ([...name].length > 64) {
      setNotice("패스키 이름은 64자 이내로 입력해 주세요.");
      input.focus();
      return;
    }
    setNotice("브라우저가 보여 주는 저장 위치를 확인하고 기기 인증을 마쳐 주세요.");
    const data = first ? { name, inviteToken } : { name };
    const { flowId, options } = await request("register-options", signal, data);
    const response = await passkeyResponse("register", options, signal);
    await request("register-verify", signal, { flowId, response });
    registered = true;
    if (first) {
      inviteToken = "";
      inviteForm.reset();
      showSignedOut("첫 패스키를 등록했습니다. 이 패스키로 로그인해 주세요.", true);
    } else {
      addForm.reset();
      setNotice("패스키를 추가했습니다.");
      const { passkeys } = await request("passkeys", signal);
      renderPasskeys(passkeys);
    }
  }, (error) => {
    if (!first && isUnauthorized(error)) {
      showSignedOut(sessionExpired, true);
      return;
    }
    if (registered) {
      setNotice("패스키를 추가했습니다. 목록을 확인하려면 이 화면을 새로고침해 주세요.");
      return;
    }
    const fallback = first && isUnauthorized(error)
      ? "등록을 확인하지 못했습니다. 이미 등록했다면 새로고침한 뒤 로그인하세요. 링크가 만료됐다면 새 링크를 요청하세요."
      : "패스키 등록을 완료하지 못했습니다. 다시 시도하고 같은 문제가 계속되면 운영자에게 문의하세요.";
    setNotice(explainPasskeyError(error, fallback));
  });
}

inviteForm.addEventListener("submit", (event) => registerPasskey(event, byId("invite-name"), true));
addForm.addEventListener("submit", (event) => registerPasskey(event, byId("add-name"), false));

function deletePasskey(id) {
  run(async (signal) => {
    setNotice("패스키를 삭제하는 중입니다.");
    await request("delete-passkey", signal, { id });
    const { passkeys } = await request("passkeys", signal);
    renderPasskeys(passkeys);
    setNotice("패스키를 삭제했습니다.");
    byId("passkeys-title").focus();
  }, (error) => {
    if (isUnauthorized(error)) {
      showSignedOut("다시 로그인해 주세요. 삭제한 패스키가 있다면 남은 패스키를 사용하세요.", true);
    } else if (error instanceof ApiError && error.status === 409) {
      setNotice("마지막 패스키는 삭제할 수 없습니다.");
    } else {
      setNotice("패스키 삭제를 확인하지 못했습니다. 목록을 새로 확인한 뒤 다시 시도해 주세요.");
    }
  });
}

byId("logout-button").addEventListener("click", () => {
  run(async (signal) => {
    logoutUnconfirmed = true;
    showSignedOut("로그아웃하는 중입니다.");
    try {
      await request("logout", signal, {});
    } catch (error) {
      if (!isUnauthorized(error)) throw error;
    }
    logoutUnconfirmed = false;
    showSignedOut(inviteToken ? "초대받은 계정에 패스키를 등록해 주세요." : "로그아웃했습니다.", true);
  }, () => {
    showSignedOut("로그아웃을 확인하지 못했습니다. 다시 로그아웃해 주세요.", true);
  });
});

window.addEventListener("pagehide", () => {
  operation?.abort();
  operation = null;
  setButtonsBusy(false);
  clearPrivate();
  inviteToken = "";
  inviteForm.reset();
  loginPanel.hidden = true;
  invitePanel.hidden = true;
  setNotice(checking);
});

window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  if (logoutUnconfirmed) showSignedOut("로그아웃을 확인하지 못했습니다. 다시 로그아웃해 주세요.");
  else refreshSession();
});

window.addEventListener("hashchange", () => {
  if (!readInvite()) return;
  inviteForm.reset();
  if (logoutUnconfirmed) return;
  if (accountId !== null) {
    if (inviteToken) setNotice("초대받은 계정의 첫 패스키를 등록하려면 먼저 로그아웃해 주세요.");
  } else if (operation) {
    operation.abort();
    operation = null;
    loginPanel.hidden = true;
    invitePanel.hidden = true;
    refreshSession();
  } else {
    showSignedOut(inviteToken ? "" : "등록 링크를 확인해 주세요.", true);
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refreshSession();
});

window.setInterval(() => {
  if (accountId !== null && document.visibilityState === "visible") refreshSession();
}, 30000);

refreshSession();
