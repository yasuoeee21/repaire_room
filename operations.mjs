import { resolve } from "node:path";
import { lookupEquipment, manual, prepareInventory, roomInventory } from "./maintenance-catalog.mjs";
import { personalDeviceReply } from "./repair-scope.mjs";
import {
  activeCase, addAssessmentEntry, caseQuestion, getCase, judgeEvidence, managerQueue, newCase,
  prepareAssessments, roomCases, saveCase,
} from "./responsibility.mjs";
import {
  assetSkills, availableTechnician, describesDanger, getWorkOrder, inspectRepair, openRepairDatabase, recordRepair, repairTransaction,
} from "./repairs.mjs";

export const assetLabels = {
  kitchen_sink: "厨房水槽", water_supply: "整户停水", bathroom_sink: "卫生间洗手盆", toilet: "马桶",
  socket: "插座", light: "照明", ac: "空调", door_lock: "门锁", other: "其他设施",
};
export const costRules = {
  wear: { label: "过保设备自然损耗", payer: "房东", evidence: "检查或维修记录确认房东提供的原装部件自然老化，物业代办维修。" },
  misuse: { label: "租户使用不当造成损坏", payer: "租户", evidence: "检查记录或其他证据明确指向使用不当。" },
  shared: { label: "公共设施或楼栋共用管线故障", payer: "物业", evidence: "巡检确认故障源自公共设施或共用管线。" },
  warranty: { label: "保修期内的设备自身故障", payer: "保修免费", evidence: "核对台账保修截止日期，故障属于保修责任范围。" },
  unknown: { label: "证据不足或双方说法不一致", payer: "待核实", evidence: "保留工单和双方说明，直到补齐检查或凭证。" },
};
const selfCheckSteps = {
  kitchen_sink: manual.kitchen_sink.step,
  bathroom_sink: manual.bathroom_sink.step,
  ac: manual.ac.step,
};

