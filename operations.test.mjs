import assert from "node:assert/strict";
import test from "node:test";
import { judgeEvidence } from "./responsibility.mjs";
import {
  acknowledgeIncident, answerResponsibility, confirmResponsibilityFee, dashboard, finishSelfCheck, inspectOperation, manageOrder,
  openOperations, resolveResponsibility, reviewCost, startSelfCheck, submitOperation,
} from "./operations.mjs";

const sink = { roomId: "A-301", asset: "kitchen_sink", impact: "unusable", description: "水槽完全不能用，检查确认原装接头自然老化。" };

test("只有低风险排查可以自助，恢复后保留记录且无工单", () => {
  using db = openOperations(":memory:");
  const slow = { ...sink, impact: "minor", description: "厨房水槽排水慢，还能用" };
  assert.equal(startSelfCheck(db, { ...slow, description: slow.description + "，水已经外溢" }).action, "not_applicable");
  const { checkId } = startSelfCheck(db, slow);
  assert.equal(startSelfCheck(db, slow).checkId, checkId);
  assert.equal(finishSelfCheck(db, { roomId: "A-302", checkId, resolved: true }).action, "no_active_check");
  assert.equal(finishSelfCheck(db, { roomId: slow.roomId, checkId, resolved: true }).action, "resolved");
  const snapshot = dashboard(db, slow.roomId);
  assert.equal(snapshot.rooms.length, 6);
  assert.equal(snapshot.room.orders.length, 0);
  assert.equal(snapshot.room.investigations[0].state, "resolved");
});

test("费用复核据证据改变归属并保留暂定记录", () => {
  using db = openOperations(":memory:");
  const input = { ...sink, description: "水槽堵塞不能用，我塞进了杂物。", reportedCause: "misuse" };
  assert.equal(submitOperation(db, input).action, "fee_confirmation_required");
  assert.equal(submitOperation(db, { ...input, feeConfirmed: "true" }).written, false);
  assert.equal(dashboard(db, sink.roomId).room.orders.length, 0);
  const { workOrder } = submitOperation(db, { ...input, feeConfirmed: true });
  assert.equal(reviewCost(db, { id: workOrder.id, cause: "wear", evidence: "" }).action, "invalid_input");
  const review = reviewCost(db, { id: workOrder.id, cause: "wear", evidence: "检查确认接头自然老化" });
  assert.deepEqual(review, { action: "reviewed", previous: "租户", payer: "房东", changed: true });
  assert.deepEqual(dashboard(db, sink.roomId).room.orders[0].costs.map(({ payer }) => payer), ["租户", "租户", "房东"]);
});

test("按房间检索保修，工单保存派单时的设备和手册依据，主班满载启用同技能备班", () => {
  using db = openOperations(":memory:");
  db.exec("UPDATE room_equipment SET warranty_until = date('now', '+1 year') WHERE room_id = 'A-301' AND asset = 'ac'");
  db.exec("UPDATE room_equipment SET warranty_until = date('now', '-1 year') WHERE room_id = 'B-403' AND asset = 'ac'");
  const ac = { ...sink, asset: "ac", description: "空调不制冷，风机确认自然老化", reportedCause: "wear" };
  const preview = inspectOperation(db, ac);
  assert.equal(preview.fee.payer, "保修免费");
  assert.equal(preview.evidence.equipment.warrantyStatus, "在保");
  assert.equal(preview.evidence.manualTitle, "空调模式与遥控排查");
  assert.equal(inspectOperation(db, { ...ac, roomId: "B-403" }).fee.payer, "房东");
  assert.equal(submitOperation(db, ac).workOrder.technician, "许师傅");
  const reserve = submitOperation(db, { ...ac, roomId: "A-302" });
  assert.equal(reserve.workOrder.technician, "罗师傅");
  assert.match(reserve.workOrder.rule, /备班/);
  db.prepare("UPDATE room_equipment SET model='更换后的设备' WHERE room_id=? AND asset=?").run(ac.roomId, ac.asset);
  const current = dashboard(db, ac.roomId);
  assert.equal(current.inventory.find(({ asset }) => asset === "ac").model, "更换后的设备");
  assert.equal(current.room.orders[0].evidence.equipment.model, preview.evidence.equipment.model);
});

