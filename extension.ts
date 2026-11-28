import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import {
  assetSkills,
  getWorkOrder,
  impacts,
} from "./repairs.mjs";
import { inspectOperation, openOperations } from "./operations.mjs";
import { activeAssessments, handlePiConfirmation, submitPiRepair } from "./dialogue.mjs";
import { evidenceFields, evidenceTurn, initialEvidenceFields } from "./evidence-turn.ts";

const repairFields = Type.Object({
  roomId: Type.String({ description: "楼栋与房号，统一成 A-301 格式", minLength: 1 }),
  asset: StringEnum(Object.keys(assetSkills), {
    description: "kitchen_sink 厨房水槽，bathroom_sink 卫生间洗手盆，water_supply 整户停水，toilet 马桶，socket 插座，light 灯，ac 空调，door_lock 门锁，other 其他",
  }),
  impact: StringEnum(impacts, {
    description: "minor 仍可使用，unusable 无法正常使用，hazard 明确存在即时危险",
  }),
  description: Type.String({ minLength: 1, maxLength: 300, description: "只引用租客明确说过的故障和使用影响，保留原话中的部件和现象" }),
  reportedCause: Type.Optional(StringEnum(["unknown", "misuse", "wear", "shared"])),
  ...initialEvidenceFields,
}, { additionalProperties: false });

const responsibilityPrompt = readFileSync(new URL("./prompts/repair-responsibility.md", import.meta.url), "utf8").trim();
const instructions = `
你是长租公寓的中文报修助理。这里的房号、人员和派单记录均为本地演示数据。
${responsibilityPrompt}

确定涉及公寓维修后，新报修需要楼栋房号、故障设施、实际故障现象和对使用的影响。能从描述确定的字段直接提取，缺失的字段合并追问，尤其不要猜房号、是否能正常使用或是否有危险。
填写 description 时沿用租客描述故障和使用影响的原话。只拼接租客明确说过的事实，省略他没说的具体部件、故障原因、危险是否存在等信息。例如“接头轻微滴水，水槽还能用”原样记录，不能增补“下水管”或“无积水”。向租客展示故障描述时以工单字段为准。
把“A栋301”规范成 A-301。演示房间有 A-301 至 A-303、B-401 至 B-403。除非用户询问演示数据，不主动建议租客选一个房号。
用户明确提出报修且信息齐全时，先调用 inspect_repair。遇到 unknown_room 时请核对房号。遇到 duplicate 时告知原工单号和状态，不再新增。
得到 create 或 escalate 时，调用 submit_repair。用户只问预判结果时停在 inspect_repair。查指定工单时直接调用 get_work_order。
以本轮工具结果或用户操作回执为准。核验阶段展示当前责任方向、置信度、依据和下一步。初报、补证或费用确认生成工单后，按回执展示实际工单号和状态，派单成功时补充师傅姓名。
展示更新时间时，原样使用工单的 updatedAt 字段，保留“北京时间，UTC+8”标注。
将 assigned 解释为已派单，pending_dispatch 解释为待协调，urgent_review 解释为待值班人员确认。紧急单直接走登记或升级，不让租客检查危险设施。演示工具只写本地记录，不会联系任何真人。
待协调表示当前有待人工处理的工单。不要承诺以后会自动派单或自动更新状态。
`;

function withDatabase(operation: (db: ReturnType<typeof openOperations>) => object) {
  const db = openOperations();
  try {
    const result = operation(db);
    return {
      content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
      details: result,
    };
  } finally {
    db.close();
  }
}

export default function repairExtension(pi: ExtensionAPI) {
  let roomId = "";
  let latest = "";
  const residentHistory = new Map<string, string[]>();
  let recordTurn = evidenceTurn("", []);
  pi.on("before_agent_start", (event) => {
    const text = event.messageType === "user" ? event.prompt : "";
    if (roomId && latest) residentHistory.set(roomId, [...(residentHistory.get(roomId) || []), latest].slice(-6));
    latest = text;
    using db = openOperations();
    const confirmation = roomId ? handlePiConfirmation(db, roomId, text) : null;
    const cases = roomId ? activeAssessments(db, roomId) : [];
    recordTurn = evidenceTurn(text, cases);
    return { systemPrompt: [event.systemPrompt, instructions.trim(),
      cases.length ? "本户进行中的权责核验：" + JSON.stringify(cases) : "",
      confirmation && "用户本轮操作已有回执，请直接展示：" + confirmation].filter(Boolean).join("\n\n") };
  });

  pi.registerTool({
    name: "inspect_repair",
    label: "核对报修并预判",
    description: "核对演示房间、检查重复工单，并按技能、楼栋、在岗状态和负载预判派单。不写工单。",
    parameters: repairFields,
    async execute(_id, params) {
      roomId = params.roomId.trim().toUpperCase();
      return withDatabase((db) => inspectOperation(db, { ...params, roomId }));
    },
  });

  pi.registerTool({
    name: "submit_repair",
    label: "提交报修并核验权责",
    description: "核对房号与重复报修，启动派单前权责核验。返回核验阶段、下一步或实际工单。",
    parameters: repairFields,
    async execute(_id, params) {
      roomId = params.roomId.trim().toUpperCase();
      return withDatabase((db) => submitPiRepair(db, { ...params, roomId }, latest, residentHistory.get(roomId)));
    },
  });

  pi.registerTool({
    name: "answer_responsibility", label: "补充权责证据", description: "用本轮住户原话回答当前权责核验问题。",
    parameters: Type.Object({ roomId: Type.String(), ...evidenceFields }, { additionalProperties: false }),
    async execute(_id, params) {
      return withDatabase(db => recordTurn(db, { ...params, roomId: params.roomId.trim().toUpperCase() }));
    },
  });

  pi.registerTool({
    name: "get_work_order",
    label: "查询工单",
    description: "按数字工单号查询数据库中的当前状态及变更历史。",
    parameters: Type.Object({ id: Type.Integer({ minimum: 1 }) }, { additionalProperties: false }),
    async execute(_id, { id }) {
      return withDatabase((db) => getWorkOrder(db, id));
    },
  });
}
