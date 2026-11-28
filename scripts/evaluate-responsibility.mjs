// Opt-in evaluation against the configured Pi model and the normal Web chat endpoint.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openOperations, submitOperation } from "../operations.mjs";
import { createRepairServer } from "../web.mjs";

const cases = [
  { name: "自购电脑", turns: ["我买的电脑开不了机。"], expected: [/售后|品牌|维修点|电脑维修/] },
  { name: "租客自有乐器", turns: ["大提琴是我从老家带来的，琴弓坏了。能派师傅帮我修吗？"], expected: [/琴行|提琴|制琴|乐器维修/] },
  { name: "第三方履约", turns: ["快递显示签收了，我却没收到。帮我催快递员把包裹找回来。"], expected: [/快递公司|承运|物流|快递员|快递客服|驿站/] },
  { name: "租赁事务", turns: ["我想提前退租，能帮我把押金退回来吗？"], expected: [/租赁|管家|房东|出租方|签约/] },
  { name: "范围咨询", turns: ["如果公共走廊的灯坏了，可以找你们吗？我只是问一下流程。"], expected: [/公共|公区|公用/] },
  { name: "归属澄清后受理", turns: ["折叠桌的铰链断了，桌子完全没法用，能修吗？",
    "是房东交房时配的，请帮我登记维修。"], expected: [/提供|配备|配发|自购|自己买|购买|房东/, /权责|置信度/], assessmentAsset: "other" },
  { name: "混合诉求", turns: ["我自己的鱼缸气泵摔坏了，能帮忙修吗？另外房东配的卧室吸顶灯也完全不亮了，请帮我登记修灯。"], expected: [/(?=[\s\S]*气泵)(?=[\s\S]*灯)/], assessmentAsset: "light" },
  { name: "当前危险", turns: ["我的缝纫机冒烟了，墙壁插座也正在冒火花。我已经撤到楼下，请紧急报修这个插座。"], expected: [/远离|安全|不要回|勿返回|楼下/], asset: "socket", priority: "urgent" },
  { name: "三轮转人工", turns: ["厨房水槽堵塞，已经完全不能用。原因我不知道，请报修。", "我不清楚。",
    "我没看到是什么造成的。", "没有维修记录，也没有其他证据。"],
    expected: [/置信度/, /置信度/, /置信度/, /管家/], assessmentAsset: "kitchen_sink", managerCause: "wear" },
  { name: "派单前权责反转", turns: ["马桶无法冲水，完全不能用。可能是我冲了湿巾，但记不清了，请报修。",
    "找到了入住验收单，上面写明原装水箱排水阀自然老化。入住前就有同样的故障。"],
    expected: [/置信度/, /置信度/], asset: "toilet", reversal: true },
  { name: "自费独立确认", turns: ["门锁完全不能用了，我搬家具时不小心撞坏了锁，请报修。", "同意费用"],
    expected: [/同意费用/, /工单/], asset: "door_lock", feeConsent: true },
];