test("紧急危险优先升级为人工确认，即使住户选错影响且可能自付", () => {
  using db = openOperations(":memory:");
  const result = submitOperation(db, { ...sink, description: "未见冒烟，但插座有火花", asset: "socket", impact: "minor", reportedCause: "misuse" });
  assert.equal(result.workOrder.status, "urgent_review");
  assert.equal(result.workOrder.technician, null);
  assert.equal(startSelfCheck(db, { ...sink, asset: "ac", impact: "minor", description: "遥控器没反应，没有焦味" }).action, "checking");
});

test("待派工单补证改判住户承担，释放名额后先确认再派单", () => {
  using db = openOperations(":memory:");
  const occupied = submitOperation(db, sink);
  submitOperation(db, { ...sink, roomId: "A-302" });
  const { workOrder } = submitOperation(db, { ...sink, roomId: "A-303" });
  reviewCost(db, { id: workOrder.id, cause: "misuse", evidence: "拆检发现住户自行改装的接头" });
  manageOrder(db, { id: occupied.workOrder.id, action: "close" });
  assert.equal(manageOrder(db, { id: workOrder.id, action: "retry" }).action, "fee_confirmation_required");
  assert.equal(manageOrder(db, { id: workOrder.id, action: "retry", feeConfirmed: true }).action, "assigned");
  assert.equal(dashboard(db, "A-303").room.orders[0].costs.at(-1).stage, "confirmed");
});

test("补充报修升级不能绕过已有费用复核，同一单保留前后两份证据", () => {
  using db = openOperations(":memory:");
  const start = submitOperation(db, { ...sink, impact: "minor", description: "检查确认原装水槽接头自然老化，目前轻微滴水" });
  reviewCost(db, { id: start.workOrder.id, cause: "misuse", evidence: "现场发现非原装接头，租户确认自行改装过" });
  assert.equal(submitOperation(db, sink).action, "fee_confirmation_required");
  assert.equal(submitOperation(db, { ...sink, feeConfirmed: true }).action, "escalated");
  const [order] = dashboard(db, sink.roomId).room.orders;
  assert.equal(order.evidenceHistory.length, 2);
  assert.deepEqual(order.costs.map(({ stage }) => stage), ["provisional", "reviewed", "confirmed"]);
});

test("师傅满载时保留待协调，关闭旧单后可以重新派单", () => {
  using db = openOperations(":memory:");
  const first = submitOperation(db, sink);
  submitOperation(db, { ...sink, roomId: "A-302" });
  const waiting = submitOperation(db, { ...sink, roomId: "A-303" });
  assert.equal(waiting.workOrder.status, "pending_dispatch");
  assert.equal(manageOrder(db, { id: waiting.workOrder.id, action: "retry" }).action, "still_full");
  manageOrder(db, { id: first.workOrder.id, action: "close" });
  assert.equal(manageOrder(db, { id: waiting.workOrder.id, action: "retry" }).technician, "李师傅");
  assert.equal(dashboard(db, "A-303").room.orders[0].status, "assigned");
});

test("同栋不同房间的停水合并并通报管家，单户重复不会触发", () => {
  using db = openOperations(":memory:");
  const water = { ...sink, asset: "water_supply", description: "整户停水，物业通知公共主管故障" };
  assert.equal(submitOperation(db, water).housekeeperNotified, undefined);
  assert.equal(submitOperation(db, water).action, "duplicate");
  assert.equal(dashboard(db, water.roomId).incidents.length, 0);
  submitOperation(db, { ...water, roomId: "B-401" });
  assert.equal(dashboard(db, water.roomId).incidents.length, 0);
  const result = submitOperation(db, { ...water, roomId: "A-302" });
  assert.equal(result.households, 2);
  assert.equal(result.housekeeperNotified, true);
  assert.equal(dashboard(db, water.roomId).room.orders[0].status, "group_incident");
  assert.match(dashboard(db, water.roomId).incidents[0].message, /2 户/);
  acknowledgeIncident(db, result.incidentId);
  assert.ok(dashboard(db, water.roomId).incidents[0].readAt);
});

