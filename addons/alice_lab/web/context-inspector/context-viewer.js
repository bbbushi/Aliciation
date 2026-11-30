"use strict";
/* Readable labels shared by the call overview and the full input viewer. */
(() => {
  const label = (dict, key, fallback) => Object.hasOwn(dict, key) ? dict[key] : fallback;
  const purposes = {
    main: "主对话", main_stream: "主对话 · 流式", main_fallback: "主对话 · 回退",
    recap_generate: "生成历史前情", recap_review: "核对历史前情", rewrite_review: "检查改写结果",
    recap_reply_review: "检查前情回复", annotation_review: "复读回复注释", autonomous_explore: "后台探索"
  };
  const attempts = { entered: "已开始调用", ok: "收到响应", error: "调用失败",
    cancelled: "已取消", stream_interrupted: "流式响应中断" };
  const roles = { system: "系统消息", developer: "应用提示", user: "用户角色消息", assistant: "Alice 消息", tool: "工具回执" };
  const tools = {
    reply_detail: "读取回复注释", recall: "查本机记忆", remember: "保存记忆", discovery_search: "联网搜索",
    memory_search: "搜索记忆目录", memory_load: "读取记忆", history_search: "搜索旧对话", history_load: "读取旧对话",
    context_keep: "保留跨轮记忆", context_release: "移出跨轮记忆", persona_load: "读取人格场景材料",
    dispatch_worker: "派出协作任务", worker_task_status: "查询协作进度", worker_task_read: "读取协作回复",
    send_worker_message: "追问协作任务", cancel_worker_task: "停止协作任务", recall_sources: "查阅既有见闻与观点",
    observe_interest: "记录兴趣线索", reuse_observation: "复用已有见闻", learn_from_sources: "保存见闻",
    reflect_on_sources: "记录或修订观点", condense_observation: "浓缩见闻",
    thought_search: "搜索疑问与思辨", thought_load: "读取疑问或思辨", thought_record: "收纳疑问",
    thought_update: "更新疑问进展", thought_resolve: "提交阶段结论",
    contact_propose: "准备交流邀请", contact_availability: "记录用户是否方便",
    contact_reply: "处理用户对邀请的回应", contact_plan: "安排主动交流",
    activity_browse: "浏览探索资料", activity_plan: "确认探索选题", activity_finish: "提交探索结果"
  };
  const tool = (name, fallback = "其他工具") => label(tools, name, fallback);
  const blocks = {
    "prefix:constitution:1": "身份与存在事实", "prefix:constitution:2": "工具使用约束",
    "prefix:constitution:3": "互动与表达", "prefix:constitution:4": "记忆使用约定", "prefix:constitution:5": "权限说明",
    "prefix:minimal_constitution": "基础宪法", "prefix:capability_current": "本轮运行状态",
    "prefix:conversation_mode": "本轮对话模式",
    "prefix:source_dependency": "来源材料的使用范围",
    "constitution+persona+memory-area": "宪法、人格与记忆（旧版合并记录）",
    persona: "本轮注入的人格材料", persona_registry: "人格场景目录", expression_anchor: "表达习惯提醒",
    "memory-area": "已载入记忆与目录", ordinary_memory_catalogue: "本机记忆目录",
    thought_state_and_index: "思想运行状态与目录", user_introduction: "用户自述",
    source_packets: "本轮共享的来源材料", source_continuation: "随旧对话恢复的来源目录",
    scoped_stances: "本轮可用的见闻与观点", current_compact_state_status: "压缩对话的接续说明",
    compact_state: "较早对话的压缩摘要", current_request_recap_status: "历史前情的装配说明",
    current_request_recap: "历史前情摘要", capability_registry: "可用能力目录",
    explicit_capability_request: "用户指定的能力请求", request_capability: "本轮能力说明",
    closing_rule: "本轮交付提示", current_user: "用户本轮消息",
    autonomous_material: "后台探索资料（旧版记录）", autonomous_prefix: "后台探索的宪法与人格",
    autonomous_guidance: "本次探索的目标与规则", autonomous_state: "探索状态与候选材料",
    autonomous_memory_policy: "本次探索的记忆读取说明", autonomous_contact_index: "主动交流状态",
    autonomous_checkpoint: "上次探索的行动与回执"
  };
  const kinds = ["constitution", "persona", "stable", "index", "background", "history", "tool_result", "assistant", "user_new", "other"];
  function block(kind, name) {
    if (kind === "tool_result") return tool(name);
    if (kind === "history") return label({ user: "用户历史消息", assistant: "Alice 历史回复" }, name, "历史消息");
    if (name === "material") return kind === "index" ? "本机记忆目录" : "背景材料（旧版未细分）";
    return label(blocks, name, name?.startsWith("prefix:constitution:") ? "宪法条目" : "其他装配材料");
  }
  function kind(value, name) {
    if (name?.startsWith("prefix:constitution:") || name === "prefix:minimal_constitution") return "constitution";
    if (["persona", "persona_registry", "expression_anchor"].includes(name)) return "persona";
    if (name === "memory-area") return "index";
    return kinds.includes(value) ? value : "other";
  }
  const reasons = {
    none: "当轮未采集", historical_not_captured: "历史记录未采集正文", capture_disabled: "当轮正文采集已关闭",
    rolling_window_evicted: "已移出最近 10 个请求的留存窗口", retention_expired: "已超过留存期",
    body_budget_exceeded: "正文库容量不足", too_large: "超过单条采集上限", write_failed: "正文写入失败",
    capture_index_unavailable: "正文留存索引不可用", not_retained: "正文未留存或已清理",
    source_unavailable: "原资料已失效或无法核对", view_budget_exceeded: "超过本次查看容量",
    snapshot_unreadable: "快照无法解析", hash_mismatch: "正文与记录摘要不一致",
    body_unserializable: "正文格式未能记录", hash_unavailable: "无法确认正文标识",
    binding_required: "缺少正文的所属请求", request_unknown: "请求已离开观测窗口",
    hash_not_in_request: "正文不属于所选请求",
    complete_window: "保留在近期对话窗口", message_limit: "超过近期消息条数", orphan_prefix: "找不到对应的用户消息",
    token_budget: "超出历史对话预算", compact_boundary: "已由压缩摘要覆盖",
    qualified_continuation: "来源仍可用于当前续问", source_not_current_followup: "当前话题未接续该来源",
    source_dependency_limit: "超出本轮来源额度"
  };
  function selection(value) {
    const match = /^(history|source_history):(\d+)$/.exec(value ?? "");
    return match ? (match[1] === "history" ? "历史对话" : "来源关联对话") : "装配候选";
  }
  const parameters = {
    model: "模型", temperature: "生成温度", top_p: "候选词累计概率", max_tokens: "输出上限",
    stop: "停止词", seed: "随机种子", stream: "流式返回", stream_options: "流式选项",
    include_usage: "返回用量", response_format: "回复格式", tool_choice: "工具选择方式",
    extra_body: "供应商附加设置", presence_penalty: "新话题倾向", frequency_penalty: "频率惩罚",
    thinking: "思考模式", reasoning_effort: "思考强度", type: "类型", function: "指定工具", name: "名称"
  };
  const parameterValues = { text: "普通文本", json_object: "JSON 对象", json_schema: "结构化输出",
    none: "不调用", auto: "自动选择", required: "必须调用", enabled: "开启", disabled: "关闭",
    low: "低", medium: "中", high: "高", max: "最高", function: "指定工具" };
  const argumentNames = {
    query: "查询词", ref: "资料引用", refs: "资料引用", id: "编号", turn_id: "对话轮次",
    scene: "场景", scene_id: "场景编号", title: "标题", content: "内容", reason: "理由",
    topic: "话题", task: "任务", message: "消息", name: "名称", limit: "数量上限",
    section: "所读栏位", user_quote: "用户原话", source: "来源", platform: "平台", question: "疑问",
    summary: "摘要", status: "状态", value: "取值"
  };
  const argument = (key, index) => label(argumentNames, key, `输入项 ${index + 1}`);
  const parameterLabel = (key, index) => label(parameters, key, `其他设置 ${index + 1}`);
  const materialNames = {
    ...argumentNames, created_at: "记录时间", title: "标题", text: "正文", answer: "正文",
    conversation_mode: "对话模式", memory_mode: "记忆读取方式", channel: "交流渠道",
    assistant: "Alice", user: "用户", role: "消息角色", type: "类型", kind: "类别",
    coverage: "覆盖范围", reading_policy: "读取方式", retained: "是否留存",
    source_url: "来源链接", url: "链接", items: "条目", sources: "来源", messages: "消息",
    count: "数量", loaded: "已载入材料", detail_state: "正文状态", error: "失败说明",
    code: "结果", warning: "提醒", not_loaded: "待载入", results: "查询结果",
    persona_index_available: "可按需查阅人格材料", initial_source_count: "本轮新增来源数",
    continued_source_count: "续接来源数", worker_ref_count: "协作资料数",
    packet_id: "来源引用", packet_ids: "来源引用", created: "记录时间",
    expires_at: "有效期限", fetched_at: "获取时间", latest: "最新记录",
    turn: "对话轮次", turns: "涉及的对话轮次", platform: "平台", provenance: "出处",
    provenance_status: "出处状态", evidence: "依据", result: "结果", reason: "原因",
    available: "可用", not_exposed: "本轮未开放的能力", version: "版本", command: "能力",
    covered_turns: "已覆盖的对话轮数", task_process: "过程", reflection: "反省", tool_calls: "工具请求"
  };
  const materialValues = {
    direct:"直接读取", indexed:"按目录读取", daily:"日常对话", work:"工作模式",
    loaded:"已载入", not_loaded:"尚未载入",
    prior_unverified:"来源未经核实", unavailable:"无法读取", unknown_ref:"未找到该引用",
    kept:"已保留", released:"已移出", not_kept:"在工作集中未找到", ok:"成功", error:"失败",
    rejected:"已拒绝", skipped:"已跳过", completed:"已完成", none:"无", unknown:"未知",
    ...parameterValues
  };
  const referenceKey = /(?:^|_)(?:id|ids|ref|refs)$/;
  const internalKey = /(?:^|_)(?:hash|sha256|nonce|token)$|^session_epoch$/;
  const stateKey = /(?:^|_)(?:status|state|mode|kind|type|code|reason)$/;
  const proseKey = /(?:^|_)(?:title|text|content|summary|question|description|message|quote|note|query|url|model|name)$/;

  function scalar(value, key) {
    if (value == null || value === "") return "未记录";
    if (typeof value === "boolean") return value ? "是" : "否";
    if (key === "role") return label(roles, value, "其他角色");
    if (key === "command" || key === "tool" || key === "tools" || key === "commands") return tool(value);
    if (key === "available" && typeof value === "string") return tool(value);
    if (stateKey.test(key)) {
      const known = label(materialValues, value, null) || label(reasons, value, null);
      if (known) return known;
      if (typeof value !== "string" || /^[\w.-]+$/.test(value)) return "其他取值";
    }
    if (typeof value === "string" && !proseKey.test(key)
        && (/^[0-9a-f]{24,}$/i.test(value) || /^[\w-]+:\d+$/.test(value))) return "记录引用";
    return String(value);
  }

  function numbered(value, options = {}) {
    const name = options.name || ((key, i) => label(materialNames, key, `附加信息 ${i + 1}`));
    const render = options.value || scalar;
    const references = options.references || new Map();
    const lines = [];
    function visit(item, key, path, prefix) {
      const indent = "  ".repeat(Math.max(0, path.length - 1));
      const lead = prefix ? `${indent}${path.join(".")} ${prefix}` : "";
      if (internalKey.test(key)) return;
      if (referenceKey.test(key)) {
        const records = (Array.isArray(item) ? item : [item]).filter(value =>
          typeof value === "number" || typeof value === "string" && value !== "");
        const group = key.replace(/s$/, "");
        const display = records.map(value => {
          const identity = `${group}:${value}`;
          if (!references.has(identity)) references.set(identity, references.size + 1);
          return `记录 ${references.get(identity)}`;
        });
        lines.push(`${lead} · ${display.join("、") || "无关联记录"}`);
        return;
      }
      if (!item || typeof item !== "object") {
        const text = String(render(item, key));
        lines.push(lead ? `${lead} · ${text.replaceAll("\n", "\n" + indent + "  ")}` : text);
        return;
      }
      const pairs = Object.entries(item).filter(([child]) => !internalKey.test(child));
      if (path.length >= 12 && pairs.length) {
        lines.push(`${lead} · ${pairs.length} 项更深的明细`);
        return;
      }
      if (lead) lines.push(`${lead} · ${pairs.length} 项`);
      if (!pairs.length && !lead) lines.push("没有条目");
      for (const [i, [child, detail]] of pairs.entries()) {
        const array = Array.isArray(item);
        visit(detail, array ? key : child, [...path, i + 1], array ? "条目" : name(child, i));
      }
    }
    visit(value, "", [], "");
    return lines.join("\n");
  }

  // Structured fragments may be preceded by a brief description in the input.
  function material(text, options) {
    if (typeof text !== "string") return numbered(text, options);
    const starters = /(?:^|[：:])[ \t]*([\[{])/gm;
    let cursor = 0, rendered = "";
    for (let match; (match = starters.exec(text));) {
      const start = starters.lastIndex - 1;
      let depth = 0, quoted = false, escaped = false, end = start;
      for (; end < text.length; end++) {
        const char = text[end];
        if (quoted) {
          if (escaped) escaped = false;
          else if (char === "\\") escaped = true;
          else if (char === '"') quoted = false;
        } else if (char === '"') quoted = true;
        else if (char === "{" || char === "[") depth++;
        else if ((char === "}" || char === "]") && --depth === 0) break;
      }
      if (end === text.length) break;
      try {
        const value = JSON.parse(text.slice(start, end + 1));
        const preceding = text.slice(cursor, start);
        const suffix = text[end + 1];
        rendered += preceding;
        if (rendered && !rendered.endsWith("\n")) rendered += "\n";
        rendered += numbered(value, options);
        if (suffix && suffix !== "\n") rendered += "\n";
        cursor = end + 1;
        starters.lastIndex = cursor;
      } catch (_) { /* The brackets are part of the surrounding prose. */ }
    }
    return rendered + text.slice(cursor);
  }
  function parameterValue(value, key) {
    if (Array.isArray(value)) return value.map(item => parameterValue(item, key)).join("、") || "空列表";
    if (value !== null && typeof value === "object") {
      return Object.entries(value).map(([name, item], i) =>
        `${parameterLabel(name, i)}：${parameterValue(item, name === "name" && key === "function" ? "tool" : name)}`).join(" · ") || "空";
    }
    if (key === "tool") return tool(value);
    if (typeof value === "boolean") return value ? "开启" : "关闭";
    if (["tool_choice", "type", "reasoning_effort"].includes(key)) return label(parameterValues, value, "其他取值");
    return value == null ? "未设置" : String(value) + (key === "max_tokens" ? " Token" : "");
  }
  function parameterLines(snapshot) {
    const rows = Object.entries(snapshot?.covered || {}).map(([key, value], i) =>
      `${i + 1}. ${parameterLabel(key, i)} · ${parameterValue(value, key)}`);
    if (snapshot?.uncovered?.length) rows.push(`${snapshot.uncovered.length} 项附加参数未留存取值`);
    return rows;
  }
  window.ContextLabels = {
    purpose: value => label(purposes, value, "其他模型调用"),
    attempt: value => label(attempts, value, value ? "调用状态未识别" : "暂无调用尝试"),
    role: value => label(roles, value, "未识别的消息角色"),
    tool, block, kind, selection, parameterLines, argument, numbered, material, scalar,
    reason: value => label(reasons, value, value ? "原因未识别" : "原因未记录")
  };
})();

/* 上下文观测页的共用部分：回复格式摘要与本轮缓存注释窗。
   完整输入的通读已并入观测页的稿面（inspector.js），不再有独立的通读窗。 */
"use strict";
(() => {
  let current = null;
  const node = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };

  function replySectionsSummary(audit) {
    if (!audit) return "";
    const reasons = {
      output_empty: "没有收到正文", output_wrong_type: "正文类型错误",
      output_too_large: "正文超过校验上限", output_invalid_unicode: "正文编码无效",
      markdown_fence: "返回了 Markdown 代码块", not_json: "返回内容不是 JSON 对象",
      json_syntax: "JSON 语法错误", duplicate_key: "JSON 有重复字段",
      json_value_limit: "JSON 超出解析限制", root_not_object: "JSON 顶层不是对象",
      field_mismatch: "三栏字段不匹配", answer_empty: "正面回答为空",
      answer_wrong_type: "正面回答不是文本", answer_too_large: "正面回答超长",
      answer_invalid_unicode: "正面回答编码无效"
    };
    const stages = {answer: "已交付正文", format_fallback: "已发出格式失败提示", other: "已交付其他回复"};
    const parts = [audit.status === "accepted" ? "格式通过" : audit.status === "rejected"
      ? reasons[audit.reason] || "格式校验失败" : "本轮未进入格式校验"];
    if (audit.format === "plain_text") parts.push("普通正文");
    if (audit.format === "marked_text") parts.push("检测到旁栏标记");
    if (audit.format === "annotated_text") {
      parts.push(`注释 过程 ${audit.process_comments ?? 0} 条、反省 ${audit.reflection_comments ?? 0} 条`);
      if (audit.empty_markers) parts.push(`已略去 ${audit.empty_markers} 个空标记`);
      const cache = {stored: "注释已入缓存", too_large: "注释超出单条缓存上限",
        ineligible: "本轮注释不满足缓存条件", unavailable: "本轮注释未能写入缓存"};
      if (cache[audit.cache_status]) parts.push(cache[audit.cache_status]);
    }
    if (audit.missing_fields?.length) {
      const fields = {answer: "正文", task_process: "过程", reflection: "反省"};
      parts.push(`缺少 ${audit.missing_fields.map((field, index) => fields[field] || `第 ${index + 1} 栏`).join("、")}`);
    }
    if (audit.extra_field_count) parts.push(`多出 ${audit.extra_field_count} 个字段`);
    if (audit.json_line && audit.json_column) parts.push(`第 ${audit.json_line} 行第 ${audit.json_column} 列`);
    if (Number.isInteger(audit.output_chars)) parts.push(`模型正文 ${audit.output_chars} 字符`);
    if (audit.finish_reason) {
      const finish = {stop: "正常结束", length: "达到输出长度上限", tool_calls: "发起工具调用",
        function_call: "发起函数调用", content_filter: "内容过滤",
        insufficient_system_resource: "供应商资源不足", other: "其他"};
      parts.push(`模型结束原因为${finish[audit.finish_reason] || "未识别"}`);
    }
    if (audit.status === "accepted") {
      if (audit.process_status === "invalid_list") parts.push("过程栏格式错误，已丢弃");
      if (audit.process_status === "duplicate_marker") parts.push("过程标记重复，已丢弃过程栏");
      if (audit.process_discarded) parts.push(`已丢弃 ${audit.process_discarded} 条过程`);
      if (audit.reflection_status === "duplicate_marker") parts.push("反省标记重复，已丢弃反省栏");
      else if (audit.reflection_status && !["empty", "accepted"].includes(audit.reflection_status)) parts.push("反省栏无效，已丢弃");
    }
    if (audit.inline_markers) parts.push(`${audit.inline_markers} 个标记带同行内容，已按旁栏处理`);
    const review = audit.annotation_review;
    if (review) {
      const states = {off: "复读关闭", applied: "复读已调整", unchanged: "复读后沿用初稿",
        fallback: "复读失败，沿用初稿", skipped_draft: "初稿不适用复读",
        skipped_budget: "复读超出预算，沿用初稿", not_evaluated: "未进入复读",
        overridden: "复读后由交付检查替换"};
      if (states[review.status]) parts.push(states[review.status]);
      if (Number.isInteger(review.elapsed_ms)) parts.push(`复读 ${review.elapsed_ms} ms`);
      const labels = {answer: "正文", task_process: "过程", reflection: "反省"};
      for (const [index, edit] of (review.changes || []).entries()) {
        parts.push(`调整 ${index + 1} · ${labels[edit.from] || "其他栏"} → ${labels[edit.to] || "其他栏"}`);
      }
    }
    if (Number.isInteger(audit.first_content_ms)) parts.push(`正文就绪 ${audit.first_content_ms} ms`);
    if (stages[audit.delivery]) parts.push(stages[audit.delivery]);
    return parts.join(" · ");
  }

  function close() {
    if (!current) return;
    const old = current;
    current = null;
    old.controller?.abort();
    clearTimeout(old.expiryTimer);
    if (old.dialog.open) old.dialog.close();
    old.dialog.remove();
    if (old.opener?.isConnected) old.opener.focus();
  }

  async function openReplyCache({requestId, scope}) {
    if (!requestId || !scope) return;
    close();
    const dialog = node("dialog", null, "acv-dialog acv-cache-dialog");
    dialog.setAttribute("aria-label", "本轮缓存注释");
    const head = node("header", null, "acv-head");
    const dismiss = node("button", "关闭");
    dismiss.type = "button";
    dismiss.onclick = close;
    head.append(node("h2", "本轮缓存注释"), dismiss);
    const note = node("p", "正在读取…", "acv-note");
    note.setAttribute("role", "status");
    const body = node("div", null, "acv-body");
    body.hidden = true;
    dialog.append(head, note, body);
    const controller = new AbortController();
    const state = {dialog, controller, opener: document.activeElement};
    current = state;
    dialog.addEventListener("close", () => { if (current === state) close(); });
    document.body.append(dialog);
    dialog.showModal();

    const unavailable = {
      reset: "会话已更换，请从当前请求打开。",
      busy: "会话忙碌，请稍后重新打开。",
      disabled: "上下文观测器已关闭。"
    };
    const startedAt = performance.now();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const data = await window.ContextInspectorClient.get("reply-cache", {request_id: requestId}, controller.signal);
      if (current !== state) return;
      if (data.status !== "ok" || data.scope !== scope) {
        note.textContent = unavailable[data.status] || "读取未完成，请重新打开。";
        return;
      }
      const left = data.remaining_ms - (performance.now() - startedAt);
      if (!data.cached || !Number.isFinite(left) || left <= 0) {
        note.textContent = "这轮的注释已不在可读取的缓存中。";
        return;
      }
      for (const [name, content] of [["过程", data.process?.join("\n\n")], ["反省", data.reflection]]) {
        if (!content) continue;
        const section = node("section", null, "acv-message");
        section.append(node("h3", name), node("pre", content));
        body.append(section);
      }
      note.textContent = "这是 Alice 当时标出的注释。实际操作以工具回执为准。";
      body.hidden = false;
      state.expiryTimer = setTimeout(() => {
        body.replaceChildren();
        body.hidden = true;
        note.textContent = "这轮的注释已到期。";
      }, left);
    } catch (_) {
      if (current === state) note.textContent = "读取未完成，请重新打开。";
    } finally {
      clearTimeout(timeout);
    }
  }

  window.addEventListener("pagehide", close);
  window.addEventListener("alice-observer-scope-changed", close);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && current?.kind === "reply_cache") close();
  });
  window.AliceContextViewer = {close, openReplyCache, replySectionsSummary};
})();
