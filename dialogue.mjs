import { assetLabels, costRules, finishSelfCheck, inspectOperation, roomSnapshot, startSelfCheck, submitOperation,
  answerResponsibility, cancelResponsibility, confirmResponsibilityFee, tenantOrder } from "./operations.mjs";
import { manual, roomInventory } from "./maintenance-catalog.mjs";
import { hasTenantLiability, judgeFault } from "./responsibility.mjs";
import { describesDanger, deviceNameIn, isProvidedDevice, personalDeviceReply, requestsOrderStatus } from "./repair-scope.mjs";

const statusLabels = {
  assigned: "已派单", pending_dispatch: "待协调", urgent_review: "紧急待确认",
  closed: "已关闭", completed: "维修完成", group_incident: "已纳入群体事件",
};
const priorities = { normal: "普通", high: "高", urgent: "紧急" };
const assetPatterns = [
  ["water_supply", /整户.{0,3}(停水|没水|没有水)|全(家|屋|户|部).{0,4}(停水|没水|没有水)|各处.{0,3}没水|(厨房和卫生间|两个地方|两个水龙头|两处|都).{0,4}(停水|没水|没有水|不出水)/],
  ["kitchen_sink", /水槽|厨房.{0,6}(下水|排水|龙头)|洗菜池/],
  ["bathroom_sink", /洗手[盆池]|洗脸[盆池]|台盆|卫生间.{0,4}(水池|龙头)/],
  ["toilet", /马桶|坐便/], ["ac", /空调|遥控器/], ["socket", /插座|插排/],
  ["light", /电灯|照明|灯/], ["door_lock", /门锁|房门|指纹锁/], ["other", /其他设施/],
];
const symptoms = /排水|下水|滴水|漏水|堵|不通|倒灌|不亮|不制冷|不制热|不凉|不热|不响应|没反应|无反应|没水|没有水|停水|不出水|打不开|无法开|不通电|没电|异响|无法启动|不启动|无法开机|无法冲水|跳闸|破裂|断裂|松动|卡住|关不上|打不开/;
const register = /报修|派单|安排.{0,4}(维修|师傅)|请.{0,3}(上门|登记)|需要.{0,2}(维修|上门)/;
const cancel = /^(取消(报修|登记|派单)?|不用(了|报修|派单)|暂不(报修|同意|派单)|不同意|拒绝|重新开始)[。！!\s]*$/;
const yes = /^(是的?|好[的啊]?|可以|同意|确认|继续)(报修|登记|派单|维修|上门)?[。！!\s]*$/;
const feeConsent = /^(同意|确认|接受)(承担|支付)?(可能产生的|本次|相关)?(自费|费用|付费|收费)(并?(继续|申请|确认)?(派单|报修|登记|上门))?[。！!\s]*$/;
const checkFailed = /没恢复|未恢复|没有恢复|不行|没用|还是|仍(有|未|然)|无效|未解决|没解决/;
const checkPassed = /恢复|好了|解决了|正常了|好用了/;
const scopeQuestion = "这里受理房屋、公寓配套设备和公共设施的维修。请问这件事涉及哪一处公寓设施，现场有什么异常？也可以切换到 Pi 模型，按您的具体诉求判断办理渠道。";

function draftFor(db, roomId, conversationId, engine) {
  const row = db.prepare("SELECT draft FROM conversation_drafts WHERE room_id=? AND conversation_id=? AND engine=?")
    .get(roomId, conversationId, engine);
  return row ? JSON.parse(row.draft) : null;
}

function storeDraft(db, roomId, conversationId, engine, draft) {
  if (!draft) return db.prepare("DELETE FROM conversation_drafts WHERE room_id=? AND conversation_id=? AND engine=?")
    .run(roomId, conversationId, engine);
  db.prepare(`INSERT INTO conversation_drafts(room_id,conversation_id,engine,draft) VALUES(?,?,?,?)
    ON CONFLICT(room_id,conversation_id,engine) DO UPDATE SET draft=excluded.draft`).run(roomId, conversationId, engine, JSON.stringify(draft));
}

