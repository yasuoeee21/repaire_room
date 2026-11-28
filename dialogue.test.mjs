import assert from "node:assert/strict";
import test from "node:test";
import { openOperations, roomSnapshot, finishSelfCheck, resolveResponsibility, startSelfCheck } from "./operations.mjs";
import { handlePiConfirmation, repairGuide, replyLocally, submitPiRepair } from "./dialogue.mjs";

test("模糊空调报修结合台账追问，按租户确认记录恢复", () => {
  using db = openOperations(":memory:");
  const say = (text) => replyLocally(db, "A-301", text);
  assert.match(say("空调有问题"), /KFR-35GW.*在保/s);
  assert.match(say("不制冷，目前还能用"), /排查 #/);
  assert.match(say("已恢复"), /自助恢复/);
  const { orders, investigations } = roomSnapshot(db, "A-301");
  assert.equal(orders.length, 0);
  assert.equal(investigations[0].state, "resolved");
});

test("对话与工作台双向同步排查状态，同设施可以重新报修", () => {
  using db = openOperations(":memory:");
  const roomId = "A-301";
  const say = (text) => replyLocally(db, roomId, text);
  const { checkId } = startSelfCheck(db, { roomId, asset: "kitchen_sink", impact: "minor", description: "水槽排水慢" });
  assert.match(say("已恢复"), /自助恢复/);
  assert.equal(roomSnapshot(db, roomId).investigations.find((row) => row.id === checkId).state, "resolved");
  say("厨房水槽排水慢，还能用");
  finishSelfCheck(db, { roomId, checkId: roomSnapshot(db, roomId).investigations[0].id, resolved: true });
  assert.match(say("厨房水槽堵住了，完全不能用，请派单"), /故障置信度：高[\s\S]*工单 #1/);
});

test("租客担责先协商，其他房间不能同意费用，费用有异议时可补充材料", () => {
  using db = openOperations(":memory:");
  const say = (text) => replyLocally(db, "A-302", text);
  assert.match(say("我把湿巾冲进了马桶，导致马桶堵了不能用，请派单"), /管家.*协商/);
  replyLocally(db, "A-301", "同意费用");
  assert.equal(roomSnapshot(db, "A-302").orders.length, 0);
  assert.match(say("不是我弄坏的，请报修"), /管家.*协商/);
  assert.equal(roomSnapshot(db, "A-302").responsibilityCases[0].history.at(-1).source, "resident");
});

test("模糊停水区分房间范围，危险升级中断自助", () => {
  using db = openOperations(":memory:");
  const say = (text) => replyLocally(db, "A-301", text);
  assert.match(say("停水了，请报修"), /某一个水龙头/);
  assert.match(say("两个地方都没有水"), /整户停水/);
  assert.match(say("空调遥控没反应，但还能用"), /排查 #/);
  assert.match(say("机器冒烟了"), /紧急待确认/);
  assert.equal(roomSnapshot(db, "A-301").investigations[0].state, "repair");
});

test("本地演练对陌生诉求说明范围，下一次报修独立判断", () => {
  using db = openOperations(":memory:");
  const roomId = "B-403";
  const say = (text) => replyLocally(db, roomId, text);
  assert.match(say("我的提琴面板脱胶了，请师傅上门处理"), /公寓配套设备和公共设施/);
  assert.match(say("我想调整快递收件地址"), /具体诉求判断办理渠道/);
  assert.match(say("门锁打不开"), /是否登记维修/);
  assert.match(say("请上门帮我搬行李"), /哪一处公寓设施/);
  say("确认");
  assert.equal(roomSnapshot(db, roomId).orders.length, 0);
  assert.match(say("门锁打不开，请登记报修"), /故障核验 #1/);
  assert.doesNotMatch(roomSnapshot(db, roomId).responsibilityCases[0].description, /提琴|快递|行李/);
});

test("本地连续追问故障，独立咨询不占用轮次，实际故障确认后派单", () => {
  using db = openOperations(":memory:");
  const roomId = "A-301";
  const say = (text) => replyLocally(db, roomId, text);
  assert.match(say("厨房水槽好像有问题，请报修"), /第 1 轮/);
  say("查询空调型号");
  assert.match(say("我不知道原因"), /第 2 轮/);
  assert.match(say("不确定，交房时没有留照片"), /第 3 轮/);
  assert.match(say("记不清了"), /第 4 轮[\s\S]*故障置信度：中/);
  assert.match(say("现在厨房水槽完全堵塞了"), /故障置信度：高[\s\S]*工单 #1/);
  const { orders, responsibilityCases } = roomSnapshot(db, roomId);
  assert.equal(orders.length, 1);
  assert.equal(responsibilityCases[0].history.length, 5);
});

test("Pi 工具把带费提交绑定到收到的居民后续确认，模型参数不能绕过", () => {
  using db = openOperations(":memory:");
  const request = { roomId: "A-301", asset: "toilet", impact: "unusable", description: "我把湿巾冲进马桶，导致马桶堵塞不能用", reportedCause: "misuse" };
  assert.match(repairGuide(db, request).manual.title, /马桶/);
  const submitted = submitPiRepair(db, { ...request, feeConfirmed: true }, request.description);
  assert.equal(submitted.action, "manager_review");
  assert.equal(handlePiConfirmation(db, "A-301", "同意费用"), null);
  assert.equal(resolveResponsibility(db, { roomId: "A-301", caseId: submitted.assessment.id, cause: "misuse",
    evidence: "管家核实了湿巾导致堵塞的事实。" }).action, "fee_confirmation_required");
  assert.equal(handlePiConfirmation(db, "A-302", "同意费用"), null);
  assert.match(handlePiConfirmation(db, "A-301", "确认"), /同意费用/);
  assert.equal(roomSnapshot(db, "A-301").orders.length, 0);
  assert.match(handlePiConfirmation(db, "A-301", "同意费用"), /工单 #1/);
  assert.equal(handlePiConfirmation(db, "A-301", "同意费用"), null);
  assert.equal(roomSnapshot(db, "A-301").orders[0].costs.at(-1).stage, "confirmed");
});

test("Pi 初次核验以同一设施的住户原话为准，保留猜测并排除同条消息的私人物品证据", () => {
  using db = openOperations(":memory:");
  const request = { roomId: "A-301", asset: "toilet", impact: "unusable", description: "马桶不能用", reportedCause: "unknown" };
  const latest = "马桶无法冲水，完全不能用。可能是我冲了湿巾，但记不清了，请报修。";
  const first = submitPiRepair(db, request, latest).assessment;
  assert.equal(first.confidence, "高");
  assert.equal(first.payer, "待核实");
  assert.equal(first.history[0].evidence, latest);
  const mixed = "我摔坏了自购的气泵，另外请登记房东配的卧室灯不亮了。";
  const light = submitPiRepair(db, { ...request, asset: "light", description: "灯不亮", facilityQuote: "请登记房东配的卧室灯不亮了",
    otherRequestReply: "请联系气泵售后。" }, mixed).assessment;
  assert.equal(light.history[0].evidence, "请登记房东配的卧室灯不亮了。");
  assert.equal(light.confidence, "高");
  assert.equal(light.payer, "待核实");
  const noHuman = submitPiRepair(db, { ...request, asset: "door_lock", description: "我自己改装了门锁" }).assessment;
  assert.equal(noHuman.confidence, "低");
});

test("可移动物件在交付归属澄清前不启动维修核验，交付事实本身不构成致损原因", () => {
  using db = openOperations(":memory:");
  const request = { roomId: "A-301", asset: "other", impact: "unusable", description: "折叠桌铰链断了，不能用" };
  const question = "折叠桌的铰链断了，桌子完全没法用，能修吗？";
  const premature = submitPiRepair(db, { ...request, scopeQuote: "房东交付" }, question);
  assert.equal(premature.action, "clarify_scope");
  assert.equal(roomSnapshot(db, request.roomId).responsibilityCases.length, 0);
  const response = "是房东交房时配的，请帮我登记维修。";
  const accepted = submitPiRepair(db, { ...request, evidenceKind: "none" }, response).assessment;
  assert.equal(accepted.stage, "questioning");
  assert.equal(accepted.payer, "待核实");
  assert.equal(accepted.round, 1);
});
