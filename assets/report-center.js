(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const el = (tag, text, classes) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (classes) node.className = classes;
    return node;
  };
  const button = (text, action, classes = "button") => {
    const node = el("button", text, classes);
    node.onclick = action;
    return node;
  };
  const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });
  const localDate = () => calendar.format(new Date());
  const dateOfStamp = value => Number.isFinite(Date.parse(value)) ? calendar.format(new Date(value)) : "";
  const reportNames = { pm: "项目经理版日报", lead: "部门领导版简报" };
  const stateNames = { planned: "计划", doing: "进行中", open: "待处理", verify: "待验证", done: "已完成", resolved: "已解决" };
  const types = { station: "工位工作", check: "调试检查", issue: "故障工单", parameter: "参数变更", test: "测试验收" };
  const dialog = $("#dialog");
  let db, revision, projectId, date = localDate(), stationId = "", view = "overview";
  let dialogDirty = false, saving = false, toastTimer;
  const project = () => db.projects.find(row => row.id === projectId);
  const stations = () => db.stations.filter(row => row.projectId === projectId);
  const station = () => stations().find(row => row.id === stationId);
  function inputRecords() {
    const links = new Set(db.stations.filter(row => row.projectId === projectId).map(row => row.id));
    const statusMap = { "待排查": "open", "处理中": "doing", "待验证": "verify", "已解决": "resolved", "暂缓": "open" };
    const projectTickets = db.tickets.filter(row => links.has(row.stationId));
    const tickets = projectTickets.map(row => ({
      id: row.id, projectId, stationId: row.stationId, type: "issue", date: row.time?.slice(0, 10),
      status: statusMap[row.status], title: row.title, detail: row.impact, action: row.process || row.solution,
      result: row.verification, completedDate: row.resolvedDate || (row.status === "已解决" ? dateOfStamp(row.updated) : undefined),
    }));
    const checks = projectTickets.flatMap(row => (row.path || []).flatMap(step => {
      const result = row.results?.[step.id];
      const checkedOn = dateOfStamp(result?.at);
      if (!checkedOn || !["正常", "异常", "待复核"].includes(result.outcome)) return [];
      return [{ projectId, stationId: row.stationId, type: "check", date: checkedOn,
        status: result.outcome === "待复核" ? "verify" : "done", title: step.title,
        detail: [result.outcome, result.note].filter(Boolean).join(" · ") }];
    }));
    const tasks = db.tasks.filter(row => links.has(row.stationId) && (!row.done || row.completedDate))
      .map(row => ({ projectId, stationId: row.stationId, type: "station",
        status: row.done ? "done" : "planned", date: row.date,
        completedDate: row.completedDate, title: row.title }));
    return [...db.records, ...tickets, ...checks, ...tasks];
  }
  const aggregate = (scope = stationId) => Reports.build(project(), stations(), inputRecords(), date, scope);
  function toast(text) {
    clearTimeout(toastTimer);
    $("#toast").textContent = text;
    toastTimer = setTimeout(() => { $("#toast").textContent = ""; }, 3500);
  }
  function install(snapshot) {
    db = snapshot.data;
    revision = snapshot.revision;
    projectId = db.projects.some(row => row.id === projectId) ? projectId : db.projects[0]?.id || "";
    if (!station()) stationId = "";
    render();
  }
  async function persist(next, selection = {}) {
    if (saving) throw Error("正在等待云端确认。");
    saving = true;
    try {
      const saved = await Cloud.save(revision, next);
      projectId = selection.projectId ?? projectId;
      stationId = selection.stationId ?? stationId;
      date = selection.date || date;
      install({ data: next, revision: saved });
      toast("云端已确认保存");
    } finally { saving = false; }
  }
  function entry(kind, editId) {
    if (!project() && kind !== "project") kind = "project";
    RecordsUI.open(kind, { db, projectId, stationId, date, editId, save: persist });
  }
  function changeView(next) {
    view = next;
    render();
  }
  function fillEmpty(target, message) {
    target.replaceChildren(el("div", message, "empty"));
  }
  function listRow(target, title, note, actions = []) {
    const row = el("div", undefined, "row");
    const lead = el("div");
    lead.append(el("strong", title), el("small", note));
    const tools = el("div", undefined, "tools");
    tools.append(...actions);
    row.append(lead, tools);
    target.append(row);
  }
  function render() {
    const titles = { overview: "汇报总览", ledger: "现场记录", history: "历史汇报" };
    $("#crumb").textContent = titles[view];
    $("#pageTitle").textContent = view === "overview" ? "工程进度与领导汇报中心" : titles[view];
    document.querySelectorAll("[data-view]").forEach(node => {
      node.classList.toggle("active", node.dataset.view === view);
      node.setAttribute("aria-current", node.dataset.view === view ? "page" : "false");
    });
    for (const name of Object.keys(titles)) $("#" + name).hidden = name !== view;
    $("#date").value = date;
    $("#projectSelect").replaceChildren(...db.projects.map(row => new Option(row.name, row.id)),
      new Option(db.projects.length ? "＋新建项目" : "请选择或新建项目", "+"));
    $("#projectSelect").value = projectId || "+";
    const data = aggregate();
    $("#hero-date").textContent = date;
    $("#hero-name").textContent = project()?.name || "建立现场项目";
    $("#hero-sub").textContent = project() ? [project().customer, "整体进度 " + data.progress].filter(Boolean).join(" · ") : "从匿名项目与工位开始记录现场工作。";
    $("#hero-project").textContent = project() ? "编辑项目与状态" : "新建项目";
    $("#hero-state").className = "pill " + data.status;
    $("#hero-state").textContent = data.statusLabel;
    $("#scopeLabel").textContent = station() ? "执行日报 · " + station().name : "项目全部工位";
    $("#stats").replaceChildren(...[["今日完成","done"],["进行中","doing"],["待验证","verify"],["未解决问题","issues"]].map(([name,key]) => {
      const card = el("div", undefined, "stat");
      const label = el("div");
      label.append(el("small", name), el("div", project() ? data.counts[key] : "—", "num"));
      card.append(label);
      return card;
    }));
    const stationList = $("#stationList");
    fillEmpty(stationList, "添加工位后可查看独立进度和生成单工位日报。");
    if (stations().length) {
      stationList.replaceChildren();
      if (station()) listRow(stationList, "当前筛选", station().name, [button("返回全部工位", () => { stationId = ""; render(); })]);
      for (const row of stations()) {
        const data = aggregate(row.id);
        const stationDetails = data.pm.find(line => line.label === "当前设备及工位")?.value || "";
        listRow(stationList, row.name, stationDetails + " · 今日完成 " + data.counts.done + " 项", [
          button("查看进度", () => { stationId = row.id; render(); }),
          button("编辑", () => entry("station", row.id)),
        ]);
      }
    }
    const ledger = $("#ledgerList");
    const current = db.records.filter(row => row.projectId === projectId)
      .sort((a, b) => b.date.localeCompare(a.date));
    fillEmpty(ledger, "暂无现场记录。");
    if (current.length) {
      ledger.replaceChildren();
      for (const row of current) listRow(ledger, row.title, [row.date, types[row.type], stateNames[row.status]].join(" · "), [button("编辑", () => entry("record", row.id))]);
    }
    const history = $("#historyList");
    const versions = db.versions.filter(row => row.projectId === projectId && ($("#allDates").checked || row.date === date))
      .sort((a,b) => b.date.localeCompare(a.date) || b.savedAt.localeCompare(a.savedAt));
    fillEmpty(history, "当前查询范围暂无已确认的汇报。");
    if (versions.length) {
      history.replaceChildren();
      for (const row of versions) listRow(history, reportNames[row.kind], [row.date, row.scope, "修订 " + row.number].join(" · "),
        [button("查看", () => reportDialog(structuredClone(row)))]);
    }
  }
  function reportDoc(report, editing = false) {
    const section = el("section", undefined, "report-doc " + report.kind);
    section.append(el("h2", reportNames[report.kind]),
      el("div", [report.date, report.projectName, report.scope].filter(Boolean).join(" · "), "meta"));
    for (const item of report.fields) {
      const row = el("div", undefined, "line" + (editing ? " editing" : ""));
      row.append(el("b", item.label));
      if (editing) {
        const input = el("textarea");
        input.rows = item.value.includes("\n") ? 3 : 2;
        input.value = item.value;
        input.setAttribute("aria-label", item.label);
        input.addEventListener("input", () => { item.value = input.value; dialogDirty = true; });
        row.append(input);
      } else row.append(el("div", item.value.trim() || "待补充"));
      section.append(row);
    }
    return section;
  }
  function close() {
    if (!saving && (!dialogDirty || confirm("放弃尚未同步的汇报修改？"))) dialog.close();
  }
  function reportDialog(report) {
    const head = el("header", undefined, "dialog-head");
    head.append(el("strong", report.savedAt ? "已确认版本" : "自动汇报草稿"), button("×", close, ""));
    head.lastChild.setAttribute("aria-label", "关闭");
    const body = el("div", undefined, "dialog-body");
    const footer = el("div", undefined, "dialog-footer");
    dialogDirty = false;
    let editing = false;
    function update() {
      body.replaceChildren(reportDoc(report, editing));
      footer.replaceChildren(
        button(editing ? "预览" : "编辑内容", () => { editing = !editing; update(); }),
        button("复制纯文本", async () => {
          const text = [reportNames[report.kind], [report.date, report.projectName, report.scope].filter(Boolean).join(" · "),
            ...report.fields.map(item => item.label + "：" + (item.value.trim() || "待补充"))].join("\n");
          try {
            await navigator.clipboard.writeText(text);
            toast("已复制纯文本");
          } catch {
            const manual = el("textarea");
            manual.value = text;
            manual.readOnly = true;
            manual.setAttribute("aria-label", "可手动复制的汇报");
            body.prepend(manual);
            manual.select();
            if (document.execCommand("copy")) { manual.remove(); toast("已复制纯文本"); }
          }
        }),
        button("打印 / PDF", () => {
          $("#print").replaceChildren(reportDoc(report));
          document.body.classList.add("printing");
          window.print();
        })
      );
      if (!report.savedAt || dialogDirty || editing) footer.append(button("确认并保存", async event => {
        const control = event.currentTarget;
        control.disabled = true;
        body.inert = true;
        const previous = db.versions.filter(row => row.projectId === report.projectId && row.date === report.date &&
          row.kind === report.kind && row.stationId === report.stationId);
        const version = { ...structuredClone(report), id: crypto.randomUUID(), savedAt: new Date().toISOString(),
          number: Math.max(0, ...previous.map(row => row.number)) + 1 };
        try {
          await persist({ ...db, versions: [...db.versions, version] });
          report = version;
          editing = dialogDirty = false;
          head.firstChild.textContent = "已确认版本";
          update();
        } catch (error) {
          head.firstChild.textContent = "未同步 · " + error.message;
          control.disabled = false;
        } finally { body.inert = false; }
      }, "button primary"));
    }
    dialog.replaceChildren(head, body, footer);
    update();
    dialog.showModal();
  }
  function generate(kind) {
    if (!project()) { entry("project"); return; }
    const scope = kind === "pm" && station() ? station().name : "项目整体";
    reportDialog({ projectId, date, stationId: kind === "pm" ? stationId : "", scope,
      kind, projectName: project().name, fields: aggregate()[kind] });
  }
  $("#hero-project").onclick = () => entry("project", projectId);
  $("#addStation").onclick = () => entry("station");
  $("#addRecord").onclick = () => entry("record");
  $("#manageRecords").onclick = () => entry("records");
  $("#help").onclick = () => {
    dialog.replaceChildren(el("div", "使用说明", "dialog-head"),
      el("div", "建立匿名项目与工位，记录实际工作或计划。生成汇报后可调整每项内容，确认保存后可按日期查阅。正式记录需等待云端确认。", "dialog-body"),
      button("关闭", close));
    dialog.showModal();
  };
  $("#reload").onclick = async () => {
    try { install(await Cloud.load()); toast("已读取云端最新版本"); }
    catch (error) { toast(error.message); }
  };
  $("#date").onchange = event => { date = event.target.value || localDate(); render(); };
  $("#projectSelect").onchange = event => {
    if (event.target.value === "+") { render(); entry("project"); return; }
    projectId = event.target.value;
    stationId = "";
    render();
  };
  $("#allDates").onchange = render;
  document.querySelectorAll("[data-view]").forEach(node => { node.onclick = () => changeView(node.dataset.view); });
  document.querySelectorAll("[data-report]").forEach(node => { node.onclick = () => generate(node.dataset.report); });
  dialog.oncancel = event => { event.preventDefault(); close(); };
  dialog.onclose = () => { dialogDirty = false; };
  window.addEventListener("afterprint", () => { document.body.classList.remove("printing"); $("#print").replaceChildren(); });
  window.addEventListener("beforeunload", event => {
    if (saving || dialogDirty || document.querySelector(".wb-entry-dialog[open]")) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  Cloud.connect(install);
})();