function localDeviceReply(db, roomId, conversationId, text) {
  const draft = draftFor(db, roomId, conversationId, "local");
  const reply = personalDeviceReply(text);
  if (reply) {
    storeDraft(db, roomId, conversationId, "local", { stage: "scope", device: deviceNameIn(text), description: text });
    return reply;
  }
  if (draft?.stage !== "scope") return null;
  storeDraft(db, roomId, conversationId, "local", null);
  if (/^(?:是)?(?:我|租客)?(?:自己)?(?:买|带来|带|购置)的[呀啊哦。！!\s]*$/.test(text)) {
    return personalDeviceReply("我自己买的" + draft.device + "坏了");
  }
  if (/^(?:是)?(?:公寓|物业|房东)(?:配备|提供|配|买|留)的[呀啊哦。！!\s]*$/.test(text)) {
    // Carry the device and symptom forward after the resident clarifies ownership.
    const asset = identifyAsset(draft.device) || "other";
    const input = {
      asset, description: appendEvidence(draft.description, "住户补充：公寓配备的" + draft.device),
      impact: impactFrom(draft.description, asset),
    };
    storeDraft(db, roomId, conversationId, "local", { stage: "collect", input });
  }
  return null;
}

export function repairGuide(db, { roomId, asset }) {
  const equipment = roomInventory(db, roomId).filter((row) => !asset || row.asset === asset);
  return { roomId, equipment, manual: asset ? manual[asset] : manual, policy: costRules };
}

export function describeResult(result) {
  const assessment = result.assessment;
  const summary = assessment ? [
    `故障核验 #${assessment.id} · ${assetLabels[assessment.asset]} · ${assessment.round ? `第 ${assessment.round} 轮` : "初始判断"}`,
    `故障置信度：${assessment.confidence}。费用归属：${assessment.payer}。`,
    `判断依据：${assessment.basis}`,
  ].filter(Boolean).join("\n") : "";
  const order = result.workOrder;
  const orderStatus = order?.completed ? statusLabels.completed : statusLabels[order?.status];
  if (order && assessment?.stage === "dispatched") {
    return [summary, ["工单 #" + order.id, orderStatus, order.technician && "维修师傅 " + order.technician]
      .filter(Boolean).join(" · "), order.incidentId && "同栋事件 #" + order.incidentId].filter(Boolean).join("\n");
  }
  if (order) {
    const fee = result.fee || order.costs?.at(-1) || (order.fee && { payer: order.fee });
    return [
      summary, (result.action === "duplicate" ? "已有相同报修，沿用工单 #" : "工单 #") + order.id + " · " + orderStatus,
      [order.roomId, assetLabels[order.asset], priorities[order.priority] + "优先级", order.technician].filter(Boolean).join(" · "),
      "住户描述：" + order.description, order.rule,
      fee && "费用归属：" + fee.payer + "。" + (fee.basis || fee.evidence || ""),
      order.incidentId && "同栋事件 #" + order.incidentId,
      result.housekeeperNotified && "已通知管家站内收件箱。",
      order.updatedAt,
    ].filter(Boolean).join("\n");
  }
  const incident = result.incidentId && `已向管家登记楼栋事件 #${result.incidentId}，请等待公共供水核查。`;
  if (assessment?.stage === "questioning") return [summary, incident, assessment.question].filter(Boolean).join("\n");
  if (assessment?.stage === "manager_review") return summary + "\n管家核实并协商费用后，再继续办理维修。";
  if (result.action === "fee_confirmation_required") {
    return [summary || result.fee?.basis || result.basis, "本次维修可能需要租户承担费用。请回复「同意费用」继续登记，或回复「取消」。"].filter(Boolean).join("\n");
  }
  return result.basis || "请补充当前的故障现象。";
}

// Model tools cannot grant consent. Save the exact quote and consume it only on a later tenant reply.
function rememberAssessment(db, roomId, conversationId, engine, result) {
  if (result.action === "case_in_other_conversation") return result;
  const a = result.assessment;
  storeDraft(db, roomId, conversationId, engine, a && ["questioning", "fee_confirmation", "manager_review"].includes(a.stage)
    ? { stage: "assessment", caseId: a.id } : null);
  return result;
}