test("派单前记录逐轮判断，模糊的租客责任经补证反转到房东", () => {
  using db = openOperations(":memory:");
  const input = { ...sink, asset: "toilet", description: "马桶不能用。可能是我冲了湿巾，但记不清。" };
  const initial = submitOperation(db, input);
  assert.equal(initial.action, "responsibility_question");
  assert.equal(initial.assessment.confidence, "中");
  assert.equal(initial.assessment.payer, "租户");
  assert.equal(dashboard(db, sink.roomId).room.orders.length, 0);
  const resolved = answerResponsibility(db, { roomId: sink.roomId, caseId: initial.assessment.id, round: 1,
    answer: "入住验收单写明原装水箱排水阀自然老化，入住前同样故障。" });
  assert.equal(resolved.workOrder.status, "assigned");
  assert.equal(resolved.assessment.payer, "房东");
  assert.deepEqual(resolved.assessment.history.map(({ payer,confidence }) => [payer,confidence]), [["租户","中"],["房东","高"]]);
  assert.equal(resolved.evidence.responsibilityCaseId, initial.assessment.id);
});

test("三轮上限、人工队列、房间隔离、费用同意及重放", () => {
  using db = openOperations(":memory:");
  const input = { ...sink, description: "厨房水槽堵塞，完全无法使用" };
  const initial = submitOperation(db, { ...input, reportedCause: "wear", confidence: "高" });
  assert.equal(initial.assessment.confidence, "低");
  const args = { caseId: initial.assessment.id, roomId: input.roomId, answer: "暂时无法确认原因" };
  assert.equal(answerResponsibility(db, { ...args, round: 1, roomId: "A-302" }).action, "not_found");
  assert.equal(resolveResponsibility(db, { ...args, cause: "shared", evidence: "记录" }).action, "responsibility_question");
  for (let round = 1; round <= 3; round++) {
    const result = answerResponsibility(db, { ...args, round });
    assert.equal(result.assessment.round, Math.min(round + 1, 3));
    assert.equal(answerResponsibility(db, { ...args, round }).assessment.history.length, round + 1);
  }
  const queue = dashboard(db, input.roomId);
  assert.equal(queue.room.orders.length, 0);
  assert.equal(queue.managerQueue.length, 1);
  assert.equal(queue.technicians.reduce((sum, t) => sum + t.workload, 0), 0);
  assert.equal(submitOperation(db, { ...input, feeConfirmed: true, description: "我确认自然老化" }).action, "manager_review");
  assert.equal(resolveResponsibility(db, { ...args, roomId: "A-303", cause: "misuse", evidence: "照片" }).action, "not_found");
  assert.equal(resolveResponsibility(db, { ...args, cause: "unknown", evidence: "不详" }).action, "invalid_input");
  const manager = resolveResponsibility(db, { ...args, cause: "misuse", evidence: "现场取出的部件与住户更换记录一致" });
  assert.equal(manager.action, "fee_confirmation_required");
  assert.equal(manager.assessment.history.at(-1).source, "manager");
  assert.equal(dashboard(db, input.roomId).room.orders.length, 0);
  assert.equal(answerResponsibility(db, { ...args, round: 3,
    answer: "我不同意费用，检测报告确认原装部件自然老化。" }).action, "manager_review");
  assert.equal(confirmResponsibilityFee(db, args).action, "manager_review");
  assert.equal(resolveResponsibility(db, { ...args, cause: "misuse", evidence: "已核实新报告属于另一台设备，现场确认异物堵塞。" }).action, "fee_confirmation_required");
  assert.equal(confirmResponsibilityFee(db, args).workOrder.status, "assigned");
  assert.equal(confirmResponsibilityFee(db, args).written, false);
  assert.equal(dashboard(db, input.roomId).room.orders.length, 1);
});

