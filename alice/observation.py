"""Bounded, read-only observer queries. Caller must hold ChatService's lock.

No Store construction, mutation, recall, maintenance or model calls belong here.
Snapshot fingerprints describe sampled stored values, not a durable event stream.
"""
from __future__ import annotations

import hashlib
import heapq
import json
import os
import re
import time
from pathlib import Path

from . import config as paths
from .grounding import decision_metadata


class ObservationError(ValueError):
    """Fixed user-facing messages; never include database, path or provider text."""


def context_basis(store, *, limit="10"):
    """Read host-recorded assembly metadata; no recall, counters or model calls."""
    count = _number(limit, default=10, maximum=20)
    if count < 1:
        raise ObservationError("记录条数须为1至20")
    items = []
    for row in store.conn.execute(
            "SELECT id,ts,detail FROM turn_metrics WHERE module='context_basis' ORDER BY id DESC LIMIT ?",
            (count,)):
        if len(row["detail"]) > 64000:
            continue
        try:
            value = json.loads(row["detail"])
        except (ValueError, TypeError):
            continue
        if isinstance(value, dict):
            for name in ("transform_review", "recap_reply_review"):
                if isinstance(value.get(name), dict):
                    value[name].pop("reason", None)
            recap = value.get("recap")
            if isinstance(recap, dict) and "review" in recap:
                recap["review"] = decision_metadata(recap["review"])
            items.append({"id": row["id"], "recorded_at": row["ts"], "basis": value})
    return {"items": items}


def llm_calls(store, *, limit="100", request_id=None):
    """Receipt-only public projection, including queued observations after failures."""
    count = _number(limit, default=100, maximum=500)
    if count < 1 or (request_id is not None and
                     (not isinstance(request_id, str) or len(request_id) > 160)):
        raise ObservationError("调用观察参数无效")
    items = []
    # Bounded scan; filtering does not execute maintenance or flush pending rows.
    for row in store.conn.execute(
            "SELECT detail FROM turn_metrics WHERE module LIKE 'llm_call:%' ORDER BY id DESC LIMIT 2000"):
        try:
            event = json.loads(row["detail"])
        except (ValueError, TypeError):
            continue
        if isinstance(event, dict) and (request_id is None or event.get("request_id") == request_id):
            items.append({**event, "storage": "committed"})
    with store._llm_event_lock:
        items += [{**event, "storage": "pending"} for event in store._llm_events
                  if request_id is None or event.get("request_id") == request_id]
        dropped = store._llm_events_dropped
    items.sort(key=lambda e: e.get("ts", 0), reverse=True)
    return {"items": items[:count], "scan_limit": 2000, "pending_dropped": dropped,
            "notice": "无正文调用回执；usage未知不等于零，pending未承诺跨崩溃持久。"}


def _context_source_reason(store, request):
    request_id, scope, epoch = (request[key] for key in ("request_id", "scope", "session_epoch"))
    if epoch != store.meta_get("session_epoch"):
        return "source_unavailable"
    receipt = store.conn.execute(
        "SELECT channel_id,session_epoch,user_turn_id,assistant_turn_id FROM channel_requests WHERE request_id=?",
        (request_id,)).fetchone()
    if receipt is None:
        # Autonomous requests carry their accumulated source proof in the run.
        run = store.conn.execute("SELECT basis FROM exploration_runs WHERE id=? AND epoch=?",
                                 (request_id, epoch)).fetchone()
        from .thought_workspace import valid_basis
        if run is None or not valid_basis(store, json.loads(run["basis"]), scope=scope):
            return "source_unavailable"
        return None
    if scope != receipt["channel_id"] or epoch != receipt["session_epoch"]:
        return "source_unavailable"

    now = time.time()
    for turn_id in (receipt["user_turn_id"], receipt["assistant_turn_id"]):
        if turn_id is None:
            continue
        worker = store.worker_turn_status(turn_id, scope=scope)
        if worker is not None and not worker["worker_available"]:
            return "source_unavailable"
        sources = store.conn.execute("SELECT scope,expires_at,source_ids_json FROM source_turns WHERE turn_id=?",
                                     (turn_id,)).fetchone()
        if sources is None:
            continue
        ids = json.loads(sources["source_ids_json"])
        if (sources["scope"] != scope or sources["expires_at"] <= now
                or not store.source_packets_for(ids, scope=scope, now=now)
                or scope == "qq-owner" and not store.source_packets_for(ids, scope="gui", now=now)):
            return "source_unavailable"
    return None


def context_requests(store, *, limit="20", request_id=None):
    """按请求聚合的上下文观测投影（SDK 补充设计 v1 §存储与查询合同）。

    只读：不清队列、不 flush、不触发维护或模型调用。pending 不承诺跨崩溃持久。
    """
    count = _number(limit, default=20, maximum=100)
    if request_id is not None and (not isinstance(request_id, str) or len(request_id) > 160):
        raise ObservationError("观察参数无效")
    events = []
    for row in store.conn.execute(
            "SELECT detail FROM turn_metrics WHERE module='ctx_obs' ORDER BY id DESC LIMIT 8000"):
        if len(row["detail"]) > 131072:
            continue
        try:
            event = json.loads(row["detail"])
        except (ValueError, TypeError):
            continue
        if isinstance(event, dict):
            events.append({**event, "storage": "committed"})
    with store._ctx_obs_lock:
        events.extend({**event, "storage": "pending"} for event in store._ctx_obs_events)
        dropped = store._ctx_obs_dropped
    if request_id is not None:
        events = [event for event in events if event.get("request_id") == request_id]
    from .context_observation import body_reason
    requests = _aggregate_requests(events, count)
    for request in requests:
        retained = {"stored", "head", "on_disk"}
        captured = (any(m.get("body") in retained for call in request["calls"] for m in call["messages"]["order"])
                    or any((call.get("input") or {}).get("body") in retained for call in request["calls"])
                    or any(b.get("body_state") in retained for b in request["blocks"]))
        reason = body_reason(store, request["request_id"], captured=captured, ts=request.get("first_event_at"))
        if not captured and request.get("body_capture_reason") not in (None, "rolling_capture"):
            reason = request["body_capture_reason"]
        if captured:
            source_reason = _context_source_reason(store, request)
            reason = source_reason or reason
            if reason:
                request["body_access_reason"] = reason
        for block in request["blocks"]:
            if reason or not block.get("body_state"):
                block["body_state"] = reason or "historical_not_captured"
        for call in request["calls"]:
            if call.get("input") and (reason or call["input"].get("body") == "none"):
                call["input"]["body"] = reason or "historical_not_captured"
            for message in call["messages"]["order"]:
                if reason or message.get("body") == "none":
                    message["body"] = reason or "historical_not_captured"
    return {"requests": requests, "pending_dropped": dropped,
            "notice": "快照为应用提交给模型客户端的参数投影，不是 HTTP 原始字节或供应商内部上下文；"
                      "无正文处如实显示未留存。"}