export function reportEvidence(text, asset, facilityQuote, mixed) {
  if (!text) return "";
  // Keep complete resident statements. Selecting only a few words can remove a
  // qualifier ("可能…但记不清") or import the cause of a separate damaged item.
  const topics = text.split(/(?:另外|还有(?:一件事|个问题)|另一个问题|顺便问(?:一)?下|至于)/u);
  if (!mixed && topics.length === 1) return text;
  if (!mixed && !topics.some(part => /自购|自带|我买的|我自己的/.test(part) ||
    (identifyAsset(part) && identifyAsset(part) !== asset))) return text;
  const statements = topics.flatMap(part => part.match(/[^，,。；;！？!?\n]+[，,。；;！？!?]?/gu) || []);
  const relevant = statements.filter(part => identifyAsset(part) === asset);
  if (typeof facilityQuote === "string" && facilityQuote.trim() && text.includes(facilityQuote)) {
    // Keep complete clauses at the excerpt boundaries, including adjacent expressions of doubt.
    const offset = text.indexOf(facilityQuote);
    const selected = [];
    let start = 0, stop = -1;
    for (const part of statements) {
      start = text.indexOf(part, start);
      const end = start + part.length;
      if ((start < offset + facilityQuote.length && end > offset) ||
          (start === stop && /^(?:但|不过|也许|我也?不(?:确定|记得)|可能|记不清)/.test(part))) {
        selected.push(part); stop = end;
      }
      start = end;
    }
    if (selected.some(part => relevant.includes(part)) || asset === "other") return selected.join("");
  }
  return relevant.join("");
}

function verifiedScope(text) {
  const statements = text.split(/[，,。；;！？!?\n]/);
  return statements.some(part =>
    !/不确定|可能|是否|是不是|好像|不清楚|不知道|不是|并非|自购|我自带|吗[呀啊]?\s*$/.test(part) &&
    /(?:房东|公寓|出租方|物业|交房时|入住时|房间原本).{0,12}(?:配|提供|随房|交付|自带|留下|附带|装的)|公共(?:设施|区域|走廊|管道|楼道)|公区|共用设施|房屋(?:结构|本体)|墙体|承重墙|墙面|天花板|地板|窗户|窗框|屋顶|固定管线/.test(part));
}

export function submitPiRepair(db, input, latest, priorResidentMessages = []) {
  const { otherRequestReply, facilityQuote, scopeQuote, faultQuote, ...report } = input;
  const sourceEvidence = reportEvidence(latest, report.asset, facilityQuote, Boolean(otherRequestReply));
  if (report.asset === "other" && !(report.impact === "hazard" && describesDanger(latest))) {
    const continuing = /^(?:好[的啊]?|请|麻烦|那就|确认|是[的啊]?|帮我|需要|安排|继续|申请|登记|报修|维修|派单|师傅|上门|吧|[。！!，,\s])+$/u.test(latest || "");
    const verifiedEarlier = typeof scopeQuote === "string" && scopeQuote.trim() && verifiedScope(scopeQuote) &&
      continuing && priorResidentMessages.some(text => text.includes(scopeQuote) && verifiedScope(text));
    if (!verifiedScope(sourceEvidence) && !verifiedEarlier) {
      return { action: "clarify_scope", written: false,
        basis: "请先确认这件设施是交房时随房配备的，还是住户自行添置的？目前未开始权责核验。" };
    }
  }
  const faultEvidence = typeof faultQuote === "string" && faultQuote.length >= 4 &&
    priorResidentMessages.some(text => text.includes(faultQuote)) &&
    (report.asset === "other" || identifyAsset(faultQuote) === report.asset) ? faultQuote : undefined;
  const result = rememberAssessment(db, input.roomId, input.conversationId ?? 0, "pi", submitOperation(db, { ...report, feeConfirmed: false },
    { modelReviewed: true, sourceEvidence, faultEvidence }));
  if (typeof otherRequestReply === "string" && otherRequestReply.trim()) return { ...result, otherRequestReply: otherRequestReply.trim() };
  return result;
}

export function activeAssessments(db, roomId, conversationId = 0) {
  return roomSnapshot(db, roomId, false).responsibilityCases
    .filter(a => a.conversationId === conversationId && ["questioning", "manager_review", "fee_confirmation"].includes(a.stage))
    .map(a => a.history.length <= 13 ? a : { ...a, history: [a.history[0], ...a.history.slice(-12)] });
}

export function recordEvidence(db, engine, input) {
  return rememberAssessment(db, input.roomId, input.conversationId ?? 0, engine, answerResponsibility(db, input, { modelReviewed: engine === "pi" }));
}

