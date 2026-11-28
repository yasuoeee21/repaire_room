const pages = {
    desk: ["报修工作台", "desk"], reports: ["工单与事件", "ticket"], inventory: ["房间设备台账", "building"],
    cost: ["费用归属手册", "book"], roster: ["师傅排班", "calendar"], manager: ["管家待办", "bell"],
    jobs: ["我的维修工单", "toolbox"],
};
const roles = {
    tenant: { label: "租户", description: "提交报修，查看本房办理进度", icon: "home", start: "desk", pages: ["desk", "reports", "inventory"] },
    manager: { label: "管家", description: "跟进工单、楼栋事件和费用协商", icon: "building", start: "manager", pages: ["manager", "reports", "inventory", "cost", "roster"] },
    technician: { label: "师傅", description: "查看分派给自己的工单，记录维修完成", icon: "toolbox", start: "jobs", pages: ["jobs"] },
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
    history: "M3 10a9 9 0 1 1 2 8 M3 4v6h6 M12 7v5l3 2",
    file: "M6 3h8l4 4v14H6z M14 3v5h4 M9 13h6 M9 17h4",
    home: "M3 11l9-8 9 8 M6 9v12h12V9 M10 21v-7h4v7",
    toolbox: "M3 8h18v12H3z M8 8V5h8v3 M3 13h18 M10 12v3h4v-3",
    water: "M12 3C9 7 5 11 5 15a7 7 0 0 0 14 0c0-4-4-8-7-12z M8 15c0 2 1 3 3 4",
    wind: "M3 8h11a3 3 0 1 0-3-3 M3 12h16a3 3 0 0 1 0 6 M3 16h7a3 3 0 1 1-3 3",
    refresh: "M4 11a8 8 0 0 1 14-5l2 2 M20 3v5h-5 M20 13a8 8 0 0 1-14 5l-2-2 M4 21v-5h5",
    print: "M7 8V3h10v5 M7 17H4V9h16v8h-3 M7 14h10v7H7z",
    search: "M16 16l5 5 M18 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0",
    plus: "M12 5v14 M5 12h14",
    arrow: "M4 12h15m-6-6 6 6-6 6",
    image: "M4 4h16v16H4z M4 16l5-5 4 4 2-2 5 5 M15 8h.01",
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
const statusLabels = { assigned: "已派单", pending_dispatch: "待协调", urgent_review: "紧急待确认", group_incident: "已合并事件", closed: "已关闭", completed: "维修完成", checking: "排查中", resolved: "自助恢复", repair: "继续报修" };
const stageLabels = { provisional: "暂定", confirmed: "租客已确认", reviewed: "管家复核" };
const caseStages = { questioning: "待确认故障", manager_review: "待管家协商", fee_confirmation: "待租客确认费用", dispatched: "已转工单", superseded: "已结束", cancelled: "已取消" };
const caseSources = { initial: "首次报修", resident: "住户补证", manager: "管家核实", consent: "租客确认费用" };
const priorityLabels = { normal: "普通", high: "高", urgent: "紧急" };
const skillLabels = { plumbing: "给排水", electrical: "电工", hvac: "空调", general: "综合维修" };
const e = (value) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const main = document.querySelector("#main");
const login = document.querySelector("#login");
const workspace = document.querySelector("#workspace");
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
const params = new URLSearchParams(location.search);
const state = { room: params.get("room") || "A-301", conversationId: Number(params.get("conversation") || 0),
    identity: null, view: "desk", engine: null, data: null, selection: null, busy: new Map(), drafts: new Map(),
    imageDrafts: new Map(), managerDrafts: new Map(), retryFees: new Map(), revision: 0 };
const chatKey = (room = state.room, conversationId = state.conversationId) => room + ":" + conversationId;
const imageTypes = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
const maxImages = 3, maxImageBytes = 3 * 1024 * 1024;
function pill(value, tone = "") { return `<span class="pill ${tone}">${e(value)}</span>`; }
function status(key) {
    return pill(statusLabels[key] || key, ["pending_dispatch", "urgent_review", "group_incident"].includes(key) ? "amber" : ["closed", "resolved", "assigned", "completed"].includes(key) ? "green" : "");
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
function sessionSidebar(conversations) {
    const rows = conversations.map(({ id, title }) => {
        const active = state.view === "desk" && id === state.conversationId;
        const processing = state.busy.has(chatKey(state.room, id));
        return `<li><button type="button" class="session-item" data-session="${id}" title="${e(title)}" ${active ? 'aria-current="true"' : ""}>${icon("chat")}<span>${e(title)}</span>${processing ? '<span class="session-pending" aria-label="正在处理"></span>' : ""}</button></li>`;
    });
    return `${button("新建对话", "data-new-conversation", "secondary session-new", "plus")}
    <h2>报修会话</h2><ul class="session-list">${rows.join("")}</ul>`;
}
function chatMessages(messages) {
    return messages.map(({ role, content, engine, images }) => {
        const thumbnails = images?.map(image => {
            const url = image.url || "/api/chat-images/" + image.id + "?" + new URLSearchParams({
                room: state.room, conversation: state.conversationId,
            });
            return `<a href="${e(url)}" target="_blank" rel="noopener" title="${e(image.name)}"><img src="${e(url)}" alt="${e(image.name)}" loading="lazy"></a>`;
        }).join("");
        return `<div class="message ${role === "user" ? "user" : ""}"><span>${role === "user" ? "住户" : engine === "local" ? "本地报修助手" : engine === "pi" ? "Pi 报修助手" : "报修助手"}</span>${thumbnails ? `<div class="message-images">${thumbnails}</div>` : ""}${content ? `<p>${e(content)}</p>` : ""}</div>`;
    }).join("");
}
function imagePreviews(images) {
    if (!images.length) return "";
    return `<div class="attachment-previews" aria-label="待发送的图片">${images.map((image, index) =>
        `<div class="attachment-preview"><img src="${e(image.url)}" alt="${e(image.name)}" title="${e(image.name)}"><button type="button" data-remove-image="${index}" aria-label="移除图片 ${e(image.name)}">×</button></div>`
    ).join("")}</div>`;
}
function desk(data) {
    const items = data.room.messages;
    const pending = state.busy.get(chatKey());
    const draft = state.drafts.get(chatKey()) || "";
    const images = state.imageDrafts.get(chatKey()) || [];
    const titles = data.conversations.map(item =>
        `<option value="${item.id}" ${item.id === state.conversationId ? "selected" : ""}>${e(item.title)}</option>`).join("");
    const pendingMessage = pending && !(items.at(-1)?.id !== pending.lastMessageId &&
        items.at(-1)?.role === "user" && items.at(-1).content === pending.content);
    const welcome = `<div class="welcome"><span class="assistant-mark" aria-hidden="true">π</span><h2>哪里需要维修？</h2><p>说说设备和故障现象，也可以添加现场照片。</p></div>`;
    return `<section class="panel chat-panel" aria-labelledby="chat-heading"><header class="chat-head">
    <h1 id="chat-heading">${icon("chat")}报修对话</h1>
    <label class="engine"><select id="engine" aria-label="对话引擎" ${pending ? "disabled" : ""}>${options({ local: "本地演练", pi: "Pi 模型" }, state.engine)}</select></label></header>
    <div class="mobile-sessions"><select id="conversation" aria-label="切换报修对话">${titles}</select>${button("新建对话", "data-new-conversation", "secondary", "plus")}</div>
    <div class="messages" id="messages" role="log" aria-label="报修对话" aria-live="polite">${items.length ? chatMessages(items) : pending ? "" : welcome}${pendingMessage ? chatMessages([pending]) : ""}${pending ? '<div class="thinking">助手正在处理…</div>' : ""}</div>
    <div class="chat-input">${!items.length && !pending ? `<div class="samples">${Object.entries(samples).map(([key, s]) => button(s.label, `data-chat-sample="${key}"`, "sample", s.icon)).join("")}</div>` : ""}
    <form id="chat"><textarea id="chat-text" name="text" aria-label="报修消息" rows="2" maxlength="1500" placeholder="描述遇到的问题，或补充排查结果…" ${pending ? "disabled" : ""}>${e(draft)}</textarea>
    ${imagePreviews(images)}<input id="chat-images" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden>
    <div class="composer-actions"><span>${icon("home")}${e(state.room)}</span><div class="actions">
    ${button("添加图片", `data-add-images title="JPEG、PNG、WebP，每条最多 3 张，每张不超过 3 MB" ${pending || images.length >= maxImages ? "disabled" : ""}`, "secondary", "image")}
    <button class="primary" ${pending ? "disabled" : ""}>${icon("send")}${pending ? "处理中" : "发送"}</button></div></div></form></div></section>`;
}

function addImages(files) {
    const key = chatKey();
    if (state.busy.has(key) || state.selection) return;
    const images = state.imageDrafts.get(key) || [];
    for (const file of files) {
        if (images.length >= maxImages) {
            toast("每条消息最多添加 3 张图片。");
            break;
        }
        const mimeType = file.type || imageTypes[file.name.split(".").at(-1)?.toLowerCase()];
        if (!Object.values(imageTypes).includes(mimeType) || !file.size || file.size > maxImageBytes) {
            toast("请选择不超过 3 MB 的 JPEG、PNG 或 WebP 图片。");
            continue;
        }
        images.push({ file, name: file.name || "现场图片", mimeType, url: URL.createObjectURL(file) });
    }
    if (images.length) state.imageDrafts.set(key, images);
    render();
    document.querySelector("#chat-text")?.focus();
}

function encodeImage({ file, name, mimeType }) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ name, mimeType, data: String(reader.result).split(",")[1] });
        reader.onerror = () => reject(new Error("无法读取图片，请重新选择。"));
        reader.readAsDataURL(file);
    });
}
function caseHistory(history) {
    if (!history?.length) return "";
    const entries = history.map((entry, index) => {
        const previous = history[index - 1];
        const changed = previous?.payer && previous.payer !== entry.payer;
        const name = entry.source === "resident" && previous?.question ? `第 ${entry.round} 轮补证` : (caseSources[entry.source] || "核验记录");
        return `<li><div class="case-history-head"><strong>${e(name)}</strong>${pill("故障置信度 · " + entry.confidence)}</div>
            <p>${e(entry.evidence)}</p>
            <p class="case-finding">${e(changed ? `归属调整 · ${previous.payer} → ${entry.payer}` : `判定归属 · ${entry.payer}`)}${entry.basis ? "。" + e(entry.basis) : ""}</p>
            ${entry.question ? `<p class="case-next">追问 · ${e(entry.question)}</p>` : ""}</li>`;
    }).join("");
    return `<details class="record-details case-history"><summary>历轮证据与判断（${history.length}）</summary><ol>${entries}</ol></details>`;
}
function caseCard(item, data, mode) {
    const meta = `data-case-id="${e(item.id)}" data-case-room="${e(item.roomId)}" data-conversation-id="${e(item.conversationId)}" data-round="${e(item.round)}"`;
    const question = item.stage === "questioning";
    const fee = item.stage === "fee_confirmation";
    const manager = item.stage === "manager_review";
    let controls = "";
    if (mode === "resident" && (question || fee || manager)) {
        const label = question ? item.question : "如需更正情况，可在确认费用前补充事实";
        const form = `<form class="case-form" data-case-action="answer_responsibility" ${meta}>
            <label>${e(label)}<textarea name="answer" rows="2" maxlength="500" required placeholder="填写观察到的情况，或说明暂时无法判断"></textarea></label>
            <button class="secondary">提交补充说明</button></form>`;
        controls = question ? form : manager ? `<p class="case-notice">已转入管家待办。管家会核实并协商费用。</p>
            <details class="case-correction"><summary>补充协商材料</summary>${form}</details>` : `<form class="case-form" data-case-action="confirm_responsibility_fee" ${meta}>
            <p>本次维修可能由您承担费用，实际金额以现场核价为准。</p><button class="confirm-fee">同意费用并继续派单</button></form>
            <details class="case-correction"><summary>补充或更正证据</summary>${form}</details>`;
    } else if (mode === "manager" && manager) {
        const draft = state.managerDrafts.get(item.id) || {};
        const reasons = Object.fromEntries(Object.entries(data.policy)
            .filter(([key]) => ["wear", "warranty", "misuse", "shared"].includes(key))
            .map(([key, value]) => [key, value.label + " · " + value.payer]));
        reasons.unknown = "未确认租客担责，继续安排维修";
        controls = `<form class="case-form manager-form" data-case-action="resolve_responsibility" ${meta}>
            <label>核实原因<select name="cause" required><option value="">请选择核实结果</option>${options(reasons, draft.cause)}</select></label>
            <label>核实依据<textarea name="evidence" rows="2" maxlength="500" required placeholder="填写现场检查结果、交付记录或双方确认的事实">${e(draft.evidence)}</textarea></label>
            <button class="primary">确认权责并继续办理</button></form>`;
    }
    const order = item.orderId ? `<p class="case-notice">关联工单 #${e(item.orderId)}</p>` : "";
    return `<article class="case-card" id="assessment-${e(item.id)}" tabindex="-1">
        <div class="case-kicker"><span>故障核验 #${e(item.id)}</span><span>${e(item.roomId)}</span></div>
        <div class="row"><h3>${e(data.assets[item.asset] || item.asset)}</h3>${pill(caseStages[item.stage] || item.stage, manager || fee ? "amber" : "")}</div>
        <p class="case-description">${e(item.description)}</p>
        <div class="case-judgment"><dl><div><dt>当前费用归属</dt><dd>${e(item.payer || "待核实")}</dd></div><div><dt>故障置信度</dt><dd>${e(item.confidence)}</dd></div></dl>
        <p>${e(item.basis)}</p></div>
        ${item.round ? `<div class="case-round"><span>第 ${e(item.round)} 轮</span></div>` : ""}
        ${controls}${order}${caseHistory(item.history)}</article>`;
}
function managerDesk(data) {
    const queue = data.managerQueue || [];
    return sectionHeading("管家待办", "核实有租客担责线索的报修，记录协商结果。") +
        `<section class="panel">${title("待费用协商", "bell", `<span id="queue-total">${pill(`全公寓 · ${queue.length} 件`, queue.length ? "amber" : "")}</span>`)}
        <div id="manager-cases">${queue.map(item => caseCard(item, data, "manager")).join("") || empty("当前没有需要协商的报修。")}</div></section>`;
}
function inventory(data) {
    const list = data.inventory || [];
    const manual = data.manual || {};
    const referencePhotos = (data.referencePhotos || []).map(({ asset, url, author, license, sourceUrl, licenseUrl }) => {
        const label = asset === "other" ? "其他设施 · 折叠桌" : asset === "water_supply" ? "入户总阀" : data.assets[asset];
        return `<figure class="equipment-reference"><a href="${e(url)}" target="_blank" rel="noopener"><img
          src="${e(url)}" loading="lazy" decoding="async" alt="${e(label)}改装前参考照片"></a>
          <figcaption><strong>${e(label)}</strong><small><a href="${e(sourceUrl)}" target="_blank" rel="noopener">${e(author)}</a>
          · <a href="${e(licenseUrl)}" target="_blank" rel="noopener">${e(license)}</a></small></figcaption></figure>`;
    }).join("");
    return sectionHeading("房间设备台账", "核对设备型号、保修期限及对应的排查手册。") + `<div class="stack"><section class="panel">${title("设备清单", "building", pill(state.room))}${list.length ? table(["设备", "型号 / 规格", "保修截止", "保修状态"], list.map(i => [e(i.label), e(i.model), e(i.warrantyUntil || "—"), pill(i.warrantyStatus, i.warrantyStatus?.includes("在保") ? "green" : "")])) : empty("该房间暂无设备记录。")}</section>
    ${referencePhotos ? `<section class="panel">${title("设备参考原图", "building")}<p class="equipment-reference-note">各房间共用的演示样图。点击图片可放大查看，用于对照换件或加装痕迹。</p><div class="equipment-reference-grid">${referencePhotos}</div></section>` : ""}
    <section class="panel">${title("常见故障排查手册", "book")}${Object.entries(manual).map(([id, m]) => `<details class="manual"><summary><span>${e(data.assets[id] || id)}</span>${e(m.title)}</summary><div>${(m.questions || []).map(q => `<p>${e(q)}</p>`).join("")}<p class="manual-step">${e(m.step)}</p></div></details>`).join("") || empty("尚未录入排查手册。")}</section></div>`;
}
function evidenceRows(order) {
    const ev = order.evidence, equipment = ev?.equipment;
    const entries = [["设备台账", equipment ? [equipment.label, equipment.model, equipment.warrantyStatus].filter(Boolean).join(" · ") : ""], ["排查手册", ev?.manualTitle], ["住户描述", ev?.description || order.description], ["费用依据", ev?.feeBasis], ["派单依据", order.rule]];
    return `<dl class="evidence">${entries.filter(([, v]) => v).map(([label, value]) => `<div><dt>${label}</dt><dd>${e(value)}</dd></div>`).join("")}</dl>`;
}
function orderDownloads(order) {
    const base = `/api/orders/${order.id}/export?format=`;
    return `<a class="secondary" href="${base}md" download>下载工单</a>` +
        (state.identity.role === "manager" ? `<a class="secondary" href="${base}json" download>下载 JSON</a>` : "");
}
function orderCard(order, assets) {
    const titleLine = `<div class="row"><h3><small>#${order.id}</small> ${e(assets[order.asset] || order.asset)}</h3>${status(order.completed ? "completed" : order.status)}</div>`;
    if (state.identity.role === "tenant") {
        return `<article class="record">${titleLine}<p>${e(order.description)}</p><div class="tags">
        ${order.technician ? pill(order.technician) : ""}${order.fee ? pill("费用 · " + order.fee) : ""}
        ${order.incidentId ? pill("事件 #" + order.incidentId, "amber") : ""}</div>
        <div class="record-foot"><small>${e(order.updatedAt)}</small>${orderDownloads(order)}</div></article>`;
    }
    const payer = order.costs.at(-1);
    const pendingFee = order.status === "pending_dispatch" && state.retryFees.get(order.id);
    const changes = [...order.history.map(i => `${i.action === "created" ? "登记" : "升级"} · ${statusLabels[i.status] || i.status} · ${i.rule}`), ...order.costs.map(i => `${stageLabels[i.stage] || i.stage} · ${i.payer} · ${i.evidence}`), ...order.actions.map(i => i.message)];
    return `<article class="record">${titleLine}<p>${e(order.description)}</p>
  <div class="tags">${pill(`${priorityLabels[order.priority]}优先级`)}${pill(order.technician || "管家跟进")}${payer ? pill(`费用 · ${payer.payer}`) : ""}${order.incidentId ? pill(`事件 #${order.incidentId}`, "amber") : ""}</div>
  <details class="record-details"><summary>证据与办理记录</summary>${evidenceRows(order)}<ol class="timeline">${changes.map(i => `<li>${e(i)}</li>`).join("")}</ol>
    <div class="actions">${orderDownloads(order)}</div></details>
  ${pendingFee ? `<p class="result">${e(pendingFee)}</p>` : ""}
  <div class="record-foot"><small>${e(order.updatedAt)}</small><div class="actions">${order.status === "pending_dispatch" ? button(pendingFee ? "确认承担费用并重试" : "重试派单", `data-order="retry" data-id="${order.id}" ${pendingFee ? "data-confirmed" : ""}`, pendingFee ? "confirm-fee" : "secondary") : ""}${order.status !== "closed" ? button("关闭工单", `data-order="close" data-id="${order.id}"`) : ""}</div></div></article>`;
}
function reports(data) {
    const { room, incidents, assets } = data;
    const tenant = state.identity.role === "tenant";
    const incidentPanel = !tenant ? `<section class="panel">${title("管家事件收件箱", "bell", pill("全公寓"))}
      ${incidents.length ? table(["事件", "涉及房间", "管家通报", "时间", "状态"], incidents.map(i => ["#" + i.id, e(i.rooms), e(i.message), e(i.time), i.readAt ? pill("已确认", "green") : button("确认收到", `data-incident="${i.id}"`)])) : empty("暂无楼栋事件通报。")}</section>` : "";
    return sectionHeading(tenant ? "我的报修" : "工单与事件", tenant ? "查看本房工单、故障核验和排查记录。" : "跟进房间工单和楼栋公共事件。") +
      `<div class="stack"><section class="panel">${title("房间工单", "ticket", pill(state.room))}${room.orders.map(o => orderCard(o, assets)).join("") || empty("本房间暂无维修工单。")}</section>
      <section class="panel">${title("故障核验与费用协商", "history", pill(state.room))}${room.responsibilityCases.map(item => caseCard(item, data, tenant ? "resident" : "summary")).join("") || empty("本房间暂无核验记录。")}</section>
      ${incidentPanel}<section class="panel">${title("排查记录", "history")}${room.investigations.length ? table(["编号", "设施", "描述", "结果"], room.investigations.map(i => ["#" + i.id, e(assets[i.asset]), e(i.description), status(i.state)])) : empty("本房间暂无自助排查记录。")}</section></div>`;
}
function jobs(data) {
    const active = data.jobs.filter(order => order.status === "assigned");
    const history = data.jobs.filter(order => order.status !== "assigned");
    const card = (order) => `<article class="record"><div class="row"><h3><small>#${e(order.id)}</small> ${e(order.asset)}</h3>${status(order.status)}</div>
      <div class="tags">${pill(order.roomId)}${pill(priorityLabels[order.priority] + "优先级")}</div><p>${e(order.description)}</p>
      ${order.status === "assigned" ? `<div class="record-foot"><span></span>${button("标记维修完成", `data-complete-order="${e(order.id)}"`, "primary", "check")}</div>` : ""}</article>`;
    return sectionHeading("我的维修工单", "查看分派给您的任务。维修完成后，更新工单状态。") +
      `<div class="stack"><section class="panel">${title("待维修", "toolbox")}${active.map(card).join("") || empty("暂无派给您的维修任务。")}</section>
      ${history.length ? `<section class="panel">${title("历史工单", "history")}${history.map(card).join("")}</section>` : ""}</div>`;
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
    return `<div class="nav-group"><small>${label}</small>${ids.map(id => `<button type="button" data-view="${id}" ${id === state.view ? 'aria-current="page"' : ""}>${icon(pages[id][1])}<span>${id === "reports" && state.identity.role === "tenant" ? "我的报修" : pages[id][0]}</span>${id === "manager" ? `<span class="queue-count" id="queue-badge" ${state.data.managerQueue?.length ? "" : "hidden"}>${state.data.managerQueue?.length || 0}</span>` : ""}</button>`).join("")}</div>`;
}
function render() {
    const data = state.data;
    const { role, name } = state.identity;
    const sessions = document.querySelector("#sessions");
    sessions.hidden = role !== "tenant";
    if (role === "tenant") {
        const sessionScroll = sessions.querySelector(".session-list")?.scrollTop ?? 0;
        sessions.innerHTML = sessionSidebar(data.conversations);
        sessions.querySelector(".session-list").scrollTop = sessionScroll;
    }
    const navigation = document.querySelector("#navigation");
    navigation.innerHTML = role === "tenant" ? navGroup("租户工作台", roles.tenant.pages) :
        role === "manager" ? navGroup("管家工作台", ["manager", "reports"]) + navGroup("运营资料", ["inventory", "cost", "roster"]) :
        navGroup("师傅工作台", ["jobs"]);
    document.querySelector("#room-picker").hidden = role !== "manager";
    if (role === "manager") {
        document.querySelector("#room-icon").innerHTML = icon("building");
        document.querySelector("#rooms").innerHTML = options(Object.fromEntries(data.rooms.map(r => [r.id, r.id])), state.room);
        document.querySelector("#rooms").disabled = Boolean(state.selection);
    }
    document.querySelector("#active-identity").textContent = role === "tenant" ? "租户 · " + state.room : name || "管家";
    document.querySelector("#view-name").textContent = state.view === "reports" && role === "tenant" ? "我的报修" : pages[state.view][0];
    main.dataset.view = state.view;
    main.innerHTML = ({ desk, reports, manager: managerDesk, inventory, cost, roster, jobs })[state.view](data);
    const list = document.querySelector("#messages");
    if (list)
        list.scrollTop = list.scrollHeight;
}
async function request(path, body) {
    const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
    const data = await r.json();
    if (!r.ok) {
        if (r.status === 401 && state.identity) location.reload();
        throw Object.assign(new Error(data.error || "请求失败，请重试。"), { status: r.status });
    }
    return data;
}
async function refresh(room = state.room, conversationId = room === state.room ? state.conversationId : 0, view) {
    const revision = ++state.revision;
    const technician = state.identity.role === "technician";
    const data = await request(technician ? "/api/dashboard" : "/api/dashboard?" + new URLSearchParams({ room, conversation: conversationId }));
    if (revision !== state.revision)
        return;
    if (view) state.view = view;
    const current = new URL(location.href);
    if (technician) {
        current.searchParams.delete("room");
        current.searchParams.delete("conversation");
    } else {
        state.room = room;
        state.conversationId = data.conversationId;
        current.searchParams.set("room", room);
        if (state.identity.role === "tenant") current.searchParams.set("conversation", state.conversationId);
        else current.searchParams.delete("conversation");
    }
    history.replaceState(null, "", current);
    state.data = data;
    for (const id of state.managerDrafts.keys()) {
        if (!data.managerQueue?.some(item => item.id === id)) state.managerDrafts.delete(id);
    }
    if (state.identity.role === "tenant" && !state.engine) {
        const preferred = saved("repair-engine");
        state.engine = ["local", "pi"].includes(preferred) ? preferred : data.defaultEngine || "local";
    }
    render();
}

function selectWorkspace({ room = state.room, conversationId = room === state.room ? state.conversationId : 0, view } = {}) {
    if (state.selection) return state.selection;
    main.inert = true;
    main.setAttribute("aria-busy", "true");
    const rooms = document.querySelector("#rooms");
    rooms.disabled = true;
    const select = async () => {
        try {
            const selected = conversationId === null ? (await request("/api/conversations", { roomId: room })).id : conversationId;
            await refresh(room, selected, view);
            if (view === "desk") document.querySelector(".session-item[aria-current]")?.scrollIntoView({ block: "nearest" });
            if (view) window.scrollTo(0, 0);
        } catch (error) {
            render();
            toast(error.message);
        }
    };
    state.selection = select().finally(() => {
        state.selection = null;
        main.inert = false;
        main.removeAttribute("aria-busy");
        rooms.disabled = false;
        document.querySelector("#chat-text")?.focus({ preventScroll: true });
    });
    return state.selection;
}

// Keep existing forms mounted when another resident adds a case to the global queue.
let queueRefresh;
async function refreshManagerQueue() {
    if (!state.data || state.selection || state.view !== "manager" || document.hidden) return;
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
const action = (fields, roomId = state.room) => request("/api/action", {
    conversationId: roomId === state.room ? state.conversationId : 0, ...fields, roomId,
});
function resultText(result) {
    const item = result.assessment;
    if (!result.workOrder && item) {
        const status = caseStages[item.stage] || item.stage;
        return `故障核验 #${item.id} · ${status} · 故障置信度 ${item.confidence}。${result.basis || item.basis || ""}`;
    }
    if (result.action === "fee_confirmation_required")
        return `需要租客二次确认。${result.fee?.basis || result.basis || "根据当前证据，费用暂由租客承担。"} 是否同意承担本次费用并登记工单？`;
    const order = result.workOrder;
    const label = { duplicate: "已找到已有工单", closed: "工单已关闭", reviewed: "费用归属已复核", acknowledged: "已确认收到通报", assigned: "已派单", unavailable: "当前状态无法执行该操作", unchanged: "记录未变更", invalid_input: "请核对输入" }[result.action];
    const dispatch = statusLabels[order?.status || result.status];
    return [order ? `工单 #${order.id}` : label, dispatch, result.basis || order?.rule, result.fee && `费用归属：${result.fee.payer}。${result.fee.basis}`, result.housekeeperNotified && `管家已收到事件 #${result.incidentId} 通报`].filter(Boolean).join(" · ") || "操作已完成。";
}
document.addEventListener("input", event => {
    if (event.target.id === "chat-text")
        state.drafts.set(chatKey(), event.target.value);
    const managerForm = event.target.closest(".manager-form");
    if (managerForm) state.managerDrafts.set(Number(managerForm.dataset.caseId), Object.fromEntries(new FormData(managerForm)));
});
document.addEventListener("change", async (event) => {
    if (event.target.name === "role" && event.target.form?.id === "login-form") {
        updateLoginFields(event.target.form);
    }
    if (event.target.id === "rooms") {
        await selectWorkspace({ room: event.target.value, conversationId: 0 });
    }
    if (event.target.id === "conversation") {
        await selectWorkspace({ conversationId: Number(event.target.value) });
    }
    if (event.target.id === "engine") {
        state.engine = event.target.value;
        save("repair-engine", state.engine);
    }
    if (event.target.id === "chat-images") addImages(Array.from(event.target.files));
});
document.addEventListener("paste", event => {
    const clipboard = event.clipboardData;
    if (event.target.id !== "chat-text" || !clipboard?.files.length) return;
    const images = Array.from(clipboard.files).filter(file => file.type.startsWith("image/"));
    if (!images.length) return;
    if (!clipboard.getData("text/plain")) {
        event.preventDefault();
        addImages(images);
    }
});
document.addEventListener("click", async (event) => {
    const b = event.target.closest("button");
    if (!b)
        return;
    const d = b.dataset;
    try {
        if ("logout" in d) {
            b.disabled = true;
            await request("/api/logout", {});
            location.replace(location.pathname);
        }
        else if (d.view) {
            if (!roles[state.identity.role].pages.includes(d.view)) return;
            if (state.view === "manager" && d.view === "manager") {
                await refreshManagerQueue();
                return;
            }
            await selectWorkspace({ view: d.view });
        }
        else if ("newConversation" in d)
            await selectWorkspace({ conversationId: null, view: "desk" });
        else if ("session" in d)
            await selectWorkspace({ conversationId: Number(d.session), view: "desk" });
        else if (d.completeOrder) {
            b.disabled = true;
            const result = await request("/api/action", { type: "complete_order", id: Number(d.completeOrder) });
            await refresh();
            toast(result.action === "completed" ? "已记录维修完成。" : "当前工单已经结束。");
        }
        else if ("addImages" in d)
            document.querySelector("#chat-images")?.click();
        else if ("removeImage" in d) {
            const images = state.imageDrafts.get(chatKey()) || [];
            const [removed] = images.splice(Number(d.removeImage), 1);
            if (removed) URL.revokeObjectURL(removed.url);
            if (!images.length) state.imageDrafts.delete(chatKey());
            render();
            document.querySelector("#chat-text")?.focus();
        }
        else if ("print" in d)
            window.print();
        else if (d.chatSample) {
            const input = document.querySelector("#chat-text");
            input.value = samples[d.chatSample].text;
            state.drafts.set(chatKey(), input.value);
            input.focus();
        }
        else if (d.order || d.incident) {
            b.disabled = true;
            const room = state.room;
            const input = d.order ? { type: "manage", id: Number(d.id), action: d.order } :
                { type: "acknowledge", id: Number(d.incident) };
            if (d.order === "retry" && "confirmed" in d)
                input.feeConfirmed = true;
            const result = await action(input, room);
            if (d.order && result.action === "fee_confirmation_required") {
                state.retryFees.set(Number(d.id), result.fee?.basis || result.basis || "费用归属已调整为租客承担，请二次确认。");
            }
            else if (d.order) {
                state.retryFees.delete(Number(d.id));
            }
            if (!state.selection && state.room === room)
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
    if (form.id === "login-form") {
        const submit = event.submitter;
        const error = document.querySelector("#login-error");
        submit.disabled = true;
        error.textContent = "";
        try {
            const { identity } = await request("/api/login", fields);
            await enterWorkspace(identity);
        } catch (failure) {
            error.textContent = failure.message;
        } finally {
            submit.disabled = false;
        }
        return;
    }
    if (form.id === "chat") {
        const message = fields.text?.trim() || "";
        const conversationId = state.conversationId, key = chatKey();
        const attachments = state.imageDrafts.get(key) || [];
        if (state.busy.has(key) || state.selection) return;
        if (!message && !attachments.length) {
            toast("请填写报修说明或添加图片。");
            return;
        }
        const engine = state.engine;
        state.busy.set(key, { role: "user", content: message, images: attachments, lastMessageId: state.data.room.messages.at(-1)?.id });
        state.drafts.delete(key);
        state.imageDrafts.delete(key);
        render();
        try {
            const images = await Promise.all(attachments.map(encodeImage));
            await request("/api/chat", { roomId: room, conversationId, text: message, engine, images });
            for (const { url } of attachments) URL.revokeObjectURL(url);
        }
        catch (error) {
            state.drafts.set(key, message);
            if (attachments.length) state.imageDrafts.set(key, attachments);
            toast(error.message);
        }
        finally {
            state.busy.delete(key);
            if (state.selection) await state.selection;
            if (chatKey() === key) {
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
            const { caseAction, caseRoom, caseId, round, conversationId } = form.dataset;
            const payload = { ...fields, type: caseAction, caseId: Number(caseId), conversationId: Number(conversationId) };
            if (caseAction === "answer_responsibility") payload.round = Number(round);
            if (form.getAttribute("aria-busy") === "true") return;
            form.setAttribute("aria-busy", "true");
            const controls = [...form.elements];
            controls.forEach(control => { control.disabled = true; });
            try {
                const result = await action(payload, caseRoom);
                if (!state.selection && state.room === room) await refresh(room);
                toast(caseRoom + " · " + resultText(result));
            } finally {
                form.removeAttribute("aria-busy");
                controls.forEach(control => { control.disabled = false; });
            }
        }
        if (form.id === "cost-form") {
            event.submitter.disabled = true;
            const result = await action({ ...fields, type: "review_cost", id: Number(fields.id) }, room);
            if (!state.selection && state.room === room)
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
function updateLoginFields(form) {
    const role = form.elements.role.value;
    for (const [selector, visible] of [["#login-room-field", role === "tenant"], ["#login-tech-field", role === "technician"]]) {
        const field = form.querySelector(selector);
        field.hidden = !visible;
        const input = field.querySelector("select");
        input.disabled = !visible;
        input.required = visible;
    }
}

function showLogin(data) {
    login.innerHTML = `<div class="login-card"><div class="login-header"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>
        <div><p>栖居公寓</p><h1>进入报修工作台</h1></div></div>
        <form id="login-form"><fieldset><legend>选择身份</legend><div class="role-options">
        ${Object.entries(roles).map(([key, role]) => `<label class="role-option"><input type="radio" name="role" value="${key}" ${key === "tenant" ? "checked" : ""}>
          <span class="role-icon">${icon(role.icon)}</span><span class="role-description"><strong>${role.label}</strong><small>${role.description}</small></span></label>`).join("")}</div></fieldset>
        <label id="login-room-field" class="login-choice">房间<select name="roomId" required><option value="">请选择您的房间</option>${options(Object.fromEntries(data.rooms.map(id => [id, id])))}</select></label>
        <label id="login-tech-field" class="login-choice" hidden>姓名<select name="technician" disabled><option value="">请选择您的姓名</option>${options(Object.fromEntries(data.technicians.map(name => [name, name])))}</select></label>
        <p id="login-error" class="login-error" role="alert"></p>
        <button class="primary login-enter">进入工作台 ${icon("arrow")}</button><p class="login-note">演示环境，直接选择身份即可进入。</p></form></div>`;
}

async function enterWorkspace(identity) {
    state.identity = identity;
    state.view = roles[identity.role].start;
    if (identity.role === "tenant" && state.room !== identity.roomId) {
        state.room = identity.roomId;
        state.conversationId = 0;
    }
    if (identity.role === "manager") state.conversationId = 0;
    try {
        await refresh();
    } catch (error) {
        if (error.status === 404 && (state.conversationId !== 0 || identity.role === "manager")) {
            if (identity.role === "manager") state.room = "A-301";
            state.conversationId = 0;
            await refresh();
        } else {
            throw error;
        }
    }
    login.hidden = true;
    workspace.hidden = false;
}

async function boot() {
    try {
        const data = await request("/api/session");
        if (data.identity) await enterWorkspace(data.identity);
        else showLogin(data);
    } catch (error) {
        login.innerHTML = `${empty(error.message)}${button("重新加载", 'id="retry-load"')}`;
        document.querySelector("#retry-load").onclick = boot;
    }
}
boot();
