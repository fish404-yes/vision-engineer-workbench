((global) => {
  "use strict";

  function create(host) {
    const data = global.MachineData;
    const esc = host.esc;
    const sync = global.ProgressSync.create(host);
    const acceptance = {"":"请选择",pass:"通过",fail:"未通过",pending:"待补验"};
    const formatState = status => '<span class="m-badge ' + esc(status) + '">' + esc(data.statuses[status] || status) + '</span>';
    const getDb = () => host.db();
    const opt = (key, label, current) => '<option value="' + esc(key) + '"' + (key === current ? ' selected' : '') + '>' + esc(label) + '</option>';
    const choices = (items, value) => Object.entries(items).map(([key,label]) => opt(key,label,value)).join("");
    const b = (action, label, id="", primary=false) => '<button type="button" class="btn' + (primary ? ' primary' : '') +
      '" data-m="' + action + '" data-id="' + esc(id) + '">' + esc(label) + '</button>';
    const home = { project:"", query:"", status:"" };
    const filters = { date:data.today(), project:"", machine:"", audience:"internal" };
    const closing = { date:data.today(), project:"", machine:"" };
    let activeDate = "";
    let detailQuery = "";

    const projectOptions = selected => opt("", "全部项目", selected) + getDb().projects.map(p => opt(p.id,p.name,selected)).join("");
    const stationOptions = (projectId, selected) => opt("","不指定工位",selected) +
      getDb().stations.filter(s => s.projectId === projectId).map(s => opt(s.id,s.name,selected)).join("");
    const noItems = message => '<div class="m-empty">' + esc(message) + '</div>';

    function heading(title, sub, actions) {
      return '<div class="head m-head"><div><h1>' + esc(title) + '</h1><p>' + esc(sub) + '</p></div>' +
        '<div class="m-actions">' + actions + '</div></div>';
    }

    function overview() {
      const groups = data.scope(getDb(), data.today(), home.project);
      const q = home.query.toLocaleLowerCase();
      const rows = groups.map(group => ({ ...group, tasks:group.tasks.filter(entry => !entry.task.archivedAt) }));
      const visible = rows.filter(({machine,tasks}) =>
        (!q || machine.code.toLocaleLowerCase().includes(q) || machine.name.toLocaleLowerCase().includes(q)) &&
        (!home.status || tasks.some(entry => entry.status === home.status)));
      const statuses = rows.flatMap(group => group.tasks).map(t => t.status);
      const totals = [
        ["负责机台", groups.length],
        ["调试中机台", groups.filter(row => row.machine.status === "active").length],
        ["已完成任务", statuses.filter(s => s === "done").length],
        ["待验证任务", statuses.filter(s => s === "verify").length],
        ["阻塞任务", statuses.filter(s => s === "blocked").length],
      ];
      return heading("今日机台概览", data.today(), b("closing","收工检查") + b("machine-new","新增机台","",true)) +
        draftList() + '<div class="m-kpis">' + totals.map(([name,count]) => '<div><strong>' + count + '</strong><span>' + name + '</span></div>').join("") + '</div>' +
        ops.followUpPanel(rows) + ops.alertPanel(rows) + journey.todayPlans(visible,data.today()) + '<section class="card m-card"><div class="panelhead"><h2>机台列表</h2></div><form id="machine-filter" class="m-filters">' +
        '<label>项目<select name="project">' + projectOptions(home.project) + '</select></label>' +
        '<label>机台编号或名称<input name="query" value="' + esc(home.query) + '" placeholder="例如 A01"></label>' +
        '<label>任务状态<select name="status">' + opt("","全部状态",home.status) + choices(data.statuses,home.status) + '</select></label>' +
        '<button class="btn" type="submit">筛选</button></form>' +
        (visible.length ? visible.map(machineRow).join("") : noItems("暂无符合条件的机台。可先建立项目，再添加机台。")) + '</section>';
    }

    function draftList() {
      const drafts = sync.list().map(draft => ({
        ...draft, task:getDb().machineTasks.find(task=>task.id === draft.taskId && !task.archivedAt),
      })).filter(draft => draft.task);
      if (!drafts.length) return "";
      return '<section class="card m-drafts"><strong>此设备有 ' + drafts.length + ' 条未同步草稿</strong>' +
        drafts.map(draft => '<div>' + esc(draft.date + " · " + draft.task.title) +
          b("progress-date","继续编辑",draft.taskId + "|" + draft.date) + '</div>').join("") + '</section>';
    }

    function machineRow({machine,project,tasks,noWork}) {
      const preferred = home.status ? tasks.filter(x => x.status === home.status) : tasks;
      const current = ["blocked","doing","verify","todo","done"].map(status => preferred.find(x => x.status === status)).find(Boolean);
      const recent = tasks.filter(x => x.record?.work).sort((a,b) => b.record.updatedAt.localeCompare(a.record.updatedAt))[0];
      const problem = tasks.filter(x => x.latestRecord?.problem && x.status !== "done")
        .sort((a,b) => b.latestRecord.date.localeCompare(a.latestRecord.date) || b.latestRecord.updatedAt.localeCompare(a.latestRecord.updatedAt))[0];
      return '<article class="m-item"><div><div class="m-item-head"><strong>' + esc(machine.code + " · " + machine.name) + '</strong>' +
        '<span>' + esc(data.machineStates[machine.status]) + '</span></div><small>' + esc([project?.name,machine.stage].filter(Boolean).join(" · ")) + '</small></div>' +
        '<div><small>当前任务</small><span>' + esc(current?.task.title || "暂无任务") + '</span>' + (current ? formatState(current.status) : "") + '</div>' +
        '<div><small>今日最新进展</small><span class="m-preview">' + esc(recent?.record.work || (noWork ? "今日无安排" : "未填写")) + '</span>' +
        (problem ? '<small class="m-problem">问题 · ' + esc(problem.latestRecord.problem) + '</small>' : '') + '</div>' +
        '<div class="m-actions">' + (tasks.length ? b("quick","记进度",machine.id,true) : "") +
        b("machine-view","查看机台",machine.id) + '</div></article>';
    }

    function detail(machineId) {
      const db = getDb(), machine = db.machines.find(row => row.id === machineId);
      if (!machine) return noItems("机台不存在。") + b("home","返回机台列表");
      const project = db.projects.find(row => row.id === machine.projectId);
      const all = data.tasksFor(db,machineId);
      const entries = all.filter(row => !row.archivedAt && row.title.toLowerCase().includes(detailQuery.toLowerCase()));
      const history = db.machineProgress.filter(row => row.machineId === machineId && (!activeDate || row.date === activeDate))
        .slice().sort((a,b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt));
      return heading(machine.code + " · " + machine.name, [project?.name,machine.type,machine.stage,data.machineStates[machine.status],machine.owner].filter(Boolean).join(" · "),
        b("home","返回列表") + b("handoff","机台交接",machine.id) + b("machine-edit","编辑机台",machine.id) + b("apply-template","套用模板",machine.id) +
        (all.some(task=>!task.archivedAt) ? b("save-template","存为模板",machine.id) : "") +
        b("task-new","新增调试任务",machine.id,true)) +
        (machine.notes ? '<div class="m-note">' + esc(machine.notes) + '</div>' : '') + ops.milestonePanel(machine) +
        '<section class="card m-card"><div class="panelhead"><h2>调试任务</h2></div>' +
        '<form id="machine-task-filter" class="m-filters"><label>任务名称<input name="query" value="' + esc(detailQuery) +
        '"></label><button class="btn" type="submit">查询任务</button></form>' + (entries.length ? entries.map(taskRow).join("") : noItems("暂无符合条件的调试任务。")) +
        '</section><section class="card m-card"><div class="panelhead"><h2>每日进度历史</h2></div>' +
        '<form id="machine-history-filter" class="m-filters"><label>历史日期<input type="date" name="date" value="' + esc(activeDate) +
        '"></label><button class="btn" type="submit">查询历史</button>' + b("history-clear","全部日期") + '</form>' +
        (history.length ? history.map(row => historyRow(row, all.find(task => task.id === row.taskId))).join("") : noItems("所选日期暂无进度记录。")) + '</section>';
    }

    function linked(task) {
      const db = getDb();
      const ticketLinks = db.tickets.filter(t => t.machineTaskId === task.id)
        .map(t => '<a href="#ticket/' + esc(t.id) + '">' + esc(t.title) + '</a>');
      const recordLinks = db.records.filter(r => r.machineTaskId === task.id).map(r =>
        '<a href="report-center.html?record=' + encodeURIComponent(r.id) + '&amp;project=' +
        encodeURIComponent(task.projectId) + '">' + esc(r.title) + '</a>');
      const all = [...ticketLinks,...recordLinks];
      return all.length ? '<div class="m-links"><small>关联现场记录</small>' + all.join(" ") + '</div>' : '';
    }

    function taskRow(task) {
      const row = data.recordFor(getDb(), task.id, data.today());
      const station = getDb().stations.find(s => s.id === task.stationId)?.name || task.stationLabel;
      return '<article class="m-task"><div><strong>' + esc(task.title) + '</strong>' + formatState(data.statusAt(getDb(),task,data.today())) +
        (station ? '<small>工位 · ' + esc(station) + '</small>' : '') +
        (task.acceptanceCriteria ? '<small class="wf-standard">验收条件 · ' + esc(task.acceptanceCriteria) + '</small>' : '') +
        (row?.work ? '<p>' + esc(row.work) + '</p>' : '') + journey.taskPlan(task) + linked(task) + '</div><div class="m-actions">' +
        b("progress", row ? "编辑今日进度" : "记录进度", task.id,true) + b("task-edit","编辑任务",task.id) +
        b("task-delete","删除任务",task.id) + '</div></article>';
    }

    function historyRow(row,task) {
      return '<article class="m-task"><div><strong>' + esc(row.date + " · " + (task?.title || "任务")) + '</strong>' +
        formatState(row.status) + (task?.archivedAt ? '<small>任务已删除</small>' : '') +
        '<p>今日工作 · ' + esc(row.work || "未填写") + '</p>' +
        (row.problem ? '<p class="m-problem">当前问题 · ' + esc(row.problem) + '</p>' : '') +
        (data.coordinationText(row) ? '<p class="m-problem">' + esc(data.coordinationText(row)) + '</p>' : '') +
        (row.plan ? '<p>明日计划 · ' + esc(row.plan) + '</p>' : '') +
        (row.acceptanceOutcome ? '<p>验收 · ' + esc(acceptance[row.acceptanceOutcome]) +
          (row.acceptanceEvidence ? " · " + esc(row.acceptanceEvidence) : "") + '</p>' : '') +
        (row.acceptanceOutcome && row.acceptanceStandard ? '<small>当时验收条件 · ' + esc(row.acceptanceStandard) + '</small>' : '') +
        '<small>创建 ' + esc(host.formatStamp(row.createdAt)) + ' · 更新 ' + esc(host.formatStamp(row.updatedAt)) + '</small></div>' +
        (task?.archivedAt ? '' : b("progress-date","编辑记录",row.taskId + "|" + row.date)) + '</article>';
    }

    function selectedGroups(groups=scopedGroups(filters)) {
      return filters.audience==="external" ? global.MachineOperations.publicGroups(getDb(),groups) : groups;
    }

    const scopedGroups = scope => data.scope(getDb(),scope.date,scope.project,scope.machine);
    const closingQueue = groups => groups.flatMap(group=>data.closingItems(group,closing.date));

    function scopeFields(scope) {
      const db = getDb();
      const machines = db.machines.filter(machine=>!scope.project || machine.projectId===scope.project);
      return input("date","日期",scope.date,'type=date required max="' + data.today() + '"') +
        select("project","项目",projectOptions(scope.project)) +
        select("machine","机台",opt("","全部机台",scope.machine) + machines.map(machine=>
          opt(machine.id,[machine.code,machine.name,!scope.project && db.projects.find(project=>project.id===machine.projectId)?.name]
            .filter(Boolean).join(" · "),scope.machine)).join(""));
    }

    function openClosing(scope) {
      Object.assign(closing,{date:scope.date,project:scope.project,machine:scope.machine});
      host.go("closing");
    }

    function closingExport() {
      Object.assign(filters,closing);
      host.go("export");
    }

    function continueClosing(taskId, forward = []) {
      const queue = closingQueue(scopedGroups(closing));
      const next = forward.find(id=>queue.some(({task})=>task.id===id)) ||
        queue.find(({task})=>task.id!==taskId)?.task.id;
      if (!next) return closingExport();
      host.render();
      openClosingItem(next,queue);
    }

    function openClosingItem(taskId, queue = closingQueue(scopedGroups(closing))) {
      const index = queue.findIndex(({task})=>task.id===taskId);
      if (index < 0) return;
      const order = [...queue.slice(index+1),...queue.slice(0,index)].map(({task})=>task.id);
      progress(taskId,closing.date,[],{ closing:true, order });
    }

    function closingView() {
      const {date} = closing;
      const groups = scopedGroups(closing);
      const total = closingQueue(groups).length;
      const rows = groups.map(group => {
        const {machine,project,noWork} = group;
        const checks = data.closingItems(group,date);
        const logCount = data.summaryFor(group).recordCount;
        const flag = !logCount && date===data.today()
          ? b(noWork ? "unmark-no-work" : "mark-no-work",noWork ? "取消无安排" : "标记今日无安排",machine.id) : "";
        return '<article class="m-closing-row"><div class="m-closing-heading"><div><strong>' +
          esc(machine.code + " · " + machine.name) + '</strong><small>' + esc(project?.name) + '</small></div>' + flag +
          '</div>' + (noWork ? '<p>' + (date===data.today() ? "今日无安排" : "当日无安排") + '</p>' : checks.length ? checks.map(item =>
            '<div class="m-check-item"><div>' + esc(item.task.title) + '<small>' + esc(item.missing.join(" · ")) +
            '</small></div>' + b("closing-item","补填进度",item.task.id) + '</div>').join("") :
            '<p>' + (group.tasks.length ? "暂无待补项" : "尚未创建调试任务") + '</p>') + '</article>';
      });
      return heading("收工检查", date + " · " + (getDb().projects.find(p=>p.id===closing.project)?.name || "全部项目"),
          b("home","返回机台总览") + b("closing-finish","前往导出","",!total) +
          (total ? b("closing-start","开始连续补填","",true) : "")) +
        '<section class="card m-card"><form id="machine-closing-filter" class="m-filters">' + scopeFields(closing) +
        '<button class="btn" type="submit">应用范围</button></form></section>' +
        draftList() + '<section class="card m-card"><div class="panelhead"><h2>待核对事项</h2><span class="muted">' +
        total + ' 项任务需核对</span></div>' + (rows.join("") || noItems("暂无机台。")) + '</section>';
    }

    function exportView() {
      const rawGroups = scopedGroups(filters);
      const groups = selectedGroups(rawGroups);
      const logs = groups.reduce((sum,group) => sum + data.summaryFor(group).recordCount,0);
      const draft = data.summarize(groups, filters.date);
      const includedTasks = new Set(rawGroups.flatMap(group=>group.tasks.map(({task})=>task.id)));
      const pending = sync.list().filter(row=>row.date===filters.date && includedTasks.has(row.taskId)).length;
      return heading("工程进度导出", "预览所选范围的机台汇总与微信日报", b("closing-from-export","收工检查") + b("week","一周进展")) +
        '<section class="card m-card"><div class="panelhead"><h2>选择日期和机台</h2></div><form id="machine-export-filter" class="m-filters">' +
        scopeFields(filters) + select("audience","导出版本",choices({internal:"内部版",external:"对外版"},filters.audience)) +
        '<button class="btn" type="submit">应用筛选</button></form>' +
        (filters.audience==="external" ? '<p class="ops-foot wf-muted">预览仅显示已填写的对外代号和对外摘要。请核对内容适合发送。</p>' : "") +
        (pending ? '<p class="ops-foot m-problem">此范围有 ' + pending + ' 条未同步草稿。导出以云端已确认记录为准。</p>' : "") +
        '<div class="m-filter-foot"><span>' +
        groups.length + ' 台机台 · ' + logs + ' 条云端记录</span><div class="m-actions">' + b("finalize","保存定稿") +
        b("excel","下载 Excel","",true) + '</div></div></section>' + journey.comparison(filters,groups,draft) +
        '<section class="card m-card"><div class="panelhead"><h2>机台汇总预览</h2></div>' +
        (groups.map(summaryRow).join("") || noItems("所选范围暂无机台。")) + '</section>' +
        '<section class="card m-card"><div class="panelhead"><h2>精简日报</h2>' + b("copy","复制日报") + '</div>' +
        '<textarea id="compact-report" class="m-report" aria-label="精简日报文本" readonly>' + esc(draft) + '</textarea></section>' + journey.editions(filters);
    }

    function summaryRow(group) {
      const {machine,project,counts} = group;
      const {progress,concerns} = data.summaryFor(group);
      const totals = ["done","doing","verify","blocked"].map(status => data.statuses[status] + " " + counts[status]).join(" · ");
      return '<article class="m-summary-row' + (counts.blocked ? ' m-summary-blocked' : '') + '"><div><strong>' +
        esc(machine.code + " · " + machine.name) + '</strong><small>' + esc(project?.name) + '</small></div><div>' +
        '<small>' + esc(totals) + '</small><p>' + esc(progress || "当天未填写工作文字") + '</p>' +
        (concerns ? '<p class="m-problem">' + esc(concerns) + '</p>' : '') + '</div></article>';
    }

    function exportConfirm() {
      const groups = selectedGroups();
      if (!groups.length) return host.toast("所选范围暂无机台。");
      const date = filters.date;
      const audience = filters.audience;
      const project = filters.project && groups[0]?.project?.name ? groups[0].project.name : "全部项目";
      const machine = groups.find(row=>row.machine.id===filters.machine)?.machine;
      editor("确认导出 Excel", '<div class="wide m-export-confirm"><p>日期 · <strong>' + esc(date) +
        '</strong></p><p>项目 · ' + esc(project) + '</p><p>机台 · ' +
        esc(machine ? machine.code + " · " + machine.name : "所选项目的全部机台") + '（' + groups.length +
        ' 台）</p><p>' + (audience==="external" ? "对外版" : "内部版") + ' · 机台任务明细及机台汇总。</p></div>', async () => {
          await host.loadExcel();
          await global.MachineExcel.download(groups,date,audience);
        }, null, { submitLabel:"确认下载" });
    }

    const input = (name,label,value="", attrs="") => '<label>' + label + '<input name="' + name + '" value="' + esc(value) + '" '+ attrs + '></label>';
    const area = (name,label,value="", attrs="") => '<label class="wide">' + label + '<textarea name="' + name + '" '+ attrs +'>' + esc(value) + '</textarea></label>';
    const select = (name,label,options) => '<label>' + label + '<select name="' + name + '">' + options + '</select></label>';

    function editor(title, markup, save, setup, options = {}) {
      const dialog = document.querySelector("#machine-editor");
      dialog.innerHTML = '<form class="m-editor" aria-label="' + esc(title) + '"><header><h2>' + esc(title) +
        '</h2></header><div class="m-form-grid">' + markup + '</div><div class="m-error" role="alert"></div>' +
        '<footer><button type="button" class="btn">取消</button><button class="btn' +
        (options.danger ? " pc-danger" : options.continueLabel ? "" : " primary") +
        '" type="submit">' + esc(options.submitLabel || "保存") + '</button>' +
        (options.continueLabel ? '<button class="btn primary" type="submit" name="continue">' + esc(options.continueLabel) + '</button>' : "") +
        '</footer></form>';
      const form = dialog.querySelector("form");
      const [cancel, submit] = form.querySelectorAll("footer button");
      let dirty = false;
      form.oninput = () => { dirty = true; };
      dialog.onclose = () => { if (!dialog.open) host.setDirty(false); };
      function close() {
        if (submit.disabled) return;
        if (options.keepDraft && options.keepDraft(form)) { dialog.close(); host.render(); }
        else if (options.confirmDiscard===false || !dirty || confirm("放弃未保存的输入？")) dialog.close();
      }
      cancel.onclick = close;
      dialog.oncancel = event => { event.preventDefault(); close(); };
      form.addEventListener("input", () => host.setDirty(true));
      form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        const payload = Object.fromEntries([...new FormData(form)].map(([key,value]) => [key,value.trim()]));
        form.inert = true;
        try {
          if (await save(payload,form,event.submitter) === false) return;
          host.setDirty(false);
          dialog.close();
          if (event.submitter?.name === "continue") options.afterContinue();
          else host.render();
        } catch (error) {
          form.querySelector(".m-error").textContent = error.message;
          host.setDirty(true);
        } finally {
          form.inert = false;
          submit.disabled = false;
          if (dialog.open) form.querySelector('.m-conflict:not([hidden]) button')?.focus();
        }
      };
      setup?.(form);
      if (!dialog.open) dialog.showModal();
      dialog.scrollTop = 0;
    }

    function machineForm(machine) {
      if (!getDb().projects.length) return host.projectForm();
      const draft = machine || { id:crypto.randomUUID(), projectId: home.project || host.project() || getDb().projects[0].id, status:"active" };
      const projects = getDb().projects.map(p => opt(p.id,p.name,draft.projectId)).join("");
      editor(machine ? "编辑机台" : "新增机台",
        (machine ? '' : select("projectId","所属项目",projects)) + input("code","机台编号",draft.code,"required maxlength=32") +
        input("name","机台名称",draft.name,"required maxlength=100") + input("type","设备类型",draft.type,"maxlength=80") +
        input("stage","当前调试阶段",draft.stage,"maxlength=80") + select("status","机台状态",choices(data.machineStates,draft.status)) +
        input("owner","负责人",draft.owner,"maxlength=80") + area("notes","备注",draft.notes,"maxlength=1500") +
        '<details class="wide ops-share"><summary>对外显示（可选）</summary>' +
        input("publicCode","对外机台代号",draft.publicCode,"maxlength=80") +
        input("publicLabel","对外机台名称",draft.publicLabel,"maxlength=100") +
        input("publicOwner","对外负责人代号",draft.publicOwner,"maxlength=80")+'</details>',
        values => host.save(next => {
          const row = {...draft,...values,createdAt:draft.createdAt || new Date().toISOString()};
          if (!row.code || !row.name) throw Error("请填写机台编号和名称。");
          if (next.machines.some(m => m.id !== row.id && m.projectId === row.projectId && m.code.toUpperCase() === row.code.toUpperCase())) {
            throw Error("同一项目内已存在该机台编号。");
          }
          if (machine) next.machines[next.machines.findIndex(x=>x.id===row.id)] = row;
          else next.machines.push(row);
        }));
    }

    function verifyCompletion(db, taskId, status) {
      if (status === "done" && db.tickets.some(ticket => ticket.machineTaskId === taskId &&
        (ticket.status !== "已解决" || !ticket.verification?.trim()))) {
        throw Error("该任务有关联工单待验证。请在工单内记录结果并确认解决后再完成任务。");
      }
    }

    function taskForm(machineId, existing) {
      const machine = getDb().machines.find(row => row.id === machineId);
      if (!machine) return;
      const draft = existing || { id:crypto.randomUUID(), machineId, projectId:machine.projectId, status:"todo", order:data.tasksFor(getDb(),machineId).length+1 };
      editor(existing ? "编辑调试任务" : "新增调试任务",
        input("title","任务名称",draft.title,"required maxlength=120") + select("stationId","关联项目工位",stationOptions(machine.projectId,draft.stationId)) +
        input("stationLabel","工位名称（可选）",draft.stationLabel,"maxlength=80") +
        select("status","任务状态",choices(data.statuses,draft.status)) + input("order","显示顺序",draft.order,"type=number min=1 max=10000 step=1 required") +
        area("acceptanceCriteria","关键任务验收条件（可选）",draft.acceptanceCriteria,"maxlength=1000 rows=2") +
        input("publicLabel","对外任务名称（可选）",draft.publicLabel,"maxlength=100"),
        values => host.save(next => {
          if (!values.title) throw Error("请填写任务名称。");
          if (values.status !== draft.status) {
            verifyCompletion(next,draft.id,values.status);
            if (values.status === "done" && values.acceptanceCriteria) {
              throw Error("请先保存验收条件，再从「记录进度」填写验收结果并确认完成。");
            }
          }
          const now = new Date().toISOString();
          const row = {...draft,...values,order:Number(values.order),createdAt:draft.createdAt || now,
            statusHistory:[...(draft.statusHistory || [])]};
          if (values.acceptanceCriteria !== (draft.acceptanceCriteria || "")) row.acceptanceSetAt = now;
          if (!existing || values.status !== draft.status) {
            row.statusHistory.push({ date:data.today(),status:values.status,updatedAt:now });
          }
          if (existing) next.machineTasks[next.machineTasks.findIndex(x=>x.id===row.id)] = row;
          else next.machineTasks.push(row);
        }));
    }

    function showConflict(form, current, values, keepCloud, keepDraft) {
      const panel = form.querySelector(".m-conflict");
      const cloud = data.progressValues(current);
      const draft = data.progressValues(values);
      const display = (key,value) => esc((key === "status" ? data.statuses[value] :
        key === "acceptanceOutcome" ? (value ? acceptance[value] : "") : value) || "空白");
      const differences = Object.entries(data.progressFields).filter(([key])=>draft[key] !== cloud[key]);
      panel.innerHTML = '<strong>这条记录已在另一会话修改</strong><p>核对差异后选择要保留的版本。</p>' +
        '<div class="m-conflict-grid"><b>字段</b><b>云端版本</b><b>本地草稿</b>' +
        differences.map(([key,label]) => '<small>' + esc(label) + '</small><div>' +
          display(key,cloud[key]) + '</div><div>' + display(key,draft[key]) + '</div>').join("") +
        '</div><div class="m-actions"><button type="button" class="btn" data-choice="cloud">保留云端版本</button>' +
        '<button type="button" class="btn primary" data-choice="draft">保存本地版本</button></div>';
      panel.hidden = false;
      panel.querySelector('[data-choice="cloud"]').onclick = keepCloud;
      panel.querySelector('[data-choice="draft"]').onclick = keepDraft;
    }

    function quick(machineId) {
      const tasks = data.tasksFor(getDb(),machineId).filter(task=>!task.archivedAt);
      if (!tasks.length) return host.toast("请先建立调试任务。");
      const ids = new Set(tasks.map(task=>task.id));
      const draft = sync.list().find(row=>ids.has(row.taskId) && row.date === data.today());
      const recent = getDb().machineProgress.filter(row=>ids.has(row.taskId))
        .sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))[0];
      progress(draft?.taskId || recent?.taskId || tasks[0].id, data.today(), tasks);
    }

    function progress(taskId, selectedDate=data.today(), quickTasks=[], options={}) {
      const task = getDb().machineTasks.find(row => row.id === taskId);
      if (!task || task.archivedAt) return;
      let date = selectedDate;
      let baseline = "";
      let confirmChoice = false;
      let restorable = true;
      const panel = form => form.querySelector(".m-conflict");
      const fields = form => Object.fromEntries(new FormData(form));
      const coordination = form => { form.querySelector(".m-coordination").hidden = form.elements.status.value !== "blocked"; };
      const hint = (form,msg) => { form.querySelector(".m-draft-state").textContent = msg; };
      const draftLocation = draft => ({
        device:"草稿保存在此设备，同一账号登录后可继续",
        tab:"草稿仅保留在当前标签页，请保持标签页打开",
        page:"草稿仅保留在当前页面，请保持页面打开",
      })[draft.location];
      function fillDate(form,newDate) {
        date = newDate;
        const current = data.recordFor(getDb(),taskId,date);
        const draft = sync.read(taskId,date);
        baseline = draft?.baseline ?? data.recordVersion(current);
        const previous = options.followUp;
        const values = draft?.values || current || {status:data.statusAt(getDb(),task,date),
          problem:previous?.problem, waitingFor:previous?.waitingFor, needs:previous?.needs, followUp:previous?.followUp};
        form.elements.date.value = date;
        for (const key of Object.keys(data.progressFields)) form.elements[key].value = values[key] || "";
        form.querySelector(".ops-share").open = Boolean(values.shareWork || values.shareIssue || values.sharePlan);
        const standard = data.acceptanceFor(task,current,date);
        const acceptanceBox = form.querySelector(".wf-acceptance");
        acceptanceBox.hidden = !standard && !values.acceptanceOutcome && !values.acceptanceEvidence;
        acceptanceBox.querySelector(".wf-standard").textContent = standard;
        const planned = task.planReviews?.[date];
        const focus = form.querySelector(".wf-plan-hint");
        focus.textContent = planned?.state === "accepted" ? "已确认待办 · " + planned.text : "";
        confirmChoice = false;
        restorable = draft?.location !== "page";
        panel(form).hidden = true;
        form.querySelector(".m-error").textContent = "";
        coordination(form);
        hint(form,draft ? "未同步 · " + draftLocation(draft) : "");
      }
      function remember(form) {
        const draft = sync.put(taskId,date,fields(form),baseline);
        restorable = draft.location !== "page";
        hint(form,"未同步 · " + draftLocation(draft));
        return draft;
      }
      const taskChooser = quickTasks.length ? select("quickTask","调试任务",quickTasks.map(row =>
        opt(row.id,row.title,taskId)).join("")) : "";
      const machine = getDb().machines.find(row=>row.id===task.machineId);
      const focusTitle = options.closing || options.followUp ? machine.code + " · " + task.title : task.title;
      editor("机台进度 · " + focusTitle, taskChooser +
        input("date","日期",selectedDate,'type=date required max="' + data.today() + '"' +
          (options.closing || options.followUp ? " readonly" : "")) +
        (options.followUp && options.followUp.date!==selectedDate ?
          '<p class="wf-plan-hint wide">沿用 ' + esc(options.followUp.date) + ' 的阻塞协同，请核对后填写本次进展。</p>' : "") +
        select("status","当前任务状态",choices(data.statuses,task.status)) + '<p class="wf-plan-hint wide"></p>' +
        area("work","今日工作","","maxlength=3000 rows=3") +
        area("problem","当前问题（可空）","","maxlength=3000 rows=2") +
        '<fieldset class="m-coordination wide" hidden><legend>阻塞协同（可选）</legend>' +
        input("waitingFor","在等谁","","maxlength=120") + input("needs","需要什么","","maxlength=240") +
        input("followUp","下次跟进时间","","type=datetime-local") + '</fieldset>' +
        area("plan","明日计划","","maxlength=3000 rows=2") +
        '<fieldset class="wf-acceptance wide" hidden><legend>任务验收</legend><p class="wf-standard"></p>' +
        select("acceptanceOutcome","验收结论",choices(acceptance,"")) +
        area("acceptanceEvidence","验收结果","","maxlength=2000 rows=2") + '</fieldset>' +
        '<details class="wide ops-share"><summary>对外摘要（可选）</summary>' +
        area("shareWork","对外工作摘要","","maxlength=1200 rows=2") +
        area("shareIssue","对外问题摘要","","maxlength=1200 rows=2") +
        area("sharePlan","对外下一步","","maxlength=1200 rows=2")+'</details>' +
        '<p class="m-draft-state wide" role="status"></p><section class="m-conflict wide" aria-label="版本差异" hidden></section>',
        async (values,form,submitter) => {
          if (confirmChoice) { panel(form).querySelector("button").focus(); return false; }
          const draft = remember(form);
          const outcome = await sync.save(taskId,values,baseline,(next,id,entry) => {
            if (entry.date === data.today()) verifyCompletion(next,id,entry.status);
            data.saveProgress(next,id,entry);
          });
          if (Object.hasOwn(outcome,"conflict")) {
            confirmChoice = true;
            showConflict(form,outcome.conflict,values, () => {
              sync.remove(taskId,date,draft);
              host.confirmLoaded();
              fillDate(form,date);
              host.setDirty(false);
              host.toast("已保留云端版本");
            }, () => {
              baseline = data.recordVersion(outcome.conflict);
              remember(form);
              confirmChoice = false;
              panel(form).hidden = true;
              form.requestSubmit(submitter || undefined);
            });
            return false;
          }
          sync.remove(taskId,date,draft);
          if (outcome.matched) {
            host.confirmLoaded();
            host.toast("这条记录已在云端");
          }
        }, form => {
          fillDate(form, selectedDate);
          form.elements.date.onchange = () => {
            const newDate = form.elements.date.value;
            if (!data.validDate(newDate) || newDate > data.today() ||
              (!restorable && !confirm("当前输入无法保存为草稿，仍要切换日期？"))) {
              form.elements.date.value = date;
              return;
            }
            fillDate(form,newDate);
          };
          if (quickTasks.length) form.elements.quickTask.onchange = () => {
            if (!restorable && !confirm("当前输入无法保存为草稿，仍要切换任务？")) {
              form.elements.quickTask.value = taskId;
              return;
            }
            progress(form.elements.quickTask.value,date,quickTasks);
          };
          form.addEventListener("input",event => {
            if (!Object.hasOwn(data.progressFields,event.target.name)) return;
            coordination(form);
            remember(form);
            if (confirmChoice) {
              confirmChoice = false;
              panel(form).hidden = true;
            }
          });
        }, { keepDraft:()=>restorable,
          continueLabel:options.closing ? (options.order.length ? "保存并补下一项" : "保存并前往导出") : "",
          afterContinue:()=>continueClosing(taskId,options.order) });
    }

    async function copyText(value, field) {
      try { await navigator.clipboard.writeText(value); }
      catch {
        field.select();
        if (!document.execCommand("copy")) return host.toast("已选中文本，可手动复制。");
      }
      host.toast("已复制");
    }

    const journey = global.MachineWorkflowUI.create({
      ...host, stamp:host.formatStamp, button:b, heading, editor, copy:copyText,
      select, input, area, option:opt,
    });
    const ops = global.MachineOperationsUI.create({
      ...host, button:b, heading, editor, copy:copyText, select, input, area, option:opt,
    });
    const closeout = global.ProjectCloseUI.create({
      ...host, button:b, heading, editor, select, input, area, option:opt, stamp:host.formatStamp,
      listProgressDrafts:sync.list,
      clearProjectDrafts:ids=>{
        const removed = new Set(ids);
        for (const row of sync.list()) if (removed.has(row.taskId)) sync.remove(row.taskId,row.date);
        for (const scope of [home,filters,closing]) {
          if (scope.project && !getDb().projects.some(row=>row.id===scope.project)) scope.project = "";
          if (scope.machine && !getDb().machines.some(row=>row.id===scope.machine)) scope.machine = "";
        }
      },
    });
    const actions = {
      ...journey.actions,
      ...ops.actions,
      ...closeout.actions,
      finalize: () => journey.finalize(filters,selectedGroups()),
      home: () => host.go("home"),
      "machine-view": id => { activeDate = detailQuery = ""; host.go("machine/" + id); },
      "machine-new": () => machineForm(),
      "machine-edit": id => machineForm(getDb().machines.find(row => row.id === id)),
      "task-new": id => taskForm(id),
      "task-edit": id => { const task=getDb().machineTasks.find(row=>row.id===id); if(task) taskForm(task.machineId,task); },
      "task-delete": async id => {
        const task = getDb().machineTasks.find(row=>row.id===id);
        if (!task || !confirm("删除任务「" + task.title + "」？已填进度和关联记录仍保留。")) return;
        await host.save(next => { next.machineTasks.find(row=>row.id===id).archivedAt = new Date().toISOString(); });
        host.render();
      },
      progress,
      "progress-date": key => progress(...key.split("|")),
      "history-clear": () => { activeDate=""; host.render(); },
      quick,
      closing: () => openClosing({date:data.today(),project:home.project,machine:""}),
      "closing-from-export": () => openClosing(filters),
      "closing-finish": closingExport,
      "closing-start": () => continueClosing(""),
      "closing-item": id => openClosingItem(id),
      "progress-followup": id => {
        const day = data.today();
        const entry = scopedGroups({date:day}).flatMap(group=>group.tasks).find(({task})=>task.id===id);
        if (entry?.status==="blocked" && !entry.task.archivedAt) progress(id,day,[],{followUp:entry.latestRecord});
      },
      export: () => host.go("export"),
      "mark-no-work": async id => { await host.save(next => data.setNoWork(next,id,data.today(),true)); host.render(); },
      "unmark-no-work": async id => { await host.save(next => data.setNoWork(next,id,data.today(),false)); host.render(); },
      excel: exportConfirm,
      copy: () => { const field = document.querySelector("#compact-report"); return copyText(field.value,field); },
    };

    document.addEventListener("click", event => {
      const control = event.target.closest("[data-m]");
      if (control && actions[control.dataset.m]) {
        Promise.resolve().then(() => actions[control.dataset.m](control.dataset.id)).catch(error => host.toast(error.message));
      }
    });
    document.addEventListener("submit", event => {
      const id = event.target.id;
      if (!["machine-filter","machine-task-filter","machine-history-filter","machine-export-filter","machine-closing-filter"].includes(id)) return;
      event.preventDefault();
      const values = Object.fromEntries(new FormData(event.target));
      if (id === "machine-filter") Object.assign(home,values,{query:values.query.trim()});
      if (id === "machine-task-filter") detailQuery = values.query.trim();
      if (id === "machine-history-filter") activeDate = values.date;
      if (id === "machine-export-filter" && data.validDate(values.date) && values.date <= data.today()) Object.assign(filters,values);
      if (id === "machine-closing-filter" && data.validDate(values.date) && values.date <= data.today()) Object.assign(closing,values);
      host.render();
    });
    document.addEventListener("change", event => {
      const form = event.target.closest("#machine-export-filter,#machine-closing-filter");
      if (form && ["project","machine","date","audience"].includes(event.target.name)) {
        const scope = form.id === "machine-closing-filter" ? closing : filters;
        if (event.target.name === "project") scope.machine = "";
        if (event.target.name !== "date" || (data.validDate(event.target.value) && event.target.value <= data.today())) {
          scope[event.target.name] = event.target.value;
        }
        host.render();
      }
    });
    window.addEventListener("ve:signout", sync.clear);
    return {
      overview, detail, exportView, closingView, weekView:journey.weekView,
      searchView:ops.searchView, backupView:ops.backupView, handoffView:ops.handoffView, projectCloseView:closeout.view,
      focusDate:date=>{activeDate=date;}, hasDrafts:()=>sync.list().length > 0,
    };
  }

  global.MachineUI = { create };
})(globalThis);