def _aggregate_requests(events, count: int) -> list[dict]:
    """把事件流聚合为请求→调用→尝试的投影；不合并同请求多次调用。"""
    order: dict[str, dict] = {}
    for event in sorted(events, key=lambda e: (e.get("request_seq") or 0, e.get("seq_no") or 0)):
        rid = str(event.get("request_id") or "?")
        bucket = order.get(rid)
        if bucket is None:
            bucket = {"request_id": rid, "request_seq": event.get("request_seq"),
                      "session_epoch": event.get("session_epoch"), "scope": event.get("scope"),
                      "storage": event.get("storage"), "first_event_at": event.get("ts"),
                      "last_event_at": event.get("ts"), "event_count": 0, "calls": {},
                      "call_order": [], "blocks": [], "selections": [], "gaps": [], "tool_receipts": [],
                      "reply_postprocess": None, "reply_sections": None, "finished": False,
                      "delivery": None, "assistant_turn_id": None}
            order[rid] = bucket
        bucket["last_event_at"] = max(bucket["last_event_at"] or 0, event.get("ts") or 0)
        bucket["event_count"] += 1
        etype, data = event.get("type"), event.get("data") or {}
        if etype == "request_started":
            bucket["body_capture_reason"] = data.get("body_capture_reason")
        elif etype == "block_registered":
            bucket["blocks"].append({k: data.get(k) for k in
                ("seq", "kind", "name", "chars", "content_hash", "estimated_tokens", "body_state")})
        elif etype == "selection_decided":
            bucket["selections"].append({k: data.get(k) for k in ("source_id", "included", "reason")})
        elif etype == "tool_receipt":
            bucket["tool_receipts"].append({**{k: data.get(k) for k in
                ("command", "ordinal", "state", "reason", "result_chars", "reported_problem")},
                "call_id": (event.get("parent") or {}).get("call_id"), "at": event.get("ts")})
        elif etype == "call_prepared":
            call = {"call_id": data.get("call_id"), "purpose": data.get("purpose"),
                    "tool_round": data.get("tool_round"),
                    "messages": {"count": (data.get("messages") or {}).get("count"),
                                 "total_chars": (data.get("messages") or {}).get("total_chars"),
                                 "order": [{**{k: v for k, v in entry.items() if k != "content"},
                                            "body": (data.get(f"messages.order.{entry['seq']}.body") or {}).get("state", entry.get("body"))}
                                           for entry in (data.get("messages") or {}).get("order", [])]},
                    "input": ({**{k: v for k, v in data["input"].items() if k != "content"},
                               "body": (data.get("input.body") or {}).get("state", data["input"].get("body"))}
                              if isinstance(data.get("input"), dict) else None),
                    "tools": [t.get("name") for t in (data.get("tools") or {}).get("items", [])],
                    "parameters": data.get("parameters"),
                    "bindings": data.get("bindings"), "messages_hash": data.get("messages_hash"),
                    "attempts": []}
            bucket["calls"][call["call_id"]] = call
            bucket["call_order"].append(call["call_id"])
        elif etype in ("attempt_started", "response_started", "attempt_finished"):
            call = bucket["calls"].get((event.get("parent") or {}).get("call_id"))
            if call is None:
                continue
            if etype == "attempt_started":
                call["attempts"].append({"attempt": data.get("attempt"), "response_started": False,
                                         "status": "entered"})
            elif etype == "response_started":
                if call["attempts"]:
                    call["attempts"][-1]["response_started"] = True
            else:
                if call["attempts"]:
                    last = call["attempts"][-1]
                    last.update({k: data.get(k) for k in
                                 ("status", "usage", "usage_state", "duration_ms", "error_type",
                                  "fallback", "model", "model_source")})
        elif etype == "reply_postprocessed":
            if data.get("kind") == "reply_sections":
                bucket["reply_sections"] = data.get("detail")
            elif data.get("kind") == "reply_review" and isinstance(data.get("detail"), dict):
                # Older events contain a free-text model verdict in this field.
                detail = data["detail"]
                bucket["reply_postprocess"] = {"kind": "reply_review", "detail": {
                    key: detail[key] for key in ("selected", "transform", "status", "error") if key in detail}}
        elif etype == "request_finished":
            bucket["finished"] = True
            bucket["delivery"] = data.get("delivery")
            bucket["assistant_turn_id"] = data.get("assistant_turn_id")
            bucket["sdk_dropped"] = data.get("dropped_in_sdk")
        elif etype == "observation_gap":
            bucket["gaps"].append(data)
    items = []
    for bucket in sorted(order.values(), key=lambda b: (b["first_event_at"] or 0, b["request_seq"] or 0), reverse=True)[:count]:
        bucket["calls"] = [bucket["calls"][cid] for cid in bucket.pop("call_order")]
        items.append(bucket)
    return items


def context_body(store, *, content_hash=None, request_id=None, max_chars=64000):
    """按 hash 读正文；核心校验（插件设计 §6）：须绑定请求归属，裸 hash 不开放。"""
    from .context_observation import read_body, request_hashes
    if request_id is None:
        return {"stored": False, "reason": "binding_required"}
    hashes = request_hashes(store, request_id)
    if hashes is None:
        return {"stored": False, "reason": "request_unknown"}
    if content_hash not in hashes:
        return {"stored": False, "reason": "hash_not_in_request"}
    # Metadata ownership is necessary but not sufficient: require captured evidence.
    request = next((r for r in context_requests(store, request_id=request_id)["requests"]
                    if r["request_id"] == request_id), None)
    if request is None:
        return {"stored": False, "reason": "request_unknown"}
    states = [b["body_state"] for b in request["blocks"] if b.get("content_hash") == content_hash]
    states += [m.get("body") for call in request["calls"] for m in call["messages"]["order"]
               if m.get("content_hash") == content_hash]
    states += [call["input"].get("body") for call in request["calls"]
               if call.get("input") and call["input"].get("content_hash") == content_hash]
    if not any(s in ("stored", "head", "on_disk") for s in states):
        return {"stored": False, "reason": states[0] if states else "historical_not_captured"}
    result = read_body(store, content_hash, request_id=request_id, limit=max_chars)
    reason = _context_source_reason(store, request) if result.get("stored") else None
    return {"stored": False, "reason": reason} if reason else result


