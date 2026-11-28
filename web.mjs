import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { askPi, replyLocally } from "./web-conversation.mjs";
import { requestsOrderStatus } from "./repair-scope.mjs";
import {
  acknowledgeIncident, answerResponsibility, confirmResponsibilityFee, dashboard, finishSelfCheck,
  hasRoom, inspectOperation, manageOrder, openOperations, resolveResponsibility, reviewCost,
  roomSnapshot, startSelfCheck, submitOperation,
} from "./operations.mjs";

const publicFiles = {
  "/": ["index.html", "text/html"],
  "/app.js": ["app.js", "text/javascript"],
  "/style.css": ["style.css", "text/css"],
};

function preferredEngine() {
  if (["pi", "local"].includes(process.env.REPAIR_CHAT_MODE)) return process.env.REPAIR_CHAT_MODE;
  const config = process.env.PI_CODING_AGENT_DIR || resolve(homedir(), ".pi", "agent");
  const hasProvider = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "DEEPSEEK_API_KEY"]
    .some((name) => Boolean(process.env[name]));
  return hasProvider || existsSync(resolve(config, "auth.json")) ? "pi" : "local";
}

function respond(res, code, data) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw Object.assign(new Error("提交的内容太长。"), { status: 413 });
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function chat(db, database, roomId, text, engine) {
  const put = db.prepare("INSERT INTO room_messages(room_id,role,content,engine) VALUES(?,?,?,?)");
  if (engine === "local") {
    put.run(roomId, "user", text, engine);
    const message = replyLocally(db, roomId, text);
    put.run(roomId, "assistant", message, engine);
    return { message, engine };
  }
  const turn = put.run(roomId, "user", text, engine);
  const context = {
    roomId, latest: text, userMessageId: Number(turn.lastInsertRowid),
    orders: requestsOrderStatus(text) ? roomSnapshot(db, roomId, false).orders.slice(0, 5) : [],
  };
  const message = await askPi(roomId, database, context);
  put.run(roomId, "assistant", message, engine);
  return { message, engine };
}

const actions = {
  preview: inspectOperation, submit: submitOperation, check: startSelfCheck, finish_check: finishSelfCheck,
  review_cost: reviewCost, manage: manageOrder, acknowledge: (db, { id }) => acknowledgeIncident(db, id),
  answer_responsibility: (db, { roomId, caseId, round, answer }) =>
    answerResponsibility(db, { roomId, caseId, round, answer }),
  resolve_responsibility: (db, { roomId, caseId, cause, evidence }) =>
    resolveResponsibility(db, { roomId, caseId, cause, evidence }),
  confirm_responsibility_fee: (db, { roomId, caseId }) => confirmResponsibilityFee(db, { roomId, caseId }),
};

export function createRepairServer({
  database = process.env.REPAIR_DB_PATH || resolve(import.meta.dirname, "data", "repair-web.sqlite"),
  defaultEngine = preferredEngine(),
} = {}) {
  const pendingRooms = new Set();
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (req.method === "GET" && Object.hasOwn(publicFiles, url.pathname)) {
        const [file, mime] = publicFiles[url.pathname];
        const content = await readFile(resolve(import.meta.dirname, "web", file));
        res.writeHead(200, { "content-type": mime + "; charset=utf-8", "cache-control": "no-store" });
        return res.end(content);
      }
      if (req.method === "GET" && url.pathname === "/api/dashboard") {
        using db = openOperations(database);
        const roomId = url.searchParams.get("room") || "A-301";
        return hasRoom(db, roomId) ? respond(res, 200, { ...dashboard(db, roomId), defaultEngine }) : respond(res, 404, { error: "房间不存在" });
      }
      if (req.method === "POST" && ["/api/chat", "/api/action"].includes(url.pathname)) {
        if (req.headers.origin && req.headers.origin !== "http://" + req.headers.host) {
          return respond(res, 403, { error: "请从本地工作台提交操作。" });
        }
        const input = await readBody(req);
        using db = openOperations(database);
        if (!input || !hasRoom(db, input.roomId)) return respond(res, 400, { error: "请选择有效房间。" });
        if (pendingRooms.has(input.roomId)) return respond(res, 409, { error: "这间房的上一条消息正在处理。" });
        if (url.pathname === "/api/action") {
          if (!Object.hasOwn(actions, input.type)) return respond(res, 400, { error: "操作不存在。" });
          if (["manage", "review_cost"].includes(input.type) && (!Number.isInteger(input.id) ||
            !db.prepare("SELECT 1 FROM work_orders WHERE id = ? AND room_id = ?").get(input.id, input.roomId))) {
            return respond(res, 404, { error: "当前房间没有这张工单。" });
          }
          if (["preview", "submit", "check"].includes(input.type) &&
            (typeof input.description !== "string" || !input.description.trim() || input.description.length > 300)) {
            return respond(res, 400, { error: "请输入 1–300 字的故障现象。" });
          }
          const result = actions[input.type](db, input);
          if (result.action === "invalid_input") return respond(res, 400, { error: result.basis || "请检查操作参数。" });
          return respond(res, 200, result);
        }
        const text = typeof input.text === "string" ? input.text.trim() : "";
        if (!text || text.length > 1500) return respond(res, 400, { error: "请输入 1–1500 字的报修消息。" });
        const engine = input.engine ?? defaultEngine;
        if (!["local", "pi"].includes(engine)) return respond(res, 400, { error: "请选择有效的对话模式。" });
        pendingRooms.add(input.roomId);
        try {
          return respond(res, 200, await chat(db, database, input.roomId, text, engine));
        } catch (error) {
          console.error("报修对话失败", engine, error.code || error.name);
          return respond(res, 502, { error: engine === "pi"
            ? "Pi 未完成回复。请先查看本房工单，再切换至本地演练继续，或检查 Pi 登录及网络。"
            : "本地演练未完成回复，请刷新查看工单与排查进度。" });
        } finally {
          pendingRooms.delete(input.roomId);
        }
      }
      return respond(res, 404, { error: "页面不存在" });
    } catch (error) {
      console.error(error);
      if (!res.headersSent) respond(res, error.status || (error instanceof SyntaxError ? 400 : 500), { error: error.status ? error.message : "请求未能完成，请检查输入。" });
    }
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  createRepairServer().listen(Number(process.env.REPAIR_WEB_PORT || 8782), "127.0.0.1", function () {
    console.log("Local: http://127.0.0.1:" + this.address().port);
  });
}