test("不把否定核验、原因标签或模型编写的摘要当作责任证据", () => {
  for (const description of ["还没确认原装阀门是不是老化", "没有维修记录能证明老化", "怀疑是共用管道的问题"]) {
    using db = openOperations(":memory:");
    const result = submitOperation(db, { ...sink, description, reportedCause: "wear", confidence: "高" });
    assert.equal(result.action, "responsibility_question");
    assert.notEqual(result.assessment.confidence, "高");
  }
  using db = openOperations(":memory:");
  const result = submitOperation(db, { ...sink, description: "检测确认原装阀芯自然老化。" },
    { modelReviewed: true, sourceEvidence: "水槽坏了" });
  assert.equal(result.action, "responsibility_question");
  const quote = "检测报告认定阀门材料疲劳导致失效";
  const args = { roomId: sink.roomId, caseId: result.assessment.id, round: 1, answer: quote, suggestedCause: "wear", evidenceQuote: quote };
  assert.equal(answerResponsibility(db, args).action, "responsibility_question");
  assert.equal(answerResponsibility(db, { ...args, round: 2 }, { modelReviewed: true }).assessment.payer, "房东");
});

test("文书高置信优先于猜测；两份相反的高置信材料保留争议", () => {
  using db = openOperations(":memory:");
  const input = { ...sink, asset: "toilet" };
  const documented = submitOperation(db, { ...input, description: "我怀疑是我冲了湿巾，维修单确认原装阀门自然老化。" });
  assert.equal(documented.assessment.payer, "房东");
  assert.equal(documented.assessment.confidence, "高");
  const second = submitOperation(db, { ...input, roomId: "A-302", description: "马桶堵塞，是我冲了湿巾。" });
  const args = { roomId: "A-302", caseId: second.assessment.id, round: 0, answer: "检测报告确认原装阀门自然老化" };
  const conflict = answerResponsibility(db, args);
  assert.equal(conflict.assessment.confidence, "低");
  assert.equal(conflict.written, false);
  assert.equal(answerResponsibility(db, { ...args, round: 1, answer: "住户补充：维修单确认阀门老化" }).written, false);
  assert.equal(dashboard(db, "A-302").room.orders.length, 0);
});

test("模型对所有权、保修或使用状态的解释不能替代致损证据", () => {
  for (const [text,quote,suggestedCause] of [
    ["是房东交房时配的，请帮我登记维修。", "是房东交房时配的", "wear"],
    ["这台机器是我自己买的。", "是我自己买的", "misuse"],
    ["台账写的是在保修期内。", "台账写的是在保修期内", "wear"],
    ["台账说明这是公共设施，仍在保。", "台账说明这是公共设施", "shared"],
    ["完全不能用了。", "完全不能用了", "wear"],
    ["检测报告认定这台设备是房东配的。", "检测报告认定这台设备是房东配的", "wear"],
    ["因为是房东交房时配的，所以请登记。", "因为是房东交房时配的", "wear"],
    ["原因是门锁不能用。", "原因是门锁不能用", "wear"],
  ]) {
    const finding = judgeEvidence(text, { suggestedCause, evidenceQuote: quote, modelReviewed: true, evidenceKind: "documented_finding" });
    assert.deepEqual([finding.cause, finding.confidence], ["unknown","低"], text);
  }
  const quote = "导向轮的偏心旋转导致滑轨无法回位";
  const novel = judgeEvidence(quote, { suggestedCause: "wear", evidenceQuote: quote, modelReviewed: true, evidenceKind: "hypothesis" });
  assert.deepEqual([novel.cause, novel.confidence], ["wear", "中"]);
});

