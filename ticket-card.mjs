import { assetLabels, tenantOrder } from "./operations.mjs";

const statusLabels = {
  assigned: "已派单", pending_dispatch: "待协调", urgent_review: "紧急待确认",
  group_incident: "已纳入群体事件", completed: "维修完成", closed: "已关闭",
};
const priorities = { normal: "普通", high: "高", urgent: "紧急" };
const costStages = { provisional: "暂定", confirmed: "租客已确认", reviewed: "管家复核" };
const caseSources = { initial: "首次报修", resident: "住户补证", manager: "管家核实", consent: "租客确认费用" };

function maskContact(text) {
  return text.replace(/\b(1[3-9]\d)\d{4}(\d{4})\b/g, "$1****$2")
    .replace(/\b(\d{6})\d{8}(\d{3}[\dXx])\b/g, "$1********$2");
}

export function buildTicketCard(order, role) {
  const publicOrder = tenantOrder(order);
  const status = order.completed ? "completed" : order.status;
  const card = {
    basic: {
      id: publicOrder.id, roomId: publicOrder.roomId,
      asset: assetLabels[publicOrder.asset] || publicOrder.asset, priority: publicOrder.priority,
      updatedAt: publicOrder.updatedAt,
    },
    evidence: { description: role === "manager" ? order.description : maskContact(publicOrder.description) },
    liability: { payer: publicOrder.fee ?? "待核实" },
    dispatch: { technician: publicOrder.technician ?? null, incidentId: publicOrder.incidentId ?? null },
    lifecycle: { status },
  };
  if (role === "manager") {
    card.evidence.equipment = order.evidence?.equipment ?? null;
    card.evidence.manualTitle = order.evidence?.manualTitle ?? null;
    card.evidence.history = order.evidence?.responsibilityEvidence ?? [];
    card.liability.basis = order.costs.at(-1)?.evidence ?? order.evidence?.feeBasis ?? null;
    card.liability.history = order.costs;
    card.dispatch.rule = order.rule;
    card.lifecycle.events = order.history;
    card.lifecycle.actions = order.actions.map(({ message }) => message);
  }
  return card;
}

function inline(value) {
  return String(value ?? "—").replace(/[\r\n\t]+/g, " ")
    .replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char])
    .replace(/[\\`*_\[\]]/g, "\\$&");
}

export function renderTicketMarkdown(card) {
  const { basic, evidence, liability, dispatch, lifecycle } = card;
  const status = statusLabels[lifecycle.status] || lifecycle.status;
  const equipment = evidence.equipment;
  return [
    `# 工单 #${basic.id}`, "",
    "## 基本信息",
    `- 房号：${inline(basic.roomId)}`,
    `- 设施：${inline(basic.asset)}`,
    `- 优先级：${priorities[basic.priority] || inline(basic.priority)}`,
    `- 更新时间：${inline(basic.updatedAt)}`, "",
    "## 证据与排查",
    `- 故障描述：${inline(evidence.description)}`,
    ...(equipment ? [`- 设备台账：${[equipment.label, equipment.model, equipment.warrantyStatus].filter(Boolean).map(inline).join(" · ")}`] : []),
    ...(evidence.manualTitle ? [`- 排查手册：${inline(evidence.manualTitle)}`] : []),
    ...(evidence.history ?? []).map(entry => `- ${caseSources[entry.source] || "核验记录"}：${inline(entry.evidence)}`), "",
    "## 费用归属",
    `- 当前归属：${inline(liability.payer)}`,
    ...(liability.basis && !liability.history?.length ? [`- 核验依据：${inline(liability.basis)}`] : []),
    ...(liability.history ?? []).map(cost => `- ${inline(cost.time)} · ${costStages[cost.stage] || inline(cost.stage)} · ${inline(cost.payer)} · ${inline(cost.evidence)}`), "",
    "## 派单",
    `- 维修师傅：${inline(dispatch.technician ?? (lifecycle.status === "pending_dispatch" ? "待分配" : null))}`,
    ...(dispatch.incidentId ? [`- 关联楼栋事件：#${dispatch.incidentId}`] : []),
    ...(dispatch.rule ? [`- 派单依据：${inline(dispatch.rule)}`] : []), "",
    "## 办理记录",
    `- 当前状态：${inline(status)}`,
    ...(lifecycle.events ?? []).map(event =>
      `- ${event.action === "created" ? "登记" : "升级"} · ${inline(statusLabels[event.status] || event.status)} · ${inline(event.rule)}`),
    ...(lifecycle.actions ?? []).map(action => `- ${inline(action)}`),
    "",
  ].join("\n");
}