def context_call(store, *, request_id=None, call_id=None):
    """Read one real frozen call, without assembling from current user state."""
    if (not isinstance(request_id, str) or not 1 <= len(request_id) <= 160
            or not isinstance(call_id, str) or not 1 <= len(call_id) <= 160):
        raise ObservationError("请选择请求与调用")
    projection = context_requests(store, request_id=request_id)
    request = next((r for r in projection["requests"] if r["request_id"] == request_id), None)
    call = next((c for c in request["calls"] if c["call_id"] == call_id), None) if request else None
    if call is None:
        raise ObservationError("调用记录不存在或已离开观测窗口")
    from .context_observation import read_body
    source_reason = None
    def retained_body(entry, limit=200000):
        # Entry belongs to this exact call in the already checked projection;
        # read_body additionally verifies durable request/hash capture evidence.
        if source_reason:
            return {"stored": False, "reason": source_reason}
        if entry.get("body") not in {"stored", "head", "on_disk"}:
            return {"stored": False, "reason": entry.get("body", "historical_not_captured")}
        return read_body(store, entry.get("content_hash"), request_id=request_id, limit=limit)
    snapshot = call.get("input") or {}
    loaded = retained_body(snapshot) if snapshot else {}
    if loaded.get("stored") and not loaded.get("truncated"):
        try:
            value = json.loads(loaded["text"])
            if value.get("format") == "ctx-input/1" and isinstance(value.get("messages"), list):
                source_reason = _context_source_reason(store, request)
                if not source_reason:
                    return {"request_id": request_id, "call_id": call_id, "complete": True,
                            "coverage": "snapshot", "purpose": call["purpose"], "tool_round": call["tool_round"],
                            "input": value, "call": call, "notice": projection["notice"]}
        except (ValueError, TypeError, AttributeError):
            loaded = {"reason": "snapshot_unreadable"}
    # Older captures only froze content strings; retain their original order
    # and placeholders, not a speculative complete message envelope.
    messages, remaining = [], 2_000_000
    for entry in call["messages"]["order"]:
        record = {k: v for k, v in entry.items() if k != "content"}
        body = (retained_body(entry, min(200000, remaining))
                if remaining > 0 else {"stored": False, "reason": "view_budget_exceeded"})
        if body.get("stored"):
            record.update(content=body["text"], retained=True, truncated=body.get("truncated", False))
            remaining -= len(body["text"])
        else:
            record.update(retained=False, reason=body.get("reason", entry.get("body")))
        messages.append(record)
    if any(message["retained"] for message in messages):
        source_reason = _context_source_reason(store, request)
        if source_reason:
            for message in messages:
                message.pop("content", None)
                message.update(retained=False, reason=source_reason)
    return {"request_id": request_id, "call_id": call_id, "complete": False,
            "coverage": "messages_only", "purpose": call["purpose"], "tool_round": call["tool_round"],
            "snapshot_reason": source_reason or loaded.get("reason", snapshot.get("body", "historical_not_captured")),
            "messages": messages, "call": call, "notice": projection["notice"]}


def persona_operations(store, *, limit="20"):

    """Read bounded import journal metadata; no recovery, migration or content replay."""
    count = _number(limit, default=20, maximum=50)
    if count < 1:
        raise ObservationError("记录条数无效")
    from .persona_transaction import public_status
    projection = public_status(store, limit=count)
    items = projection["items"]
    reset = None
    path = paths.DATA_DIR / "reset-op.json"
    try:
        from .persona_transaction import _plain_stat
        _plain_stat(paths.DATA_DIR)
        info = _plain_stat(path)
        if info.st_size > 4 * 1024 * 1024:
            raise ValueError()
        with path.open("rb") as stream:
            payload = stream.read(4 * 1024 * 1024 + 1)
        if len(payload) > 4 * 1024 * 1024:
            raise ValueError()
        rec = json.loads(payload.decode("utf-8"))
        if not isinstance(rec, dict):
            raise ValueError()
        reset = {key: rec.get(key) if re.fullmatch(r"[0-9a-f]{32}", str(rec.get(key))) else None
                 for key in ("op_id", "old_epoch", "new_epoch")}
        reset["phase"] = rec.get("phase") if rec.get("phase") in {
            "moving", "archived", "installing", "completed", "rolled_back"} else "unknown"
        reset["archive"] = rec.get("archive") if re.fullmatch(
            r"[0-9]{8}-[0-9]{6}(?:-[0-9]+)?", str(rec.get("archive"))) else None
    except FileNotFoundError:
        pass
    except (OSError, ValueError, TypeError):
        reset = {"phase": "journal_unreadable"}
    from .expression_update import public_status as expression_status
    return {**projection, "expression_updates": expression_status(store, limit=count),
            "reset": reset,
            "notice": "只读操作元数据，不触发恢复；启动已被恢复阻止时此接口不可用。"}


def _material_library(material, cfg):
    from . import persona_interpretation as pi, persona_material as pm

    plan = pm.projection_plan(material, cfg)
    effective = plan["material"]
    supported = plan["supported_modes"]
    requested = cfg.persona.expression_mode
    mode = requested if requested in supported else "full" if "full" in supported else None
    if mode == "registry":
        core = set(plan["core_ids"])
    elif mode == "full":
        core = set(pm.full_ids(effective)[0])
    else:
        core = set()

    blocks = effective["blocks"]
    by_id = {b["block_id"]: b for b in blocks}
    interpretations = effective.get("interpretation", {}).get("blocks", {})
    reached = set(core)

    def field_title(bid, *, original=False):
        heading = by_id[bid]["heading_path"].strip()
        if heading:
            return heading
        kind = effective["classifications"][bid]["kind"]
        interpretation = interpretations.get(bid, {})
        layers = "、".join(layer for layer in pi.LAYERS if layer in interpretation.get("layers", ()))
        if original and interpretation.get("use") in ("derived", "reference") and layers:
            return layers
        if kind in ("表达习惯", "反应模式", "示例", "观点候选"):
            return kind
        if not original and interpretation.get("use") == "derived":
            return "提炼的表达倾向"
        return layers or {"混合": "混合材料", "待分类": "待分类材料"}.get(kind, kind)

    def item(bid):
        return {"title": field_title(bid), "text": pi.effective_text(effective, bid)}

    scenes = []
    if mode == "registry":
        for bundle in plan["catalogue"]:
            members = set(pm.bundle_closure(effective, bundle) or ())
            reached.update(members)
            scenes.append({"title": bundle["label"], "condition": " / ".join(bundle["cues"]),
                           "items": [item(b["block_id"]) for b in blocks if b["block_id"] in members - core]})

    unused = []
    statuses = {"pending": "等待确认或分类", "paused": "已暂停", "isolated": "已隔离"}
    uses = {"reference": "仅作理解参考", "disabled": "已停用", "pending": "尚待理解"}
    excluded = {r["block_id"]: r["reason"] for r in plan["full_exclusions"]}
    routes = {r["block_id"]: r for r in plan["coverage"]}
    enabled_members = {bid for b in effective["bundles"] if b["enabled"] for bid in b["block_ids"]}
    disabled_members = {bid for b in effective["bundles"] if not b["enabled"] for bid in b["block_ids"]} - enabled_members
    for block in blocks:
        bid = block["block_id"]
        row = effective["classifications"][bid]
        understood = interpretations.get(bid, {})
        original = effective["source_text"][block["start"]:block["end"]]
        title = field_title(bid, original=True)
        if bid not in reached:
            reason = uses.get(understood.get("use")) or statuses.get(row["status"])
            if not reason:
                if row["placement"] == "仅存档":
                    reason = "仅存档"
                elif mode == "registry" and routes[bid]["state"] == "excluded":
                    reason = routes[bid]["reason"]
                elif mode == "full":
                    reason = excluded.get(bid) or ("所属场景已停用" if bid in disabled_members else "未进入完整投影")
                else:
                    reason = "当前模式没有可用装配路径"
            unused.append({"title": title, "text": original, "reason": reason})
        elif understood.get("use") == "derived":
            unused.append({"title": title, "text": original, "reason": "原文仅作参考，采用的是提炼后的表达"})
        else:
            unused.extend({"title": title, "text": x["quote"], "reason": x["reason"]}
                          for x in understood.get("exclusions", []))
    return mode, {"resident": [item(b["block_id"]) for b in blocks if b["block_id"] in core],
                  "scenes": scenes, "unused": unused}


