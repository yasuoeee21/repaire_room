import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { piRuntime } from "./pi-runtime.mjs";
import { activeAssessments, describeResult, handlePiConfirmation } from "./dialogue.mjs";
import { openOperations } from "./operations.mjs";
import { requestsOrderStatus } from "./repair-scope.mjs";
export { replyLocally } from "./dialogue.mjs";

function toolReply(calls, orderQuery) {
  for (const { toolName, result } of calls.slice().reverse()) {
    const detail = result?.details;
    if (!detail) continue;
    if (detail.action === "fee_confirmation_required") return describeResult(detail);
    if (toolName === "start_self_check" && detail.action === "checking") {
      return `排查 #${detail.checkId} 已开始。\n\n${detail.step}\n\n完成后请告诉我「已恢复」或「仍有问题」。`;
    }
    if (toolName === "finish_self_check" && detail.action === "resolved") return "已记录自助恢复，排查已结束。";
    if (toolName === "finish_self_check" && detail.action === "repair") {
      return "已记录排查未解决。请告诉我现在是否还能正常使用，以及是否需要登记报修。";
    }
    if (detail.written && detail.workOrder) return describeResult(detail);
  }
  if (orderQuery) {
    const lookup = calls.findLast(({ toolName }) => toolName === "get_work_order");
    if (lookup?.result?.details?.workOrder) return describeResult(lookup.result.details);
  }
  return null;
}

