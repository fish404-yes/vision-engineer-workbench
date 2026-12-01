((global) => {
  "use strict";

  const builtIns = [
    { id:"preset-position", name:"双相机对位", items:["上相机 Mark 点定位","下相机 Mark 点定位","双相机坐标转换","抓取与贴合验证","PLC 触发通讯"].map(title=>({title})) },
    { id:"preset-surface", name:"表面缺陷检测", items:["采图与光源确认","缺陷样本确认","检测流程调试","误判与漏判复核","生产节拍验证"].map(title=>({title})) },
    { id:"preset-robot", name:"机械手抓取", items:["相机标定","抓取目标定位","坐标与机械手联调","异常工件复核","连续抓取验证"].map(title=>({title})) },
  ];
  const model = () => global.MachineData;
  const trim = value => String(value ?? "").trim();

  function shiftDate(date, days) {
    const value = new Date(date + "T00:00:00Z");
    value.setUTCDate(value.getUTCDate()+days);
    return value.toISOString().slice(0,10);
  }

  const templates = db => [...builtIns, ...db.machineTemplates];

  function taskBlueprint(task, db) {
    return {
      title: task.title, stationLabel: db.stations.find(station=>station.id===task.stationId)?.name || task.stationLabel || "",
      acceptanceCriteria: task.acceptanceCriteria || "",
    };
  }

  function saveTemplate(db, machineId, name) {
    const title = trim(name);
    if (!title) throw Error("请输入模板名称。");
    if (templates(db).some(template=>template.name.toLowerCase()===title.toLowerCase())) throw Error("已存在同名模板。");
    const tasks = model().tasksFor(db,machineId).filter(task=>!task.archivedAt);
    if (!tasks.length) throw Error("这台机台还没有可保存的任务。");
    db.machineTemplates.push({id:crypto.randomUUID(), name:title, items:tasks.map(task=>taskBlueprint(task,db))});
  }

  function applyTemplate(db, machineId, templateId, indexes, timestamp = new Date().toISOString()) {
    const machine = db.machines.find(row=>row.id===machineId);
    const template = templates(db).find(row=>row.id===templateId);
    const selected = template?.items.filter((_,index)=>indexes.includes(index)) || [];
    if (!machine || !selected.length) throw Error("请选择至少一项模板任务。");
    const existing = model().tasksFor(db,machineId);
    const key = item => JSON.stringify([item.title.toLowerCase(),(item.stationLabel || "").toLowerCase()]);
    const titles = new Set(existing.filter(task=>!task.archivedAt).map(task=>key(taskBlueprint(task,db))));
    const stations = db.stations.filter(s=>s.projectId===machine.projectId);
    const day = model().today();
    let order = Math.max(0,...existing.map(task=>Number(task.order) || 0)), added = 0;
    for (const item of selected) {
      if (titles.has(key(item))) continue;
      titles.add(key(item));
      const station = stations.find(row=>row.name===item.stationLabel);
      db.machineTasks.push({
        ...item, id:crypto.randomUUID(), projectId:machine.projectId, machineId, stationId:station?.id || "",
        order:++order, status:"todo", statusHistory:[{date:day,status:"todo",updatedAt:timestamp}], createdAt:timestamp,
      });
      added++;
    }
    if (!added) throw Error("选中的任务已在此机台存在。");
    return added;
  }

  function carryover(db, task, day = model().today()) {
    if (task.archivedAt) return null;
    const sourceDate = shiftDate(day,-1);
    const plan = model().recordFor(db, task.id, sourceDate)?.plan;
    const stored = (task.planReviews || {})[day];
    if (!plan && !stored) return null;
    return {task, sourceDate, plan:plan || stored?.text || "", review:stored};
  }

  function reviewPlan(db, taskId, day, decision, text) {
    const task = db.machineTasks.find(row=>row.id===taskId);
    const entry = task && carryover(db,task,day);
    if (!entry || day !== model().today()) throw Error("这条待办已不在今日范围，请刷新重试。");
    const accepted = decision === "accepted";
    if (accepted && !trim(text)) throw Error("请输入待办内容。");
    task.planReviews = { ...task.planReviews, [day]:{
      sourceDate:entry.sourceDate, state:accepted ? "accepted" : "skipped", text:accepted ? trim(text) : "",
      reviewedAt:new Date().toISOString(),
    } };
  }

  const scopeKey = ({date,projectId,machineId,audience}) => JSON.stringify([date,projectId,machineId,audience || "internal"]);

  function detailChanges(before, after) {
    const hasKeys = rows => rows.detailKeys?.length===rows.detail.length;
    const stable = hasKeys(before) && hasKeys(after);
    const collect = rows => {
      const groups = new Map();
      for (const [index,row] of rows.detail.entries()) {
        const key = stable ? rows.detailKeys[index] : JSON.stringify(row.slice(1,6));
        if (!groups.has(key)) groups.set(key,[]);
        groups.get(key).push(row);
      }
      return groups;
    };
    const old = collect(before), current = collect(after);
    const changes = [];
    for (const key of new Set([...current.keys(),...old.keys()])) {
      const remaining = [...(old.get(key) || [])];
      const added = (current.get(key) || []).filter(row=>{
        const equalAt = remaining.findIndex(prior=>prior.every((value,index)=>value===row[index]));
        if (equalAt<0) return true;
        remaining.splice(equalAt,1);
        return false;
      });
      if (added.length===1 && remaining.length===1) {
        const from = remaining[0], to = added[0];
        const fields = to.flatMap((value,index)=>value===from[index] ? [] : [{index,from:from[index],to:value}]);
        changes.push({kind:"modified",row:to,fields});
      } else {
        changes.push(...added.map(row=>({kind:"added",row})),...remaining.map(row=>({kind:"removed",row})));
      }
    }
    return changes;
  }

  function saveEdition(db, scope, rows, reportText) {
    if (!rows.summary.length) throw Error("所选范围暂无机台。");
    const key = scopeKey(scope);
    const number = db.machineEditions.reduce((max,entry)=>scopeKey(entry.scope)===key ? Math.max(max,entry.number) : max,0)+1;
    const edition = {id:crypto.randomUUID(), scope:{...scope}, rows, text:reportText, number, savedAt:new Date().toISOString()};
    db.machineEditions.push(edition);
    return edition;
  }

  function week(db, until, projectId = "") {
    const since = shiftDate(until,-6);
    const projects = new Map(db.projects.map(row=>[row.id,row]));
    const machines = new Map(db.machines.map(row=>[row.id,row]));
    const done=[], blocked=[], next=[];
    const clean = value => trim(value).replace(/\s+/g," ");
    const tasks = db.machineTasks.filter(task=>!projectId || task.projectId===projectId);
    const archivedBy = task => task.archivedAt && model().dateFrom(task.archivedAt)<=until;
    const groupLabel = task => {
      const machine = machines.get(task.machineId);
      return [projects.get(task.projectId)?.name,machine?.code,machine?.name].filter(Boolean).join(" ")+"｜"+task.title;
    };
    for (const task of tasks) {
      const state = model().statusAt(db,task,until);
      const logs = db.machineProgress.filter(row=>row.taskId===task.id && row.date<=until).sort((a,b)=>b.date.localeCompare(a.date));
      const events = model().statusEvents(db,task).filter(row=>row.date<=until);
      const latest = logs[0];
      const name = groupLabel(task);
      const eligible = (!task.createdAt || model().dateFrom(task.createdAt)<=until || latest);
      if (!eligible) continue;
      if (state === "done") {
        const completion = events.toReversed().find((entry,index,reverse)=>entry.status==="done" && reverse[index+1]?.status!=="done");
        if (completion?.date >= since) {
          const proof = logs.find(row=>row.date===completion.date && row.status==="done");
          done.push({date:completion.date,text:name+(proof?.work ? "："+clean(proof.work) : "")});
        }
      }
      if (archivedBy(task) || state === "done") continue;
      if (state === "blocked") {
        const detail = [latest?.problem,model().coordinationText(latest)].filter(Boolean).join("；");
        blocked.push({date:latest?.date || "",text:name + (detail ? "："+clean(detail) : "：待补充问题说明")});
      }
      const reviewed = Object.entries(task.planReviews || {}).filter(([day])=>day<=until)
        .sort(([a],[b])=>b.localeCompare(a))[0];
      const chosen = reviewed?.[1];
      const reviewIsCurrent = chosen && chosen.sourceDate >= (latest?.date || "");
      const plan = reviewIsCurrent ? (chosen.state==="accepted" ? chosen.text : "") : latest?.plan;
      const planDate = reviewIsCurrent ? reviewed[0] : latest?.date;
      if (plan && planDate >= since) next.push({date:planDate,text:name+"："+clean(plan)});
    }
    const wrap = (title,rows,empty) => title + "\n" +
      (rows.sort((a,b)=>b.date.localeCompare(a.date) || a.text.localeCompare(b.text,"zh-CN",{numeric:true}))
        .map(row=>"· "+row.text).join("\n") || empty);
    return ["工程进度周摘要｜"+since+" 至 "+until,
      wrap("近七天完成",done,"暂无已完成记录。"),wrap("仍在阻塞",blocked,"暂无阻塞任务。"),
      wrap("下一步重点",next,"暂无已填写计划。")].join("\n\n");
  }

  global.MachineWorkflow = { templates, saveTemplate, applyTemplate, carryover, reviewPlan, scopeKey, detailChanges, saveEdition, week };
})(globalThis);
