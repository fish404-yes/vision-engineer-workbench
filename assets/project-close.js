((global) => {
  "use strict";

  const data = global.MachineData;
  const {projectRows,canonical} = global.MachineBackup;
  const text = value => String(value ?? "").trim();
  const byCode = (a,b) => a.localeCompare(b,"zh-CN",{numeric:true});
  const acceptance = {pass:"通过",fail:"未通过",pending:"待补验"};
  const issue = (row,status) => [row?.problem,status==="blocked" && data.coordinationText(row)].filter(Boolean).join("；");
  const savedFor = (db,projectId) => db.projectClosures.find(row=>row.projectId===projectId);

  async function signature(rows) {
    const encoded = new TextEncoder().encode(canonical(JSON.parse(JSON.stringify(rows))));
    const digest = await crypto.subtle.digest("SHA-256",encoded);
    return [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,"0")).join("");
  }

  async function prepare(db,projectId,date,note) {
    const source = projectRows(db,projectId);
    const [project] = source.projects;
    if (!data.validDate(date) || date>data.today()) throw Error("请选择今天或更早的结项日期。");
    if (data.validDate(project.startDate) && date<project.startDate) throw Error("结项日期早于项目开始日期。");
    const conclusion = text(note);
    if (!conclusion || conclusion.length>1200) throw Error("请填写结项总结，限 1200 字。");
    const actualDates = source.machineProgress.map(row=>row.date);
    const lastDay = actualDates.reduce((last,day)=>day>last ? day : last,"");
    if (lastDay>date) throw Error("最新工程进度日期为 "+lastDay+"，请选择该日或之后的结项日期。");

    const machines = new Map(source.machines.map(row=>[row.id,row]));
    const tasks = new Map(source.machineTasks.map(row=>[row.id,row]));
    const stations = new Map(source.stations.map(row=>[row.id,row.name]));
    const logs = new Map();
    for (const row of source.machineProgress) {
      if (!logs.has(row.taskId)) logs.set(row.taskId,[]);
      logs.get(row.taskId).push(row);
    }
    for (const records of logs.values()) records.sort((a,b)=>b.date.localeCompare(a.date));
    const taskIdentity = (machine,task,station) => [project.name,machine.code,machine.name,station || "",task.title];
    const summary = [], finalTasks = [];
    for (const group of data.scope(source,date,projectId)) {
      const {machine} = group;
      const active = group.tasks.filter(({task})=>!task.archivedAt || data.dateFrom(task.archivedAt)>date);
      const counts = {done:0,doing:0,verify:0,blocked:0,todo:0};
      const concerns = [];
      let latestWork;
      for (const {task,station,status,latestRecord} of active) {
        counts[status]++;
        const history = logs.get(task.id) || [];
        const work = history.find(row=>row.work);
        const proof = history.find(row=>acceptance[row.acceptanceOutcome]);
        const remaining = status==="done" ? "" : issue(latestRecord,status);
        if (remaining || status==="blocked") concerns.push(task.title+"："+(remaining || "待补充阻塞说明"));
        if (work && (!latestWork || work.date>latestWork.date ||
            (work.date===latestWork.date && work.updatedAt>latestWork.updatedAt))) {
          latestWork = {...work,taskTitle:task.title};
        }
        finalTasks.push([work?.date || latestRecord?.date || "",...taskIdentity(machine,task,station),work?.work || "",
          data.statuses[status],remaining,proof ? [proof.date,acceptance[proof.acceptanceOutcome],proof.acceptanceEvidence]
            .filter(Boolean).join(" · ") : ""]);
      }
      summary.push([project.name,machine.code,machine.name,active.length,counts.done,counts.doing,counts.verify,counts.blocked,
        latestWork ? latestWork.date+" · "+latestWork.taskTitle+"："+latestWork.work : "",concerns.join("\n")]);
    }

    const history = source.machineProgress.slice().sort((a,b)=>
      byCode(machines.get(a.machineId).code,machines.get(b.machineId).code) ||
      a.date.localeCompare(b.date) || (tasks.get(a.taskId).order || 0)-(tasks.get(b.taskId).order || 0)
    ).map(row=>{
      const task = tasks.get(row.taskId);
      const machine = machines.get(row.machineId);
      return [row.date,...taskIdentity(machine,task,stations.get(task.stationId) || task.stationLabel),row.work || "",
        data.statuses[row.status],issue(row,row.status),row.plan || ""];
    });
    return {
      projectId, projectName:project.name, projectCode:project.projectCode || "", date, conclusion,
      firstDay:actualDates.reduce((first,day)=>!first || day<first ? day : first,""),lastDay,
      rows:{summary,finalTasks,history}, sourceHash:await signature(source),
    };
  }

  async function saveFinal(db,draft) {
    const current = projectRows(db,draft.projectId);
    if (await signature(current)!==draft.sourceHash) throw Error("项目记录已变化，请重新生成总结预览。");
    db.projectClosures = db.projectClosures.filter(row=>row.projectId!==draft.projectId);
    db.projectClosures.push({...draft,savedAt:new Date().toISOString()});
  }

  async function clean(db,projectId,confirmation) {
    const final = savedFor(db,projectId);
    if (!final?.savedAt || final.cleanedAt) throw Error("请先保存项目最终总结。");
    const source = projectRows(db,projectId);
    if (confirmation!==source.projects[0].name.trim()) throw Error("输入的项目名称不一致。");
    if (await signature(source)!==final.sourceHash) throw Error("项目记录已变化。请重新生成并保存最终总结后再清理。");
    for (const [key,rows] of Object.entries(source)) {
      const remove = new Set(rows);
      db[key] = db[key].filter(row=>!remove.has(row));
    }
    final.cleanedAt = new Date().toISOString();
    return source.machineTasks.map(row=>row.id);
  }

  global.ProjectClose = {prepare,saveFinal,clean,savedFor};
})(globalThis);
