((global) => {
  "use strict";

  const data = global.MachineData;
  const format="vision-workbench/project-backup";
  const labels={
    projects:"项目", stations:"工位", machines:"机台", machineTasks:"调试任务", machineProgress:"机台进度",
    tickets:"故障工单", tasks:"工位任务", records:"现场记录", versions:"历史日报", machineEditions:"日报定稿",
  };
  const collections=Object.keys(labels);
  const idOK=value=>typeof value==="string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
  const nonempty=value=>typeof value==="string" && value.trim().length>0;
  const dateOK=value=>typeof value==="string" && data.validDate(value);
  const stampOK=value=>typeof value==="string" && Number.isFinite(Date.parse(value));
  const object=value=>value !== null && typeof value==="object" && !Array.isArray(value);
  const isTaskState=value=>Object.hasOwn(data.statuses,value);
  const optionalStrings=(row,...fields)=>fields.every(field=>row[field]===undefined || typeof row[field]==="string");
  const key=(name,row)=>name==="machineProgress" ? row.taskId+"|"+row.date : row.id;
  const same=(a,b)=>canonical(a)===canonical(b);
  function canonical(value) {
    if (Array.isArray(value)) return "["+value.map(canonical).join(",")+"]";
    if (object(value)) return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",")+"}";
    return JSON.stringify(value);
  }
  const scopeOwns=(scope,projectId,machineIds)=>scope &&
    (!scope.projectId || scope.projectId===projectId) && (scope.machineId ? machineIds.has(scope.machineId) : scope.projectId===projectId);
  const ticketStates=["待排查","处理中","待验证","已解决","暂缓"];
  const recordTypes=["station","check","issue","parameter","test"];
  const recordStates=["planned","doing","verify","done","open","resolved"];

  function projectRows(db, projectId) {
    const project=db.projects.find(row=>row.id===projectId);
    if (!project) throw Error("所选项目已不存在。");
    const payload={projects:[project]};
    for (const name of ["stations","machines","machineTasks","machineProgress","records","versions"]) {
      payload[name]=db[name].filter(row=>row.projectId===projectId);
    }
    const stationIds=new Set(payload.stations.map(row=>row.id));
    const machineIds=new Set(payload.machines.map(row=>row.id));
    for (const name of ["tickets","tasks"]) payload[name]=db[name].filter(row=>stationIds.has(row.stationId));
    payload.machineEditions=db.machineEditions.filter(row=>scopeOwns(row.scope,projectId,machineIds));
    return payload;
  }

  function exportProject(db, projectId) {
    const file={format,version:1,createdAt:new Date().toISOString(),data:projectRows(db,projectId)};
    validate(file);
    return file;
  }

  function validate(file) {
    if (!object(file) || file.format!==format || file.version!==1 || !object(file.data)) {
      throw Error("文件格式不匹配，请选择本工作台生成的项目备份。");
    }
    function inspect(value,depth=0) {
      if (depth>22) throw Error("备份数据嵌套过深。");
      if (!value || typeof value!=="object") return;
      for (const prop of Object.keys(value)) {
        if (["__proto__","constructor","prototype"].includes(prop)) throw Error("备份含不安全的字段名称。");
        inspect(value[prop],depth+1);
      }
    }
    inspect(file);
    const rows=file.data;
    const bad=name=>{ throw Error(labels[name]+"存在格式错误、重复标识或越界引用。"); };
    const ids={};
    for (const name of collections) {
      if (!Array.isArray(rows[name])) bad(name);
      ids[name]=new Set();
      for (const row of rows[name]) {
        if (!object(row) || (name!=="machineProgress" ? !idOK(row.id) : !idOK(row.taskId) || !dateOK(row.date))) bad(name);
        const identity=key(name,row);
        if (ids[name].has(identity)) bad(name);
        ids[name].add(identity);
      }
    }
    if (rows.projects.length!==1 || !nonempty(rows.projects[0].name)) bad("projects");
    const projectId=rows.projects[0].id, byTask=new Map(rows.machineTasks.map(row=>[row.id,row]));
    const scopeKeys=new Set();
    const machineCodes=new Set();
    for (const row of rows.machines) {
      if (row.projectId!==projectId || !nonempty(row.code) || !nonempty(row.name) ||
        !Object.hasOwn(data.machineStates,row.status) || machineCodes.has(row.code.trim().toUpperCase())) bad("machines");
      machineCodes.add(row.code.trim().toUpperCase());
      if ((row.createdAt && !stampOK(row.createdAt)) ||
        (row.noWorkDates !== undefined && (!Array.isArray(row.noWorkDates) || row.noWorkDates.some(day=>!dateOK(day)))) ||
        !optionalStrings(row,"name","code","owner","type","stage","notes","publicCode","publicLabel","publicOwner")) bad("machines");
      if (row.milestones !== undefined && (!Array.isArray(row.milestones) ||
        new Set(row.milestones.map(node=>node?.id)).size!==row.milestones.length ||
        row.milestones.some(node=>!object(node) || !idOK(node.id) || !nonempty(node.title) || !dateOK(node.dueDate) ||
          !["planned","blocked","done"].includes(node.status) || !optionalStrings(node,"result","completedDate") ||
          (node.status==="done" && (!dateOK(node.completedDate) || !nonempty(node.result)))))) bad("machines");
    }
    for (const row of rows.stations) if (row.projectId!==projectId || !nonempty(row.name)) bad("stations");
    for (const row of rows.machineTasks) {
      if (row.projectId!==projectId || !ids.machines.has(row.machineId) || !nonempty(row.title) ||
        (row.stationId && !ids.stations.has(row.stationId)) || !isTaskState(row.status) ||
        (row.createdAt && !stampOK(row.createdAt)) || (row.archivedAt && !stampOK(row.archivedAt)) ||
        (row.order!==undefined && (!Number.isSafeInteger(row.order) || row.order<0)) ||
        !optionalStrings(row,"stationLabel","acceptanceCriteria","publicLabel") ||
        (row.statusHistory && (!Array.isArray(row.statusHistory) || row.statusHistory.some(e=>
          !object(e) || !dateOK(e.date) || !isTaskState(e.status) || !stampOK(e.updatedAt))))) bad("machineTasks");
      if (row.planReviews && (!object(row.planReviews) || Object.entries(row.planReviews).some(([day,item])=>
        !dateOK(day) || !object(item) || !dateOK(item.sourceDate) || !["accepted","skipped"].includes(item.state) ||
        typeof item.text!=="string"))) bad("machineTasks");
    }
    for (const row of rows.machineProgress) {
      if (row.projectId!==projectId || row.machineId!==byTask.get(row.taskId)?.machineId || !isTaskState(row.status) ||
        !stampOK(row.createdAt) || !stampOK(row.updatedAt) ||
        Object.keys(data.progressFields).some(field=>row[field]!==undefined && typeof row[field]!=="string")) bad("machineProgress");
    }
    for (const row of rows.tickets) {
      if (!ids.stations.has(row.stationId) || !nonempty(row.title) || !Number.isSafeInteger(row.number) ||
        !stampOK(row.time) || !stampOK(row.updated) || !ticketStates.includes(row.status) ||
        !optionalStrings(row,"impact","cause","process","solution","verification") ||
        (row.machineTaskId && !ids.machineTasks.has(row.machineTaskId))) bad("tickets");
      if (row.results!==undefined && (!object(row.results) || Object.values(row.results).some(entry=>
        !object(entry) || !optionalStrings(entry,"note","outcome") || (entry.at && !stampOK(entry.at))))) bad("tickets");
      if (row.path && (!Array.isArray(row.path) || !row.path.length || !object(row.results) ||
        row.path.some(step=>!object(step) || !idOK(step.id) || !nonempty(step.title) || !nonempty(step.layer)))) bad("tickets");
    }
    for (const row of rows.tasks) if (!ids.stations.has(row.stationId) || !dateOK(row.date) || !nonempty(row.title)) bad("tasks");
    for (const row of rows.records) {
      if (row.projectId!==projectId || !dateOK(row.date) || !nonempty(row.title) ||
        !recordTypes.includes(row.type) || !recordStates.includes(row.status) ||
        !optionalStrings(row,"detail","problem","result","next","plan","action","resource") ||
        (row.stationId && !ids.stations.has(row.stationId)) ||
        (row.machineTaskId && !ids.machineTasks.has(row.machineTaskId))) bad("records");
    }
    for (const row of rows.versions) {
      if (row.projectId!==projectId || !dateOK(row.date) || !["pm","lead"].includes(row.kind) ||
        (row.stationId && !ids.stations.has(row.stationId)) || !Array.isArray(row.fields) ||
        row.fields.some(field=>!object(field) || typeof field.label!=="string" || typeof field.value!=="string") ||
        !stampOK(row.savedAt) || !Number.isSafeInteger(row.number)) bad("versions");
    }
    for (const row of rows.machineEditions) {
      const scalarRows=value=>Array.isArray(value) && value.every(row=>Array.isArray(row) && row.length===10 &&
        row.every(cell=>typeof cell==="string" || typeof cell==="number"));
      if (!scopeOwns(row.scope,projectId,ids.machines) || !dateOK(row.scope.date) ||
        !Number.isSafeInteger(row.number) || row.number<1 || !stampOK(row.savedAt) ||
        typeof row.text!=="string" || !scalarRows(row.rows?.summary) || !scalarRows(row.rows?.detail) ||
        row.rows.detail.some(line=>line[0]!==row.scope.date)) bad("machineEditions");
      const keys = row.rows.detailKeys;
      if (keys!==undefined && (!Array.isArray(keys) || keys.length!==row.rows.detail.length ||
          new Set(keys).size!==keys.length || keys.some(key=>typeof key!=="string" || !/^(task|machine):[A-Za-z0-9_-]{1,100}$/.test(key)))) {
        bad("machineEditions");
      }
      const versionKey=global.MachineWorkflow.scopeKey(row.scope)+"|"+row.number;
      if (scopeKeys.has(versionKey)) bad("machineEditions");
      scopeKeys.add(versionKey);
    }
    return rows;
  }

  function preview(db, file) {
    const rows=validate(file);
    const projectId=rows.projects[0].id;
    const existing=Object.fromEntries(collections.map(name=>[name,new Map(db[name].map(row=>[key(name,row),row]))]));
    const additions=Object.fromEntries(collections.map(name=>[name,[]]));
    const counts=Object.fromEntries(collections.map(name=>[name,{add:0,same:0,conflict:0}]));
    const items=[];
    const taskTitles=new Map(rows.machineTasks.map(row=>[row.id,row.title]));
    function note(name,row,state,reason="") {
      counts[name][state]++;
      const title=row.name || row.title ||
        (name==="machineProgress" ? taskTitles.get(row.taskId) : "") ||
        (row.number ? "第 "+row.number+" 版" : row.id);
      items.push({name,state,reason,title,when:row.date || row.scope?.date || ""});
    }
    const machineCodes=new Map(db.machines.filter(row=>row.projectId===projectId).map(row=>[row.code.trim().toUpperCase(),row.id]));
    const ticketNumbers=new Set(db.tickets.map(row=>row.number));
    const editions=new Set(db.machineEditions.map(row=>global.MachineWorkflow.scopeKey(row.scope)+"|"+row.number));
    const usable={stations:new Set(),machines:new Set(),machineTasks:new Set()};
    const isOwn=(name,row)=>name==="projects" || (row.projectId===projectId) ||
      (["tickets","tasks"].includes(name) && existing.stations.get(row.stationId)?.projectId===projectId) ||
      (name==="machineEditions" && scopeOwns(row.scope,projectId,new Set(db.machines.filter(m=>m.projectId===projectId).map(m=>m.id))));
    const linksSafe=(name,row)=>{
      if (name==="machineTasks") return usable.machines.has(row.machineId) && (!row.stationId || usable.stations.has(row.stationId));
      if (name==="machineProgress") return usable.machineTasks.has(row.taskId) && usable.machines.has(row.machineId);
      if (["tickets","tasks"].includes(name)) return usable.stations.has(row.stationId) &&
        (!row.machineTaskId || usable.machineTasks.has(row.machineTaskId));
      if (["records","versions"].includes(name)) return (!row.stationId || usable.stations.has(row.stationId)) &&
        (!row.machineTaskId || usable.machineTasks.has(row.machineTaskId));
      if (name==="machineEditions") return !row.scope.machineId || usable.machines.has(row.scope.machineId);
      return true;
    };
    for (const name of collections) {
      for (const row of rows[name]) {
        const current=existing[name].get(key(name,row));
        if (!linksSafe(name,row)) { note(name,row,"conflict","依赖记录无法安全关联"); continue; }
        if (current) {
          const compatible=isOwn(name,current) && (name!=="machineTasks" || current.machineId===row.machineId);
          const identical=compatible && same(current,row);
          note(name,row,identical ? "same" : "conflict",identical ? "" : "当前记录与备份不同");
          if (compatible) usable[name]?.add(row.id);
          continue;
        }
        if ((name==="machines" && machineCodes.has(row.code.trim().toUpperCase())) ||
          (name==="tickets" && ticketNumbers.has(row.number)) ||
          (name==="machineEditions" && editions.has(global.MachineWorkflow.scopeKey(row.scope)+"|"+row.number))) {
          note(name,row,"conflict","已有记录使用相同编号");
          continue;
        }
        usable[name]?.add(row.id);
        note(name,row,"add");
        additions[name].push(row);
        if (name==="machines") machineCodes.set(row.code.trim().toUpperCase(),row.id);
        if (name==="tickets") ticketNumbers.add(row.number);
      }
    }
    const signature=canonical([counts,collections.map(name=>additions[name].map(row=>key(name,row)))]);
    return {project:rows.projects[0],counts,additions,items,signature};
  }

  function restore(db,file,expectedSignature) {
    const plan=preview(db,file);
    if (plan.signature!==expectedSignature) throw Error("恢复范围已变化，请重新选择备份文件并预览。");
    for (const name of collections) db[name].push(...structuredClone(plan.additions[name]));
  }

  global.MachineBackup={labels,projectRows,canonical,exportProject,preview,restore};
})(globalThis);