def _legacy_persona_library(snapshot, cfg):
    from . import expression, persona_context as pc, persona_residency as residency

    package = snapshot["expression_package"]
    contract = snapshot.get("assembly")
    mode, scenes = "full", []
    registry = cfg.persona.expression_mode == "registry" and residency.activation_status(snapshot, cfg)["ready"]
    if package is not None:
        entries = {row["id"]: {"title": residency.GROUP_LABELS[group],
                               "text": residency.runtime_entry_text(row, group).partition("\n")[2]}
                   for group in expression.GROUPS for row in package[group]}
        if registry:
            mode = "registry"
            core, _ = residency.core_closure(contract, residency._by_id(package))
            frozen = residency.effective_limits(contract, {k: getattr(cfg.expression, k) for k in residency.LIMIT_DEFAULTS})
            catalogue = residency.catalogue(contract, package, purpose="chat", limits=frozen)
            scene_ids = {row["id"] for row in catalogue}
            reached = set(core)
            for bundle in contract["bundles"]:
                if bundle["id"] not in scene_ids:
                    continue
                parts = residency.bundle_parts(contract, package, bundle)
                reached.update(parts["closure"])
                scenes.append({"title": bundle["label"], "condition": bundle["when"],
                               "items": [item for eid, item in entries.items() if eid in parts["new_ids"]]})
        else:
            pc.render_expression_reference(snapshot, cfg=cfg)
            reached = core = {r["id"] for r in expression.entries(package) if "chat" in r["purposes"]}
        resident = [item for eid, item in entries.items() if eid in core]
        unused = [{**item, "reason": "当前聊天装配未使用"} for eid, item in entries.items() if eid not in reached]
    else:
        selection = {}
        pc.render_expression_reference(snapshot, cfg=cfg, metadata=selection)
        styles = set(selection["selected_style_indices"])
        samples = set(selection["sample_ids"])
        style_items = [(title, body) for title, items in pc._style_sections(snapshot) for body in items]
        entries = [({"title": title, "text": body}, i in styles) for i, (title, body) in enumerate(style_items)]
        entries.extend(({"title": "表达样本", "text": s["body"]}, s["id"] in samples)
                       for s in snapshot["samples"])
        resident = [item for item, adopted in entries if adopted]
        unused = [{**item, "reason": "超出完整投影预算"} for item, adopted in entries if not adopted]
    return mode, {"resident": resident, "scenes": scenes, "unused": unused}


def persona_library(_store, *, cfg, group=None, revision=None):
    """Current installed expression routes. Metadata responses contain only counts and mode."""
    from .persona_context import parse_snapshot

    if group not in (None, "resident", "scenes", "unused"):
        raise ObservationError("人格材料分类无效")
    if (group is not None or revision is not None) and (
            not isinstance(revision, str) or not re.fullmatch(r"[0-9a-f]{64}", revision)):
        raise ObservationError("请刷新人格页面后查看正文")
    path = paths.PERSONA_FILE
    if not _safe_file(path):
        return {"available": False}
    info = path.stat()
    signature = f"{info.st_dev}:{info.st_ino}:{info.st_size}:{info.st_mtime_ns}:{info.st_ctime_ns}:{cfg.persona.expression_mode}"
    identity = hashlib.sha256(signature.encode()).hexdigest()
    if revision is not None and (revision != identity or group is None):
        return {"available": revision == identity}
    try:
        with path.open("rb") as stream:
            raw = stream.read(FILE_DETAIL_LIMIT + 1)
        if len(raw) > FILE_DETAIL_LIMIT:
            raise ObservationError("人格文件超过读取上限")
        snapshot = parse_snapshot(raw.decode("utf-8"))
        material = snapshot.get("material")
        mode, groups = _material_library(material, cfg) if material is not None else _legacy_persona_library(snapshot, cfg)
    except ObservationError:
        raise
    except (OSError, KeyError, TypeError, ValueError):
        raise ObservationError("当前人格暂不可读") from None
    if group is not None:
        return {"available": True, "items": groups[group]}
    return {"available": True, "revision": identity, "mode": mode,
            "fallback": mode is not None and mode != cfg.persona.expression_mode,
            "counts": {key: len(items) for key, items in groups.items()}}


PAGE_SIZE = 25
MANIFEST_LIMIT = 2000
TEXT_HASH_LIMIT = 16000
DETAIL_SIZE = 8000
FILE_DETAIL_LIMIT = 4 * 1024 * 1024
HISTORY_NAME = re.compile(r"v[0-9]{3,12}_[0-9]{8}(?:_[0-9]{6}_[0-9a-f]{6})?\.md\Z")
MEMORY_META = (
    "id, created_at, layer, kind, salience, pressure, mention_count, "
    "use_count, last_used_at, promoted_at, origin, scope, expires_at, lifecycle, provenance_status"
)
SKILL_META = "id, created_at, use_count, last_used_at"

