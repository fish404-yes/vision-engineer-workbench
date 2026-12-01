"use strict";
const $ = (s) => document.querySelector(s);
const statuses = ["待排查", "处理中", "待验证", "已解决", "暂缓"];
const outcomes = ["正常", "异常", "待复核", "不适用"];
const navItems = [
  ["home", "机台总览", "grid"],
  ["projects", "项目与工位", "folder"],
  ["diagnose", "故障快速排查", "scan"],
  ["tickets", "故障工单", "list"],
  ["legacy", "工位工作台", "pc"],
  ["export", "工程进度导出", "flow"],
  ["search", "历史检索", "scan"],
  ["backup", "项目备份", "layers"],
  ["project-close", "项目结项", "check"],
];
const paths = {
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  folder: "M3 7V5h6l2 2h10v12H3z",
  scan: "M3 9V4h5 M16 4h5v5 M21 15v5h-5 M8 20H3v-5 M8 12h8 M12 8v8",
  list: "M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h5",
  pc: "M3 4h18v13H3z M12 17v4 M7 21h10",
  clock: "M12 3a9 9 0 1 0 .1 0 M12 7v6l4 2",
  pulse: "M2 12h5l3-7 4 14 3-7h5",
  verify: "M12 2l8 4v6c0 5-5 8-8 10-4-2-8-5-8-10V6z M8 12l3 3 5-6",
  check: "M12 3a9 9 0 1 0 .1 0 M7 12l3 3 7-7",
  arrow: "M4 12h15 M14 6l6 6-6 6",
  plus: "M12 4v16 M4 12h16",
  layers: "M12 3l10 5-10 5L2 8z M3 13l9 5 9-5 M4 17l8 4 8-4",
  camera: "M3 7h5l2-3h5l2 3h4v13H3z M12 10a3.5 3.5 0 1 0 .1 0",
  aperture: "M12 3a9 9 0 1 0 .1 0 M8 8h7l3 6-5 4-6-3z",
  axis: "M5 4v15h15 M3 7l2-3 3 3 M17 16l3 3-3 2",
  flow: "M3 3h7v6H3z M14 15h7v6h-7z M7 9v9h7",
  calendar: "M3 6h18v15H3z M3 10h18 M7 3v5 M17 3v5",
};
const icon = (k) =>
  `<canvas aria-hidden="true" class="icon" data-icon="${k}" width="48" height="48"></canvas>`;
function draw() {
  document.querySelectorAll("canvas[data-icon]").forEach((c) => {
    const ctx = c.getContext("2d");
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, 24, 24);
    ctx.strokeStyle = getComputedStyle(c).color;
    ctx.lineWidth = 1.7;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke(new Path2D(paths[c.dataset.icon] || paths.scan));
  });
}
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (s) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        s
      ],
  );
const id = () => crypto.randomUUID(),
  stamp = () => new Date().toISOString();
const localTime = () => {
  let d = new Date();
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const today = () => localTime().slice(0, 10);
const fullDate = () =>
  new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date());
const btn = (a, t, style = "btn", key = "") =>
  `<button type="button" class="${style}" data-a="${a}" data-key="${esc(key)}">${t}</button>`;
const badge = (s) =>
  `<span class="badge s${statuses.indexOf(s)}">${esc(s)}</span>`;
const title = (name, sub, action = "") =>
  `<div class="head"><div><h1>${name}</h1><p>${esc(sub)}</p></div>${action}</div>`;
const panel = (name, body, action = "") =>
  `<section class="card"><div class="panelhead"><h2>${name}</h2>${action}</div>${body}</section>`;
const empty = (i, msg, note = "") =>
  `<div class="empty"><span class="tile">${icon(i)}</span><strong>${msg}</strong><small>${note}</small></div>`;
const detail = (labels, obj) =>
  `<dl class="details">${labels.map(([k, l]) => `<div><dt>${l}</dt><dd>${esc(obj[k] || "—")}</dd></div>`).join("")}</dl>`;
let db,
  revision,
  rules,
  projectId = "",
  stationId = "",
  filter = "",
  search = "",
  symptom = "capture",
  mode = "focus",
  index = 0,
  busy = false,
  dirty = false,
  timer,
  editing = null,
  afterContext = null;
