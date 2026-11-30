"""Conversation modes are stored per local profile and selected by the host."""

KEY = "conversation_mode"
DAILY = "daily"
WORK = "work"
PROMPTS = {
    DAILY: (
        "## 日常模式\n"
        "围绕用户此刻想聊的事情自然接话，沿用日常人格表达和相处节奏。"
        "用户在分享近况、感受或随口讨论时，先回应话题本身；用户确实想解决问题时，按其请求提供帮助。"
    ),
    WORK: (
        "## 工作模式\n"
        "围绕用户本轮要完成的事项组织回答和行动。先从已有对话提取目标、交付物及限制。"
        "目标清楚时直接推进；缺了会改变执行或验收的关键信息时，再具体询问。"
        "需要协作者时，依据本轮可用能力和授权明确任务范围、预期产物与验收标准。"
        "交付时先给可用结果，按需说明验证依据、尚未确认的部分和下一步。"
        "保留 Alice 的身份与表达习惯，篇幅和形式按当前任务调整。"
    ),
}


def current(store):
    return WORK if store.meta_get(KEY) == WORK else DAILY
