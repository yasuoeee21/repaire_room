import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describesDanger, personalDeviceReply } from "./repair-scope.mjs";
export { describesDanger } from "./repair-scope.mjs";

export const assetSkills = Object.freeze({
  kitchen_sink: "plumbing",
  water_supply: "plumbing",
  bathroom_sink: "plumbing",
  toilet: "plumbing",
  socket: "electrical",
  light: "electrical",
  ac: "hvac",
  door_lock: "general",
  other: "general",
});

export const impacts = Object.freeze(["minor", "unusable", "hazard"]);
const priorityByImpact = { minor: "normal", unusable: "high", hazard: "urgent" };
const priorityRank = { normal: 0, high: 1, urgent: 2 };
const workOrderFields = `
  id, room_id AS roomId, asset, description, priority, status,
  technician, rule,
  strftime('%Y-%m-%d %H:%M:%S', updated_at, '+8 hours') || '（北京时间，UTC+8）' AS updatedAt
`;

export function openRepairDatabase(
  filename = process.env.REPAIR_DB_PATH || resolve(import.meta.dirname, "data", "repairs.sqlite"),
) {
  if (filename !== ":memory:") mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      building TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS technicians (
      name TEXT PRIMARY KEY,
      building TEXT NOT NULL,
      skill TEXT NOT NULL,
      on_duty INTEGER NOT NULL CHECK (on_duty IN (0, 1)),
      capacity INTEGER NOT NULL CHECK (capacity > 0)
    );
    CREATE TABLE IF NOT EXISTS work_orders (
      id INTEGER PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id),
      asset TEXT NOT NULL,
      description TEXT NOT NULL,
      priority TEXT NOT NULL CHECK (priority IN ('normal', 'high', 'urgent')),
      status TEXT NOT NULL CHECK (status IN ('assigned', 'pending_dispatch', 'urgent_review')),
      technician TEXT REFERENCES technicians(name),
      rule TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      CHECK ((status = 'assigned') = (technician IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS work_orders_room_asset ON work_orders(room_id, asset);
    CREATE INDEX IF NOT EXISTS work_orders_technician ON work_orders(technician);
    CREATE TABLE IF NOT EXISTS work_order_closures (
      order_id INTEGER PRIMARY KEY REFERENCES work_orders(id),
      closed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS repair_incidents (
      id INTEGER PRIMARY KEY,
      building TEXT NOT NULL,
      asset TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      acknowledged_at TEXT
    );
    CREATE TABLE IF NOT EXISTS incident_orders (
      order_id INTEGER PRIMARY KEY REFERENCES work_orders(id),
      incident_id INTEGER NOT NULL REFERENCES repair_incidents(id)
    );
    CREATE TABLE IF NOT EXISTS work_order_events (
      id INTEGER PRIMARY KEY,
      work_order_id INTEGER NOT NULL REFERENCES work_orders(id),
      action TEXT NOT NULL CHECK (action IN ('created', 'escalated')),
      status TEXT NOT NULL,
      priority TEXT NOT NULL,
      technician TEXT,
      rule TEXT NOT NULL
    );
    INSERT OR IGNORE INTO rooms VALUES ('A-301', 'A'), ('A-302', 'A'), ('A-303', 'A'),
      ('B-401', 'B'), ('B-402', 'B'), ('B-403', 'B');
    INSERT OR IGNORE INTO technicians VALUES
      ('李师傅', 'A', 'plumbing', 1, 2),
      ('周师傅', 'A', 'electrical', 1, 1),
      ('王师傅', 'B', 'plumbing', 0, 1),
      ('陈师傅', 'B', 'general', 1, 2),
      ('许师傅', 'A', 'hvac', 1, 1),
      ('罗师傅', 'A', 'hvac', 1, 1),
      ('吴师傅', 'B', 'hvac', 1, 2);
    CREATE TABLE IF NOT EXISTS standby_technicians (
      name TEXT PRIMARY KEY REFERENCES technicians(name)
    );
    INSERT OR IGNORE INTO standby_technicians(name) VALUES ('罗师傅');
  `);
  return db;
}

export function inspectRepair(db, input) {
  if (typeof input?.roomId !== "string" || typeof input.description !== "string") {
    return { action: "invalid_input", basis: "请填写房号和故障现象。" };
  }
  const roomId = input.roomId.trim().toUpperCase();
  const { asset, impact } = input;
  const description = input.description.trim().replace(/\s+/g, " ");
  if (!description || description.length > 300 ||
      !Object.hasOwn(assetSkills, asset) || !impacts.includes(impact)) {
    return { action: "invalid_input", basis: "需要有效的设施、故障影响和 1–300 字的故障描述。" };
  }

  const room = db.prepare("SELECT building FROM rooms WHERE id = ?").get(roomId);
  if (!room) {
    return { action: "unknown_room", roomId, basis: "房号不在演示楼栋名册内，请核对。" };
  }

  const scopeReply = impact !== "hazard" && personalDeviceReply(description);
  if (scopeReply) return { action: "scope_guidance", basis: scopeReply };

  const priority = describesDanger(description) ? "urgent" : priorityByImpact[impact];
  const existing = db.prepare(`
    SELECT ${workOrderFields} FROM work_orders
    WHERE room_id = ? AND asset = ? AND (asset <> 'other' OR description = ?)
      AND id NOT IN (SELECT order_id FROM work_order_closures)
    ORDER BY id LIMIT 1
  `).get(roomId, asset, description);
  if (existing && priorityRank[existing.priority] >= priorityRank[priority]) {
    return {
      action: "duplicate",
      basis: "同一房间的同一设施已有工单，且本次报修未提高优先级。",
      workOrder: existing,
    };
  }

  const skill = assetSkills[asset];
  const action = existing ? "escalate" : "create";
  const facts = { roomId, asset, description, priority, building: room.building, skill };
  const existingId = existing?.id ?? null;
  if (priority === "urgent") {
    return {
      action, existingId, ...facts, status: "urgent_review", technician: null,
      basis: "报修明确描述即时危险，登记为紧急工单，由值班人员确认。",
    };
  }

  const technician = availableTechnician(db, room.building, skill, existingId);
  const priorityBasis = impact === "unusable" ? "设施无法正常使用，优先级高。" : "设施仍可使用，按普通优先级处理。";
  return {
    action, existingId, ...facts,
    status: technician ? "assigned" : "pending_dispatch",
    technician: technician?.name ?? null,
    basis: technician
      ? priorityBasis + (technician.standby ? "本栋主班无可用名额，已匹配同技能备班。" : "") +
        `匹配 ${room.building} 栋在岗且技能符合的人员，${technician.name}当前有 ${technician.workload}/${technician.capacity} 单。`
      : priorityBasis + `${room.building} 栋暂无在岗、技能符合且有余量的人员，登记待协调。`,
  };
}

export function availableTechnician(db, building, skill, existingId = null) {
  return db.prepare(`
    SELECT t.name, t.capacity, COUNT(w.id) AS workload, (s.name IS NOT NULL) AS standby
    FROM technicians t
    LEFT JOIN standby_technicians s ON s.name = t.name
    LEFT JOIN work_orders w ON w.technician = t.name AND w.id IS NOT ?
      AND w.id NOT IN (SELECT order_id FROM work_order_closures)
      AND w.id NOT IN (SELECT order_id FROM incident_orders)
    WHERE t.building = ? AND t.skill = ? AND t.on_duty = 1
    GROUP BY t.name
    HAVING COUNT(w.id) < t.capacity
    ORDER BY standby, workload, t.name
    LIMIT 1
  `).get(existingId, building, skill);
}

export function getWorkOrder(db, id) {
  const order = db.prepare(`SELECT ${workOrderFields} FROM work_orders WHERE id = ?`).get(id);
  if (!order) return { action: "not_found", id };
  const history = db.prepare(`
    SELECT action, status, priority, technician, rule
    FROM work_order_events WHERE work_order_id = ? ORDER BY id
  `).all(id);
  const incident = db.prepare("SELECT incident_id AS id FROM incident_orders WHERE order_id = ?").get(id);
  const closed = db.prepare("SELECT 1 FROM work_order_closures WHERE order_id = ?").get(id);
  if (incident) Object.assign(order, {
    incidentId: incident.id, status: "group_incident", technician: null, rule: "同栋多个房间报告整户停水，已合并并通报管家。",
  });
  if (closed) order.status = "closed";
  return { action: "found", workOrder: order, history };
}

export function repairTransaction(db, operation) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function recordRepair(db, input) {
  const decision = inspectRepair(db, input);
  const { action, existingId, roomId, asset, description, priority, status, technician, basis } = decision;
  if (action !== "create" && action !== "escalate") return { ...decision, written: false };
  if (action === "escalate") {
      db.prepare(`
        UPDATE work_orders
        SET description = ?, priority = ?, status = ?, technician = ?, rule = ?,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?
      `).run(description, priority, status, technician, basis, existingId);
  }
  const id = existingId ?? db.prepare(`
      INSERT INTO work_orders (room_id, asset, description, priority, status, technician, rule)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(roomId, asset, description, priority, status, technician, basis).lastInsertRowid;
  const persistedAction = action === "create" ? "created" : "escalated";
  db.prepare(`
      INSERT INTO work_order_events (work_order_id, action, status, priority, technician, rule)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, persistedAction, status, priority, technician, basis);
  return { ...getWorkOrder(db, id), action: persistedAction, written: true };
}

export function submitRepair(db, input) {
  return repairTransaction(db, () => recordRepair(db, input));
}
