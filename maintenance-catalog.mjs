import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

// 模拟公寓交付台账。每行依次为设施类型、显示名称、设备型号、保修截止日。
const fixtures = [
  ["ac", "空调", "云栖 KFR-35GW", "2029-06-30"],
  ["kitchen_sink", "厨房水槽", "安居 KS-60 单槽", "2025-06-30"],
  ["bathroom_sink", "卫生间洗手盆", "安居 BS-48 台盆", "2025-06-30"],
  ["toilet", "马桶", "清禾 T-300 连体式", "2025-06-30"],
  ["socket", "插座", "明远 S86 五孔", "2028-06-30"],
  ["light", "照明", "明远 L24 吸顶灯", "2025-06-30"],
  ["door_lock", "门锁", "安寓 D5 智能锁", "2028-06-30"],
  ["water_supply", "整户停水", "楼栋共用给水系统", null],
];

export const manual = {
  kitchen_sink: {
    title: "厨房水槽排水与渗漏", questions: ["是排水慢、完全堵塞，还是接头滴水？", "还有水外溢或影响使用吗？"],
    step: "确认滤网或塞子是否挡住排水口。只移开可直接拿起的物件，然后观察排水是否恢复。",
  },
  bathroom_sink: {
    title: "洗手盆排水观察", questions: ["排水塞打开后是否仍然积水？", "出现外溢或完全无法使用了吗？"],
    step: "确认排水塞是否处于打开状态，然后观察排水是否恢复。请勿拆卸管件。",
  },
  ac: {
    title: "空调模式与遥控排查", questions: ["遥控器是否有显示？", "现在是什么模式和设定温度？", "机器有送风、不制冷或异常气味吗？"],
    step: "确认遥控器有显示，选择制冷模式并将设定温度调低于室温，观察出风变化。请勿拆开设备。",
  },
  toilet: {
    title: "马桶堵塞与水箱漏水", questions: ["是堵塞、无法冲水还是水箱持续漏水？", "近期有异物落入或部件被改动吗？"],
    step: "记录水位与可见漏水位置，出现溢水时停止冲水并联系管家。",
  },
  socket: {
    title: "插座故障与紧急上报", questions: ["是单个插座异常，还是整户断电？", "有火花、焦味或冒烟吗？"],
    step: "发现火花或焦味时远离故障位置并联系值班人员。",
  },
  light: {
    title: "照明范围核实", questions: ["是单盏灯异常还是整户停电？", "有没有焦味或火花？"],
    step: "从安全位置观察影响范围，记录灯具位置。",
  },
  door_lock: {
    title: "门锁响应核实", questions: ["有低电提示还是完全没有响应？", "现在能正常进出房间吗？"],
    step: "记录门锁提示和能否进出，交由管家核验。",
  },
  water_supply: {
    title: "单点与整户停水分流", questions: ["厨房和卫生间都没有水吗？", "停水从什么时间开始？"],
    step: "核对受影响用水点，同栋多户整户停水时由管家核查楼栋供水。",
  },
  other: {
    title: "其他设施现场核实", questions: ["是哪一处设施出现了什么现象？", "是否还能正常使用？"],
    step: "记录故障位置和现象，需要时交管家核实。",
  },
};

export function prepareInventory(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS room_equipment (
      room_id TEXT NOT NULL REFERENCES rooms(id), asset TEXT NOT NULL, label TEXT NOT NULL,
      model TEXT NOT NULL, warranty_until TEXT, PRIMARY KEY(room_id, asset)
    );
  `);
  if (db.prepare("SELECT 1 FROM room_equipment LIMIT 1").get()) return;
  const add = db.prepare(`
    INSERT OR IGNORE INTO room_equipment(room_id, asset, label, model, warranty_until)
    SELECT id, ?, ?, CASE WHEN building = 'B' AND ? = 'ac' THEN '云栖 KFR-26GW' ELSE ? END,
      CASE WHEN id = 'B-403' AND ? = 'ac' THEN '2025-03-31' ELSE ? END FROM rooms
  `);
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const [asset, label, model, until] of fixtures) add.run(asset, label, asset, model, asset, until);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const equipmentFields = `
  asset, label, room_id || '/' || asset AS equipmentId, model, warranty_until AS warrantyUntil,
  CASE WHEN warranty_until IS NULL THEN '公共设施'
    WHEN warranty_until >= date('now', '+8 hours') THEN '在保' ELSE '已过保' END AS warrantyStatus
`;

export function roomInventory(db, roomId) {
  return db.prepare(`SELECT ${equipmentFields} FROM room_equipment WHERE room_id = ? ORDER BY asset`).all(roomId);
}

export function lookupEquipment(db, roomId, asset) {
  return db.prepare(`SELECT ${equipmentFields} FROM room_equipment WHERE room_id = ? AND asset = ?`).get(roomId, asset) ?? null;
}

const referenceCredits = {
  ac: ["Wall-mount_AC.jpg", "Douglas Paul Perkins", "CC BY-SA 4.0", "licenses/by-sa/4.0"],
  bathroom_sink: ["Bathroom_sink_drain.jpg", "Stilfehler", "CC BY-SA 3.0", "licenses/by-sa/3.0"],
  door_lock: ["Door_handle.jpg", "marya", "CC BY 2.0", "licenses/by/2.0"],
  kitchen_sink: ["Under_Sink_-_PVC_Piping.jpg", "Tony Webster", "CC BY 2.0", "licenses/by/2.0"],
  light: ["Ceiling_lamp_light.JPG", "Mmm Daffodils", "CC0 1.0", "publicdomain/zero/1.0"],
  other: ["Folding_table.jpg", "TurnedOut", "CC BY-SA 4.0", "licenses/by-sa/4.0"],
  socket: ["Chinasocket.jpg", "Archenbridge Universities", "CC BY-SA 3.0", "licenses/by-sa/3.0"],
  toilet: ["Resident_Flush_valve_KOHLER_-_20260808.jpg", "Ranch9613", "CC0 1.0", "publicdomain/zero/1.0"],
  water_supply: ["Water_Pipe_Shutoff_Valve_(54273678839).jpg", "Tony Webster", "CC BY 2.0", "licenses/by/2.0"],
};

function referenceFile(asset) {
  return Object.hasOwn(referenceCredits, asset)
    ? new URL(`./examples/evidence/comparisons/${asset.replaceAll("_", "-")}-before.jpg`, import.meta.url)
    : null;
}

export function roomReferencePhotos(roomId, equipment) {
  return [...equipment.map(({ asset }) => asset), "other"].filter(asset => {
    const file = referenceFile(asset);
    return file && existsSync(file);
  }).map(asset => {
    const [title, author, license, licensePath] = referenceCredits[asset];
    return {
      asset, url: `/api/equipment-photos/${asset}?room=${encodeURIComponent(roomId)}`,
      author, license, sourceUrl: "https://commons.wikimedia.org/wiki/File:" + encodeURIComponent(title),
      licenseUrl: "https://creativecommons.org/" + licensePath + "/",
    };
  });
}

export async function readEquipmentReference(db, roomId, asset) {
  const file = referenceFile(asset);
  if (!file) return null;
  const available = asset === "other"
    ? db.prepare("SELECT 1 FROM rooms WHERE id=?").get(roomId)
    : lookupEquipment(db, roomId, asset);
  if (!available) return null;
  const bytes = await readFile(file).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  return bytes ? { name: file.pathname.split("/").at(-1), mimeType: "image/jpeg", bytes } : null;
}
