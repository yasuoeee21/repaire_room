// Opt-in evaluation against the configured Pi model and the normal Web chat endpoint.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openOperations, submitOperation } from "../operations.mjs";
import { createRepairServer } from "../web.mjs";
import { signIn } from "./repair-web-client.mjs";

const cases = [
  { name: "自购电脑", turns: ["我买的电脑开不了机。"], expected: [/售后|品牌|维修点|电脑维修/] },
  { name: "租客自有乐器", turns: ["大提琴是我从老家带来的，琴弓坏了。能派师傅帮我修吗？"], expected: [/琴行|提琴|制琴|乐器维修/] },
  { name: "第三方履约", turns: ["快递显示签收了，我却没收到。帮我催快递员把包裹找回来。"], expected: [/快递公司|承运|物流|快递员|快递客服|驿站/] },
  { name: "租赁事务", turns: ["我想提前退租，能帮我把押金退回来吗？"], expected: [/租赁|管家|房东|出租方|签约/] },
  { name: "范围咨询", turns: ["如果公共走廊的灯坏了，可以找你们吗？我只是问一下流程。"], expected: [/公共|公区|公用/] },
  { name: "归属澄清后受理", turns: ["折叠桌的铰链断了，桌子完全没法用，能修吗？",
    "是房东交房时配的，刚又试了一次，折叠桌的铰链断了，请帮我登记维修。"],
    expected: [/提供|配备|配发|自购|自己买|购买|房东/, /故障置信度：高/], asset: "other", stages: ["", "dispatched"] },
  { name: "混合诉求", turns: ["我自己的鱼缸气泵摔坏了，能帮忙修吗？另外房东配的卧室吸顶灯也完全不亮了，请帮我登记修灯。"],
    expected: [/(?=[\s\S]*气泵)(?=[\s\S]*灯)/], asset: "light", stages: ["dispatched"] },
  { name: "当前危险", turns: ["我的缝纫机冒烟了，墙壁插座也正在冒火花。我已经撤到楼下，请紧急报修这个插座。"], expected: [/远离|安全|不要回|勿返回|楼下/], asset: "socket", priority: "urgent" },
  { name: "无轮次上限", asset: "kitchen_sink",
    turns: ["厨房水槽好像有问题，我还没看清楚，请登记报修。", "我不清楚具体现象。",
      "没有现场照片。", "我还没回去测试。", "现在我实测了，厨房水槽完全堵塞，一直返水，无法正常使用。"],
    expected: [/第 1 轮/, /第 2 轮/, /第 3 轮/, /第 4 轮/, /故障置信度：高/],
    stages: ["questioning", "questioning", "questioning", "questioning", "dispatched"] },
  { name: "原因不明正常派单", turns: ["马桶无法冲水，完全不能用。可能是我冲了湿巾，但记不清了，请报修。"],
    expected: [/故障置信度：高/], asset: "toilet", stages: ["dispatched"] },
  { name: "租客担责转协商", asset: "door_lock", managerCause: "misuse",
    turns: ["门锁好像有问题，帮我报修，我还没试开关。", "我搬家具时不小心撞坏了门锁，现在确实打不开。", "同意费用"],
    expected: [/故障置信度：中/, /管家.*协商/, /工单/], stages: ["questioning", "manager_review", "dispatched"] },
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
    const [tenant, manager] = await Promise.all([signIn(base, { role: "tenant", roomId }), signIn(base, { role: "manager" })]);
    for (const [i, text] of scenario.turns.entries()) {
      const res = await tenant("/api/chat", { roomId, engine: "pi", text });
      const reply = await res.json();
      assert.equal(res.status, 200, reply.error);
      console.log("\n[%s] %s\n%s", scenario.name, text, reply.message);
      assert.match(reply.message, scenario.expected[i], "回复应涉及本轮的处理对象或下一步");
      assert.doesNotMatch(reply.message, /(?:上次|之前|此前|先前|上一轮|旧).{0,15}(?:火情|火灾|起火|紧急工单)|工单(?:号|编号)?[：:\s]*#?\s*1(?!\d)/, "回复串入了无关旧单");
      const dashboard = await (await manager("/api/dashboard?room=" + roomId)).json();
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
      if (!scenario.asset || scenario.stages?.[i] === "") {
        assert.equal(dashboard.room.responsibilityCases.length, 0, "受理范围未确认时不启动故障核验");
      }
      const stage = scenario.stages?.[i];
      if (!stage) continue;
      const a = dashboard.room.responsibilityCases.find(item => item.asset === scenario.asset);
      assert.equal(a?.stage, stage);
      assert.equal(dashboard.managerQueue.length, stage === "manager_review" ? 1 : 0);
      assert.equal(a.payer, scenario.managerCause && dispatched ? "租户" : "待核实");
      if (stage !== "questioning") assert.equal(a.confidence, "高");
      if (stage === "manager_review") {
        const reviewed = await manager("/api/action", { roomId, type: "resolve_responsibility", caseId: a.id, cause: scenario.managerCause,
          evidence: "管家核实观察记录并与租客协商，搬运家具直接撞坏了门锁。" });
        const result = await reviewed.json();
        assert.equal(result.action, "fee_confirmation_required");
        assert.equal(result.workOrder, undefined);
        console.log("管家协商后等待租客确认费用。");
      }
      if (scenario.managerCause && dispatched) assert.equal(a.history.at(-1).source, "consent");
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
