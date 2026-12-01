((global) => {
  "use strict";

  const data = global.MachineData;
  const nodeStates = { planned:"待完成", blocked:"阻塞", done:"已完成" };
  const urgency = { blocked:"阻塞", overdue:"逾期", soon:"临近到期" };
  const urgencyOrder = ["blocked","overdue","soon"];
  const text = value => typeof value === "string" ? value.trim() : "";
  const calendar = day=>new Date(day+"T00:00:00Z");
  const days = (from,to)=>Math.round((calendar(to)-calendar(from))/86400000);

  function nodeRisk(node, day) {
    if (node.status==="done") return "";
    if (node.status==="blocked") return "blocked";
    const gap=days(day,node.dueDate);
    return gap<0 ? "overdue" : gap<=3 ? "soon" : "";
  }

  function saveNode(db, machineId, id, values) {
    const machine=db.machines.find(row=>row.id===machineId);
    if (!machine) throw Error("机台已不存在，请刷新。");
    const old=(machine.milestones || []).find(row=>row.id===id);
    if (id && !old) throw Error("节点已变更，请刷新。");
    const title=text(values.title), result=text(values.result);
    if (!title || !data.validDate(values.dueDate) || !Object.hasOwn(nodeStates,values.status)) {
      throw Error("请填写节点名称、计划日期和状态。");
    }
    const completedDate=values.status==="done" ? values.completedDate : "";
    if (values.status==="done" && (!result || !data.validDate(completedDate) || completedDate>data.today())) {
      throw Error("完成节点前请填写实际结果和实际完成日期。");
    }
    const updatedAt=new Date().toISOString();
    const row={id:old?.id || crypto.randomUUID(),title,dueDate:values.dueDate,status:values.status,completedDate,result,
      createdAt:old?.createdAt || updatedAt, updatedAt};
    machine.milestones=[...(machine.milestones || []).filter(entry=>entry.id!==row.id),row];
  }

  function alerts(groups, day) {
    return groups.flatMap(({machine,project})=>(machine.milestones || []).map(node=>({
      node,machine,project,level:nodeRisk(node,day),
    })).filter(row=>row.level)).sort((a,b)=>urgencyOrder.indexOf(a.level)-urgencyOrder.indexOf(b.level) ||
      a.node.dueDate.localeCompare(b.node.dueDate));
  }

  function handoff(group) {
    if (!group) return [];
    const rows=[];
    for (const entry of group.tasks) {
      const {task,status,latestRecord}=entry;
      if (task.archivedAt || status==="done") continue;
      const todayPlan=task.planReviews?.[data.today()];
      const next=todayPlan?.state==="accepted" && todayPlan.sourceDate >= (latestRecord?.date || "") ?
        todayPlan.text : (todayPlan?.state==="skipped" && todayPlan.sourceDate === latestRecord?.date ? "" : latestRecord?.plan);
      rows.push({task,status,record:latestRecord,next,coordination:status==="blocked" ? data.coordinationText(latestRecord) : ""});
    }
    return rows.sort((a,b)=>["blocked","verify","doing","todo"].indexOf(a.status)-["blocked","verify","doing","todo"].indexOf(b.status));
  }

  function references(db, group, onlyTask) {
    const taskIds=new Set(onlyTask ? [onlyTask] : db.machineTasks.filter(t=>t.machineId===group.machine.id).map(t=>t.id));
    return [
      ...db.tickets.filter(t=>taskIds.has(t.machineTaskId)).map(t=>({ label:"故障工单", name:t.title, href:"#ticket/"+encodeURIComponent(t.id) })),
      ...db.records.filter(row=>taskIds.has(row.machineTaskId)).map(row=>({
        label:row.type==="test" ? "测试验收" : row.type==="parameter" ? "参数变更" : "现场记录",
        name:row.title, href:"report-center.html?record="+encodeURIComponent(row.id)+"&project="+encodeURIComponent(row.projectId),
      })),
    ];
  }

  function search(db, options) {
    const machines=new Map(db.machines.map(row=>[row.id,row]));
    const tasks=new Map(db.machineTasks.map(row=>[row.id,row]));
    const stations=new Map(db.stations.map(row=>[row.id,row]));
    const projects=new Map(db.projects.map(row=>[row.id,row]));
    const tokens=text(options.query).toLowerCase().split(/\s+/).filter(Boolean);
    const matches=[];
    function record(context) {
      const {date,projectId,taskId,title,detail,kind,url}=context;
      const machine=machines.get(tasks.get(taskId)?.machineId);
      const project=projects.get(projectId);
      if (!date || !project || (options.project && options.project!==projectId) ||
        (options.type && options.type!==machine?.type) || (options.from && date<options.from) ||
        (options.until && date>options.until) || (options.kind && options.kind!==kind)) return;
      const fields=[title,...detail,project.name,machine?.name,machine?.code,machine?.type,tasks.get(taskId)?.title];
      if (!tokens.every(token=>fields.some(field=>text(field).toLowerCase().includes(token)))) return;
      const highlighted=detail.filter(Boolean).find(field=>tokens.some(token=>text(field).toLowerCase().includes(token)));
      const summary=highlighted || detail.find(Boolean) || "";
      matches.push({date,project,machine,title,summary,kind,url});
    }
    for (const ticket of db.tickets) {
      record({date:ticket.time?.slice(0,10),projectId:stations.get(ticket.stationId)?.projectId,
        taskId:ticket.machineTaskId,title:ticket.title,kind:"故障工单",url:"#ticket/"+encodeURIComponent(ticket.id),
        detail:[ticket.verification,ticket.solution,ticket.rootCause,ticket.cause,ticket.process,ticket.impact,ticket.status,
          ...Object.values(ticket.results || {}).map(row=>text(row.note))]});
    }
    for (const row of db.records) {
      if (!["parameter","test"].includes(row.type)) continue;
      record({date:row.date,projectId:row.projectId,taskId:row.machineTaskId,title:row.title,
        kind:row.type==="test" ? "测试验收" : "参数变更",
        detail:[row.result,row.detail,row.problem,row.next,row.plan,row.action],
        url:"report-center.html?record="+encodeURIComponent(row.id)+"&project="+encodeURIComponent(row.projectId)});
    }
    for (const row of db.machineProgress) {
      const task=tasks.get(row.taskId);
      if (!task) continue;
      record({date:row.date,projectId:row.projectId,taskId:row.taskId,title:task.title,
        kind:"机台进度",detail:[row.acceptanceEvidence,row.acceptanceStandard,row.problem,row.work,row.plan],
        url:"#machine/"+encodeURIComponent(row.machineId)+"/"+row.date});
    }
    return matches.sort((a,b)=>b.date.localeCompare(a.date) || a.title.localeCompare(b.title,"zh-CN"));
  }

  const shanghaiMinute = new Intl.DateTimeFormat("sv-SE",{
    timeZone:"Asia/Shanghai",dateStyle:"short",timeStyle:"short",
  });

  function followUps(groups, now=new Date()) {
    const minute = shanghaiMinute.format(now).replace(" ","T");
    const day = minute.slice(0,10);
    const rows = [];
    for (const {machine,project,tasks} of groups) {
      for (const {task,status,latestRecord:record} of tasks) {
        const due = record?.followUp;
        if (status!=="blocked" || task.archivedAt || record?.status!=="blocked" ||
            !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(due || "") ||
            !global.MachineData.validDate(due.slice(0,10)) || due.slice(0,10)>day) continue;
        rows.push({machine,project,task,record,due,overdue:due<minute});
      }
    }
    return rows.sort((a,b)=>a.due.localeCompare(b.due));
  }

  function publicGroups(db, groups) {
    const projectCode=new Map(db.projects.map((p,i)=>[p.id,"项目 "+String(i+1).padStart(2,"0")]));
    const machineCode=new Map(db.machines.map((m,i)=>[m.id,"M"+String(i+1).padStart(2,"0")]));
    const share = row => row && {date:row.date,work:text(row.shareWork),problem:text(row.shareIssue),plan:text(row.sharePlan)};
    return groups.map(group=>{
      const {project,machine,tasks}=group;
      return {counts:group.counts,noWork:group.noWork,
        project:{id:project?.id,name:[text(project?.publicLabel) || projectCode.get(project?.id),text(project?.publicCustomer)].filter(Boolean).join(" / ")},
        machine:{id:machine.id,code:text(machine.publicCode) || machineCode.get(machine.id),
          name:[text(machine.publicLabel),text(machine.publicOwner)].filter(Boolean).join(" / ") || "机台"},
        tasks:tasks.map((entry,i)=>({
          task:{id:entry.task.id,title:text(entry.task.publicLabel) || "任务 "+String(i+1).padStart(2,"0"),archivedAt:entry.task.archivedAt},
          station:"",status:entry.status,record:share(entry.record),latestRecord:share(entry.latestRecord),
        })),
      };
    });
  }

  global.MachineOperations={nodeStates,urgency,nodeRisk,saveNode,alerts,handoff,references,search,followUps,publicGroups};
})(globalThis);