# These scope fields are host-written JSON arrays of fixed channel IDs. Exact
# quoted membership works without depending on an optional SQLite JSON module.
# Every necessary source must still be usable; a valid subset is insufficient.
GUI_MEMORY = """(
 memories.origin='conversation' OR (
  memories.origin IN ('external','external_derived')
  AND memories.expires_at>? AND instr(memories.scope,'"gui"')>0
  AND EXISTS(SELECT 1 FROM source_memory_dependencies d WHERE d.memory_id=memories.id)
  AND NOT EXISTS(
   SELECT 1 FROM source_memory_dependencies d LEFT JOIN source_packets p ON p.id=d.packet_id
   WHERE d.memory_id=memories.id AND
    (p.id IS NULL OR p.revoked!=0 OR p.expires_at<=? OR instr(p.scope_json,'"gui"')=0)
  )
 )
 OR (
  memories.origin IN ('external','external_derived') AND memories.lifecycle='memory'
  AND memories.provenance_status='valid' AND instr(memories.scope,'"gui"')>0
  AND (memories.expires_at IS NULL OR memories.expires_at>strftime('%s','now'))
  AND EXISTS(SELECT 1 FROM memory_evidence_links l WHERE l.memory_id=memories.id)
  AND NOT EXISTS(
   SELECT 1 FROM memory_evidence_links l LEFT JOIN retained_evidence e ON e.id=l.evidence_id
   WHERE l.memory_id=memories.id AND (e.id IS NULL OR e.revoked!=0
    OR (e.expires_at IS NOT NULL AND e.expires_at<=strftime('%s','now')) OR instr(e.scope_json,'"gui"')=0)
  )
 )
)"""


def _number(value, *, default=None, maximum=9223372036854775807) -> int | None:
    if value is None or value == "":
        return default
    if isinstance(value, bool) or not re.fullmatch(r"[0-9]{1,19}", str(value)):
        raise ObservationError("观察参数无效")
    result = int(value)
    if result > maximum:
        raise ObservationError("观察参数超出范围")
    return result


def _filename(value) -> str | None:
    if value is None or value == "":
        return None
    if not isinstance(value, str) or not HISTORY_NAME.fullmatch(value):
        raise ObservationError("历史快照编号无效")
    return value


def _history_order(name: str) -> tuple[int, str, str]:
    version, date = name[:-3].split("_", 1)
    return int(version[1:]), date, name


def _safe_file(path: Path) -> bool:
    # A file-shaped symlink must not turn this endpoint into arbitrary file access.
    return not paths.PERSONA_DIR.is_symlink() and not path.is_symlink() and path.is_file()


def _head(path: Path, limit: int) -> dict:
    if not path.exists():
        return {"text": "", "truncated": False}
    if not _safe_file(path):
        raise ObservationError("观察文件不可用")
    with path.open("r", encoding="utf-8") as stream:
        text = stream.read(limit + 1)
    return {"text": text[:limit], "truncated": len(text) > limit}


def _log_tail() -> dict:
    path = paths.PERSONA_CHANGELOG
    if not path.exists():
        return {"text": "", "truncated": False}
    if not _safe_file(path):
        raise ObservationError("变更记录不可用")
    with path.open("rb") as stream:
        stream.seek(0, 2)
        size = stream.tell()
        start = max(0, size - 64004)
        stream.seek(start)
        raw = stream.read(64004)
    # Only the leading partial UTF-8 code point may be omitted at a byte boundary.
    if start:
        while raw and raw[0] & 0xC0 == 0x80:
            raw = raw[1:]
    text = raw.decode("utf-8")
    return {"text": text[-16000:], "truncated": start > 0 or len(text) > 16000}


def snapshot(store, cfg) -> dict:
    sampled_at = time.time()
    counts = {layer: store.count_in_layer(layer) for layer in ("active", "warehouse", "longterm")}
    items = []
    rows = store.conn.execute(
        f"SELECT {MEMORY_META}, substr(title,1,?) AS hash_title, "
        "substr(content,1,?) AS hash_content, substr(keywords,1,?) AS hash_keywords, "
        "length(title) AS title_chars, length(content) AS content_chars, "
        f"length(keywords) AS keywords_chars FROM memories WHERE {GUI_MEMORY} ORDER BY id DESC LIMIT ?",
        (TEXT_HASH_LIMIT, TEXT_HASH_LIMIT, TEXT_HASH_LIMIT, sampled_at, sampled_at, MANIFEST_LIMIT),
    )
    for row in rows:
        item = dict(row)
        texts = [item.pop("hash_" + field) for field in ("title", "content", "keywords")]
        lengths = [item.pop(field + "_chars") for field in ("title", "content", "keywords")]
        item["title"] = texts[0][:160]
        item["title_truncated"] = lengths[0] > 160
        item["text_hash"] = hashlib.sha256(
            json.dumps([texts, lengths], ensure_ascii=False).encode("utf-8")
        ).hexdigest()
        item["text_truncated"] = any(n > TEXT_HASH_LIMIT for n in lengths)
        items.append(item)

    visible_total = store.conn.execute(f"SELECT COUNT(*) FROM memories WHERE {GUI_MEMORY}",
                                       (sampled_at, sampled_at)).fetchone()[0]
    cursor = int(store.meta_get("extract_cursor", "0") or 0)
    pending = store.conn.execute("SELECT COUNT(*) FROM turns WHERE id>?", (cursor,)).fetchone()[0]
    batch = store.conn.execute("SELECT role FROM turns WHERE id>? ORDER BY id LIMIT 80", (cursor,)).fetchall()
    evolve = store.meta_get_time("last_evolve_at")
    deliberate = store.meta_get_time("last_deliberate_at")
    distill = store.meta_get_time("last_distill_at")
    maintain = store.meta_get_time("last_consolidate_at")
    person = _head(paths.PERSONA_FILE, 64000)
    person.update(version=int(store.meta_get("persona_version", "0") or 0),
                  seeded_at=store.meta_get_time("persona_seeded_at"))
    return {
        "sampled_at": sampled_at,
        "memory_counts": counts,
        "manifest": {"items": items, "limit": MANIFEST_LIMIT,
                     "total": sum(counts.values()), "visible_total": visible_total,
                     "scope_limited": visible_total != sum(counts.values()),
                     "complete": sum(counts.values()) <= MANIFEST_LIMIT and visible_total == sum(counts.values())},
        "persona": person,
        "changelog": _log_tail(),
        "progress": {
            "extraction": {"cursor": cursor, "pending_messages": pending, "batch_messages": len(batch),
                           "batch_user_messages": sum(row["role"] == "user" for row in batch),
                           "threshold": cfg.memory.extract_every_turns},
            "evolution": {"anchor": evolve, "count": store.count_memories_since(evolve),
                          "threshold": cfg.persona.evolve_every_memories},
            "deliberation": {"anchor": deliberate or evolve,
                             "count": store.count_memories_since(deliberate or evolve, kind="event"),
                             "threshold": cfg.memory.deliberate_every_memories,
                             "uses_evolution_anchor": not bool(deliberate)},
            "distillation": {"anchor": distill, "count": store.count_memories_since(distill),
                             "threshold": cfg.memory.distill_every_memories},
            "maintenance": {"last_at": maintain, "due": sampled_at - maintain >= 3600,
                            "active_days": cfg.context.active_days, "survival_days": cfg.context.survival_days,
                            "survival_min_uses": cfg.context.survival_min_uses,
                            "longterm_capacity": cfg.context.longterm_capacity},
        },
    }


