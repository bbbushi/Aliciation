/* 上下文观测插件 · 先看调用与构成，再沿稿面查证。
   一份按模型读取顺序排开的稿子：左侧标签栏对准各段首行，行号栏贯穿全文，段落就地展开。
   仅凭元数据也能排出骨架（此时行号栏显示字符位置）；正文须授权后随整次调用读入。
   装配与选择决策默认折叠。只读；轮询仅页面可见时。
   数据全部来自公开投影；字符估算与供应商 usage 分列。 */
"use strict";
(() => {
  const el = (id) => document.getElementById(id);
  const labels = window.ContextLabels;
  const time = (ts) => ts ? new Date(Number(ts) * 1000).toLocaleString("zh-CN", { hour12: false }) : "未记录";
  const count = (n) => n == null ? "未知" : n.toLocaleString("zh-CN");
  const share = (n, total) => total ? 100 * n / total : 0;
  const percent = (n, total) => {
    const value = share(n, total);
    return value > 0 && value < 1 ? "<1%" : `${Math.round(value)}%`;
  };
  const node = (tag, value, cls) => {
    const n = document.createElement(tag);
    if (value !== undefined && value !== null) n.textContent = value;
    if (cls) n.className = cls;
    return n;
  };
  const lower = value => (value ?? "").toLocaleLowerCase();
  const bodyReason = labels.reason;

  const KINDS = [
    { key: "constitution", label: "宪法", cls: "k-constitution" },
    { key: "persona", label: "人格与表达", cls: "k-persona" },
    { key: "stable", label: "本轮运行提示", cls: "k-stable" },
    { key: "index", label: "记忆与思想材料", cls: "k-index" },
    { key: "background", label: "背景材料", cls: "k-background" },
    { key: "history", label: "历史原文", cls: "k-history" },
    { key: "tool_call", label: "工具请求", cls: "k-tool" },
    { key: "tool_result", label: "工具回执", cls: "k-tool" },
    { key: "assistant", label: "Alice 消息", cls: "k-assistant" },
    { key: "user_new", label: "本轮用户消息", cls: "k-user" },
    { key: "other", label: "其他消息正文", cls: "k-other" },
    { key: "extra", label: "随调用发送", cls: "k-other" }
  ];
  const KIND_BY_KEY = new Map(KINDS.map((k) => [k.key, k]));
  const kindInfo = (key) => KIND_BY_KEY.get(key) || KIND_BY_KEY.get("other");
  const roleKind = (role) => role === "tool" ? "tool_result" : role === "assistant" ? "assistant"
    : role === "system" || role === "developer" ? "stable" : "other";
  const ROLES = { system: "系统", developer: "应用", user: "用户", assistant: "Alice", tool: "工具" };
  const roleShort = (role) => ROLES[role] || "来源未标注";
  const RETAINED = new Set(["stored", "head", "on_disk"]);
  const TALK = new Set(["user", "assistant"]);

  const freshDoc = () => ({ key: null, requestId: null, request: null, call: null, sections: [], texts: new Map(), references: new Map(),
    payload: null, payloadKey: null, loadingKey: null, controller: null, pending: [], error: "",
    open: new Set(), textRevision: 0, drawn: "" });
  const startingRequest = new URLSearchParams(location.hash.slice(1)).get("request");
  const state = { requests: [], requestId: startingRequest, callId: null, mode: "usage", trendScope: "requests",
    capture: {}, canReadBody: false, fullCall: false, doc: freshDoc(), query: "", pinned: null, hovered: null, notice: "" };
  const BODY_CHECK_MS = 3500;
  const GAP_CHARS = 4;      // 块之间这么短的空隙只当分隔符，不单列成段

  function status(message, kind = "") {
    const n = el("ci-status");
    n.textContent = message;
    n.className = "ci-status" + (kind ? ` ${kind}` : "");
  }

  // ---- 用量 ----

  function usageOf(attempts) {
    const token = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
    const stats = {prompt:null, completion:null, total:null, complete:0, attempts:attempts.length};
    for (const attempt of attempts) {
      const prompt = token(attempt.usage?.prompt), completion = token(attempt.usage?.completion);
      if (prompt != null) stats.prompt = (stats.prompt ?? 0) + prompt;
      if (completion != null) stats.completion = (stats.completion ?? 0) + completion;
      if (prompt != null && completion != null && attempt.usage_state !== "partial_receipt") stats.complete++;
    }
    if (stats.prompt != null || stats.completion != null) stats.total = (stats.prompt ?? 0) + (stats.completion ?? 0);
    return stats;
  }

  function usageTotal(stats) {
    if (stats.total == null) return "用量未知";
    return `${stats.complete === stats.attempts ? "" : "已知 "}${count(stats.total)} Token`;
  }

  // ---- 稿子骨架：只凭元数据也能排出段落、类别与位置 ----

  function outline(request, call) {
    if (!call) return [];
    const blocks = new Map((request?.blocks || []).map(block => [block.seq, block]));
    const byMessage = new Map();
    for (const binding of call.bindings || []) {
      if (!byMessage.has(binding.message_seq)) byMessage.set(binding.message_seq, []);
      byMessage.get(binding.message_seq).push(binding);
    }
    const rows = [];
    let offset = 0;       // 字符位置：按消息顺序累计
    let absorbed = 0;     // 块之间并入分隔符的字符数
    for (const message of call.messages?.order || []) {
      const length = Number.isInteger(message.chars) ? message.chars : 0;
      const ranges = (byMessage.get(message.seq) || [])
        .filter(({start, end}) => Number.isInteger(start) && Number.isInteger(end)
          && start >= 0 && end > start && end <= length)
        .sort((a, b) => a.start - b.start || b.end - a.end);
      const base = {messageSeq: message.seq, role: message.role};
      const gap = (start, end) => rows.push({...base, type: "gap", id: `m${message.seq}:${start}`, start, end,
        chars: end - start, offset: offset + start});
      let cursor = 0, bound = false;
      for (const binding of ranges) {
        if (binding.start < cursor) continue;
        if (binding.start - cursor > GAP_CHARS) gap(cursor, binding.start);
        else if (cursor) absorbed += binding.start - cursor;
        const block = blocks.get(binding.block_seq) || binding;
        const whole = binding.start === 0 && binding.end === length;
        rows.push({...base, type: "block", id: `m${message.seq}:${binding.start}`, blockSeq: binding.block_seq,
          start: binding.start, end: binding.end, chars: binding.end - binding.start, offset: offset + binding.start,
          kind: labels.kind(block.kind, block.name), name: labels.block(block.kind, block.name),
          contentHash: block.content_hash,
          bodyState: blocks.get(binding.block_seq)?.body_state || (whole ? message.body : "historical_not_captured")});
        cursor = binding.end;
        bound = true;
      }
      if (bound) {
        if (length - cursor > GAP_CHARS) gap(cursor, length);
        else absorbed += length - cursor;
      } else if (!(message.tool_call_count && length === 0)) {
        // 只带工具请求、没有正文的 Alice 消息不单占一行
        rows.push({...base, type: "message", id: `m${message.seq}`, chars: message.chars, offset,
          contentHash: message.content_hash, bodyState: message.body, name: message.name});
      }
      if (message.tool_call_count) {
        rows.push({...base, type: "tool_calls", id: `m${message.seq}:calls`, count: message.tool_call_count});
      }
      offset += length;
    }
    // 相邻的用户与 Alice 消息是一段对话（历史消息逐条登记为 history 块，未登记的按角色认）：
    // 并成一段，整体展开或收起
    const sections = [];
    const talk = (row) => row.type === "message" ? TALK.has(row.role) : row.type === "block" && row.kind === "history";
    for (const row of rows) {
      const previous = sections[sections.length - 1];
      const lead = previous?.type === "history" ? previous.members[0] : previous;
      const lastSeq = previous?.type === "history" ? previous.lastSeq : previous?.messageSeq;
      // 已登记的 history 块只和 history 块并，未登记的消息只和未登记的并：不替记录推断归属
      if (talk(row) && lead && talk(lead) && lead.type === row.type && lastSeq === row.messageSeq - 1) {
        if (previous.type !== "history") {
          sections[sections.length - 1] = {type: "history", id: `h${previous.messageSeq}`, messageSeq: previous.messageSeq,
            role: previous.role, chars: previous.chars ?? 0, offset: previous.offset, members: [previous], lastSeq: previous.messageSeq};
        }
        const group = sections[sections.length - 1];
        group.members.push(row);
        group.chars = (group.chars || 0) + (row.chars || 0);
        group.lastSeq = row.messageSeq;
      } else sections.push(row);
    }
    // 只有用户与 Alice 交替出现的才算一段对话；连续多条同角色消息仍逐条列出
    const listed = [];
    for (const section of sections) {
      if (section.type === "history" && !section.members.some(member => member.role === "assistant")) listed.push(...section.members);
      else listed.push(section);
    }
    // 随调用一并发送、不占正文字符的两项排在稿尾
    if (call.tools?.length) listed.push({type: "tools", id: "tools", names: call.tools});
    const lines = labels.parameterLines(call.parameters);
    if (lines.length) listed.push({type: "parameters", id: "parameters", lines});
    listed.absorbed = absorbed;
    return listed;
  }

  function viewOf(section) {
    const kindLabel = (key) => kindInfo(key).label;
    const at = `第 ${section.messageSeq + 1} 条消息`;
    const size = section.chars == null ? "字数未知" : `${count(section.chars)} 字`;
    switch (section.type) {
      case "block":
        return {name: section.name, kind: section.kind, meta: `${kindLabel(section.kind)} · ${roleShort(section.role)}`, size, plain: at};
      case "gap":
        return {name: "未标注的消息片段", kind: "other", meta: `${kindLabel("other")} · ${roleShort(section.role)}`, size,
          plain: `${at} · 字符 ${section.start + 1}–${section.end}`};
      case "history":
        return {name: "近期对话", kind: "history", meta: `${kindLabel("history")} · ${section.members.length} 条消息`, size,
          plain: `第 ${section.messageSeq + 1}–${section.lastSeq + 1} 条消息`};
      case "message":
        if (section.role === "tool") {
          return {name: section.name ? labels.tool(section.name) : "工具回执", kind: "tool_result",
            meta: `${kindLabel("tool_result")} · ${roleShort(section.role)}`, size, plain: at};
        }
        return {name: labels.role(section.role), kind: roleKind(section.role),
          meta: `${kindLabel(roleKind(section.role))} · ${roleShort(section.role)}`, size, plain: at};
      case "tool_calls":
        return {name: "工具请求", kind: "tool_call", meta: `${at} · ${roleShort(section.role)}`,
          size: `${section.count} 次`, plain: `这条消息携带 ${section.count} 次工具请求`};
      case "tool_call":
        return {name: section.name, kind: "tool_call", meta: `${kindLabel("tool_call")} · ${roleShort(section.role)}`, size, plain: "工具输入"};
      case "tools": {
        const names = section.names.map(name => labels.tool(name));
        return {name: "可用工具定义", kind: "extra", meta: `${kindLabel("extra")} · ${names.length} 项`,
          size: `${names.length} 项`, plain: names.join("、")};
      }
      case "parameters":
        return {name: "模型设置", kind: "extra", meta: `${kindLabel("extra")} · ${section.lines.length} 项`,
          size: `${section.lines.length} 项`, plain: section.lines.join(" · ")};
    }
    return {name: "未识别的段落", kind: "other", meta: "", size: "", plain: ""};
  }

  // ---- 正文：授权后随整次调用读入；各段按记录的字符区间取自己的那一段 ----

  const entry = (parts, extra = {}) => ({parts, lineCount: parts.reduce((n, part) => n + part.text.split("\n").length, 0), ...extra});

  const bodyChars = (sections) => sections.reduce((n, section) => n + (section.type === "tool_call" ? 0 : section.chars || 0), 0);

  function attachBodies(doc) {
    const payload = doc.payload;
    if (!payload) return;
    const exact = payload.complete && payload.input;
    const messages = exact ? payload.input.messages || [] : payload.messages || [];
    const sections = [];
    const texts = new Map();
    doc.references.clear();
    const contentText = (record) => record.content == null ? "（无文本正文）"
      : typeof record.content === "string" ? record.content : labels.numbered(record.content, {references: doc.references});
    for (const section of doc.sections) {
      if (section.type === "tool_calls" && exact && Array.isArray(messages[section.messageSeq]?.tool_calls)) {
        // 完整快照里每次工具请求各成一段
        messages[section.messageSeq].tool_calls.forEach((call, index) => {
          const args = call?.function?.arguments;
          const input = args == null ? "" : labels.material(typeof args === "string" ? args.trim() : args,
            {name: labels.argument, references: doc.references});
          const id = `m${section.messageSeq}:call${index}`;
          sections.push({...section, type: "tool_call", id, count: undefined, chars: typeof args === "string" ? args.length : null,
            name: labels.tool(call?.function?.name)});
          texts.set(id, entry([{text: input || "没有记录工具输入。"}]));
        });
        continue;
      }
      sections.push(section);
      if (section.type === "tools") {
        if (!exact) continue;
        const definitions = (payload.input.tools || []).map((item, i) => {
          const fn = item?.function;
          const title = `${i + 1}. ${labels.tool(fn?.name ?? item?.name)}`;
          if (!fn) return title;
          const fields = Object.entries(fn.parameters?.properties || {}).map(([key, field], j) => {
            const required = fn.parameters?.required?.includes(key) ? "（必填）" : "";
            return `   ${i + 1}.${j + 1} ${labels.argument(key, j)}${required}${field?.description ? ` · ${field.description}` : ""}`;
          });
          return [title, fn.description, ...fields].filter(Boolean).join("\n");
        });
        texts.set(section.id, entry([{text: definitions.length ? definitions.join("\n\n") : "没有记录到工具定义。"}]));
        continue;
      }
      if (section.type === "parameters") {
        if (exact) {
          texts.set(section.id, entry([{text: labels.parameterLines(payload.input.parameters).join("\n") || "没有记录模型设置。"}]));
        }
        continue;
      }
      if (section.type === "tool_calls") {
        texts.set(section.id, {parts: [], missing: `记录到 ${count(section.count)} 次工具请求，参数未留存`});
        continue;
      }
      const members = section.type === "history" ? section.members : [section];
      const parts = [];
      let missing = "", truncated = false;
      for (const member of members) {
        const record = messages[member.messageSeq];
        let text = null;
        if (!record || typeof record !== "object") missing ||= "未识别的消息格式";
        else if (exact) {
          const whole = typeof record.content === "string" ? record.content : null;
          if (member.type === "message") text = whole ?? contentText(record);
          else if (whole == null) missing ||= "正文不是文本，无法按位置切分";
          else if (member.end > whole.length) missing ||= "记录的位置与留存正文不一致";
          else text = whole.slice(member.start, member.end);
        } else if (!record.retained) missing ||= bodyReason(record.reason);
        else {
          text = contentText(record);
          truncated ||= !!record.truncated;
        }
        if (text != null) parts.push({role: members.length > 1 ? member.role : null, text: readingText(doc, member, text)});
      }
      texts.set(section.id, parts.length ? entry(parts, {missing, truncated}) : {parts: [], missing});
    }
    sections.absorbed = doc.sections.absorbed;
    doc.sections = sections;
    doc.texts = texts;
    doc.textRevision += 1;
  }

  function readingText(doc, section, text) {
    return ["system", "developer", "tool"].includes(section.role) ||
      (section.type === "block" && ["index", "background"].includes(section.kind))
      ? labels.material(text, {references: doc.references}) : text;
  }

  // 留存状态：仅元数据时据此标出「已留存但未授权」还是「没留存」
  function retention(section) {
    const states = (section.members || [section]).map(member => member.bodyState);
    if (!states.length || states.some(item => !item)) return null;
    if (states.every(item => RETAINED.has(item))) return {held: true, reason: ""};
    const known = states.filter(item => item !== "none");
    return {held: false, reason: bodyReason(known[0] ?? "none"), collected: known.length > 0};
  }

  function docGate(request) {
    if (!state.canReadBody || !request) return "";
    return request.body_access_reason ? bodyReason(request.body_access_reason) : "";
  }

  function canRead(section, text) {
    if (!state.canReadBody) return false;
    if (text?.parts?.length) return true;
    if (state.fullCall) return !!text?.retry;
    // 旧版 Alice：没有整次快照，各段正文逐段读取
    return !text && !!section.contentHash && RETAINED.has(section.bodyState);
  }

  // 收起时的一句话摘要：取第一行有内容的正文，跳过标题行
  function firstLine(lines) {
    for (const raw of lines.slice(0, 14)) {
      const line = raw.trim();
      if (!line || /^#{1,6}\s/.test(line)) continue;
      return /^[{[]$/.test(line) ? "（结构化内容）" : line;
    }
    return lines.length ? "（只有标题或空白）" : "（空）";
  }

  // ---- 稿面的读取与绘制 ----

  function abortReads(doc) {
    doc.controller?.abort();
    for (const controller of doc.pending) controller.abort();
    doc.pending = [];
  }

  function refreshDocument(request, call) {
    const doc = state.doc;
    const key = call ? `${request.request_id}/${call.call_id}/${call.messages_hash ?? ""}/${call.messages?.count ?? ""}` : null;
    if (doc.key !== key) {
      // 换了调用：同一次请求里各段的位置相同，展开状态沿用；换了请求则重来
      abortReads(doc);
      const open = doc.requestId === request?.request_id ? doc.open : new Set();
      state.doc = Object.assign(freshDoc(), {key, requestId: request?.request_id ?? null, open});
    }
    const current = state.doc;
    current.request = request;
    current.call = call;
    current.sections = outline(request, call);
    if (docGate(request)) {
      // 来源已失效等原因：整份正文都不可读，已读入的立即丢弃
      abortReads(current);
      current.payload = null;
      current.payloadKey = null;
      current.loadingKey = null;
      current.texts = new Map();
      current.textRevision += 1;
    } else if (call && state.canReadBody && state.fullCall) {
      if (current.payloadKey !== key && current.loadingKey !== key) loadPayload();
      if (current.payloadKey === key) attachBodies(current);
    }
    drawDocument();
  }

  async function loadPayload() {
    const doc = state.doc;
    doc.controller?.abort();
    const controller = new AbortController();
    doc.controller = controller;
    doc.loadingKey = doc.key;
    doc.error = "";
    doc.payload = null;
    doc.payloadKey = null;
    drawDocument();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const data = await window.ContextInspectorClient.get("call",
        {request_id: doc.request.request_id, call_id: doc.call.call_id}, controller.signal);
      if (state.doc !== doc || controller.signal.aborted) return;
      const scope = window.ContextInspectorClient.getScope();
      if (data.status === "reset" || scope && data.scope && data.scope !== scope) throw new Error("会话已更换，请重新选择调用。");
      if (data.status !== "ok") {
        throw new Error(data.status === "busy" ? "会话忙碌，请稍后点「刷新」重试。"
          : data.status === "disabled" ? "观测插件已禁用。" : data.error || "读取未完成，请点「刷新」重试。");
      }
      doc.payload = data;
      doc.payloadKey = doc.key;
    } catch (error) {
      if (state.doc === doc && !controller.signal.aborted) doc.error = error.message || "读取未完成";
    } finally {
      clearTimeout(timeout);
    }
    if (state.doc === doc) {
      doc.loadingKey = null;
      refreshDocument(doc.request, doc.call);
    }
  }

  async function loadSection(section) {
    const doc = state.doc;
    const controller = new AbortController();
    doc.pending.push(controller);
    const timeout = setTimeout(() => controller.abort(), BODY_CHECK_MS);
    try {
      const data = await window.ContextInspectorClient.get("body",
        {request_id: doc.request.request_id, hash: section.contentHash}, controller.signal);
      if (state.doc !== doc || document.hidden || !state.canReadBody) return;
      doc.texts.set(section.id, data.stored
        ? entry([{text: readingText(doc, section, data.text || "（空）")}], {truncated: !!data.truncated})
        : {parts: [], missing: bodyReason(data.reason)});
    } catch (error) {
      if (state.doc !== doc || document.hidden || controller.signal.aborted) return;
      doc.texts.set(section.id, {parts: [], missing: error.name === "AbortError" ? "正文读取超时" : error.message, retry: true});
    } finally {
      clearTimeout(timeout);
      doc.pending = doc.pending.filter(item => item !== controller);
    }
    if (state.doc === doc) {
      doc.textRevision += 1;
      drawDocument();
    }
  }

  function toggleSection(section) {
    const doc = state.doc;
    const text = doc.texts.get(section.id);
    if (doc.open.has(section.id) && !text?.retry) {
      doc.open.delete(section.id);
      drawDocument();
      return;
    }
    if (text?.retry) doc.texts.delete(section.id);
    doc.open.add(section.id);
    if (!doc.texts.has(section.id) && canRead(section)) loadSection(section);
    drawDocument();
  }

  function applyFocus() {
    const kind = state.hovered ?? state.pinned;
    for (const sec of el("ci-doc").querySelectorAll(".ci-sec[data-kind]")) {
      sec.classList.toggle("is-dim", !!kind && sec.dataset.kind !== kind);
    }
    for (const row of el("ci-composition").querySelectorAll(".ci-key")) {
      row.setAttribute("aria-pressed", String(!!state.pinned && row.dataset.kind === state.pinned));
    }
  }

  function jumpTo(id) {
    state.hovered = null;
    state.pinned = null;
    if (state.query.trim()) {
      state.query = "";
      el("ci-search").value = "";
      drawDocument();
    }
    const section = state.doc.sections.find(section => section.id === id);
    if (section && !state.doc.open.has(id) && canRead(section, state.doc.texts.get(id))) toggleSection(section);
    const sec = el("ci-doc").querySelector(`.ci-sec[data-id="${CSS.escape(id)}"]`);
    if (!sec) return;
    applyFocus();
    sec.querySelector(".ci-tag, .ci-toggle")?.focus({preventScroll:true});
    const offset = parseFloat(getComputedStyle(sec).scrollMarginTop) || 0;
    window.scrollTo({top:window.scrollY + sec.getBoundingClientRect().top - offset, behavior:"instant"});
    sec.classList.remove("is-flash");
    void sec.offsetWidth;
    sec.classList.add("is-flash");
  }

  function preview(text) {
    const part = text.parts[0];
    const head = firstLine(part.text.split("\n"));
    return part.role ? `${roleShort(part.role)}：${head}` : head;
  }

  function drawDocument() {
    const doc = state.doc, request = doc.request, call = doc.call;
    const body = el("ci-doc"), summary = el("ci-doc-summary"), note = el("ci-doc-note");
    const q = lower(state.query.trim());
    const readably = state.canReadBody;
    const signature = [doc.key, readably, state.fullCall, doc.payloadKey, doc.loadingKey, doc.error, !!docGate(request),
      doc.textRevision, [...doc.open].join("|"), q, doc.sections.map(section => `${section.id}:${section.chars}:${section.bodyState}`).join(","),
      doc.request?.blocks?.map(block => block.body_state).join(",")].join("#");
    let noteText = "", warn = false;
    if (!request) summary.textContent = "暂无上下文请求";
    else if (!call) summary.textContent = "本轮还没有模型调用";
    else {
      const chars = bodyChars(doc.sections);
      const usage = usageOf(call.attempts);
      const bits = [`${doc.sections.length} 段`, `${count(call.messages?.count)} 条消息`, `正文 ${count(chars)} 字`];
      if (usage.prompt != null) bits.push(`输入 ${count(usage.prompt)} Token`);
      else if (usage.total != null) bits.push(usageTotal(usage));
      summary.textContent = bits.join(" · ");
      const gate = docGate(request);
      if (gate) { noteText = gate; warn = true; }
      else if (!readably) noteText = "要读正文，请从 Alice 的「外部观察 → 正文观察」打开。";
      else if (doc.loadingKey === doc.key) noteText = "正在读取这次调用的已留存输入…";
      else if (doc.error) { noteText = doc.error; warn = true; }
      else if (doc.payload?.complete) noteText = "完整输入快照";
      else if (doc.payload) noteText = `部分留存 · ${bodyReason(doc.payload.snapshot_reason)} · 没留存的段落直接标出原因`;
      else noteText = "逐段读取正文 · 行号按已读到的正文累计";
    }
    note.textContent = noteText;
    note.classList.toggle("warn", warn);
    let expandable = 0, opened = 0;
    for (const section of doc.sections) {
      if (canRead(section, doc.texts.get(section.id))) expandable += 1;
      if (doc.open.has(section.id)) opened += 1;
    }
    el("ci-expand").disabled = !expandable;
    el("ci-collapse").disabled = !opened;
    el("ci-copy").disabled = !doc.payload;
    el("ci-copy").textContent = doc.copiedAt && Date.now() - doc.copiedAt <= 1600 ? "已复制" : "复制上下文";
    if (signature === doc.drawn) {
      applyFocus();
      return;
    }
    doc.drawn = signature;

    // 重绘会让原来的按钮失效：记下键盘焦点所在的段与控件，画完还回去
    const active = document.activeElement;
    const focusId = body.contains(active) ? active.closest(".ci-sec")?.dataset.id : null;
    const focusTag = body.contains(active) ? active.classList.contains("ci-tag") : false;
    body.replaceChildren();

    const fragment = document.createDocumentFragment();
    const shell = (section, view) => {
      const sec = node("section", null, "ci-sec");
      if (section) {
        sec.dataset.id = section.id;
        sec.dataset.kind = view.kind;
        sec.setAttribute("role", "group");
        sec.setAttribute("aria-label", view.name);
      }
      const tagcell = node("div", null, "ci-tagcell");
      const sheet = node("div", null, "ci-sheet");
      sec.append(tagcell, sheet);
      return {sec, tagcell, sheet};
    };
    const fill = (target, text) => {
      const haystack = lower(text);
      if (!q || haystack.length !== text.length) {
        target.append(document.createTextNode(text));
        return;
      }
      let at = 0, found;
      while ((found = haystack.indexOf(q, at)) >= 0) {
        target.append(document.createTextNode(text.slice(at, found)),
          node("mark", text.slice(found, found + q.length), "ci-mark"));
        at = found + q.length;
      }
      target.append(document.createTextNode(text.slice(at)));
    };
    // 同名的段落（如后台探索的五份资料）按出现顺序编号，标签才分得开
    // 类别不同不算重名（工具请求与它的回执可以同名）
    const totals = new Map(), seen = new Map(), ordinals = new Map();
    const sameName = (section) => { const view = viewOf(section); return `${view.kind}\u0000${view.name}`; };
    for (const section of doc.sections) {
      const key = sameName(section);
      totals.set(key, (totals.get(key) || 0) + 1);
      seen.set(key, (seen.get(key) || 0) + 1);
      ordinals.set(section, seen.get(key));
    }
    const heading = (section) => {
      const key = sameName(section), name = viewOf(section).name;
      return totals.get(key) > 1 ? `${name} ${ordinals.get(section)}/${totals.get(key)}` : name;
    };
    let line = 0, matched = 0, matchedLines = 0;
    if (call) {
      const total = doc.sections.reduce((n, section) => n + (doc.texts.get(section.id)?.lineCount || 0), 0);
      const {sec, sheet} = shell(null, null);
      const row = node("div", null, "ci-line is-first is-head");
      const title = node("span", null, "ci-tx");
      title.textContent = readably
        ? `${count(total)} 行 · 行号按可读正文从上到下连续累计 · 点标签或加号展开一段`
        : "各段在输入中的字符位置，按消息顺序累计";
      row.append(node("span", readably ? "行" : "字符", "ci-no"), title);
      sheet.append(row);
      fragment.append(sec);
    }
    doc.sections.forEach((section, index) => {
      const view = viewOf(section), info = kindInfo(view.kind), text = doc.texts.get(section.id);
      const readable = !!text?.parts?.length;
      const heading_ = `第 ${index + 1} 段 · ${heading(section)}`;
      const label = lower(`${heading_} ${info.label} ${view.meta} ${view.plain}`);
      const start = line + 1;
      if (readable) line += text.lineCount;
      let rows = null, hits = null;
      if (readable && (doc.open.has(section.id) || q)) {
        rows = [];
        for (const part of text.parts) {
          part.text.split("\n").forEach((lineText, rowIndex) =>
            rows.push({role: rowIndex ? null : part.role, text: lineText, number: start + rows.length}));
        }
      }
      if (q && rows) hits = rows.filter(row => lower(row.text).includes(q));
      const labelHit = q ? label.includes(q) : false;
      if (q && !(hits?.length || labelHit)) return;
      const showHits = !!hits?.length;
      const open = !!rows && (showHits || doc.open.has(section.id));
      if (q) {
        matched += 1;
        matchedLines += hits?.length ?? 0;
      }

      const {sec, tagcell, sheet} = shell(section, view);
      sheet.id = `ci-sheet-${index}`;
      if (open) sec.classList.add("is-open");
      sec.setAttribute("aria-label", heading_);
      const toggleable = canRead(section, text);
      const tag = node(toggleable ? "button" : "div", null, `ci-tag ${info.cls}`);
      tag.title = `${toggleable ? (open ? "收起" : "展开") + "：" : ""}${heading_}`;
      tag.append(node("span", heading_, "ci-tag-name"), node("span", view.meta, "ci-tag-meta"));
      if (toggleable) {
        tag.type = "button";
        tag.setAttribute("aria-expanded", String(open));
        tag.setAttribute("aria-controls", sheet.id);
        tag.addEventListener("click", () => toggleSection(section));
      }
      tagcell.append(tag);

      const end = node("span", null, "ci-end");
      end.append(node("span", view.size, "ci-chars"));
      if (!readably || docGate(request)) {
        const hold = retention(section);
        if (hold) {
          const badge = node("span", hold.held ? "未授权" : hold.collected ? "未留存" : "未采集", "ci-hold");
          badge.title = hold.held ? "正文已留存，本次连接没有授予正文读取" : hold.reason;
          end.append(badge);
        }
      }
      if (showHits) end.append(node("span", `${count(hits.length)} 行`, "ci-chars"));
      if (toggleable) {
        const toggle = node("button", open ? "−" : "+", "ci-toggle");
        toggle.type = "button";
        toggle.setAttribute("aria-label", `${open ? "收起" : "展开"}：${heading_}`);
        toggle.setAttribute("aria-expanded", String(open));
        toggle.addEventListener("click", () => toggleSection(section));
        end.append(toggle);
      }

      if (!open) {
        // 收起的一段只占一行
        const row = node("div", null, "ci-line is-first is-collapsed");
        const ruler = !readably ? (section.offset == null ? "" : count(section.offset))
          : readable ? count(start) : "";
        const tx = node("span", null, "ci-tx");
        if (text?.missing) {
          tx.textContent = `【未留存正文：${text.missing}】`;
          tx.classList.add("is-missing");
        } else if (readable) {
          tx.textContent = preview(text);
        } else {
          tx.textContent = view.plain;
          tx.classList.add("is-plain");
        }
        row.append(node("span", ruler, "ci-no"), tx, end);
        sheet.append(row);
      } else {
        const shown = showHits ? hits : rows;
        for (const item of shown) {
          const row = node("div", null, "ci-line is-text" + (item === shown[0] ? " is-first" : ""));
          const tx = node("span", null, "ci-tx");
          if (item.role) {
            const chip = node("span", roleShort(item.role), "ci-role");
            chip.dataset.role = item.role;
            tx.append(chip);
          }
          fill(tx, item.text);
          row.append(node("span", count(item.number), "ci-no"), tx);
          if (item === shown[0]) row.append(end);
          sheet.append(row);
        }
        const notices = [];
        if (text.truncated) notices.push("【正文已截断】");
        if (text.missing) notices.push(`【有消息未留存正文：${text.missing}】`);
        for (const notice of notices) {
          const row = node("div", null, "ci-line is-notice");
          row.append(node("span", "", "ci-no"), node("span", notice, "ci-tx"));
          sheet.append(row);
        }
      }
      fragment.append(sec);
    });
    if (!call || !doc.sections.length) {
      const {sec, sheet} = shell(null, null);
      const row = node("div", null, "ci-line is-first is-collapsed");
      row.append(node("span", "", "ci-no"), node("span", call ? "（空输入）" : request ? "本轮还没有模型调用。" : "暂无上下文请求。", "ci-tx is-plain"));
      sheet.append(row);
      fragment.append(sec);
    }
    body.append(fragment);
    el("ci-search-count").textContent = q ? `匹配 ${count(matched)} 段${matchedLines ? ` · ${count(matchedLines)} 行` : ""}` : "";
    applyFocus();
    if (focusId) {
      const target = body.querySelector(`.ci-sec[data-id="${CSS.escape(focusId)}"] ${focusTag ? ".ci-tag" : ".ci-toggle"}`);
      if (target) target.focus({preventScroll: true});
    }
  }

  // ---- 请求条、调用页签、概况、组成、趋势、留痕 ----

  function selectRequest(request) {
    if (!request) return;
    state.requestId = request.request_id;
    state.callId = request.calls.at(-1)?.call_id ?? null;
    renderAll();
  }

  function renderRequestBar(requests) {
    const select = el("ci-request-select");
    const index = requests.findIndex(request => request.request_id === state.requestId);
    const options = requests.map((request, i) => new Option(
      `请求 ${i + 1} · ${time(request.first_event_at)}`,
      request.request_id));
    select.replaceChildren(...(options.length ? options : [new Option("暂无上下文请求", "")]));
    select.disabled = !options.length;
    if (index >= 0) select.value = state.requestId;
    el("ci-request-newer").disabled = index <= 0;
    el("ci-request-older").disabled = index < 0 || index >= requests.length - 1;
    el("ci-request-index").textContent = index < 0 ? "" : index === 0
      ? `最新 · 共 ${requests.length} 个请求` : `第 ${index + 1} 个 · 共 ${requests.length} 个请求`;
  }

  function renderCallTabs(request) {
    const bar = el("ci-callbar");
    bar.replaceChildren();
    const calls = request?.calls || [];
    bar.hidden = !calls.length;
    calls.forEach((call, index) => {
      const usage = usageOf(call.attempts);
      const tab = node("button", null, "ci-call" + (call.call_id === state.callId ? " active" : ""));
      tab.type = "button";
      tab.setAttribute("aria-pressed", String(call.call_id === state.callId));
      const size = usage.total == null ? `${count(call.messages?.total_chars)} 字`
        : usage.complete === usage.attempts ? `${count(usage.prompt ?? usage.total)} Token` : `已知 ${count(usage.total)} Token`;
      tab.append(node("span", String(index + 1), "ci-call-i"),
        node("span", labels.purpose(call.purpose) + (call.tool_round ? ` · 工具轮 ${call.tool_round}` : "")),
        node("span", size, "ci-call-size"));
      tab.addEventListener("click", event => {
        state.callId = call.call_id;
        renderAll();
        if (event.detail === 0) bar.querySelector(".ci-call.active")?.focus();
      });
      bar.append(tab);
    });
  }

  function renderFacts(request, call) {
    const box = el("ci-facts");
    const receipts = el("ci-receipt-facts");
    box.replaceChildren();
    receipts.replaceChildren();
    el("ci-receipts").hidden = true;
    if (!request) return;
    const fact = (k, v, s, target = box) => {
      const item = node("div", null, "ci-fact");
      item.append(node("div", k, "k"), node("div", v, "v"));
      if (s) item.append(node("div", s, "s"));
      target.append(item);
      return item;
    };
    const requestUsage = usageOf(request.calls.flatMap(item => item.attempts));
    fact("模型调用", `${request.calls.length} 次`, requestUsage.attempts ? `本轮合计 · ${usageTotal(requestUsage)}` : "");
    if (call) {
      const usage = usageOf(call.attempts);
      const details = usage.attempts ? `${usage.attempts} 次尝试 · 完整回执 ${usage.complete}/${usage.attempts}` : "暂无调用尝试";
      fact("当前调用消耗", usageTotal(usage), usage.total == null ? details
        : `输入 ${count(usage.prompt)} · 输出 ${count(usage.completion)} · ${details}`);
      if (call.attempts.length > 1) {
        fact("各次尝试", call.attempts.map((attempt, index) =>
          `第 ${index + 1} 次 ${labels.attempt(attempt.status)} · ${usageTotal(usageOf([attempt]))}`).join(" · "), null, receipts);
      }
    }
    const located = new Set((call?.bindings || []).map(binding => binding.block_seq)).size;
    fact("装配块", `${(request.blocks || []).length} 块`,
      `${count(located)} 块定位到当前调用 · 选择决策 ${(request.selections || []).length} 条`);
    const continued = (request.blocks || []).filter((b) => b.name === "source_continuation");
    if (continued.length) {
      fact("历史接续来源", `${continued.length} 段`, `共 ${count(continued.reduce((n, b) => n + (b.chars || 0), 0))} 字 · 随近期历史恢复`);
    }
    fact("状态", request.finished ? "已结束" : "进行中",
      request.assistant_turn_id ? "回复已保存" : (request.finished ? "没有已保存的回复" : ""));
    const format = window.AliceContextViewer.replySectionsSummary(request.reply_sections);
    if (format) {
      const reply = fact("回复三栏", request.reply_sections.status === "accepted" ? "格式通过"
        : request.reply_sections.status === "rejected" ? "格式未通过" : "未校验", format, receipts);
      if (state.canReadBody && request.reply_sections.cache_status === "stored") {
        const cached = node("button", "查看缓存注释", "ci-btn");
        cached.type = "button";
        cached.onclick = () => window.AliceContextViewer.openReplyCache({
          requestId: request.request_id, scope: window.ContextInspectorClient.getScope()
        });
        reply.append(cached);
      }
    }
    el("ci-receipts").hidden = !receipts.childElementCount;
  }

  function renderComposition() {
    const body = el("ci-composition");
    state.hovered = null;
    body.replaceChildren();
    const {sections, call} = state.doc;
    if (!call) { body.append(node("p", "先选择一次调用。", "ci-hint")); return; }
    const total = bodyChars(sections);
    if (!total) { body.append(node("p", "（空输入）", "ci-hint")); return; }
    const band = node("div", null, "ci-band");
    const totals = new Map();
    for (const [index, section] of sections.entries()) {
      if (!section.chars || section.type === "tool_call") continue;
      const view = viewOf(section);
      totals.set(view.kind, (totals.get(view.kind) || 0) + section.chars);
      const segment = node("button", null, `ci-seg ${kindInfo(view.kind).cls}`);
      segment.type = "button";
      segment.style.width = `${share(section.chars, total)}%`;
      segment.title = `第 ${index + 1} 段 · ${view.name} · ${count(section.chars)} 字`;
      segment.setAttribute("aria-label", `跳到：${segment.title}`);
      segment.addEventListener("click", () => jumpTo(section.id));
      band.append(segment);
    }
    const headline = node("div", null, "ci-composition-total");
    headline.append(node("strong", count(total)), node("span", `字正文 · ${count(call.messages?.count)} 条消息`));
    body.append(headline, band);
    const recorded = call.messages?.total_chars;
    if (recorded != null && total + (sections.absorbed || 0) !== recorded) {
      body.append(node("p", `原始记录合计 ${count(recorded)} 字；部分消息缺少可归类的记录。`, "ci-hint"));
    }
    const legend = node("div", null, "ci-legend");
    for (const kind of KINDS) {
      const amount = totals.get(kind.key);
      if (!amount) continue;
      const row = node("button", null, "ci-key");
      row.type = "button";
      row.dataset.kind = kind.key;
      row.append(node("span", null, `ci-swatch ${kind.cls}`), node("span", kind.label),
        node("span", `${count(amount)} 字 · ${percent(amount, total)}`, "ci-number"));
      row.addEventListener("mouseenter", () => { state.hovered = kind.key; applyFocus(); });
      row.addEventListener("mouseleave", () => { state.hovered = null; applyFocus(); });
      row.addEventListener("click", () => { state.pinned = state.pinned === kind.key ? null : kind.key; applyFocus(); });
      legend.append(row);
    }
    body.append(legend);
  }

  function renderTrend(request) {
    const body = el("ci-trend");
    body.replaceChildren();
    if (!request) { body.append(node("p", "先选择请求。", "ci-hint")); return; }
    const byRequest = state.trendScope === "requests";
    const points = byRequest
      ? state.requests.filter(item => item.calls.length).slice().reverse().map(item =>
        ({request:item, call:item.calls.at(-1), attempts:item.calls.flatMap(c => c.attempts)}))
      : request.calls.map(call => ({request, call, attempts:call.attempts}));
    if (!points.length) { body.append(node("p", "还没有模型调用。", "ci-hint")); return; }
    const usageMode = state.mode === "usage", deltaMode = state.mode === "delta";
    const totalsOf = ({request:entry, call}) => {
      const totals = {};
      let total = 0;
      for (const section of outline(entry, call)) {
        if (!section.chars || section.type === "tool_call") continue;
        const kind = viewOf(section).kind;
        totals[kind] = (totals[kind] || 0) + section.chars;
        total += section.chars;
      }
      return {totals, total};
    };
    const stats = usageMode ? points.map(point => usageOf(point.attempts)) : points.map(totalsOf);
    const deltas = deltaMode ? stats.map(({totals}, index) =>
      index === 0 ? [] : KINDS.map(({key}) => (totals[key] ?? 0) - (stats[index - 1].totals[key] ?? 0))) : [];
    const scale = Math.max(1, ...(deltaMode
      ? deltas.flatMap(parts => [1, -1].map(sign =>
        parts.reduce((sum, size) => sum + Math.max(0, sign * size), 0)))
      : stats.map(item => item.total ?? 0)));
    const chart = node("div", null, "ci-chart" + (byRequest ? " ci-requests-chart" : ""));
    const inspection = node("p", null, "ci-trend-selection");
    inspection.setAttribute("role", "status");
    let selectedLabel = "";
    points.forEach(({request:entry, call}, index) => {
      const item = stats[index];
      const selected = byRequest ? entry.request_id === state.requestId : call.call_id === state.callId;
      const wrap = node("button", null, "ci-colwrap" + (selected ? " active" : ""));
      wrap.type = "button";
      wrap.setAttribute("aria-pressed", String(selected));
      const col = node("div", null, "ci-col" + (deltaMode ? " ci-col-delta" : ""));
      const label = node("div", null, "lbl");
      const requestNumber = byRequest ? state.requests.indexOf(entry) + 1 : 0;
      const pointLabel = byRequest ? `请求 ${requestNumber} · ${time(entry.first_event_at)}`
        : `调用 ${index + 1} · ${labels.purpose(call.purpose)}`;
      label.append(node("span", byRequest ? String(requestNumber) : `${index + 1} · ${labels.purpose(call.purpose)}`));
      if (usageMode) {
        if (item.total != null && item.complete !== item.attempts) col.classList.add("ci-usage-partial");
        for (const [type, css] of [["prompt", "ci-usage-input"], ["completion", "ci-usage-output"]]) {
          if (!item[type]) continue;
          const segment = node("span", null, css);
          segment.style.height = `${share(item[type], scale)}%`;
          col.append(segment);
        }
        if (!item.total) col.append(node("span", null, item.total == null ? "ci-usage-unknown" : "ci-usage-zero"));
        wrap.title = item.total == null ? "用量未知"
          : `${usageTotal(item)} · 输入 ${count(item.prompt)} · 输出 ${count(item.completion)}`;
      } else {
        const added = deltaMode ? node("div", null, "ci-delta-added") : col;
        const removed = deltaMode ? node("div", null, "ci-delta-removed") : null;
        if (removed) col.append(added, removed);
        for (let rank = KINDS.length - 1; rank >= 0; rank--) {
          const kind = KINDS[rank];
          const value = deltaMode ? deltas[index][rank] : item.totals[kind.key];
          if (!value) continue;
          const segment = node("span", null, `ci-seg ${kind.cls}${value < 0 ? " k-neg" : ""}`);
          segment.style.height = `${share(Math.abs(value), scale)}%`;
          segment.title = deltaMode ? `${kind.label} 较上一次 ${value < 0 ? "−" : "+"}${count(Math.abs(value))} 字`
            : `${kind.label} ${count(value)} 字`;
          (value < 0 ? removed : added).append(segment);
        }
        wrap.title = `${count(item.total)} 字正文`;
        if (deltaMode && !index) wrap.title += " · 无前一柱";
        else if (deltaMode) {
          const change = item.total - stats[index - 1].total;
          const addedChars = deltas[index].reduce((sum, size) => sum + Math.max(0, size), 0);
          const removedChars = addedChars - change;
          wrap.title += ` · 增加 ${count(addedChars)} 字 · 减少 ${count(removedChars)} 字`;
        }
      }
      const description = `${pointLabel} · ${wrap.title}`;
      wrap.setAttribute("aria-label", description);
      if (selected) selectedLabel = description;
      wrap.addEventListener("mouseenter", () => { inspection.textContent = description; });
      wrap.addEventListener("mouseleave", () => { inspection.textContent = selectedLabel; });
      wrap.addEventListener("focus", () => { inspection.textContent = description; });
      wrap.addEventListener("blur", () => { inspection.textContent = selectedLabel; });
      wrap.append(col, label);
      wrap.addEventListener("click", event => {
        state.callId = call.call_id;
        state.requestId = entry.request_id;
        renderAll();
        if (event.detail === 0) el("ci-trend").querySelector(".ci-colwrap.active")?.focus();
      });
      chart.append(wrap);
    });
    inspection.textContent = selectedLabel;
    body.append(chart, inspection);
    if (usageMode) {
      const legend = node("div", null, "ci-usage-legend");
      const keys = [["ci-usage-input", "输入"], ["ci-usage-output", "输出"]];
      if (stats.some(item => item.total == null)) keys.push(["ci-usage-unknown", "用量未知"]);
      if (stats.some(item => item.total != null && item.complete !== item.attempts)) keys.push(["ci-usage-partial", "部分回执"]);
      for (const [css, text] of keys) {
        const entry = node("span");
        entry.append(node("span", null, `ci-swatch ${css}`), node("span", text));
        legend.append(entry);
      }
      body.append(legend);
    } else {
      const basis = byRequest ? "按每个请求的最后一次调用统计正文。" : "";
      if (deltaMode || basis) body.append(node("p", basis + (deltaMode ? "相对前一柱，上方是增长，下方是减少。" : ""), "ci-hint"));
    }
  }

  function renderBrowser(request, call) {
    const body = el("ci-browser"), meta = el("ci-browser-meta");
    body.replaceChildren();
    if (!request) { if (meta) meta.textContent = "选择请求"; body.append(node("p", "选择一次请求。", "ci-hint")); return; }
    if (meta) meta.textContent = `${(request.blocks || []).length} 块 · ${(request.selections || []).length} 条决策`;
    const tree = node("div", null, "ci-tree");
    const selectedSources = new Set(((call && call.bindings) || []).map((b) => b.block_seq));
    const byKind = new Map();
    for (const block of request.blocks || []) {
      const kind = labels.kind(block.kind, block.name);
      if (!byKind.has(kind)) byKind.set(kind, []);
      byKind.get(kind).push(block);
    }
    for (const [kind, items] of byKind) {
      const group = document.createElement("details");
      if (call) group.open = items.some((b) => selectedSources.has(b.seq));
      const inCall = items.filter((b) => selectedSources.has(b.seq)).length;
      const summary = node("summary", null);
      summary.append(node("span", `${kindInfo(kind).label} `),
        node("span", `· ${items.length} 块${call ? ` · ${inCall} 块在本次调用` : ""}`, "cnt"));
      group.append(summary);
      for (const block of items) {
        const included = selectedSources.has(block.seq);
        const row = node("p", null, "ci-hint");
        const name = labels.block(block.kind, block.name);
        const target = call && state.doc.sections.find(section => section.blockSeq === block.seq
          || section.members?.some(member => member.blockSeq === block.seq));
        if (target) {
          // 已定位到当前调用的块：点名称跳到稿面对应的一段
          const link = node("button", `第 ${state.doc.sections.indexOf(target) + 1} 段 · ${name}`, "ci-ref");
          link.type = "button";
          link.addEventListener("click", () => jumpTo(target.id));
          row.append(link);
        } else row.append(document.createTextNode(name));
        row.append(document.createTextNode(` · ${count(block.chars)} 字 · ${call ? (included ? "已定位到本次调用" : "在本次调用中未定位") : "待选择调用"}`));
        group.append(row);
      }
      tree.append(group);
    }
    const selections = request.selections || [];
    if (selections.length) {
      const sel = document.createElement("details");
      const selSummary = node("summary", null);
      selSummary.append(node("span", `选择决策 `), node("span", `· ${selections.length} 条`, "cnt"));
      sel.append(selSummary);
      for (const [index, item] of selections.slice(0, 60).entries()) {
        sel.append(node("p", `${index + 1}. ${labels.selection(item.source_id)} · ${item.included ? "入选" : "未入选"} · ${labels.reason(item.reason)}`, "ci-hint"));
      }
      if (selections.length > 60) sel.append(node("p", `显示前 60 条，共 ${selections.length} 条。`, "ci-hint"));
      tree.append(sel);
    }
    if (request.gaps && request.gaps.length) {
      tree.append(node("p", `观测缺口 ${request.gaps.length} 条；缺口处证据缺失，不伪造位置。`, "ci-hint"));
    }
    if (state.notice) tree.append(node("p", `记录范围：${state.notice}`, "ci-hint"));
    body.append(tree);
  }

  function renderAll() {
    const requests = state.requests;
    const request = requests.find((r) => r.request_id === state.requestId) || null;
    const call = (request ? request.calls : []).find((c) => c.call_id === state.callId) || null;
    renderRequestBar(requests);
    renderCallTabs(request);
    refreshDocument(request, call);
    renderFacts(request, call);
    renderComposition();
    renderTrend(request);
    renderBrowser(request, call);
  }

  // ---- 轮询与正文资格 ----

  let lastSignature = "", refresh = null;
  async function tick() {
    if (refresh || document.hidden) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), BODY_CHECK_MS);
    refresh = controller;
    try {
      const info = await window.ContextInspectorClient.get("status", {}, controller.signal);
      if (info.can_read_body !== true && state.canReadBody) withholdBodies();
      const data = await window.ContextInspectorClient.get("requests", {}, controller.signal);
      if (controller.signal.aborted || document.hidden) return;
      state.canReadBody = info.can_read_body === true;
      state.fullCall = info.full_call !== false;
      state.capture = info.capture || {};
      state.notice = data.notice || "";
      const quota = info.quota;
      const label = value => value == null ? "未知" : value ? "开" : "关";
      el("ci-access-label").textContent = state.canReadBody ? "含正文" : "仅元数据";
      status(`采集：元数据 ${label(state.capture.metadata)} · 正文 ${label(state.capture.body)}`
        + ` · 读取：${state.canReadBody ? "含正文" : "仅元数据"}`
        + (quota ? ` · 正文库 ${(quota.body_dir_bytes / 1048576).toFixed(1)} / ${(quota.limit_bytes / 1048576).toFixed(0)} MiB`
          + (Number.isFinite(quota.retention_days) ? ` · 保留 ${quota.retention_days} 天` : "") : "")
        + (quota?.requests ? ` · 滚动留存 ${quota.requests.used ?? "?"}/${quota.requests.limit} 个请求` : "")
        + (state.canReadBody && !state.fullCall ? " · 完整上下文需要新版 Alice" : ""));
      const previousRequestId = state.requestId;
      state.requests = data.requests || [];
      const selected = state.requests.find(item => item.request_id === state.requestId) || state.requests[0];
      state.requestId = selected?.request_id ?? null;
      if (!selected?.calls.some(call => call.call_id === state.callId))
        state.callId = selected?.calls.at(-1)?.call_id ?? null;
      const signature = JSON.stringify([state.canReadBody, state.fullCall, data.scope, state.notice,
        state.requests.map(r => [r.request_id, r.event_count, r.finished, r.calls.length, r.body_access_reason,
          r.calls.map(c => [c.call_id, c.messages_hash, c.messages?.count, c.attempts.length])])]);
      if (signature !== lastSignature) {
        lastSignature = signature;
        if (!state.canReadBody || state.requestId !== previousRequestId || selected?.body_access_reason) {
          window.AliceContextViewer.close();
        }
        renderAll();
      }
    } catch (error) {
      withholdBodies();
      el("ci-access-label").textContent = "读取受限";
      el("ci-access-label").parentElement.open = true;
      if (!document.hidden) status(error.name === "AbortError" ? "资格核对超时，已收起正文。" : error.message, "warn");
    } finally {
      clearTimeout(timeout);
      refresh = null;
    }
  }

  function withholdBodies() {
    const wasReadable = state.canReadBody;
    state.canReadBody = false;
    lastSignature = "";
    abortReads(state.doc);
    state.doc = freshDoc();
    window.AliceContextViewer.close();
    if (wasReadable) renderAll();
  }

  // ---- 事件 ----

  const modeButtons = document.querySelectorAll("[data-trend-mode]");
  for (const button of modeButtons) {
    button.addEventListener("click", () => {
      state.mode = button.dataset.trendMode;
      for (const option of modeButtons) {
        option.classList.toggle("active", option === button);
        option.setAttribute("aria-pressed", String(option === button));
      }
      renderTrend(state.requests.find(request => request.request_id === state.requestId) || null);
    });
  }

  for (const button of document.querySelectorAll("[data-trend-scope]")) {
    button.addEventListener("click", () => {
      state.trendScope = button.dataset.trendScope;
      for (const scope of document.querySelectorAll("[data-trend-scope]")) {
        const active = scope === button;
        scope.classList.toggle("active", active);
        scope.setAttribute("aria-pressed", String(active));
      }
      renderTrend(state.requests.find(request => request.request_id === state.requestId));
    });
  }
  el("ci-request-select").addEventListener("change", event => {
    selectRequest(state.requests.find(request => request.request_id === event.target.value));
  });
  for (const [id, step] of [["ci-request-newer", -1], ["ci-request-older", 1]]) {
    el(id).addEventListener("click", () => {
      const index = state.requests.findIndex(request => request.request_id === state.requestId);
      selectRequest(state.requests[index + step]);
      if (el(id).disabled) el("ci-request-select").focus({preventScroll:true});
    });
  }
  el("ci-refresh").addEventListener("click", () => {
    // 正文读取失败时，点刷新先把这一份重新读一遍
    if (state.doc.error) {
      state.doc.error = "";
      refreshDocument(state.doc.request, state.doc.call);
    }
    tick();
  });
  el("ci-expand").addEventListener("click", () => {
    for (const section of state.doc.sections) {
      if (canRead(section, state.doc.texts.get(section.id))) state.doc.open.add(section.id);
    }
    drawDocument();
  });
  el("ci-collapse").addEventListener("click", () => {
    state.doc.open.clear();
    drawDocument();
  });
  el("ci-search").addEventListener("input", event => {
    state.query = event.target.value;
    drawDocument();
  });
  el("ci-copy").addEventListener("click", async () => {
    const doc = state.doc, data = doc.payload;
    if (!data) return;
    const sections = doc.sections.map((section, index) => {
      const view = viewOf(section);
      const body = doc.texts.get(section.id);
      return [`第 ${index + 1} 段 · ${view.name}（${view.meta}）`,
        ...(body?.parts || []).map(part => part.role ? `${roleShort(part.role)}\n${part.text}` : part.text),
        body?.missing || (!body?.parts?.length ? view.plain || "正文未留存" : ""),
        body?.truncated ? "正文仅留存开头" : ""].filter(Boolean).join("\n");
    });
    const text = [data.complete ? "" : "【上下文仅部分留存】", ...sections].filter(Boolean).join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      if (state.doc !== doc) return;
      doc.copiedAt = Date.now();
      drawDocument();                     // 顺带清掉上一次「复制未成功」的提示
      setTimeout(() => { if (state.doc === doc) drawDocument(); }, 1700);
    } catch (_) {
      if (state.doc === doc) {
        el("ci-doc-note").textContent = "复制未成功，可在正文中选择文本复制。";
        el("ci-doc-note").classList.add("warn");
      }
    }
  });
  // 吸顶总览行换行时高度会变：量出来给吸附的标签当偏移
  const measureHead = () => document.documentElement.style.setProperty("--ci-head-h",
    `${Math.ceil(el("ci-doc-head").getBoundingClientRect().height)}px`);
  if ("ResizeObserver" in window) new ResizeObserver(measureHead).observe(el("ci-doc-head"));
  window.addEventListener("resize", measureHead);

  window.addEventListener("alice-observer-scope-changed", () => {
    withholdBodies();
    state.requests = [];
    state.requestId = state.callId = null;
    lastSignature = "";
    renderAll();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      refresh?.abort();
      withholdBodies();
    } else tick();
  });
  const timer = setInterval(tick, BODY_CHECK_MS);
  window.addEventListener("pagehide", event => {
    if (!event.persisted) clearInterval(timer);
    refresh?.abort();
    withholdBodies();
  });
  measureHead();
  tick();
})();
