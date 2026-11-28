import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createRepairServer } from "./web.mjs";
import { openOperations, submitOperation } from "./operations.mjs";
import { openRepairDatabase } from "./repairs.mjs";
import { signIn } from "./scripts/repair-web-client.mjs";

async function openWorkspace(t, seed) {
  const dir = await mkdtemp(join(tmpdir(), "pi-repair-web-"));
  const database = join(dir, "fixtures.sqlite");
  if (seed) seed(database);
  const server = createRepairServer({ database, defaultEngine: "local" }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((done) => server.close(done));
    await unlink(database);
    await rmdir(dir);
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const tenants = new Map();
  const tenant = (roomId) => {
    if (!tenants.has(roomId)) tenants.set(roomId, signIn(base, { role: "tenant", roomId }));
    return tenants.get(roomId);
  };
  const manager = await signIn(base, { role: "manager" });
  const post = async (path, body) => {
    const client = ["manage", "review_cost", "resolve_responsibility", "acknowledge"].includes(body.type) ? manager : await tenant(body.roomId);
    return client(path, body);
  };
  const room = async (id, conversation = 0) =>
    (await (await tenant(id))("/api/dashboard?" + new URLSearchParams({ room: id, conversation }))).json();
  const manageRoom = async (id) => (await manager("/api/dashboard?room=" + id)).json();
  return { base, room, post, database, tenant, manageRoom };
}

test("设备台账的九张参考图按房间授权并返回未编辑的照片", async (t) => {
  const { base, room, tenant, manageRoom } = await openWorkspace(t);
  const roomId = "A-301";
  const { referencePhotos, inventory } = await room(roomId);
  assert.deepEqual(referencePhotos.map(photo => photo.asset), [...inventory.map(item => item.asset), "other"]);
  assert.deepEqual((await manageRoom(roomId)).referencePhotos, referencePhotos);
  const request = await tenant(roomId);
  await Promise.all(referencePhotos.map(async ({ asset, url, sourceUrl, licenseUrl }) => {
    assert.match(sourceUrl, /^https:\/\/commons\.wikimedia\.org\//);
    assert.match(licenseUrl, /^https:\/\/creativecommons\.org\//);
    const image = await request(url);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/jpeg");
    const photo = new URL(`./examples/evidence/comparisons/${asset.replaceAll("_", "-")}-before.jpg`, import.meta.url);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), await readFile(photo));
  }));
  const photoUrl = referencePhotos[0].url;
  assert.equal((await fetch(base + photoUrl)).status, 401);
  assert.equal((await request(photoUrl.replace("A-301", "A-302"))).status, 404);
  assert.equal((await request("/api/equipment-photos/unknown")).status, 404);
});

test("身份会话约束房间与操作，师傅只能完成分派给自己的工单", async (t) => {
  const { base, tenant, manageRoom, post } = await openWorkspace(t);
  assert.equal((await fetch(base + "/api/dashboard")).status, 401);
  assert.equal((await fetch(base + "/api/chat-images/1?room=A-301")).status, 401);
  const choices = await (await fetch(base + "/api/session")).json();
  assert.ok(choices.rooms.includes("A-301"));
  assert.ok(choices.technicians.includes("李师傅"));
  assert.equal(choices.identity, null);

  const submit = async (roomId, asset, description) => (await (await post("/api/action", {
    type: "submit", roomId, asset, description, impact: "unusable",
  })).json()).workOrder;
  const sink = await submit("A-301", "kitchen_sink", "水槽持续漏水，现在已经无法正常使用。");
  const light = await submit("A-302", "light", "客厅的灯完全不亮了。");
  assert.equal(sink.technician, "李师傅");
  assert.equal(light.technician, "周师傅");

  const resident = await tenant("A-301");
  await resident("/api/chat", { roomId: "A-301", text: "私下准备报修的住户消息", engine: "local" });
  const residentData = await (await resident("/api/dashboard")).json();
  assert.equal(residentData.room.orders[0].id, sink.id);
  for (const key of ["rooms", "technicians", "incidents", "managerQueue", "policy"]) assert.ok(!Object.hasOwn(residentData, key), key);
  assert.equal(residentData.room.orders[0].costs, undefined);
  assert.equal((await resident("/api/dashboard?room=A-302")).status, 403);
  assert.equal((await resident("/api/conversations", { roomId: "A-302" })).status, 403);
  assert.equal((await resident("/api/chat", { roomId: "A-302", text: "你好" })).status, 403);
  assert.equal((await resident("/api/action", { roomId: "A-301", type: "manage", action: "close", id: sink.id })).status, 403);
  assert.equal((await resident("/api/action", { roomId: "A-301", type: "acknowledge", id: 1 })).status, 403);

  const managerData = await manageRoom("A-301");
  assert.equal(managerData.rooms.length, 6);
  assert.equal(managerData.room.messages.length, 0);
  assert.deepEqual(managerData.conversations, []);
  assert.equal((await manageRoom("A-302")).room.orders[0].id, light.id);
  const manager = await signIn(base, { role: "manager" });
  assert.equal((await manager("/api/chat", { roomId: "A-301", text: "管理身份不能代发" })).status, 403);

  const worker = await signIn(base, { role: "technician", technician: "李师傅" });
  const { jobs } = await (await worker("/api/dashboard?room=A-302")).json();
  assert.deepEqual(jobs.map(job => job.id), [sink.id]);
  assert.equal(jobs[0].fee, undefined);
  assert.equal((await worker("/api/action", { type: "complete_order", id: light.id, technician: "周师傅" })).status, 404);
  assert.equal((await worker("/api/action", { type: "review_cost", id: sink.id, roomId: "A-301" })).status, 403);
  assert.equal((await (await worker("/api/action", { type: "complete_order", id: sink.id })).json()).action, "completed");
  assert.equal((await (await worker("/api/action", { type: "complete_order", id: sink.id })).json()).action, "unavailable");
  assert.equal((await (await worker("/api/dashboard")).json()).jobs[0].status, "completed");
  assert.equal((await (await resident("/api/dashboard")).json()).room.orders[0].completed, true);
  assert.equal((await manageRoom("A-301")).technicians.find(t => t.name === "李师傅").workload, 0);
  await worker("/api/logout", {});
  assert.equal((await worker("/api/dashboard")).status, 401);
});

test("工单导出沿用登录身份，住户版隐藏管家复核材料", async (t) => {
  const { base, tenant, post } = await openWorkspace(t);
  const roomId = "A-301";
  const result = await (await post("/api/action", {
    type: "submit", roomId, asset: "kitchen_sink", impact: "unusable",
    description: "厨房水槽完全不能用，一直在漏水。联系电话13812345678。",
  })).json();
  const id = result.workOrder.id;
  await post("/api/action", { type: "review_cost", roomId, id, cause: "wear", evidence: "现场核实原装接头自然老化" });
  const path = `/api/orders/${id}/export`;
  assert.equal((await fetch(base + path)).status, 401);
  const worker = await signIn(base, { role: "technician", technician: "李师傅" });
  assert.equal((await worker(path)).status, 403);
  assert.equal((await (await tenant("A-302"))(path + "?room=A-301")).status, 404);
  const resident = await tenant(roomId);
  assert.equal((await resident(path + "?role=manager&format=json")).status, 403);
  const download = await resident(path + "?role=manager");
  assert.equal(download.status, 200);
  assert.match(download.headers.get("content-disposition"), /attachment;.*tenant\.md/);
  const markdown = await download.text();
  assert.match(markdown, new RegExp("# 工单 #" + id));
  assert.match(markdown, /房东/);
  assert.match(markdown, /138(?:\\\*){4}5678/);
  assert.doesNotMatch(markdown, /现场核实原装接头自然老化|派单依据|13812345678/);
  const manager = await signIn(base, { role: "manager" });
  assert.match(await (await manager(path)).text(), /## 办理记录/);
  const json = await (await manager(path + "?format=json")).json();
  assert.deepEqual(Object.keys(json), ["basic", "evidence", "liability", "dispatch", "lifecycle"]);
  assert.equal(json.basic.roomId, roomId);
  assert.equal(json.liability.basis, "现场核实原装接头自然老化");
  assert.equal(json.dispatch.technician, "李师傅");
  assert.ok(json.evidence.equipment.model);
  assert.equal(json.lifecycle.events[0].action, "created");
  assert.equal((await (await worker("/api/action", { type: "complete_order", id })).json()).action, "completed");
  assert.match(await (await resident(path)).text(), /当前状态：维修完成/);
  assert.equal((await (await manager(path + "?format=json")).json()).lifecycle.status, "completed");
});

test("图片可单独上传，原图只从所属房间和会话读取，非法附件不会留下消息", async (t) => {
  const { tenant, room, post } = await openWorkspace(t);
  const roomId = "A-301";
  const { id: conversationId } = await (await post("/api/conversations", { roomId })).json();
  const bytes = await readFile(new URL("./examples/evidence/01-move-in-inspection.png", import.meta.url));
  const photo = { name: "入住验收.png", mimeType: "image/png", data: bytes.toString("base64") };
  const upload = (images) => post("/api/chat", { roomId, conversationId, images });
  assert.equal((await upload([{ ...photo, mimeType: "image/svg+xml" }])).status, 400);
  assert.equal((await upload([{ ...photo, mimeType: "image/jpeg" }])).status, 400);
  assert.equal((await upload(Array(4).fill(photo))).status, 400);
  assert.equal((await upload([{ ...photo, data: Buffer.alloc(3 * 1024 * 1024 + 1).toString("base64") }])).status, 413);
  assert.equal((await room(roomId, conversationId)).room.messages.length, 0);

  const response = await upload([photo]);
  assert.equal(response.status, 200);
  assert.match((await response.json()).message, /图片已保存.*只处理文字/);
  const snapshot = await room(roomId, conversationId);
  const [message] = snapshot.room.messages;
  assert.equal(snapshot.conversations.find(entry => entry.id === conversationId).title, "图片报修");
  assert.equal(message.content, "");
  const [image] = message.images;
  assert.equal(image.name, photo.name);
  assert.equal(image.data, undefined);
  assert.equal(snapshot.room.orders.length, 0);
  const path = "/api/chat-images/" + image.id;
  const get = await tenant(roomId);
  const original = await get(path + "?room=" + roomId + "&conversation=" + conversationId);
  assert.equal(original.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), bytes);
  assert.equal((await get(path + "?room=" + roomId + "&conversation=0")).status, 404);
  assert.equal((await get(path + "?room=B-401&conversation=" + conversationId)).status, 404);
});

test("同房间两个报修对话独立保存草稿、消息、排查和费用确认，共用工单", async (t) => {
  const { room, post, database } = await openWorkspace(t);
  const roomId = "A-301";
  const send = async (path, payload) => {
    const res = await post(path, { roomId, ...payload });
    assert.ok(res.ok);
    return res.json();
  };
  const create = () => send("/api/conversations", {});
  const [first, second] = await Promise.all([create(), create()]);
  const chat = (conversationId, text) => send("/api/chat", { conversationId, text, engine: "local" });

  await chat(first.id, "空调有问题");
  await chat(second.id, "马桶堵住了，完全不能用，是我冲了湿巾导致的，请报修。");
  const { assessment } = await send("/api/action", {
    type: "submit", conversationId: second.id, asset: "toilet", impact: "unusable",
    description: "马桶堵住了，完全不能用，是我冲了湿巾导致的。",
  });
  assert.equal(assessment.stage, "manager_review");
  assert.equal(assessment.conversationId, second.id);
  const decision = await send("/api/action", { type: "resolve_responsibility", caseId: assessment.id,
    conversationId: second.id, cause: "misuse", evidence: "检查和协商确认住户冲入湿巾造成堵塞。" });
  assert.equal(decision.action, "fee_confirmation_required");
  await chat(first.id, "同意费用");
  const wrong = await send("/api/action", { type: "confirm_responsibility_fee", caseId: assessment.id, conversationId: first.id });
  assert.equal(wrong.action, "not_found");
  assert.deepEqual((await room(roomId, first.id)).room.orders, []);
  const duplicate = await send("/api/action", { type: "submit", conversationId: first.id, asset: "toilet",
    impact: "unusable", description: "马桶无法冲水，完全不能用。", feeConfirmed: true });
  assert.equal(duplicate.action, "case_in_other_conversation");
  assert.equal(duplicate.assessment, undefined);

  assert.match((await chat(first.id, "不制冷，现在还能用。")).message, /排查.*空调/);
  const check = (await room(roomId, first.id)).room.investigations[0];
  const crossed = await send("/api/action", { type: "finish_check", conversationId: second.id, checkId: check.id, resolved: true });
  assert.equal(crossed.action, "no_active_check");
  await chat(second.id, "同意费用");
  const a = await room(roomId, first.id), b = await room(roomId, second.id);
  assert.deepEqual(a.room.orders, b.room.orders);
  assert.equal(b.room.orders[0].asset, "toilet");
  assert.equal(a.room.investigations[0].state, "checking");
  assert.doesNotMatch(JSON.stringify(a.room.messages), /湿巾/);
  assert.doesNotMatch(JSON.stringify(b.room.messages), /空调|排水慢/);
  assert.equal((await post("/api/chat", { roomId: "B-401", conversationId: first.id, text: "你好" })).status, 404);
  assert.equal((await room("B-401", first.id)).error, "本房间没有该对话。");
  assert.ok(b.conversations.find(({ id, title }) => id === second.id && title.startsWith("马桶堵住了")));
  using reopened = openOperations(database);
  assert.equal(reopened.prepare("SELECT COUNT(*) AS n FROM room_messages WHERE conversation_id=?").get(second.id).n,
    b.room.messages.length);
});

test("老版本的消息和流程草稿迁移到默认对话", async (t) => {
  const roomId = "A-301";
  const { room, post, database } = await openWorkspace(t, (filename) => {
    using db = openRepairDatabase(filename);
    db.exec(`
      CREATE TABLE room_messages (id INTEGER PRIMARY KEY, room_id TEXT, role TEXT, content TEXT);
      INSERT INTO room_messages(room_id, role, content) VALUES('A-301','user','空调遥控没反应');
      CREATE TABLE dialogue_drafts (room_id TEXT, engine TEXT, draft TEXT, PRIMARY KEY(room_id,engine));
    `);
    db.prepare("INSERT INTO dialogue_drafts VALUES (?, 'local', ?)").run(roomId, JSON.stringify({
      stage: "collect", input: { asset: "ac", description: "空调遥控没反应" },
    }));
  });
  assert.equal((await room(roomId)).room.messages[0].content, "空调遥控没反应");
  const newChat = await (await post("/api/conversations", { roomId })).json();
  assert.deepEqual((await room(roomId, newChat.id)).room.messages, []);
  const followUp = await (await post("/api/chat", { roomId, engine: "local", text: "现在还能用" })).json();
  assert.match(followUp.message, /排查.*空调/);
  using reopened = openOperations(database);
  assert.equal(reopened.prepare("SELECT COUNT(*) AS n FROM conversation_drafts").get().n, 1);
});

test("旧版仅因轮次封顶挂起的记录恢复到故障核验", async (t) => {
  const roomId = "A-301";
  const { manageRoom, post } = await openWorkspace(t, (database) => {
    using db = openOperations(database);
    const { assessment } = submitOperation(db, { roomId, asset: "ac", impact: "minor", description: "空调好像有问题" });
    const details = { ...assessment, round: 3, maxRounds: 3, question: "" };
    for (const key of ["id", "roomId", "conversationId", "asset", "stage", "causeConfidence"]) delete details[key];
    db.prepare("UPDATE responsibility_cases SET stage='manager_review', details=? WHERE id=?")
      .run(JSON.stringify(details), assessment.id);
  });
  const before = await manageRoom(roomId);
  assert.equal(before.managerQueue.length, 0);
  const [pending] = before.room.responsibilityCases;
  assert.equal(pending.stage, "questioning");
  assert.equal(pending.round, 3);
  const response = await post("/api/action", { roomId, type: "answer_responsibility", caseId: pending.id,
    round: pending.round, answer: "刚试过，空调完全无法启动。" });
  assert.equal((await response.json()).workOrder.status, "assigned");
});

test("Web 从费用预判到派单复核均可回查，操作限于所选房间", async (t) => {
  const { room, manageRoom, post } = await openWorkspace(t);
  const input = {
    roomId: "A-301", asset: "toilet", impact: "unusable", reportedCause: "misuse",
    description: "马桶堵住了，完全不能用，是我冲了湿巾导致的。",
  };
  const act = (fields) => post("/api/action", { ...input, ...fields });
  const first = await room(input.roomId);
  assert.equal(first.defaultEngine, "local");
  assert.ok(first.inventory.find((device) => device.asset === input.asset));
  assert.ok(first.manual[input.asset]);
  const choice = await (await act({ type: "submit" })).json();
  assert.equal(choice.action, "manager_review");
  const agreed = await (await act({ type: "resolve_responsibility", caseId: choice.assessment.id,
    cause: "misuse", evidence: "管家核实冲入湿巾直接造成堵塞。" })).json();
  assert.equal(agreed.action, "fee_confirmation_required");
  assert.equal((await room(input.roomId)).room.orders.length, 0);
  const result = await (await act({ type: "confirm_responsibility_fee", caseId: choice.assessment.id })).json();
  assert.equal(result.written, true);
  const id = result.workOrder.id;
  assert.equal((await act({ type: "manage", action: "close", roomId: "A-302", id })).status, 404);
  const review = await (await act({ type: "review_cost", cause: "wear", id, evidence: "师傅检查确认阀芯自然老化。" })).json();
  assert.equal(review.changed, true);
  const order = (await manageRoom(input.roomId)).room.orders[0];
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

test("超过三轮继续核验，租客担责证据出现后才进待办，管家核实后派单", async (t) => {
  const { manageRoom: room, post } = await openWorkspace(t);
  const roomId = "A-302";
  const act = async (fields) => {
    const response = await post("/api/action", { roomId, ...fields });
    return response.json();
  };
  const request = { type: "submit", asset: "kitchen_sink", impact: "unusable", description: "厨房水槽好像有问题，请登记维修。" };
  const initial = await act(request);
  assert.equal(initial.action, "responsibility_question");
  const { id: caseId } = initial.assessment;
  assert.equal(initial.assessment.maxRounds, undefined);
  const initialLoad = (await room(roomId)).technicians.find((tech) => tech.name === "李师傅").workload;
  const answer = (round, text, fields = {}) => act({ type: "answer_responsibility", caseId, round, answer: text, ...fields });
  await answer(1, "我不知道原因。", { roomId: "B-402" });
  let result = await answer(1, "我还没看到具体现象。", { confidence: "高", suggestedCause: "wear" });
  assert.equal(result.assessment.round, 2);
  assert.ok(result.assessment.basis);
  await answer(1, "我还没看到具体现象。");
  assert.equal((await room(roomId)).room.responsibilityCases[0].round, 2);
  result = await answer(2, "不清楚，也记不清什么时候开始的。");
  assert.equal(result.assessment.round, 3);
  result = await answer(3, "没有更多线索。");
  assert.equal(result.assessment.round, 4);
  assert.equal(result.action, "responsibility_question");
  assert.equal((await room(roomId)).managerQueue.length, 0);
  result = await answer(4, "我检查了，是我自行改装导致水槽堵塞，现在确实不能用。");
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