def lab_memory_metadata(store, *, include_titles=False):
    now = time.time()
    fields = MEMORY_META + (",substr(title,1,160) AS title" if include_titles else "")
    rows = store.conn.execute(f"SELECT {fields} FROM memories WHERE {GUI_MEMORY} "
                              "ORDER BY id DESC LIMIT 40", (now, now)).fetchall()
    summary = store.conn.execute(
        "SELECT COUNT(*) AS visible_count, COUNT(CASE WHEN pressure=1 THEN 1 END) AS pressured, "
        "COUNT(CASE WHEN salience>=1 THEN 1 END) AS important, "
        "COUNT(CASE WHEN last_used_at>=? THEN 1 END) AS used_this_week, "
        f"MIN(CASE WHEN expires_at>? THEN expires_at END) AS next_expiry FROM memories WHERE {GUI_MEMORY}",
        (now - 7 * 86400, now, now, now)).fetchone()
    return {"counts": {layer: store.count_in_layer(layer) for layer in ("active", "warehouse", "longterm")},
            "visible_summary": dict(summary), "items": [dict(row) for row in rows]}


def lab_thoughts(store, *, include_titles=False):
    from . import thought_workspace as thoughts
    from .autonomy_v2.planning import ActivityPlanning

    items = []
    closed = []
    planning = ActivityPlanning(store)
    for row in thoughts.observable_questions(store, include_closed=True):
        target = closed if row["status"] in ("closed", "resolved") else items
        if len(target) >= 100:
            continue
        item = {key: row[key] for key in ("id", "version", "status", "origin", "updated_at")}
        if target is items:
            item["value_waiting"] = planning.parked(row)
        if include_titles:
            item["question"] = row["question"]
        target.append(item)
    stances = [{**{key: row[key] for key in ("id", "created_at")},
                **({"title": row["title"], **_lab_stance_content(row)} if include_titles else {})}
               for row in thoughts.observable_stances(store)[:50]]
    return {"items": items, "closed": closed, "stances": stances, "session_epoch": store.meta_get("session_epoch")}


def lab_thought_history(store):
    from .autonomy_v2.contact_wait import ContactWait
    from .autonomy_v2.models import Scope

    epoch = store.meta_get("session_epoch")
    scope = Scope(session_epoch=epoch, channel_id="gui")
    runs = store.conn.execute(
        """SELECT r.id,r.status,r.reason,r.model_calls,r.steps,r.created_at,r.updated_at,a.activity
           FROM exploration_runs r LEFT JOIN autonomous_activity_runs a ON a.run_id=r.id
           WHERE r.epoch=? AND (a.activity IS NULL OR a.activity<>'idle')
           ORDER BY r.created_at DESC,r.id DESC LIMIT 30""", (epoch,))
    invitations = store.conn.execute(
        """SELECT id,version,CASE WHEN state='awaiting_reply' AND expires_at<=? THEN 'expired' ELSE state END AS state,
                  updated_at,expires_at
           FROM v2_invitation_attempts WHERE epoch=? ORDER BY updated_at DESC,id DESC LIMIT 50""", (time.time(), epoch))
    intents = store.conn.execute(
        """SELECT id,version,state,updated_at,next_eligible_at
           FROM v2_contact_intents WHERE epoch=? ORDER BY updated_at DESC,id DESC LIMIT 50""", (epoch,))
    from .thought_workspace import valid_basis
    contacts = [{k: row[k] for k in ("id", "version", "status", "updated_at")}
                for row in store.conn.execute(
                    "SELECT id,version,status,updated_at,basis FROM thought_contacts WHERE epoch=? ORDER BY id DESC LIMIT 50",
                    (epoch,)) if valid_basis(store, json.loads(row["basis"]))]
    waits = [{"resume_at": row["resume_at"]} for row in ContactWait(store).rows(scope) if not row["intent_id"]]
    return {"runs": [dict(r) for r in runs], "invitations": [dict(r) for r in invitations],
            "intents": [dict(r) for r in intents], "contacts": contacts, "waits": waits}


def _lab_stance_content(row):
    content = row["content"]
    return {"content": content[:16000], "truncated": len(content) > 16000}


def lab_thought_detail(store, *, kind, id, version=None):
    from . import thought_workspace as thoughts

    identity = _number(id)
    if kind == "stance" and version is None:
        row = next((row for row in thoughts.observable_stances(store) if row["id"] == identity), None)
        if row is not None:
            return {"available": True, **_lab_stance_content(row)}
    elif kind == "question" and version is not None:
        revision = _number(version)
        row = store.conn.execute("SELECT * FROM thought_questions WHERE id=? AND epoch=? AND version=?",
                                 (identity, store.meta_get("session_epoch"), revision)).fetchone()
        if row and row["question"] and thoughts.valid_basis(store, json.loads(row["basis"])):
            wait = store.conn.execute(
                "SELECT reason,not_before_at FROM v2_question_waits WHERE question_id=?", (identity,)).fetchone()
            from . import activity
            scheduling = activity.assessment(store, row)
            result = {key: row[key] for key in ("reason", "progress", "next_step")}
            result["scheduling"] = {key: scheduling[key] for key in ("activity", "importance", "urgency", "due_at", "schedule_reason")}
            result["remaining_windows"] = activity.remaining_windows(store, row, thoughts.settings(store)["same_material_windows"])
            if wait:
                result.update(wait_reason=wait["reason"], wait_until=wait["not_before_at"])
            return {"available": True, **result}
    else:
        raise ObservationError("思想记录参数无效")
    return {"available": False}


