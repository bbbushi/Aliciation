"use strict";
(() => {
  const open = document.getElementById("lab-open");
  if (!open) return;
  const openBody = document.getElementById("lab-open-body");
  const revoke = document.getElementById("lab-revoke");
  const openStatus = document.getElementById("lab-open-status");
  const bodyStatus = document.getElementById("lab-body-status");
  async function perform(button, message, progress, action) {
    if (open.disabled || button.disabled) return;
    const controls = new Set([open, openBody, revoke, button]);
    for (const control of controls) control.disabled = true;
    openStatus.textContent = "";
    bodyStatus.textContent = "";
    message.textContent = progress;
    try {message.textContent = await action();}
    catch (error) {message.textContent = error.message;}
    finally {
      for (const control of controls) control.disabled = false;
    }
  }
  revoke.onclick = () => perform(revoke, bodyStatus, "正在结束观察…", async () => {
    const response = await fetch("/api/lab/v1/grant", {method:"POST",
      headers:{"X-Alice-Intent":"lab-pairing","Content-Type":"application/json"},
      body:JSON.stringify({action:"revoke"})});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "未能结束观察");
    return "已结束连接，停止留存新的上下文正文。";
  });
  function launch(button, message, mode = "metadata") {
    return perform(button, message, "正在打开…", async () => {
      const response = await fetch("/api/lab/v1/open", {method:"POST",
        headers:{"X-Alice-Intent":"lab-pairing","Content-Type":"application/json"},
        body:JSON.stringify({mode})});
      const result = await response.json();
      if (!response.ok || result.status !== "opened") throw new Error(result.error || "未能打开 Lab");
      return "已在系统浏览器打开。";
    });
  }
  open.onclick = () => launch(open, openStatus);
  openBody.onclick = () => launch(openBody, bodyStatus, "body");
  window.AliceLabLauncher = {launch};
})();
