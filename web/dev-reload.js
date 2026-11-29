"use strict";
(() => {
  const startRevision = document.currentScript?.dataset.revision;
  if (!startRevision) return;
  const approvalKey = "alice.dev.approved-web";
  const reopenKey = "alice.dev.reopening";
  const isBubble = location.pathname === "/desktop-chat.html";
  const guardKey = "alice.dev.reopen-guard." + (isBubble ? "bubble" : "main");
  const peerGuardKey = "alice.dev.reopen-guard." + (isBubble ? "main" : "bubble");
  let composing = false;
  let snapshot = null;
  let approvedHere = null;
  let restart = null;
  let reopening = false;
  let peerReopening = false;
  const locked = new Set();
  let applying = false;
  let checking = false;
  let timer = 0;
  let notice = "";

  const widget = document.createElement("aside");
  widget.hidden = true;
  widget.setAttribute("aria-label", "本地开发更新");
  widget.toggleAttribute("data-bubble", isBubble);
  const panel = widget.attachShadow({ mode: "open" });
  panel.innerHTML = `
    <style>
      :host { position: fixed; z-index: 1000; inset: 48px 16px auto auto; max-width: min(310px, 90vw); }
      :host([data-bubble]) { inset: 44px 8px auto auto; }
      :host([hidden]) { display: none; }
      .body { display: grid; justify-items: end; gap: 6px; font: 500 13px/1.45 system-ui, sans-serif; }
      button { display: inline-flex; align-items: center; gap: 7px; padding: 6px 10px;
        border: 1px solid #b9c9f3; border-radius: 999px; background: #f2f5ff; color: #203f92;
        font: inherit; box-shadow: 0 2px 8px #192c4b20; cursor: pointer; }
      button:disabled { cursor: wait; }
      button:not(:disabled):hover { background: #e3ebff; }
      button:focus-visible { outline: 2px solid #365db4; outline-offset: 2px; }
      .icon { font-size: 15px; line-height: 1; font-weight: 700; }
      p { max-width: 100%; margin: 0; padding: 7px 10px; border: 1px solid #cbd6f0; border-radius: 8px;
        background: #f7f9ff; color: #23345e; box-shadow: 0 2px 8px #192c4b20; overflow-wrap: anywhere; }
      [hidden] { display: none; }
    </style>
    <div class="body">
      <button type="button" aria-describedby="status"><span class="icon" aria-hidden="true">↻</span><span id="label">更新可用</span></button>
      <p id="status" role="status" hidden></p>
    </div>`;
  const button = panel.querySelector("button");
  const label = panel.querySelector("#label");
  const hint = panel.querySelector("#status");
  document.body.append(widget);

  function hasUnsavedInput() {
    return Array.from(document.querySelectorAll("textarea, input")).some((field) => {
      if (!field.getClientRects().length || field.closest("[hidden], .hidden")) return false;
      if (field.type === "checkbox" || field.type === "radio") return false;
      return field.id === "input" ? !!field.value : field.value !== field.defaultValue;
    });
  }

  function canReload() {
    if (composing || hasUnsavedInput() || document.getSelection()?.type === "Range") return false;
    if (document.querySelector("dialog[open], .modal:not(.hidden), #shutdown-screen:not(.hidden)")) return false;
    return window.dispatchEvent(new Event("alice:before-dev-reload", { cancelable: true }));
  }

  function canReopenPage() {
    if (composing || hasUnsavedInput()
        || document.querySelector("dialog[open], .modal:not(.hidden), #shutdown-screen:not(.hidden)")) return false;
    return window.dispatchEvent(new Event("alice:before-dev-reopen", { cancelable: true }));
  }

  function publishReopenGuard() {
    try {
      if (canReopenPage()) localStorage.removeItem(guardKey);
      else localStorage.setItem(guardKey, "1");
    } catch { /* Current-window safeguards still apply. */ }
  }

  function lockForReopen(active) {
    if (active) {
      for (const child of document.body.children) {
        if (child !== widget && !child.inert) {
          child.inert = true;
          locked.add(child);
        }
      }
    } else {
      for (const child of locked) child.inert = false;
      locked.clear();
    }
  }

  function shareReopening(active) {
    reopening = active;
    lockForReopen(active);
    try {
      if (active) localStorage.setItem(reopenKey, "1");
      else localStorage.removeItem(reopenKey);
    } catch { /* Current window remains protected. */ }
  }

  function peerHasDraft() {
    try { return localStorage.getItem(peerGuardKey) === "1"; } catch { return false; }
  }

  function approveWeb(revision) {
    approvedHere = revision;
    try { localStorage.setItem(approvalKey, revision); } catch { /* The current window can still apply it. */ }
  }

  function webChanged() {
    return !!snapshot && snapshot.revision !== startRevision;
  }

  function webApproved() {
    if (!webChanged()) return false;
    if (approvedHere === snapshot.revision) return true;
    try { return localStorage.getItem(approvalKey) === snapshot.revision; } catch { return false; }
  }

  function render() {
    const available = webChanged() || !!snapshot?.backend_revision;
    const reopens = reopening || peerReopening;
    const waiting = reopens || !!restart || applying || webApproved();
    widget.hidden = !available && !waiting;
    button.disabled = waiting;
    label.textContent = reopens ? "正在重开 Alice…" : restart ? "正在重启…"
      : applying ? "正在检查…" : webApproved() ? "等待刷新…" : "更新可用";
    button.title = snapshot?.can_reopen ? "应用本地更新并重新打开 Alice"
      : snapshot?.backend_revision ? "应用本地更新并重启后端" : "应用本地界面更新";
    const message = notice || (webApproved() && !canReload() ? "草稿或操作仍在进行，结束后刷新。" : "");
    hint.hidden = !message;
    if (hint.textContent !== message) hint.textContent = message;
  }

  async function request(path, options = {}) {
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 4500);
    try {
      const response = await fetch("/__alice_dev__/" + path, {
        ...options,
        headers: { "X-Alice-Intent": "dev-reload", ...options.headers },
        cache: "no-store",
        signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "本地更新暂不可用。");
      return data;
    } finally {
      clearTimeout(deadline);
    }
  }

  function observe(next) {
    if (typeof next.revision !== "string") return;
    if (snapshot && (snapshot.revision !== next.revision || snapshot.backend_revision !== next.backend_revision)) {
      notice = "";
    }
    snapshot = next;
    if (restart && next.instance && next.instance !== restart.instance) {
      if (restart.web === next.revision) approveWeb(restart.web);
      restart = null;
    }
  }

  function applyApprovedWeb() {
    if (!applying && !restart && !reopening && !peerReopening && webApproved() && canReload()) location.reload();
  }

  async function check() {
    if (checking || applying || reopening || peerReopening) return;
    checking = true;
    try {
      if (snapshot?.can_reopen) publishReopenGuard();
      if (document.hidden) return;
      observe(await request("revision"));
      if (snapshot?.can_reopen) publishReopenGuard();
      applyApprovedWeb();
      render();
    } catch {
      // The loopback server is unavailable for a short time during a backend restart.
    } finally {
      checking = false;
      timer = setTimeout(check, restart || webApproved() ? 1000 : 5000);
    }
  }

  function recheck() {
    if (checking || applying || reopening || peerReopening) return;
    clearTimeout(timer);
    check();
  }

  button.addEventListener("click", async () => {
    if (!snapshot || applying || restart || reopening || peerReopening) return;
    const selected = snapshot;
    notice = "";
    applying = true;
    render();
    try {
      const next = await request("revision");
      observe(next);
      if (selected.revision !== next.revision || selected.backend_revision !== next.backend_revision
          || selected.instance !== next.instance) {
        notice = "源码刚刚变动，请再点一次更新。";
        return;
      }
      const web = webChanged() ? next.revision : null;
      if (next.can_reopen) {
        if (!canReopenPage() || peerHasDraft()) {
          notice = "先处理主窗口或聊天气泡里的草稿和弹窗，再点更新。";
          return;
        }
        shareReopening(true);
        await request("reopen", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision: next.backend_revision,
            web_revision: next.revision, loaded_web_revision: startRevision }),
        });
      } else if (next.backend_revision) {
        await request("restart", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision: next.backend_revision }),
        });
        restart = { instance: next.instance, web };
      } else if (web) {
        approveWeb(web);
        applyApprovedWeb();
      }
    } catch (error) {
      if (reopening) shareReopening(false);
      notice = error.name === "AbortError" ? "未能确认更新，请稍后再试。" : error.message;
    } finally {
      applying = false;
      render();
      recheck();
    }
  });

  const updateGuard = () => { if (snapshot?.can_reopen) publishReopenGuard(); };
  document.addEventListener("compositionstart", () => { composing = true; updateGuard(); }, true);
  document.addEventListener("compositionend", () => { composing = false; updateGuard(); }, true);
  document.addEventListener("focusout", () => { composing = false; queueMicrotask(updateGuard); }, true);
  for (const name of ["input", "change", "click", "toggle"]) {
    document.addEventListener(name, () => queueMicrotask(updateGuard), true);
  }
  window.addEventListener("blur", updateGuard);
  window.addEventListener("pagehide", () => {
    try { localStorage.removeItem(guardKey); } catch { /* No shared guard was available. */ }
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) recheck(); });
  window.addEventListener("storage", (event) => {
    if (event.key === approvalKey) recheck();
    if (event.key === reopenKey) {
      peerReopening = event.newValue === "1";
      lockForReopen(peerReopening || reopening);
      render();
      if (!peerReopening) recheck();
    }
  });
  recheck();
})();
