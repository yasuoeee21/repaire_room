import assert from "node:assert/strict";
import { mkdtempSync, rmdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getWorkOrder, inspectRepair, openRepairDatabase, submitRepair } from "./repairs.mjs";

const kitchenLeak = {
  roomId: "A-301",
  asset: "kitchen_sink",
  description: "厨房水槽接头轻微滴水，水槽仍能用",
  impact: "minor",
};

test("派单写入数据库，重开后可以查询，重复提交沿用同一工单", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-repairs-"));
  t.after(() => {
    rmSync(join(dir, "test.sqlite"), { force: true });
    rmdirSync(dir);
  });
  const path = join(dir, "test.sqlite");
  {
    using db = openRepairDatabase(path);
    const preview = inspectRepair(db, kitchenLeak);
    assert.equal(preview.technician, "李师傅");
    assert.equal(getWorkOrder(db, 1).action, "not_found");
    const created = submitRepair(db, kitchenLeak);
    assert.equal(created.written, true);
    assert.equal(created.workOrder.status, "assigned");
  }
  using db = openRepairDatabase(path);
  const duplicate = submitRepair(db, { ...kitchenLeak, description: "同一个厨房水槽还在滴水" });
  assert.equal(duplicate.action, "duplicate");
  assert.equal(duplicate.written, false);
  assert.equal(duplicate.workOrder.id, 1);
  assert.deepEqual(getWorkOrder(db, 1).history.map(({ action }) => action), ["created"]);
  assert.equal(getWorkOrder(db, 2).action, "not_found");
});

test("未知房号不写单，本楼无可用师傅时写待协调工单", () => {
  using db = openRepairDatabase(":memory:");
  const invalid = submitRepair(db, { ...kitchenLeak, roomId: "Z-999" });
  assert.equal(invalid.action, "unknown_room");
  assert.equal(invalid.written, false);
  const pending = submitRepair(db, { ...kitchenLeak, roomId: "B-402", impact: "unusable" });
  assert.equal(pending.workOrder.id, 1);
  assert.equal(pending.workOrder.priority, "high");
  assert.equal(pending.workOrder.status, "pending_dispatch");
  assert.equal(pending.workOrder.technician, null);
});

test("紧急重复报修升级原单并写历史，后续低优先级报修不降级", () => {
  using db = openRepairDatabase(":memory:");
  const socket = { ...kitchenLeak, asset: "socket", description: "插座有松动，仍可用" };
  const created = submitRepair(db, socket);
  assert.equal(created.workOrder.technician, "周师傅");
  const escalated = submitRepair(db, { ...socket, impact: "hazard", description: "插座正在冒火花" });
  assert.equal(escalated.workOrder.id, created.workOrder.id);
  assert.equal(escalated.workOrder.status, "urgent_review");
  assert.equal(escalated.workOrder.priority, "urgent");
  assert.equal(escalated.workOrder.technician, null);
  assert.deepEqual(escalated.history.map(({ action }) => action), ["created", "escalated"]);
  assert.equal(submitRepair(db, socket).workOrder.priority, "urgent");
});

test("写入时复核负载，预判后被占用的名额不会再次派出", () => {
  using db = openRepairDatabase(":memory:");
  const next = { ...kitchenLeak, roomId: "A-302" };
  assert.equal(inspectRepair(db, next).status, "assigned");
  submitRepair(db, kitchenLeak);
  submitRepair(db, { ...kitchenLeak, asset: "toilet", description: "马桶水箱有轻微渗漏，仍能冲水" });
  assert.equal(submitRepair(db, next).workOrder.status, "pending_dispatch");
});

test("查询和查重都以北京时间显示原有的 UTC 时间，跨日时正确进位", () => {
  using db = openRepairDatabase(":memory:");
  const { workOrder } = submitRepair(db, kitchenLeak);
  const storedTime = "2026-11-25T18:30:00.123Z";
  db.prepare("UPDATE work_orders SET updated_at = ? WHERE id = ?").run(storedTime, workOrder.id);
  const expected = "2026-11-26 02:30:00（北京时间，UTC+8）";
  assert.equal(getWorkOrder(db, workOrder.id).workOrder.updatedAt, expected);
  assert.equal(inspectRepair(db, kitchenLeak).workOrder.updatedAt, expected);
  assert.equal(db.prepare("SELECT updated_at FROM work_orders WHERE id = ?").get(workOrder.id).updated_at, storedTime);
});
