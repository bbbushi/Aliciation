"""生成 Alice harness 架构图 → docs/架构图.png（主图）+ docs/架构图/历史版本/（自动留档）
运行：.venv/bin/python tools/make_arch_diagram.py
每次改版：只改下面 VERSION/SUBTITLE/CHANGELOG_LINE 三行；历史版本文件重跑不覆盖。
版本史：v0.1（2026-10-26 MVP）→ v0.2（2026-10-28 思想层/压力卫生/表达层）→ v0.3（2026-10-29 底色捐赠）→ v0.4（2026-10-31 观点生命周期）→ v0.5（2026-11-04 共同组装与协作）→ v0.6（2026-11-28 自主活动·多入口·可观测）。
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT))

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.patches import FancyBboxPatch  # noqa: E402

from matplotlib import font_manager  # noqa: E402

# ---------- 版本信息（改版只动这里） ----------
VERSION = "v0.6"
SUBTITLE = "自主活动 · 多入口 · 可观测"
CHANGELOG_LINE = "v0.6（2026-11-28）：入口层扩为桌面 App（Tauri 2 · desktop_host 私有管道）/ 终端 TUI（AF_UNIX）/ 网页 GUI（room · legacy · orbit 三主题）/ QQ 桥（local_connector）/ CLI / Alice Lab / 本机 Agent，运行基座入图（runtime_paths · instance_lock · runtime_process · steps · profile_maintenance）；对话循环增「回复投影」（分段正文 · [[过程]]/[[反省]] 注释 · 追问缓存），后台协调器单列（Channel · Worker · Discovery · Maintenance · Autonomy）；人格线补原文保留与轻分类、材料六层理解、驻留合同与可恢复安装事务；宪法五模块与能力注册表同源；思想层下接自主活动 v2（activity · autonomy_v2 · 发呆 · 结束回执 · 邀请式交流 · 联系等待 · 思考价值）与睡前日记；网络层入图（对话内检索 · 贴吧/知乎/B站 · 默认全网搜索 · 兴趣导向发现）；协作者调度改为 worker_* 账本与 claude 直调闸门；记忆补来源绑定材料、带来源见闻、学习与 compact/tidy 双维护；横切层改为观测 SDK · 滚动留存 · Alice Lab · 评估；轮末触发器更正为启动时到期 watchers。"


def _setup_font() -> None:
    for name in ["PingFang SC", "Hiragino Sans GB", "Arial Unicode MS", "Heiti SC", "STHeiti"]:
        if any(f.name == name for f in font_manager.fontManager.ttflist):
            plt.rcParams["font.sans-serif"] = [name]
            break
    plt.rcParams["axes.unicode_minus"] = False


_setup_font()

C = {
    "channel": "#4C72B0", "loop": "#55A868", "memory": "#DD8452",
    "persona": "#C44E52", "thought": "#A8579B", "llm": "#8172B3", "storage": "#9A9A9A",
    "lab": "#7f7f7f", "hygiene": "#B0432F",
    "network": "#2F8F83", "collab": "#B0736C", "runtime": "#6F6F6F", "external": "#8A7A5C",
}

# 画布 120 × 112 个单位；x、y 等比（1 单位 ≈ 16.6pt），方框不会被拉变形。
fig, ax = plt.subplots(figsize=(27.6, 25.91))
ax.set_xlim(0, 120)
ax.set_ylim(4.9, 117.5)
ax.axis("off")


def _stamp() -> tuple[str, str]:
    """图角基线：按仓库现状自动计数，避免手写的模块数过期。"""
    py = sum(1 for p in (PROJECT / "alice").rglob("*.py") if "__pycache__" not in p.parts)
    addons = sum(1 for p in (PROJECT / "addons").iterdir()
                 if p.is_dir() and not p.name.startswith((".", "_")))
    web = sum(1 for _ in (PROJECT / "web").glob("*.js"))
    match = re.search(r'__version__\s*=\s*"([^"]+)"',
                      (PROJECT / "alice" / "__init__.py").read_text(encoding="utf-8"))
    date = CHANGELOG_LINE.split("（")[1].split("）")[0]
    return (f"代码基线 {date} · 版本 {match[1] if match else '?'} · alice/ {py} 个 Python 文件（仅标准库）",
            f"addons/ {addons} 个附件目录 · web/ {web} 个脚本")


ax.set_title(f"Alice Harness 架构图（{VERSION} {SUBTITLE}）", fontsize=26, pad=24, fontweight="bold")
left, right = _stamp()
ax.text(2, 116.8, left, ha="left", va="center", fontsize=9.5, color="#777")
ax.text(118, 116.8, right, ha="right", va="center", fontsize=9.5, color="#777")
ax.text(60, 116.8, "核心：经历/捐赠 → 消化 → 观点（先验→验证）→ 人格 ｜ 哲学：存在不假装 · 诚实≠透明 · 关系靠相处沉淀 · 机制优先于条款",
        ha="center", va="center", fontsize=11.5, color="#666", style="italic")


def box(x, y, w, h, title, lines=(), color="#666", title_size=13, line_size=10,
        dashed=False, line_gap=2.6, line_top=5.4):
    ax.add_patch(FancyBboxPatch(
        (x, y), w, h, boxstyle="round,pad=0.35",
        linewidth=0, edgecolor="none", facecolor="white", alpha=0.85, zorder=1,
    ))
    ax.add_patch(FancyBboxPatch(
        (x, y), w, h, boxstyle="round,pad=0.35",
        linewidth=1.6, edgecolor=color, facecolor="none",
        linestyle="--" if dashed else "-", zorder=3,
    ))
    if title:
        ax.text(x + w / 2, y + h - 2.0, title, ha="center", va="top", fontsize=title_size,
                fontweight="bold", color=color, zorder=4)
    for i, ln in enumerate(lines):
        ax.text(x + 1.4, y + h - line_top - i * line_gap, ln, ha="left", va="top",
                fontsize=line_size, color="#333", zorder=4)


def arrow(x1, y1, x2, y2, label="", color="#555", lw=1.6,
          lx=None, ly=None, fs=9, dashed=False):
    ax.annotate(
        "", xy=(x2, y2), xytext=(x1, y1),
        arrowprops=dict(
            arrowstyle="-|>", color=color, lw=lw,
            linestyle="--" if dashed else "-", shrinkA=2, shrinkB=2,
        ), zorder=5,
    )
    if label:
        ax.text(lx if lx is not None else (x1 + x2) / 2,
                ly if ly is not None else (y1 + y2) / 2 + 0.9,
                label, ha="center", fontsize=fs, color=color, zorder=6,
                bbox=dict(fc="white", ec="none", alpha=0.88, pad=1.0))


def tag(x, y, text, color="#555", fs=7.6, ha="left"):
    """贴在短箭头旁的小标签（行内、白底压线）。"""
    ax.text(x, y, text, ha=ha, va="center", fontsize=fs, color=color, zorder=6,
            bbox=dict(fc="white", ec="none", alpha=0.92, pad=0.7))


def chip(x, y, w, h, name, note, color):
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.25",
                                fc=color, ec="none", alpha=0.13, zorder=2))
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.25",
                                fc="none", ec=color, lw=1.0, zorder=3))
    ax.text(x + w / 2, y + h - 1.25, name, ha="center", va="center", fontsize=9.8,
            fontweight="bold", color=color, zorder=4)
    ax.text(x + w / 2, y + 1.2, note, ha="center", va="center", fontsize=7.7,
            color="#444", zorder=4)


# ================= 顶部：用户与入口 =================
ax.text(60, 113.9, "用户", ha="center", va="center", fontsize=15, fontweight="bold",
        bbox=dict(boxstyle="circle,pad=0.45", fc="#EEE", ec="#666"))

box(4, 101.8, 112, 10.4, "入口层 · 多入口共用同一档案（对话 · 人格 · 记忆），全部经公开面汇入 service.ChatService（单写者锁串行）",
    color=C["channel"], title_size=14)
arrow(60, 112.6, 60, 112.4, color=C["channel"])
entries = [
    ("桌面 App", "addons/desktop → desktop_host"),
    ("终端 TUI", "addons/alice_tui → local_socket"),
    ("网页 GUI", "server.py + web/（三主题）"),
    ("QQ 桥", "addons/qq → local_connector"),
    ("命令行 CLI", "python -m alice（serve / chat / …）"),
    ("Alice Lab", "addons/alice_lab → lab_launcher"),
    ("本机 Agent", "dsh_agent（回环桥）· claude_agent（adapter 进程）"),
]
for i, (name, note) in enumerate(entries):
    chip(5.4 + i * 15.74, 103.2, 14.74, 4.6, name, note, C["channel"])
ax.text(60, 102.6, "附件（addons/）不 import alice 内部：桌面经私有继承管道，TUI 经 AF_UNIX，QQ 与 Agent 经本机回环，网页与 Lab 经 HTTP/SSE",
        ha="center", va="center", fontsize=8.6, color="#555", zorder=4)
arrow(60, 101.7, 60, 100.8, color=C["channel"])

# ================= 运行基座 =================
ax.add_patch(FancyBboxPatch((4, 97.2), 112, 3.4, boxstyle="round,pad=0.3",
                            fc="white", ec=C["runtime"], lw=1.3, linestyle="--", zorder=3))
ax.text(60, 98.9, "运行基座：runtime_paths（资源根 / 用户根分离，冻结包不可写）· instance_lock（OS 级单档案锁，服务与 CLI 写者共享）"
                  "· runtime_process（固定可执行模式，冻结态只放行固定附件入口）· steps（宿主步骤生成器：库内步骤与阻塞 I/O 分离）"
                  "· profile_maintenance（离线备份 · 日志化恢复）",
        ha="center", va="center", fontsize=9.0, color="#333", zorder=4)
arrow(60, 97.1, 60, 96.0, color=C["runtime"], dashed=True)

# ================= 运行时核心容器 =================
ax.add_patch(FancyBboxPatch((3, 21.9), 91.2, 73.9, boxstyle="round,pad=0.4",
                            fc="#F7F8FA", ec="#BBBBBB", lw=1.3, zorder=0))

# ---- 后台协调器（ChatService 持有） ----
box(5.5, 89.4, 87, 5.8, "运行时核心（alice/ · 仅标准库）—— ChatService 单写者持有的后台协调器", [
    "ChannelCoordinator 渠道请求（HTTP 202 工作者）· WorkerCoordinator 协作者 · DiscoveryCoordinator 内容发现",
    "MaintenanceRunner 双维护（空闲执行 · 聊天优先）· AutonomyCoordinator 自主探索（5 秒轮询 · 前台让位）· 启动到期 watchers（演化 / 思辨 / 提炼）",
], color="#555", title_size=12.5, line_size=8.6, line_gap=1.1, line_top=2.9)

# ---- 对话循环管线 ----
box(5.5, 79.6, 87, 9.0, "对话循环 loop.chat_turn —— 单一永久会话 = 每轮确定性重组上下文",
    color=C["loop"], title_size=14)
steps = [
    ("① 组装上下文\n宪法 · 人格装配 · C0~C3"),
    ("② 调 LLM · 工具轮\n记忆/历史/人格/思想/检索/派工"),
    ("③ 回复投影\n正文 · 过程/反省注释 · 追问缓存"),
    ("④ 回复入库\nstore.add_turn · 真实回执"),
    ("⑤ 轮末检查\n双维护排队 · 记忆提取"),
]
for i, text in enumerate(steps):
    x = 6.8 + i * 17.28
    ax.add_patch(FancyBboxPatch((x, 82.6), 15.28, 3.0, boxstyle="round,pad=0.25",
                                fc=C["loop"], ec="none", alpha=0.15, zorder=2))
    ax.text(x + 7.64, 84.1, text, ha="center", va="center", fontsize=8.3, zorder=4)
    if i:
        arrow(x - 2.0, 84.1, x - 0.1, 84.1, color=C["loop"], lw=1.4)
ax.text(48.75, 80.7, "工具轮的读取回到装配约束下重装下一请求 · 回复经 reply_sections 投影后再入库 · 轮末只做廉价排队检查",
        ha="center", va="center", fontsize=7.9, color=C["loop"], zorder=4)
for x, label in ((18.5, "① 读"), (48, "装配"), (78.75, "② 调")):
    arrow(x, 79.5, x, 76.8, color=C["loop"], lw=1.4)
    tag(x + 1.0, 78.15, label, color=C["loop"], fs=8.6)

# 网格：左 5.5–31.5 ｜ 中 35–61 ｜ 右 64.5–93；行顶 76.6 / 57.7 / 37.8
# ---- 左上：上下文共同组装 + 宪法 ----
box(5.5, 60.1, 26, 16.5, "每轮上下文共同组装 · 宪法", [
    "┌ C0 块级装配清单与总预算（context · retrieval）",
    "│   stable（宪法/人格/协议）· background 资料 ·",
    "│   index 索引 · 去重 · 完整往返选择",
    "├ 宪法五模块 constitution.json（单一正文来源）",
    "│   身份与存在事实 / 工具使用约束 / 互动与表达",
    "│   记忆使用约定 / 权限说明 —— 正向工作方式 ·",
    "│   有据表达植入生成，不靠逐轮审查",
    "├ 人格装配投影 persona_context · context_persona",
    "│   full 全文 ｜ registry 薄索引 ｜ material 原文材料",
    "├ C1 记忆目录 memory_search / load（nonce · 六态回执）",
    "├ C2 跨轮工作集 context_keep / release（TTL · 容量 · 代际）",
    "└ C3 旧原文只读检索 + 逐字引文前情（history · recap）",
], color=C["loop"], line_size=8.7, line_gap=1.06, line_top=3.2)

# ---- 中上：人格子系统 ----
box(35, 60.1, 26, 16.5, "人格子系统（persona · persona_material）", [
    "两层：底色层（气质 · 标签种子或导入，演化无权改写）",
    "      生长层（性格内容 · 仅提交带依据的分节提案）",
    "导入 —— 单 Markdown 权威 · 两阶段可恢复提交",
    "├ 原文保留 + 轻分类 persona_material(_prepare)",
    "│   原子块字符区间 · 宿主填正文 · 分类不改写原文",
    "├ 结构化准备 expression_*（保留线 · 冻结额度）",
    "材料六层理解 persona_interpretation：标注六层 ·",
    "   唯一定位并剔除身份接管片段",
    "驻留合同 persona_residency：core 常驻 + bundles 按需",
    "生长 persona_growth：依据绑定的分节补丁 · 周级演化",
    "事务 persona_transaction · checkpoint · mode_install",
    "重置 persona_reset：归档旧会话后再装新人格",
], color=C["persona"], line_size=8.7, line_gap=1.06, line_top=3.2)

# ---- 右上：LLM 访问层 + 能力注册表 ----
box(64.5, 60.1, 28.5, 16.5, "LLM 访问层 · 能力注册表（llm / capability_registry）", [
    "· chat_model 对话与评审 · cheap_model 提取 / 整理 / 思辨",
    "· 流式输出 · 至多 3 次尝试 · JSON 对象模式",
    "· 模型目录 model_catalog：固定官方源 · 下拉选择",
    "· 能力注册表 capabilities/commands.json：",
    "   公开 schema 与 SDK 工具同源编译，内部执行器不外露",
    "   模型只填业务参数 · 宿主验权验参 · 回执来自真实执行",
    "· 配置 config / config_edit：只改指定键，其余原样保留",
    "· 用量记账 → turn_metrics（unknown 不记零 · 不阻塞）",
], color=C["llm"], line_size=8.7, line_gap=1.35, line_top=3.2)

# ---- 左中：记忆子系统 ----
box(5.5, 40.2, 26, 17.5, "记忆子系统（store · extraction · maintenance）", [
    "对话轮次 → 批量提取（cheap 模型）→ 三层记忆",
    "   活跃层 0~2 天（全文随取）→ 2 天线 → 仓库层（按需 recall）",
    "   → 7 天线（提及或使用≥1 → 长期）→ 长期层（容量 2000）",
    "   过期物理删除 · 留墓碑供审计 ——「我忘了」是事实陈述",
    "├ 来源绑定材料 discovery_memory：入池不入记忆（影子 · TTL）",
    "├ 带来源见闻 observation_memory：出处 / 版本 / 受众",
    "│   撤回与到期沿依赖传播",
    "├ 学习与价值 learning：兴趣证据 · 来源决定（不调模型）",
    "└ 双维护 maintenance（空闲执行 · 聊天优先 · 模型无维护工具）",
    "     compact：完成的往返 → 接续状态 + 合格记忆候选",
    "     tidy：失效 / 到期 / 分层先行，再去重合并与浓缩",
], color=C["memory"], line_size=8.7, line_gap=1.25, line_top=3.2)

# ---- 中中：思想层 · 自主活动 ----
box(35, 40.2, 26, 17.5, "思想层 · 自主活动（thought · autonomy）", [
    "思想层 thought：把记忆消化为观点（先验 → 验证 → 修订）",
    "   「我现在的想法」小节由库内确定性重建",
    "疑问与联系 thought_workspace：收纳 / 探索 / 保留 / 联系",
    "清醒调度 activity：awake / sleeping · 三模式按内容与轮换加权",
    "自主活动 v2 autonomy + autonomy_v2（默认关闭）",
    "   发呆 idle（零调用）· activity_finish 结束回执 · 进展五分类",
    "   外部依据版本 ≠ 自写版本 · 同依据推演窗口有限",
    "   部分解决：open / waiting_* / paused —— 观点有当前指针",
    "   邀请式交流：先问方便 → 接受绑定真实消息 → 才展开",
    "   联系等待 contact_wait · 思考价值 planning · 交流决定 communication",
    "睡前 sleep_diary：转睡眠先做分层与到期维护，再写短日记",
    "后台共享 background_runtime：一个空闲运行位 + 每日模型账本",
], color=C["thought"], line_size=8.7, line_gap=1.1, line_top=3.2)

# ---- 右中：网络层 ----
box(64.5, 40.2, 28.5, 17.5, "网络层 · 见闻成长（discovery · dialogue_search）", [
    "统一材料链：取得 → 初筛 → 实际阅读 → AI 判断 →",
    "   保存带来源见闻 → 思辨",
    "├ 对话内检索 dialogue_search：模型在聊天里按需自行检索",
    "├ 兴趣导向发现 discovery：一个受监督工作进程，只有宿主写库",
    "│   discovery_worker 子进程 · discovery_sources 有界只读连接器",
    "├ 通道：贴吧 tieba（匿名只读）· 知乎 zhihu · B站 · 默认全网搜索",
    "│   discovery_network：固定出口的显式本机代理路由",
    "├ 附件桥 bilibili_transport · browser_transport（依赖不进核心）",
    "└ 兴趣只按真实用户依据形成与衰减（防自增强）",
], color=C["network"], line_size=8.7, line_gap=1.45, line_top=3.2)

# ---- 左下 + 中下：存储 ----
box(5.5, 24.3, 56, 13.5, "存储与档案（user/ · 本机 only · SQLite）", [
    "user/config.toml —— 接口与各域设置",
    "user/data/alice.db —— turns · memories（三层）· 墓碑 · skills · source_packets",
    "   thought_questions · exploration_runs · v2_* 自主活动表 · diary_entries",
    "   compact / tidy 批次与证据 · channel_requests · worker 账本 · turn_metrics",
    "user/data/persona/ —— persona.md（单 Markdown 权威）· history · CHANGELOG · 准备档案",
    "观测目录 —— 上下文快照元数据与正文（滚动留存 · 按内容 hash 复用）",
    "档案位置由 runtime_paths 解析：源码运行在仓库内 user/，桌面包在 Application Support/Alice",
], color=C["storage"], line_size=8.7, line_gap=1.3, line_top=3.2)

# ---- 右下：协作者调度 ----
box(64.5, 24.3, 28.5, 13.5, "协作者调度（collaborators · worker_*）", [
    "管家 Alice 理解 / 选人 / 写任务书；宿主管身份 · 政策 ·",
    "   预算 · 账本 · 来源资格",
    "├ WorkerCoordinator：GUI 专属，各自授权 · 排队 · 执行槽",
    "│   worker_runtime（独立执行槽）· worker_transport（回环 18765）",
    "│   worker_permissions 质询裁决 · worker_credentials 专用桥密钥",
    "│   worker_tasks / management 任务账本 · worker_artifacts 产物",
    "├ claude 直调闸门（addons/claude_agent）：结构禁区 → 缓存 → GUI 质询",
    "└ 状态四维互不冒充（执行 / 终止 / 验收 / 交付）· 费用未知不算 0",
], color=C["collab"], line_size=8.7, line_gap=1.1, line_top=3.2)

# ---- 列内与列间的数据流 ----
arrow(11, 57.8, 11, 60.0, color=C["memory"], lw=1.3)
tag(11.9, 58.9, "recall 读", color=C["memory"])
arrow(24, 60.0, 24, 57.8, color=C["memory"], lw=1.3)
tag(24.9, 58.9, "remember 写", color=C["memory"])
arrow(42, 57.8, 42, 60.0, color=C["thought"], lw=1.4)
tag(42.9, 58.9, "写「我现在的想法」小节", color=C["thought"])
arrow(32.0, 54.6, 34.5, 54.6, color=C["thought"], lw=1.3)
tag(33.25, 55.6, "消化", color=C["thought"], ha="center")
arrow(34.5, 52.4, 32.0, 52.4, color=C["memory"], lw=1.3)
tag(33.25, 51.4, "stance 落库", color=C["memory"], ha="center")
for x in (14, 50):
    arrow(x, 40.1, x, 37.9, color=C["storage"], lw=1.3)
    tag(x + 0.9, 39.0, "落库", color="#777")

# ================= 右侧：核心之外 =================
box(98.5, 63.9, 19, 8.9, "模型 API（OpenAI 兼容）", color=C["llm"], title_size=12.5)
ax.text(108, 68.3, "智谱 / DeepSeek / …", ha="center", va="center", fontsize=9.6,
        color="#333", zorder=4)
arrow(93.6, 70.4, 97.9, 70.4, color=C["llm"], lw=1.4)
tag(96.2, 71.3, "请求", color=C["llm"], ha="center")
arrow(97.9, 66.4, 93.6, 66.4, color=C["llm"], lw=1.4, dashed=True)
tag(96.2, 65.5, "流式回复", color=C["llm"], ha="center")

box(98.5, 24.3, 19, 33.4, "外部进程 · 本机桥", [
    "隔离工作进程（宿主拉起 · 固定协议）",
    "· discovery_worker 内容发现",
    "· bilibili worker（标准库子进程）",
    "· browser_reader（Playwright 浏览器会话）",
    "本机 Agent 桥",
    "· dsh_agent bridge_plugin",
    "  （127.0.0.1:18765）",
    "· claude_agent adapter · permission_gate",
    "入口类附件（见入口层）",
    "· desktop（Tauri 2）· alice_tui",
    "· qq（官方机器人 · Node SDK）· alice_lab",
    "保留未接线",
    "· testbed_worker · context_inspector",
    "· ui-sample / ui-skills-lab / ui-study-v2",
], color=C["external"], title_size=12.5, line_size=8.4, line_gap=1.75, line_top=3.3)
arrow(93.6, 51.5, 97.9, 51.5, color=C["network"], lw=1.4)
tag(96.2, 52.4, "拉起 · 代发", color=C["network"], ha="center")
arrow(97.9, 47.5, 93.6, 47.5, color=C["network"], lw=1.4, dashed=True)
tag(96.2, 46.6, "结果回传", color=C["network"], ha="center")
arrow(93.6, 33.5, 97.9, 33.5, color=C["collab"], lw=1.4)
tag(96.2, 34.4, "派工", color=C["collab"], ha="center")
arrow(97.9, 29.5, 93.6, 29.5, color=C["collab"], lw=1.4, dashed=True)
tag(96.2, 28.6, "回报 · 产物", color=C["collab"], ha="center")

# ================= 底部：横切层 =================
box(3, 5.9, 114, 13.4, "横切层 · 观测 · 评估 · 验证（观测只读，不改聊天结果）", [
    "观测 SDK context_observer（contract · freeze · observer · sink）：组装接入 + 调用边界冻结 ——「本次快照 = 本次请求」",
    "context_observation 滚动留存（最近 10 请求 · 7 天 · 50MiB）· observation 只读查询 · metrics 可组装监测仪",
    "Alice Lab（addons/alice_lab）：独立只读观察 · 隔离人工验收，经 lab_launcher / lab_observation 授权",
    "评估 evaluation（A1 / R1 · 一次只布防一项）· 验证 tests/pressure · tests/lab · design-lab —— 只做真实环境人工验收",
    "协作约定 AGENTS.md：设计先行 → 用户裁定 → 施工 → 静态检查 → 真人验收 ｜ 出图 tools/make_*_diagram.py",
], color=C["lab"], dashed=True, line_size=9.0, line_gap=1.75, line_top=3.6)
arrow(60, 21.8, 60, 19.6, color=C["lab"], dashed=True)


# ---- 落盘：主图（固定名，文档链接不断）+ 版本留档（重跑不覆盖） ----
def _save() -> None:
    main_png = PROJECT / "docs" / "架构图.png"
    fig.savefig(main_png, dpi=150, bbox_inches="tight", facecolor="white")

    archive_dir = PROJECT / "docs" / "架构图" / "历史版本"
    archive_dir.mkdir(parents=True, exist_ok=True)
    archive_png = archive_dir / f"架构图-{VERSION}-{SUBTITLE}.png"
    if not archive_png.exists():
        fig.savefig(archive_png, dpi=150, bbox_inches="tight", facecolor="white")
        print(f"已留档：docs/架构图/历史版本/{archive_png.name}")
    else:
        print(f"留档已存在（不覆盖）：docs/架构图/历史版本/{archive_png.name}")

    # 版本史注记（人读，随版本更新）
    note = archive_dir.parent / "版本史.md"
    header = [
        "# 架构图版本史", "",
        "主图固定在 [docs/架构图.png](../架构图.png)（文档引用不断链）；每次改版自动留档到本目录。改版只动 `tools/make_arch_diagram.py` 顶部的 VERSION/SUBTITLE。", "",
        "| 版本 | 日期 | 内容 | 文件 |", "|---|---|---|---|",
    ]
    date = CHANGELOG_LINE.split("（")[1].split("）")[0]
    content = CHANGELOG_LINE.split("）：", 1)[-1]
    row = f"| {VERSION} | {date} | {content} | [{archive_png.name}]({archive_dir.name}/{archive_png.name}) |"
    existing = note.read_text(encoding="utf-8").splitlines() if note.exists() else list(header)
    existing = [ln for ln in existing if not ln.startswith(f"| {VERSION} |")]  # 同版本只留最新一行
    if row not in existing:
        existing.append(row)
    note.write_text("\n".join(existing) + "\n", encoding="utf-8")

    print("已生成：docs/架构图.png")


if __name__ == "__main__":
    _save()