export async function askPi(roomId, database, context) {
  const conversationId = context.conversationId ?? 0;
  const images = context.images ?? [];
  let openCases;
  {
    using db = openOperations(database);
    const confirmation = !images.length && handlePiConfirmation(db, roomId, context.latest, conversationId);
    if (confirmation) return confirmation;
    openCases = activeAssessments(db, roomId, conversationId);
  }
  const orderQuery = requestsOrderStatus(context.latest);
  const refersBack = orderQuery || /上次|之前|刚才|刚刚|前面|接着|同一|那(?:个|张|件|次|怎么办)|前一轮|上[一条轮]/.test(context.latest);
  const { args, root } = piRuntime(true);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...args, "--mode", "rpc"], {
      cwd: root, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, REPAIR_WEB_ROOM: roomId, REPAIR_DB_PATH: database,
        REPAIR_WEB_CONVERSATION: String(conversationId),
        REPAIR_WEB_PRIOR_CASE: refersBack ? "1" : "0",
        REPAIR_WEB_MESSAGE_ID: String(context.userMessageId || "") },
    });
    const lines = createInterface({ input: child.stdout });
    const calls = [];
    let answer;
    let diagnostics = "";
    let finished = false;
    let imageNotice = "";
    const timer = setTimeout(() => complete(new Error("Pi 回复超时。")), 75_000);

    function complete(error, message) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      child.stdin.end();
      const kill = setTimeout(() => child.kill(), 2500);
      kill.unref();
      child.once("close", () => clearTimeout(kill));
      if (error) reject(error);
      else resolve([imageNotice, message].filter(Boolean).join("\n\n"));
    }

    function sendPrompt(attachments) {
      const prompt = { roomId, latest: context.latest };
      if (openCases.length) prompt.responsibilityCases = openCases;
      if (orderQuery) prompt.orders = context.orders;
      if (attachments.length) prompt.imageCount = attachments.length;
      child.stdin.write(JSON.stringify({ id: "web", type: "prompt", message: JSON.stringify(prompt), images: attachments }) + "\n");
    }

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { diagnostics = (diagnostics + chunk).slice(-1200); });
    child.on("error", complete);
    child.stdin.on("error", complete);
    child.on("close", (code) => complete(new Error("Pi 提前退出 " + code + " " + diagnostics.trim())));
    lines.on("line", (line) => {
      let event;
      try { event = JSON.parse(line); }
      catch { diagnostics = (diagnostics + line).slice(-1200); return; }
      if (event.type === "response" && event.id === "vision") {
        if (!event.success) return complete(new Error(event.error || "无法检查 Pi 的图片能力。"));
        if (event.data?.model?.input?.includes("image")) return sendPrompt(images);
        imageNotice = "图片已保存。当前 Pi 模型不支持识图。";
        if (!context.latest) return complete(null, "请用文字补充故障现象，或改用支持识图的模型。");
        return sendPrompt([]);
      }
      if (event.type === "response" && event.id === "web" && !event.success) complete(new Error(event.error));
      if (event.type === "tool_execution_end") calls.push(event);
      if (event.type === "message_end" && event.message?.role === "assistant") answer = event.message;
      if (event.type !== "agent_settled") return;
      const receipt = toolReply(calls, orderQuery);
      const message = answer?.content?.filter(({ type }) => type === "text").map(({ text }) => text).join("\n");
      const conflict = calls.findLast(({ result }) =>
        ["case_in_other_conversation", "check_in_other_conversation"].includes(result?.details?.action));
      if (conflict && !calls.some(({ result }) => result?.details?.written)) return complete(null, [
        conflict.result.details.otherRequestReply, describeResult(conflict.result.details),
      ].filter(Boolean).join("\n\n"));
      const caseCall = calls.findLast(({ result }) => result?.details?.assessment);
      const decision = caseCall?.result.details;
      if (decision?.assessment && decision.workOrder?.status !== "urgent_review") {
        // The model can explain a separate request; the authoritative question and decision
        // are shown once from SQLite so the conversation matches the manager's evidence log.
        const separate = decision.otherRequestReply || message?.split(/\n\s*\n/).filter(paragraph =>
          /售后|购买渠道|乐器维修|快递公司|自购物品|水族店|租赁管家/.test(paragraph) &&
          !/工单|置信度|派单|[？?]/.test(paragraph)).join("\n");
        return complete(null, [separate, describeResult(decision)].filter(Boolean).join("\n\n"));
      }
      if (message?.trim() && !answer?.errorMessage) {
        const urgent = calls.findLast(({ result }) => result?.details?.written &&
          result.details.workOrder?.status === "urgent_review")?.result.details;
        const unsupportedNotification = /(?:已经?|已为您)(?:通知|联系|告知|呼叫|报警|报[了]?警)/.test(message);
        const extraTicket = urgent && !orderQuery && [...message.matchAll(/[#＃]\s*(\d+)/g)]
          .some((match) => Number(match[1]) !== urgent.workOrder.id);
        if (urgent && (unsupportedNotification || extraTicket)) {
          // An urgent write only records a local handoff. Use the confirmed state for safety-critical wording.
          return complete(null, "请留在安全位置，联系现场值班人员。如仍有明火或浓烟，请立即联系消防救援。\n\n" +
            describeResult(urgent) + "\n这张模拟工单记录了现场风险，需要值班人员核实。");
        }
        // Mixed requests need the assistant's explanation as well as the actual outcome.
        const orderNumber = receipt?.match(/工单\s*#(\d+)/)?.[1];
        if (orderNumber && !new RegExp(`(?:工单(?:号|编号)?[：:\\s]*#?\\s*|#)${orderNumber}(?!\\d)`).test(message)) {
          return complete(null, message + "\n\n" + receipt.split("\n")[0]);
        }
        if (receipt && receipt.includes("同意费用") && !message.includes("同意费用")) {
          return complete(null, message + "\n\n" + receipt);
        }
        return complete(null, decision?.assessment && !message.includes("置信度")
          ? message + "\n\n" + describeResult(decision) : message);
      }
      if (receipt) return complete(null, receipt);
      complete(new Error(answer?.errorMessage || "模型没有返回可显示的回复。"));
    });
    if (images.length) child.stdin.write(JSON.stringify({ id: "vision", type: "get_state" }) + "\n");
    else sendPrompt([]);
  });
}
