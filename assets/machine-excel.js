((global) => {
  "use strict";

  const detailHeaders = ["日期","项目","机台编号","机台名称","工位","调试任务","今日工作进展","当前状态","当前问题","明日计划"];
  const summaryHeaders = ["项目","机台编号","机台名称","任务总数","已完成","进行中","待验证","阻塞","今日主要进展","需要关注的问题"];
  const statusColors = {
    "未开始": ["FFE9EDF0","FF37474F"],
    "进行中": ["FFDCEEFF","FF164D7A"],
    "待验证": ["FFFFEDC6","FF674A05"],
    "已完成": ["FFDCEFE3","FF245C39"],
    "阻塞": ["FFFCE2DF","FF872C26"],
  };
  const humanWidth = text => [...String(text || "")].reduce((n,c) => n + (c.codePointAt(0) > 255 ? 2 : 1), 0);

  function rowsFor(groups, date) {
    const detail = [], summary = [];
    const day = date;
    for (const group of groups) {
      const { project, machine, tasks, counts, noWork } = group;
      const identification = [project?.name || "", machine.code, machine.name];
      const placeholder = noWork ? "今日无安排" : "未填写";
      if (tasks.length === 0) detail.push([day, ...identification, "", "", placeholder, "", "", ""]);
      for (const { task, record, station, status } of tasks) {
        const problem = [record?.problem, status === "blocked" ? global.MachineData.coordinationText(record) : ""]
          .filter(Boolean).join("；");
        detail.push([day, ...identification, station, task.title, record ? record.work : placeholder,
          global.MachineData.statuses[status], problem, record?.plan || ""]);
      }
      const { progress, concerns } = global.MachineData.summaryFor(group);
      summary.push([...identification, tasks.length, counts.done, counts.doing, counts.verify, counts.blocked, progress, concerns]);
    }
    return { detail, summary };
  }

  function addSheet(book, name, headers, rows, widths, options = {}) {
    const sheet = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1, showGridLines: false }] });
    sheet.addRow(headers);
    sheet.addRows(rows.map(row => row.map(value => value === "" ? null : value)));
    sheet.autoFilter = { from: "A1", to: { row: sheet.rowCount, column: headers.length } };
    headers.forEach((header, index) => {
      const [minimum, maximum] = widths[index];
      const longest = rows.reduce((width, row) => Math.max(width, ...String(row[index] instanceof Date ? "YYYY-MM-DD" : row[index] ?? "").split("\n").map(humanWidth)), humanWidth(header));
      sheet.getColumn(index + 1).width = Math.min(maximum, Math.max(minimum, longest + 3));
    });
    sheet.eachRow((row, rowNo) => {
      let lines = 1;
      for (let i = 1; i <= headers.length; i++) {
        const cell = row.getCell(i);
        cell.font = { name: "Microsoft YaHei", size: 10, color: { argb: "FF24343C" } };
        cell.alignment = { vertical: "middle", wrapText: true };
        if (rowNo === 1) {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17334B" } };
          cell.font = { name: "Microsoft YaHei", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
          continue;
        }
        if (rowNo % 2 === 0) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF0F5F8" } };
        if (options.date === i) cell.numFmt = "yyyy-mm-dd";
        if (options.status === i && statusColors[cell.value]) {
          const [bg, fg] = statusColors[cell.value];
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: bg } };
          cell.font = { ...cell.font, bold: true, color: { argb: fg } };
        }
        if (Number.isInteger(cell.value)) cell.alignment = { horizontal: "right", vertical: "middle" };
        if (typeof cell.value === "string") {
          const width = Math.max(1, sheet.getColumn(i).width - 3);
          lines = Math.max(lines, cell.value.split("\n").reduce((sum,line) => sum + Math.max(1, Math.ceil(humanWidth(line) / width)), 0));
        }
      }
      row.height = rowNo === 1 ? 30 : Math.min(405, Math.max(23, lines * 15 + 8));
    });
    return sheet;
  }

  function build(Excel, groups, date) {
    return buildRows(Excel, rowsFor(groups,date));
  }

  function buildRows(Excel, {detail,summary}) {
    const workbook = new Excel.Workbook();
    workbook.creator = "Vision Engineer Workbench";
    const dated = detail.map(([date,...remaining]) => [new Date(date + "T00:00:00Z"),...remaining]);
    addSheet(workbook, "机台任务明细", detailHeaders, dated,
      [[14,14],[15,22],[13,16],[18,28],[13,20],[18,30],[25,46],[13,15],[20,39],[20,39]], { date:1, status:8 });
    addSheet(workbook, "机台汇总", summaryHeaders, summary,
      [[15,22],[13,16],[18,28],[12,13],[10,12],[10,12],[10,12],[10,12],[27,52],[26,48]]);
    return workbook;
  }

  async function download(groups, date, audience) {
    await downloadRows(rowsFor(groups,date),date,undefined,audience);
  }

  async function downloadRows(rows,date, edition, audience) {
    const bytes = await buildRows(global.ExcelJS, rows).xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "工程进度日报_" + date + (audience==="external" ? "_对外" : "") + (edition ? "_第" + edition + "版" : "") + ".xlsx";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 45000);
  }

  global.MachineExcel = { build, download, rowsFor, downloadRows };
})(globalThis);