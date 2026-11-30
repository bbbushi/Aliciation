"use strict";
const byId = (id) => document.getElementById(id);
const sessionKey = location.hash.slice(1);
if (sessionKey) history.replaceState(null, "", location.pathname);

const modes = {interest:"兴趣探索", problem:"问题思考", iteration:"自我迭代", contact:"主动交流", idle:"发呆"};
const reasons = {weighted_rotation:"按权重抽签", priority_content:"优先事项", explicit_task:"明确指定",
  no_actionable_work:"无可推进事项", activity_finish_rest:"Alice 提议休息", user_requested_rest:"用户安排休息",
  same_material_window:"同材料窗口用尽", mode_disabled:"模式未开启", value_waiting:"等待价值确认",
  new_material_or_curiosity:"新材料或好奇", voluntary_rest:"自愿休息", idle_disabled:"发呆未开启",
  actionable_question:"有可推进问题", no_content:"无内容", contact_opportunity:"可判断主动交流",
  contact_context_reviewed:"已判断本批材料", contact_attempt_limit:"已尝试但未形成判断，等待新材料或约定时间",
  contact_delivery_mode:"需要选择站内主动消息"};
const layerLabels = {active:"活跃", warehouse:"仓库", longterm:"长期"};
const kindLabels = {event:"事件", stance:"立场"};
const lifecycleLabels = {live:"在用", stale:"陈旧", archived:"已归档", pending:"待定"};
const phaseLabels = {completed:"已完成", rolled_back:"已回滚", superseded:"已被取代", aborted:"已中止",
  prepared:"已预备", db_committed:"已入库", file_replaced:"已换文件", unknown:"未知", unreadable:"不可读"};
const purposeLabels = {main:"主对话", main_stream:"主对话·流式", main_fallback:"主对话·回退",
  extraction:"记忆提取", evolution:"人格演化", distill:"技能蒸馏", deliberate:"思考", judge:"评审",
  review:"复读标注", annotation_review:"复读回复注释", recap_generate:"生成历史前情", recap_review:"核对历史前情",
  recap_reply_review:"检查前情回复", rewrite_review:"检查改写结果", autonomous_explore:"后台探索",
  summary:"摘要", vision:"读图", search:"联网", unspecified:"未标注"};
const questionStatus = {open:"待探索", exploring:"探索中", waiting_user:"等待用户信息", waiting_source:"等待资料",
  waiting_permission:"等待权限", waiting_budget:"等待额度", paused:"已搁置", resolved:"已解决", closed:"已关闭"};
const callStatusLabels = {ok:"成功", error:"失败", cancelled:"取消", stream_interrupted:"流中断"};
const originLabels = {interest:"兴趣", exploration:"探索", review:"复读审核", user_request:"用户指定",
  problem:"问题", iteration:"迭代", extraction:"提取"};
const C = Array.from({length:6}, (_, index) => `var(--c${index + 1})`);
const modeColors = {interest:C[1], problem:C[2], iteration:C[3], contact:C[0], idle:C[5]};
const layerColors = {active:C[0], warehouse:C[2], longterm:C[1]};
const statusColors = {open:C[2], resolved:C[0], closed:C[5], unknown:C[4]};
const purposeColors = {main:C[1], main_stream:C[1], main_fallback:C[2], extraction:C[3], evolution:C[4],
  distill:C[5], deliberate:C[2], judge:C[0], review:C[3], summary:C[5], vision:C[4], search:C[0]};
function statusColor(key) {
  if (statusColors[key]) return statusColors[key];
  return String(key).startsWith("waiting") ? C[3] : C[4];
}
function purposeColor(value) {
  return purposeColors[value] || "var(--data-neutral)";
}

let targetMode = null, epoch = null, topic = "overview", armed = null, working = false;
let contextFrame = null, connectionId = null, grantExpiry = null, page = "gate", loadedAt = null;
let memoryBodyRevision = 0, memoryBodyTimer = null, memoryBodyRequest = null;
let personaRead = null;
let detailRead = null;
let thoughtWatch = null, thoughtManagement = false;
let viewRevision = 0;
const BODY_CHECK_MS = 3500;

