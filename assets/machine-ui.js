((global) => {
  "use strict";

  function create(host) {
    const data = global.MachineData;
    const esc = host.esc;
    const formatState = status => '<span class="m-badge ' + esc(status) + '">' + esc(data.statuses[status] || status) + '</span>';
    const getDb = () => host.db();
    const opt = (key, label, current) => '<option value="' + esc(key) + '"' + (key === current ? ' selected' : '') + '>' + esc(label) + '</option>';
    const choices = (items, value) => Object.entries(items).map(([key,label]) => opt(key,label,value)).join("");
    const b = (action, label, id="", primary=false) => '<button type="button" class="btn' + (primary ? ' primary' : '') +
      '" data-m="' + action + '" data-id="' + esc(id) + '">' + esc(label) + '</button>';
    const home = { project:"", query:"", status:"" };
    const filters = { date:data.today(), project:"", machine:"" };
    let activeDate = "";
    let detailQuery = "";
    let exportBusy = false;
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
      return heading("今日机台概览", data.today(), b("machine-new","新增机台","",true)) +
        '<div class="m-kpis">' + totals.map(([name,count]) => '<div><strong>' + count + '</strong><span>' + name + '</span></div>').join("") + '</div>' +
        '<section class="card m-card"><div class="panelhead"><h2>机台列表</h2></div><form id="machine-filter" class="m-filters">' +
        '<label>项目<select name="project">' + projectOptions(home.project) + '</select></label>' +
        '<label>机台编号或名称<input name="query" value="' + esc(home.query) + '" placeholder="例如 A01"></label>' +
        '<label>任务状态<select name="status">' + opt("","全部状态",home.status) + choices(data.statuses,home.status) + '</select></label>' +
        '<button class="btn" type="submit">筛选</button></form>' +
        (visible.length ? visible.map(machineRow).join("") : noItems("暂无符合条件的机台。可先建立项目，再添加机台。")) + '</section>';
    }

    function machineRow({machine,project,tasks}) {
      const preferred = home.status ? tasks.filter(x => x.status === home.status) : tasks;
      const current = ["blocked","doing","verify","todo","done"].map(status => preferred.find(x => x.status === status)).find(Boolean);
      const recent = tasks.filter(x => x.record?.work).sort((a,b) => b.record.updatedAt.localeCompare(a.record.updatedAt))[0];
      const problem = tasks.filter(x => x.latestRecord?.problem && x.status !== "done")
        .sort((a,b) => b.latestRecord.date.localeCompare(a.latestRecord.date) || b.latestRecord.updatedAt.localeCompare(a.latestRecord.updatedAt))[0];
      return '<article class="m-item"><div><div class="m-item-head"><strong>' + esc(machine.code + " · " + machine.name) + '</strong>' +
        '<span>' + esc(data.machineStates[machine.status]) + '</span></div><small>' + esc([project?.name,machine.stage].filter(Boolean).join(" · ")) + '</small></div>' +
        '<div><small>当前任务</small><span>' + esc(current?.task.title || "暂无任务") + '</span>' + (current ? formatState(current.status) : "") + '</div>' +
        '<div><small>今日最新进展</small><span class="m-preview">' + esc(recent?.record.work || "未填写") + '</span>' +
        (problem ? '<small class="m-problem">问题 · ' + esc(problem.latestRecord.problem) + '</small>' : '') + '</div>' +
        b("machine-view","查看机台",machine.id) + '</article>';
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
        b("home","返回列表") + b("machine-edit","编辑机台",machine.id) + b("task-new","新增调试任务",machine.id,true)) +
        (machine.notes ? '<div class="m-note">' + esc(machine.notes) + '</div>' : '') +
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
        (row?.work ? '<p>' + esc(row.work) + '</p>' : '') + linked(task) + '</div><div class="m-actions">' +
        b("progress", row ? "编辑今日进度" : "记录进度", task.id,true) + b("task-edit","编辑任务",task.id) +
        b("task-delete","删除任务",task.id) + '</div></article>';
    }

    function historyRow(row,task) {
      return '<article class="m-task"><div><strong>' + esc(row.date + " · " + (task?.title || "任务")) + '</strong>' +
        formatState(row.status) + (task?.archivedAt ? '<small>任务已删除</small>' : '') +
        '<p>今日工作 · ' + esc(row.work || "未填写") + '</p>' +
        (row.problem ? '<p class="m-problem">当前问题 · ' + esc(row.problem) + '</p>' : '') +
        (row.plan ? '<p>明日计划 · ' + esc(row.plan) + '</p>' : '') +
        '<small>创建 ' + esc(host.formatStamp(row.createdAt)) + ' · 更新 ' + esc(host.formatStamp(row.updatedAt)) + '</small></div>' +
        (task?.archivedAt ? '' : b("progress-date","编辑记录",row.taskId + "|" + row.date)) + '</article>';
    }

    function exportView() {
      const db = getDb();
      const selected = db.machines.filter(m => !filters.project || m.projectId === filters.project);
      const groups = data.scope(db, filters.date,filters.project,filters.machine);
      const logs = groups.flatMap(g => g.tasks).filter(entry => entry.record).length;
      const draft = data.summarize(groups, filters.date);
      return heading("工程进度导出", "Excel 明细与微信日报共用同一份机台记录", "") +
        '<section class="card m-card"><div class="panelhead"><h2>选择日期和机台</h2></div><form id="machine-export-filter" class="m-filters">' +
        '<label>日期<input type="date" name="date" value="' + esc(filters.date) + '" max="' + data.today() + '" required></label>' +
        '<label>项目<select name="project">' + projectOptions(filters.project) + '</select></label>' +
        '<label>机台<select name="machine">' + opt("","全部机台",filters.machine) + selected.map(row =>
          opt(row.id, row.code + " · " + row.name + (filters.project ? "" : " · " + db.projects.find(p=>p.id===row.projectId)?.name), filters.machine)).join("") +
        '</select></label><button class="btn" type="submit">应用筛选</button></form><div class="m-filter-foot"><span>' +
        groups.length + ' 台机台 · ' + logs + ' 条当日记录</span>' + b("excel","下载 Excel","",true) + '</div></section>' +
        '<section class="card m-card"><div class="panelhead"><h2>精简日报</h2>' + b("copy","复制日报") + '</div>' +
        '<textarea id="compact-report" class="m-report" aria-label="精简日报文本" readonly>' + esc(draft) + '</textarea></section>';
    }

    const input = (name,label,value="", attrs="") => '<label>' + label + '<input name="' + name + '" value="' + esc(value) + '" '+ attrs + '></label>';
    const area = (name,label,value="", attrs="") => '<label class="wide">' + label + '<textarea name="' + name + '" '+ attrs +'>' + esc(value) + '</textarea></label>';
    const select = (name,label,options) => '<label>' + label + '<select name="' + name + '">' + options + '</select></label>';

    function editor(title, markup, save, setup) {
      const dialog = document.querySelector("#machine-editor");
      dialog.innerHTML = '<form class="m-editor" aria-label="' + esc(title) + '"><header><h2>' + esc(title) +
        '</h2></header><div class="m-form-grid">' + markup + '</div><div class="m-error" role="alert"></div>' +
        '<footer><button type="button" class="btn">取消</button><button class="btn primary" type="submit">保存</button></footer></form>';
      const form = dialog.querySelector("form");
      const [cancel, submit] = form.querySelectorAll("footer button");
      let dirty = false;
      form.oninput = () => { dirty = true; };
      dialog.onclose = () => { dirty = false; host.setDirty(false); };
      function close() {
        if (!submit.disabled && (!dirty || confirm("放弃未保存的输入？"))) dialog.close();
      }
      cancel.onclick = close;
      dialog.oncancel = event => { event.preventDefault(); close(); };
      form.addEventListener("input", () => host.setDirty(true));
      form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        const payload = Object.fromEntries([...new FormData(form)].map(([key,value]) => [key,value.trim()]));
        try {
          await save(payload);
          dialog.close();
          host.render();
        } catch (error) {
          form.querySelector(".m-error").textContent = error.message;
          host.setDirty(true);
        } finally { submit.disabled = false; }
      };
      setup?.(form);
      dialog.showModal();
    }

    function machineForm(machine) {
      if (!getDb().projects.length) return host.projectForm();
      const draft = machine || { id:crypto.randomUUID(), projectId: home.project || host.project() || getDb().projects[0].id, status:"active" };
      const projects = getDb().projects.map(p => opt(p.id,p.name,draft.projectId)).join("");
      editor(machine ? "编辑机台" : "新增机台",
        (machine ? '' : select("projectId","所属项目",projects)) + input("code","机台编号",draft.code,"required maxlength=32") +
        input("name","机台名称",draft.name,"required maxlength=100") + input("type","设备类型",draft.type,"maxlength=80") +
        input("stage","当前调试阶段",draft.stage,"maxlength=80") + select("status","机台状态",choices(data.machineStates,draft.status)) +
        input("owner","负责人",draft.owner,"maxlength=80") + area("notes","备注",draft.notes,"maxlength=1500"),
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
        select("status","任务状态",choices(data.statuses,draft.status)) + input("order","显示顺序",draft.order,"type=number min=1 max=10000 step=1 required"),
        values => host.save(next => {
          if (!values.title) throw Error("请填写任务名称。");
          if (values.status !== draft.status) verifyCompletion(next,draft.id,values.status);
          const now = new Date().toISOString();
          const row = {...draft,...values,order:Number(values.order),createdAt:draft.createdAt || now,
            statusHistory:[...(draft.statusHistory || [])]};
          if (!existing || values.status !== draft.status) {
            row.statusHistory.push({ date:data.today(),status:values.status,updatedAt:now });
          }
          if (existing) next.machineTasks[next.machineTasks.findIndex(x=>x.id===row.id)] = row;
          else next.machineTasks.push(row);
        }));
    }

    function progress(taskId, selectedDate=data.today()) {
      const db = getDb();
      const task = db.machineTasks.find(row => row.id === taskId);
      if (!task || task.archivedAt) return;
      const fillDate = (form,date) => {
        const old = data.recordFor(getDb(),taskId,date);
        for (const key of ["work","problem","plan"]) form.elements[key].value = old?.[key] || "";
        form.elements.status.value = old?.status || data.statusAt(getDb(), task, date);
        form.dataset.loadedDate = date;
      };
      editor("机台进度 · " + task.title,
        input("date","日期",selectedDate,'type=date required max="' + data.today() + '"') +
        select("status","当前任务状态",choices(data.statuses,task.status)) + area("work","今日工作","","maxlength=3000 rows=3") +
        area("problem","当前问题（可空）","","maxlength=3000 rows=2") + area("plan","明日计划","","maxlength=3000 rows=2"),
        values => host.save(next => {
          if (values.date === data.today()) verifyCompletion(next,taskId,values.status);
          data.saveProgress(next,taskId,values);
        }), form => {
          fillDate(form, selectedDate);
          form.elements.date.onchange = () => {
            const date = form.elements.date.value;
            if (!data.validDate(date)) return;
            if (form.dataset.edited && !confirm("切换日期会放弃未保存的输入，是否继续？")) {
              form.elements.date.value = form.dataset.loadedDate;
              return;
            }
            fillDate(form,date);
            delete form.dataset.edited;
          };
          form.addEventListener("input",event => { if (event.target.name !== "date") form.dataset.edited = "1"; });
        });
    }

    const actions = {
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
      "excel": async () => {
        if (exportBusy) return;
        exportBusy = true;
        try {
          const date = filters.date;
          const groups = data.scope(getDb(), date, filters.project, filters.machine);
          if (!groups.length) return host.toast("所选范围暂无机台。");
          await host.loadExcel();
          await global.MachineExcel.download(groups,date);
        } finally { exportBusy=false; }
      },
      "copy": async () => {
        const field = document.querySelector("#compact-report");
        try { await navigator.clipboard.writeText(field.value); }
        catch { field.select(); if (!document.execCommand("copy")) return host.toast("已选中日报，可手动复制。"); }
        host.toast("日报已复制");
      },
    };

    document.addEventListener("click", event => {
      const control = event.target.closest("[data-m]");
      if (control && actions[control.dataset.m]) {
        Promise.resolve(actions[control.dataset.m](control.dataset.id)).catch(error => host.toast(error.message));
      }
    });
    document.addEventListener("submit", event => {
      const id = event.target.id;
      if (!["machine-filter","machine-task-filter","machine-history-filter","machine-export-filter"].includes(id)) return;
      event.preventDefault();
      const values = Object.fromEntries(new FormData(event.target));
      if (id === "machine-filter") Object.assign(home,values,{query:values.query.trim()});
      if (id === "machine-task-filter") detailQuery = values.query.trim();
      if (id === "machine-history-filter") activeDate = values.date;
      if (id === "machine-export-filter" && data.validDate(values.date) && values.date <= data.today()) Object.assign(filters,values);
      host.render();
    });
    document.addEventListener("change", event => {
      if (event.target.closest("#machine-export-filter") && ["project","machine","date"].includes(event.target.name)) {
        if (event.target.name === "project") filters.machine = "";
        if (event.target.name !== "date" || (data.validDate(event.target.value) && event.target.value <= data.today())) {
          filters[event.target.name] = event.target.value;
        }
        host.render();
      }
    });
    return { overview, detail, exportView };
  }

  global.MachineUI = { create };
})(globalThis);