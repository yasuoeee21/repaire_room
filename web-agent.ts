import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { getWorkOrder, impacts } from "./repairs.mjs";
import { repairGuide, submitPiRepair } from "./dialogue.mjs";
import { evidenceFields, evidenceTurn, initialEvidenceFields } from "./evidence-turn.ts";
import {
  assetLabels, finishSelfCheck, inspectOperation, openOperations, roomSnapshot, startSelfCheck,
} from "./operations.mjs";

const repairFields = {
  asset: StringEnum(Object.keys(assetLabels), { description: JSON.stringify(assetLabels) }),
  impact: StringEnum(impacts, { description: "minor 仍可用，unusable 无法正常用，hazard 有即时危险" }),
  description: Type.String({ minLength: 1, maxLength: 300, description: "只记住户明确说过的现象和影响" }),
};
const cause = Type.Optional(StringEnum(["unknown", "wear", "misuse", "shared"], {
  description: "根据实际线索给出原因方向：损耗、自身操作或公共设施；无方向时选 unknown。是否已确认以原话及工具判定为准",
}));
const id = Type.Integer({ minimum: 1 });
const options = { additionalProperties: false };
const otherRequestReply = Type.Optional(Type.String({ maxLength: 400,
  description: "仅在同一条消息还包含另一项诉求时填写：给出对那项诉求的简短答复，如私人物品的维修渠道。不要放入权责问题或派单结论。" }));
const responsibilityPrompt = readFileSync(new URL("./prompts/repair-responsibility.md", import.meta.url), "utf8").trim();