/* ---------- 基础工具 ---------- */
function node(tag, text) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  return el;
}
function el(tag, cls, text) {
  const n = node(tag, text);
  if (cls) n.className = cls;
  return n;
}
const fmt = {
  int: (n) => (n == null || Number.isNaN(n) ? "—" : Number(n).toLocaleString("zh-CN")),
  tok: (n) => {
    if (n == null || Number.isNaN(n)) return "—";
    if (n >= 100000) return (n / 1000).toFixed(0) + "k";
    if (n >= 1000) return (n / 1000).toFixed(1) + "k";
    return String(Math.round(n));
  },
  dur: (ms) => {
    if (ms == null || Number.isNaN(ms)) return "—";
    if (ms < 1000) return Math.round(ms) + "ms";
    if (ms < 60000) return (ms / 1000).toFixed(ms < 10000 ? 2 : 1) + "s";
    return Math.floor(ms / 60000) + "m" + Math.round((ms % 60000) / 1000) + "s";
  },
  pct: (x) => (x == null || !Number.isFinite(x) ? "—" : (x * 100).toFixed(1) + "%"),
  time: (ts) => (ts ? new Date(ts * 1000).toLocaleString("zh-CN",
    {month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit"}) : "—"),
  clock: (ts) => (ts ? new Date(ts * 1000).toLocaleTimeString("zh-CN",
    {hour:"2-digit", minute:"2-digit"}) : "—"),
  ago: (ts) => {
    if (!ts) return "—";
    const s = Math.max(0, Date.now() / 1000 - ts);
    if (s < 90) return "刚刚";
    if (s < 3600) return Math.round(s / 60) + " 分钟前";
    if (s < 86400) return Math.round(s / 3600) + " 小时前";
    return Math.round(s / 86400) + " 天前";
  },
  short: (id) => (id ? String(id).slice(0, 8) : "—"),
};

function kpis(specs) {
  const row = el("div", "kpis");
  for (const s of specs) {
    const box = el("div", "kpi");
    box.append(node("span", s.label), node("b", s.value ?? "—"));
    if (s.hint) box.append(node("i", s.hint));
    row.append(box);
  }
  return row;
}
function card(title, sub, badge) {
  const box = el("section", "card");
  const head = el("div", "card-head");
  head.append(node("h3", title));
  if (badge) head.append(pill(badge.text, badge.tone));
  box.append(head);
  if (sub) box.append(el("p", "card-sub", sub));
  const body = el("div", "card-body");
  box.append(body);
  return {box, body};
}
function pill(text, tone) {
  return el("span", "pill" + (tone ? " " + tone : ""), text);
}
/* 细节默认收起：摘要行给出「有多少、多近」，需要核对时再展开。 */
function disclosure(title, meta, content, hint, inline = false) {
  const box = el("details", "more" + (inline ? " inline" : ""));
  const summary = node("summary");
  summary.append(el("span", "more-title", title), el("span", "more-meta", meta || ""));
  const body = el("div", "more-body");
  if (hint) body.append(el("p", "more-hint", hint));
  body.append(content);
  box.append(summary, body);
  return box;
}
function emptyNote(text) {
  return el("p", "empty", text);
}
/* ---------- 图表语法 ---------- */
const SVGNS = "http://www.w3.org/2000/svg";
function sv(tag, attrs) {
  const n = document.createElementNS(SVGNS, tag);
  for (const k in attrs || {}) n.setAttribute(k, attrs[k]);
  return n;
}
function donut(segments, opts = {}) {
  const alive = segments.filter((s) => (s.value || 0) > 0);
  const total = alive.reduce((a, s) => a + s.value, 0);
  if (!total) return emptyNote("暂无数据。");
  const size = 128, width = 13, r = (size - width) / 2 - 3, cx = size / 2, len = 2 * Math.PI * r;
  const chart = sv("svg", {viewBox:`0 0 ${size} ${size}`, class:"donut-ring", role:"img",
    "aria-label": alive.map((s) => `${s.label} ${fmt.int(s.value)}，占 ${fmt.pct(s.value / total)}`).join("；")});
  chart.append(sv("circle", {cx, cy:cx, r, fill:"none", stroke:"var(--rule-soft)", "stroke-width":width}));
  let offset = 0;
  for (const seg of alive) {
    const span = (seg.value / total) * len, drawn = Math.max(span - 1.2, 0.4);
    const arc = sv("circle", {cx, cy:cx, r, fill:"none", stroke:seg.color, "stroke-width":width,
      "stroke-dasharray":`${drawn} ${len - drawn}`, "stroke-dashoffset":-offset,
      transform:`rotate(-90 ${cx} ${cx})`});
    const tip = sv("title");
    tip.textContent = `${seg.label} ${fmt.int(seg.value)} · ${fmt.pct(seg.value / total)}`;
    arc.append(tip);
    chart.append(arc);
    offset += span;
  }
  const big = sv("text", {x:cx, y:cx + 1, "text-anchor":"middle", "font-size":21, "font-weight":600, fill:"var(--ink)"});
  big.textContent = opts.centerValue ?? fmt.int(total);
  const small = sv("text", {x:cx, y:cx + 18, "text-anchor":"middle", "font-size":10.5, fill:"var(--muted)"});
  small.textContent = opts.centerLabel || "合计";
  chart.append(big, small);
  const legend = el("div", "donut-legend");
  for (const seg of segments) {
    if (!(seg.value > 0)) continue;
    const row = el("div", "dl-row"), dot = el("span", "dot");
    dot.style.background = seg.color;
    row.append(dot, el("span", "dl-name", seg.label), el("b", "dl-pct", fmt.pct(seg.value / total)));
    if (seg.note) row.append(el("span", "dl-note", seg.note));
    legend.append(row);
  }
  const wrap = el("div", "donut");
  wrap.append(chart, legend);
  return wrap;
}
function waterfall(steps) {
  let run = 0;
  const marks = steps.map((step) => {
    if (step.kind === "total") return {bottom:0, height:run, at:run};
    if (step.kind === "add") {
      const mark = {bottom:run, height:step.value || 0};
      run += step.value || 0;
      mark.at = run;
      return mark;
    }
    run = step.value || 0;
    return {bottom:0, height:run, at:run};
  });
  const max = Math.max(...marks.map((m) => m.bottom + m.height), 1);
  const plot = el("div", "wf"), axis = el("div", "wf-axis");
  steps.forEach((step, i) => {
    const mark = marks[i], col = el("div", "wf-col"), gap = el("div", "wf-gap");
    gap.style.height = ((mark.bottom / max) * 100).toFixed(2) + "%";
    const bar = el("div", "wf-bar" + (step.kind === "total" ? " total" : ""));
    bar.style.height = ((mark.height / max) * 100).toFixed(2) + "%";
    bar.style.background = step.color;
    bar.title = `${step.label} ${fmt.int(step.value)}${step.kind === "add" ? `（累计 ${fmt.int(mark.at)}）` : ""}`;
    bar.append(el("span", "wf-val", (step.kind === "add" && step.value ? "+" : "") + fmt.int(step.value)));
    col.append(gap, bar);
    plot.append(col);
    axis.append(el("span", "wf-lab", step.label));
  });
  const wrap = el("div", "wf-wrap");
  wrap.append(plot, axis);
  return wrap;
}
function ribbon(items, opts = {}) {
  const bar = el("div", "ribbon");
  bar.setAttribute("role", "img");
  bar.setAttribute("aria-label", opts.label || "");
  for (const item of items) {
    const seg = el("span", "ribbon-seg");
    seg.style.background = item.color;
    seg.title = item.title || "";
    bar.append(seg);
  }
  const wrap = el("div", "ribbon-wrap");
  wrap.append(bar);
  if (items.length && (opts.start || opts.end)) {
    const axis = el("div", "ribbon-axis");
    axis.append(el("span", "", opts.start || ""), el("span", "", opts.end || ""));
    wrap.append(axis);
  }
  return wrap;
}
function scatter(points, opts = {}) {
  const maxX = Math.max(...points.map((p) => p.x || 0), 1);
  const maxY = Math.max(...points.map((p) => p.y || 0), 1);
  const wrap = el("div", "scatter"), ycol = el("div", "sc-y");
  ycol.append(el("span", "", fmt.int(maxY)), el("span", "", "0"));
  const plot = el("div", "sc-plot");
  plot.setAttribute("role", "img");
  plot.setAttribute("aria-label", opts.label || "散点图");
  for (let i = 1; i < 4; i += 1) {
    const grid = el("div", "sc-grid");
    grid.style.bottom = i * 25 + "%";
    plot.append(grid);
  }
  const buckets = new Map();
  for (const p of points) {
    const px = (p.x || 0) / maxX, py = (p.y || 0) / maxY;
    const key = `${Math.round(px * 80)}:${Math.round(py * 80)}`;
    const slot = buckets.get(key) || {px:0, py:0, n:0, head:p, ring:false};
    slot.px += px;
    slot.py += py;
    slot.n += 1;
    slot.ring = slot.ring || Boolean(p.ring);
    buckets.set(key, slot);
  }
  for (const slot of buckets.values()) {
    const px = slot.px / slot.n, py = slot.py / slot.n;
    const size = Math.min(18, 9 + Math.sqrt(slot.n - 1) * 3.2);
    const dot = el("span", "sc-dot" + (slot.ring || slot.head.ring ? " imp" : ""));
    dot.style.left = `calc(5px + (100% - 10px) * ${px.toFixed(4)})`;
    dot.style.bottom = `calc(5px + (100% - 10px) * ${py.toFixed(4)})`;
    dot.style.width = size.toFixed(1) + "px";
    dot.style.height = size.toFixed(1) + "px";
    dot.style.background = slot.head.color;
    dot.title = slot.n > 1 ? `${slot.n} 条记忆数值接近` : slot.head.title;
    plot.append(dot);
  }
  const xaxis = el("div", "sc-x");
  xaxis.append(el("span", "", "0"), el("span", "", `${opts.xName || "横轴"} ${fmt.int(maxX)}`));
  const right = el("div", "sc-right");
  right.append(plot, xaxis);
  wrap.append(ycol, right);
  return wrap;
}
function heatmap(rowLabels, colLabels, values) {
  const max = Math.max(...values.flat(), 1);
  const grid = el("div", "heat");
  grid.style.gridTemplateColumns = `minmax(46px,auto) repeat(${colLabels.length}, minmax(30px,1fr))`;
  grid.append(el("span", "heat-corner"));
  for (const label of colLabels) grid.append(el("span", "heat-col", label));
  rowLabels.forEach((label, r) => {
    grid.append(el("span", "heat-row", label));
    colLabels.forEach((col, c) => {
      const value = values[r][c] || 0, cell = el("span", "heat-cell", value ? fmt.int(value) : "");
      if (value) {
        cell.style.setProperty("--heat", `${Math.round(9 + 22 * value / max)}%`);
      }
      cell.title = `${label} · ${col}：${value}`;
      grid.append(cell);
    });
  });
  const wrap = el("div", "heat-wrap");
  wrap.append(grid);
  return wrap;
}
function histogram(values, edges, labels) {
  const counts = new Array(edges.length + 1).fill(0);
  for (const value of values) {
    let index = edges.findIndex((edge) => value < edge);
    if (index < 0) index = edges.length;
    counts[index] += 1;
  }
  const max = Math.max(...counts, 1);
  const plot = el("div", "hist");
  counts.forEach((count, i) => {
    const col = el("div", "hist-col");
    col.append(el("span", "hist-val", fmt.int(count)));
    const bar = el("div", "hist-bar");
    bar.style.height = Math.max(count ? 3 : 1, (count / max) * 100) + "%";
    bar.style.background = i === counts.length - 1 ? C[4] : C[1];
    bar.style.opacity = count ? "1" : ".3";
    bar.title = `${labels[i]}：${count} 次`;
    col.append(bar);
    plot.append(col);
  });
  const axis = el("div", "hist-axis");
  for (const label of labels) axis.append(el("span", "", label));
  const wrap = el("div", "hist-wrap");
  wrap.append(plot, axis);
  return wrap;
}
function lollipop(items) {
  const max = Math.max(...items.map((i) => i.value || 0), 1);
  const wrap = el("div", "lol");
  for (const item of items) {
    const row = el("div", "lol-row"), name = el("span", "lol-name", item.label);
    name.title = item.label;
    const pct = Math.max(2, ((item.value || 0) / max) * 100);
    const track = el("div", "lol-track"), line = el("span", "lol-line"), dot = el("span", "lol-dot");
    line.style.width = pct + "%";
    line.style.background = item.color || C[1];
    dot.style.left = pct + "%";
    dot.style.background = item.color || C[1];
    track.append(line, dot);
    const note = el("span", "lol-note", item.note ?? fmt.int(item.value));
    note.title = item.note ?? "";
    row.append(name, track, note);
    wrap.append(row);
  }
  return wrap;
}
function unitGrid(cells, label) {
  const wrap = el("div", "units");
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", label || "");
  for (const cell of cells) {
    const unit = el("span", "unit");
    unit.style.background = cell.color;
    unit.title = cell.title || "";
    wrap.append(unit);
  }
  return wrap;
}
function layerColumn(segments) {
  const total = segments.reduce((a, s) => a + (s.value || 0), 0);
  if (!total) return emptyNote("暂无记忆。");
  const wrap = el("div", "vlayers"), col = el("div", "vlayer");
  col.setAttribute("role", "img");
  col.setAttribute("aria-label", segments.map((s) => `${s.label} ${fmt.int(s.value)}`).join("；"));
  for (const seg of segments) {
    if (!seg.value) continue;
    const part = el("span");
    part.style.height = ((seg.value / total) * 100).toFixed(2) + "%";
    part.style.background = seg.color;
    part.title = `${seg.label} ${fmt.int(seg.value)} · ${fmt.pct(seg.value / total)}`;
    col.append(part);
  }
  const legend = el("div", "donut-legend");
  for (const seg of segments) {
    const row = el("div", "dl-row"), dot = el("span", "dot");
    dot.style.background = seg.color;
    row.append(dot, el("span", "dl-name", seg.label), el("b", "dl-pct", fmt.pct((seg.value || 0) / total)));
    legend.append(row);
  }
  wrap.append(col, legend);
  return wrap;
}
function table(headers, rows, opts = {}) {
  const wrap = el("div", "scroll" + (opts.cards ? " cards" : "")), result = node("table"),
    top = node("tr"), head = node("thead"), body = node("tbody");
  for (const name of headers) {
    const th = node("th", name);
    th.scope = "col";
    top.append(th);
  }
  head.append(top);
  for (const row of rows) {
    const tr = node("tr");
    row.forEach((value, index) => {
      const td = node("td");
      if (headers[index]) td.dataset.label = headers[index];
      if (value instanceof HTMLElement) td.append(value);
      else td.textContent = value ?? "—";
      if (!(value instanceof HTMLElement) && (value == null || value === "—")) td.className = "blank";
      tr.append(td);
    });
    body.append(tr);
  }
  result.append(head, body);
  wrap.append(result);
  return wrap;
}
/* ---------- 字段翻译：内部字段名与代码值 → 日常说法 ---------- */
const FIELD_LABELS = {
  id:"编号", ref:"引用", version:"版本", detail_state:"详情状态", name:"名称", seq:"顺序",
  created_at:"创建时间", updated_at:"更新时间", last_used_at:"最近使用", promoted_at:"晋升时间",
  expires_at:"到期时间", expired_at:"过期时间", due_at:"到期", sampled_at:"采样时间",
  first_event_at:"首个事件", last_event_at:"末个事件", at:"发生时间", ts:"发生时间",
  layer:"所在层", kind:"类型", salience:"重大事项", pressure:"压力标记",
  mention_count:"被提及", use_count:"被使用", origin:"来源", scope:"范围",
  lifecycle:"生命周期", provenance_status:"溯源状态", title:"标题", content:"正文",
  activity:"活动模式", reason:"原因", schedule_reason:"调度说明", draw_weights:"抽签权重",
  dry_windows:"连续无进展", blocked_modes:"受阻模式数", content_score:"内容分",
  importance:"重要度", urgency:"紧迫度", value_waiting:"等待确认",
  question:"疑问内容", status:"状态", next_step:"下一步", progress:"进展",
  parent_id:"上级编号", outcome_id:"结论编号", basis:"依据",
  op_id:"操作号", phase:"阶段", epoch_matches:"属于本会话", db_marker_present:"库内有标记",
  inserted_count:"已写入条数", before_sha256:"变更前指纹", after_sha256:"变更后指纹",
  call_id:"调用号", request_id:"请求号", request_seq:"请求序号", session_epoch:"会话代号",
  purpose:"用途", model:"模型", model_source:"模型来源", duration_ms:"耗时",
  usage:"用量", usage_state:"用量状态", attempt:"第几次尝试", tool_round:"工具轮次",
  error_type:"错误类型", fallback:"回退", storage:"存储状态", response_started:"已开始响应",
  counts:"分层计数", items:"条目", notice:"说明", pending_dropped:"已丢弃",
  scan_limit:"扫描上限", truncated:"是否截断", scan_incomplete:"扫描不完整",
  total_chars:"总字数", count:"条数", chars:"字数", estimated_tokens:"估算 token",
  finished:"已结束", event_count:"事件数", blocks:"装配块", selections:"取舍决策",
  gaps:"采集缺口", delivery:"投递", assistant_turn_id:"回复编号", sdk_dropped:"SDK 丢弃",
  body:"正文留存", body_state:"正文状态", content_hash:"内容指纹", messages_hash:"消息指纹",
  start:"起点", end:"终点", message_seq:"消息序号", block_seq:"装配块序号",
  role:"角色", input:"输入", tools:"工具清单", parameters:"参数", bindings:"绑定",
  order:"消息顺序", prompt:"输入", completion:"输出", model_tokens:"模型 token",
  source_id:"来源编号", included:"是否采用", modes:"各模式权重", mode:"模式",
  token:"操作令牌", source_hash:"来源指纹", before_version:"变更前版本", after_version:"变更后版本",
  projection_chars:"投影字数", rollback_token:"回滚令牌", rollback_of:"回滚自", format:"格式",
  metadata:"元信息",
};
const MEMORY_ORIGINS = {conversation:"对话", chat:"对话", document:"文档", web:"网页",
  manual:"手动", import:"导入", extraction:"提取", discovery:"发现", system:"系统"};
const PROVENANCE = {valid:"有效", confirmed:"已确认", unverified:"未核实",
  legacy_unverified:"旧数据未核", needs_review:"待复核", invalid:"已失效", superseded:"已被取代"};
const SCOPES = {local:"本机", global:"全局", gui:"界面", shared:"共享", private:"私有"};
const EXPR_STATUS = {applied:"已生效", preparing:"准备中", prepare_failed:"准备失败",
  state_unconfirmed:"状态未确认", unreadable:"不可读", rolled_back:"已回滚"};
const BODY_STATES = {stored:"已留存", head:"仅留开头", on_disk:"已存磁盘", none:"未留存",
  historical_not_captured:"当时未采集", rolling_capture:"滚动采集", not_captured:"未采集"};
const FIELD_ENUMS = {
  layer: layerLabels, kind: {...kindLabels, question:"疑问"},
  lifecycle: lifecycleLabels, phase: phaseLabels,
  purpose: purposeLabels, activity: modes, reason: reasons,
  origin: {...originLabels, ...MEMORY_ORIGINS},
  body: BODY_STATES, body_state: BODY_STATES,
  storage: {committed:"已落库", pending:"待写入"},
  usage_state: {ok:"已回执", reported:"已回执", partial_receipt:"部分回执", unknown:"未知", missing:"缺失", unsupported:"不支持"},
  status: {...questionStatus, ...callStatusLabels, ...EXPR_STATUS, entered:"已开始"},
  role: {user:"用户", assistant:"Alice", system:"系统", tool:"工具"},
  salience: {0:"否", 1:"是"}, pressure: {0:"否", 1:"是"},
  included: {true:"已采用", false:"未采用"},
  provenance_status: PROVENANCE, scope: SCOPES,
};
const VALUE_LABELS = {
  ok:"正常", error:"失败", cancelled:"取消", stream_interrupted:"流中断", entered:"已开始",
  none:"无", unknown:"未知", unsupported:"不支持", missing:"缺失",
  committed:"已落库", pending:"待写入", stored:"已留存", head:"仅留开头", on_disk:"已存磁盘",
  historical_not_captured:"当时未采集", rolling_capture:"滚动采集", not_captured:"未采集",
};
const TIME_KEY = /(^|_)(at|ts)$/;
const labels = window.ContextLabels;

function fieldValue(value, key) {
  if (typeof value === "string" || typeof value === "number") {
    const table = FIELD_ENUMS[key];
    if (table && Object.hasOwn(table, value)) return table[value];
    if (table && typeof value === "string") return labels.scalar(value, "status");
    if (Object.hasOwn(VALUE_LABELS, value)) return VALUE_LABELS[value];
  }
  if (typeof value === "number") {
    if (TIME_KEY.test(key)) return value ? fmt.time(value) : (/expire|due/.test(key) ? "无期限" : "未记录");
    if (/_ms$/.test(key)) return fmt.dur(value);
    if (/tokens?$/.test(key)) return fmt.tok(value) + " Token";
    if (["content_score", "importance", "urgency"].includes(key)) return String(value) + " / 3";
    return fmt.int(value);
  }
  return labels.scalar(value, key);
}

function fieldRecords(value) {
  const options = {
    name: (key, index) => labelOf(FIELD_LABELS, key) || labelOf(modes, key) ||
      labelOf(layerLabels, key) || labelOf(kindLabels, key, `附加信息 ${index + 1}`),
    value: fieldValue,
  };
  const box = el("div", "field-body");
  box.append(el("pre", "field-numbered", labels.material(value, options)));
  return box;
}
function dataDetails(label, value, opts = {}) {
  const block = el("details", "raw" + (opts.inline ? " inline" : ""));
  block.append(node("summary", label));
  let built = false;
  const build = () => {
    if (built) return;
    built = true;
    block.append(fieldRecords(value));
  };
  block.addEventListener("toggle", () => { if (block.open) build(); });
  if (opts.open) { build(); block.open = true; }
  return block;
}
function renderValue(target, value) {
  target.replaceChildren(fieldRecords(value));
  target.hidden = false;
}
function line(label, value) {
  const row = el("div", "line");
  row.append(node("span", label), node("b", value));
  return row;
}
function gridOf(cards) {
  const grid = el("div", "grid");
  for (const c of cards) grid.append(c);
  return grid;
}
function mountCards(out, items) {
  let grid = null;
  for (const item of items) {
    const box = item.box || item;
    if (item.wide) {
      if (grid) { out.append(grid); grid = null; }
      out.append(box);
    } else {
      if (!grid) { grid = el("div", "grid"); out.append(grid); }
      grid.append(box);
    }
  }
}
function statusLabel(value) {
  if (!value) return "—";
  if (questionStatus[value]) return questionStatus[value];
  if (callStatusLabels[value]) return callStatusLabels[value];
  if (EXPR_STATUS[value]) return EXPR_STATUS[value];
  if (String(value).startsWith("waiting")) return "等待中";
  return "其他状态";
}
function purposeLabel(value) {
  if (!value) return "未标注";
  return purposeLabels[value] || labels.purpose(value);
}

/* ---------- 各模块渲染 ---------- */
function probability(weights, mode) {
  if (!weights || !Object.keys(weights).length) return "—";
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  return fmt.pct((weights[mode] || 0) / (total || 1));
}

function paintSchedule(v, out) {
  const cur = v.current || {}, recs = v.records || [], keys = Object.keys(modes);
  const info = (key) => cur.modes?.[key] || {};
  const highest = Math.max(0, ...keys.map(key => info(key).weight || 0));
  const leaders = keys.filter(key => highest > 0 && info(key).weight === highest);
  const drawable = Object.keys(cur.draw_weights || {}).length > 0;

  out.append(kpis([
    {label:"最高权重", value:highest ? fmt.int(highest) : "—",
      hint:leaders.length > 1 ? `${leaders.length} 种模式并列` : modes[leaders[0]]},
    {label:"连续无进展轮", value: fmt.int(cur.dry_windows), hint: "抬高发呆分"},
    {label:"受阻模式", value: fmt.int(cur.blocked_modes), hint: "有事项但被窗口挡住"},
    {label:"上一项活动", value: modes[cur.previous_activity] || "无", hint: "同模式权重 ×0.55"},
    {label:"抽签记录", value: fmt.int(recs.length), hint: "本会话最近 30 次"},
  ]));

  const weights = drawable ? cur.draw_weights
    : Object.fromEntries(keys.map((key) => [key, info(key).weight || 0]));
  const weightTotal = Object.keys(weights).reduce((a, key) => a + (weights[key] || 0), 0);
  const topKey = Object.keys(weights).reduce((best, key) => ((weights[key] || 0) > (weights[best] || 0) ? key : best), keys[0]);
  const weightCard = card("抽签权重", drawable
    ? "按权重归一化得到抽中概率；内容分来自问题重要度/紧急度与轮转债。"
    : "当前没有抽签，显示各模式权重。");
  weightCard.body.append(donut(keys.map((key) => ({
    label: modes[key],
    value: weights[key] || 0,
    color: modeColors[key],
    note: drawable ? `内容分 ${info(key).content_score ?? "—"}`
      : `权重 ${info(key).weight ?? "—"} · 内容分 ${info(key).content_score ?? "—"}`,
  })), {
    centerValue: drawable ? probability(cur.draw_weights, topKey) : fmt.int(weightTotal),
    centerLabel: drawable ? "最高抽中概率" : "权重合计",
  }));

  const dry = cur.dry_windows || 0, blocked = cur.blocked_modes || 0;
  const dryAdd = 2 * Math.min(dry, 3), blockAdd = 2 * Math.min(blocked, 3);
  const restCard = card("发呆分构成", "发呆分 = 1 + 2×无进展轮（最多 3）+ 2×受阻模式（最多 3）。");
  restCard.body.append(waterfall([
    {label:"基数", value:1, kind:"base", color:C[5]},
    {label:"无进展", value:dryAdd, kind:"add", color:C[2]},
    {label:"受阻", value:blockAdd, kind:"add", color:C[4]},
    {label:"合计", value:1 + dryAdd + blockAdd, kind:"total", color:C[0]},
  ]));
  restCard.body.append(line("发呆权重", String(info("idle").weight ?? "—")));
  restCard.body.append(line("发呆秒数", cur.idle_seconds ? cur.idle_seconds + "s" : "未开启"));

  const recentCard = card("最近选择", "最近一次在下面；色带是最近 12 次的模式序列，单次留痕收在页尾。");
  if (!recs.length) recentCard.body.append(emptyNote("还没有运行记录。"));
  else {
    const latest = recs[0];
    const pick = el("div", "pick");
    pick.append(el("span", "pick-label", "最近一次"), el("span", "pick-time", fmt.clock(latest.at)),
      el("b", null, modes[latest.activity] || "其他活动"));
    pick.append(pill(reasons[latest.reason] || labels.reason(latest.reason),
      latest.reason === "weighted_rotation" ? "ok" : ""));
    const lastChance = probability(latest.draw_weights, latest.activity);
    if (lastChance !== "—") pick.append(pill("概率 " + lastChance));
    recentCard.body.append(pick);
    const seq = recs.slice(0, 12).slice().reverse();
    recentCard.body.append(ribbon(seq.map((item) => ({
      color: modeColors[item.activity] || C[5],
      title: `${fmt.clock(item.at)} ${modes[item.activity] || "其他活动"} · ${reasons[item.reason] || "原因未记录"}`,
    })), {label:"最近选择的模式序列", start:fmt.clock(seq[0].at), end:fmt.clock(seq[seq.length - 1].at)}));
    const usedModes = [...new Set(seq.map((item) => item.activity))];
    const modeLegend = el("div", "legend");
    for (const key of usedModes) {
      const item = el("span"), dot = el("span", "dot");
      dot.style.background = modeColors[key] || C[5];
      item.append(dot, node("span", modes[key] || key));
      modeLegend.append(item);
    }
    recentCard.body.append(modeLegend);
  }

  mountCards(out, [
    {box: weightCard.box}, {box: restCard.box}, {box: recentCard.box, wide:true},
  ]);
  if (recs.length) {
    const detail = el("div");
    detail.append(table(["时间", "活动", "原因", "当时概率", "无进展"], recs.map((item) => [
      fmt.time(item.at), modes[item.activity] || "其他活动", reasons[item.reason] || labels.reason(item.reason),
      probability(item.draw_weights, item.activity), item.dry_windows ?? "—",
    ])), dataDetails("查看记录明细", recs));
    out.append(disclosure("决策留痕", `${recs.length} 条 · 最近 ${fmt.clock(recs[0].at)}`,
      detail, "每次选择的当时概率与抽签池；按时间倒序。"));
  }
}

function paintMemory(v, out) {
  const counts = v.counts || {}, items = v.items || [];
  const numbers = new Map(items.map((item, index) => [item.id, index + 1]));
  const memoryName = item => `第 ${numbers.get(item.id)} 条`;
  const select = byId("body-form").elements.id;
  select.replaceChildren(new Option(items.length ? "请选择记忆" : "没有可读的记忆", ""));
  for (const item of items) select.add(new Option(`${memoryName(item)} · ${item.title || kindLabels[item.kind] || "记忆"}`, item.id));
  select.disabled = !items.length;
  byId("body-form").querySelector("button").disabled = !items.length;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const summary = v.visible_summary || {};
  out.append(kpis([
    {label:"记忆总数", value: fmt.int(total), hint:"全库三层合计"},
    {label:"活跃", value: fmt.int(counts.active)},
    {label:"仓库", value: fmt.int(counts.warehouse)},
    {label:"长期", value: fmt.int(counts.longterm)},
    {label:"重要事项", value: fmt.int(summary.important), hint:"观测范围内"},
    {label:"压力中", value: fmt.int(summary.pressured), hint:"观测范围内"},
  ]));

  const layerCard = card("三层分布", "活跃层进上下文，仓库层待晋升，长期层是稳定结论。");
  layerCard.body.append(layerColumn([
    {label:"活跃", value:counts.active || 0, color:C[0]},
    {label:"仓库", value:counts.warehouse || 0, color:C[2]},
    {label:"长期", value:counts.longterm || 0, color:C[1]},
  ]));
  layerCard.body.append(line("可观察记忆", fmt.int(summary.visible_count)));
  layerCard.body.append(line("近 7 天有取用（可观察）", fmt.int(summary.used_this_week)));
  layerCard.body.append(line("最近到期（可观察）", summary.next_expiry ? fmt.time(summary.next_expiry)
    : summary.visible_count == null ? "—" : "无待到期记录"));
  const bodyAllowed = targetMode === "body" || targetMode === "isolated";
  layerCard.body.append(el("p", "card-sub auto-bottom", bodyAllowed
    ? "可按序号选择要读的记忆正文。"
    : "当前连接读取元数据。标题与正文可从 Alice 的「正文观察」入口查看。"));

  const heatCard = card("提及 × 取用", "最近 40 条可观察记忆。横轴是提及次数，纵轴是取用次数，带圈标出重要事项。");
  heatCard.body.append(items.length
    ? scatter(items.map((i) => ({
        x:i.mention_count || 0, y:i.use_count || 0,
        color:layerColors[i.layer] || C[5],
        ring:Boolean(i.salience),
        title:`${memoryName(i)} ${kindLabels[i.kind] || "记忆"} · 提及 ${fmt.int(i.mention_count)} · 取用 ${fmt.int(i.use_count)}${i.salience ? " · 重要" : ""}`,
      })), {xName:"提及", label:`${items.length} 条记忆的提及与取用分布`})
    : emptyNote("还没有记忆。"));
  if (items.length) {
    const mix = el("div", "legend");
    for (const key of Object.keys(layerLabels)) {
      const item = el("span"), dot = el("span", "dot");
      dot.style.background = layerColors[key];
      item.append(dot, node("span", layerLabels[key]));
      mix.append(item);
    }
    const imp = el("span");
    imp.append(el("span", "dot ring"), node("span", "重大事项"));
    mix.append(imp);
    heatCard.body.append(mix);
    const sumMention = items.reduce((a, i) => a + (i.mention_count || 0), 0);
    const sumUse = items.reduce((a, i) => a + (i.use_count || 0), 0);
    const never = items.filter((i) => !i.use_count).length;
    const talky = items.filter((i) => (i.mention_count || 0) >= 5 && (i.use_count || 0) <= 1).length;
    const stats = el("div", "rows stats");
    stats.append(line("合计提及 / 取用", `${fmt.int(sumMention)} / ${fmt.int(sumUse)}`));
    stats.append(line("从未被取用", `${never} 条`));
    stats.append(line("提及多、取用少", `${talky} 条`));
    heatCard.body.append(stats);
    heatCard.body.append(el("p", "note",
      "重要性分为重要和一般两档。点越大，表示落在附近的记忆越多。"));
  }

  const pair = el("div", "grid equal");
  pair.append(layerCard.box, heatCard.box);
  out.append(pair);
  if (items.length) {
    const ranked = [...items].sort((a, b) => (b.salience || 0) - (a.salience || 0)
      || (b.use_count || 0) - (a.use_count || 0) || b.id - a.id).slice(0, 8);
    out.append(disclosure("重要与常用", "最近 40 条中，先按重要性、再按取用次数排列",
      lollipop(ranked.map(i => ({label:`${memoryName(i)} ${kindLabels[i.kind] || "记忆"}`,
        value:i.use_count || 0, color:i.salience ? C[3] : C[1],
        note:`${i.salience ? "重要" : "一般"} · ${fmt.int(i.use_count)} 次`})))));
    const lastUse = items.reduce((max, i) => Math.max(max, i.last_used_at || 0), 0);
    const detail = el("div");
    detail.append(table(["#", "层", "类型", "重要", "提及", "使用", "最近使用", "到期", "状态"], items.map((i) => [
      memoryName(i), layerLabels[i.layer] || "其他层", kindLabels[i.kind] || "其他类型",
      i.salience ? pill("重要", "warn") : "—", fmt.int(i.mention_count), fmt.int(i.use_count),
      fmt.ago(i.last_used_at), i.expires_at ? fmt.time(i.expires_at) : "—",
      lifecycleLabels[i.lifecycle] || PROVENANCE[i.provenance_status] || "未标注",
    ]), {cards:true}), dataDetails("查看记录明细", items));
    out.append(disclosure("最近记忆", `${items.length} 条 · 最近取用 ${lastUse ? fmt.ago(lastUse) : "无"}`,
      detail, "按最新记录排序。正文需单独授权。"));
  }
}

function paintQuestions(v, out) {
  const unresolved = (v.items || []).filter(item => !["resolved", "closed"].includes(item.status));
  const closed = v.closed || (v.items || []).filter(item => ["resolved", "closed"].includes(item.status));
  const stances = v.stances || [];
  const statuses = {}, origins = {};
  for (const i of unresolved) {
    statuses[i.status || "unknown"] = (statuses[i.status || "unknown"] || 0) + 1;
    origins[i.origin || "unknown"] = (origins[i.origin || "unknown"] || 0) + 1;
  }
  const latest = unresolved.reduce((max, i) => Math.max(max, i.updated_at || 0), 0);
  const rank = (status) => status === "open" ? 2 : String(status || "").startsWith("waiting") ? 1 : 0;
  const ordered = unresolved.slice().sort((a, b) =>
    rank(b.status) - rank(a.status) || (b.updated_at || 0) - (a.updated_at || 0));
  out.append(kpis([
    {label:"未解决的疑问", value: fmt.int(unresolved.length)},
    {label:"已采纳的思辨", value: v.stances ? fmt.int(stances.length) : "—"},
    {label:"最近更新疑问", value: latest ? fmt.ago(latest) : "—"},
  ]));
  if (!canReadDetail("thought_detail")) {
    out.append(el("p", "card-sub", "要看正文，从 Alice 的「思想与探索」点「在 Alice Lab 查看与管理记录」。"));
  }
  const statusKeys = Object.keys(statuses).sort((a, b) => statuses[b] - statuses[a]);
  const originKeys = Object.keys(origins).sort((a, b) => origins[b] - origins[a]);
  const statusCard = card("状态分布");
  statusCard.body.append(statusKeys.length
    ? donut(statusKeys.map((key) => ({label:statusLabel(key), value:statuses[key], color:statusColor(key)})),
        {centerValue:fmt.int(unresolved.length), centerLabel:"疑问"})
    : emptyNote("暂无疑问。"));

  const originCard = card("来源 × 状态", "行是来源，列是状态；格子越深，数量越多。");
  originCard.body.append(originKeys.length && statusKeys.length
    ? heatmap(originKeys.map(key => labelOf(originLabels, key, "其他来源")), statusKeys.map(statusLabel),
        originKeys.map((origin) => statusKeys.map((status) =>
          unresolved.filter((i) => (i.origin || "unknown") === origin && (i.status || "unknown") === status).length)))
    : emptyNote("暂无来源记录。"));

  const questionsCard = card("未解决的疑问");
  const stancesCard = card("已采纳的思辨");
  const manage = canManageThoughts(v);
  function questionActions(item, body) {
    if (!manage) return;
    const actions = el("div", "thought-actions");
    const reference = {id:item.id, version:item.version};
    const closed = ["closed", "resolved"].includes(item.status);
    const paused = item.status === "paused";
    if (!closed) actions.append(thoughtAction("探索此疑问（调用模型）", "run", reference, v.session_epoch));
    if (closed || paused) actions.append(thoughtAction("重新打开", "question", {...reference, status:"open"}, v.session_epoch));
    else actions.append(thoughtAction("搁置", "question", {...reference, status:"paused"}, v.session_epoch));
    if (!closed) actions.append(thoughtAction("关闭疑问", "question", {...reference, status:"closed"}, v.session_epoch));
    body.append(actions);
  }
  function questionEntry(item, index) {
    const title = item.question || `疑问 ${index + 1}`;
    const meta = [`第 ${index + 1} 条`, statusLabel(item.status), item.value_waiting && "待重新评估",
      originLabels[item.origin], fmt.time(item.updated_at)].filter(Boolean).join(" · ");
    return observedEntry(title, meta, "thought_detail", {kind:"question", id:String(item.id), version:String(item.version)},
      (result, body) => {
        for (const [key, label] of [["reason", "收纳理由"], ["progress", "已有进展"],
          ["next_step", "下一步"], ["wait_reason", "等待原因"]]) {
          if (result[key]) body.append(el("div", "thought-field", label), el("p", "thought-value", result[key]));
        }
        if (result.wait_until) body.append(line("最早重新判断", fmt.time(result.wait_until)));
        if (!body.childElementCount) body.append(emptyNote("这条疑问还没有记录进展。"));
        const schedule = result.scheduling;
        if (schedule && (schedule.schedule_reason || schedule.due_at || schedule.urgency || schedule.importance !== 1)) {
          const assessment = el("div", "rows");
          const mode = labelOf(modes, schedule.activity);
          if (mode) assessment.append(line("探索类型", mode));
          assessment.append(line("重要性 / 紧迫度", `${schedule.importance} / ${schedule.urgency}（各 0–3）`));
          if (schedule.due_at) assessment.append(line("期限", fmt.time(schedule.due_at)));
          if (result.remaining_windows != null) assessment.append(line("同一批依据剩余探索次数", fmt.int(result.remaining_windows)));
          thoughtText(assessment, "调度理由", schedule.schedule_reason);
          body.append(disclosure("调度判断", "", assessment, null, true));
        }
        questionActions(item, body);
      }, true);
  }
  function display(card, records, entry, empty) {
    if (!records.length) card.body.append(emptyNote(empty));
    for (const [index, item] of records.slice(0, 6).entries()) card.body.append(entry(item, index));
    if (records.length > 6) {
      const rest = el("div", "rows");
      for (const [index, item] of records.slice(6).entries()) rest.append(entry(item, index + 6));
      card.body.append(disclosure("查看更多", `${records.length - 6} 条`, rest, null, true));
    }
  }
  display(questionsCard, ordered, questionEntry, "暂时没有未解决的疑问。");
  display(stancesCard, stances, (item, index) => {
    const title = item.title || `思辨 ${index + 1}`;
    const subtitle = `第 ${index + 1} 条 · ${fmt.time(item.created_at)}`;
    if (typeof item.content !== "string") {
      return observedEntry(title, subtitle,
        "thought_detail", {kind:"stance", id:String(item.id)}, renderStanceContent, true);
    }
    const article = el("article", "thought-stance");
    article.append(node("h4", title), el("p", "card-sub", subtitle));
    renderStanceContent(item, article);
    return article;
  }, v.stances ? "暂无已采纳的思辨。" : "当前 Alice 版本尚未提供思辨记录。");
  out.append(questionsCard.box, stancesCard.box);
  {
    const list = el("div", "rows");
    if (!closed.length) list.append(emptyNote("暂无已解决或关闭的疑问。"));
    for (const [index, item] of closed.entries()) list.append(questionEntry(item, index));
    out.append(disclosure("已解决与关闭的疑问", `${closed.length} 条`, list));
  }
  if (unresolved.length) out.append(disclosure("疑问统计", "", gridOf([statusCard.box, originCard.box])));
}

const thoughtStates = {...questionStatus, active:"意图保留中", queued:"已排队", running:"运行中",
  completed:"已结束", failed:"未完成", unknown:"结果未知", cancelled:"已取消", stale:"来源或会话已变化",
  pending_next_chat:"等待下次聊天", needs_review:"等待 Alice 重新判断", incorporating:"回应采用中",
  incorporated:"已作为回应材料采用", delivered:"已写入站内聊天", expired:"已到期", migrated:"已迁移为邀请意图",
  prepared:"已准备，待投递", awaiting_reply:"等待回应", accepted:"已接受", expanded:"已展开",
  deferred:"已延期", declined:"已拒绝", withdrawn:"已撤销", paused:"已暂停"};
const thoughtReasons = {...reasons, user_paused:"由用户暂停", user_cancelled:"由用户取消", sleeping:"睡眠待机",
  contact_evaluated:"已完成交流判断", model_finished:"模型已结束，未提交结束回执",
  activity_finished:"已提交结束回执", model_call_budget:"达到本窗口模型额度",
  run_time_budget:"达到本窗口时长上限", foreground_priority:"先处理前台对话",
  settings_changed:"设置已改变", source_changed:"话题材料已变化", user_unavailable:"用户暂时不方便",
  reply_not_delivered:"未确认话题展开回复", expansion_binding_changed:"话题展开的依据已变化"};
const contactBlockers = {waiting_user_availability:"等待用户恢复方便", topic_waiting_user:"等待该话题的相关回应或约定",
  master_disabled:"总开关关闭", not_awake:"当前待机", contact_permission_disabled:"未开放主动邀请",
  resting:"发呆休息中", awaiting_reply:"已有邀请等待回应", source_changed:"内容或来源已变化",
  outside_contact_window:"联系时段外", motive_disabled:"此类邀请未开放", retry_not_due:"尚未到再邀时间",
  contact_capacity:"达到联系次数或冷却限制", contact_delivery_mode:"未选择站内主动消息", mode_disabled:"主动交流模式暂停"};
const decisionLabels = {invite:"现在邀请", later:"留待以后", none:"无需联系", unknown:"未完成判断",
  continue:"继续", wait:"等待", rest:"休息", done:"结束", explore:"展开探索", defer:"暂缓"};
const contactOutcomes = {no_contact:"本窗口未发起联系", intent_recorded:"意图保留，待重新判断",
  invitation_prepared:"简短邀请已准备", delivery_blocked:"当前无法投递，意图保留", not_evaluated:"未收到交流决定"};
function labelOf(labels, key, other = "") {
  return Object.hasOwn(labels, key) ? labels[key] : other;
}

function canManageThoughts(data) {
  return Boolean(data.session_epoch && (thoughtManagement || targetMode === "isolated"));
}

function thoughtAction(label, command, params, sessionEpoch) {
  const button = el("button", "quiet", label);
  button.type = "button";
  const identity = connectionId;
  button.onclick = () => perform(async () => {
    if (!identity || identity !== connectionId || document.hidden) return;
    try {
      await api("thought_action", {...params, session_epoch:sessionEpoch}, {command, connection_id:identity});
    } catch (error) {
      if (identity === connectionId && ["invalid_grant", "connection_changed"].includes(error.code)) {
        connect(null, "Lab 连接已失效，请从 Alice 重新打开。");
      }
      throw error;
    }
    if (identity === connectionId) {
      try { await show("questions"); }
      catch { throw new Error("操作已记录，状态尚未刷新。请同步后核对。"); }
    }
  });
  return button;
}

function thoughtText(body, label, text) {
  if (text) body.append(el("div", "thought-field", label), el("p", "thought-value", text));
}

function paintThoughtHistory(data, out, questions) {
  const manage = canManageThoughts(questions);
  function renderRun(result, body, item) {
    body.append(line("模型调用 / 执行步骤", `${fmt.int(result.model_calls)} 次 / ${fmt.int(result.steps)} 步`));
    thoughtText(body, "结束状态", labelOf(thoughtReasons, result.reason));
    const plan = result.activity_plan;
    if (plan?.detail_state === "unavailable") body.append(emptyNote("选题依据已失效。"));
    if (plan?.detail_state === "loaded") {
      for (const [label, value] of [
        ["决定", labelOf(decisionLabels, plan.choice)], ["思考对象", plan.object],
        ["为什么值得做", plan.value], ["为什么选在现在", plan.why_now],
        ["停止条件", plan.stop_condition], ["下一步", plan.next_action],
        ["本轮变化", plan.result?.change], ["继续判断", plan.result?.reason],
      ]) thoughtText(body, label, value);
      if (plan.result) body.append(line("是否达成目标", plan.result.goal_met ? "已达成" : "未达成"),
        line("继续价值", plan.result.worth_continuing ? "值得继续" : "本轮判断无需继续"));
    }
    const finish = result.finish || {};
    thoughtText(body, "结束决定", labelOf(decisionLabels, finish.decision));
    thoughtText(body, "进展回执", finish.summary);
    thoughtText(body, "结束理由", finish.reason);
    const communication = result.communication || {};
    thoughtText(body, "联系决定", labelOf(decisionLabels, communication.decision));
    thoughtText(body, "联系结果", labelOf(contactOutcomes, communication.outcome));
    thoughtText(body, "联系理由", communication.reason);
    showBlockers(body, communication.blockers);
    if (manage && result.run_status === "paused") {
      body.append(thoughtAction("继续探索（调用模型）", "resume", {run_id:item.id}, questions.session_epoch));
    }
  }

  function showBlockers(body, items) {
    thoughtText(body, "等待条件", (items || []).map(key => labelOf(contactBlockers, key, "其他宿主条件")).join("、"));
  }
  function renderContact(kind, result, body, item) {
    const state = result.state;
    body.append(line("当前状态", labelOf(thoughtStates, state, "状态未记录")));
    thoughtText(body, "话题", result.topic);
    thoughtText(body, kind === "invitation" ? "邀请原文" : "交流内容", result.invitation_text || result.message);
    thoughtText(body, "联系理由", result.reason);
    thoughtText(body, "延期或撤销原因", labelOf(thoughtReasons, result.deferred_reason));
    showBlockers(body, result.blockers);
    for (const [key, label] of [["prepared_at", "准备时间"], ["delivered_at", "送达时间"],
      ["expires_at", "到期时间"], ["next_eligible_at", "下次可判断时间"]]) {
      if (result[key]) body.append(line(label, fmt.time(result[key])));
    }
    if (!manage) return;
    const ref = {id:item.id, version:item.version}, actions = el("div", "thought-actions");
    const add = (label, command, params = ref) => actions.append(thoughtAction(label, command, params, questions.session_epoch));
    if (kind === "invitation" && state === "awaiting_reply") {
      add("稍后再聊", "contact_reply", {...ref, decision:"defer"});
      add("不聊这个", "contact_reply", {...ref, decision:"decline"});
    }
    if (kind === "intent" && state === "active") add("结束该意图", "intent_cancel");
    if (kind === "contact" && ["pending_next_chat", "queued", "needs_review", "incorporating"].includes(state)) {
      add("撤销待发", "contact_cancel");
    }
    if (actions.hasChildNodes()) body.append(actions);
  }

  function entry(kind, item, title) {
    const params = {kind, id:String(item.id)};
    if (item.version != null) params.version = String(item.version);
    const meta = [labelOf(thoughtStates, item.status || item.state, "状态未记录"), fmt.time(item.updated_at)]
      .join(" · ");
    return observedEntry(title, meta, "thought_detail", params,
      (result, body) => kind === "run" ? renderRun(result, body, item) : renderContact(kind, result, body, item));
  }
  function section(title, list, render, empty) {
    const content = el("div", "rows");
    if (!list.length) content.append(emptyNote(empty));
    content.append(...list.slice(0, 6).map(render));
    if (list.length > 6) {
      const more = el("div", "rows");
      more.append(...list.slice(6).map((item, index) => render(item, index + 6)));
      content.append(disclosure("查看更多", `另有 ${list.length - 6} 条`, more, null, true));
    }
    return disclosure(title, `${list.length} 条`, content);
  }
  out.append(section("最近探索", data.runs || [], (item, index) =>
    entry("run", item, `第 ${index + 1} 次 · ${labelOf(modes, item.activity, "探索")}`),
    "暂无探索记录。"));

  const invites = el("div", "rows");
  for (const wait of data.waits || []) invites.append(line("等待你方便时再联系", wait.resume_at
    ? `${fmt.time(wait.resume_at)} 后重新判断`
    : "收到相关回应后重新判断"));
  invites.append(section("邀请记录", data.invitations || [], (item, index) => entry("invitation", item, `邀请 · ${index + 1}`),
    "暂无邀请。"));
  invites.append(section("联系意图", data.intents || [], (item, index) => entry("intent", item, `联系意图 · ${index + 1}`),
    "暂无联系意图。"));
  out.append(disclosure("邀请与联系", `${(data.invitations || []).length} 次邀请 · ${(data.intents || []).length} 项意图`, invites));
  out.append(section("旧版主动交流记录", data.contacts || [], (item, index) => entry("contact", item, `旧版联系 · ${index + 1}`),
    "暂无旧版记录。"));
}

function renderStanceContent(item, parent) {
  parent.append(node("pre", item.content + (item.truncated ? "\n…（只展示开头）" : "")));
}

function clearThoughtWatch() {
  if (!thoughtWatch) return;
  clearTimeout(thoughtWatch.timer);
  thoughtWatch.controller?.abort();
  thoughtWatch = null;
}

function watchThoughts(value, output, identity) {
  const watch = {signature:JSON.stringify(value), timer:null, controller:null};
  thoughtWatch = watch;
  const current = () => thoughtWatch === watch && connectionId === identity
    && page === "dashboard" && topic === "questions" && !document.hidden;
  async function check() {
    if (!current()) return;
    const controller = new AbortController();
    watch.controller = controller;
    const timeout = setTimeout(() => controller.abort(), BODY_CHECK_MS);
    try {
      const {result} = await api("observe", {}, {topic:"questions", connection_id:identity}, controller.signal);
      if (!current()) return;
      if (result.status !== "ok") throw new Error("无法核对思想记录。");
      const signature = JSON.stringify(result);
      if (signature !== watch.signature) {
        watch.signature = signature;
        if (output.contains(detailRead?.box)) clearObservedDetail();
        output.replaceChildren();
        paintQuestions(result, output);
      }
    } catch (err) {
      if (!current()) return;
      if (["invalid_grant", "connection_changed"].includes(err.code)) {
        connect(null, "观察连接已失效，请从 Alice 重新打开。");
      } else {
        watch.signature = "";
        if (output.contains(detailRead?.box)) clearObservedDetail();
        output.replaceChildren(emptyNote("正在重新核对思想记录。"));
      }
    } finally {
      clearTimeout(timeout);
      if (current()) watch.timer = setTimeout(check, BODY_CHECK_MS);
    }
  }
  watch.timer = setTimeout(check, BODY_CHECK_MS);
}

function receiptTokens(receipt) {
  const token = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const prompt = token(receipt.usage?.prompt), completion = token(receipt.usage?.completion);
  const total = prompt == null && completion == null ? null : (prompt ?? 0) + (completion ?? 0);
  return {prompt, completion, total, complete: prompt != null && completion != null && receipt.usage_state !== "partial_receipt"};
}

function tokenCount(value, complete = true) {
  return value == null ? "未知" : (complete ? "" : "已知 ") + fmt.int(value);
}

function summarizeTokens(items) {
  const totals = {prompt:null, completion:null, total:null, complete:0};
  for (const item of items) {
    const used = receiptTokens(item);
    for (const key of ["prompt", "completion", "total"]) {
      if (used[key] != null) totals[key] = (totals[key] ?? 0) + used[key];
    }
    if (used.complete) totals.complete++;
  }
  return totals;
}

function usageTrend(items, totals) {
  const trend = card("Token 用量趋势", "点柱查看输入和输出用量。");
  if (!items.length) {
    trend.body.append(emptyNote("还没有调用回执。"));
    return trend.box;
  }
  const receipts = items.map(receiptTokens);
  const scale = Math.max(1, ...receipts.map(used => used.total ?? 0));
  const plot = el("div", "cols usage-cols");
  const inspected = el("p", "mini-hint");
  inspected.setAttribute("role", "status");
  inspected.hidden = true;
  for (const [index, used] of receipts.entries()) {
    const item = items[index];
    const button = el("button", "usage-column");
    button.type = "button";
    button.setAttribute("aria-pressed", "false");
    if (used.total != null && !used.complete) button.classList.add("usage-partial");
    const description = used.total == null ? "用量未知"
      : `${tokenCount(used.total, used.complete)} Token · 输入 ${tokenCount(used.prompt)} · 输出 ${tokenCount(used.completion)}`;
    button.title = `${fmt.clock(item.ts)} · ${purposeLabel(item.purpose)} · ${description}`;
    button.setAttribute("aria-label", `第 ${index + 1} 次 · ${button.title}`);
    for (const [key, className] of [["prompt", "usage-input"], ["completion", "usage-output"]]) {
      if (!used[key]) continue;
      const segment = el("span", className);
      segment.style.height = `${100 * used[key] / scale}%`;
      button.append(segment);
    }
    if (!used.total) button.append(el("span", used.total == null ? "usage-unknown" : "usage-zero"));
    button.onclick = () => {
      plot.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-pressed", "true");
      inspected.textContent = button.title;
      inspected.hidden = false;
    };
    plot.append(button);
  }
  const axis = el("div", "axis");
  axis.append(node("span", fmt.clock(items[0].ts)), node("span", fmt.clock(items.at(-1).ts)));
  const legend = el("div", "legend");
  const marks = [
    ["usage-input", `输入 ${tokenCount(totals.prompt)}`],
    ["usage-output", `输出 ${tokenCount(totals.completion)}`]
  ];
  if (receipts.some(used => used.total == null)) marks.push(["usage-unknown", "用量未知"]);
  if (receipts.some(used => used.total != null && !used.complete)) marks.push(["usage-partial", "部分回执"]);
  for (const [cls, text] of marks) {
    const item = node("span");
    item.append(el("span", `dot ${cls}`), node("span", text));
    legend.append(item);
  }
  trend.body.append(plot, axis, legend, inspected);
  return trend.box;
}

function paintOverview(requests, calls, out) {
  const attempts = (calls.items || []).slice().reverse();
  const recent = requests.requests || [];
  const totals = summarizeTokens(attempts);
  const finished = recent.filter(request => request.finished).length;
  const latest = recent[0];
  const sizes = recent.map(request => request.calls.at(-1)?.messages?.total_chars ?? null);
  const available = sizes.filter(size => size != null);
  const peak = available.length ? Math.max(...available) : null;
  const failed = attempts.filter(attempt => attempt.status && attempt.status !== "ok").length;
  out.append(kpis([
    {label:"近期上下文请求", value:fmt.int(recent.length), hint:`${finished} 个已结束`},
    {label:"近期模型尝试", value:fmt.int(attempts.length), hint:`${failed} 次未成功`},
    {label:"已记录 Token", value:tokenCount(totals.total, totals.complete === attempts.length),
      hint:`完整回执 ${totals.complete}/${attempts.length} 次`},
    {label:"发送文本峰值", value:peak == null ? "—" : `${fmt.int(peak)} 字`,
      hint:latest ? "各请求末次调用的记录字数" : "暂无请求"},
  ]));
  const recentCard = card("最近的上下文请求", "点一条查看输入构成和稿面。");
  const list = el("ul", "request-list");
  for (const [index, request] of recent.slice(0, 5).entries()) {
    const row = node("li"), button = el("button", "request-link");
    button.type = "button";
    const detail = el("span", "request-link-title");
    detail.append(node("b", `请求 ${index + 1}`));
    if (index === 0) detail.append(pill("最新"));
    detail.append(el("span", "request-link-time", fmt.time(request.first_event_at)));
    const count = sizes[index];
    const measure = el("span", "request-link-count");
    measure.append(node("b", count == null ? "—" : `${fmt.int(count)} 字`),
      node("small", `${request.calls.length} 次调用`));
    const arrow = el("span", "request-link-arrow", "→");
    arrow.setAttribute("aria-hidden", "true");
    button.append(detail, measure, arrow);
    button.onclick = () => load("context", request.request_id);
    row.append(button);
    list.append(row);
  }
  recentCard.body.append(recent.length ? list : emptyNote("暂时没有上下文请求。"));
  const all = el("button", "module-link", "打开上下文");
  all.type = "button";
  all.onclick = () => load("context");
  recentCard.body.append(all);
  const trend = usageTrend(attempts, totals);
  const callsLink = el("button", "module-link", "查看模型调用");
  callsLink.type = "button";
  callsLink.onclick = () => load("calls");
  trend.querySelector(".card-body").append(callsLink);
  const grid = gridOf([trend, recentCard.box]);
  grid.classList.add("overview-grid");
  out.append(grid);
}

function paintCalls(v, out) {
  const latest = v.items || [];
  const items = latest.slice().reverse();
  const failed = items.filter((i) => i.status && i.status !== "ok").length;
  const totals = summarizeTokens(items);
  const coverage = `完整回执 ${totals.complete}/${items.length} 次`;
  const durations = items.map((i) => i.duration_ms).filter((n) => typeof n === "number").sort((a, b) => a - b);
  const median = durations.length ? durations[Math.floor(durations.length / 2)] : null;

  out.append(kpis([
    {label:"调用尝试", value: fmt.int(items.length), hint:"含重试与回退"},
    {label:"未成功", value: fmt.int(failed), hint:"失败或取消"},
    {label:"最近总消耗 · Token", value: tokenCount(totals.total, totals.complete === items.length), hint: coverage},
    {label:"中位耗时", value: fmt.dur(median)},
  ]));

  const peak = Math.max(...items.map((i) => i.duration_ms || 0), 1);
  const useLog = peak > Math.max(median || 1, 1) * 5 && peak > 20000;
  const heightOf = (value) => useLog
    ? Math.log10(1 + Math.max(0, value)) / Math.log10(1 + peak)
    : Math.max(0, value) / peak;
  const trendCard = card("耗时趋势", useLog
    ? `对数刻度 · 峰值 ${fmt.dur(peak)}` : "虚线标记中位耗时。");
  if (!items.length) trendCard.body.append(emptyNote("还没有调用回执。"));
  else {
    const cols = el("div", "cols");
    for (const item of items) {
      const bar = el("div", "col-bar");
      bar.style.height = Math.max(2, heightOf(item.duration_ms || 0) * 100) + "%";
      bar.style.background = item.status && item.status !== "ok" ? C[4] : item.attempt > 1 ? C[2] : C[1];
      bar.title = `${fmt.clock(item.ts)} · ${purposeLabel(item.purpose)} · ${fmt.dur(item.duration_ms)}${item.status && item.status !== "ok" ? " · " + (callStatusLabels[item.status] || "状态未知") : ""}`;
      cols.append(bar);
    }
    if (median) {
      const ref = el("div", "ref");
      ref.style.bottom = (heightOf(median) * 100).toFixed(1) + "%";
      ref.append(el("span", "ref-lab", "中位 " + fmt.dur(median)));
      cols.append(ref);
    }
    trendCard.body.append(cols);
    const axis = el("div", "axis");
    axis.append(node("span", fmt.clock(items[0].ts)), node("span", fmt.clock(items[items.length - 1].ts)));
    trendCard.body.append(axis);
    const legend = el("div", "legend");
    for (const [color, text] of [[C[1], "成功"], [C[2], "重试"], [C[4], "失败/取消"]]) {
      const s = el("span"), dot = el("span", "dot");
      dot.style.background = color; s.append(dot, node("span", text)); legend.append(s);
    }
    trendCard.body.append(legend);
  }
  const distribution = card("耗时分布", "按单次耗时统计调用次数。");
  distribution.body.append(durations.length
    ? histogram(durations, [1000, 3000, 10000, 30000], ["<1s", "1–3s", "3–10s", "10–30s", "≥30s"])
    : emptyNote("还没有带耗时的回执。"));

  function byUsageGroup(keyFor) {
    const groups = new Map();
    for (const item of items) {
      const key = keyFor(item);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    return [...groups].sort((a, b) => b[1].length - a[1].length).map(([key, group]) => {
      const used = summarizeTokens(group);
      const usage = used.total == null ? "用量未知" : tokenCount(used.total, used.complete === group.length) + " Token";
      return {key, count:group.length, usage};
    });
  }
  const purposes = byUsageGroup(i => i.purpose || "unspecified");
  const purposeCard = card("用途分布", "一格代表一次调用；颜色是用途，悬停看时间与耗时。");
  purposeCard.body.append(items.length
    ? unitGrid(items.map((i) => ({
        color:purposeColor(i.purpose),
        title:`${fmt.clock(i.ts)} · ${purposeLabel(i.purpose)} · ${fmt.dur(i.duration_ms)}`,
      })), `${items.length} 次调用的用途`)
    : emptyNote("暂无调用。"));
  if (items.length) {
    const used = el("div", "legend");
    for (const {key, count, usage} of purposes) {
      const item = el("span"), dot = el("span", "dot");
      dot.style.background = purposeColor(key);
      item.append(dot, node("span", `${purposeLabel(key)} ${count} 次 · ${usage}`));
      used.append(item);
    }
    purposeCard.body.append(used);
  }

  const models = byUsageGroup(i => i.model || "未知");
  const modelCard = card("模型分布", "回执里报告的模型；点越靠右，调用越多。");
  modelCard.box.classList.add("model-distribution");
  modelCard.body.append(models.length
    ? lollipop(models.map(({key, count, usage}) => ({
        label:key, value:count, color:C[1], note:`${count} 次 · ${usage}`})))
    : emptyNote("暂无模型回执。"));

  const trends = gridOf([usageTrend(items, totals), trendCard.box]);
  trends.classList.add("model-trends");
  const summary = gridOf([purposeCard.box, modelCard.box, distribution.box]);
  summary.classList.add("model-summary");
  out.append(trends, summary);
  if (latest.length) {
    const content = el("div", "call-receipts");
    content.append(table(
      ["序号", "时间", "用途", "模型", "状态", "耗时", "总 Token", "输入", "输出"],
      latest.map((receipt, index) => {
        const used = receiptTokens(receipt);
        return [index + 1, fmt.time(receipt.ts), purposeLabel(receipt.purpose), receipt.model || "未知",
          callStatusLabels[receipt.status] || "未知", fmt.dur(receipt.duration_ms),
          tokenCount(used.total, used.complete), tokenCount(used.prompt), tokenCount(used.completion)];
      }), {cards:true}));
    if (v.pending_dropped) content.append(el("p", "note", `有 ${v.pending_dropped} 条旧回执未能保留。`));
    content.append(dataDetails("查看记录明细", latest));
    out.append(disclosure("调用明细", `${latest.length} 次尝试`, content, "按时间倒序。每行对应一次尝试。"));
  }
}

function personaFields(items) {
  const fields = new Map();
  for (const item of items) {
    const title = item.title?.trim() || "无标题内容";
    if (!fields.has(title)) fields.set(title, node("ol"));
    const entry = el("div", "persona-item");
    if (item.reason) entry.append(el("p", "card-sub", item.reason));
    entry.append(el("p", "persona-text", item.text));
    const row = node("li");
    row.append(entry);
    fields.get(title).append(row);
  }
  const list = el("div", "persona-fields");
  const compareCounts = fields.size > 1;
  for (const [title, content] of fields) {
    const count = content.childElementCount;
    const field = disclosure(title, compareCounts ? `${fmt.int(count)} 条` : "", content, null, true);
    field.classList.add("persona-field");
    if (compareCounts) {
      const track = el("span", "persona-field-track");
      track.setAttribute("aria-hidden", "true");
      track.title = `本列表 ${fmt.int(items.length)} 条中的 ${fmt.int(count)} 条`;
      const bar = el("span", "persona-field-bar");
      bar.style.width = `${count / items.length * 100}%`;
      track.append(bar);
      field.querySelector(".more-meta").prepend(track);
    }
    list.append(field);
  }
  return list;
}

function personaScenes(scenes) {
  const list = el("div", "persona-scenes");
  for (const [index, scene] of scenes.entries()) {
    const body = node("div");
    if (scene.condition) {
      const condition = disclosure("触发线索", "", el("p", "persona-text", scene.condition), null, true);
      condition.classList.add("persona-field");
      body.append(condition);
    }
    body.append(scene.items.length ? personaFields(scene.items) : emptyNote("这个场景需要的内容已在常驻中。"));
    list.append(disclosure(scene.title, `场景 ${index + 1}`, body, null, true));
  }
  return list;
}

function paintPersona(data, out) {
  if (!data.available) {
    const current = card("当前人格");
    current.body.append(emptyNote("安装人格后，可在这里查看常驻、场景按需和未采用的材料。"));
    out.append(current.box);
    return;
  }
  if (data.fallback) out.append(el("p", "note", "按需装配当前不可用，对话会使用完整投影。"));
  if (!data.mode) out.append(el("p", "note", "当前配置没有可用的人格投影。"));
  const canRead = ["body", "isolated"].includes(targetMode);
  if (!canRead) out.append(emptyNote("在 Alice 的「外部观察 → 正文观察」点击「打开 Lab 并留存正文」即可查看。"));
  const groups = [
    {key:"resident", title:"常驻", unit:"条", empty:"当前没有常驻表达材料。"},
    {key:"scenes", title:"场景按需", unit:"个场景", empty:data.mode === "full"
      ? "当前使用完整投影，采用的表达都在「常驻」中。" : "当前没有可按需读取的场景。"},
    {key:"unused", title:"未采用", unit:"条", empty:"当前没有未采用的表达材料。"},
  ];
  for (const group of groups) {
    const count = data.counts[group.key];
    const wrap = node("div"), body = node("div"), status = el("p", "persona-read-status");
    status.setAttribute("role", "status");
    wrap.append(status, body);
    const box = disclosure(group.title, `${count} ${group.unit}`, wrap);
    box.classList.add("persona-group");
    box.addEventListener("toggle", () => {
      if (!box.open) {
        if (personaRead?.box === box) clearPersonaDocument();
        return;
      }
      if (!count) body.replaceChildren(emptyNote(group.empty));
      else if (!canRead) body.replaceChildren(emptyNote("正文尚未授权。"));
      else readPersonaGroup(group.key, box, body, status, data.revision);
    });
    out.append(box);
  }
}

function paintTools(data, out) {
  const catalogue = data.catalogue || [];
  const purposes = new Map(catalogue.map(item => [item.command, item]));
  const recent = data.requests || [];
  const requestNumbers = new Map(recent.map((request, index) => [request.request_id, index + 1]));
  const requests = recent.filter(request => request.calls.length || request.tool_receipts.length);
  const statuses = {entered:"已进入执行", returned:"已返回回执", rejected:"已拒绝", skipped:"未执行", interrupted:"执行中断"};
  const reasons = {capability_not_available:"本次调用未开放该工具", invalid_arguments:"参数校验未通过",
    exploration_policy:"后台探索规则拒绝", memory_changed:"记忆或历史资料变更", persona_changed:"人格资料变更",
    growth_changed:"人格或前情依据变更", worker_source_changed:"协作资料撤回或失效", source_changed:"联网来源失效"};
  const execution = card("工具执行");
  if (!requests.length) execution.body.append(emptyNote("还没有带调用记录的请求。"));
  else {
    const filter = node("label", "选择请求");
    const select = node("select");
    for (const [index, request] of requests.entries()) {
      const channel = request.scope === "qq-owner" ? "QQ" : "本机";
      const option = node("option", `请求 ${requestNumbers.get(request.request_id)} · ${fmt.time(request.first_event_at)} · ${channel} · ${request.calls.length} 次模型调用`);
      option.value = String(index);
      select.append(option);
    }
    filter.append(select);
    const result = node("div");
    execution.body.append(filter, result);
    const update = () => {
      const request = requests[Number(select.value)];
      const calls = request.calls.map((call, i) => [call, `第 ${i + 1} 次 · ${purposeLabel(call.purpose)}`]);
      const names = new Map(calls.map(([call, name]) => [call.call_id, name]));
      const receipts = new Map();
      for (const receipt of request.tool_receipts) receipts.set(`${receipt.call_id}/${receipt.ordinal}`, receipt);
      const entries = [...receipts.values()];
      result.replaceChildren(kpis([
        {label:"开放过的工具", value:new Set(request.calls.flatMap(call => call.tools)).size},
        {label:"有回执的工具请求", value:entries.length || "—"},
        {label:"拒绝或跳过", value:entries.length ? entries.filter(item => ["rejected", "skipped"].includes(item.state)).length : "—"}
      ]));
      if (entries.length) {
        result.append(disclosure("执行回执", `${entries.length} 条`, table(
          ["序号", "模型调用", "工具", "结果", "说明"],
          entries.map((item, index) => [index + 1, names.get(item.call_id) || "调用未留存", labels.tool(item.command),
            item.state === "entered" && request.finished ? "未收齐回执" : statuses[item.state] || "状态未知",
            reasons[item.reason] || (item.reported_problem ? "回执报告未完成或拒绝" :
              item.result_chars == null ? "" : `${fmt.int(item.result_chars)} 字回执`)]), {cards:true})));
      } else result.append(emptyNote("本请求没有工具执行回执。可展开各次模型调用查看当时开放的工具。"));
      for (const [call, title] of calls) {
        const tools = el("div", "rows");
        for (const [index, command] of call.tools.entries()) {
          tools.append(line(`${index + 1}. ${labels.tool(command)}`, purposes.get(command)?.summary || ""));
        }
        if (!call.tools.length) tools.append(emptyNote("本次未开放工具。"));
        result.append(disclosure(title, `${call.tools.length} 项开放`, tools, null, true));
      }
    };
    select.onchange = update;
    update();
  }
  out.append(execution.box);
  const groups = {ordinary:"常用工具", search:"联网搜索", source_recall:"来源与见闻检索", memory:"记忆",
    history:"历史对话", reply_detail:"回复细节", workspace:"跨轮工作集", persona:"人格材料", worker:"协作",
    learning:"见闻与观点", thought:"思想与探索"};
  const inventory = el("div", "rows");
  for (const [group, title] of Object.entries(groups)) {
    const tools = catalogue.filter(item => item.group === group);
    if (tools.length) inventory.append(disclosure(title, `${tools.length} 项`,
      table(["序号", "能力", "用途"], tools.map((item, index) => [index + 1, labels.tool(item.command), item.summary]), {cards:true}), null, true));
  }
  out.append(disclosure("能力注册表", `${catalogue.length} 项`, inventory, "登记的能力按实际请求开放。"));
}

function clearObservedDetail(message = "") {
  if (!detailRead) return;
  const request = detailRead;
  detailRead = null;
  clearTimeout(request.timer);
  request.controller?.abort();
  request.body.replaceChildren();
  if (message) request.body.append(emptyNote(message));
  else request.box.open = false;
}

const sourceDetails = new Set(["candidate_detail", "source_detail", "insight_detail", "learning_detail"]);
function canReadDetail(detail) {
  return ["body", "isolated"].includes(targetMode) || (targetMode === "thoughts" && detail === "thought_detail")
    || (targetMode === "sources" && sourceDetails.has(detail));
}

function observedEntry(title, meta, detail, params, render, privateTitle = false) {
  if (!canReadDetail(detail)) return line(title, meta);
  const body = node("div");
  const box = disclosure(title, meta, body, null, true);
  box.classList.add("observed-entry");
  box.addEventListener("toggle", () => {
    if (box.open) readObservedDetail(detail, params, box, body, render, privateTitle);
    else if (detailRead?.box === box) clearObservedDetail();
  });
  return box;
}

function readObservedDetail(detail, params, box, body, render, privateTitle) {
  clearObservedDetail();
  if (!connectionId || document.hidden || !canReadDetail(detail)) return;
  const identity = connectionId;
  const request = {box, body, timer:null, controller:null, last:null};
  detailRead = request;
  body.replaceChildren(emptyNote("正在读取…"));
  const current = () => detailRead === request && connectionId === identity && box.isConnected && box.open && !document.hidden;
  async function read() {
    const controller = new AbortController();
    request.controller = controller;
    const timeout = setTimeout(() => controller.abort(), BODY_CHECK_MS);
    try {
      const {result} = await api("observe", params, {topic:detail, connection_id:identity}, controller.signal);
      if (!current()) return;
      if (result.status !== "ok") throw new Error(result.error || "暂时无法核对资料状态。");
      if (!result.available) {
        if (privateTitle) box.querySelector(".more-title").textContent = "记录已变更";
        clearObservedDetail(privateTitle ? "记录已变化或来源已失效，刷新后查看。" : "内容已失效或已撤回。");
        return;
      }
      const signature = JSON.stringify(result);
      if (signature !== request.last) {
        request.last = signature;
        body.replaceChildren();
        render(result, body);
      }
      request.timer = setTimeout(read, BODY_CHECK_MS);
    } catch (error) {
      if (!current()) return;
      if (["invalid_grant", "connection_changed"].includes(error.code)) connect(null, "观察连接已失效，请从 Alice 重新打开。");
      else clearObservedDetail(error.name === "AbortError" ? "读取超时，请重新展开。" : error.message);
    } finally {
      clearTimeout(timeout);
    }
  }
  read();
}

function renderSourceDetail(result, body) {
  function summary(source, parent) {
    if (source.url) {
      const link = node("a", source.title || "打开原网页");
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      parent.append(link);
    } else if (source.title) parent.append(el("p", "card-sub", source.title));
    if (source.coverage) parent.append(el("p", "card-sub", `读取范围 · ${source.coverage}`));
    if (source.uncertainty) parent.append(el("p", "card-sub", `不确定之处 · ${source.uncertainty}`));
  }
  summary(result, body);
  if (result.platform === "wikipedia") {
    const licence = node("a", "CC BY-SA 4.0");
    licence.href = "https://creativecommons.org/licenses/by-sa/4.0/";
    licence.target = "_blank";
    licence.rel = "noopener noreferrer";
    const note = el("p", "card-sub", "维基百科节选 · ");
    note.append(licence);
    body.append(note);
  }
  function paragraph(label, value) {
    if (!value) return;
    const section = el("div", "source-entry");
    section.append(node("h4", label), node("pre", value));
    body.append(section);
  }
  paragraph("关联兴趣", result.interest);
  paragraph("资料摘要", result.summary);
  paragraph("作者的说法", result.author_view);
  paragraph("Alice 的暂时判断", result.interpretation);
  paragraph("可以继续聊", result.question);
  paragraph("价值依据", result.reason);
  paragraph("维护理由", result.retention_reason);
  if (result.text) {
    const text = result.text + (result.truncated ? "\n…（只展示开头）" : "");
    if (Object.hasOwn(result, "summary")) paragraph("取得的原文依据", text);
    else body.append(node("pre", text));
  }
  if (result.insight_ids?.length) body.append(el("p", "card-sub", `关联见闻 · ${result.insight_ids.length} 条`));
  if (result.sources?.length) {
    body.append(node("h4", "保存时保留的来源"));
    for (const source of result.sources) {
      const entry = el("div", "source-entry");
      summary(source, entry);
      if (source.excerpt) entry.append(disclosure("已保存的节选", "",
        node("pre", source.excerpt + (source.excerpt_truncated ? "\n…（只展示开头）" : "")), null, true));
      body.append(entry);
    }
  }
}

const discoveryPlatforms = {web:"网页", wikipedia:"维基百科", tieba:"百度贴吧", bilibili:"哔哩哔哩", zhihu:"知乎"};
function discoveryPlatform(platform) {
  return Object.hasOwn(discoveryPlatforms, platform) ? discoveryPlatforms[platform] : "外部资料";
}

function paintDiscoveryActivity(data, out) {
  const stages = {
    queued:"等待开始", starting:"正在准备", running:"正在寻找", plan:"正在选择角度",
    search:"正在搜索", read:"正在读取", interpret:"正在整理", reflect:"正在消化见闻",
    planning:"正在选择角度", searching:"正在搜索", reading:"正在读取", synthesizing:"正在整理",
    bili_search:"正在搜索 B 站", bili_read:"正在读取视频简介", bili_http:"正在访问 B 站",
    tieba_page:"正在读取贴吧回帖", tieba_forum_check:"正在检测吧名",
    browser_search:"正在通过浏览器搜索", browser_read:"正在通过浏览器读取",
    browser_resource:"正在加载浏览器资源", committing:"正在保存",
    completed:"已完成", succeeded:"已完成", skipped:"已跳过", cancelled:"已停止",
    cancelling:"正在停止", draining:"正在收回任务", failed:"未完成", unavailable:"服务不可用", interrupted:"已中断",
  };
  const providers = {native:"站内搜索", browser:"独立浏览器", bing_rss:"Bing RSS", brave:"Brave", searxng:"SearXNG"};
  const biliStages = {device:"匿名设备准备", wbi_keys:"搜索参数准备", search:"视频搜索", video_info:"读取视频简介"};
  const tiebaStages = {search:"搜索公开主帖", read:"读取帖子文字", forum_check:"检测吧名"};
  function run(row, title) {
    const state = (row.state === "running" && stages[row.phase]) || stages[row.state] || "状态未知";
    const meta = [fmt.time(row.started_at), row.finished_at && fmt.dur((row.finished_at - row.started_at) * 1000),
      row.cards != null && `资料 ${fmt.int(row.cards)} 份`].filter(Boolean).join(" · ");
    const detail = el("div", "rows");
    if (row.reason_message) detail.append(el("p", "card-sub", row.reason_message));
    const diagnostic = row.diagnostic || {};
    const counts = row.search_summary?.kind ? row.search_summary : diagnostic;
    if (counts.kind === "search_results") {
      detail.append(line(`${discoveryPlatform(counts.platform)} · ${providers[counts.provider] || "搜索服务"}`,
        `收到 ${counts.received} 条 · 符合范围 ${counts.accepted} 条 · 本轮候选 ${counts.returned} 条`));
      if (counts.rejected || counts.unsupported || counts.duplicates) detail.append(el("p", "card-sub",
        `范围或字段不符 ${counts.rejected} 条 · 不支持 ${counts.unsupported} 条 · 重复 ${counts.duplicates} 条`));
    }
    const stage = (diagnostic.platform === "tieba" ? tiebaStages : biliStages)[diagnostic.stage];
    if (diagnostic.kind !== "search_results" && stage) {
      const meta = [];
      if (Object.hasOwn(diagnostic, "api_code")) meta.push(
        diagnostic.api_code == null ? "平台未返回结果" : diagnostic.api_code === 0 ? "平台返回成功" : "平台返回错误");
      if (diagnostic.verification_required != null) meta.push(diagnostic.verification_required ? "平台要求额外验证" : "未观察到额外验证");
      detail.append(line(stage, meta.join(" · ")));
    }
    const label = `${title} · ${state}`;
    return detail.children.length ? disclosure(label, meta, detail, null, true) : line(label, meta);
  }
  const activity = card("搜索活动", "", {text:data.enabled ? "已开启" : "已暂停", tone:data.enabled ? "ok" : ""});
  const recent = (data.recent || []).filter(row => row.id !== data.task?.id);
  if (data.task) activity.body.append(run(data.task, "当前活动"));
  else activity.body.append(emptyNote("暂无搜索活动。"));
  if (recent.length) {
    const history = el("div", "rows");
    history.append(...recent.map((row, index) => run(row, `第 ${index + 1} 次`)));
    activity.body.append(disclosure("近期活动", `${recent.length} 次`, history, null, true));
  }
  const budget = data.budget || {}, storage = data.storage || {};
  const usage = el("div", "discovery-meters");
  const amount = (n, bytes) => bytes && Number.isFinite(n)
    ? (n / 1048576).toLocaleString("zh-CN", {maximumFractionDigits:2}) : fmt.int(n);
  function meter(label, used, limit, bytes = false) {
    const row = el("div", "discovery-meter");
    const unit = bytes ? " MiB" : "";
    const value = [amount(used, bytes) + unit, limit === null ? "不限" : amount(limit, bytes) + unit].join(" / ");
    row.append(line(label, value));
    if (Number.isFinite(used) && Number.isFinite(limit) && limit > 0) {
      const progress = node("meter");
      progress.max = limit;
      progress.value = Math.min(used, limit);
      progress.setAttribute("aria-label", `${label} ${value}`);
      row.append(progress);
    }
    usage.append(row);
  }
  for (const [key, label] of Object.entries({queries:"查询", models:"后台模型请求", network:"网络尝试",
    bytes:"响应正文", shares:"自动分享", memory_writes:"写入正式见闻"})) {
    meter(label, budget[`${key}_used`], budget[`${key}_limit`], key === "bytes");
  }
  meter("来源内容池", storage.used_bytes, storage.limit_bytes, true);
  activity.body.append(disclosure("用量与容量", budget.day || "", usage,
    data.search_quota_testing ? "搜索额度测试已开启。用量仍在记录。" : "每日用量按北京时间统计。", true));
  out.append(activity.box);
}

function paintSources(data, out) {
  if (!canReadDetail("source_detail")) out.append(el("p", "card-sub",
    "从 Alice 的「联网搜索」打开此页，即可展开阅读资料与见闻。"));
  const statuses = {available:"有效", expired:"已到期", revoked:"已撤回"};
  const tiers = {normal:"一般", high:"较高", low:"较低"};
  const retention = {keep:"继续保留", warehouse:"移入仓库", promote:"保留到长期层", expire:"将遗忘", dependent:"随必要依据遗忘"};
  const candidates = card("找到的资料", "搜索后整理成资料卡的材料。");
  const packets = card("联网资料", "Alice 实际读取并登记的来源。");
  const insights = card("见闻", "已正式保存的外部见闻及其保留依据。");
  function append(parent, list, description, detail, empty) {
    if (!list.length) parent.append(emptyNote(empty));
    const rows = list.map((item, index) => {
      const {title, subtitle} = description(item, index);
      return item.status && item.status !== "available" ? line(title, subtitle)
        : observedEntry(title, subtitle, detail, {id:String(item.id ?? item.memory_id)}, renderSourceDetail);
    });
    parent.append(...rows.slice(0, 10));
    if (rows.length > 10) {
      const more = el("div", "rows");
      more.append(...rows.slice(10));
      parent.append(disclosure("查看更多", `另有 ${rows.length - 10} 条`, more, null, true));
    }
  }
  if (data.candidates) append(candidates.body, data.candidates, (item, index) => ({
    title:`${discoveryPlatform(item.platform)} · ${index + 1}`,
    subtitle:[fmt.time(item.created_at), item.trigger_kind === "chat" ? "聊天查找" : "按兴趣寻找",
      item.disabled ? "已停用" : item.used_at ? "已提供给对话" : "待使用",
      item.expires_at && `到期 ${fmt.time(item.expires_at)}`].filter(Boolean).join(" · ")
  }), "candidate_detail", "暂无找到的资料。");
  append(packets.body, data.packets || [], (item, index) => ({
    title:`${discoveryPlatform(item.platform)} · ${index + 1}`,
    subtitle:`${fmt.time(item.created_at)} · ${statuses[item.status] || "状态未知"}${item.expires_at ? ` · 到期 ${fmt.time(item.expires_at)}` : ""}`
  }), "source_detail", "暂无联网资料。");
  append(insights.body, data.insights || [], (item, index) => ({
    title:`见闻 ${index + 1}`,
    subtitle:[fmt.time(item.created_at), layerLabels[item.layer], tiers[item.value_tier]].filter(Boolean).join(" · ")
  }), "insight_detail", "暂无有效见闻。");
  if (data.review) {
    const preview = el("div", "rows");
    append(preview, data.review, (item, index) => ({
      title:`待复核见闻 ${index + 1}`,
      subtitle:[retention[item.retention_action] || "等待复核", item.compression && labels.scalar(item.compression, "state")]
        .filter(Boolean).join(" · ")
    }), "learning_detail", "暂无可复核的见闻。");
    insights.body.append(disclosure("见闻维护预览", `${data.review.length} 条`, preview,
      "保留决定随价值、实际使用和来源有效期变化。", true));
  }
  if (data.candidates) out.append(candidates.box);
  if (data.activity) paintDiscoveryActivity(data.activity, out);
  out.append(packets.box, insights.box);
}

/* ---------- 页面装配 ---------- */
const topics = {
  overview: {title:"运行总览", sub:"最多展示近期 12 个上下文请求、40 次模型尝试。"},
  schedule: {title:"调度权重", sub:"谁在决定 Alice 接下来做什么，以及为什么。"},
  context: {title:"上下文", sub:"每次请求装了什么、装了多少；完整观测器另有入口。"},
  memory: {title:"记忆", sub:"三层记忆的存量、使用与期限状态。"},
  questions: {title:"思想与探索", sub:"查看疑问、思辨、探索进展和联系记录。"},
  calls: {title:"模型调用", sub:"每次调用的耗时、用量与去向。"},
  tools: {title:"工具层", sub:"查看每次模型调用开放的能力和宿主记录的执行结果。"},
  sources: {title:"联网资料与见闻", sub:"查看找到的资料、搜索活动与用量，以及已保存的见闻。"},
  persona_library: {title:"人格导入", sub:"当前人格在本机聊天中的使用方式。"},
};
const topicSelect = byId("topic-select");
for (const button of document.querySelectorAll("#topics button")) {
  topicSelect.add(new Option(button.textContent, button.dataset.topic));
}
topicSelect.onchange = () => load(topicSelect.value);

function setPage(next) {
  if (next !== "dashboard") {
    clearMemoryBody();
    clearPersonaDocument();
    clearObservedDetail();
    clearThoughtWatch();
  }
  page = next;
  const connected = Boolean(targetMode);
  byId("gate").hidden = next !== "gate";
  byId("observe").hidden = next !== "dashboard";
  byId("controls").hidden = next !== "bench";
  byId("refresh").hidden = next !== "dashboard";
  byId("bench-body").hidden = targetMode !== "isolated";
  byId("bench-note").hidden = targetMode === "isolated";
  byId("bench-entry").hidden = targetMode !== "isolated";
  topicSelect.disabled = !connected;
  topicSelect.value = topic;
  document.querySelector("main").classList.toggle("embedded", next === "dashboard" && topic === "context");
  document.querySelectorAll("#topics button").forEach((btn) => {
    btn.disabled = !connected;
    btn.setAttribute("aria-pressed", String(next === "dashboard" && btn.dataset.topic === topic));
  });
  if (next === "dashboard") {
    byId("page-title").textContent = topics[topic]?.title || "运行数据";
    byId("page-sub").textContent = topics[topic]?.sub || "";
  } else if (next === "bench") {
    byId("page-title").textContent = "测试台";
    byId("page-sub").textContent = "在隔离实例中执行测试。";
  } else {
    byId("page-title").textContent = "连接 Alice";
    byId("page-sub").textContent = "观察日常 Alice，或启动独立测试实例。";
  }
}
function feedback(message, bad = false) {
  const box = byId("feedback");
  box.className = bad ? "error" : "";
  box.textContent = message;
}
function stamp() {
  loadedAt = new Date();
  byId("stamp").textContent = loadedAt.toLocaleTimeString("zh-CN", {hour:"2-digit", minute:"2-digit", second:"2-digit"}) + " 更新";
}
async function show(next = topic, requestId = null) {
  const revision = ++viewRevision;
  if (thoughtWatch) byId("observations").replaceChildren();
  clearThoughtWatch();
  if (next !== "memory") clearMemoryBody();
  clearPersonaDocument();
  clearObservedDetail();
  if (next !== "context") {
    const output = byId("observations");
    const changed = next !== topic || !output.childElementCount;
    unmountContext();
    topic = next;
    output.hidden = false;
    byId("body-controls").hidden = true;
    setPage("dashboard");
    const pending = changed ? emptyNote("正在读取…") : null;
    if (pending) output.replaceChildren(pending);
    const identity = connectionId;
      const current = () => connectionId === identity && revision === viewRevision;
    const read = async key => {
      // 切离上下文时，刚发出的观测请求仍可能短暂占用 Lab 读通道。
      for (let retries = 0; current(); retries++) {
            try {
          const {result} = await api("observe", {}, {topic:key, connection_id:identity});
          if (result?.status && result.status !== "ok") {
            const error = new Error(result.error || "数据暂不可读，请稍后再试");
            error.code = result.status;
            throw error;
          }
          return result;
        } catch (error) {
          if (error.code !== "busy" || retries >= 4) throw error;
          await new Promise(resolve => setTimeout(resolve, 120 * 2 ** retries));
        }
      }
      return null;
    };
    let value, overviewCalls;
    try {
      value = await read(next === "overview" ? "context" : next);
      if (!current()) return;
      if (next === "overview") overviewCalls = await read("calls");
      if (!current()) return;
    } finally {
      pending?.remove();
    }
    output.replaceChildren();
    byId("body-controls").hidden = !(next === "memory" && ["body", "isolated"].includes(targetMode));
    if (next === "overview") paintOverview(value, overviewCalls, output);
    else if (next === "schedule") paintSchedule(value, output);
    else if (next === "memory") paintMemory(value, output);
    else if (next === "questions") {
      if (!document.hidden) {
        const questions = el("div", "thought-list");
        const history = el("div", "thought-list");
        output.append(questions, history);
        paintQuestions(value, questions);
        if (canReadDetail("thought_detail")) watchThoughts(value, questions, identity);
            try {
          const result = await read("thought_history");
          if (!current() || !history.isConnected) return;
          paintThoughtHistory(result, history, value);
        } catch (error) {
          if (identity !== connectionId || revision !== viewRevision || !history.isConnected) return;
          if (["invalid_grant", "connection_changed"].includes(error.code)) throw error;
          history.append(emptyNote(error.code === "invalid_read" ? "此版本 Alice 尚未提供活动与联系记录。" : error.message));
        }
      }
    }
    else if (next === "calls") paintCalls(value, output);
    else if (next === "tools") paintTools(value, output);
    else if (next === "sources") paintSources(value, output);
    else if (next === "persona_library") paintPersona(value, output);
    else output.append(dataDetails("查看记录明细", value));
    stamp();
    return;
  }
  topic = "context";
  byId("observations").replaceChildren();
  byId("body-controls").hidden = true;
  setPage("dashboard");
  mountContext(requestId);
  stamp();
}
async function load(next = topic, requestId = null) {
  if (!targetMode) return;
  const revision = viewRevision + 1;
  byId("observe").classList.add("busy");
  byId("refresh").disabled = true;
  try {
    await show(next, requestId);
    if (revision === viewRevision) feedback("");
  } catch (err) {
    if (revision !== viewRevision) return;
    feedback(next === "persona_library" && err.code === "invalid_read"
      ? "当前 Alice 版本尚未提供人格卡片，请更新后重连。" : err.message, true);
    if (["invalid_grant", "connection_changed"].includes(err.code)) connect(null, "观察连接已失效，请重新连接。");
  } finally {
    if (revision === viewRevision) {
      byId("observe").classList.remove("busy");
      byId("refresh").disabled = false;
      topicSelect.value = topic;
    }
  }
}
async function perform(operation, success = "已完成。") {
  if (working) return;
  working = true;
  document.querySelectorAll("button").forEach((button) => { button.disabled = true; });
  feedback("处理中…");
  try {
    await operation();
    feedback(success);
  } catch (err) {
    feedback(err.message, true);
  } finally {
    working = false;
    document.querySelectorAll("button").forEach((button) => { button.disabled = false; });
    setPage(page);
  }
}
function connect(mode, message, url) {
  unmountContext();
  clearMemoryBody();
  clearPersonaDocument();
  clearObservedDetail();
  clearThoughtWatch();
  clearTimeout(grantExpiry);
  connectionId = null;
  targetMode = mode; epoch = null; armed = null; thoughtManagement = false;
  byId("connection").textContent = message;
  byId("connected-actions").hidden = !mode;
  byId("target").hidden = !url;
  if (url) byId("target").href = url; else byId("target").removeAttribute("href");
  for (const id of ["observations", "chat-reply", "p1-output"]) {
    byId(id).replaceChildren();
    if (id !== "observations") byId(id).hidden = true;
  }
  setPage(mode ? "dashboard" : "gate");
  if (!mode) byId("stamp").textContent = "";
}

function clearMemoryBody() {
  memoryBodyRevision++;
  clearTimeout(memoryBodyTimer);
  memoryBodyRequest?.abort();
  memoryBodyRequest = null;
  const output = byId("body-result");
  output.replaceChildren();
  output.hidden = true;
}

function currentMemoryBody(identity, revision) {
  return identity && identity === connectionId && revision === memoryBodyRevision
    && page === "dashboard" && topic === "memory" && !document.hidden
    && ["body", "isolated"].includes(targetMode);
}

function memoryBodyFailure(error, identity, revision) {
  if (!currentMemoryBody(identity, revision)) return;
  if (["invalid_grant", "connection_changed"].includes(error.code)) {
    connect(null, "观察连接已失效，请重新连接。");
  } else {
    clearMemoryBody();
    feedback(error.name === "AbortError" ? "正文资格核对超时，请重新读取。" : error.message, true);
  }
}

function checkMemoryBody(identity, revision, id) {
  memoryBodyTimer = setTimeout(async () => {
    if (!currentMemoryBody(identity, revision)) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), BODY_CHECK_MS);
    memoryBodyRequest = controller;
    try {
      const {result} = await api("observe", {id}, {topic:"memory_status", connection_id:identity}, controller.signal)
        .catch(async error => {
          if (error.code !== "invalid_read" || !currentMemoryBody(identity, revision)) throw error;
          const prior = await api("observe", {id}, {topic:"memory_detail", connection_id:identity}, controller.signal);
          return {result:{status:prior.result.status, available:prior.result.status === "ok"}};
        });
      if (!currentMemoryBody(identity, revision)) return;
      if (result.status !== "ok" || result.available !== true) {
        throw new Error(result.status === "busy" ? "Alice 忙碌，暂无法核对正文资格。" : "这条记忆已失效或当前不可读。");
      }
      checkMemoryBody(identity, revision, id);
    } catch (error) {
      memoryBodyFailure(error, identity, revision);
    } finally {
      clearTimeout(timeout);
      if (memoryBodyRequest === controller) memoryBodyRequest = null;
    }
  }, BODY_CHECK_MS);
}

function clearPersonaDocument(message = "") {
  if (!personaRead) return;
  const request = personaRead;
  personaRead = null;
  clearTimeout(request.timer);
  request.controller?.abort();
  request.output.replaceChildren();
  request.status.textContent = message;
  if (!message) request.box.open = false;
}

function readPersonaGroup(group, box, output, status, revision) {
  clearPersonaDocument();
  const identity = connectionId;
  if (!identity || document.hidden || !["body", "isolated"].includes(targetMode)) return;
  const request = {box, output, status, timer: null, controller: null};
  personaRead = request;
  status.textContent = "正在读取…";
  // 返回 表达式结果。
  const current = () => personaRead === request && identity === connectionId && box.isConnected && box.open
    && page === "dashboard" && topic === "persona_library" && !document.hidden;

  async function read(checkOnly = false) {
    if (!current()) return;
    const controller = new AbortController();
    request.controller = controller;
    const timeout = setTimeout(() => controller.abort(), BODY_CHECK_MS);
    try {
      const params = checkOnly ? {revision} : {revision, group};
      const {result} = await api("observe", params, {topic:"persona_library", connection_id:identity}, controller.signal);
      if (!current()) return;
      if (result.status !== "ok") throw new Error(result.error || "Alice 忙碌，请稍后再查看。");
      if (!result.available) {
        clearPersonaDocument("人格已变化，请刷新后查看。");
        return;
      }
      if (!checkOnly) {
        output.replaceChildren(group === "scenes" ? personaScenes(result.items) : personaFields(result.items));
        status.textContent = "";
      }
      request.timer = setTimeout(() => read(true), BODY_CHECK_MS);
    } catch (error) {
      if (!current()) return;
      if (["invalid_grant", "connection_changed"].includes(error.code)) {
        connect(null, "观察连接已失效，请重新连接。");
      } else {
        clearPersonaDocument(error.name === "AbortError" ? "读取超时，请重新展开。" : error.message);
      }
    } finally {
      clearTimeout(timeout);
      request.controller = null;
    }
  }
  read();
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearMemoryBody();
    clearPersonaDocument();
    clearObservedDetail();
    if (thoughtWatch) {
      clearThoughtWatch();
      byId("observations").replaceChildren();
    }
  } else if (topic === "questions" && page === "dashboard" && canReadDetail("thought_detail")) load("questions");
});
window.addEventListener("pagehide", () => {
  clearMemoryBody();
  clearPersonaDocument();
  clearObservedDetail();
  clearThoughtWatch();
});
function showConnection(info) {
  if (info.mode === "isolated") {
    connect("isolated", `隔离实例 · Alice ${info.app_version} · ${info.lab_profile}`, info.url);
    byId("capture").checked = Boolean(info.capture);
    byId("review").checked = Boolean(info.review);
    byId("search-quota").checked = Boolean(info.search_quota);
    byId("search-test-label").hidden = !info.test_controls;
    byId("p1").hidden = !info.lab_experiments;
  } else if (info.mode) {
    const scopeLabel = {body:"（含正文）", thoughts:"（含思想正文）", sources:"（含联网资料与见闻正文）", metadata:"元数据"}[info.mode] || "元数据";
    const access = info.manage_thoughts === true ? "思想与探索管理" : `只读${scopeLabel}`;
    connect(info.mode, `日常实例 · ${access} · 至 ${new Date(info.expires_at * 1000).toLocaleTimeString("zh-CN", {hour:"2-digit", minute:"2-digit"})}`);
    const left = info.expires_at * 1000 - Date.now();
    grantExpiry = setTimeout(() => connect(null, "观察授权已到期，请重新连接。"), Math.max(0, left));
  }
  connectionId = info.connection_id || null;
  thoughtManagement = info.manage_thoughts === true;
}

