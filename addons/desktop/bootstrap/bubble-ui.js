"use strict";
( () => {
  const invoke = (action, payload = null) => window.__TAURI_INTERNALS__.invoke("bubble_action", {action, payload});
  const anchor = document.getElementById("anchor");
  const actionsPanel = document.getElementById("quick-actions");
  const chatAction = document.getElementById("chat-action");
  const preview = document.getElementById("preview");
  const motion = preview && window.AliceDesktopSentenceMotion ? new window.AliceDesktopSentenceMotion() : null;
  const speech = preview && window.AliceDesktopSpeech ? new window.AliceDesktopSpeech( () => {
    const parts = speech.visible("preview"); preview.textContent = parts.at(-1) || "";
    motion?.enter(preview);
  }) : null;
  let previewKey = null;
  window.bubbleActionsLayout = ({side, point}) => {
    document.body.dataset.side = side;
    if (Number.isFinite(point)) document.body.style.setProperty("--pet-point", `${point}px`);
  };
  window.bubbleActionsShown = ({shown, accent, menu, avatar, animate = true}) => {
    if (!actionsPanel) return;
    const changed = document.body.dataset.menu !== String(menu);
    document.body.dataset.menu = String(menu);
    document.body.dataset.accent = accent;
    const portrait = actionsPanel.querySelector(".pet-menu-avatar img");
    const glyph = document.getElementById("menu-glyph");
    portrait.hidden = avatar !== "pet";
    glyph.hidden = !portrait.hidden;
    glyph.textContent = ({orb:"●", moon:"☾", flower:"✿"})[avatar] || "A";
    if (!changed && actionsPanel.hidden === !shown) return;
    actionsPanel.hidden = !shown;
    actionsPanel.inert = !shown;
    for (const animation of actionsPanel.getAnimations()) animation.cancel();
    if (!shown || !animate) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const side = document.body.dataset.side;
    const offset = menu ? (side === "below" ? "translateY(-5px)" : "translateY(5px)")
      : side === "left" ? "translateX(5px)" : "translateX(-5px)";
    actionsPanel.animate([
      {opacity:0, transform:reduced ? "none" : `${offset} scale(.97)`},
      {opacity:1, transform:"none"}
    ], {duration:reduced ? 125 : 170, easing:"cubic-bezier(0.23, 1, 0.32, 1)"});
  };
  window.bubbleState =  (state) => {
    if (anchor) {
      document.getElementById("unread").hidden = !state.unread;
      anchor.setAttribute("aria-expanded", String(!!state.actions_open));
      if (state.mood) {
        anchor.dataset.mood = state.mood;
        const indicator = document.getElementById("pet-state");
        indicator.hidden = !["thinking", "speaking"].includes(state.mood);
        const label = {thinking:"Alice 正在回复", speaking:"Alice 正在说话", unread:"Alice 有未读消息"}[state.mood];
        anchor.setAttribute("aria-label", label ? `${label}，显示聊天入口` : "显示聊天入口");
      }
      anchor.dataset.accent = state.accent || "sage";
      const isPet = state.avatar === "pet";
      const stage = document.getElementById("pet-stage"), glyph = document.getElementById("avatar-glyph");
      if (stage) stage.hidden = !isPet;
      if (glyph) { glyph.hidden = isPet; glyph.textContent = ({letter:"A",orb:"●",moon:"☾",flower:"✿"})[state.avatar] || "A"; }
      anchor.dataset.form = isPet ? "pet" : "glyph";
    } else if (preview) {
      if (speech) {
        const key = JSON.stringify(state.key);
        if (key !== previewKey) {speech.clear();motion?.clear();previewKey = key;preview.textContent = "";}
        if (!state.text) {speech.clear();motion?.clear();speech.setActive(false);preview.textContent = "";}
        else {speech.set("preview", state.text, {final:true});speech.setActive(true);}
      } else preview.textContent = state.text || "";
      document.body.classList.toggle("solid", !!state.solid);
      document.body.dataset.accent = state.accent || "sage";
    }
  };
  if (anchor) {
    let origin = null, dragged = false, hoverTimer;
    const stopHover = () => clearTimeout(hoverTimer);
    const send = (action, payload) => invoke(action, payload).then(window.bubbleState).catch(() => {});
    anchor.addEventListener("pointerenter", (event) => {
      if (event.pointerType !== "mouse" || event.buttons) return;
      hoverTimer = setTimeout(() => send("anchor_hover", {inside:true}), 220);
    });
    anchor.addEventListener("pointerleave", () => {
      stopHover();
      send("anchor_hover", {inside:false});
    });
    anchor.addEventListener("pointerdown", (event) => {
      stopHover();
      if (event.button !== 0) return;
      origin = [event.screenX, event.screenY];
      dragged = false;
    });
    anchor.addEventListener("pointermove", (event) => {
      if (!origin || !(event.buttons & 1)) return;
      if (Math.hypot(event.screenX - origin[0], event.screenY - origin[1]) <= 5) return;
      origin = null;
      dragged = true;
      invoke("drag").catch(() => {});
    });
    anchor.addEventListener("pointerup", () => { origin = null; });
    anchor.addEventListener("pointercancel", () => { origin = null; });
    anchor.addEventListener("click", (event) => {
      if (dragged) { dragged = false; return; }
      send("toggle_actions", {keyboard:event.detail === 0});
    });
    anchor.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      stopHover();
      send("context_actions");
    });
    invoke("status").then(window.bubbleState).catch( () => {});
  }
  if (chatAction) {
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") invoke("dismiss_actions").catch(() => {});
    });
    chatAction.addEventListener("click",  () => invoke("open").catch( () => invoke("settings")));
    document.body.addEventListener("pointerenter",  () => invoke("actions_hover", {inside:true}).catch( () => {}));
    document.body.addEventListener("pointerleave",  () => invoke("actions_hover", {inside:false}).catch( () => {}));
  }
  for (const [id, action] of [["settings-action","app_settings"],["appearance-action","appearance"],["quit-action","quit_prompt"]]) {
    document.getElementById(id)?.addEventListener("click",  () => invoke(action).catch( () => invoke("settings")));
  }
  const form = document.getElementById("preferences");
  if (!form) return;
  const status = document.getElementById("status");
  const enabled = document.getElementById("enabled"), body = document.getElementById("show-body"), solid = document.getElementById("solid");
  const render = (state) => {
    enabled.checked = !!state.enabled; body.checked = !!state.show_body; solid.checked = !!state.solid;
    form.querySelectorAll("input,button").forEach( (node) => {node.disabled = !state.supported;});
    status.textContent = !state.supported ? "当前仅支持 macOS 桌面气泡" : state.error || "设置仅保存在这台电脑，不包含聊天正文。";
  };
  invoke("status").then(render).catch( (error) => {status.textContent = String(error);});
  form.addEventListener("submit",  async (event) => {
    event.preventDefault(); document.getElementById("save").disabled = true;
    try {render(await invoke("save", {enabled:enabled.checked, show_body:body.checked, solid:solid.checked})); status.textContent = "已保存。切换到其他软件即可使用；菜单栏可随时召回。";}
    catch (error) {status.textContent = String(error);}
    finally {document.getElementById("save").disabled = false;}
  });
  document.getElementById("reset").addEventListener("click",  async () => {
    try {await invoke("reset_position"); status.textContent = "气泡位置已重置到屏幕边缘。";}
    catch (error) {status.textContent = String(error);}
  });
})();
