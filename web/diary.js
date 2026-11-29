"use strict";
(() => {
  const byId = (id) => document.getElementById(id);
  const panel = byId("diary-settings");
  const status = byId("diary-status");
  const entries = byId("diary-entries");
  const navigation = byId("diary-pages");
  const newer = byId("diary-newer");
  const older = byId("diary-older");
  const refresh = byId("diary-refresh");
  const date = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
  const results = {
    pending: "等待空闲，准备睡前整理。",
    writing: "记忆已整理，正在写日记。",
    nothing_to_record: "这次睡前没有新的内容可记。",
    model_permission_required: "上次睡前已整理记忆。写日记需要开启后台模型权限。",
    model_budget: "上次睡前已整理记忆，后台模型额度已用完。",
    maintenance_failed: "上次睡前整理未完成。",
    writing_failed: "上次睡前已整理记忆，日记生成失败。",
    interrupted: "上次写日记时中断。",
    context_budget: "上次睡前已整理记忆，材料超出了模型窗口。",
    material_unavailable: "上次睡前已整理记忆，没有读到可用的日记材料。",
  };
  let visible = false, cursors = [null], nextBefore = null, epoch = null, request = null, timer = null;

  function controls() {
    navigation.hidden = cursors.length === 1 && nextBefore === null;
    newer.disabled = Boolean(request) || cursors.length === 1;
    older.disabled = Boolean(request) || nextBefore === null;
    refresh.disabled = Boolean(request);
  }

  function renderEntry(entry) {
    const article = document.createElement("article");
    article.className = "diary-entry";
    const heading = document.createElement("h3");
    const time = document.createElement("time");
    const timestamp = new Date(entry.sleep_at * 1000);
    time.dateTime = timestamp.toISOString();
    time.textContent = date.format(timestamp);
    heading.append(time);
    const body = document.createElement("p");
    body.textContent = entry.body;
    article.append(heading, body);
    return article;
  }

  async function fetchPage(before, signal) {
    const url = before === null ? "/api/diary" : `/api/diary?before=${before}`;
    const response = await fetch(url, {headers: {"X-Alice-Intent": "gui"}, cache: "no-store", signal});
    if (!response.ok) throw new Error("diary_unavailable");
    return response.json();
  }

  async function read(pages = [null], {quiet = false} = {}) {
    if (!visible || request) return;
    clearTimeout(timer);
    const controller = new AbortController();
    request = controller;
    status.removeAttribute("data-error");
    if (!quiet) status.textContent = "正在读取日记…";
    controls();
    try {
      let data = await fetchPage(pages.at(-1), controller.signal);
      if (epoch && data.session_epoch !== epoch && pages.length > 1) {
        entries.replaceChildren();
        pages = [null];
        data = await fetchPage(null, controller.signal);
      }
      if (controller.signal.aborted) return;
      entries.replaceChildren(...data.entries.map(renderEntry));
      epoch = data.session_epoch;
      cursors = pages;
      nextBefore = data.next_before;
      const detail = data.full ? "日记库已满，已停止记录。"
        : results[data.sleep.phase] || results[data.sleep.result] || (data.count ? "" : "还没有日记。");
      const message = `已存 ${data.count} / ${data.capacity} 篇${detail ? ` · ${detail}` : ""}`;
      if (status.textContent !== message) status.textContent = message;
      if (!quiet) {
        const scroll = panel.closest(".orbit-ring-panel-body") || panel.closest(".settings-body");
        if (scroll) scroll.scrollTop = 0;
      }
      if (cursors.length === 1 && ["pending", "writing"].includes(data.sleep.phase)) {
        timer = setTimeout(() => read([null], {quiet: true}), 5000);
      }
    } catch {
      if (controller.signal.aborted) return;
      status.setAttribute("data-error", "");
      status.textContent = "暂时无法读取日记。请点「查看最新」重试。";
    } finally {
      if (request === controller) {
        request = null;
        controls();
      }
    }
  }

  window.AliceDiary = {
    setSettingsVisible(show) {
      if (visible === show) return;
      visible = show;
      if (show) {
        entries.replaceChildren();
        cursors = [null];
        nextBefore = null;
        read();
      } else {
        request?.abort();
        request = null;
        clearTimeout(timer);
      }
    },
  };
  refresh.onclick = () => read();
  newer.onclick = () => { if (cursors.length > 1) read(cursors.slice(0, -1)); };
  older.onclick = () => { if (nextBefore !== null) read([...cursors, nextBefore]); };
})();