export function openOperations(filename = process.env.REPAIR_DB_PATH ||
  resolve(import.meta.dirname, "data", "repair-web.sqlite")) {
  const db = openRepairDatabase(filename);
  prepareInventory(db);
  prepareAssessments(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS room_messages (
      id INTEGER PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id),
      role TEXT NOT NULL CHECK (role IN ('user','assistant')), content TEXT NOT NULL,
      engine TEXT CHECK (engine IN ('local','pi'))
    );
    CREATE TABLE IF NOT EXISTS investigations (
      id INTEGER PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id), asset TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('checking','resolved','repair')),
      description TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ongoing_check
      ON investigations(room_id, asset) WHERE state = 'checking';
    CREATE TABLE IF NOT EXISTS cost_reviews (
      id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES work_orders(id),
      cause TEXT NOT NULL, payer TEXT NOT NULL, stage TEXT NOT NULL, evidence TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS repair_operations (
      id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES work_orders(id),
      message TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS housekeeper_inbox (
      incident_id INTEGER PRIMARY KEY REFERENCES repair_incidents(id), message TEXT NOT NULL,
      read_at TEXT
    );
    CREATE TABLE IF NOT EXISTS order_evidence (
      id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES work_orders(id), snapshot TEXT NOT NULL
    );
  `);
  const hasMessageEngine = () => db.prepare("SELECT 1 FROM pragma_table_info('room_messages') WHERE name='engine'").get();
  if (!hasMessageEngine()) repairTransaction(db, () => {
    if (!hasMessageEngine()) db.exec("ALTER TABLE room_messages ADD COLUMN engine TEXT CHECK (engine IN ('local','pi'))");
  });
  return db;
}

export function hasRoom(db, roomId) {
  return typeof roomId === "string" && !!db.prepare("SELECT 1 FROM rooms WHERE id = ?").get(roomId);
}

export function startSelfCheck(db, { roomId, asset, impact, description }) {
  const scopeReply = impact !== "hazard" && personalDeviceReply(description);
  if (scopeReply) return { action: "scope_guidance", basis: scopeReply };
  const step = Object.hasOwn(selfCheckSteps, asset) ? selfCheckSteps[asset] : null;
  const safeSymptom = (asset === "ac" ? /遥控|没反应|不响应|不制冷|不凉|制冷差/ : /排水慢|下水慢|积水排得慢|下水有点慢/).test(description);
  if (!hasRoom(db, roomId) || impact !== "minor" || !step || !safeSymptom ||
      typeof description !== "string" || description.length > 300 ||
      describesDanger(description) || /外溢|倒灌/.test(description)) {
    return { action: "not_applicable", basis: "按实际影响继续预判报修。" };
  }
  db.prepare(`
    INSERT OR IGNORE INTO investigations(room_id, asset, state, description) VALUES (?, ?, 'checking', ?)
  `).run(roomId, asset, description);
  const check = db.prepare(`
    SELECT id, state FROM investigations WHERE room_id = ? AND asset = ? AND state = 'checking'
  `).get(roomId, asset);
  return { action: "checking", checkId: check.id, step };
}

export function finishSelfCheck(db, { roomId, checkId, resolved }) {
  if (!Number.isInteger(checkId) || typeof resolved !== "boolean") return { action: "invalid_input" };
  const state = resolved ? "resolved" : "repair";
  const result = db.prepare(`
    UPDATE investigations SET state = ? WHERE id = ? AND room_id = ? AND state = 'checking'
  `).run(state, checkId, roomId);
  return result.changes ? { action: state, checkId, basis: resolved ? "已记录自助恢复。"
    : "已记录排查未解决。按当前故障影响预判报修。" } : { action: "no_active_check" };
}

function determineFee(equipment, cause) {
  const inWarranty = equipment?.warrantyStatus === "在保";
  if (cause === "wear" && inWarranty) cause = "warranty";
  if (cause === "warranty" && !inWarranty) cause = "unknown";
  if (!Object.hasOwn(costRules, cause)) cause = "unknown";
  const { payer } = costRules[cause];
  const basis = {
    wear: "房东提供的设备因自然损耗需要维修，按演示手册由房东承担、物业代办，现场检查后复核。",
    misuse: "演示手册规定自行改装、异物堵塞或外力损坏由租客承担，须确认费用责任，金额由现场核价。",
    shared: "演示手册规定公共设施由物业维护，待核实实际影响范围。",
    warranty: "台账保修截止 " + equipment?.warrantyUntil + "，如核实为保修范围内的设备自身故障则免费。",
    unknown: "尚无足够证据判定致损原因，由管家结合现场记录复核。",
  }[cause];
  return { cause, payer, basis, requiresConfirmation: cause === "misuse" };
}

export function inspectOperation(db, input) {
  const result = inspectRepair(db, input);
  if (result.action === "duplicate") result.workOrder = getWorkOrder(db, result.workOrder.id).workOrder;
  if (result.action !== "create" && result.action !== "escalate") return result;
  const equipment = lookupEquipment(db, result.roomId, result.asset);
  const previous = result.existingId && db.prepare(
    "SELECT cause,payer,stage,evidence FROM cost_reviews WHERE order_id = ? ORDER BY id DESC LIMIT 1",
  ).get(result.existingId);
  // 同一设备报修升级时，沿用现场复核和费用确认记录，避免住户省略致损原因就跳过确认。
  const keepFee = previous && (previous.stage !== "provisional" || !input.reportedCause || input.reportedCause === "unknown");
  const finding = judgeEvidence(result.description, { suggestedCause: input.reportedCause, evidenceQuote: input.evidenceQuote });
  const fee = keepFee ? {
    cause: previous.cause, payer: previous.payer, basis: "沿用原单费用记录：" + previous.evidence,
    requiresConfirmation: previous.cause === "misuse" && previous.stage !== "confirmed",
  } : determineFee(equipment, finding.cause);
  if (result.priority !== "urgent" && !keepFee && finding.confidence !== "高") {
    result.status = "pending_responsibility"; result.technician = null;
    result.basis = "权责须先核验，确认后再匹配维修人员。";
  }
  const evidence = { equipment, manualTitle: manual[result.asset].title, description: result.description, feeBasis: fee.basis };
  Object.assign(result, { evidence, fee });
  return result;
}

function collectWaterIncident(db, report, knownCaseId = null) {
  if (report.asset !== "water_supply") return null;
  const building = db.prepare("SELECT building FROM rooms WHERE id = ?").get(report.roomId).building;
  const ids = db.prepare(`
    SELECT w.id, w.room_id FROM work_orders w JOIN rooms r ON r.id = w.room_id
    WHERE r.building = ? AND w.asset = 'water_supply'
      AND julianday(w.updated_at) >= julianday('now', '-30 minutes')
      AND w.id NOT IN (SELECT order_id FROM work_order_closures)
      AND w.id NOT IN (SELECT order_id FROM incident_orders)
  `).all(building);
  const cases = db.prepare(`
    SELECT c.id, c.room_id FROM responsibility_cases c JOIN rooms r ON r.id=c.room_id
    WHERE r.building=? AND c.asset='water_supply' AND c.stage IN ('questioning','manager_review','fee_confirmation')
      AND julianday(json_extract(c.details,'$.history[0].time')) >= julianday('now','-30 minutes')
      AND c.id NOT IN (SELECT case_id FROM incident_assessments)
  `).all(building);
  if (!ids.length && !cases.length) return null;
  const known = knownCaseId && db.prepare("SELECT incident_id AS id FROM incident_assessments WHERE case_id=?").get(knownCaseId);
  if (known) {
    db.prepare("INSERT OR IGNORE INTO incident_orders(order_id,incident_id) VALUES(?,?)").run(report.id, known.id);
    return { incidentId: known.id };
  }
  const open = db.prepare(`
    SELECT id FROM repair_incidents WHERE building = ? AND asset = 'water_supply'
      AND created_at >= datetime('now', '-30 minutes') ORDER BY id DESC LIMIT 1
  `).get(building);
  if (!open && new Set([...ids,...cases].map(({ room_id }) => room_id)).size < 2) return null;
  const incidentId = open?.id ?? db.prepare(
    "INSERT INTO repair_incidents(building, asset) VALUES (?, 'water_supply')",
  ).run(building).lastInsertRowid;
  const add = db.prepare("INSERT OR IGNORE INTO incident_orders(order_id, incident_id) VALUES (?, ?)");
  for (const { id } of ids) add.run(id, incidentId);
  const linkCase = db.prepare("INSERT OR IGNORE INTO incident_assessments(case_id,incident_id) VALUES(?,?)");
  for (const { id } of cases) linkCase.run(id, incidentId);
  const count = db.prepare(`SELECT COUNT(*) AS total FROM (
    SELECT w.room_id FROM incident_orders j JOIN work_orders w ON w.id=j.order_id WHERE j.incident_id=?
    UNION SELECT c.room_id FROM incident_assessments a JOIN responsibility_cases c ON c.id=a.case_id WHERE a.incident_id=?
  )`).get(incidentId, incidentId).total;
  db.prepare(`
    INSERT INTO housekeeper_inbox(incident_id, message) VALUES (?, ?)
    ON CONFLICT(incident_id) DO UPDATE SET message = excluded.message, read_at = NULL
  `).run(incidentId, `${building} 栋有 ${count} 户报修整户停水，请核查公共供水。`);
  return { incidentId, households: count, housekeeperNotified: true };
}

// Called only inside a transaction after the responsibility gate, or for urgent_review (no technician).
function writeOrder(db, input, preview) {
  const { evidence, fee } = preview;
  const result = recordRepair(db, input);
  const order = result.workOrder;
  db.prepare("INSERT INTO order_evidence(order_id,snapshot) VALUES (?,?)").run(order.id, JSON.stringify(evidence));
  db.prepare(`
    INSERT INTO cost_reviews(order_id,cause,payer,stage,evidence)
    SELECT ?, ?, ?, 'provisional', ?
    WHERE (SELECT cause FROM cost_reviews WHERE order_id = ? ORDER BY id DESC LIMIT 1) IS NOT ?
  `).run(order.id, fee.cause, fee.payer, "住户描述：" + order.description + " " + fee.basis, order.id, fee.cause);
  if (fee.requiresConfirmation && input.feeConfirmed === true) recordFeeConsent(db, order.id);
  db.prepare("UPDATE investigations SET state = 'repair' WHERE room_id = ? AND asset = ? AND state = 'checking'")
    .run(order.roomId, order.asset);
  const incident = collectWaterIncident(db, order, preview.evidence.responsibilityCaseId);
  return { ...result, evidence, fee, ...incident, workOrder: getWorkOrder(db, order.id).workOrder };
}

function caseReply(db, a) {
  if (!a) return { action: "not_found", written: false, basis: "该房间没有这次权责核验。" };
  const action = { questioning: "responsibility_question", manager_review: "manager_review", fee_confirmation: "fee_confirmation_required",
    dispatched: "duplicate", superseded: "superseded", cancelled: "cancelled" }[a.stage];
  return { action, written: false, assessment: a, basis: a.basis,
    fee: { cause: a.cause, payer: a.payer, basis: a.basis, requiresConfirmation: a.stage === "fee_confirmation" },
    ...(a.orderId ? { workOrder: getWorkOrder(db, a.orderId).workOrder } : {}) };
}

function commitAssessment(db, a, confirmed = false) {
  const input = { roomId: a.roomId, asset: a.asset, description: a.description, impact: a.impact,
    reportedCause: a.cause, feeConfirmed: confirmed };
  const preview = inspectOperation(db, input);
  if (preview.action !== "create" && preview.action !== "escalate") {
    if (preview.action === "duplicate") {
      a.stage = "superseded";
      a.orderId = preview.workOrder.id;
      saveCase(db, a);
    }
    return { ...preview, assessment: a, written: false };
  }
  // The ruling can come from evidence supplied *after* the initial description.
  preview.fee = { cause: a.cause, payer: a.payer, basis: a.basis, requiresConfirmation: a.cause === "misuse" };
  preview.evidence = { ...preview.evidence, feeBasis: a.basis, responsibilityCaseId: a.id,
    responsibilityEvidence: a.history.map(({ source, evidence, confidence, payer }) => ({ source, evidence, confidence, payer })) };
  const result = writeOrder(db, input, preview);
  a.stage = "dispatched";
  a.orderId = result.workOrder.id;
  saveCase(db, a);
  return { ...result, assessment: a };
}

function evaluateStep(db, a, text, source, options = {}) {
  const answeredRound = a.round;
  const equipment = lookupEquipment(db, a.roomId, a.asset);
  let finding = options.ruling || judgeEvidence(text, options);
  const differentConfirmedCauses = a.confidence === "高" && finding.confidence === "高" &&
    a.cause !== determineFee(equipment, finding.cause).cause;
  const correction = /说错了|更正|纠正|误认|记错了|弄错了/.test(text) && finding.confidence === "高";
  if (correction) a.conflict = false;
  if (finding.conflict || (source === "resident" && !correction && (differentConfirmedCauses || a.conflict))) {
    a.conflict = true;
    finding = { cause: "unknown", confidence: "低", reason: "不同来源的原因证据相互冲突，需要核对后由管家裁定。" };
  }
  const withdrawn = /不对|说错|记错|纠正|更正|不同原因|(?:并非|(?<!是)不是|没(?:有)?)(?:我|自己|自行)?(?:冲|改装|撞|摔|弄坏|老化|自然损耗|公共管道)/.test(text);
  if (!options.ruling && !a.conflict && !withdrawn && finding.cause === "unknown" && a.confidence === "中") {
    finding.cause = a.cause;
    finding.confidence = "中";
    finding.reason = "沿用上一轮的初步线索，本轮未补充可确认责任的新证据。";
  }
  const fee = determineFee(equipment, finding.cause);
  if (fee.cause === "unknown") finding.confidence = "低";
  const quote = text.trim().slice(0, 100);
  Object.assign(a, { cause: fee.cause, payer: fee.payer, confidence: finding.confidence,
    basis: (quote && source !== "manager" ? "根据住户所述「" + quote + "」，" : "") +
      finding.reason + " " + (fee.cause === "unknown" ? fee.basis : "归属依据：" + fee.basis), question: "" });
  if (finding.confidence === "高") a.stage = fee.requiresConfirmation && !options.existingConsent ? "fee_confirmation" : "dispatched";
  else if (a.round >= a.maxRounds) a.stage = "manager_review";
  else {
    a.stage = "questioning";
    a.round++;
    a.question = caseQuestion(a, options.nextQuestion);
  }
  addAssessmentEntry(a, answeredRound, source, text);
  saveCase(db, a);
  return a.stage === "dispatched" ? commitAssessment(db, a) : { ...caseReply(db, a), ...collectWaterIncident(db, a) };
}

export function submitOperation(db, input, { modelReviewed = false, sourceEvidence } = {}) {
  return repairTransaction(db, () => {
    const preview = inspectOperation(db, input);
    if (preview.action !== "create" && preview.action !== "escalate") return { ...preview, written: false };
    const a = activeCase(db, preview.roomId, input.asset);
    if (preview.priority === "urgent") {
      const result = writeOrder(db, input, preview);
      if (a) {
        a.stage = "superseded"; a.orderId = result.workOrder.id; a.question = "";
        a.basis = "即时危险转入紧急人工确认。";
        addAssessmentEntry(a, a.round, "resident", input.description);
        saveCase(db, a);
      }
      return result;
    }
    if (a) {
      if (a.stage === "fee_confirmation" && input.feeConfirmed === true && a.description === preview.description) {
        return consentAndCommit(db, a);
      }
      return caseReply(db, a);
    }
    const existing = preview.existingId && db.prepare(
      "SELECT * FROM cost_reviews WHERE order_id=? ORDER BY id DESC LIMIT 1").get(preview.existingId);
    const approved = existing && existing.cause !== "unknown" && ["reviewed","confirmed"].includes(existing.stage);
    const residentEvidence = modelReviewed ? (typeof sourceEvidence === "string" ? sourceEvidence.trim().slice(0,1500) : "") : preview.description;
    return evaluateStep(db, newCase({ ...input, roomId: preview.roomId, description: preview.description }),
      residentEvidence, "initial", {
        suggestedCause: input.reportedCause, evidenceQuote: input.evidenceQuote, evidenceKind: input.evidenceKind,
        modelReviewed, nextQuestion: input.nextQuestion,
        ruling: approved ? { cause: existing.cause, confidence: "高", reason: "沿用原单已核验依据：" + existing.evidence } : null,
        existingConsent: approved && existing.stage === "confirmed",
      });
  });
}

export function answerResponsibility(db, { roomId, caseId, round, answer, suggestedCause, evidenceQuote, evidenceKind, nextQuestion }, { modelReviewed = false } = {}) {
  if (typeof answer !== "string" || !answer.trim() || answer.length > 1500 || !Number.isInteger(round)) {
    return { action: "invalid_input", basis: "请填写本轮的实际回答。" };
  }
  return repairTransaction(db, () => {
    const a = getCase(db, roomId, caseId);
    if (!a || !["questioning","fee_confirmation"].includes(a.stage) || round !== a.round) return caseReply(db, a);
    const last = a.history.at(-1);
    if (last?.source === "resident" && last.round === round && last.evidence === answer.trim()) return caseReply(db, a);
    if (describesDanger(answer)) {
      const description = answer.trim().slice(0, 300);
      const input = { roomId, asset: a.asset, impact: "hazard", description };
      const preview = inspectOperation(db, input);
      const result = ["create","escalate"].includes(preview.action) ? writeOrder(db, input, preview) : preview;
      a.stage = "superseded"; a.question = ""; a.orderId = result.workOrder?.id ?? null;
      a.basis = "本轮报告即时危险，转入紧急人工确认。";
      addAssessmentEntry(a, round, "resident", answer.trim());
      saveCase(db, a);
      return { ...result, assessment: a };
    }
    if (a.stage === "fee_confirmation" && a.history.some(entry => entry.source === "manager")) {
      a.stage = "manager_review"; a.question = ""; a.confidence = "低";
      a.basis = "住户对管家裁定补充了材料，请管家核对新旧证据后重新确认。";
      addAssessmentEntry(a, round, "resident", answer.trim()); saveCase(db, a);
      return caseReply(db, a);
    }
    return evaluateStep(db, a, answer.trim(), "resident", { suggestedCause, evidenceQuote, evidenceKind, nextQuestion, modelReviewed });
  });
}

export function resolveResponsibility(db, { roomId, caseId, cause, evidence }) {
  if (!Object.hasOwn(costRules, cause) || cause === "unknown" || typeof evidence !== "string" ||
    !evidence.trim() || evidence.length > 500) return { action: "invalid_input", basis: "请给出明确的责任归属及核验依据。" };
  return repairTransaction(db, () => {
    const a = getCase(db, roomId, caseId);
    if (!a || a.stage !== "manager_review") return caseReply(db, a);
    if (cause === "warranty" && lookupEquipment(db, roomId, a.asset)?.warrantyStatus !== "在保") {
      return { action: "invalid_input", basis: "该设备台账无有效保修，请核对保修凭证。" };
    }
    return evaluateStep(db, a, evidence.trim(), "manager",
      { ruling: { cause, confidence: "高", reason: "管家已核验：" + evidence.trim() } });
  });
}

function consentAndCommit(db, a) {
  addAssessmentEntry(a, a.round, "consent", "租户已单独确认本次维修可能产生的自付费用。");
  return commitAssessment(db, a, true);
}

export function confirmResponsibilityFee(db, { roomId, caseId }) {
  return repairTransaction(db, () => {
    const a = getCase(db, roomId, caseId);
    return a?.stage === "fee_confirmation" ? consentAndCommit(db, a) : caseReply(db, a);
  });
}

export function cancelResponsibility(db, { roomId, caseId }) {
  return repairTransaction(db, () => {
    const a = getCase(db, roomId, caseId);
    if (a && ["questioning","fee_confirmation"].includes(a.stage)) {
      a.stage = "cancelled"; a.question = ""; a.basis = "住户取消此次权责核验。"; saveCase(db, a);
    }
    return caseReply(db, a);
  });
}

export function reviewCost(db, { id, cause, evidence }) {
  const detail = typeof evidence === "string" ? evidence.trim() : "";
  if (!Number.isInteger(id) || !Object.hasOwn(costRules, cause) || !detail || detail.length > 500) {
    return { action: "invalid_input", basis: "请选择归属依据并填写核验记录。" };
  }
  return repairTransaction(db, () => {
    const order = getWorkOrder(db, id);
    if (!order.workOrder) return order;
    const previous = db.prepare("SELECT payer FROM cost_reviews WHERE order_id = ? ORDER BY id DESC LIMIT 1").get(id)?.payer;
    const equipment = lookupEquipment(db, order.workOrder.roomId, order.workOrder.asset);
    if (cause === "warranty" && equipment?.warrantyStatus !== "在保") {
      return { action: "invalid_input", basis: "台账未显示有效保修，请核对保修凭证。" };
    }
    const fee = determineFee(equipment, cause);
    const payer = fee.payer;
    db.prepare("INSERT INTO cost_reviews(order_id,cause,payer,stage,evidence) VALUES (?, ?, ?, 'reviewed', ?)")
      .run(id, fee.cause, payer, detail);
    return { action: "reviewed", previous, payer, changed: !!previous && previous !== payer };
  });
}

function recordFeeConsent(db, id) {
  db.prepare(`INSERT INTO cost_reviews(order_id,cause,payer,stage,evidence)
    VALUES (?, 'misuse', '租户', 'confirmed', '派单前已确认可能承担费用，实际金额待现场核价。')`).run(id);
}

export function manageOrder(db, { id, action, feeConfirmed }) {
  if (!Number.isInteger(id) || !["close", "retry"].includes(action)) return { action: "invalid_input" };
  return repairTransaction(db, () => {
    const { workOrder } = getWorkOrder(db, id);
    if (!workOrder || workOrder.status === "closed") return { action: "unavailable" };
    if (action === "close") {
      db.prepare("INSERT INTO work_order_closures(order_id) VALUES (?)").run(id);
      db.prepare("INSERT INTO repair_operations(order_id,message) VALUES (?, '管家关闭工单')").run(id);
      return { action: "closed" };
    }
    if (workOrder.status !== "pending_dispatch") return { action: "unavailable" };
    const latest = db.prepare("SELECT cause,stage FROM cost_reviews WHERE order_id = ? ORDER BY id DESC LIMIT 1").get(id);
    if (!latest || latest.cause === "unknown") {
      return { action: "review_required", written: false, basis: "该工单尚无明确的权责结论，请管家先在费用归属手册复核原因和证据，再重试派单。" };
    }
    if (latest?.cause === "misuse" && latest.stage !== "confirmed") {
      if (feeConfirmed !== true) return { action: "fee_confirmation_required", written: false, basis: costRules.misuse.evidence + "请先确认租客已同意可能承担费用。" };
      recordFeeConsent(db, id);
    }
    const room = db.prepare("SELECT building FROM rooms WHERE id = ?").get(workOrder.roomId);
    const tech = availableTechnician(db, room.building, assetSkills[workOrder.asset]);
    if (!tech) return { action: "still_full", basis: "当前仍无符合条件且有余量的师傅。" };
    const basis = "重新匹配后派给 " + tech.name;
    db.prepare(`
      UPDATE work_orders SET status = 'assigned', technician = ?, rule = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?
    `).run(tech.name, basis, id);
    db.prepare("INSERT INTO repair_operations(order_id,message) VALUES (?, ?)").run(id, basis);
    return { action: "assigned", technician: tech.name };
  });
}

export function acknowledgeIncident(db, id) {
  if (!Number.isInteger(id)) return { action: "invalid_input" };
  return repairTransaction(db, () => {
    const change = db.prepare("UPDATE housekeeper_inbox SET read_at = CURRENT_TIMESTAMP WHERE incident_id = ? AND read_at IS NULL").run(id);
    if (change.changes) db.prepare("UPDATE repair_incidents SET acknowledged_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
    return { action: change.changes ? "acknowledged" : "unchanged" };
  });
}

export function roomSnapshot(db, roomId, includeMessages = true) {
  const orders = db.prepare("SELECT id FROM work_orders WHERE room_id = ? ORDER BY id DESC").all(roomId).map(({ id }) => {
    const { workOrder, history } = getWorkOrder(db, id);
    const evidenceHistory = db.prepare("SELECT snapshot FROM order_evidence WHERE order_id = ? ORDER BY id").all(id)
      .map(({ snapshot }) => JSON.parse(snapshot));
    return {
      ...workOrder, history, evidenceHistory, evidence: evidenceHistory.at(-1) ?? null,
      costs: db.prepare(`SELECT cause,payer,stage,evidence,
        strftime('%Y-%m-%d %H:%M', created_at, '+8 hours') AS time FROM cost_reviews WHERE order_id = ? ORDER BY id`).all(id),
      actions: db.prepare("SELECT message FROM repair_operations WHERE order_id = ? ORDER BY id").all(id),
    };
  });
  const investigations = db.prepare("SELECT id,asset,state,description FROM investigations WHERE room_id = ? ORDER BY id DESC").all(roomId)
    .map((check) => ({ ...check, step: selfCheckSteps[check.asset] }));
  const messages = includeMessages
    ? db.prepare("SELECT role,content,engine FROM room_messages WHERE room_id = ? ORDER BY id").all(roomId) : [];
  return { orders, investigations, messages, responsibilityCases: roomCases(db, roomId) };
}

export function dashboard(db, roomId) {
  const rooms = db.prepare("SELECT id,building FROM rooms ORDER BY id").all();
  const technicians = db.prepare(`
    SELECT t.name, t.building, t.skill, t.on_duty AS onDuty, t.capacity, (s.name IS NOT NULL) AS standby,
      COUNT(w.id) AS workload
    FROM technicians t LEFT JOIN standby_technicians s ON s.name = t.name
    LEFT JOIN work_orders w ON w.technician = t.name
      AND w.id NOT IN (SELECT order_id FROM work_order_closures)
      AND w.id NOT IN (SELECT order_id FROM incident_orders)
    GROUP BY t.name ORDER BY t.building,t.name
  `).all().map((row) => ({ ...row, shift: row.onDuty ? "08:00–20:00" : "20:00–次日 08:00" }));
  const incidents = db.prepare(`
    WITH affected AS (
      SELECT j.incident_id, w.room_id FROM incident_orders j JOIN work_orders w ON w.id=j.order_id
      UNION SELECT a.incident_id, c.room_id FROM incident_assessments a JOIN responsibility_cases c ON c.id=a.case_id
    )
    SELECT i.id, i.building, b.message, b.read_at AS readAt, GROUP_CONCAT(j.room_id, ', ') AS rooms,
      strftime('%Y-%m-%d %H:%M', i.created_at, '+8 hours') AS time
    FROM repair_incidents i JOIN housekeeper_inbox b ON b.incident_id = i.id
    JOIN affected j ON j.incident_id = i.id
    GROUP BY i.id ORDER BY i.id DESC
  `).all();
  return { rooms, technicians, incidents, managerQueue: managerQueue(db), policy: costRules, assets: assetLabels, inventory: roomInventory(db, roomId), manual, room: roomSnapshot(db, roomId) };
}
