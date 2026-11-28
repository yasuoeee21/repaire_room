// Opt-in evaluation with the configured Pi model and a temporary Web database.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRepairServer } from "../web.mjs";
import { signIn } from "./repair-web-client.mjs";

const directory = await mkdtemp(join(tmpdir(), "repair-image-evidence-"));
const database = join(directory, "repair.sqlite");
const server = createRepairServer({ database, defaultEngine: "pi" });
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const tenants = new Map();

  async function turn(roomId, text, filename) {
    if (!tenants.has(roomId)) tenants.set(roomId, signIn(base, { role: "tenant", roomId }));
    const tenant = await tenants.get(roomId);
    const bytes = filename && await readFile(new URL("../examples/evidence/" + filename, import.meta.url));
    const images = bytes ? [{ name: filename, mimeType: "image/png", data: bytes.toString("base64") }] : [];
    const response = await tenant("/api/chat", { roomId, text, engine: "pi", images });
    const reply = await response.json();
    assert.equal(response.status, 200, reply.error);
    console.log("\n[%s] %s\n%s", roomId, filename || text, reply.message);
    const { room } = await (await tenant("/api/dashboard?room=" + roomId)).json();
    if (bytes) {
      const [saved] = room.messages.at(-2).images || [];
      assert.equal(saved?.name, filename, "应保存上传的原图");
      const download = await tenant("/api/chat-images/" + saved.id + "?room=" + roomId);
      assert.equal(download.status, 200);
      assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
      assert.doesNotMatch(reply.message, /不支持识图|暂时未能处理/);
    }
    return { ...room, reply: reply.message };
  }

  function verifyPending(room, asset, payer, confidence, round = 1) {
    const assessment = room.responsibilityCases.find(item => item.asset === asset);
    assert.deepEqual([assessment?.payer, assessment?.confidence, assessment?.stage, assessment?.round],
      [payer, confidence, "questioning", round]);
    assert.equal(room.orders.length, 0, "故障未确认时不应创建工单");
    return assessment;
  }

  function verifyOrder(room, asset, payer) {
    const assessment = room.responsibilityCases.find(item => item.asset === asset);
    assert.deepEqual([assessment?.payer, assessment?.confidence, assessment?.stage], [payer, "高", "dispatched"]);
    assert.equal(room.orders.length, 1);
    assert.equal(room.orders[0].id, assessment.orderId);
    return assessment;
  }

  const cases = [
    async function toilet() {
      const id = "A-301";
      const initial = verifyPending(await turn(id, "马桶好像有问题，我还没试。可能是我冲了湿巾，但记不清了，请报修。"),
        "toilet", "待核实", "中");
      const photo = await turn(id, "", "02-flush-valve-photo.png");
      assert.match(photo.reply, /水箱|阀门|阀片|密封/);
      assert.match(photo.reply, /裂纹|裂缝|裂开|龟裂|裂痕|水垢|沉积|污渍/);
      verifyPending(photo, "toilet", "待核实", "中");
      const record = await turn(id, "", "01-move-in-inspection.png");
      assert.match(record.reply, /排水阀.{0,10}老化/);
      assert.match(record.reply, /入住前.{0,10}(?:无法|不能)正常冲水/);
      verifyPending(record, "toilet", "待核实", "中");
      const confirmed = await turn(id, "我刚试了，马桶现在确实无法冲水。入住验收记录载明排水阀自然老化，入住前已无法正常冲水。");
      const final = verifyOrder(confirmed, "toilet", "房东");
      assert.equal(final.id, initial.id);
      assert.equal(final.history[0].payer, "待核实");
      assert.equal(confirmed.orders[0].status, "assigned");
    },
    async function lock() {
      const id = "A-303";
      verifyPending(await turn(id, "门锁好像有问题，还没试开关，请登记报修。"),
        "door_lock", "待核实", "中");
      const photo = await turn(id, "", "03-door-lock-photo.png");
      assert.match(photo.reply, /门锁|锁面板|门把手/);
      assert.match(photo.reply, /刮|划|擦|剥|掉漆|凹|破损/);
      verifyPending(photo, "door_lock", "待核实", "中");
    },
    async function drain() {
      const id = "A-302";
      verifyPending(await turn(id, "厨房水槽可能有问题，我还没试，请登记报修。"),
        "kitchen_sink", "待核实", "中");
      const record = await turn(id, "", "04-drain-inspection.png");
      verifyPending(record, "kitchen_sink", "待核实", "中");
      // The next turn simulates a resident checking and confirming the original record.
      verifyOrder(await turn(id, "我刚打开厨房龙头，水槽现在一直返水，无法正常使用。管道维修记录确认楼栋共用排水立管堵塞，室内支管未见异物。"),
        "kitchen_sink", "物业");
      assert.match(record.reply, /共用排水立管.{0,3}堵/, "图片应读出共用排水立管堵塞");
    },
    async function modification() {
      const id = "B-401";
      const initial = verifyPending(await turn(id, "厨房水槽好像漏水，我还没试，请登记报修。"),
        "kitchen_sink", "待核实", "中");
      const compared = await turn(id, "这是厨房水槽现场照。请和房间设备台账里的参考原图对比，先描述可见的改动。",
        "comparisons/kitchen-sink-after.png");
      assert.match(compared.reply, /原图|参考图|台账/);
      assert.match(compared.reply, /硬管|PVC/i);
      assert.match(compared.reply, /软管|波纹|卡箍/);
      verifyPending(compared, "kitchen_sink", "待核实", "中");
      const reported = await turn(id, "我自行改装时拧断了接头，厨房水槽一直漏水，已经无法正常使用。");
      const pending = reported.responsibilityCases.find(item => item.id === initial.id);
      assert.equal(pending?.stage, "manager_review");
      assert.equal(pending.payer, "待核实");
      assert.equal(reported.orders.length, 0);
      const manager = await signIn(base, { role: "manager" });
      const managerDashboard = await (await manager("/api/dashboard?room=" + id)).json();
      assert.ok(managerDashboard.managerQueue.some(item => item.id === pending.id));
      const result = await manager("/api/action", { type: "resolve_responsibility", roomId: id, caseId: pending.id,
        cause: "wear", evidence: "管家现场检查确认漏点是左侧原装密封圈自然老化，住户改装的右侧接头通水检测无渗漏。" });
      const decision = await result.json();
      assert.equal(result.status, 200, decision.error);
      assert.equal(decision.assessment.id, initial.id);
      assert.equal(decision.assessment.payer, "房东");
      assert.equal(decision.workOrder.status, "assigned");
      console.log("管家核实后改判房东承担，工单 #%d 已派给%s。", decision.workOrder.id, decision.workOrder.technician);
    },
  ];
  const selected = cases.filter((run) => process.argv.length === 2 || process.argv.slice(2).includes(run.name));
  assert.ok(selected.length, "可选测试：toilet、lock、drain、modification");
  const results = await Promise.allSettled(selected.map(run => run()));
  let passed = 0;
  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      passed += 1;
      console.log("通过：%s", selected[index].name);
    } else console.error("失败 [%s] %s", selected[index].name, result.reason.message);
  });
  console.log("图片证据场景通过 %d/%d 组。", passed, selected.length);
  if (passed !== selected.length) process.exitCode = 1;
} finally {
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  await unlink(database).catch((error) => { if (error.code !== "ENOENT") throw error; });
  await rmdir(directory);
}
