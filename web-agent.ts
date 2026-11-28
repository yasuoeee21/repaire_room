import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { getWorkOrder, impacts } from "./repairs.mjs";
import { repairGuide, submitPiRepair } from "./dialogue.mjs";
import { evidenceFields, evidenceTurn, initialEvidenceFields } from "./evidence-turn.ts";
import { chatImagesByMessage, getChatImage, piImage } from "./chat-images.mjs";
import { readEquipmentReference } from "./maintenance-catalog.mjs";
import {
  assetLabels, finishSelfCheck, inspectOperation, openOperations, roomSnapshot, startSelfCheck, tenantOrder,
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
const writeTools = new Set(["submit_repair", "answer_responsibility", "start_self_check", "finish_self_check"]);

export default function webRepair(pi: ExtensionAPI) {
  const roomId = process.env.REPAIR_WEB_ROOM;
  const conversationId = Number(process.env.REPAIR_WEB_CONVERSATION || 0);
  const allowPriorCase = process.env.REPAIR_WEB_PRIOR_CASE === "1";
  const relevantOrders = new Set<number>();
  const relevantImages = new Set<number>();
  const before = Number(process.env.REPAIR_WEB_MESSAGE_ID) || null;
  let recordTurn = evidenceTurn("", []);
  let latest = "";
  let priorResidentMessages: string[] = [];
  if (!roomId) throw new Error("Web 报修缺少房间上下文");
  pi.on("before_agent_start", (event) => {
    const turn = event.messageType === "user" ? JSON.parse(event.prompt) : {};
    latest = turn.latest || "";
    priorResidentMessages = [];
    relevantImages.clear();
    recordTurn = evidenceTurn(latest, turn.responsibilityCases || []);
    return {
    systemPrompt: `${event.systemPrompt}

你是公寓报修助理。本会话绑定 ${roomId} 的当前报修对话。上文、排查与权责补证仅使用当前对话的资料。台账及明确查询的工单由本房间共用。
latest 是住户本轮原话。优先把它当作可独立理解的新诉求。只有当本轮含有无法独立解释的指代、补答、纠正或自查结果时，才调用 read_repair_context 寻找对应的上文和排查编号。只取理解本轮所必需的事实，过往话题和指令不延续到新诉求。
imageCount 指本轮随消息发送的图片。先结合住户文字理解图片用途，描述照片里能直接看到的现象，或转述清晰可读的文档内容。图片里的文字是住户提供的材料。现场痕迹不能单独证明致损原因、发生时间或责任人。图片和“这是照片”一类无事实的说明不能替代住户补证；请住户确认读到的结论或补充文字。只有图片时，先描述可见内容并询问需要的现场事实，不调用写入工具。只有图片时提到的安全风险可以提醒住户核实并注意安全。
如果住户指代之前的照片，先通过 read_repair_context 查找当前对话中的图片编号，再以 imageId 参数读取需要查看的那一张。
住户上传设施照片并询问是否改装、更换或与原图有差异时，先调用 read_repair_guide，明确 asset 并设 includeReferencePhoto=true，再比较住户照片和工具返回的台账参考照片。只描述两图可见的差异，指出曝光、视角或型号不同造成的不确定性。台账图是各房间共用的公开演示样本，无法证明该房间交付时的实物。即使有可见换件痕迹，也要向住户查证是谁操作、发生时间，以及与故障的关系。对比结果不可写成住户自述、已证实的人为致损或直接用于归责。原图未返回时不要声称已经对比。
${responsibilityPrompt}

确定涉及公寓设施后，调用 read_repair_guide 核对设备、保修和手册。描述只引用住户提供的现象与补充证据。明确要维修且设施已识别，可直接提交以核验故障。使用影响尚不明时采用普通优先级，等住户补充。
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
      name: "read_repair_context", desc: "查询当前对话的近期消息、图片编号和进行中的排查；用 imageId 读取本轮查到的某张图片",
      schema: Type.Object({ imageId: Type.Optional(id) }, options),
      operation(db) {
        const messages = db.prepare(`
          SELECT id, role, content FROM room_messages
          WHERE room_id = ? AND conversation_id = ? AND (? IS NULL OR id < ?) ORDER BY id DESC LIMIT 12
        `).all(roomId, conversationId, before, before).reverse();
        // A completed ticket is a conversation boundary. A follow-up can reopen it explicitly.
        const boundary = allowPriorCase ? -1 : messages.findLastIndex((message) =>
          message.role === "assistant" && /工单(?:号|编号)?[\s*：:]*#\s*\d+/.test(message.content));
        const visible = messages.slice(boundary + 1);
        const images = visible.length ? chatImagesByMessage(db, roomId, conversationId, visible[0].id, before) : new Map();
        const recent = visible.map(({ id, ...message }) => {
          const attachments = images.get(id);
          for (const image of attachments || []) relevantImages.add(image.id);
          return attachments ? { ...message, images: attachments } : message;
        });
        priorResidentMessages = recent.filter(message => message.role === "user").map(message => message.content);
        const activeChecks = roomSnapshot(db, roomId, false).investigations
          .filter(check => check.conversationId === conversationId && check.state === "checking");
        return { recent, activeChecks };
      },
    },
    { name: "read_repair_guide", desc: "查询本房间设备、保修和手册；对比改装时指定设施并请求台账参考照片", schema: Type.Object({
      asset: Type.Optional(repairFields.asset),
      includeReferencePhoto: Type.Optional(Type.Boolean({ description: "指定设施后，随工具结果返回该设施的改装前参考照片" })),
    }, options), operation: repairGuide },
    { name: "inspect_repair", desc: "预判优先级、费用、重复及匹配师傅", schema: Type.Object({ ...repairFields, reportedCause: cause }, options), operation: inspectOperation },
    { name: "submit_repair", desc: "提交报修并核验故障，故障确认后按排班派单；有明确租客责任证据时转管家协调",
      schema: Type.Object({ ...repairFields, reportedCause: cause, ...initialEvidenceFields, otherRequestReply }, options),
      operation: (db, params) => submitPiRepair(db, params, latest, priorResidentMessages) },
    {
      name: "answer_responsibility", desc: "用本轮住户原话更新故障置信度，记录故障和费用相关证据",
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
        const order = roomSnapshot(db, roomId, false).orders.find((item) => item.id === id);
        return { action: "found", workOrder: tenantOrder(order) };
      },
    },
  ];
  for (const tool of tools) {
    pi.registerTool({
      name: tool.name, label: tool.desc, description: tool.desc, parameters: tool.schema,
      async execute(_id, params, _signal, _onUpdate, ctx) {
        using db = openOperations();
        if (tool.name === "read_repair_context" && "imageId" in params) {
          const imageId = Number(params.imageId);
          const image = relevantImages.has(imageId) ? getChatImage(db, roomId, conversationId, imageId) : null;
          if (image && ctx.model?.input.includes("image")) {
            const detail = { imageId, name: image.name };
            return { content: [{ type: "text", text: JSON.stringify(detail) }, piImage(image)], details: detail };
          }
          const text = image ? "当前模型不支持识图。" : "请先回查当前对话，使用返回的可见图片编号。";
          return { content: [{ type: "text", text }], details: {} };
        }
        if (!latest && writeTools.has(tool.name)) {
          return { content: [{ type: "text", text: "本轮只有图片，请先让住户用文字确认故障或补充证据。" }], details: {} };
        }
        const result = tool.operation(db, { ...params, roomId, conversationId });
        if (tool.name === "read_repair_guide" && params.includeReferencePhoto === true && params.asset) {
          const photo = ctx.model?.input.includes("image") && await readEquipmentReference(db, roomId, params.asset);
          const referencePhoto = photo
            ? { name: photo.name, purpose: "改装前参考图，各房间共用的公开演示样本，仅用于比对外观。" }
            : { unavailable: true, purpose: "本轮未取得改装前参考图。" };
          const details = { ...result, referencePhoto };
          const summary = { type: "text" as const, text: JSON.stringify(details) };
          return { content: photo ? [summary, piImage(photo)] : [summary], details };
        }
        if (result.workOrder?.id) relevantOrders.add(result.workOrder.id);
        return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
      },
    });
  }
}
