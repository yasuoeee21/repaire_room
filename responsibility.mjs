// One active verification per room and facility. SQLite transactions in operations.mjs
// cover the assessment, its evidence trail and the eventual work-order write together.
export const maxRounds = 3;

export function prepareAssessments(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS responsibility_cases (
    id INTEGER PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id), asset TEXT NOT NULL,
    stage TEXT NOT NULL, details TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS open_responsibility_case ON responsibility_cases(room_id,asset)
    WHERE stage IN ('questioning','fee_confirmation','manager_review');
  CREATE TABLE IF NOT EXISTS incident_assessments(
    case_id INTEGER PRIMARY KEY REFERENCES responsibility_cases(id),
    incident_id INTEGER NOT NULL REFERENCES repair_incidents(id)
  );`);
}

function decode(row) {
  return row ? { id: row.id, roomId: row.room_id, asset: row.asset, stage: row.stage, ...JSON.parse(row.details) } : null;
}

export function roomCases(db, roomId) {
  return db.prepare("SELECT * FROM responsibility_cases WHERE room_id=? ORDER BY id DESC").all(roomId).map(decode);
}

export function managerQueue(db) {
  return db.prepare("SELECT * FROM responsibility_cases WHERE stage='manager_review' ORDER BY id").all().map(decode);
}

export function activeCase(db, roomId, asset) {
  return decode(db.prepare(`SELECT * FROM responsibility_cases WHERE room_id=? AND asset=?
    AND stage IN ('questioning','fee_confirmation','manager_review')`).get(roomId, asset));
}

export function getCase(db, roomId, id) {
  if (typeof roomId !== "string" || !Number.isInteger(id)) return null;
  return decode(db.prepare("SELECT * FROM responsibility_cases WHERE room_id=? AND id=?").get(roomId, id));
}

export function saveCase(db, assessment) {
  const { id, roomId, asset, stage, ...rest } = assessment;
  const details = JSON.stringify(rest);
  if (id) db.prepare("UPDATE responsibility_cases SET stage=?, details=? WHERE id=?").run(stage, details, id);
  else assessment.id = Number(db.prepare("INSERT INTO responsibility_cases(room_id,asset,stage,details) VALUES(?,?,?,?)")
    .run(roomId, asset, stage, details).lastInsertRowid);
}

export function newCase(input) {
  return {
    roomId: input.roomId, asset: input.asset, description: input.description, impact: input.impact,
    stage: "questioning", round: 0, maxRounds, cause: "unknown", payer: "待核实",
    confidence: "低", basis: "", question: "", history: [], orderId: null,
  };
}

const tentative = /可能|疑似|也许|大概|似乎|说不准|不确定|不清楚|不记得|记不清|不知道|猜|怀疑|不敢确定|据说|是不是|能否|是否/;
const lacksProof = /(?:没有|尚未|还没|没法|无法|不能|未能|未|没|等待|需要|待|请)(?:进行|进一步|完全|最终)?(?:确认|证明|核实|检测|检查|判定|说明|写明|注明)|(?:没有|缺少|缺乏|找不到|未提供|无|没)(?:任何|相关|现场|维修|检测|交接|书面){0,2}(?:记录|验收单|报告|依据|证据|凭证|证明)/;
const documentSource = /报告|验收单|验房单|交接单|维修单|维修记录|检修记录|巡检记录|物业公告/;
const attribution = /显示|记载|写明|注明|指出|说明|确认|认定/;
const verified = /确认|证实|核实|验收单|验房单|交接单|维修记录|检测报告|检修记录|巡检记录|维修单|鉴定|通告|公告|通知显示/;
const denial = /(?:没有|没|未|并非|并未|不是|并不是)(?:我(?:自己)?|自己|自行)?(?:冲|扔|塞|改装|撞|摔|弄坏|损坏|误用|人为|故意)/;
const ownMisuse = /自行改装|自己改装|我(?:不小心|自己|曾经|之前|刚才)?(?:摔|撞|砸|碰坏|弄坏|改装|塞|冲了|冲进|扔进)|我.{0,8}把.{0,12}(?:冲进|扔进|塞进|摔坏|撞坏)/;
const misuse = /异物堵塞|使用不当|人为损坏|外力损坏/;
const wear = /老化|自然损耗|自然磨损|质量缺陷|出厂故障|设备自身故障|交付前.{0,8}(?:已坏|已损坏|故障)/;
const shared = /公共(?:管道|供水|管线|管网|立管|主管|设施)|楼栋(?:管道|主管|管线|供水)|市政(?:供水|管道)|共用(?:立管|管线|主管|设施)|整栋.{0,12}(?:检修|停水)/;
const serviceFault = /问题|故障|损坏|堵塞|破损|爆管|漏水|维修|抢修|检修|中断|停(?:水|电|供)/;
const otherActor = /别人|他人|其他人|有人|邻居|师傅|工人|访客|前租客|前住户|朋友|(?:他|她)(?:把|弄|撞|摔)|(?:看见|看到|目睹|听说|听到)/;
const concreteDamage = /(?:撞|碰|敲|砸|摔|压|掰|挤|折|拉|扯|撬|拧|扭|烧)(?:坏|断|碎|裂|弯|变形|掉|松|脱)|改装|塞进|冲进|扔进/;
const physicalFinding = /腐蚀|锈蚀|疲劳|脆化|变形|断裂|开裂|破裂|卡住|卡死|松脱|脱落|挤压|结垢|冻裂|磨穿|短路|击穿|渗入|倒灌/;
const metadata = /(?:房东|租户|公寓|交房|入住|随房|原装).{0,12}(?:配|附带|采购|提供|买|自带)|自购|自己买|我买的|保修|在保|过保|台账|产权|归属|谁负责|承担费用|报修|登记|派单/;
const symptomOnly = /^(?:(?:这个|这台|这件|该)?[\p{Script=Han}]{0,8})?(?:坏了?|不能用|无法使用|不能使用|用不了|不工作|没反应|打不开|不舒服|不正常|不能启动|开不了机|不能开机|失效)(?:了)?$/u;

function ownDamage(clause) {
  const ownStatement = clause.match(/(?:^|是|因为|由于|当时|在场的)我(.+)/)?.[1];
  return !!ownStatement && !/^(?:的|家(?:的|里))|被|发现|注意到/.test(ownStatement) &&
    !otherActor.test(ownStatement) && !denial.test(clause) &&
    !/(?:没|未|不是|并非).{0,5}(?:撞|摔|弄|砸|压|掰|扭|烧|碰|撬)/.test(ownStatement) &&
    concreteDamage.test(ownStatement);
}

function hasCauseClue(quote) {
  if (physicalFinding.test(quote) || ownDamage(quote)) return true;
  // Accept novel mechanisms expressed as a causal relationship. Ownership,
  // warranty and the symptom alone cannot be the cause of physical damage.
  return quote.split(/[，,。；;！!？?\n]/).some(clause => {
    const stated = clause.match(/(?:由于|因为|源于|源自|(?:根因|原因)(?:是|为)|系因)(.+?)(?:导致|造成|引发|所以|$)/)?.[1];
    const preceding = clause.match(/(.+?)(?:直接)?(?:导致|造成|引发|致使|所致)/)?.[1];
    const reason = (stated || preceding || "").replace(/^.*(?:认定|写明|指出|显示|确认)/, "").trim();
    return reason.length >= 2 && !metadata.test(reason) && !symptomOnly.test(reason) &&
      !/^(?:不清楚|不知道|不明|未知|不确定|设备问题|设备故障|出了问题|这样|这个|什么)$/.test(reason);
  });
}

// The cause label alone is never sufficient evidence. A model may propose an
// interpretation, but an uncorroborated proposal stays tentative.
export function judgeEvidence(text, { suggestedCause, evidenceQuote, evidenceKind, modelReviewed } = {}) {
  // Match individual statements so that "未见异物堵塞，检查确认阀芯老化" is not treated as two causes.
  const findings = [];
  const clauses = text.split(/[，,。；;！!？?\n]/).map(part => part.trim()).filter(Boolean);
  for (const [i, clause] of clauses.entries()) {
    const previous = clauses[i - 1] || "";
    const next = clauses[i + 1] || "";
    const attributedToPrevious = documentSource.test(previous) && !lacksProof.test(previous) &&
      (attribution.test(previous) || /^(?:上面|里面|上边|其中|单上|报告上|记录中|写着|明确)/.test(clause) && attribution.test(clause));
    const confirmed = !lacksProof.test(clause) && (verified.test(clause) || attributedToPrevious);
    const uncertain = tentative.test(clause) || lacksProof.test(clause) ||
      /^(?:不过|但|但是)?(?:我也?)?(?:记不清|不确定|只是猜测|不能确认|说不准)(?:了)?$/.test(next);
    for (const [cause, pattern] of [["misuse", misuse], ["wear", wear], ["shared", shared]]) {
      const directDamage = cause === "misuse" && (ownMisuse.test(clause) || ownDamage(clause));
      if ((!directDamage && !pattern.test(clause)) || (cause === "misuse" && (denial.test(clause) || (otherActor.test(clause) && !confirmed))) ||
        (cause === "shared" && !serviceFault.test(clause) && !physicalFinding.test(clause)) ||
        /(?:没有|未见|并非|不是|排除|无)(?:明显|任何|发现|确认)?(?:异物堵塞|自然老化|自然损耗|人为损坏|公共管道)/.test(clause)) continue;
      const firstHand = directDamage && !otherActor.test(clause);
      const confident = !uncertain && (confirmed || firstHand || (cause === "shared" && /物业通知|水务通知/.test(text)));
      findings.push({ cause, confidence: confident ? "高" : "中" });
    }
  }
  if (findings.length) {
    const confirmed = findings.filter(f => f.confidence === "高");
    const strongest = confirmed.length ? confirmed : findings;
    if (new Set(strongest.map(f => f.cause)).size > 1) return { cause: "unknown", confidence: "低", conflict: confirmed.length > 1,
      reason: "证据同时指向不同原因，需要核对。" };
    const finding = strongest[0];
    return { ...finding, reason: finding.confidence === "高" ? "已有具体的第一手说明或核验记录支持该原因。" : "目前只有初步线索，仍需可核实的事实。" };
  }
  if (!denial.test(text) && ["misuse","wear","shared"].includes(suggestedCause) &&
      typeof evidenceQuote === "string" && evidenceQuote.trim().length >= 4 && text.includes(evidenceQuote) &&
      hasCauseClue(evidenceQuote) && !(suggestedCause === "misuse" && otherActor.test(evidenceQuote) && !documentSource.test(evidenceQuote))) {
    const documentary = /(?:检测|检修|鉴定|验收|交接|维修|巡检)(?:结论|报告|记录|单)|物业(?:公告|通知)/.test(evidenceQuote) &&
      /原因|导致|造成|所致|由于|源自|源于|根因|认定|引发/.test(evidenceQuote);
    const residentWitness = suggestedCause === "misuse" && !otherActor.test(evidenceQuote) &&
      /我(?:自己|亲手|不小心|当时)?把/.test(evidenceQuote) && /当场|当即|直接导致|因此|造成|导致/.test(evidenceQuote);
    if (modelReviewed === true && ((documentary && (!evidenceKind || evidenceKind === "documented_finding")) ||
      (residentWitness && (!evidenceKind || evidenceKind === "firsthand_event"))) && !tentative.test(text) && !lacksProof.test(text)) {
      return { cause: suggestedCause, confidence: "高", reason: "住户提供的核验结论或亲历经过明确指向该原因。" };
    }
    return { cause: suggestedCause, confidence: "中", reason: "当前陈述提示一种可能原因，仍缺独立依据。" };
  }
  return { cause: "unknown", confidence: "低", reason: "当前材料未能确认致损原因。" };
}

export function caseQuestion(assessment, nextQuestion) {
  if (nextQuestion && typeof nextQuestion === "string" && nextQuestion.trim().length <= 140 &&
    /[？?]$/.test(nextQuestion.trim()) && !assessment.history.some(entry => entry.question === nextQuestion.trim())) return nextQuestion.trim();
  if (assessment.round === 1) {
    if (assessment.cause === "misuse") return "能确认当时发生了什么，是否有亲眼看到的操作直接引起故障？";
    if (assessment.cause === "wear") return "有什么交接、检查或维修记录能说明部件自然损耗？";
    if (assessment.asset === "water_supply") return "是否收到物业或水务部门说明共用管线故障的通知？";
    return "故障是从什么时候开始的？当时有具体操作、外力或设备原有问题吗？";
  }
  return assessment.round === 2 ? "交房记录、现场检查或当时的照片里，有没有能说明损坏原因的内容？"
    : "最后核对一次：有没有维修结论、亲历经过或公共设施通知，可以确认故障原因？";
}

export function addAssessmentEntry(a, round, source, evidence) {
  a.history.push({ round, source, evidence, cause: a.cause, payer: a.payer, confidence: a.confidence,
    basis: a.basis, question: a.question, time: new Date().toISOString() });
}