/* ---------- 上下文观测桥 ---------- */
function mountContext(requestId) {
  if (!connectionId) throw new Error("请先连接 Alice");
  const host = byId("context-host");
  host.hidden = false;
  if (contextFrame) return;
  const frame = node("iframe");
  frame.title = "上下文观测";
  frame.allow = "clipboard-write";
  frame.src = "/context-inspector/" + (requestId ? "#request=" + encodeURIComponent(requestId) : "");
  host.replaceChildren(frame);
  contextFrame = frame;
  if (requestId) frame.focus();
}
function unmountContext() {
  if (!contextFrame) return;
  contextFrame.remove();
  contextFrame = null;
  const host = byId("context-host");
  host.replaceChildren();
  host.hidden = true;
}
window.AliceLabContext = {
  async read(caller, name, params, signal) {
    if (caller !== contextFrame?.contentWindow || !connectionId) throw new Error("观测窗口已关闭");
    const mapped = {status:"context_status", requests:"context", request:"context", body:"body",
                    call:"context_call", "reply-cache":"reply_cache"};
    if (!Object.hasOwn(mapped, name)) throw new Error("不支持此观测查询");
    const identity = connectionId;
    const bodies = targetMode === "body" || targetMode === "isolated";
    if (["body", "call", "reply-cache"].includes(name) && !bodies) throw new Error("当前连接未授权读取正文");
    // 捕获此阶段的异常，处理方式见 catch 分支。
    try {
      const response = await api("observe", params, {topic:mapped[name], connection_id:identity}, signal);
      if (identity !== connectionId || caller !== contextFrame?.contentWindow) throw new Error("观测连接已变化");
      return response.result;
    } catch (error) {
      if (identity === connectionId && ["invalid_grant", "connection_changed"].includes(error.code)) {
        connect(null, "观察连接已失效，请重新连接。");
      }
      if (error.code === "invalid_read" && name === "status")
        return {status:"ok", can_read_body:bodies, full_call:false, capture:{metadata:null, body:null}};
      if (error.code === "invalid_read" && name === "call")
        throw new Error("当前 Alice 尚未提供完整上下文，请更新后重连。");
      throw error;
    }
  },
};