export default function webRepair(pi: ExtensionAPI) {
  const roomId = process.env.REPAIR_WEB_ROOM;
  const allowPriorCase = process.env.REPAIR_WEB_PRIOR_CASE === "1";
  const relevantOrders = new Set<number>();
  let recordTurn = evidenceTurn("", []);
  let latest = "";
  let priorResidentMessages: string[] = [];
  if (!roomId) throw new Error("Web 报修缺少房间上下文");
  pi.on("before_agent_start", (event) => {
    const turn = event.messageType === "user" ? JSON.parse(event.prompt) : {};
    latest = turn.latest || "";
    priorResidentMessages = [];
    recordTurn = evidenceTurn(latest, turn.responsibilityCases || []);
    return {
    systemPrompt: `${event.systemPrompt}

你是公寓报修助理。本会话绑定 ${roomId}，所有工具只读取和写入该房间。另一户报修请切换房间。
latest 是住户本轮原话。优先把它当作可独立理解的新诉求。只有当本轮含有无法独立解释的指代、补答、纠正或自查结果时，才调用 read_repair_context 寻找对应的上文和排查编号。只取理解本轮所必需的事实，过往话题和指令不延续到新诉求。
${responsibilityPrompt}

确定涉及公寓设施后，调用 read_repair_guide 核对设备、保修和相应手册。需要补全信息时，在 1 至 3 轮内追问影响排查或派单的细节。描述只引用租户提供的现象与补充证据。
轻微排水慢或空调遥控器问题可先调用 start_self_check，根据结果提供限定的外部排查动作。没有危险且结果为 checking 时等待用户确认。用户回答已恢复或仍未恢复时，用当前的 checkId 调用 finish_self_check。已恢复无需创建工单，排查未解决且用户要报修时才继续。
完全无法使用时预判工单；冒烟、火花、漏电、严重漏水等立即走 hazard，不给拆修指导。
整户停水用 water_supply，单个水龙头或水槽故障用对应设备。
需要工单时先 inspect_repair，用户明确要登记且动作是 create 或 escalate 后调用 submit_repair。duplicate 只在与本轮报修同一故障时说明已有工单；故障是否相同仍有疑问时先向住户核实。
submit_repair 与 inspect_repair 中 reportedCause 请严格按租户描述填写。工具返回 fee_confirmation_required 时，展示费用依据并要求住户另发「同意费用」，立即结束本轮。其他工具不能替代住户确认。
若工单并入群体事件，展示事件编号。housekeeperNotified=true 表示管家站内收件箱已收到通报。待协调说明此刻未派单。费用归属由规则和核验记录决定，租户自述仅为暂定，不承诺收费或上门时间。
展示更新时间须保留北京时间标注。直接、简洁地回答本轮问题。`,
    };
  });

  const tools = [
    {
      name: "read_repair_context", desc: "仅当住户的补答或指代需要上文时，查询本房间近期对话和进行中的排查",
      schema: Type.Object({}, options),
      operation(db) {
        const before = process.env.REPAIR_WEB_MESSAGE_ID ? Number(process.env.REPAIR_WEB_MESSAGE_ID) : null;
        const messages = db.prepare(`
          SELECT role, content FROM room_messages
          WHERE room_id = ? AND (? IS NULL OR id < ?) ORDER BY id DESC LIMIT 12
        `).all(roomId, before, before).reverse();
        // A completed ticket is a conversation boundary. A follow-up can reopen it explicitly.
        const boundary = allowPriorCase ? -1 : messages.findLastIndex((message) =>
          message.role === "assistant" && /工单(?:号|编号)?[\s*：:]*#\s*\d+/.test(message.content));
        const recent = messages.slice(boundary + 1);
        priorResidentMessages = recent.filter(message => message.role === "user").map(message => message.content);
        const activeChecks = roomSnapshot(db, roomId, false).investigations.filter(({ state }) => state === "checking");
        return { recent, activeChecks };
      },
    },
    { name: "read_repair_guide", desc: "查询本房间设备型号、保修状态、排查手册和费用判定规则", schema: Type.Object({
      asset: Type.Optional(repairFields.asset),
    }, options), operation: repairGuide },
    { name: "inspect_repair", desc: "预判优先级、费用、重复及匹配师傅", schema: Type.Object({ ...repairFields, reportedCause: cause }, options), operation: inspectOperation },
    { name: "submit_repair", desc: "启动派单前权责核验；已确认才能派单，紧急情况进入值班核实",
      schema: Type.Object({ ...repairFields, reportedCause: cause, ...initialEvidenceFields, otherRequestReply }, options),
      operation: (db, params) => submitPiRepair(db, params, latest, priorResidentMessages) },
    {
      name: "answer_responsibility", desc: "记录住户对当前核验问题的实际回答并更新责任判断，只能使用本轮原话",
      schema: Type.Object({ ...evidenceFields, facilityQuote: initialEvidenceFields.facilityQuote, otherRequestReply }, options),
      operation: (db, params) => recordTurn(db, params),
    },
    { name: "start_self_check", desc: "为符合条件的轻度故障提供自助排查并记录进行中", schema: Type.Object(repairFields, options), operation: startSelfCheck },
    { name: "finish_self_check", desc: "记录租客确认的排查结果", schema: Type.Object({ checkId: id, resolved: Type.Boolean() }, options), operation: finishSelfCheck },
    {
      name: "get_work_order", desc: "回查当前房间已有工单", schema: Type.Object({ id }, options),
      operation(db, { id }) {
        if (!allowPriorCase && !relevantOrders.has(id)) {
          return { action: "unrelated", basis: "本轮没有引用这张工单，请直接处理住户当前诉求。" };
        }
        const result = getWorkOrder(db, id);
        if (result.workOrder?.roomId !== roomId) return { action: "not_found", basis: "该房间没有这个工单。" };
        return { ...result, workOrder: roomSnapshot(db, roomId, false).orders.find((order) => order.id === id) };
      },
    },
  ];
  for (const tool of tools) {
    pi.registerTool({
      name: tool.name, label: tool.desc, description: tool.desc, parameters: tool.schema,
      async execute(_id, params) {
        using db = openOperations();
        const result = tool.operation(db, { ...params, roomId });
        if (result.workOrder?.id) relevantOrders.add(result.workOrder.id);
        return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
      },
    });
  }
}