def lab_tools(store):
    from . import capability_registry

    view = context_requests(store, limit="12")
    return {"catalogue": capability_registry.observation_catalogue(), "requests": [
        {**{key: request[key] for key in ("request_id", "first_event_at", "finished", "scope", "tool_receipts")},
         "calls": [{key: call[key] for key in ("call_id", "purpose", "tools")} for call in request["calls"]]}
        for request in view["requests"]]}


def lab_sources(store, *, discovery, cfg):
    now = time.time()
    packets = []
    for row in store.conn.execute(
            """SELECT id,source_id,created_at,expires_at,revoked FROM source_packets
               WHERE instr(scope_json,'"gui"')>0 ORDER BY created_at DESC,id DESC LIMIT 40"""):
        packets.append({"id": row["id"], "platform": row["source_id"].partition(":")[0],
                        "created_at": row["created_at"], "expires_at": row["expires_at"],
                        "status": "revoked" if row["revoked"] else "expired" if row["expires_at"] <= now else "available"})
    insights = []
    for row in store.conn.execute(
            """SELECT id,created_at,expires_at,layer,value_tier FROM memories
               WHERE kind='event' AND lifecycle='memory' AND origin IN ('external','external_derived')
                 AND instr(scope,'"gui"')>0 AND provenance_status='valid'
                 AND (expires_at IS NULL OR expires_at>?)
               ORDER BY created_at DESC,id DESC LIMIT 40""", (now,)):
        if store.observation_sources(row["id"], scope="gui"):
            insights.append(dict(row))
    candidates = [dict(row) for row in store.conn.execute(
        """SELECT c.id,c.platform,c.created_at,c.expires_at,c.used_at,c.disabled,c.trigger_kind
           FROM discovery_cards c JOIN source_packets p ON p.id=c.packet_id
           WHERE c.expires_at>? AND p.expires_at>? AND p.revoked=0 AND instr(p.scope_json,'"gui"')>0
           ORDER BY c.created_at DESC,c.id DESC LIMIT 100""", (now, now))]
    review = [{key: row[key] for key in ("memory_id", "value_tier", "compression", "retention_action")}
              for row in store.learning_preview(cfg, now=now)]
    return {"packets": packets, "insights": insights, "candidates": candidates, "review": review,
            "activity": discovery.observation_locked(history=True)}


def _lab_source_summary(packet):
    from urllib.parse import urlsplit

    url = packet.get("url") or ""
    try:
        parsed = urlsplit(url)
        safe_link = parsed.scheme in ("http", "https") and parsed.hostname and not parsed.username and not parsed.password
    except ValueError:
        safe_link = False
    return {"title": (packet.get("title") or "")[:200], "url": url if safe_link else "",
            "coverage": (packet.get("coverage") or "")[:1600],
            "uncertainty": (packet.get("uncertainty") or "")[:1600]}


def lab_source_detail(store, *, id):
    # Temporary sources and formally retained evidence have separate views.
    packet = None if id.startswith("evidence:") else store.get_source_packet(id, scope="gui")
    if packet is None:
        return {"available": False}
    evidence = packet.get("evidence") or ""
    return {"available": True, **_lab_source_summary(packet), "text": evidence[:16000],
            "truncated": len(evidence) > 16000,
            "insight_ids": [item["id"] for item in store.observation_links(id) if item["kind"] == "event"][:20]}


def lab_candidate_detail(store, *, id):
    now = time.time()
    row = store.conn.execute(
        """SELECT c.*,i.topic,i.scope_json AS interest_scope FROM discovery_cards c
           LEFT JOIN discovery_interests i ON i.id=c.interest_id WHERE c.id=? AND c.expires_at>?""",
        (id, now)).fetchone()
    packet = store.get_source_packet(row["packet_id"], scope="gui", now=now) if row else None
    if packet is None:
        return {"available": False}
    summary = _lab_source_summary(packet)
    evidence = packet.get("evidence") or ""
    summary["uncertainty"] = row["uncertainty"] or summary["uncertainty"]
    interest = row["topic"] if row["interest_scope"] and "gui" in json.loads(row["interest_scope"]) else ""
    return {"available": True, **summary, "platform": row["platform"], "summary": row["summary"], "author_view": row["author_view"],
            "interpretation": row["interpretation"], "question": row["question"],
            "interest": interest, "text": evidence[:16000], "truncated": len(evidence) > 16000,
            "insight_ids": [item["id"] for item in store.observation_links(row["packet_id"]) if item["kind"] == "event"][:20]}


def lab_learning_detail(store, *, id, cfg):
    identity = _number(id)
    for row in store.learning_preview(cfg):
        if row["memory_id"] == identity:
            item = store.get_memory(identity)
            return {"available": True, "title": row["title"], "text": item["content"][:16000],
                    "truncated": len(item["content"]) > 16000, "reason": row["reason"],
                    "retention_reason": row["retention_reason"]}
    return {"available": False}


def lab_insight_detail(store, *, id):
    identity = _number(id)
    item = store.get_memory(identity)
    if item is None or item["kind"] != "event":
        return {"available": False}
    sources = store.observation_sources(identity, scope="gui")
    if not sources:
        return {"available": False}
    content = item["content"]
    return {"available": True, "title": item["title"][:200], "text": content[:16000],
            "truncated": len(content) > 16000,
            "sources": [{**_lab_source_summary(source), "excerpt": (source.get("evidence") or "")[:4000],
                         "excerpt_truncated": len(source.get("evidence") or "") > 4000}
                        for source in sources[:12]]}


def lab_memory_available(store, *, id=None):
    identity = _number(id)
    if identity is None:
        raise ObservationError("缺少条目编号")
    now = time.time()
    row = store.conn.execute(f"SELECT 1 FROM memories WHERE id=? AND {GUI_MEMORY}", (identity, now, now)).fetchone()
    return {"available": row is not None}