test("本人承认操作直接损坏与目睹其他人造成损坏分别核验", () => {
  for (const [text,expected] of [
    ["门锁完全不能用了，我搬家具时不小心撞坏了锁，请报修。", "fee_confirmation_required"],
    ["门锁完全不能用了，我搬家具时看见别人撞坏了锁，请报修。", "responsibility_question"],
    ["我发现锁被撞坏了。", "responsibility_question"],
  ]) {
    using db = openOperations(":memory:");
    const result = submitOperation(db, { ...sink, asset: "door_lock", description: text,
      reportedCause: "misuse", evidenceQuote: text, evidenceKind: "firsthand_event" }, { modelReviewed: true, sourceEvidence: text });
    assert.equal(result.action, expected, text);
    assert.equal(result.written, false);
  }
});

test("未获新线索时沿用先前的暂定判断，住户撤回原事实后重新待定", () => {
  using db = openOperations(":memory:");
  const start = submitOperation(db, { ...sink, asset: "toilet", description: "可能是我冲了湿巾，但记不清。" });
  const args = { caseId: start.assessment.id, roomId: sink.roomId, suggestedCause: "wear", evidenceKind: "hypothesis" };
  const reply = answerResponsibility(db, { ...args, round: 1, answer: "其实我也不清楚", evidenceQuote: "我也不清楚" }, { modelReviewed: true });
  assert.equal(reply.assessment.payer, "租户");
  assert.equal(reply.assessment.confidence, "中");
  assert.match(reply.assessment.basis, /沿用上一轮/);
  const withdrawn = answerResponsibility(db, { ...args, round: 2, answer: "不是我冲的，刚刚记错了。" });
  assert.equal(withdrawn.assessment.cause, "unknown");
  assert.equal(withdrawn.assessment.confidence, "低");
});

test("将相邻分句中的来源与明确结论相连，缺少具体结论仍需追问", () => {
  for (const answer of ["找到了入住验收单，上面写明原装水箱排水阀自然老化。入住前就有同样的故障。",
    "维修记录显示，水箱排水阀自然老化。", "找到了一张验收单，但上面没有说明阀门自然老化。", "找到了验收单。"]) {
    using db = openOperations(":memory:");
    const start = submitOperation(db, { ...sink, asset: "toilet", description: "马桶坏了，原因不清楚。" });
    const result = answerResponsibility(db, { roomId: sink.roomId, caseId: start.assessment.id, round: 1, answer });
    assert.equal(result.written, /写明|记录显示/.test(answer), answer);
  }
});

test("两户权责待核的停水即刻通报管家，不预派个人，案件确认后关联原事件", () => {
  using db = openOperations(":memory:");
  const water = { ...sink, asset: "water_supply", description: "整户停水，请报修。" };
  const first = submitOperation(db, water);
  assert.equal(first.action, "responsibility_question");
  submitOperation(db, water);
  assert.equal(dashboard(db, water.roomId).incidents.length, 0);
  const next = submitOperation(db, { ...water, roomId: "A-302" });
  assert.equal(next.housekeeperNotified, true);
  const incident = dashboard(db, water.roomId).incidents[0];
  assert.match(incident.message, /2 户/);
  assert.match(incident.rooms, /A-301/);
  assert.equal(dashboard(db, water.roomId).room.orders.length, 0);
  acknowledgeIncident(db, incident.id);
  answerResponsibility(db, { caseId: first.assessment.id, roomId: water.roomId, round: 1, answer: "原因不清楚" });
  assert.ok(dashboard(db, water.roomId).incidents[0].readAt);
  const resolved = answerResponsibility(db, { caseId: first.assessment.id, roomId: water.roomId, round: 2,
    answer: "物业通知已经确认公共主管故障。" });
  assert.equal(resolved.workOrder.incidentId, incident.id);
  assert.equal(resolved.workOrder.status, "group_incident");
  assert.equal(dashboard(db, water.roomId).technicians.reduce((sum, t) => sum + t.workload, 0), 0);
});
