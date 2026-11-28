import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createRepairServer } from "./web.mjs";

async function openWorkspace(t) {
  const dir = await mkdtemp(join(tmpdir(), "pi-repair-web-"));
  const database = join(dir, "fixtures.sqlite");
  const server = createRepairServer({ database, defaultEngine: "local" }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((done) => server.close(done));
    await unlink(database);
    await rmdir(dir);
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (path, body) => fetch(base + path, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const room = async (id) => (await fetch(base + "/api/dashboard?room=" + id)).json();
  return { room, post };
}

test("Web 从费用预判到派单复核均可回查，操作限于所选房间", async (t) => {
  const { room, post } = await openWorkspace(t);
  const input = {
    roomId: "A-301", asset: "toilet", impact: "unusable", reportedCause: "misuse",
    description: "马桶堵住了，完全不能用，我冲了湿巾。",
  };
  const act = (fields) => post("/api/action", { ...input, ...fields });
  const first = await room(input.roomId);
  assert.equal(first.defaultEngine, "local");
  assert.equal(first.rooms.length, 6);
  assert.ok(first.inventory.find((device) => device.asset === input.asset));
  assert.ok(first.manual[input.asset]);
  const choice = await (await act({ type: "submit" })).json();
  assert.equal(choice.action, "fee_confirmation_required");
  assert.equal((await room(input.roomId)).room.orders.length, 0);
  const result = await (await act({ type: "confirm_responsibility_fee", caseId: choice.assessment.id })).json();
  assert.equal(result.written, true);
  const id = result.workOrder.id;
  assert.equal((await act({ type: "manage", action: "close", roomId: "A-302", id })).status, 404);
  const review = await (await act({ type: "review_cost", cause: "wear", id, evidence: "师傅检查确认阀芯自然老化。" })).json();
  assert.equal(review.changed, true);
  const order = (await room(input.roomId)).room.orders[0];
  assert.deepEqual(order.costs.map((row) => [row.stage, row.payer]), [
    ["provisional", "租户"], ["confirmed", "租户"], ["reviewed", review.payer],
  ]);
  assert.ok(order.evidence);
  assert.equal((await room("A-302")).room.orders.length, 0);
  const chat = await (await post("/api/chat", { roomId: "B-401", text: "想报修", engine: "local" })).json();
  assert.equal(chat.engine, "local");
  assert.ok(chat.message);
  const after = await room("B-401");
  assert.equal(after.room.orders.length, 0);
  assert.equal(after.room.messages.at(-1).content, chat.message);
});

test("三轮权责追问封顶后只进入管家待办，管家确认后按实时排班派单", async (t) => {
  const { room, post } = await openWorkspace(t);
  const roomId = "A-302";
  const act = async (fields) => {
    const response = await post("/api/action", { roomId, ...fields });
    return response.json();
  };
  const request = { type: "submit", asset: "kitchen_sink", impact: "unusable", description: "厨房水槽堵塞，已经不能用，请登记维修。" };
  const initial = await act(request);
  assert.equal(initial.action, "responsibility_question");
  const { id: caseId } = initial.assessment;
  assert.equal(initial.assessment.maxRounds, 3);
  const initialLoad = (await room(roomId)).technicians.find((tech) => tech.name === "李师傅").workload;
  const answer = (round, text, fields = {}) => act({ type: "answer_responsibility", caseId, round, answer: text, ...fields });
  await answer(1, "我不知道原因。", { roomId: "B-402" });
  let result = await answer(1, "我看不出来是什么原因。", { confidence: "高", suggestedCause: "wear" });
  assert.equal(result.assessment.round, 2);
  assert.ok(result.assessment.basis);
  await answer(1, "我看不出来是什么原因。");
  assert.equal((await room(roomId)).room.responsibilityCases[0].round, 2);
  result = await answer(2, "不清楚，也记不清什么时候开始的。");
  assert.equal(result.assessment.round, 3);
  result = await answer(3, "没有更多线索。");
  assert.equal(result.action, "manager_review");
  assert.equal(result.assessment.stage, "manager_review");
  assert.ok(result.assessment.history.length >= 3);
  for (const turn of result.assessment.history) {
    assert.ok(turn.basis);
    assert.ok(["低", "中", "高"].includes(turn.confidence));
  }
  await act({ ...request, reportedCause: "wear", feeConfirmed: true });
  const waiting = await room(roomId);
  assert.equal(waiting.room.orders.length, 0);
  assert.equal(waiting.technicians.find((tech) => tech.name === "李师傅").workload, initialLoad);
  assert.equal((await room("B-401")).managerQueue.filter((c) => c.id === caseId).length, 1);

  const confirm = { type: "resolve_responsibility", caseId, cause: "wear", evidence: "管家现场检查，原装排水件自然老化破裂，未见异物。" };
  await act({ ...confirm, roomId: "B-401" });
  await act({ ...confirm, evidence: "" });
  assert.equal((await room(roomId)).room.orders.length, 0);
  const resolved = await act(confirm);
  assert.equal(resolved.workOrder.technician, "李师傅");
  await act(confirm);
  const done = await room(roomId);
  assert.equal(done.room.orders.length, 1);
  assert.equal(done.managerQueue.some((c) => c.id === caseId), false);
  assert.equal(done.room.responsibilityCases[0].orderId, resolved.workOrder.id);
  assert.equal(done.room.orders[0].costs.at(-1).payer, "房东");
});

test("本地演练和手动登记说明自购物品的受理范围，保留原工单", async (t) => {
  const { room, post } = await openWorkspace(t);
  const roomId = "A-301";
  const submit = (fields) => post("/api/action", { roomId, type: "submit", ...fields });
  const fire = await (await submit({ asset: "other", impact: "hazard", description: "我家着火了！" })).json();
  assert.equal(fire.workOrder.status, "urgent_review");
  const before = (await room(roomId)).room.orders;
  const text = "我买的电脑开不了机";
  const response = await post("/api/chat", { roomId, text, engine: "local" });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.match(result.message, /电脑/);
  assert.match(result.message, /售后/);
  assert.doesNotMatch(result.message, /工单\s*#|着火|紧急待确认/);
  const manual = await (await submit({ asset: "other", impact: "unusable", description: text })).json();
  assert.equal(manual.written, false);
  assert.match(manual.basis, /售后/);
  assert.deepEqual((await room(roomId)).room.orders, before);
  const query = await (await post("/api/chat", { roomId, engine: "local", text: "查一下之前的工单" })).json();
  assert.match(query.message, /紧急待确认/);
});
