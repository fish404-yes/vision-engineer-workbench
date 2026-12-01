((global) => {
  "use strict";

  const detailHeaders = ["日期","项目","机台编号","机台名称","工位","调试任务","今日工作进展","当前状态","当前问题","明日计划"];
  const summaryHeaders = ["项目","机台编号","机台名称","任务总数","已完成","进行中","待验证","阻塞","今日主要进展","需要关注的问题"];
  const headerRow = 6;
  const palette = {
    navy:"FF173047", white:"FFFFFFFF", ink:"FF24394A", muted:"FF61758A",
    light:"FFF7FAFC", header:"FFECF2F6", rule:"FFE1E9EF", strongerRule:"FFC7D7E3",
    mint:"FFEAF6F2", teal:"FF156854", amber:"FF8E5D13", cream:"FFFFF6E6",
    red:"FF9E3D34", rose:"FFFCF0F0", blue:"FF215782", blueLight:"FFECF4FA",
  };
  const statusColors = { "未开始":palette.muted, "进行中":palette.blue, "待验证":palette.amber,
    "已完成":palette.teal, "阻塞":palette.red };
  const humanWidth = text => [...String(text || "")].reduce((n,c) => n + (c.codePointAt(0) > 255 ? 2 : 1),0);
  const fill = argb => ({type:"pattern",pattern:"solid",fgColor:{argb}});
  const font = (color,size=10,bold=false) => ({name:"Microsoft YaHei",size,bold,color:{argb:color}});
  const border = (argb,style="thin") => ({style,color:{argb}});
  const detailWidths = [[13,13],[15,21],[11,12],[18,23],[13,17],[18,26],[21,29],[11,12],[28,34],[20,25]];
  const summaryWidths = [[15,21],[11,12],[18,24],[11,12],[10,10],[10,10],[10,10],[10,10],[28,38],[28,38]];

  function rowsFor(groups, date) {
    const detail = [], summary = [], detailKeys = [];
    const day = date;
    for (const group of groups) {
      const { project, machine, tasks, counts, noWork } = group;
      const identification = [project?.name || "", machine.code, machine.name];
      const placeholder = noWork ? "今日无安排" : "未填写";
      if (tasks.length === 0) {
        detail.push([day, ...identification, "", "", placeholder, "", "", ""]);
        detailKeys.push("machine:"+machine.id);
      }
      for (const { task, record, station, status } of tasks) {
        const problem = [record?.problem, status === "blocked" ? global.MachineData.coordinationText(record) : ""]
          .filter(Boolean).join("；");
        detail.push([day, ...identification, station, task.title, record ? record.work : placeholder,
          global.MachineData.statuses[status], problem, record?.plan || ""]);
        detailKeys.push("task:"+task.id);
      }
      const { progress, concerns } = global.MachineData.summaryFor(group);
      summary.push([...identification, tasks.length, counts.done, counts.doing, counts.verify, counts.blocked, progress, concerns]);
    }
    return { detail, summary, detailKeys };
  }

  function formatConcerns(value) {
    return value.replace(/[；，](?=(?:在等谁|需要什么|下次跟进时间) )/g, "\n");
  }

  function mergedLabel(sheet, address, value, style) {
    sheet.mergeCells(address);
    const cell=sheet.getCell(address.split(":")[0]);
    cell.value=value;
    cell.style=style;
  }

  function addMasthead(sheet, name, {date,audience,edition,summary,closeout,isSummary}) {
    sheet.getRow(1).height=34;
    sheet.getRow(2).height=23;
    sheet.getRow(3).height=7;
    sheet.getRow(4).height=27;
    sheet.getRow(5).height=8;
    const banner=(color,size,bold,horizontal="left")=>({
      fill:fill(palette.navy),font:font(color,size,bold),alignment:{horizontal,vertical:"middle",indent:1},
    });
    const title = closeout ? (isSummary ? "项目结项总结" : "项目结项 · "+name) :
      (isSummary ? "工程进度日报" : "工程进度日报 · 任务明细");
    mergedLabel(sheet,"A1:G1",title,banner(palette.white,19,true));
    const audienceLabel=audience==="external" ? "对外版" : "内部版";
    mergedLabel(sheet,"H1:J1",closeout ? "最终版" : edition ? audienceLabel+"  /  第 "+edition+" 版" : audienceLabel,banner("FFCBE9E2",11,true,"right"));
    const machines=summary.length;
    const total=summary.reduce((sum,row)=>sum+(Number(row[3])||0),0);
    const scope = closeout ? [closeout.projectName,closeout.projectCode,"结项 "+date].filter(Boolean) :
      [date,machines+" 台机台",total+" 项任务"];
    mergedLabel(sheet,"A2:G2",scope.join("   ·   "),banner("FFD5E2ED",10,false));
    const sub = closeout ? (closeout.firstDay ?
      closeout.firstDay + " 至 " + closeout.lastDay + " · " + closeout.rows.history.length + " 条记录" : "暂无工程进度记录") :
      (isSummary ? "机台汇总" : "逐项进度");
    mergedLabel(sheet,"H2:J2",sub,banner("FFD5E2ED",10,false,"right"));
    const sum=index=>summary.reduce((acc,row)=>acc+(Number(row[index])||0),0);
    const metrics=[
      ["A4:B4","任务总数  "+total,palette.header,palette.navy],
      ["C4:E4","已完成  "+sum(4),palette.mint,palette.teal],
      ["F4:G4","待验证  "+sum(6),palette.cream,palette.amber],
      ["H4:J4","阻塞  "+sum(7),palette.rose,palette.red],
    ];
    for (const [cells,value,background,color] of metrics) {
      mergedLabel(sheet,cells,value,{
        fill:fill(background),font:font(color,11,true),
        alignment:{vertical:"middle",horizontal:"left",indent:1},
      });
    }
  }

  function addSheet(book, name, headers, rows, options) {
    const isSummary=name==="机台汇总" || name==="项目总结";
    const cover=isSummary && options.closeout;
    const tableHeader=cover ? 9 : headerRow;
    const widths=isSummary ? summaryWidths : detailWidths;
    const numberColumns=isSummary ? [4,5,6,7,8] : [];
    const centerColumns=isSummary ? [2,...numberColumns] : [1,3,8];
    const separators=isSummary ? [4,9] : [3,6,8];
    const concernCol=isSummary ? 9 : 8;
    const sheet=book.addWorksheet(name,{
      views:[{state:"frozen",ySplit:cover ? 2 : tableHeader,showGridLines:false,zoomScale:90,tabSelected:isSummary}],
      properties:{tabColor:{argb:isSummary ? palette.teal : palette.blue}},
      pageSetup:{paperSize:9,orientation:"landscape",fitToPage:true,fitToWidth:1,fitToHeight:0,
        printTitlesRow:tableHeader+":"+tableHeader,margins:{left:.28,right:.28,top:.36,bottom:.39,header:.12,footer:.15}},
      headerFooter:{oddFooter:(options.closeout ? "&L项目结项总结" : "&L工程进度日报")+"&R第 &P 页 / 共 &N 页"},
    });
    addMasthead(sheet,name,{...options,isSummary});
    if (cover) {
      const note = cover.conclusion;
      const lines = note.split("\n").reduce((sum,line)=>sum+Math.max(1,Math.ceil(humanWidth(line)/110)),0);
      sheet.getRow(6).height=19;
      sheet.getRow(7).height=Math.min(400,Math.max(30,lines*14+12));
      sheet.getRow(8).height=8;
      mergedLabel(sheet,"A6:J6","结项结论与遗留事项",{fill:fill(palette.mint),font:font(palette.teal,10,true),
        alignment:{vertical:"middle",indent:1}});
      mergedLabel(sheet,"A7:J7",note,{fill:fill(palette.light),font:font(palette.ink),
        alignment:{vertical:"top",horizontal:"left",wrapText:true,indent:1}});
    }
    sheet.getRow(tableHeader).values=headers;
    sheet.getRow(tableHeader).height=27;
    sheet.addRows(rows.map(row=>row.map((value,index)=>
      value==="" ? null : index===concernCol && typeof value==="string" ? formatConcerns(value) : value
    )));
    sheet.autoFilter={from:{row:tableHeader,column:1},to:{row:sheet.rowCount,column:headers.length}};
    sheet.pageSetup.printArea="A1:J"+sheet.rowCount;
    const rendered=sheet.getRows(tableHeader+1,rows.length)||[];
    headers.forEach((header,i)=>{
      const [minimum,maximum]=widths[i];
      let widest=humanWidth(header)+4;
      for (const row of rendered) {
        const value=row.getCell(i+1).value;
        if (value===null) continue;
        for (const line of String(value instanceof Date ? "YYYY-MM-DD" : value).split("\n")) {
          widest=Math.max(widest,humanWidth(line)+3);
        }
      }
      sheet.getColumn(i+1).width=Math.min(maximum,Math.max(minimum,widest));
      const cell=sheet.getRow(tableHeader).getCell(i+1);
      cell.fill=fill(palette.header);
      cell.font=font(palette.navy,10,true);
      cell.alignment={vertical:"middle",horizontal:"left",indent:minimum<13 ? 0 : 1};
      cell.border={bottom:border(palette.strongerRule,"medium")};
    });
    let preceding="", band=-1;
    for (const [index,row] of rendered.entries()) {
      const original=rows[index];
      const group=JSON.stringify(isSummary ? original.slice(0,2) : original.slice(1,3));
      const newGroup=group!==preceding;
      if (newGroup) { band++; preceding=group; }
      const baseBackground=band%2===0 ? palette.white : palette.light;
      let lines=1;
      for (let column=1;column<=headers.length;column++) {
        const cell=row.getCell(column);
        const value=cell.value;
        const centered=centerColumns.includes(column);
        const idColumn=column===(isSummary ? 2 : 3);
        const titleColumn=column===(isSummary ? 3 : 6);
        const mutedColumn=column<=(isSummary ? 1 : 2) || value==="未填写" || value==="今日无安排";
        const strongNumber=isSummary && [5,6,7,8].includes(column) && value>0;
        const numberColor={5:palette.teal,6:palette.blue,7:palette.amber,8:palette.red};
        const stateColor=!isSummary && column===8 ? statusColors[value] : null;
        const isBlocker=Boolean(value) && (isSummary ? column===10 && original[7]>0 : column===9 && original[7]==="阻塞");
        const color=stateColor || (strongNumber ? numberColor[column] : mutedColumn ? palette.muted : palette.ink);
        cell.font=font(color,10,Boolean(stateColor || strongNumber || idColumn || titleColumn));
        cell.fill=fill(isBlocker ? palette.rose : baseBackground);
        cell.alignment={vertical:"top",horizontal:centered ? "center" : "left",wrapText:true,indent:centered ? 0 : 1};
        cell.border={bottom:border(palette.rule)};
        if (newGroup && index>0) cell.border.top=border(palette.strongerRule);
        if (separators.includes(column)) cell.border.left=border(palette.rule);
        if (!isSummary && column===1) cell.numFmt="yyyy-mm-dd";
        if (typeof value==="string") {
          const capacity=Math.max(1,sheet.getColumn(column).width-(centered ? 1 : 3));
          const wrapped=value.split("\n").reduce((sum,line)=>sum+Math.max(1,Math.ceil(humanWidth(line)/capacity)),0);
          lines=Math.max(lines,wrapped);
        }
      }
      row.height=Math.min(400,Math.max(25,lines*15+9));
    }
  }

  function build(Excel, groups, date, options={}) {
    return buildRows(Excel,rowsFor(groups,date),{...options,date});
  }

  const dateRows = rows => rows.map(([date,...remaining])=>[date ? new Date(date+"T00:00:00Z") : null,...remaining]);

  function buildRows(Excel,{detail,summary}, options) {
    const workbook=new Excel.Workbook();
    workbook.creator="Vision Engineer Workbench";
    workbook.views=[{activeTab:1,firstSheet:0,visibility:"visible"}];
    const masthead={...options,summary};
    addSheet(workbook,"机台任务明细",detailHeaders,dateRows(detail),masthead);
    addSheet(workbook,"机台汇总",summaryHeaders,summary,masthead);
    return workbook;
  }

  function buildCloseout(Excel,closeout) {
    const workbook = new Excel.Workbook();
    workbook.creator = "Vision Engineer Workbench";
    workbook.views = [{activeTab:0,firstSheet:0,visibility:"visible"}];
    const {summary,finalTasks,history} = closeout.rows;
    const options = {date:closeout.date,summary,closeout};
    addSheet(workbook,"项目总结",[...summaryHeaders.slice(0,8),"最近实际进展","尚待处理的问题"],summary,options);
    addSheet(workbook,"任务最终状态",["记录日期",...detailHeaders.slice(1,6),"最近实际工作","最终状态","未结问题","有记录的验收"],
      dateRows(finalTasks),options);
    addSheet(workbook,"工程进度明细",detailHeaders,dateRows(history),options);
    return workbook;
  }

  async function download(groups, date, audience) {
    await downloadRows(rowsFor(groups,date),date,undefined,audience);
  }

  async function downloadRows(rows,date, edition, audience) {
    const filename = "工程进度日报_" + date + (audience==="external" ? "_对外" : "") + (edition ? "_第" + edition + "版" : "") + ".xlsx";
    await saveWorkbook(buildRows(global.ExcelJS,rows,{date,edition,audience}),filename);
  }

  async function downloadCloseout(closeout) {
    const name = (closeout.projectCode || closeout.projectName).replace(/[<>:"/\\|?*\u0000-\u001f]/g,"_").slice(0,80);
    await saveWorkbook(buildCloseout(global.ExcelJS,closeout),"项目总结_"+name+"_"+closeout.date+".xlsx");
  }

  async function saveWorkbook(workbook,filename) {
    const bytes = await workbook.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 45000);
  }

  global.MachineExcel = { build, buildCloseout, download, downloadCloseout, rowsFor, downloadRows, detailHeaders };
})(globalThis);