/* ---------- 事件绑定 ---------- */
async function api(action, params = {}, fields = {}, signal) {
  if (!sessionKey) throw new Error("请从终端重新打开本次 Lab 的完整地址。");
  const response = await fetch("/api", {method:"POST", signal,
    headers:{"Content-Type":"application/json", "X-Alice-Lab":sessionKey},
    body:JSON.stringify({action, params, ...fields})});
  const data = await response.json();
  if (!response.ok || ["error", "refused", "unsupported"].includes(data.status)) {
    const error = new Error(data.error || "操作未完成");
    error.code = data.code;
    throw error;
  }
  return data;
}
byId("start").onsubmit = (event) => {
  event.preventDefault();
  perform(async () => {
    showConnection(await api("start", {test_controls:event.target.elements.relax.checked}));
    await show("overview");
  });
};
byId("disconnect").onclick = () => perform(async () => {
  await api(targetMode === "isolated" ? "stop" : "disconnect");
  connect(null, "尚未连接");
});
byId("exit-lab").onclick = () => perform(async () => {
  await api("exit_lab");
  connect(null, "Alice Lab 已退出。可从 Alice 设置重新打开。");
  byId("gate").hidden = true;
  byId("exit-lab").remove();
  feedback("Alice Lab 已退出，可以关闭此标签页。");
});
document.querySelectorAll("[data-topic]").forEach((button) => {
  button.onclick = () => load(button.dataset.topic);
});
byId("refresh").onclick = () => load();
byId("bench-entry").onclick = () => setPage("bench");
document.querySelectorAll("[data-control]").forEach((button) => {
  button.onclick = () => perform(async () => {
    await api("control", {}, {command:button.dataset.control});
    await show();
  });
});
for (const [id, command] of [["capture", "capture"], ["review", "review"], ["search-quota", "search_quota"]]) {
  byId(id).onchange = (event) => {
    const box = event.target, enabled = box.checked;
    perform(async () => {
      try { await api("control", {enabled}, {command}); }
      catch (err) { box.checked = !enabled; throw err; }
    });
  };
}
byId("body-form").onsubmit = (event) => {
  event.preventDefault();
  if (memoryBodyRequest || working) return;
  const identity = connectionId;
  clearMemoryBody();
  const revision = memoryBodyRevision;
  if (!currentMemoryBody(identity, revision)) return;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), BODY_CHECK_MS);
  memoryBodyRequest = controller;
  const id = event.target.elements.id.value.trim();
  const button = event.submitter;
  if (button) button.disabled = true;
  api("observe", {id}, {topic:"memory_detail", connection_id:identity}, controller.signal).then(({result}) => {
    if (!currentMemoryBody(identity, revision)) return;
    if (result.status !== "ok") throw new Error(result.error || "记忆正文暂不可读，请稍后再试。");
    renderValue(byId("body-result"), result);
    feedback("");
    checkMemoryBody(identity, revision, id);
  }).catch(error => memoryBodyFailure(error, identity, revision)).finally(() => {
    clearTimeout(timeout);
    if (memoryBodyRequest === controller) memoryBodyRequest = null;
    if (button) button.disabled = false;
  });
};
byId("chat").onsubmit = (event) => {
  event.preventDefault();
  perform(async () => {
    const message = event.target.elements.text;
    if (!epoch) await show("schedule");
    const evaluation = armed;
    armed = null;
    const result = (await api("chat", {text:message.value, session_epoch:epoch,
      ...(evaluation ? {evaluation_id:evaluation} : {})})).result;
    byId("chat-reply").textContent = [result.reply, result.evaluation_warning].filter(Boolean).join("\n");
    byId("chat-reply").hidden = false;
    message.value = "";
  });
};
byId("question").onsubmit = (event) => {
  event.preventDefault();
  perform(async () => {
    const input = event.target.elements.question;
    await api("control", {question:input.value}, {command:"question"});
    input.value = "";
    await show("questions");
  });
};
async function p1(action, params = {}) {
  const state = (await api("experiment", {action:"settings"})).result;
  if (state.status !== "ok") throw new Error(state.error || "核查状态暂不可用");
  const result = (await api("experiment", {...params, action, dataset_id:state.dataset_id})).result;
  if (result.status !== "ok") throw new Error(result.error || "核查操作未完成");
  renderValue(byId("p1-output"), result);
  return result;
}
byId("p1-list").onclick = () => perform(() => p1("list"));
byId("p1-arm").onclick = () => perform(async () => {
  armed = (await p1("arm")).run?.id || null;
  if (!armed) throw new Error("没有收到本轮核查身份");
});
byId("p1-limit").onsubmit = (event) => {
  event.preventDefault();
  perform(() => p1("set_limit", {daily_limit:Number(event.target.elements.limit.value),
    allow_paid:event.target.elements.paid.checked}));
};
byId("p1-operation").onsubmit = (event) => {
  event.preventDefault();
  perform(() => p1(event.target.elements.action.value, JSON.parse(event.target.elements.params.value)));
};

setPage("gate");
if (sessionKey) perform(async () => {
  const connection = await api("connection");
  showConnection(connection);
  if (connection.mode) await show(({thoughts:"questions", sources:"sources"})[connection.mode] || "overview");
}, "");
