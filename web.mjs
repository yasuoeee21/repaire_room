import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { askPi, replyLocally } from "./web-conversation.mjs";
import { createConversation, hasConversation, listConversations } from "./conversations.mjs";
import { getChatImage, maxChatImageBytes, maxChatImages, piImage, saveChatImages, validateChatImages } from "./chat-images.mjs";
import { requestsOrderStatus } from "./repair-scope.mjs";
import { repairTransaction } from "./repairs.mjs";
import { manual, readEquipmentReference, roomInventory, roomReferencePhotos } from "./maintenance-catalog.mjs";
import { loginChoices, selectIdentity, workspaceSessions } from "./workspace-access.mjs";
import { buildTicketCard, renderTicketMarkdown } from "./ticket-card.mjs";
import {
  acknowledgeIncident, answerResponsibility, assetLabels, completeAssignedOrder, confirmResponsibilityFee, dashboard, finishSelfCheck,
  hasRoom, inspectOperation, manageOrder, openOperations, orderSnapshot, resolveResponsibility, reviewCost,
  roomSnapshot, startSelfCheck, submitOperation, technicianJobs, tenantOrder,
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

function respondImage(res, image) {
  res.writeHead(200, {
    "content-type": image.mimeType, "content-length": image.bytes.length,
    "cache-control": "private, no-store", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin",
  });
  return res.end(image.bytes);
}

async function readBody(req, limit = 8192) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      const message = limit === 8192 ? "提交的内容太长。" : "提交的内容太大。图片请控制在每张 3 MB 以内。";
      throw Object.assign(new Error(message), { status: 413 });
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function chat(db, database, roomId, conversationId, text, engine, images) {
  const put = db.prepare("INSERT INTO room_messages(room_id,conversation_id,role,content,engine) VALUES(?,?,?,?,?)");
  const userMessageId = repairTransaction(db, () => {
    const id = Number(put.run(roomId, conversationId, "user", text, engine).lastInsertRowid);
    saveChatImages(db, id, images);
    return id;
  });
  let message;
  if (engine === "local") {
    const reply = text ? replyLocally(db, roomId, text, conversationId) : "请用文字补充设施名称和故障现象。";
    message = images.length ? "图片已保存。本地演练只处理文字。\n\n" + reply : reply;
  } else {
    try {
      message = await askPi(roomId, database, {
        roomId, conversationId, latest: text, userMessageId, images: images.map(piImage),
        orders: requestsOrderStatus(text) ? roomSnapshot(db, roomId, false).orders.slice(0, 5).map(tenantOrder) : [],
      });
    } catch (error) {
      if (!images.length) throw error;
      console.error("Pi 未完成图片消息", error.code || error.name);
      message = "图片和消息已保存。Pi 暂时未能处理，可以稍后在当前对话继续，或用文字说明故障。";
    }
  }
  put.run(roomId, conversationId, "assistant", message, engine);
  return { message, engine };
}

const actions = {
  preview: inspectOperation, submit: submitOperation, check: startSelfCheck, finish_check: finishSelfCheck,
  review_cost: reviewCost, manage: manageOrder, acknowledge: (db, { id }) => acknowledgeIncident(db, id),
  answer_responsibility: (db, { roomId, conversationId, caseId, round, answer }) =>
    answerResponsibility(db, { roomId, conversationId, caseId, round, answer }),
  resolve_responsibility: (db, { roomId, caseId, cause, evidence }) =>
    resolveResponsibility(db, { roomId, caseId, cause, evidence }),
  confirm_responsibility_fee: (db, { roomId, conversationId, caseId }) => confirmResponsibilityFee(db, { roomId, conversationId, caseId }),
};
const allowedActions = {
  tenant: new Set(["preview", "submit", "check", "finish_check", "answer_responsibility", "confirm_responsibility_fee"]),
  manager: new Set(["manage", "review_cost", "resolve_responsibility", "acknowledge"]),
  technician: new Set(["complete_order"]),
};

function tenantDashboard(db, roomId, conversationId, defaultEngine) {
  const room = roomSnapshot(db, roomId, true, conversationId);
  const inventory = roomInventory(db, roomId);
  const orders = room.orders.map(tenantOrder);
  const cases = room.responsibilityCases.map(({ id, roomId, conversationId, asset, stage, description, payer, confidence, basis, round, question, orderId }) => ({
    id, roomId, conversationId, asset, stage, description, payer, confidence, basis, round, question, orderId,
  }));
  return { defaultEngine, conversationId, conversations: listConversations(db, roomId),
    assets: assetLabels, inventory, referencePhotos: roomReferencePhotos(roomId, inventory), manual,
    room: { messages: room.messages, investigations: room.investigations, responsibilityCases: cases, orders } };
}

export function createRepairServer({
  database = process.env.REPAIR_DB_PATH || resolve(import.meta.dirname, "data", "repair-web.sqlite"),
  defaultEngine = preferredEngine(),
} = {}) {
  const pendingConversations = new Set();
  const sessions = workspaceSessions();
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (req.method === "POST" && req.headers.origin && req.headers.origin !== "http://" + req.headers.host) {
        return respond(res, 403, { error: "请从本地工作台提交操作。" });
      }
      if (req.method === "GET" && Object.hasOwn(publicFiles, url.pathname)) {
        const [file, mime] = publicFiles[url.pathname];
        const content = await readFile(resolve(import.meta.dirname, "web", file));
        res.writeHead(200, { "content-type": mime + "; charset=utf-8", "cache-control": "no-store" });
        return res.end(content);
      }
      const identity = sessions.read(req);
      if (req.method === "GET" && url.pathname === "/api/session") {
        if (identity) return respond(res, 200, { identity });
        using db = openOperations(database);
        return respond(res, 200, { identity: null, ...loginChoices(db) });
      }
      if (req.method === "POST" && url.pathname === "/api/login") {
        const input = await readBody(req);
        using db = openOperations(database);
        const selected = selectIdentity(db, input);
        if (!selected) return respond(res, 400, { error: "请选择有效的身份、房间或师傅。" });
        sessions.start(req, res, selected);
        return respond(res, 200, { identity: selected });
      }
      if (req.method === "POST" && url.pathname === "/api/logout") {
        sessions.end(req, res);
        return respond(res, 200, { identity: null });
      }
      if (!identity && url.pathname.startsWith("/api/")) return respond(res, 401, { error: "请先选择身份进入工作台。" });
      const ticketExport = url.pathname.match(/^\/api\/orders\/(\d+)\/export$/);
      if (req.method === "GET" && ticketExport) {
        const format = url.searchParams.get("format") ?? "md";
        if (!["md", "json"].includes(format)) return respond(res, 400, { error: "请选择 Markdown 或 JSON 格式。" });
        if (identity.role === "technician" || (format === "json" && identity.role !== "manager")) {
          return respond(res, 403, { error: "当前身份无权导出此格式的工单。" });
        }
        const id = Number(ticketExport[1]);
        using db = openOperations(database);
        const order = Number.isSafeInteger(id) ? orderSnapshot(db, id, identity.roomId) : null;
        if (!order) return respond(res, 404, { error: "当前身份没有这张工单。" });
        const card = buildTicketCard(order, identity.role);
        res.writeHead(200, {
          "content-type": format === "json" ? "application/json; charset=utf-8" : "text/markdown; charset=utf-8",
          "content-disposition": `attachment; filename="repair-order-${id}-${identity.role}.${format}"`,
          "cache-control": "private, no-store", "x-content-type-options": "nosniff",
        });
        return res.end(format === "json" ? JSON.stringify(card, null, 2) + "\n" : renderTicketMarkdown(card));
      }
      const imageRoute = url.pathname.match(/^\/api\/chat-images\/(\d+)$/);
      if (req.method === "GET" && imageRoute) {
        if (identity.role !== "tenant" || url.searchParams.get("room") !== identity.roomId) {
          return respond(res, 404, { error: "当前对话没有这张图片。" });
        }
        using db = openOperations(database);
        const image = getChatImage(db, identity.roomId, Number(url.searchParams.get("conversation") ?? 0), Number(imageRoute[1]));
        if (!image) return respond(res, 404, { error: "当前对话没有这张图片。" });
        return respondImage(res, image);
      }
      const referenceRoute = url.pathname.match(/^\/api\/equipment-photos\/([a-z_]+)$/);
      if (req.method === "GET" && referenceRoute) {
        const roomId = url.searchParams.get("room") || identity.roomId;
        if (identity.role === "technician" || (identity.role === "tenant" && roomId !== identity.roomId)) {
          return respond(res, 404, { error: "当前房间没有这张设备参考图。" });
        }
        using db = openOperations(database);
        const image = roomId ? await readEquipmentReference(db, roomId, referenceRoute[1]) : null;
        if (!image) return respond(res, 404, { error: "当前房间没有这张设备参考图。" });
        return respondImage(res, image);
      }
      if (req.method === "GET" && url.pathname === "/api/dashboard") {
        using db = openOperations(database);
        if (identity.role === "technician") return respond(res, 200, { jobs: technicianJobs(db, identity.name) });
        const roomId = url.searchParams.get("room") || identity.roomId || "A-301";
        if (identity.role === "tenant" && roomId !== identity.roomId) {
          return respond(res, 403, { error: "只能查看登录时选择的房间。" });
        }
        if (!hasRoom(db, roomId)) return respond(res, 404, { error: "房间不存在" });
        if (identity.role === "manager") return respond(res, 200, dashboard(db, roomId, 0, { includeChat: false }));
        const conversationId = Number(url.searchParams.get("conversation") ?? 0);
        if (!hasConversation(db, roomId, conversationId)) return respond(res, 404, { error: "本房间没有该对话。" });
        return respond(res, 200, tenantDashboard(db, roomId, conversationId, defaultEngine));
      }
      if (req.method === "POST" && ["/api/chat", "/api/action", "/api/conversations"].includes(url.pathname)) {
        const isAction = url.pathname === "/api/action";
        if (!isAction && identity.role !== "tenant") {
          return respond(res, 403, { error: "当前身份无权操作报修对话。" });
        }
        const input = await readBody(req, url.pathname === "/api/chat"
          ? maxChatImages * 4 * Math.ceil(maxChatImageBytes / 3) + 8192 : undefined);
        using db = openOperations(database);
        if (isAction && !allowedActions[identity.role].has(input?.type)) {
          return respond(res, 403, { error: "当前身份无权执行此操作。" });
        }
        if (identity.role === "technician") {
          const result = completeAssignedOrder(db, input.id, identity.name);
          if (result.action === "not_found") return respond(res, 404, { error: "没有找到分派给您的这张工单。" });
          return respond(res, 200, result);
        }
        if (!input || !hasRoom(db, input.roomId)) return respond(res, 400, { error: "请选择有效房间。" });
        if (identity.role === "tenant" && input.roomId !== identity.roomId) {
          return respond(res, 403, { error: "只能操作登录时选择的房间。" });
        }
        if (url.pathname === "/api/conversations") return respond(res, 201, createConversation(db, input.roomId));
        const conversationId = input.conversationId ?? 0;
        if (!hasConversation(db, input.roomId, conversationId)) return respond(res, 404, { error: "本房间没有该对话。" });
        const pendingKey = input.roomId + ":" + conversationId;
        if (pendingConversations.has(pendingKey)) return respond(res, 409, { error: "这段对话的上一条消息正在处理。" });
        if (isAction) {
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
        const images = validateChatImages(input.images);
        if (text.length > 1500 || (!text && !images.length)) {
          return respond(res, 400, { error: "请输入最多 1500 字的报修消息，或选择图片。" });
        }
        const engine = input.engine ?? defaultEngine;
        if (!["local", "pi"].includes(engine)) return respond(res, 400, { error: "请选择有效的对话模式。" });
        pendingConversations.add(pendingKey);
        try {
          return respond(res, 200, await chat(db, database, input.roomId, conversationId, text, engine, images));
        } catch (error) {
          console.error("报修对话失败", engine, error.code || error.name);
          return respond(res, 502, { error: engine === "pi"
            ? "Pi 未完成回复。请先查看本房工单，再切换至本地演练继续，或检查 Pi 登录及网络。"
            : "本地演练未完成回复，请刷新查看工单与排查进度。" });
        } finally {
          pendingConversations.delete(pendingKey);
        }
      }
      return respond(res, 404, { error: "页面不存在" });
    } catch (error) {
      if (!error.status && !(error instanceof SyntaxError)) console.error(error);
      if (!res.headersSent) respond(res, error.status || (error instanceof SyntaxError ? 400 : 500), { error: error.status ? error.message : "请求未能完成，请检查输入。" });
    }
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  createRepairServer().listen(Number(process.env.REPAIR_WEB_PORT || 8782), "127.0.0.1", function () {
    console.log("Local: http://127.0.0.1:" + this.address().port);
  });
}
