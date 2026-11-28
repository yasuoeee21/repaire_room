const pages = {
    desk: ["报修工作台", "desk"], reports: ["工单与事件", "ticket"], inventory: ["房间设备台账", "building"],
    cost: ["费用归属手册", "book"], roster: ["师傅排班", "calendar"], manager: ["管家待办", "bell"],
};
const symbols = {
    desk: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    ticket: "M7 5h11a1 1 0 0 1 1 1v14l-3-2-3 2-3-2-3 2V5z M10 9h6 M10 13h4",
    building: "M3 21h18 M5 21V5l10-2v18 M15 9h4v12 M8 8h1 M11 7h1 M8 12h1 M11 11h1 M8 16h1 M11 15h1",
    book: "M3 5c3-1 6-1 9 1 3-2 6-2 9-1v14c-4-1-6-1-9 1-3-2-6-2-9-1z M12 6v14",
    calendar: "M4 5h16v15H4z M4 10h16 M8 3v4 M16 3v4 M8 14h2 M13 14h3",
    chat: "M20 15a2 2 0 0 1-2 2H9l-5 4V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z M8 9h8 M8 13h5",
    check: "M20 11a8 8 0 1 1-4-6 M8 11l3 3 9-9",
    bell: "M5 16h14l-2-3V9a5 5 0 0 0-10 0v4z M10 19a2 2 0 0 0 4 0",
    send: "M3 4l18 8-18 8 3-8z M7 12h14",
    sliders: "M4 6h6 M14 6h6 M4 12h11 M19 12h1 M4 18h2 M10 18h10 M10 4v4 M15 10v4 M7 16v4",
    history: "M3 10a9 9 0 1 1 2 8 M3 4v6h6 M12 7v5l3 2",
    file: "M6 3h8l4 4v14H6z M14 3v5h4 M9 13h6 M9 17h4",
    home: "M3 11l9-8 9 8 M6 9v12h12V9 M10 21v-7h4v7",
    toolbox: "M3 8h18v12H3z M8 8V5h8v3 M3 13h18 M10 12v3h4v-3",
    water: "M12 3C9 7 5 11 5 15a7 7 0 0 0 14 0c0-4-4-8-7-12z M8 15c0 2 1 3 3 4",
    wind: "M3 8h11a3 3 0 1 0-3-3 M3 12h16a3 3 0 0 1 0 6 M3 16h7a3 3 0 1 1-3 3",
    refresh: "M4 11a8 8 0 0 1 14-5l2 2 M20 3v5h-5 M20 13a8 8 0 0 1-14 5l-2-2 M4 21v-5h5",
    print: "M7 8V3h10v5 M7 17H4V9h16v8h-3 M7 14h10v7H7z",
    search: "M16 16l5 5 M18 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0",
};
function icon(key) {
    return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round"><path d="${symbols[key]}"/></svg>`;
}
const samples = {
    vague: { label: "空调不制冷", icon: "wind", text: "房间里的空调好像不制冷了。" },
    check: { label: "水槽排水慢", icon: "water", text: "厨房水槽排水慢，暂时还能用。" },
    outage: { label: "整户停水", icon: "building", text: "厨房和卫生间都没水，整户已经停水，请帮我报修。" },
    fee: { label: "马桶堵塞", icon: "toolbox", text: "马桶堵住了，我之前把湿巾冲进去了，现在完全不能用。" },
};
const statusLabels = { assigned: "已派单", pending_dispatch: "待协调", urgent_review: "紧急待确认", group_incident: "已合并事件", closed: "已关闭", checking: "排查中", resolved: "自助恢复", repair: "继续报修" };
const stageLabels = { provisional: "暂定", confirmed: "租客已确认", reviewed: "管家复核" };
const caseStages = { questioning: "待补证", manager_review: "待管家确责", fee_confirmation: "待租客确认费用", dispatched: "已转工单", superseded: "已结束", cancelled: "已取消" };
const caseSources = { initial: "首次报修", resident: "住户补证", manager: "管家核实", consent: "租客确认费用" };
const priorityLabels = { normal: "普通", high: "高", urgent: "紧急" };
const skillLabels = { plumbing: "给排水", electrical: "电工", hvac: "空调", general: "综合维修" };
const e = (value) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const main = document.querySelector("#main");
function saved(key) {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}
function save(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch {
        // A private browser window can still use in-memory selections.
    }
}
const state = { room: saved("repair-room") || "A-301", view: "desk", engine: null, data: null, busy: new Map(), drafts: new Map(), structured: new Map(), managerDrafts: new Map(), retryFees: new Map(), revision: 0 };
function pill(value, tone = "") { return `<span class="pill ${tone}">${e(value)}</span>`; }
function status(key) {
    return pill(statusLabels[key] || key, ["pending_dispatch", "urgent_review", "group_incident"].includes(key) ? "amber" : ["closed", "resolved", "assigned"].includes(key) ? "green" : "");
}
function button(label, attrs, kind = "secondary", glyph = "") { return `<button type="button" class="${kind}" ${attrs}>${glyph && icon(glyph)}${e(label)}</button>`; }
function options(entries, selected) { return Object.entries(entries).map(([id, label]) => `<option value="${e(id)}" ${id === String(selected) ? "selected" : ""}>${e(label)}</option>`).join(""); }
function empty(message) { return `<p class="empty">${e(message)}</p>`; }
function title(label, glyph, action = "") { return `<div class="panel-head"><h2>${icon(glyph)}${e(label)}</h2>${action}</div>`; }
function table(headings, rows) {
    return `<div class="scroll"><table><thead><tr>${headings.map(h => `<th scope="col">${e(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
function sectionHeading(name, sub) {
    return `<div class="heading"><div><h1>${name}</h1><p>${sub}</p></div>${button("打印", "data-print", "secondary", "print")}</div>`;
}
function illustration() {
    return `<div class="architecture" aria-hidden="true"><div class="tower short"></div><div class="tower tall"></div><div class="tower low"></div><div class="ground"></div></div>`;
}
function masthead() {
    const date = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long", timeZone: "Asia/Shanghai" }).format(new Date());
    return `<div class="masthead"><div class="mast-copy"><p>${icon("calendar")}${e(date)}</p><h1>报修工作台</h1><span>租客报修、故障排查与派单协作</span></div>${illustration()}</div>`;
}
function metrics(data) {
    const { orders, investigations } = data.room;
    const items = [
        ["在办工单", orders.filter(o => o.status !== "closed").length, "ticket", "mint", "reports", "本房间"],
        ["自助恢复", investigations.filter(i => i.state === "resolved").length, "check", "blue", "reports", "本房间"],
        ["未读事件", data.incidents.filter(i => !i.readAt).length, "bell", "ochre", "reports", "全公寓"],
    ];
    return `<div class="metrics">${items.map(([name, value, glyph, tone, view, scope]) => `<button class="metric" type="button" data-view="${view}"><div class="metric-main"><span class="icon-box ${tone}">${icon(glyph)}</span><div><span>${name}</span><strong>${value}</strong></div></div><small>${scope}</small></button>`).join("")}</div>`;
}
function chatMessages(messages) {
    return messages.map(({ role, content, engine }) => `<div class="message ${role === "user" ? "user" : ""}"><span>${role === "user" ? "住户" : engine === "local" ? "本地报修助手" : engine === "pi" ? "Pi 报修助手" : "报修助手"}</span><p>${e(content)}</p></div>`).join("");
}
function chatPanel(data) {
    const items = data.room.messages;
    const pending = state.busy.get(state.room);
    const draft = state.drafts.get(state.room) || "";
    const welcome = `<div class="welcome"><span class="assistant-mark" aria-hidden="true">π</span><h3>哪里需要维修？</h3><p>可以先说说设备和故障现象，助手会继续追问。</p></div>`;
    return `<section class="panel chat-panel">${title("报修对话", "chat", `<label class="engine"><select id="engine" aria-label="对话引擎" ${pending ? "disabled" : ""}>${options({ local: "本地演练", pi: "Pi 模型" }, state.engine)}</select></label>`)}
    <div class="messages" id="messages" role="log" aria-label="报修对话" aria-live="polite">${items.length ? chatMessages(items) : pending ? "" : welcome}${pending ? `<div class="message user"><span>住户</span><p>${e(pending)}</p></div><div class="thinking">助手正在处理…</div>` : ""}</div>
    <div class="chat-input">${!items.length && !pending ? `<div class="samples">${Object.entries(samples).map(([key, s]) => button(s.label, `data-chat-sample="${key}"`, "sample", s.icon)).join("")}</div>` : ""}
    <form id="chat"><textarea id="chat-text" name="text" aria-label="报修消息" rows="2" maxlength="1500" required placeholder="描述遇到的问题，或补充排查结果…" ${pending ? "disabled" : ""}>${e(draft)}</textarea>
    <div class="composer-actions"><span>${icon("home")}${e(state.room)}</span><button class="primary" ${pending ? "disabled" : ""}>${icon("send")}${pending ? "处理中" : "发送"}</button></div></form></div></section>`;
}
function structuredPanel(data) {
    const f = state.structured.get(state.room) || {};
    return `<details class="panel structured" id="structured"${f.open ? " open" : ""}><summary>${icon("sliders")}手动登记报修<span aria-hidden="true"></span></summary>
    <form id="structured-form"><div class="form-grid">
    <label>设施<select name="asset">${options(data.assets, f.asset)}</select></label>
    <label>使用影响<select name="impact">${options({ minor: "仍可使用", unusable: "无法正常使用", hazard: "有即时危险" }, f.impact)}</select></label>
    <label class="wide">故障现象<textarea rows="2" name="description" maxlength="300" required>${e(f.description)}</textarea></label>
    <label class="wide">租客自述原因<select name="reportedCause">${options({ unknown: "尚未核实", wear: "设施自然损耗", misuse: "自述使用不当" }, f.reportedCause)}</select></label></div>
    <div class="actions"><button class="secondary" value="check">开始自查</button><button class="secondary" value="preview">预判派单</button><button class="primary" value="submit">提交报修</button></div>
    <div id="form-result" aria-live="polite">${f.result ? `<p class="result">${e(f.result)}</p>` : ""}${f.confirm ? `<button class="confirm-fee" type="button" data-fee>确认承担费用并登记</button>` : ""}</div></form></details>`;
}
function activePanel(data) {
    const checks = data.room.investigations.filter(i => i.state === "checking");
    const orders = data.room.orders.filter(o => o.status !== "closed");
    const cases = (data.room.responsibilityCases || []).filter(item => ["questioning", "manager_review", "fee_confirmation"].includes(item.stage));
    const checkCards = checks.map(item => `<article class="activity"><div class="row"><h3>${e(data.assets[item.asset])}</h3>${status(item.state)}</div><p>${e(item.step)}</p><div class="actions">${button("已恢复", `data-check="yes" data-id="${item.id}"`)}${button("仍有问题", `data-check="no" data-id="${item.id}"`)}</div></article>`).join("");
    return `<section class="panel">${title("当前办理", "ticket", button("全部记录", 'data-view="reports"', "text-btn"))}${cases.map(item => caseCard(item, data, "resident")).join("")}${checkCards}${orders.slice(0, 3).map(item => `<article class="activity"><div class="row"><h3>${e(data.assets[item.asset])}</h3>${status(item.status)}</div><p>${e(item.description)}</p><small>#${item.id} · ${e(item.technician || "管家跟进")}</small></article>`).join("")}${!(checks.length + orders.length + cases.length) ? `<div class="empty-activity"><span>${icon("ticket")}</span><strong>暂无办理事项</strong><p>本房间的排查进展和工单将在这里显示。</p></div>` : ""}</section>`;
}
function assetLine(item) {
    return `<div class="asset-line"><span class="asset-symbol">${icon(item.asset === "ac" ? "wind" : item.asset === "water_supply" ? "water" : "toolbox")}</span><div><strong>${e(item.label)}</strong><small>${e(item.model)}</small></div></div>`;
}
function roomPanel(data) {
    const list = data.inventory || [];
    return `<section class="panel room-card">${title("本房设备", "building", button("查看台账", 'data-view="inventory"', "text-btn"))}<div class="room-meta"><span>房间</span><strong>${e(state.room)}</strong><span>${list.length} 项设备</span></div>${list.slice(0, 2).map(assetLine).join("")}</section>`;
}
function desk(data) {
    return masthead() + metrics(data) + `<div class="columns"><div class="stack">${chatPanel(data)}${structuredPanel(data)}</div><div class="stack">${activePanel(data)}${roomPanel(data)}</div></div>`;
}
function caseHistory(history) {
    if (!history?.length) return "";
    const entries = history.map((entry, index) => {
        const previous = history[index - 1];
        const changed = previous?.payer && previous.payer !== entry.payer;
        const name = entry.source === "resident" && previous?.question ? `第 ${entry.round} 轮补证` : (caseSources[entry.source] || "核验记录");
        return `<li><div class="case-history-head"><strong>${e(name)}</strong>${pill("置信度 · " + entry.confidence)}</div>
            <p>${e(entry.evidence)}</p>
            <p class="case-finding">${e(changed ? `归属调整 · ${previous.payer} → ${entry.payer}` : `判定归属 · ${entry.payer}`)}${entry.basis ? "。" + e(entry.basis) : ""}</p>
            ${entry.question ? `<p class="case-next">追问 · ${e(entry.question)}</p>` : ""}</li>`;
    }).join("");
    return `<details class="record-details case-history"><summary>历轮证据与判断（${history.length}）</summary><ol>${entries}</ol></details>`;
}
function caseCard(item, data, mode) {
    const meta = `data-case-id="${e(item.id)}" data-case-room="${e(item.roomId)}" data-round="${e(item.round)}"`;
    const question = item.stage === "questioning";
    const fee = item.stage === "fee_confirmation";
    const manager = item.stage === "manager_review";
    let controls = "";
    if (mode === "resident" && (question || fee)) {
        const label = question ? item.question : "如需更正情况，可在确认费用前补充事实";
        const form = `<form class="case-form" data-case-action="answer_responsibility" ${meta}>
            <label>${e(label)}<textarea name="answer" rows="2" maxlength="500" required placeholder="填写观察到的情况，或说明暂时无法判断"></textarea></label>
            <button class="secondary">提交补充说明</button></form>`;
        controls = question ? form : `<form class="case-form" data-case-action="confirm_responsibility_fee" ${meta}>
            <p>本次维修可能由您承担费用，实际金额以现场核价为准。</p><button class="confirm-fee">同意费用并继续派单</button></form>
            <details class="case-correction"><summary>补充或更正证据</summary>${form}</details>`;
    } else if (mode === "manager" && manager) {
        const draft = state.managerDrafts.get(item.id) || {};
        const reasons = Object.fromEntries(Object.entries(data.policy)
            .filter(([key]) => ["wear", "warranty", "misuse", "shared"].includes(key))
            .map(([key, value]) => [key, value.label + " · " + value.payer]));
        controls = `<form class="case-form manager-form" data-case-action="resolve_responsibility" ${meta}>
            <label>核实原因<select name="cause" required><option value="">请选择核实结果</option>${options(reasons, draft.cause)}</select></label>
            <label>核实依据<textarea name="evidence" rows="2" maxlength="500" required placeholder="填写现场检查结果、交付记录或双方确认的事实">${e(draft.evidence)}</textarea></label>
            <button class="primary">确认权责并继续办理</button></form>`;
    } else if (mode === "resident" && manager) {
        controls = `<p class="case-notice">已转入管家待办。管家核实责任后继续办理派单。</p>`;
    }
    const order = item.orderId ? `<p class="case-notice">关联工单 #${e(item.orderId)}</p>` : "";
    return `<article class="case-card" id="assessment-${e(item.id)}" tabindex="-1">
        <div class="case-kicker"><span>权责核验 #${e(item.id)}</span><span>${e(item.roomId)}</span></div>
        <div class="row"><h3>${e(data.assets[item.asset] || item.asset)}</h3>${pill(caseStages[item.stage] || item.stage, manager || fee ? "amber" : "")}</div>
        <p class="case-description">${e(item.description)}</p>
        <div class="case-judgment"><dl><div><dt>当前归属</dt><dd>${e(item.payer || "待核实")}</dd></div><div><dt>判断置信度</dt><dd>${e(item.confidence)}</dd></div></dl>
        <p>${e(item.basis)}</p></div>
        <div class="case-round"><span>${question ? "当前追问" : "已追问"} ${e(item.round)} / ${e(item.maxRounds)} 轮</span>
        <progress aria-label="已提出的追问轮数" value="${e(item.round)}" max="${e(item.maxRounds)}"></progress></div>
        ${controls}${order}${caseHistory(item.history)}</article>`;
}
function managerDesk(data) {
    const queue = data.managerQueue || [];
    return sectionHeading("管家待办", "查看达到追问上限的报修，依据核实结果确认责任方。") +
        `<section class="panel">${title("待人工确责", "bell", `<span id="queue-total">${pill(`全公寓 · ${queue.length} 件`, queue.length ? "amber" : "")}</span>`)}
        <div id="manager-cases">${queue.map(item => caseCard(item, data, "manager")).join("") || empty("当前没有需要人工确责的报修。")}</div></section>`;
}
function inventory(data) {
    const list = data.inventory || [];
    const manual = data.manual || {};
    return sectionHeading("房间设备台账", "核对设备型号、保修期限及对应的排查手册。") + `<div class="stack"><section class="panel">${title("设备清单", "building", pill(state.room))}${list.length ? table(["设备", "型号 / 规格", "保修截止", "保修状态"], list.map(i => [e(i.label), e(i.model), e(i.warrantyUntil || "—"), pill(i.warrantyStatus, i.warrantyStatus?.includes("在保") ? "green" : "")])) : empty("该房间暂无设备记录。")}</section>
    <section class="panel">${title("常见故障排查手册", "book")}${Object.entries(manual).map(([id, m]) => `<details class="manual"><summary><span>${e(data.assets[id] || id)}</span>${e(m.title)}</summary><div>${(m.questions || []).map(q => `<p>${e(q)}</p>`).join("")}<p class="manual-step">${e(m.step)}</p></div></details>`).join("") || empty("尚未录入排查手册。")}</section></div>`;
}
function evidenceRows(order) {
    const ev = order.evidence, equipment = ev?.equipment;
    const entries = [["设备台账", equipment ? [equipment.label, equipment.model, equipment.warrantyStatus].filter(Boolean).join(" · ") : ""], ["排查手册", ev?.manualTitle], ["住户描述", ev?.description || order.description], ["费用依据", ev?.feeBasis], ["派单依据", order.rule]];
    return `<dl class="evidence">${entries.filter(([, v]) => v).map(([label, value]) => `<div><dt>${label}</dt><dd>${e(value)}</dd></div>`).join("")}</dl>`;
}
function orderCard(order, assets) {
    const payer = order.costs.at(-1);
    const pendingFee = order.status === "pending_dispatch" && state.retryFees.get(order.id);
    const changes = [...order.history.map(i => `${i.action === "created" ? "登记" : "升级"} · ${statusLabels[i.status] || i.status} · ${i.rule}`), ...order.costs.map(i => `${stageLabels[i.stage] || i.stage} · ${i.payer} · ${i.evidence}`), ...order.actions.map(i => i.message)];
    return `<article class="record"><div class="row"><h3><small>#${order.id}</small> ${e(assets[order.asset] || order.asset)}</h3>${status(order.status)}</div><p>${e(order.description)}</p>
  <div class="tags">${pill(`${priorityLabels[order.priority]}优先级`)}${pill(order.technician || "管家跟进")}${payer ? pill(`费用 · ${payer.payer}`) : ""}${order.incidentId ? pill(`事件 #${order.incidentId}`, "amber") : ""}</div>
  <details class="record-details"><summary>证据与办理记录</summary>${evidenceRows(order)}<ol class="timeline">${changes.map(i => `<li>${e(i)}</li>`).join("")}</ol></details>
  ${pendingFee ? `<p class="result">${e(pendingFee)}</p>` : ""}
  <div class="record-foot"><small>${e(order.updatedAt)}</small><div class="actions">${order.status === "pending_dispatch" ? button(pendingFee ? "确认承担费用并重试" : "重试派单", `data-order="retry" data-id="${order.id}" ${pendingFee ? "data-confirmed" : ""}`, pendingFee ? "confirm-fee" : "secondary") : ""}${order.status !== "closed" ? button("关闭工单", `data-order="close" data-id="${order.id}"`) : ""}</div></div></article>`;
}
function reports(data) {
    const { room, incidents, assets } = data;
    return sectionHeading("工单与事件", "追踪房间工单、排查结果和楼栋公共事件。") + `<div class="stack"><section class="panel">${title("房间工单", "ticket", pill(state.room))}${room.orders.map(o => orderCard(o, assets)).join("") || empty("本房间暂无维修工单。")}</section>
  <section class="panel">${title("派单前权责核验", "history", pill(state.room))}${(room.responsibilityCases || []).map(item => caseCard(item, data, "resident")).join("") || empty("本房间暂无权责核验记录。")}</section>
  <section class="panel">${title("管家事件收件箱", "bell", pill("全公寓"))}${incidents.length ? table(["事件", "涉及房间", "管家通报", "时间", "状态"], incidents.map(i => ["#" + i.id, e(i.rooms), e(i.message), e(i.time), i.readAt ? pill("已确认", "green") : button("确认收到", `data-incident="${i.id}"`)])) : empty("暂无楼栋事件通报。")}</section>
  <section class="panel">${title("排查记录", "history")}${room.investigations.length ? table(["编号", "设施", "描述", "结果"], room.investigations.map(i => ["#" + i.id, e(assets[i.asset]), e(i.description), status(i.state)])) : empty("本房间暂无自助排查记录。")}</section>
  <details class="panel structured"><summary>${icon("chat")}对话历史<span aria-hidden="true"></span></summary><div class="messages history">${room.messages.length ? chatMessages(room.messages) : empty("本房间暂无对话。")}</div></details></div>`;
}
function cost(data) {
    const { orders } = data.room;
    const rules = Object.values(data.policy).map(i => [e(i.label), pill(i.payer), e(i.evidence)]);
    const changes = orders.flatMap(o => o.costs.map((c, i) => ["#" + o.id, e(stageLabels[c.stage] || c.stage), e(i && c.payer !== o.costs[i - 1].payer ? `${o.costs[i - 1].payer} → ${c.payer}` : c.payer), e(c.evidence), e(c.time || "—")]));
    return sectionHeading("费用归属手册", "依据保修记录、住户陈述和现场核验，保留每次费用判断。") + `<div class="stack"><section class="panel">${title("费用判定规则", "book")}${table(["故障原因", "费用归属", "判定依据"], rules)}</section>
  <section class="panel">${title("费用判定流水", "history", pill(state.room))}${changes.length ? table(["工单", "阶段", "归属", "证据", "北京时间"], changes) : empty("本房间暂无费用记录。")}</section>
  ${orders.length ? `<section class="panel">${title("管家费用复核", "file")}<form id="cost-form"><div class="form-grid"><label>工单<select name="id">${options(Object.fromEntries(orders.map(o => [o.id, `#${o.id} · ${data.assets[o.asset]}`])))}</select></label><label>核验原因<select name="cause">${options(Object.fromEntries(Object.entries(data.policy).map(([k, v]) => [k, v.label])))}</select></label><label class="wide">核验记录<textarea name="evidence" maxlength="500" required rows="2" placeholder="填写现场观察或维修凭证"></textarea></label></div><button class="primary">保存复核</button></form></section>` : ""}</div>`;
}
function roster(data) {
    return sectionHeading("师傅排班", "按楼栋、技能、班次和当前负载核对派单。") + `<section class="panel">${title("合作师傅", "calendar", pill("全公寓"))}${table(["师傅", "楼栋", "技能", "排班", "班次", "在岗状态", "工单负载"], data.technicians.map(t => [e(t.name), e(t.building) + " 栋", e(skillLabels[t.skill] || t.skill), pill(t.standby ? "替补":"主班"), e(t.shift), pill(t.onDuty ? "在岗" : "休班", t.onDuty ? "green" : ""), pill(`${t.workload} / ${t.capacity}`, t.workload >= t.capacity ? "amber" : "")]))}</section>`;
}
function navGroup(label, ids) {
    return `<div class="nav-group"><small>${label}</small>${ids.map(id => `<button type="button" data-view="${id}" ${id === state.view ? 'aria-current="page"' : ""}>${icon(pages[id][1])}<span>${pages[id][0]}</span>${id === "manager" ? `<span class="queue-count" id="queue-badge" ${state.data.managerQueue?.length ? "" : "hidden"}>${state.data.managerQueue?.length || 0}</span>` : ""}</button>`).join("")}</div>`;
}
function render() {
    const data = state.data;
    document.querySelector("#navigation").innerHTML = navGroup("协作空间", ["desk", "reports", "manager"]) + navGroup("运营资料", ["inventory", "cost", "roster"]);
    document.querySelector("#room-icon").innerHTML = icon("building");
    document.querySelector("#rooms").innerHTML = options(Object.fromEntries(data.rooms.map(r => [r.id, r.id])), state.room);
    document.querySelector("#rooms").disabled = false;
    document.querySelector("#view-name").textContent = pages[state.view][0];
    main.innerHTML = ({ desk, reports, manager: managerDesk, inventory, cost, roster })[state.view](data);
    const list = document.querySelector("#messages");
    if (list)
        list.scrollTop = list.scrollHeight;
}
async function request(path, body) {
    const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
    const data = await r.json();
    if (!r.ok)
        throw new Error(data.error || "请求失败，请重试。");
    return data;
}
async function refresh(room = state.room) {
    const revision = ++state.revision;
    const data = await request("/api/dashboard?room=" + encodeURIComponent(room));
    if (revision !== state.revision)
        return;
    state.room = room;
    save("repair-room", room);
    state.data = data;
    for (const id of state.managerDrafts.keys()) {
        if (!data.managerQueue?.some(item => item.id === id)) state.managerDrafts.delete(id);
    }
    if (!state.engine) {
        const preferred = saved("repair-engine");
        state.engine = ["local", "pi"].includes(preferred) ? preferred : data.defaultEngine || "local";
    }
    render();
}

// Keep existing forms mounted when another resident adds a case to the global queue.
let queueRefresh;
async function refreshManagerQueue() {
    if (!state.data || state.view !== "manager" || document.hidden) return;
    const revision = state.revision;
    if (queueRefresh?.revision === revision) return queueRefresh.promise;
    const promise = request("/api/dashboard?room=" + encodeURIComponent(state.room)).then(data => {
        if (state.revision !== revision || state.view !== "manager") return;
        const before = state.data.managerQueue || [];
        const queue = data.managerQueue || [];
        const list = document.querySelector("#manager-cases");
        if (!list) return;
        list.querySelector(".empty")?.remove();
        for (const old of before) {
            if (queue.some(item => item.id === old.id)) continue;
            state.managerDrafts.delete(old.id);
            document.getElementById("assessment-" + old.id)?.remove();
        }
        for (const item of queue) {
            const old = before.find(previous => previous.id === item.id);
            if (!old) list.insertAdjacentHTML("beforeend", caseCard(item, data, "manager"));
            else if (JSON.stringify(old) !== JSON.stringify(item)) {
                const card = document.getElementById("assessment-" + item.id);
                if (card) card.outerHTML = caseCard(item, data, "manager");
            }
        }
        state.data.managerQueue = queue;
        if (!queue.length) list.innerHTML = empty("当前没有需要人工确责的报修。");
        document.querySelector("#queue-total").innerHTML = pill(`全公寓 · ${queue.length} 件`, queue.length ? "amber" : "");
        const badge = document.querySelector("#queue-badge");
        badge.textContent = queue.length;
        badge.hidden = !queue.length;
    }).catch(error => {
        if (state.revision === revision && state.view === "manager") toast(error.message);
    }).finally(() => {
        if (queueRefresh?.promise === promise) queueRefresh = null;
    });
    queueRefresh = { revision, promise };
    return promise;
}
window.addEventListener("focus", refreshManagerQueue);
document.addEventListener("visibilitychange", refreshManagerQueue);
let toastTimer;
function toast(text) {
    const box = document.querySelector("#toast");
    box.textContent = text;
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.hidden = true, 6500);
}
const action = (fields, roomId = state.room) => request("/api/action", { ...fields, roomId });
function resultText(result, preview = false) {
    if (result.step)
        return `排查 #${result.checkId} · ${result.step}`;
    const item = result.assessment;
    if (!result.workOrder && item) {
        const status = caseStages[item.stage] || item.stage;
        return `权责核验 #${item.id} · ${status} · 当前归属 ${item.payer || "待核实"} · 置信度 ${item.confidence}。${result.basis || item.basis || ""}`;
    }
    if (result.action === "fee_confirmation_required")
        return `需要租客二次确认。${result.fee?.basis || result.basis || "根据当前证据，费用暂由租客承担。"} 是否同意承担本次费用并登记工单？`;
    const order = result.workOrder;
    const label = { create: "预计新建工单", escalate: "预计升级工单", duplicate: "已找到已有工单", closed: "工单已关闭", reviewed: "费用归属已复核", acknowledged: "已确认收到通报", resolved: "已记录自助恢复", repair: "已转入继续报修", assigned: "已派单", unavailable: "当前状态无法执行该操作", unchanged: "记录未变更", invalid_input: "请核对输入", no_active_check: "此排查已结束" }[result.action];
    let dispatch = statusLabels[order?.status || result.status];
    if (preview && !order) {
        if (result.status === "pending_responsibility" || (result.fee?.payer === "待核实" && result.status !== "urgent_review")) {
            return "提交报修后需先核验费用归属。待权责明确后再匹配师傅。" + (result.fee?.basis || "");
        }
        if (result.fee?.requiresConfirmation && result.status !== "urgent_review") {
            return "当前依据指向租客承担。租客明确同意可能产生的费用后，再按当时排班匹配师傅。";
        }
        dispatch = {
            assigned: `可派给${result.technician || "在岗师傅"}`,
            pending_dispatch: "预计待协调",
            urgent_review: "预计转交值班人员紧急核实",
        }[result.status];
    }
    return [order ? `工单 #${order.id}` : label, dispatch, result.basis || order?.rule, result.fee && `费用归属：${result.fee.payer}。${result.fee.basis}`, result.housekeeperNotified && `管家已收到事件 #${result.incidentId} 通报`].filter(Boolean).join(" · ") || "操作已完成。";
}
function storeForm(form, changes = {}) {
    const fields = Object.fromEntries(new FormData(form));
    const value = { ...fields, open: true, ...changes };
    state.structured.set(state.room, value);
    return value;
}
async function structuredAction(type, confirmed = false) {
    const room = state.room;
    const form = document.querySelector("#structured-form");
    const fields = Object.fromEntries(new FormData(form));
    const controls = [...form.querySelectorAll("button, input, textarea, select")];
    controls.forEach(b => b.disabled = true);
    try {
        const result = await action({ ...fields, type, ...(confirmed ? { feeConfirmed: true } : {}) }, room);
        state.structured.set(room, { ...fields, open: true, result: resultText(result, type === "preview"), confirm: !result.assessment && result.action === "fee_confirmation_required" });
        if (state.room === room) {
            await refresh(room);
            if (type === "submit" && result.assessment && state.room === room && state.view === "desk")
                document.getElementById("assessment-" + result.assessment.id)?.focus();
        }
    }
    finally {
        controls.forEach(b => b.disabled = false);
    }
}
document.addEventListener("input", event => {
    if (event.target.id === "chat-text")
        state.drafts.set(state.room, event.target.value);
    const managerForm = event.target.closest(".manager-form");
    if (managerForm) state.managerDrafts.set(Number(managerForm.dataset.caseId), Object.fromEntries(new FormData(managerForm)));
    const form = event.target.closest("#structured-form");
    if (form) {
        storeForm(form);
        document.querySelector("#form-result").replaceChildren();
    }
});
document.addEventListener("toggle", event => {
    if (event.target.id === "structured" && state.structured.has(state.room))
        state.structured.get(state.room).open = event.target.open;
}, true);
document.addEventListener("change", async (event) => {
    if (event.target.id === "rooms") {
        const rooms = event.target;
        rooms.disabled = true;
        main.inert = true;
        try {
            await refresh(rooms.value);
        }
        catch (error) {
            rooms.value = state.room;
            toast(error.message);
        }
        finally {
            main.inert = false;
            rooms.disabled = false;
        }
    }
    if (event.target.id === "engine") {
        state.engine = event.target.value;
        save("repair-engine", state.engine);
    }
});
document.addEventListener("click", async (event) => {
    const b = event.target.closest("button");
    if (!b)
        return;
    const d = b.dataset;
    try {
        if (d.view) {
            if (state.view === "manager" && d.view === "manager") {
                await refreshManagerQueue();
                return;
            }
            state.view = d.view;
            render();
            window.scrollTo(0, 0);
            if (d.view === "manager") await refreshManagerQueue();
        }
        else if ("print" in d)
            window.print();
        else if (d.chatSample) {
            const input = document.querySelector("#chat-text");
            input.value = samples[d.chatSample].text;
            state.drafts.set(state.room, input.value);
            input.focus();
        }
        else if ("fee" in d) {
            await structuredAction("submit", true);
        }
        else if (d.order || d.check || d.incident) {
            b.disabled = true;
            const room = state.room;
            const check = state.data.room.investigations.find(i => i.id === Number(d.id));
            const input = d.order ? { type: "manage", id: Number(d.id), action: d.order } : d.check ? { type: "finish_check", checkId: Number(d.id), resolved: d.check === "yes" } : { type: "acknowledge", id: Number(d.incident) };
            if (d.order === "retry" && "confirmed" in d)
                input.feeConfirmed = true;
            const result = await action(input, room);
            if (d.order && result.action === "fee_confirmation_required") {
                state.retryFees.set(Number(d.id), result.fee?.basis || result.basis || "费用归属已调整为租客承担，请二次确认。");
            }
            else if (d.order) {
                state.retryFees.delete(Number(d.id));
            }
            if (d.check === "no" && check && result.action === "repair")
                state.structured.set(room, { asset: check.asset, impact: "minor", description: check.description, open: true });
            if (state.room === room)
                await refresh(room);
            toast(resultText(result));
        }
    }
    catch (error) {
        toast(error.message);
        b.disabled = false;
    }
});
document.addEventListener("keydown", event => {
    if (event.target.id === "chat-text" && event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
        event.preventDefault();
        document.querySelector("#chat").requestSubmit();
    }
});
document.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target, room = state.room;
    const fields = Object.fromEntries(new FormData(form));
    if (form.id === "chat") {
        const message = fields.text?.trim();
        if (!message || state.busy.has(room))
            return;
        state.busy.set(room, message);
        state.drafts.delete(room);
        render();
        try {
            await request("/api/chat", { roomId: room, text: message, engine: state.engine });
        }
        catch (error) {
            state.drafts.set(room, message);
            toast(error.message);
        }
        finally {
            state.busy.delete(room);
            if (state.room === room) {
                try {
                    await refresh(room);
                }
                catch (error) {
                    render();
                    toast(error.message);
                }
                document.querySelector("#chat-text")?.focus({ preventScroll: true });
            }
        }
        return;
    }
    try {
        if (form.dataset.caseAction) {
            const { caseAction, caseRoom, caseId, round } = form.dataset;
            const payload = { ...fields, type: caseAction, caseId: Number(caseId) };
            if (caseAction === "answer_responsibility") payload.round = Number(round);
            if (form.getAttribute("aria-busy") === "true") return;
            form.setAttribute("aria-busy", "true");
            const controls = [...form.elements];
            controls.forEach(control => { control.disabled = true; });
            try {
                const result = await action(payload, caseRoom);
                if (state.room === room) await refresh(room);
                toast(caseRoom + " · " + resultText(result));
            } finally {
                form.removeAttribute("aria-busy");
                controls.forEach(control => { control.disabled = false; });
            }
        }
        else if (form.id === "structured-form")
            await structuredAction(event.submitter?.value || "preview");
        if (form.id === "cost-form") {
            event.submitter.disabled = true;
            const result = await action({ ...fields, type: "review_cost", id: Number(fields.id) }, room);
            if (state.room === room)
                await refresh(room);
            toast(result.changed ? `费用归属已调整：${result.previous} → ${result.payer}` : resultText(result));
        }
    }
    catch (error) {
        toast(error.message);
    }
    finally {
        if (event.submitter)
            event.submitter.disabled = false;
    }
});
async function boot() {
    try {
        await refresh();
    }
    catch (error) {
        if (state.room !== "A-301") {
            state.room = "A-301";
            return boot();
        }
        main.innerHTML = `${empty(error.message)}${button("重新加载", 'id="retry-load"')}`;
        document.querySelector("#retry-load").onclick = boot;
    }
}
boot();
