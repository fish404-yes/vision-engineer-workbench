/* Report dates are local calendar dates (YYYY-MM-DD). This module never writes source data. */
(function () {
  "use strict";

  const missing = "待补充";
  const statusLabels = { green: "正常", yellow: "风险", red: "阻塞", unknown: "待确认" };
  const text = value => String(value ?? "").trim();
  const oneLine = value => text(value).replace(/\s+/g, " ");
  const distinct = values => [...new Set(values.map(text).filter(Boolean))];
  const lines = values => distinct(values).join("\n") || missing;
  const completionDate = record => record.completedDate || record.date;
  const closed = record => record.status === "done" || record.status === "resolved";

  function confirmedProgress(value) {
    const number = text(value).replace(/[%％]$/, "").trim();
    if (!/^\d+(\.\d+)?$/.test(number) || Number(number) > 100) return "";
    return Number(number) + "%";
  }

  function visibleSnapshot(item, date) {
    return !item.updatedDate || item.updatedDate <= date;
  }

  function describe(record, stations, includeDetail = true) {
    const station = stations.find(item => item.id === record.stationId);
    const name = station ? station.name + " · " : "";
    const detail = includeDetail && text(record.detail) ? "（" + oneLine(record.detail) + "）" : "";
    return name + (text(record.title) || missing) + detail;
  }

  function issueAction(record) {
    return [record.action, record.next].map(text).find(Boolean) || "";
  }

  function getRisk(project, stations, records, date) {
    const explicit = project.risk;
    const active = records.filter(record => record.status !== "planned" && (!closed(record) || completionDate(record) > date));
    const blocked = active.find(record => record.risk === "blocked");
    if (blocked) return { status: "red", reason: describe(blocked, stations, false) };
    if (explicit === "red") return { status: "red", reason: text(project.riskNote) || "已确认阻塞，原因待补充" };

    // The project delivery date is a milestone. A past date alone does not establish slippage.
    const progress = confirmedProgress(project.progress);
    if (project.deadline && project.updatedDate > project.deadline && progress && progress !== "100%") {
      return { status: "red", reason: "交付计划日为 " + project.deadline + "，" + project.updatedDate + " 确认的进度为 " + progress };
    }

    if (explicit === "yellow") return { status: "yellow", reason: text(project.riskNote) || "已确认风险，处置方案待补充" };
    const potential = active.filter(record => record.risk === "potential");
    const mitigated = potential.find(record => issueAction(record));
    if (mitigated) return { status: "yellow", reason: describe(mitigated, stations, false) + "；处理计划：" + issueAction(mitigated) };
    if (potential.length) return { status: "unknown", reason: describe(potential[0], stations, false) + "；应对方案及影响待确认" };
    if (explicit === "green") return { status: "green", reason: "暂无重大风险" };

    const overdue = stations.find(station => visibleSnapshot(station, date) && station.planDate &&
      station.planDate < date && (!station.actualDate || station.actualDate > date));
    if (overdue) return { status: "unknown", reason: overdue.name + "已到计划日期，实际完成及交付影响待核实" };
    const completedOnSchedule = stations.length > 0 && stations.every(station =>
      station.actualDate && station.planDate && station.actualDate <= date && station.actualDate <= station.planDate);
    if (progress === "100%" && completedOnSchedule && !active.some(record => record.type === "issue")) {
      return { status: "green", reason: "暂无重大风险" };
    }
    if (project.deadline && date > project.deadline && progress !== "100%") {
      return { status: "unknown", reason: "交付计划日已过，实际交付情况待确认" };
    }
    return { status: "unknown", reason: text(project.riskNote) || "项目风险状态待确认" };
  }

  function collect(stations, records, date) {
    const active = records.filter(record => !closed(record));
    const done = records.filter(record => closed(record) && completionDate(record) === date);
    const issues = records.filter(record => record.type === "issue" &&
      record.status !== "planned" && (!closed(record) || completionDate(record) > date));
    const plans = active.filter(record => record.status === "planned");
    const groups = {
      done: distinct([...done.map(record => describe(record, stations)),
        ...stations.filter(station => station.actualDate === date).map(station => station.name + " · 工位完成")]),
      doing: distinct(active.filter(record => record.status === "doing").map(record => describe(record, stations))),
      verify: distinct(active.filter(record => record.status === "verify").map(record => describe(record, stations))),
      resolved: distinct(done.filter(record => record.type === "issue").map(record => describe(record, stations))),
      issues: distinct(issues.map(record => describe(record, stations))),
      next: distinct([...plans.map(record => describe(record, stations)),
        ...records.filter(record => !closed(record) || completionDate(record) === date)
          .map(record => text(record.next) && describe(record, stations, false) + " · " + record.next)])
    };
    return { active, done, issues, groups };
  }

  function stationLine(station, date) {
    const details = [];
    if (station.equipment) details.push(station.equipment);
    if (station.planDate) details.push("计划 " + station.planDate);
    if (station.actualDate && station.actualDate <= date) details.push("实际完成 " + station.actualDate);
    const progress = visibleSnapshot(station, date) && confirmedProgress(station.progress);
    details.push("进度 " + (progress || missing));
    return station.name + " · " + details.join("，");
  }

  function plainLanguage(value) {
    return oneLine(value)
      .replace(/\bROI\b/gi, "检测区域")
      .replace(/\bNG\b/gi, "不合格")
      .replace(/\bOK\b/gi, "合格")
      .replace(/误检率/g, "误判比例")
      .replace(/漏检率/g, "漏判比例");
  }

  function brief(value, limit = 44) {
    const chars = Array.from(plainLanguage(value) || missing);
    return chars.length > limit ? chars.slice(0, limit - 1).join("") + "…" : chars.join("");
  }

  function build(project, stationList, recordList, date, stationId = "") {
    project = project || {};
    const allStations = (stationList || []).filter(station => station.projectId === project.id);
    const projectRecords = (recordList || []).filter(record => record.projectId === project.id && record.date);
    const allRecords = projectRecords.filter(record => record.date <= date)
      .sort((a, b) => b.date.localeCompare(a.date));
    const stations = stationId ? allStations.filter(station => station.id === stationId) : allStations;
    const records = stationId ? allRecords.filter(record => record.stationId === stationId) : allRecords;
    // Current editable project fields cannot attest to conditions before their confirmation date.
    const facts = visibleSnapshot(project, date) ? project : {};
    const risk = getRisk(facts, allStations, allRecords, date);
    const progress = confirmedProgress(facts.progress) || missing;
    const statusLabel = statusLabels[risk.status];
    const selected = collect(stations, records, date);
    const { groups } = selected;
    const full = stationId ? collect(allStations, allRecords, date) : selected;
    const day = new Date(date + "T00:00:00Z");
    const tomorrow = Number.isFinite(day.valueOf()) ? new Date(day.valueOf() + 86400000).toISOString().slice(0, 10) : "";
    const tomorrowPlans = projectRecords.filter(record => record.status === "planned" && record.date === tomorrow);
    const tomorrowSelected = tomorrowPlans.filter(record => !stationId || record.stationId === stationId);
    const tomorrowLines = tomorrowSelected.map(record => describe(record, stations));
    const otherNext = distinct([...groups.next, stationId ? "" : facts.next]);
    groups.next = distinct([...tomorrowLines.map(line => tomorrow + " · " + line), ...otherNext]);

    const tests = records.filter(record => record.type === "test" && record.status !== "planned" &&
      (!closed(record) || completionDate(record) <= date));
    const results = tests.map(record => {
      const testDate = closed(record) ? completionDate(record) : record.date;
      const pending = record.status === "verify" ? "（待验证）" : "";
      return testDate + " · " + describe(record, stations, false) + "：" + (text(record.result) || missing) + pending;
    });
    const handling = selected.issues.map(record => describe(record, stations, false) + "：" + (text(record.action) || missing));
    const currentRecords = records.filter(record => !closed(record) || completionDate(record) === date);
    const resources = distinct([...currentRecords.map(record => record.resource), facts.request]);
    const pm = [
      ["客户及项目名称", lines([project.customer || "客户待补充", project.name || "项目待补充"]).replace("\n", " / ")],
      ["当前设备及工位", lines(stations.map(station => stationLine(station, date)))],
      ["今日完成工作", lines(groups.done)],
      ["正在进行的工作", lines(groups.doing)],
      ["待验证事项", lines(groups.verify)],
      ["未解决问题", lines(groups.issues)],
      ["问题处理进度", lines(handling)],
      ["今日已解决问题", lines(groups.resolved)],
      ["当前测试结果", lines(results)],
      ["风险和阻塞", statusLabel + " · " + risk.reason],
      ["明日工作计划", lines(tomorrowLines)],
      ["其他下一步工作", lines(otherNext)],
      ["需要协调的资源", lines(resources)]
    ];

    const sameDay = facts.updatedDate === date;
    const achievement = (sameDay && text(facts.achievement)) || full.groups.done[0];
    const topIssue = risk.status === "red" || risk.status === "yellow" ? risk.reason : full.groups.issues[0] || risk.reason;
    const next = text(facts.next) || (tomorrowPlans[0] && describe(tomorrowPlans[0], allStations, false)) || full.groups.next[0];
    const decision = text(facts.request) || allRecords.filter(record => !closed(record) || completionDate(record) === date)
      .map(record => text(record.resource)).find(Boolean);
    const summary = "整体进度" + (progress === missing ? "待补充" : " " + progress) + "，状态" + statusLabel + "。" +
      (risk.status === "green" ? "暂无重大风险。" : "");
    const lead = [
      ["进度结论", summary],
      ["今日主要成果", brief(achievement)],
      ["当前最重要的问题", brief(topIssue)],
      ["对交付时间的影响", brief(facts.impact)],
      ["下一步计划", brief(next)],
      ["需领导协调或决策", brief(decision)]
    ];
    const fields = entries => entries.map(([label, value]) => ({ label, value }));
    const counts = { done: groups.done.length, doing: groups.doing.length, verify: groups.verify.length, issues: groups.issues.length };
    return { status: risk.status, statusLabel, progress, summary, counts, pm: fields(pm), lead: fields(lead), groups };
  }

  window.Reports = { build };
})();