def list_items(store, *, view="memories", layer="all", kind="all", q="", before=None, ceiling=None) -> dict:
    if view not in ("memories", "tombstones", "skills", "history"):
        raise ObservationError("观察列表类型无效")
    if layer not in ("all", "active", "warehouse", "longterm") or kind not in ("all", "event", "stance"):
        raise ObservationError("观察筛选无效")
    if not isinstance(q, str) or len(q) > 200:
        raise ObservationError("检索文字最多 200 字")
    if view == "history":
        return _history_list(q=q, before=before, ceiling=ceiling)
    before = _number(before)
    ceiling = _number(ceiling)
    if before is not None and ceiling is None:
        raise ObservationError("翻页缺少观察上界，请刷新列表")
    table = {"memories": "memories", "skills": "skills", "tombstones": "memory_tombstones"}[view]
    if ceiling is None:
        ceiling = store.conn.execute(f"SELECT COALESCE(MAX(id),0) FROM {table}").fetchone()[0]
    conditions, args = ["id<=?"], [ceiling]
    if before is not None:
        conditions.append("id<?")
        args.append(before)
    if view == "memories":
        sampled_at = time.time()
        conditions.append(GUI_MEMORY)
        args.extend((sampled_at, sampled_at))
        if layer != "all":
            conditions.append("layer=?")
            args.append(layer)
        if kind != "all":
            conditions.append("kind=?")
            args.append(kind)
        fields = f"{MEMORY_META}, substr(title,1,160) AS title, substr(content,1,240) AS preview"
        fields += ", length(title)>160 AS title_truncated, length(content)>240 AS preview_truncated"
        search_fields = ("title", "content", "keywords")
    elif view == "skills":
        fields = f"{SKILL_META}, substr(title,1,160) AS title, substr(content,1,240) AS preview"
        fields += ", length(title)>160 AS title_truncated, length(content)>240 AS preview_truncated"
        search_fields = ("title", "content", "source_titles")
    else:
        fields = "id, memory_id, expired_at, substr(title,1,160) AS title, substr(reason,1,2000) AS reason"
        fields += ", (length(title)>160 OR length(reason)>2000) AS truncated"
        search_fields = ("title", "reason")
    if q:
        # Search original fields without allocating a concatenated copy of long bodies.
        conditions.append("(" + " OR ".join(f"instr(lower({field}),lower(?))>0" for field in search_fields) + ")")
        args.extend([q] * len(search_fields))
    rows = store.conn.execute(
        f"SELECT {fields} FROM {table} WHERE {' AND '.join(conditions)} ORDER BY id DESC LIMIT ?",
        (*args, PAGE_SIZE + 1),
    ).fetchall()
    items = [dict(row) for row in rows[:PAGE_SIZE]]
    return {"items": items, "next_before": items[-1]["id"] if len(rows) > PAGE_SIZE else None,
            "ceiling": ceiling, "sampled_at": time.time()}


def _history_list(*, q, before, ceiling) -> dict:
    before, ceiling = _filename(before), _filename(ceiling)
    if before is not None and ceiling is None:
        raise ObservationError("翻页缺少观察上界，请刷新列表")
    directory = paths.PERSONA_HISTORY_DIR
    if not directory.exists():
        return {"items": [], "next_before": None, "ceiling": ceiling, "sampled_at": time.time()}
    if directory.is_symlink() or paths.PERSONA_DIR.is_symlink():
        raise ObservationError("历史目录不可用")
    deadline = time.monotonic() + 1.0
    before_order = _history_order(before) if before is not None else None
    ceiling_order = _history_order(ceiling) if ceiling is not None else None

    def candidates(entries):
        for entry in entries:
            if time.monotonic() > deadline:
                raise ObservationError("历史条目较多，本次读取超时，请稍后重试")
            name = entry.name
            if (HISTORY_NAME.fullmatch(name) and not entry.is_symlink() and entry.is_file(follow_symlinks=False)
                    and (ceiling_order is None or _history_order(name) <= ceiling_order)
                    and (before_order is None or _history_order(name) < before_order)
                    and q.lower() in name.lower()):
                yield name

    # scandir and nlargest retain only one page even when history is large.
    with os.scandir(directory) as entries:
        names = heapq.nlargest(PAGE_SIZE + 1, candidates(entries), key=_history_order)
    if ceiling is None and names:
        ceiling = names[0]
    items = [{"filename": name, "mtime": (directory / name).stat().st_mtime} for name in names[:PAGE_SIZE]]
    return {"items": items, "next_before": items[-1]["filename"] if len(names) > PAGE_SIZE else None,
            "ceiling": ceiling, "sampled_at": time.time()}


def detail(store, *, view="memories", id=None, offset=0) -> dict:
    offset = _number(offset, default=0, maximum=2147483647)
    if view in ("memories", "skills"):
        identity = _number(id)
        if identity is None:
            raise ObservationError("缺少条目编号")
        fields = MEMORY_META if view == "memories" else SKILL_META
        extra = "keywords" if view == "memories" else "source_titles"
        where, args = "id=?", [offset + 1, DETAIL_SIZE, identity]
        if view == "memories":
            sampled_at = time.time()
            where += " AND " + GUI_MEMORY
            args.extend((sampled_at, sampled_at))
        row = store.conn.execute(
            f"SELECT {fields}, substr(title,1,160) AS title, substr({extra},1,16000) AS {extra}, "
            f"(length(title)>160 OR length({extra})>16000) AS truncated, "
            f"substr(content,?,?) AS text, length(content) AS total_chars FROM {view} WHERE {where}",
            args,
        ).fetchone()
        if row is None:
            raise ObservationError("条目已不存在、已到期或不允许在此界面查看，请刷新列表")
        metadata = dict(row)
        text, total = metadata.pop("text"), metadata.pop("total_chars")
        if view == "memories":
            metadata["source_packet_ids"] = [r[0] for r in store.conn.execute(
                "SELECT packet_id FROM source_memory_dependencies WHERE memory_id=? ORDER BY packet_id", (identity,))]
    elif view in ("persona", "history"):
        if view == "history":
            name = _filename(id)
            if name is None or paths.PERSONA_HISTORY_DIR.is_symlink():
                raise ObservationError("历史快照编号无效")
            path = paths.PERSONA_HISTORY_DIR / name
        else:
            path = paths.PERSONA_FILE
        if not _safe_file(path):
            raise ObservationError("人格或历史快照不存在")
        if path.stat().st_size > FILE_DETAIL_LIMIT:
            raise ObservationError("人格文件超过 4 MiB，详情暂不读取；请在本机检查文件")
        # Bound memory while counting characters (offsets are Unicode characters, not bytes).
        total, selected = 0, []
        with path.open("r", encoding="utf-8") as stream:
            while chunk := stream.read(DETAIL_SIZE):
                start, end = max(0, offset - total), min(len(chunk), offset + DETAIL_SIZE - total)
                if end > start:
                    selected.append(chunk[start:end])
                total += len(chunk)
                if total > FILE_DETAIL_LIMIT:
                    raise ObservationError("人格文件超过读取上限，请在本机检查文件")
        text = "".join(selected)
        metadata = {"filename": path.name, "mtime": path.stat().st_mtime,
                    "version": int(store.meta_get("persona_version", "0") or 0) if view == "persona" else None}
    else:
        raise ObservationError("观察详情类型无效")
    return {"text": text, "offset": offset, "next_offset": offset + len(text) if offset + len(text) < total else None,
            "total_chars": total, "metadata": metadata, "sampled_at": time.time()}