let route = location.hash.slice(1) || "home";
const get = (table, key) => db[table].find((x) => x.id === key);
const scoped = (table) => db[table].filter((x) => x.stationId === stationId);
const stations = () => db.stations.filter((x) => x.projectId === projectId);
const ticketId = () => route.split("/")[1];
const ticket = () => get("tickets", ticketId());
const code = (t) => "WO-" + String(t.number).padStart(4, "0");
const newTicket = () => ({
  id: id(),
  number: db.tickets.reduce((max, t) => Math.max(max, t.number), 0) + 1,
  stationId,
  time: localTime(),
  status: "待排查",
  updated: stamp(),
});
const projectFields = [
  ["name", "项目名称"],
  ["customer", "客户"],
  ["equipment", "设备"],
  ["line", "产线"],
  ["projectCode", "项目编号"],
  ["location", "项目地点（非敏感）"],
  ["startDate", "项目开始日期"],
  ["deadline", "预计交付日期"],
  ["notes", "项目备注"],
  ["publicLabel", "对外项目代号（可选）"],
  ["publicCustomer", "对外客户代号（可选）"],
];
const stationFields = [
  ["name", "工位名称"],
  ["camera", "相机"],
  ["lens", "镜头"],
  ["light", "光源"],
  ["plc", "PLC"],
  ["robot", "机械手"],
  ["software", "视觉软件及版本"],
];
const ticketFields = [
  ["title", "故障现象"],
  ["time", "发生时间"],
  ["impact", "现场影响"],
  ["cause", "确认原因"],
  ["process", "手工排查记录"],
  ["solution", "解决方案"],
  ["verification", "验证结果"],
];
function toast(s) {
  clearTimeout(timer);
  $("#toast").textContent = s;
  timer = setTimeout(() => ($("#toast").textContent = ""), 4500);
}
function remember() {
  try {
    localStorage.setItem("ve.context", JSON.stringify([projectId, stationId]));
  } catch {}
}
function normalize() {
  if (!get("projects", projectId)) projectId = db.projects[0]?.id || "";
  if (!stations().some((s) => s.id === stationId))
    stationId = stations()[0]?.id || "";
  remember();
}
async function load() {
  const snapshot = await Cloud.load();
  db = MachineData.normalize(snapshot.data);
  revision = snapshot.revision;
  normalize();
}
async function save(change) {
  if (busy) throw Error("正在保存，请稍候。");
  busy = true;
  $("#app").inert = true;
  $("#editor").inert = true;
  $("#machine-editor").inert = true;
  try {
    const next = structuredClone(db);
    await change(next);
    revision = await Cloud.save(revision, next);
    db = next;
    dirty = false;
    toast("云端已确认保存");
  } finally {
    busy = false;
    $("#app").inert = false;
    $("#editor").inert = false;
    $("#machine-editor").inert = false;
  }
}
function go(where) {
  if (busy) return;
  if (dirty && !confirm("放弃尚未保存的输入？")) return;
  dirty = false;
  history.pushState(null, "", "#" + where);
  enter(where);
}
function enter(where) {
  route = where;
  const [view, , day] = where.split("/");
  const hasHistoryDate = view === "machine" && MachineData.validDate(day || "");
  if (hasHistoryDate) machineUI.focusDate(day);
  const t = ["ticket","steps"].includes(where.split("/")[0]) ? ticket() : null;
  if (t) {
    stationId = t.stationId;
    projectId = get("stations", stationId).projectId;
    index = t.cursor || 0;
    remember();
  }
  render();
  if (hasHistoryDate) $("#machine-history-filter")?.scrollIntoView();
  else window.scrollTo(0, 0);
}
function selectBox(label, items, value, type) {
  return `<label class="switch">${icon(type === "project" ? "folder" : "layers")} ${label}<select aria-label="当前${label}" data-switch="${type}">${!items.length ? `<option value="">请选择</option>` : ""}${items.map((x) => `<option value="${esc(x.id)}" ${x.id === value ? "selected" : ""}>${esc(x.name)}</option>`).join("")}<option value="+">＋ 新建${label}</option></select></label>`;
}
function render() {
  const part = route.split("/")[0];
  const active =
    part === "ticket" ? "tickets" : part === "steps" ? "diagnose" : ["machine","closing","handoff"].includes(part) ? "home" : part === "week" ? "export" : part;
  let content;
  if (part === "projects") content = projects();
  else if (part === "tickets") content = tickets();
  else if (part === "diagnose") content = diagnose();
  else if (part === "ticket" && ticket()) content = showTicket(ticket());
  else if (part === "steps" && ticket()?.path) content = steps(ticket());
  else if (part === "legacy") content = home();
  else if (part === "machine") content = machineUI.detail(route.split("/")[1]);
  else if (part === "export") content = machineUI.exportView();
  else if (part === "closing") content = machineUI.closingView();
  else if (part === "week") content = machineUI.weekView();
  else if (part === "search") content = machineUI.searchView();
  else if (part === "backup") content = machineUI.backupView();
  else if (part === "project-close") content = machineUI.projectCloseView();
  else if (part === "handoff") content = machineUI.handoffView(route.split("/")[1]);
  else content = machineUI.overview();
  $("#app").innerHTML =
    `<aside><div class="brand"><span class="logo">${icon("scan")}</span><div><strong>视觉工作台</strong><small>VISION WORKBENCH</small></div></div>${navItems.map(([k, n, i], j) => (j === 0 ? '<div class="group">工作空间</div>' : k === "diagnose" ? '<div class="group">现场调试</div>' : "") + btn("nav", icon(i) + n, "nav " + (k === active ? "active" : ""), k)).join("")}<a class="nav" href="report-center.html">现场记录与旧日报</a><div class="sidefoot">${icon("pc")}<div>云端工作台<small>Vision Workbench · V1.6</small></div></div></aside><div class="main"><header>${["home","machine","export","closing","week","search","backup","project-close","handoff"].includes(part) ? "" : selectBox("项目", db.projects, projectId, "project") + selectBox("工位", stations(), stationId, "station")}<span class="indicator"><i class="dot"></i>云端工作区</span>${btn("reload", "刷新", "plain smallbtn")}${btn("logout", "退出", "plain smallbtn")}</header><main>${content}</main></div>`;
  draw();
}
function ticketRows(rows) {
  return `<div class="tablewrap"><table><thead><tr><th>工单 / 故障现象</th><th>发生时间</th><th>状态</th></tr></thead><tbody>${rows.map((t) => `<tr><td><small class="sub">${code(t)}</small><br>${btn("view", esc(t.title), "link", t.id)}</td><td>${esc(t.time.replace("T", " "))}</td><td>${badge(t.status)}</td></tr>`).join("")}</tbody></table></div>${rows.length ? "" : empty("list", "暂无符合条件的工单", stationId ? "本工位的现场记录将在这里显示" : "建立项目与工位后即可记录现场故障")}`;
}
function sorted() {
  return scoped("tickets").sort((a, b) => b.updated.localeCompare(a.updated));
}
function home() {
  const ts = sorted(),
    tasks = scoped("tasks").filter(
      (x) => x.date === today() || (!x.done && x.date < today()),
    );
  return (
    title(
      "工作总览",
      fullDate(),
      btn("newTicket", icon("plus") + "新建工单", "btn primary"),
    ) +
    `<section class="hero"><img src="assets/camera.png" alt=""><div><h2>故障快速排查</h2><p>从触发信号到 PLC 流程，按现场现象逐项核查，检查结果直接归入工单。</p>${btn("nav", "开始排查 " + icon("arrow"), "btn", "diagnose")}</div></section><div class="metrics">${statuses
      .slice(0, 4)
      .map((s, i) =>
        btn(
          "filter",
          `<span class="row"><span class="tile s${i}">${icon(["clock", "pulse", "verify", "check"][i])}</span>${s}</span><span class="row spread"><b>${ts.filter((t) => t.status === s).length}</b><span class="arrow">↗</span></span>`,
          "metric",
          s,
        ),
      )
      .join(
        "",
      )}</div><div class="columns">${panel("最近故障记录", ticketRows(ts.slice(0, 5)), btn("filter", "全部工单 →", "plain"))}${panel("今日调试任务", tasks.length ? tasks.map((t) => `<label class="task"><input type="checkbox" data-task="${t.id}" ${t.done ? "checked" : ""}><span class="${t.done ? "done" : ""}">${esc(t.title)}${t.date < today() ? " · 结转" : ""}</span></label>`).join("") : empty("calendar", "今日暂无任务", "可添加待办并勾选完成"), btn("newTask", "＋ 添加", "plain"))}</div>`
  );
}
function projects() {
  const p = get("projects", projectId);
  return (
    title(
      "项目与工位",
      "维护客户、产线与工位硬件配置",
      btn("newProject", "＋ 新建项目", "btn primary"),
    ) +
    (!p
      ? panel(
          "项目档案",
          empty(
            "folder",
            "尚未建立项目",
            btn("newProject", "建立首个项目", "plain"),
          ),
        )
      : `<div class="stack">${panel(esc(p.name), `<div class="pad">${detail(projectFields.slice(1), p)}</div>`, btn("editProject", "编辑项目", "btn smallbtn"))}${panel(
          "工位档案",
          `<div class="grid pad">${
            stations()
              .map(
                (s) =>
                  `<div class="station ${s.id === stationId ? "on" : ""}"><div class="row spread"><h3>${esc(s.name)}</h3>${btn("editStation", "编辑", "plain", s.id)}</div>${detail(stationFields.slice(1), s)}</div>`,
              )
              .join("") || "尚未添加工位"
          }</div>`,
          btn("newStation", "＋ 添加工位", "btn smallbtn"),
        )}</div>`)
  );
}
function tickets() {
  const rows = sorted().filter(
    (t) =>
      (!filter || t.status === filter) &&
      (!search ||
        [t.title, code(t), t.cause, t.solution]
          .join(" ")
          .toLowerCase()
          .includes(search.toLowerCase())),
  );
  return (
    title(
      "故障工单",
      get("stations", stationId)?.name || "当前工位的故障记录",
      btn("newTicket", "＋ 新建工单", "btn primary"),
    ) +
    `<div class="toolbar"><input id="search" placeholder="搜索工单编号、现象或原因" aria-label="搜索工单" value="${esc(search)}"><select id="filter" aria-label="工单状态"><option value="">全部状态</option>${statuses.map((s) => `<option ${s === filter ? "selected" : ""}>${s}</option>`).join("")}</select></div>` +
    panel(`工单列表 · ${rows.length}`, ticketRows(rows))
  );
}
function pathFor() {
  const profile = rules.symptoms.find((s) => s.id === symptom);
  return rules.layers.flatMap((l) =>
    l.steps
      .filter(
        (s) =>
          mode === "all" ||
          !profile.focus.length ||
          profile.focus.includes(s.id),
      )
      .map((s) => ({ ...s, layer: l.name })),
  );
}
let attach = "";
function diagnose() {
  const path = pathFor();
  const active = scoped("tickets").filter(
    (t) => t.path && t.status !== "已解决",
  );
  return (
    title(
      "故障快速排查",
      attach ? "为现有工单添加规则排查" : "选择现场现象，按规则核查并保存证据",
    ) +
    `<div class="columns"><div class="stack">${panel("选择故障现象", `<div class="grid pad">${rules.symptoms.map((s) => `<label class="choice"><span class="tile">${icon(s.icon)}</span><span><b>${s.name}</b><small>${s.description}</small></span><input type="radio" name="symptom" value="${s.id}" ${s.id === symptom ? "checked" : ""}></label>`).join("")}</div>`)}${active.length ? panel("已有排查记录", `<div class="pad actionlist">${active.map((t) => btn("resume", esc(code(t) + " · " + t.title) + " →", "btn", t.id)).join("")}</div>`) : ""}</div>${panel("排查路径", `<div class="pad stack"><label><input type="checkbox" id="allSteps" ${mode === "all" ? "checked" : ""}> 使用完整 31 项检查</label>${rules.layers.map((l) => `<div class="row spread"><span>${l.name}</span><span class="pill">${path.filter((s) => s.layer === l.name).length} 项</span></div>`).join("")}${btn("start", `开始逐项排查 · ${path.length} 项`, "btn primary")}</div>`)}</div>`
  );
}
function showTicket(t) {
  const results = (t.path || []).filter((s) => t.results?.[s.id]);
  const task = get("machineTasks", t.machineTaskId);
  const linkedTask = task ? '<section class="card pad stack"><strong>关联调试任务 · ' + esc(task.title) + '</strong>' +
    '<div class="buttons">' + btn("nav","查看机台","btn","machine/" + task.machineId) +
    (t.status === "已解决" && t.verification?.trim() && !task.archivedAt
      ? '<button type="button" class="btn primary" data-m="progress" data-id="' + esc(task.id) + '">填写验证后进度</button>' : "") +
    '</div></section>' : "";
  return (
    btn("nav", "← 返回工单", "crumb plain", "tickets") +
    title(
      esc(t.title),
      code(t) + " · " + get("stations", t.stationId).name,
      btn("editTicket", "编辑工单", "btn primary"),
    ) +
    `<div class="stack">${linkedTask}${panel("故障处理记录", `<div class="pad">${detail(ticketFields.slice(1), t)}</div>`, badge(t.status))}${panel(
      "规则排查记录",
      `<div class="pad">${
        t.path
          ? `<p>${esc(t.profile)} · 规则 ${esc(t.ruleVersion)} · 已记录 ${results.length} / ${t.path.length} 项，异常 ${results.filter((s) => t.results[s.id].outcome === "异常").length} 项</p>${results
              .map((s) => {
                let r = t.results[s.id];
                return `<div class="record"><b>${esc(s.layer)} / ${esc(s.title)}</b>　${esc(r.outcome)}<small>${esc(r.note || "无补充说明")} · ${esc(new Date(r.at).toLocaleString("zh-CN"))}</small></div>`;
              })
              .join("")}`
          : "尚未开始规则排查"
      }</div>`,
      btn(
        t.path ? "resume" : "attach",
        t.path ? "打开排查" : "开始排查",
        "btn smallbtn",
        t.id,
      ),
    )}</div>`
  );
}
function steps(t) {
  index = Math.min(Math.max(index, 0), t.path.length - 1);
  const s = t.path[index],
    r = t.results[s.id] || {};
  let prev = "";
  const guide = (k, name, cl = "") =>
    `<div class="guide ${cl}"><b>${name}</b><p>${esc(s[k])}</p></div>`;
  return (
    btn("view", "← 查看工单汇总", "plain crumb", t.id) +
    title(
      "逐项排查",
      code(t) + " · " + t.title,
      `<span class="pill">${Object.keys(t.results).length} / ${t.path.length} 已记录</span>`,
    ) +
    `<div class="stepgrid"><div class="card steplist">${t.path
      .map((v, i) => {
        const label =
          v.layer !== prev
            ? `<div class="stagegroup">${esc(v.layer)}</div>`
            : "";
        prev = v.layer;
        return (
          label +
          btn(
            "step",
            `${t.results[v.id] ? "✓" : "○"}　${esc(v.title)}`,
            "stage " + (i === index ? "current" : ""),
            i,
          )
        );
      })
      .join(
        "",
      )}</div>${panel(`${index + 1}. ${esc(s.title)}`, `<form id="stepForm" class="pad stack">${guide("method", "检查方法")}<div class="grid">${guide("normal", "正常表现", "ok")}${guide("abnormal", "异常表现", "bad")}</div>${guide("cause", "可能原因")}${guide("next", "下一步建议")}<div class="checks">${outcomes.map((o) => `<label><input type="radio" required name="outcome" value="${o}" ${o === r.outcome ? "checked" : ""}>${o}</label>`).join("")}</div><label class="field">现场检查说明<textarea name="note" placeholder="记录帧号、信号、观察结果或待复核原因">${esc(r.note)}</textarea></label><div class="notice" role="alert"></div><div class="buttons"><button class="btn" value="exit">保存并返回工单</button><button class="btn primary" value="next">${index + 1 === t.path.length ? "保存并查看汇总" : "保存并下一项"}</button></div></form>`)}</div>`
  );
}
function field(k, label, obj) {
  const value = esc(obj[k] || "");
  if (k === "machineTaskId") {
    const linkedProject = get("stations", obj.stationId)?.projectId || projectId;
    const linkedTasks = db.machineTasks.filter(task => task.projectId === linkedProject &&
      (!task.archivedAt || task.id === obj.machineTaskId) &&
      (!task.stationId || task.stationId === obj.stationId || task.id === obj.machineTaskId));
    return '<label class="field">关联机台任务<select name="machineTaskId"><option value="">不关联</option>' +
      linkedTasks.map(task => '<option value="' + esc(task.id) + '"' + (obj.machineTaskId === task.id ? " selected" : "") + '>' +
        esc(get("machines",task.machineId)?.code + " · " + task.title) + '</option>').join("") + '</select></label>';
  }
  const multi = [
    "notes",
    "title",
    "impact",
    "cause",
    "process",
    "solution",
    "verification",
  ].includes(k);
  return `<label class="field ${multi ? "wide" : ""}">${label}${["name", "title", "time"].includes(k) ? " *" : ""}${k === "status" ? `<select name="status">${statuses.map((s) => `<option ${obj.status === s ? "selected" : ""}>${s}</option>`).join("")}</select>` : multi ? `<textarea name="${k}" ${k === "title" ? "required" : ""}>${value}</textarea>` : `<input name="${k}" value="${value}" type="${k === "time" ? "datetime-local" : ["startDate","deadline"].includes(k) ? "date" : "text"}" ${["name", "time"].includes(k) ? "required" : ""}>`}</label>`;
}
function form(name, fields, obj, onSave) {
  const d = $("#editor");
  editing = onSave;
  dirty = false;
  d.innerHTML = `<form><div class="panelhead"><h2>${name}</h2>${btn("close", "×", "close")}</div><div class="pad">${afterContext && !stationId ? '<p class="muted">先建立项目与工位，保存后将继续刚才的操作。</p>' : ""}<div class="grid">${fields.map(([k, l]) => field(k, l, obj)).join("")}</div><div class="notice" role="alert"></div><div class="buttons">${btn("close", "取消")}<button class="btn primary">保存</button></div></div></form>`;
  if (!d.open) d.showModal();
}
function closeDialog(force = false) {
  if (busy || (!force && dirty && !confirm("放弃尚未保存的输入？")))
    return false;
  dirty = false;
  $("#editor").close();
  editing = null;
  return true;
}
function recordForm(table, obj, fields, name, after, extra) {
  form(name, fields, obj, async (values) => {
    const row = { ...obj, ...values, updated: stamp() };
    if (table === "tickets") {
      if (row.machineTaskId && row.status === "已解决" && !row.verification?.trim()) {
        throw Error("请先记录验证结果，再由你确认工单已解决。");
      }
      if (row.status === "已解决") row.resolvedDate = obj.resolvedDate || today();
      else delete row.resolvedDate;
    }
    await save((next) => {
      const i = next[table].findIndex((r) => r.id === obj.id);
      if (i < 0) next[table].push(row);
      else next[table][i] = row;
      if (extra) extra(next, row);
    });
    closeDialog(true);
    after?.(row);
    render();
  });
}
function ensure(action) {
  if (stationId) return action();
  afterContext = action;
  if (!projectId) return projectForm();
  stationForm();
}
function resumeContext() {
  const cb = afterContext;
  afterContext = null;
  if (cb) ensure(cb);
}
function projectForm(edit = false) {
  const obj = edit ? get("projects", projectId) : { id: id() };
  const first = id();
  recordForm(
    "projects",
    obj,
    edit ? projectFields : [...projectFields, ["first", "首个工位名称"]],
    edit ? "编辑项目" : "新建项目",
    (r) => {
      projectId = r.id;
      normalize();
      resumeContext();
    },
    (d, r) => {
      if (!edit && r.first)
        d.stations.push({ id: first, projectId: r.id, name: r.first });
      delete r.first;
    },
  );
}
function stationForm(key) {
  const obj = get("stations", key) || { id: id(), projectId };
  recordForm(
    "stations",
    obj,
    stationFields,
    key ? "编辑工位" : "新建工位",
    (r) => {
      stationId = r.id;
      remember();
      resumeContext();
    },
  );
}
function ticketForm(old) {
  recordForm(
    "tickets",
    old || newTicket(),
    [
      ticketFields[0],
      ticketFields[1],
      ["status", "工单状态"],
      ...ticketFields.slice(2),
      ["machineTaskId", "关联机台任务"],
    ],
    old ? "编辑工单" : "新建工单",
    (r) => go("ticket/" + r.id),
  );
}
async function run(action, key) {
  switch (action) {
    case "nav":
      attach = "";
      return go(key);
    case "logout": {
      const message = machineUI.hasDrafts() ? "退出登录将清除此账号在此设备的未同步进度草稿。确定退出？" : "还有未同步的输入，确定退出？";
      if ((dirty || machineUI.hasDrafts()) && !confirm(message)) return;
      await Cloud.logout();
      return;
    }
    case "reload":
      if (dirty && !confirm("重新读取云端数据并放弃未保存输入？")) return;
      await load();
      dirty = false;
      render();
      return toast("已读取最新数据");
    case "filter":
      filter = key;
      search = "";
      return go("tickets");
    case "view":
      return go("ticket/" + key);
    case "resume":
      return go("steps/" + key);
    case "attach":
      attach = key;
      return go("diagnose");
    case "step":
      if (dirty && !confirm("放弃本项尚未保存的结果？")) return;
      index = Number(key);
      dirty = false;
      return render();
    case "close":
      if (closeDialog()) afterContext = null;
      return;
    case "newProject":
      return projectForm();
    case "editProject":
      return projectForm(true);
    case "newStation":
      if (!projectId) {
        afterContext = () => {};
        return projectForm();
      }
      return stationForm();
    case "editStation":
      return stationForm(key);
    case "newTicket":
      return ensure(() => ticketForm());
    case "editTicket":
      return ticketForm(ticket());
    case "newTask":
      return ensure(() =>
        recordForm(
          "tasks",
          { id: id(), stationId, date: today(), done: false },
          [["title", "任务内容"]],
          "添加今日任务",
        ),
      );
    case "start":
      return ensure(() => {
        const old = get("tickets", attach);
        const profile = rules.symptoms.find((s) => s.id === symptom);
        const obj = old || { ...newTicket(), title: profile.name };
        const path = pathFor();
        form(
          "开始现场排查",
          [
            ["title", "故障现象"],
            ["time", "发生时间"],
            ["impact", "现场影响"],
            ["machineTaskId", "关联机台任务"],
          ],
          obj,
          async (v) => {
            const row = {
              ...obj,
              ...v,
              profile: profile.name,
              ruleVersion: rules.version,
              path,
              results: {},
              cursor: 0,
              status: old?.status === "已解决" ? old.status : "处理中",
              updated: stamp(),
            };
            await save((next) => {
              if (old)
                next.tickets[next.tickets.findIndex((t) => t.id === old.id)] =
                  row;
              else next.tickets.push(row);
            });
            closeDialog(true);
            attach = "";
            go("steps/" + row.id);
          },
        );
      });
  }
}
function error(e) {
  const el = $("#editor[open] .notice") || $("#stepForm .notice");
  if (el) el.textContent = e.message;
  else toast(e.message);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-a]");
  if (e.target.closest('a[href="report-center.html"]') && (busy || dirty) && !confirm("还有未同步的输入，确定离开？")) e.preventDefault();
  if (b && !busy) run(b.dataset.a, b.dataset.key).catch(error);
});
document.addEventListener("input", (e) => {
  if (e.target.closest("#editor,#stepForm")) dirty = true;
  if (e.target.id === "search") {
    search = e.target.value;
    const fresh = document.createElement("template");
    fresh.innerHTML = tickets();
    const list = fresh.content.querySelector(".card");
    $("main .card").replaceWith(list);
    draw();
  }
});
document.addEventListener("change", async (e) => {
  const el = e.target;
  try {
    if (el.dataset.switch) {
      if (dirty && !confirm("切换后将放弃尚未保存的输入，继续？")) {
        el.value = el.dataset.switch === "project" ? projectId : stationId;
        return;
      }
      dirty = false;
      const type = el.dataset.switch,
        v = el.value;
      if (v === "+") {
        render();
        return run(type === "project" ? "newProject" : "newStation", "");
      }
      if (type === "project") projectId = v;
      else stationId = v;
      normalize();
      attach = "";
      return go(
        ["steps", "ticket"].includes(route.split("/")[0]) ? "home" : route,
      );
    }
    if (el.id === "filter") {
      filter = el.value;
      return render();
    }
    if (el.name === "symptom") {
      symptom = el.value;
      return render();
    }
    if (el.id === "allSteps") {
      mode = el.checked ? "all" : "focus";
      return render();
    }
    if (el.dataset.task) {
      const done = el.checked;
      await save(
        (d) => {
          const task = d.tasks.find((row) => row.id === el.dataset.task);
          task.done = done;
          if (done) task.completedDate = today();
          else delete task.completedDate;
        },
      );
      render();
    }
  } catch (err) {
    if (el.dataset.task) el.checked = !el.checked;
    error(err);
  }
});
document.addEventListener("submit", async (e) => {
  const formEl = e.target;
  if (!formEl.closest("#editor") && formEl.id !== "stepForm") return;
  e.preventDefault();
  if (busy) return;
  const values = Object.fromEntries(
    [...new FormData(formEl)].map(([k, v]) => [k, v.trim()]),
  );
  if (["title", "name"].some((k) => k in values && !values[k]))
    return error(Error("请填写有效名称或现象。"));
  try {
    if (formEl.closest("#editor")) return await editing(values);
    const t = ticket(),
      s = t.path[index],
      next = Math.min(index + 1, t.path.length - 1);
    await save((d) => {
      const row = d.tickets.find((x) => x.id === t.id);
      row.results[s.id] = { ...values, at: stamp() };
      row.cursor = next;
      row.updated = stamp();
    });
    if (e.submitter?.value === "exit" || index === t.path.length - 1)
      go("ticket/" + t.id);
    else {
      index = next;
      render();
    }
  } catch (err) {
    error(err);
  }
});
$("#editor").addEventListener("cancel", (e) => {
  e.preventDefault();
  run("close", "");
});
window.addEventListener("beforeunload", (e) => {
  if (dirty || busy) {
    e.preventDefault();
    e.returnValue = "";
  }
});
window.addEventListener("popstate", () => {
  if (!db) return;
  if ((dirty && !confirm("放弃尚未保存的输入？")) || busy) {
    history.pushState(null, "", "#" + route);
    return;
  }
  if ($("#editor").open) closeDialog(true);
  if ($("#machine-editor").open) $("#machine-editor").close();
  dirty = false;
  attach = "";
  enter(location.hash.slice(1) || "home");
});
let excelReady;
const machineUI = MachineUI.create({
  db: () => db, project: () => projectId, esc, render, save, go, toast,
  refresh: load, userId: Cloud.userId, confirmLoaded: Cloud.confirmLoaded,
  projectForm: () => projectForm(), refreshProjectSelection: normalize, setDirty: value => { dirty = value; },
  formatStamp: value => new Date(value).toLocaleString("zh-CN", { timeZone:"Asia/Shanghai", hour12:false }),
  loadExcel: () => {
    if (globalThis.ExcelJS) return Promise.resolve();
    excelReady ??= new Promise((resolve,reject) => {
      const script = document.createElement("script");
      script.src = "assets/exceljs.js";
      script.onload = () => globalThis.ExcelJS ? resolve() : reject(Error("Excel 组件加载失败。"));
      script.onerror = () => reject(Error("Excel 组件加载失败，请检查网络后重试。"));
      document.head.append(script);
    }).catch(error => { excelReady = undefined; throw error; });
    return excelReady;
  },
});
Cloud.connect(async (snapshot) => {
  try {
    [projectId, stationId] = JSON.parse(localStorage.getItem("ve.context") || "[]");
  } catch {}
  db = MachineData.normalize(snapshot.data);
  revision = snapshot.revision;
  normalize();
  const response = await fetch("assets/rules.json");
  if (!response.ok) throw Error("排查规则加载失败");
  rules = await response.json();
  enter(route);
});