function currentAssessment(db, roomId, conversationId, engine, text) {
  const draft = draftFor(db, roomId, conversationId, engine);
  const cases = activeAssessments(db, roomId, conversationId);
  const named = text.match(/核验(?:单)?\s*#?(\d+)/);
  if (named) return cases.find(a => a.id === Number(named[1]));
  if (draft?.stage === "assessment") return cases.find(a => a.id === draft.caseId);
  return !draft && cases.length === 1 ? cases[0] : null;
}

function assessmentCommand(db, roomId, conversationId, engine, text) {
  const consent = feeConsent.test(text);
  if (!consent && !cancel.test(text) && !yes.test(text)) return null;
  const a = currentAssessment(db, roomId, conversationId, engine, text);
  if (!a) return null;
  if (cancel.test(text) && ["questioning", "fee_confirmation", "manager_review"].includes(a.stage)) {
    cancelResponsibility(db, { roomId, conversationId, caseId: a.id });
    storeDraft(db, roomId, conversationId, engine, null);
    return `已取消核验 #${a.id}，本次报修结束。`;
  }
  if (a.stage !== "fee_confirmation") return null;
  const result = consent ? confirmResponsibilityFee(db, { roomId, conversationId, caseId: a.id }) :
    { action: "fee_confirmation_required", assessment: a };
  return describeResult(rememberAssessment(db, roomId, conversationId, engine, result));
}

export function handlePiConfirmation(db, roomId, text, conversationId = 0) {
  const reply = assessmentCommand(db, roomId, conversationId, "pi", text);
  if (reply) return reply;
  const pending = draftFor(db, roomId, conversationId, "pi");
  if (pending?.stage !== "fee") return null;
  if (cancel.test(text)) {
    storeDraft(db, roomId, conversationId, "pi", null);
    return "已取消此次费用确认。";
  }
  if (feeConsent.test(text)) {
    const result = submitOperation(db, { ...pending.input, conversationId, feeConfirmed: true });
    storeDraft(db, roomId, conversationId, "pi", null);
    return describeResult(result);
  }
  if (yes.test(text)) return "如同意本次可能产生的费用，请回复「同意费用」，也可以回复「取消」。";
  // A different issue or new evidence invalidates the previous quote.
  storeDraft(db, roomId, conversationId, "pi", null);
  return null;
}

function impactFrom(text, asset) {
  if (describesDanger(text)) return "hazard";
  if (/不能(正常)?用|不能使用|没法用|无法(正常)?(使用|用|启动|开机|冲水)|用不了|完全堵|无法排水|开不了|进不去|打不开/.test(text)) return "unusable";
  if (asset === "water_supply" && /停水|没水|没有水/.test(text)) return "unusable";
  if (/还能|仍(然)?(可|能)|可以(正常)?用|不影响|能用|轻微|偶尔/.test(text)) return "minor";
  return null;
}

function reportedCause(text) {
  if (/(不是我|并非我|没(有)?(自行|自己)?(改装|弄坏|误用|冲|扔|摔|撞|砸))/.test(text)) return "unknown";
  if (/(我|自己).{0,10}(摔坏|砸坏|撞坏|弄坏|误用|改装|冲入|扔进|冲了.{0,2}(湿巾|异物)|把.{0,8}(冲进|扔进|丢进))/.test(text)) return "misuse";
  if (/自然老化|自然损耗/.test(text)) return "wear";
  return null;
}

function identifyAsset(text) {
  return assetPatterns.find(([, pattern]) => pattern.test(text))?.[0];
}

function appendEvidence(previous, text) {
  if (!previous) return text.slice(0, 300);
  const joined = previous + "；" + text;
  return joined.length <= 300 ? joined : previous.slice(0, 145) + "；" + text.slice(0, 154);
}

function equipmentText(item) {
  return [item.label, item.model, item.warrantyStatus].filter(Boolean).join(" · ");
}

function dispatch(db, input, conversationId, confirmed = false) {
  input = { ...input, conversationId };
  const result = submitOperation(db, { ...input, feeConfirmed: confirmed });
  return describeResult(rememberAssessment(db, input.roomId, conversationId, "local", result));
}

export function replyLocally(db, roomId, text, conversationId = 0) {
  text = text.trim();
  const mentionedRoom = text.match(/\b([ab])\s*[-栋座楼 ]\s*(\d{3})/i);
  if (mentionedRoom && mentionedRoom[1].toUpperCase() + "-" + mentionedRoom[2] !== roomId) {
    return "当前对话绑定 " + roomId + "。请在页面切换到报修房间后重新发送。";
  }
  const scopeReply = localDeviceReply(db, roomId, conversationId, text);
  if (scopeReply) return scopeReply;
  const command = assessmentCommand(db, roomId, conversationId, "local", text);
  if (command) return command;
  let draft = draftFor(db, roomId, conversationId, "local");
  if (cancel.test(text)) {
    if (draft?.stage === "check") finishSelfCheck(db, { roomId, conversationId, checkId: draft.checkId, resolved: false });
    storeDraft(db, roomId, conversationId, "local", null);
    return "此次报修对话已结束。需要时可以重新描述故障。";
  }
  const asset = identifyAsset(text) || (isProvidedDevice(text) ? "other" : undefined);
  if (requestsOrderStatus(text)) {
    const orders = roomSnapshot(db, roomId, false).orders;
    const id = text.match(/(?:工单\s*#?|#)\s*(\d+)/)?.[1];
    const order = id ? orders.find((row) => row.id === Number(id)) : orders[0];
    return order ? describeResult({ workOrder: tenantOrder(order) }) : roomId + " 没有找到对应的工单。";
  }
  if (/查.{0,5}(台账|保修|型号)|保修(到期|多久|状态)|在保吗|设备台账|什么型号/.test(text)) {
    const { equipment } = repairGuide(db, { roomId, asset });
    return equipment.length ? equipment.map((item) => equipmentText(item) + (item.warrantyUntil ? "，保修至 " + item.warrantyUntil : "")).join("\n") : "当前房间没有匹配的设备记录。";
  }
  const a = currentAssessment(db, roomId, conversationId, "local", text);
  const sameSubject = a && (!asset || asset === a.asset);
  if (sameSubject && !describesDanger(text)) {
    const fault = judgeFault(text);
    const fact = fault.confidence !== "低" || fault.cleared || reportedCause(text) || /不(?:太)?清楚|不知道|不确定|说不准|记不清|无法确认|没印象|不记得|忘了|没看(?:到|见)|(?:没(?:有)?|缺少|找不到|无).{0,5}(?:证据|材料|记录|照片|凭证)|还没测试|正常使用|维修记录|检测|检修|验收单|交接记录|入住时|交房时|之前就|公共管|不是我|我没.{0,5}(?:误用|弄坏|改装)/.test(text);
    if (fact && !/[？?]/.test(text)) {
      return describeResult(recordEvidence(db, "local", { roomId, conversationId, caseId: a.id, round: a.round, answer: text }));
    }
    if (/权责|责任|管家|费用|进度|派单|核验/.test(text) || (a.stage === "manager_review" && fact)) {
      return describeResult({ assessment: a, action: a.stage === "fee_confirmation" ? "fee_confirmation_required" : a.stage });
    }
  }
  if (draft?.stage === "fee") {
    if (feeConsent.test(text)) return dispatch(db, draft.input, conversationId, true);
    if (yes.test(text) || /^(费用|收费|为什么|多少钱)/.test(text)) {
      return describeResult({ action: "fee_confirmation_required", fee: inspectOperation(db, draft.input).fee });
    }
    // Invalidate the old quote when the tenant corrects the account, even for the same device.
    const correction = reportedCause(text);
    if (correction && (!asset || asset === draft.input.asset)) {
      draft = { stage: "collect", input: { ...draft.input, reportedCause: correction } };
    } else {
      draft = null;
    }
    storeDraft(db, roomId, conversationId, "local", draft);
  }
  if (draft?.stage === "check") {
    const row = db.prepare("SELECT state FROM investigations WHERE room_id=? AND conversation_id=? AND id=?").get(roomId, conversationId, draft.checkId);
    if (row?.state === "repair" && (yes.test(text) || register.test(text)) && !asset) {
      return dispatch(db, draft.input, conversationId);
    }
    if (row?.state !== "checking") {
      storeDraft(db, roomId, conversationId, "local", null);
      draft = null;
    }
  } else if (!draft && (checkFailed.test(text) || checkPassed.test(text))) {
    const checks = roomSnapshot(db, roomId, false).investigations.filter((row) => row.conversationId === conversationId && row.state === "checking" && (!asset || row.asset === asset));
    if (checks.length > 1) return "这个房间有多项排查，请同时说明设施名称和排查结果。";
    if (checks.length === 1) {
      const check = checks[0];
      draft = { stage: "check", checkId: check.id, input: { asset: check.asset, impact: "minor", description: check.description } };
    }
  }
  if (draft?.stage === "dispatch" && (yes.test(text) || /^(请|需要|我要)?(登记|报修|上门|派单)[。！!\s]*$/.test(text))) {
    return dispatch(db, draft.input, conversationId);
  }
  if (draft?.stage === "dispatch" && !asset && register.test(text) && !symptoms.test(text) &&
      !impactFrom(text, draft.input.asset) && !reportedCause(text)) {
    storeDraft(db, roomId, conversationId, "local", null);
    return scopeQuestion;
  }
  if (draft?.input?.asset && asset && draft.input.asset !== asset) draft = null;
  const previous = draft?.input || {};
  const input = {
    roomId, asset: asset || previous.asset, description: appendEvidence(previous.description, text),
    impact: impactFrom(text, asset || previous.asset) || previous.impact,
    reportedCause: reportedCause(text) || previous.reportedCause || "unknown",
  };
  if (draft?.stage === "check" && input.impact !== "hazard") {
    const failed = checkFailed.test(text);
    const resolved = !failed && checkPassed.test(text);
    if (!failed && !resolved) return "完成上面的检查后，请告诉我「已恢复」或「仍有问题」。";
    const result = finishSelfCheck(db, { roomId, conversationId, checkId: draft.checkId, resolved });
    if (resolved || result.action === "no_active_check") {
      storeDraft(db, roomId, conversationId, "local", null);
      return resolved && result.action === "resolved" ? "已记录自助恢复，本次排查结束。" : "此次排查已结束，可以查看房间记录。";
    }
  }
  if (input.impact === "hazard") {
    input.asset ||= "other";
    return "请先停止使用并远离故障设施，联系现场值班人员。\n" + dispatch(db, input, conversationId);
  }
  const wantsRepair = register.test(input.description) && !/不要.{0,4}(报修|派单)|先不|先别/.test(input.description);
  if (input.asset && wantsRepair && (!input.impact || hasTenantLiability(input.description))) {
    input.impact ||= "minor";
    return dispatch(db, input, conversationId);
  }
  const questions = [];
  const { equipment, manual } = repairGuide(db, input);
  if (!input.asset) questions.push(/停水|没水|没有水/.test(input.description)
    ? "是厨房和卫生间都没有水，还是某一个水龙头没有水？" : scopeQuestion);
  else if (!symptoms.test(input.description) && input.asset !== "water_supply" && input.impact !== "unusable") {
    questions.push((input.asset === "ac" ? manual?.questions?.at(-1) : manual?.questions?.[0]) || "现在能观察到什么现象？");
  }
  if (!input.impact && input.asset) questions.push("现在还能使用吗？");
  if (questions.length) {
    // Keep observations for a follow-up, without carrying unrelated requests into a future order.
    const keepReport = input.asset || input.impact || symptoms.test(input.description);
    storeDraft(db, roomId, conversationId, "local", keepReport ? { stage: "collect", input } : null);
    return [equipment.length === 1 && "台账：" + equipmentText(equipment[0]) + "。", ...questions].filter(Boolean).join("\n");
  }
  if (draft?.stage !== "check" && draft?.stage !== "dispatch") {
    const check = startSelfCheck(db, { ...input, conversationId });
    if (check.action === "check_in_other_conversation") return check.basis;
    if (check.action === "checking") {
      storeDraft(db, roomId, conversationId, "local", { stage: "check", checkId: check.checkId, input });
      return `排查 #${check.checkId} · ${assetLabels[input.asset]}\n${check.step}\n请告诉我「已恢复」或「仍有问题」。`;
    }
  }
  const decision = inspectOperation(db, input);
  if (decision.action === "duplicate") {
    storeDraft(db, roomId, conversationId, "local", null);
    return describeResult(decision);
  }
  if (!["create", "escalate"].includes(decision.action)) return describeResult(decision);
  if (wantsRepair) return dispatch(db, input, conversationId);
  storeDraft(db, roomId, conversationId, "local", { stage: "dispatch", input });
  return [decision.basis, decision.fee?.basis, "是否登记维修？请回复「确认报修」或「取消」。"].filter(Boolean).join("\n");
}
