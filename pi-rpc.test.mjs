import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { askPi } from "./web-conversation.mjs";
import { piRuntime } from "./pi-runtime.mjs";
import { openOperations, submitOperation } from "./operations.mjs";
import { createRepairServer } from "./web.mjs";
import { signIn } from "./scripts/repair-web-client.mjs";

test("Web 和 Pi RPC 传入通用权责提示词，应用模型对不同诉求的回复，同时保留查单和台账工具", async (t) => {
  try { piRuntime(true); } catch { t.skip("本机未安装可选的 Pi 模型运行时"); return; }
  const tmp = await mkdtemp(join(tmpdir(), "repair-pi-rpc-"));
  const previous = { PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR, PI_OFFLINE: process.env.PI_OFFLINE };
  const requests = [];
  let tool = { name: "read_repair_guide", arguments: '{"asset":"ac"}' };
  let followupTool = null;
  let answer = "台账已查到。请说明空调是否还有送风。";
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    requests.push(body);
    const toolsUsed = body.messages.filter(({ role }) => role === "tool").length;
    const selected = toolsUsed === 0 ? tool : toolsUsed === 1 ? followupTool : null;
    const callTool = selected !== null;
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    const delta = callTool ? { role: "assistant", tool_calls: (Array.isArray(selected) ? selected : [selected]).map((fn, index) => ({
      index, id: "call_fixture_" + toolsUsed + "_" + index, type: "function", function: fn,
    })) } : { role: "assistant", content: answer };
    for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: callTool ? "tool_calls" : "stop" }]) {
      res.write("data: " + JSON.stringify({ id: "local-test", object: "chat.completion.chunk", model: "fixture",
        created: Math.floor(Date.now()/1000), choices: [{ index: 0, ...choice }] }) + "\n\n");
    }
    res.end("data: [DONE]\n\n");
  });
  try {
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    const baseUrl = "http://127.0.0.1:" + server.address().port + "/v1";
    await writeFile(join(tmp, "models.json"), JSON.stringify({ providers: { "repair-fixture": {
      api: "openai-completions", baseUrl, apiKey: "test-only", models: [
        { id: "fixture", input: ["text", "image"] }, { id: "fixture-text", input: ["text"] },
      ],
    } } }));
    await writeFile(join(tmp, "settings.json"), JSON.stringify({ defaultProvider: "repair-fixture", defaultModel: "fixture" }));
    process.env.PI_CODING_AGENT_DIR = tmp;
    process.env.PI_OFFLINE = "1";
    const database = join(tmp, "repair.sqlite");
    const roomId = "A-301";
    const hazard = { asset: "other", impact: "hazard", description: "客厅着火了" };
    let oldOrder;
    {
      using db = openOperations(database);
      oldOrder = submitOperation(db, { roomId, ...hazard }).workOrder;
      const add = db.prepare("INSERT INTO room_messages(room_id,role,content,engine) VALUES(?,?,?,'pi')");
      add.run(roomId, "user", hazard.description);
      add.run(roomId, "assistant", "火情已登记为紧急工单 #" + oldOrder.id);
      add.run("B-402", "user", "B-402 的模拟住户消息");
    }
    const ask = (latest) => askPi(roomId, database, { roomId, latest, orders: [oldOrder] });
    const result = await ask("查询空调台账");
    assert.match(result, /台账已查到/);
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[0].tools.map(({ function: f }) => f.name).sort(), [
      "answer_responsibility", "finish_self_check", "get_work_order", "inspect_repair", "read_repair_context", "read_repair_guide", "start_self_check", "submit_repair",
    ]);
    const reply = requests[1].messages.find((message) => message.role === "tool");
    assert.match(JSON.stringify(reply.content), /KFR-35GW/);

    const policy = (await readFile(new URL("./prompts/repair-responsibility.md", import.meta.url), "utf8")).trim();
    assert.ok(policy.length > 0);
    const web = createRepairServer({ database, defaultEngine: "pi" });
    await new Promise((resolve, reject) => web.once("error", reject).listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => web.close(resolve)));
    const base = "http://127.0.0.1:" + web.address().port;
    const [tenant, manager] = await Promise.all([signIn(base, { role: "tenant", roomId }), signIn(base, { role: "manager" })]);
    const room = async () => (await (await manager("/api/dashboard?room=" + roomId)).json()).room;
    const post = (path, payload) => tenant(path, { roomId, ...payload });
    const chat = async (text, conversationId = 0) => {
      const response = await post("/api/chat", { text, engine: "pi", conversationId });
      assert.equal(response.status, 200);
      return (await response.json()).message;
    };
    const before = await room();
    tool = null;
    for (const [latest, fixtureAnswer] of [
      ["我买的电脑开不了机", "电脑由您自行购买，请联系卖家核查保修。"],
      ["我带来的铜管乐器按键卡住了", "这件乐器可请乐器维修店检查按键。"],
      ["我想续租，麻烦给我改一下合同", "续租请联系租赁管家确认合同。"],
    ]) {
      const requestCount = requests.length;
      answer = fixtureAnswer;
      assert.equal(await chat(latest), fixtureAnswer);
      assert.equal(requests.length, requestCount + 1, latest);
      const messages = requests.at(-1).messages;
      const systemMessage = messages.find(({ role }) => role === "system" || role === "developer");
      const instructions = typeof systemMessage?.content === "string" ? systemMessage.content
        : systemMessage?.content?.map((part) => part.text).join("\n");
      assert.ok(instructions?.includes(policy), "权责提示词应在系统指令中完整注入");
      const turn = JSON.stringify(messages.filter(({ role }) => role === "user"));
      assert.ok(turn.includes(latest));
      assert.doesNotMatch(turn, /客厅着火|火情已登记/);
    }
    tool = { name: "read_repair_context", arguments: "{}" };
    answer = "您刚才说想续租，可以请租赁管家协助。";
    const followup = "那我上条说的事情找谁办理？";
    assert.equal(await chat(followup), answer);
    const contextRead = requests.at(-1).messages.findLast(({ role }) => role === "tool");
    assert.match(JSON.stringify(contextRead.content), /我想续租，麻烦给我改一下合同/);
    assert.ok(!JSON.stringify(contextRead.content).includes(followup));
    assert.doesNotMatch(JSON.stringify(contextRead.content), /B-402 的模拟住户消息/);
    const after = await room();
    assert.deepEqual(after.orders, before.orders);
    assert.deepEqual(after.investigations, before.investigations);

    answer = "公寓可协助核实房内配套设施，例如插座和照明。";
    tool = { name: "get_work_order", arguments: JSON.stringify({ id: oldOrder.id }) };
    assert.equal(await ask("你们能维修哪些设施？"), answer);
    const unrelated = requests.at(-1).messages.findLast(({ role }) => role === "tool");
    assert.doesNotMatch(JSON.stringify(unrelated.content), /客厅着火/);
    assert.match(await ask("查工单 " + oldOrder.id), new RegExp("工单 #" + oldOrder.id));
    tool = { name: "inspect_repair", arguments: JSON.stringify(hazard) };
    assert.equal(await ask("你们能维修哪些设施？"), answer);

    tool = [{ name: "submit_repair", arguments: JSON.stringify({
      asset: "socket", impact: "minor", description: "墙上插座好像松动，还没有确认。",
      facilityQuote: "请登记墙上插座好像松动，还没有确认。",
      otherRequestReply: "自购投影仪失焦可联系品牌售后。",
    }) }, { name: "answer_responsibility", arguments: JSON.stringify({ caseId: 1, round: 1 }) }];
    answer = "墙上插座已登记检修，自购投影仪失焦可联系品牌售后。";
    const mixed = await chat("请登记墙上插座好像松动，还没有确认。另外我自购的投影仪失焦该找谁？");
    const assessment = (await room()).responsibilityCases.find(a => a.asset === "socket");
    assert.match(mixed, /投影仪.*售后/);
    assert.match(mixed, /故障置信度：中/);
    assert.doesNotMatch(mixed, /已登记检修/);
    assert.ok(assessment);
    assert.equal(assessment.history.length, 1, "同一个用户回合不能替新建核验回答第一问");
    assert.equal(requests.at(-1).messages.some(message => message.role === "tool" &&
      JSON.stringify(message.content).includes("await_resident")), true);
    assert.equal((await room()).orders.find(o => o.asset === "socket"), undefined);
    const record = { name: "answer_responsibility", arguments: JSON.stringify({
      caseId: assessment.id, round: assessment.round, suggestedCause: "wear", evidenceQuote: "检测报告确认插座弹片自然磨损",
    }) };
    const otherConversation = await (await post("/api/conversations", {})).json();
    tool = [record, { name: "read_repair_context", arguments: "{}" }];
    answer = "请说明当前对话中需要处理的故障。";
    assert.equal(await chat("检测报告确认插座弹片自然磨损。", otherConversation.id), answer);
    const otherTurn = JSON.stringify(requests.at(-1).messages.filter(({ role }) => role === "user" || role === "tool"));
    assert.match(otherTurn, /await_resident/);
    assert.match(otherTurn, /recent.{0,8}\[\]/);
    assert.doesNotMatch(otherTurn, /responsibilityCases|墙上插座松动|投影仪/);
    assert.equal((await room()).responsibilityCases.find(a => a.id === assessment.id).history.length, 1);
    tool = [record, record];
    const confirmed = await chat("检测报告确认插座弹片自然磨损。");
    const socket = (await room()).orders.find((order) => order.asset === "socket");
    assert.ok(socket);
    assert.match(confirmed, /置信度：高/);
    assert.ok(confirmed.includes("工单 #" + socket.id));
    assert.equal((await room()).responsibilityCases.find(a => a.id === assessment.id).history.length, 2,
      "重复工具调用只采集一份真实住户回复");
    tool = { name: "submit_repair", arguments: JSON.stringify({
      asset: "socket", impact: "hazard", description: "墙壁插座正在冒火花",
    }) };
    answer = "已联系值班人员，之前的工单 #" + oldOrder.id + " 也在处理。";
    const urgent = await chat("墙壁插座正在冒火花，请紧急报修。");
    assert.match(urgent, /紧急待确认/);
    assert.doesNotMatch(urgent, /已联系值班人员|之前的工单/);

    const photo = {
      name: "现场.png", mimeType: "image/png",
      data: (await readFile(new URL("./examples/evidence/01-move-in-inspection.png", import.meta.url))).toString("base64"),
    };
    const hasImage = (messages) => /data:image\/(?:png|jpeg|webp);base64,/.test(JSON.stringify(messages));
    answer = "请用文字补充故障现象。";
    const sent = await post("/api/chat", { conversationId: otherConversation.id, engine: "pi", images: [photo] });
    assert.equal(sent.status, 200);
    assert.equal((await sent.json()).message, answer);
    const modelText = JSON.stringify(requests.at(-1).messages);
    assert.ok(hasImage(requests.at(-1).messages), "图片应到达模型请求");
    assert.ok(/本轮只有图片.*用文字确认/.test(modelText), "仅图片不能触发工单工具");
    const imagesRoom = (await (await tenant("/api/dashboard?room=" + roomId + "&conversation=" + otherConversation.id)).json()).room;
    const [image] = imagesRoom.messages.find(message => message.images).images;
    tool = { name: "read_repair_context", arguments: "{}" };
    followupTool = { name: "read_repair_context", arguments: JSON.stringify({ imageId: image.id }) };
    await chat("请再看一下刚才的图片。", otherConversation.id);
    assert.ok(hasImage(requests.at(-1).messages), "同一会话能回查已保存的图片");
    await chat("请再看一下刚才的图片。");
    assert.ok(!hasImage(requests.at(-1).messages), "另一会话没有读取此图的权限");
    tool = { name: "read_repair_guide", arguments: JSON.stringify({ asset: "kitchen_sink", includeReferencePhoto: true }) };
    followupTool = null;
    const afterPhoto = { ...photo, name: "kitchen-sink-after.png",
      data: (await readFile(new URL("./examples/evidence/comparisons/kitchen-sink-after.png", import.meta.url))).toString("base64") };
    const compare = await post("/api/chat", { conversationId: otherConversation.id, engine: "pi", images: [afterPhoto],
      text: "请对照台账参考图，看看厨房水槽有没有换件。" });
    assert.equal(compare.status, 200);
    const compareMessages = JSON.stringify(requests.at(-1).messages);
    assert.match(compareMessages, /kitchen-sink-before\.jpg/);
    assert.match(compareMessages, /data:image\/jpeg;base64,/);
    assert.equal([...compareMessages.matchAll(/data:image\/(?:png|jpeg|webp);base64,/g)].length, 2,
      "模型收到住户上传图和台账参考图");
    await writeFile(join(tmp, "settings.json"), JSON.stringify({ defaultProvider: "repair-fixture", defaultModel: "fixture-text" }));
    const textOnly = await post("/api/chat", { conversationId: otherConversation.id, engine: "pi", images: [photo] });
    assert.match((await textOnly.json()).message, /图片已保存.*当前 Pi 模型不支持识图/);
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
