((global) => {
  "use strict";

  const statuses = { todo: "未开始", doing: "进行中", verify: "待验证", done: "已完成", blocked: "阻塞" };
  const machineStates = { idle: "未开始", active: "调试中", verify: "待验收", complete: "已完成", blocked: "阻塞" };
  const progressFields = {
    work: "今日工作", problem: "当前问题", plan: "明日计划", status: "任务状态",
    waitingFor: "在等谁", needs: "需要什么", followUp: "下次跟进时间",
    acceptanceOutcome: "验收结论", acceptanceEvidence: "验收结果",
    shareWork: "对外工作摘要", shareIssue: "对外问题摘要", sharePlan: "对外下一步",
  };
  const coordinationFields = ["waitingFor", "needs", "followUp"];
  const clock = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });
  const today = () => clock.format(new Date());
  const compare = (a, b) => String(a || "").localeCompare(String(b || ""), "zh-CN", { numeric: true });
  const dateFrom = stamp => stamp ? clock.format(new Date(stamp)) : "";
  const validDate = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(value + "T00:00:00Z");
    return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === value;
  };

  function normalize(db) {
    db.machines ??= [];
    db.machineTasks ??= [];
    db.machineProgress ??= [];
    db.machineTemplates ??= [];
    db.machineEditions ??= [];
    db.projectClosures ??= [];
    return db;
  }

  function recordFor(db, taskId, date) {
    return (db.machineProgress || []).find(row => row.taskId === taskId && row.date === date);
  }

  function tasksFor(db, machineId) {
    return (db.machineTasks || []).filter(task => task.machineId === machineId).sort((a,b) =>
      (a.order || 0) - (b.order || 0) || compare(a.createdAt, b.createdAt) || compare(a.id,b.id));
  }

  function statusEvents(db, task) {
    const events = [...(task.statusHistory || [])];
    for (const row of db.machineProgress || []) {
      if (row.taskId === task.id) events.push(row);
    }
    if (!task.statusHistory?.length) {
      events.push({ date: dateFrom(task.createdAt), updatedAt: task.createdAt, status: task.initialStatus || task.status });
    }
    return events.sort((a,b) => compare(a.date,b.date) || compare(a.updatedAt,b.updatedAt));
  }

  function statusAt(db, task, date) {
    return statusEvents(db,task).findLast(row=>row.date<=date)?.status || "todo";
  }

  function progressValues(values) {
    const fields = Object.fromEntries(Object.keys(progressFields).map(key => [key, String(values?.[key] || "").trim()]));
    if (fields.status !== "blocked") {
      for (const key of coordinationFields) fields[key] = "";
    }
    return fields;
  }

  function recordVersion(record) {
    return record ? JSON.stringify([record.updatedAt, progressValues(record)]) : "";
  }

  function coordinationText(record) {
    return coordinationFields.filter(key => record?.[key])
      .map(key => progressFields[key] + " " + (key === "followUp" ? record[key].replace("T", " ") : record[key])).join("，");
  }

  function setNoWork(db, machineId, date, marked) {
    const machine = db.machines.find(row => row.id === machineId);
    if (!machine || !validDate(date) || date > today()) throw Error("机台或日期无效。");
    if (marked && db.machineProgress.some(row => row.machineId === machineId && row.date === date)) {
      throw Error("该机台当天已有记录，可继续补充进度。");
    }
    const dates = (machine.noWorkDates || []).filter(day => day !== date);
    machine.noWorkDates = marked ? [...dates, date].sort() : dates;
  }

  function acceptanceFor(task, record, date) {
    if (record?.acceptanceOutcome && record.acceptanceStandard) return record.acceptanceStandard;
    if (record?.status === "done") return record.acceptanceStandard || "";
    if (task.acceptanceSetAt && dateFrom(task.acceptanceSetAt)>date) return "";
    return task.acceptanceCriteria || "";
  }

  function saveProgress(db, taskId, values, timestamp = new Date().toISOString()) {
    const task = db.machineTasks.find(item => item.id === taskId);
    if (!task || task.archivedAt) throw Error("该任务已删除，历史记录可查询。");
    if (!validDate(values.date) || values.date > today()) throw Error("请选择今天或更早的日期。");
    if (!Object.hasOwn(statuses, values.status)) throw Error("请选择有效任务状态。");
    const old = recordFor(db, taskId, values.date);
    const fields = progressValues(values);
    const acceptanceStandard = acceptanceFor(task,old,values.date);
    if (acceptanceStandard && fields.status === "done" &&
      (fields.acceptanceOutcome !== "pass" || !fields.acceptanceEvidence)) {
      throw Error("请填写验收结果并确认通过，再将任务标为已完成。");
    }
    if (!["", "pass", "fail", "pending"].includes(fields.acceptanceOutcome)) throw Error("请选择有效验收结论。");
    const row = {
      date: values.date, projectId: task.projectId, machineId: task.machineId, taskId,
      ...fields, acceptanceStandard, createdAt: old?.createdAt || timestamp, updatedAt: timestamp,
    };
    if (old) db.machineProgress[db.machineProgress.indexOf(old)] = row;
    else db.machineProgress.push(row);
    const machine = db.machines.find(item => item.id === task.machineId);
    if (machine?.noWorkDates?.includes(values.date)) setNoWork(db, task.machineId, values.date, false);
    task.status = statusAt(db, task, today());
    return row;
  }

  function scope(db, date, projectId = "", machineId = "") {
    const projects = new Map(db.projects.map(project => [project.id, project]));
    const stations = new Map(db.stations.map(station => [station.id, station]));
    const records = new Map((db.machineProgress || []).filter(row => row.date === date).map(row => [row.taskId,row]));
    const loggedMachines = new Set([...records.values()].map(row => row.machineId));
    const latest = new Map();
    for (const row of db.machineProgress || []) {
      if (row.date <= date && (!latest.has(row.taskId) || latest.get(row.taskId).date < row.date)) latest.set(row.taskId,row);
    }
    return (db.machines || []).filter(machine =>
      (!projectId || machine.projectId === projectId) && (!machineId || machine.id === machineId) &&
      (!machine.createdAt || dateFrom(machine.createdAt) <= date || loggedMachines.has(machine.id))
    ).sort((a,b) =>
      compare(projects.get(a.projectId)?.name, projects.get(b.projectId)?.name) ||
      compare(a.code, b.code)
    ).map(machine => {
      const tasks = tasksFor(db, machine.id).filter(task =>
        records.has(task.id) || ((!task.createdAt || dateFrom(task.createdAt) <= date) &&
          (!task.archivedAt || dateFrom(task.archivedAt) > date))
      ).map(task => ({
        task,
        record: records.get(task.id),
        latestRecord: latest.get(task.id),
        station: stations.get(task.stationId)?.name || task.stationLabel || "",
        status: statusAt(db, task, date),
      }));
      const counts = { todo: 0, doing: 0, verify: 0, done: 0, blocked: 0 };
      for (const entry of tasks) counts[entry.status]++;
      const noWork = machine.noWorkDates?.includes(date) && !tasks.some(entry => entry.record);
      return { machine, project: projects.get(machine.projectId), tasks, counts, noWork };
    });
  }

  function closingItems(group, date) {
    if (group.noWork) return [];
    const items = [];
    const missingDay = date === today() ? "今日未填写" : "所选日期未填写";
    for (const entry of group.tasks) {
      const { task, record, latestRecord, status } = entry;
      if (task.archivedAt && dateFrom(task.archivedAt) <= date) continue;
      const missing = [];
      if (!record && status !== "done") missing.push(missingDay);
      if (status === "blocked" && !latestRecord?.problem) {
        missing.push("阻塞缺少说明");
      }
      if (status === "verify" && !record?.plan) missing.push("待验证缺少下一步");
      if (missing.length) items.push({ task, missing });
    }
    return items;
  }

  function summaryFor(group) {
    const logs = group.tasks.filter(entry => entry.record);
    const progress = logs.filter(entry => entry.record.work)
      .map(entry => entry.task.title + "：" + entry.record.work).join("\n");
    const concerns = logs.map(entry => {
      const details = [entry.record.problem, entry.status === "blocked" ? coordinationText(entry.record) : ""].filter(Boolean);
      return details.length ? entry.task.title + "：" + details.join("；") : "";
    }).filter(Boolean).join("\n");
    return { progress: logs.length ? progress : group.noWork ? "今日无安排" : "未填写", concerns, recordCount: logs.length };
  }

  function summarize(groups, date) {
    const work = [], problems = [], plans = [];
    for (const { project, machine, tasks, noWork } of groups) {
      const name = [project?.name, machine.code, machine.name].filter(Boolean).join(" ");
      if (noWork) work.push("· " + name + "｜今日无安排");
      const format = (entry, value) => "· " + name + "｜" + entry.task.title + "：" + value.replace(/\s+/g, " ").trim();
      for (const entry of tasks) {
        if (entry.record?.work) work.push(format(entry, entry.record.work));
        const coordination = entry.status === "blocked" ? coordinationText(entry.latestRecord) : "";
        if ((entry.latestRecord?.problem || coordination) && entry.status !== "done" &&
          (!entry.task.archivedAt || dateFrom(entry.task.archivedAt) > date)) {
          const firstReported = entry.latestRecord.date !== date ? "（" + entry.latestRecord.date + " 记录）" : "";
          problems.push(format(entry, [entry.latestRecord.problem, coordination].filter(Boolean).join("；") + firstReported));
        }
        if (entry.record?.plan) plans.push(format(entry, entry.record.plan));
      }
    }
    return [
      "工程进度日报｜" + date,
      "今日工作\n" + (work.join("\n") || "该日期暂无已填写的工作进展。"),
      ...(problems.length ? ["当前问题\n" + problems.join("\n")] : []),
      "明日计划\n" + (plans.join("\n") || "该日期暂无已填写的明日计划。"),
    ].join("\n\n");
  }

  global.MachineData = {
    statuses, machineStates, today, dateFrom, validDate, normalize, recordFor, tasksFor, statusAt, statusEvents, saveProgress, acceptanceFor,
    scope, summarize, progressFields, progressValues, recordVersion, coordinationText, setNoWork, closingItems, summaryFor,
  };
})(globalThis);