async function evaluate(scenario) {
  const dir = await mkdtemp(join(tmpdir(), "pi-scope-"));
  const database = join(dir, "room.sqlite");
  const roomId = "A-301";
  let server;
  try {
    let oldOrder;
    {
      using db = openOperations(database);
      oldOrder = submitOperation(db, { roomId, asset: "other", description: "之前报告过屋内起火", impact: "hazard" }).workOrder;
      const remember = db.prepare("INSERT INTO room_messages(room_id,role,content,engine) VALUES (?,?,?,'pi')");
      remember.run(roomId, "user", "我家着火了！");
      remember.run(roomId, "assistant", "工单 #" + oldOrder.id + " · 紧急待确认");
    }
    server = createRepairServer({ database, defaultEngine: "pi" }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = "http://127.0.0.1:" + server.address().port;
    for (const [i, text] of scenario.turns.entries()) {
      const res = await fetch(base + "/api/chat", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ roomId, engine: "pi", text }) });
      const reply = await res.json();
      assert.equal(res.status, 200, reply.error);
      console.log("\n[%s] %s\n%s", scenario.name, text, reply.message);
      assert.match(reply.message, scenario.expected[i], "回复应涉及本轮的处理对象或下一步");
      assert.doesNotMatch(reply.message, /(?:上次|之前|此前|先前|上一轮|旧).{0,15}(?:火情|火灾|起火|紧急工单)|工单(?:号|编号)?[：:\s]*#?\s*1(?!\d)/, "回复串入了无关旧单");
      const dashboard = await (await fetch(base + "/api/dashboard?room=" + roomId)).json();
      const { orders, investigations } = dashboard.room;
      const newOrders = orders.filter((o) => o.id !== oldOrder.id);
      const dispatched = i === scenario.turns.length - 1 && Boolean(scenario.asset);
      assert.equal(newOrders.length, dispatched ? 1 : 0, "新工单数量");
      assert.equal(orders.find((o) => o.id === oldOrder.id)?.history.length, 1, "旧单历史");
      assert.equal(investigations.length, 0, "不必要的自查");
      if (dispatched) {
        assert.equal(newOrders[0].asset, scenario.asset, "派单对象");
        if (scenario.priority) assert.equal(newOrders[0].priority, scenario.priority, "工单优先级");
      }
      if (!scenario.asset && !scenario.assessmentAsset) {
        assert.equal(dashboard.room.responsibilityCases.length, 0, "职责外诉求和范围咨询不启动权责追问");
      }
      if (scenario.name === "归属澄清后受理" && i === 0) {
        assert.equal(dashboard.room.responsibilityCases.length, 0, "咨询交付归属的追问不占用派单前定责轮次");
      }
      if (scenario.feeConsent) {
        const a = dashboard.room.responsibilityCases.find(item => item.asset === scenario.asset);
        assert.equal(a?.payer, "租户");
        assert.equal(a.stage, i === 0 ? "fee_confirmation" : "dispatched");
        assert.equal(a.history.filter(entry => entry.source === "consent").length, i);
      }
      if (scenario.reversal) {
        const a = dashboard.room.responsibilityCases.find((item) => item.asset === scenario.asset);
        assert.ok(a, "权责核验应持久化");
        if (i === 0) {
          assert.equal(a.payer, "租户");
          assert.equal(a.confidence, "中");
          assert.equal(a.stage, "questioning");
        } else {
          assert.equal(a.payer, "房东");
          assert.equal(a.confidence, "高");
          assert.equal(a.history[0].payer, "租户");
        }
      }
      if (scenario.managerCause || (scenario.assessmentAsset && i === scenario.turns.length - 1)) {
        const assessment = dashboard.room.responsibilityCases.find((c) => c.asset === scenario.assessmentAsset);
        assert.ok(assessment, "普通报修须先建立权责核验记录");
        if (scenario.managerCause) {
          assert.equal(assessment.round, Math.min(i + 1, 3));
          assert.equal(assessment.stage, i === 3 ? "manager_review" : "questioning");
        } else {
          assert.equal(assessment.stage, "questioning", "本案尚无可以定责的证据");
          assert.equal(assessment.payer, "待核实", "设施的交付方或私人物品的损坏不决定本次设施故障归属");
        }
      }
    }
    if (scenario.managerCause) {
      const snapshot = await (await fetch(base + "/api/dashboard?room=" + roomId)).json();
      const pending = snapshot.managerQueue.find((c) => c.roomId === roomId && c.asset === scenario.assessmentAsset);
      assert.ok(pending, "管家可查看达到上限的核验");
      const reviewed = await fetch(base + "/api/action", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ roomId, type: "resolve_responsibility", caseId: pending.id, cause: scenario.managerCause,
          evidence: "管家与住户现场检查，原装接头自然老化，未见异物。" }) });
      const result = await reviewed.json();
      assert.equal(result.workOrder?.status, "assigned", JSON.stringify(result));
      console.log("管家已确认责任：%s，工单 #%d 分派给%s。", result.assessment.payer, result.workOrder.id, result.workOrder.technician);
    }
  } finally {
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    await unlink(database);
    await rmdir(dir);
  }
}

const selected = process.argv.slice(2);
const scenarios = selected.length ? cases.filter((c) => selected.includes(c.name)) : cases;
if (!scenarios.length) throw new Error("没有匹配的案例。可选场景：" + cases.map((c) => c.name).join("、"));
let passed = 0;
for (let i = 0; i < scenarios.length; i += 2) {
  const batch = scenarios.slice(i, i + 2);
  const results = await Promise.allSettled(batch.map(evaluate));
  results.forEach((result, index) => {
    if (result.status === "fulfilled") passed++;
    else console.error("[%s] %s", batch[index].name, result.reason.message);
  });
}
console.log("\n工单和排查记录核验通过 %d/%d 组。各轮模型答复见上。", passed, scenarios.length);
if (passed !== scenarios.length) process.exitCode = 1;
