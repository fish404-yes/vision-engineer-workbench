/* V1.1 browser acceptance. Run after serving _dist at localhost:18767 with test build variables. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_PATH ||
  require.resolve("playwright", { paths: [path.join(process.env.APPDATA || "", "npm/node_modules"), process.cwd()] }));
const ExcelJS = require("exceljs");
const base = process.env.V11_BASE || "http://127.0.0.1:18767/";
const shanghai = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });
const day = shanghai.format(new Date());
const previousDay = shanghai.format(new Date(Date.now() - 86400000));
const snapshot = { revision:0, data:{ projects:[], stations:[], tickets:[], tasks:[], records:[], versions:[] } };
const errors = [];
const fakeSdk = `window.supabase={createClient:()=>({
  auth:{getSession:async()=>({data:{session:{user:{id:"acceptance"}}}}),onAuthStateChange:()=>{}},
  rpc:(method,args)=>({abortSignal:()=>window.qaRpc({method,args})})
})};`;

async function pageFor(browser, viewport, { clipboard = false } = {}) {
  const context = await browser.newContext({viewport, acceptDownloads:true, permissions:clipboard ? ["clipboard-read","clipboard-write"] : []});
  await context.exposeBinding("qaRpc", (_,{method,args}) => {
    if (method === "workbench_read") return { data:snapshot };
    if (args.expected_revision !== snapshot.revision) return { error:{message:"WORKBENCH_CONFLICT"} };
    snapshot.data = args.workspace_data;
    return { data:++snapshot.revision };
  });
  await context.route("**/assets/supabase.js", route => route.fulfill({ contentType:"application/javascript", body:fakeSdk }));
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(base);
  await page.getByRole("heading", {name:"今日机台概览"}).waitFor();
  return page;
}

const click = (page,name) => page.getByRole("button",{name,exact:true}).click();
async function edit(page, values, save = "保存") {
  const dialog = page.locator("dialog[open]");
  for (const [key,value] of Object.entries(values)) {
    const box = dialog.locator('[name="'+key+'"]');
    if (await box.evaluate(el=>el.tagName) === "SELECT") await box.selectOption(value);
    else await box.fill(value);
  }
  await dialog.getByRole("button",{name:save,exact:true}).click();
  await dialog.waitFor({state:"hidden"});
}
async function addMachine(page, suffix, name) {
  await click(page,"新增机台");
  await edit(page, {code:"A0"+suffix, name, type:"视觉设备", stage:"现场验证", owner:"测试工程师"});
  await page.locator(".m-item").filter({hasText:"A0"+suffix}).getByRole("button",{name:"查看机台"}).click();
  for (const [i,title] of ["触发通讯","视觉定位"].entries()) {
    await click(page,"新增调试任务");
    await edit(page,{title,order:String(i+1)});
  }
}
async function progress(page, taskName, values) {
  await page.locator(".m-task").filter({has:page.getByText(taskName,{exact:true})})
    .getByRole("button",{name:/记录进度|编辑今日进度/}).click();
  await edit(page,values);
}

async function main() {
  const browser = await chromium.launch({channel:process.env.V11_BROWSER || "chrome"});
  try {
    const desktop=await pageFor(browser,{width:1440,height:920},{clipboard:true});
    await click(desktop,"项目与工位");
    await click(desktop,"建立首个项目");
    await edit(desktop,{name:"匿名项目 A",customer:"客户代号 A",first:"上相机工位",projectCode:"DEMO-A",location:"演示地点",startDate:previousDay});
    assert.equal(snapshot.data.projects[0].projectCode,"DEMO-A");
    const labels=["双相机对位设备","表面缺陷检测设备","机械手抓取设备"];
    for (const [index,name] of labels.entries()) {
      await click(desktop,"机台总览");
      await addMachine(desktop,index+1,name);
      if (index===0) {
        await progress(desktop,"触发通讯",{work:"核对触发信号",status:"doing",plan:"复测连拍"});
        const start = snapshot.data.machineProgress[0].createdAt;
        await progress(desktop,"触发通讯",{work:"复核触发信号",status:"verify",plan:"复测连拍"});
        assert.equal(snapshot.data.machineProgress.length,1);
        assert.equal(snapshot.data.machineProgress[0].createdAt,start);
        await progress(desktop,"视觉定位",{date:previousDay,work:"旧日定位基准检查",status:"doing"});
        await desktop.locator("#machine-history-filter input").fill(previousDay);
        await click(desktop,"查询历史");
        await desktop.getByText("今日工作 · 旧日定位基准检查",{exact:true}).waitFor();
        await click(desktop,"全部日期");
      }
      if (index===1) await progress(desktop,"视觉定位",{work:"完成缺陷样本定位",status:"done",plan:"安排抽样复验"});
    }
    assert.equal(snapshot.data.machines.length,3);
    assert.equal(snapshot.data.machineTasks.length,6);
    assert.equal(snapshot.data.machineProgress.length,3);

    await click(desktop,"工程进度导出");
    const text=await desktop.locator("#compact-report").inputValue();
    assert.match(text,/复核触发信号/);
    assert.ok(!text.includes("旧日定位基准检查"));
    assert.ok(!text.includes("当前问题"));
    assert.ok(text.indexOf("复测连拍")>text.indexOf("明日计划"));
    await click(desktop,"复制日报");
    assert.equal((await desktop.evaluate(()=>navigator.clipboard.readText())).replace(/\r\n/g,"\n"),text);
    const download=desktop.waitForEvent("download");
    await click(desktop,"下载 Excel");
    const file=await download;
    assert.equal(file.suggestedFilename(),"工程进度日报_"+day+".xlsx");
    const folder=path.resolve("backups","V1.1-验收");
    await fs.mkdir(folder,{recursive:true});
    const sample=path.join(folder,file.suggestedFilename());
    await file.saveAs(sample);
    const book=new ExcelJS.Workbook();
    await book.xlsx.readFile(sample);
    assert.deepEqual(book.worksheets.map(s=>s.name),["机台任务明细","机台汇总"]);
    const detail=book.worksheets[0], summary=book.worksheets[1];
    assert.equal(detail.rowCount,7);
    assert.equal(summary.rowCount,4);
    assert.equal(detail.getCell("G2").value,"复核触发信号");
    assert.equal(detail.getCell("H2").value,"待验证");
    assert.equal(detail.getCell("J2").value,"复测连拍");
    assert.equal(detail.getCell("I2").value,null);
    assert.equal(detail.getCell("A2").numFmt,"yyyy-mm-dd");
    assert.equal(detail.getCell("H2").fill.fgColor.argb,"FFFFEDC6");
    assert.equal(detail.getCell("G2").alignment.wrapText,true);
    assert.equal(detail.autoFilter,"A1:J7");
    assert.equal(detail.views[0].ySplit,1);
    assert.ok(detail.getColumn(7).width>20);
    assert.equal(summary.getCell("E3").value,1);
    assert.equal(summary.getCell("G2").value,1);
    assert.equal(summary.getCell("I4").value,"未填写");
    const projectId=snapshot.data.projects[0].id;
    await desktop.locator("#machine-export-filter [name=project]").selectOption(projectId);
    await desktop.locator("#machine-export-filter [name=machine]").selectOption(snapshot.data.machines[1].id);
    assert.doesNotMatch(await desktop.locator("#compact-report").inputValue(),/A01/);

    const phone=await pageFor(browser,{width:390,height:844});
    assert.equal(await phone.locator(".m-item").count(),3);
    assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await phone.locator(".m-item").filter({hasText:"A01"}).getByRole("button",{name:"查看机台"}).click();
    await progress(phone,"触发通讯",{work:"手机更新后的触发验证",status:"verify",problem:"等待 PLC 周期",plan:"复测连拍"});
    assert.equal(snapshot.data.machineProgress.length,3);
    await click(desktop,"刷新");
    await click(desktop,"机台总览");
    await desktop.getByText("手机更新后的触发验证",{exact:true}).waitFor();

    await click(desktop,"工位工作台");
    await click(desktop,"新建工单");
    await edit(desktop,{title:"测试触发计数不一致",machineTaskId:snapshot.data.machineTasks[0].id});
    await click(desktop,"开始排查");
    await desktop.locator("#allSteps").check();
    await click(desktop,"开始逐项排查 · 31 项");
    await edit(desktop,{});
    await desktop.getByLabel("异常",{exact:true}).check();
    await desktop.locator("[name=note]").fill("模拟验证说明");
    await click(desktop,"保存并返回工单");
    await desktop.getByText(/已记录 1 \/ 31 项，异常 1 项/).waitFor();
    assert.equal(snapshot.data.tickets[0].machineTaskId,snapshot.data.machineTasks[0].id);
    await click(desktop,"编辑工单");
    await edit(desktop,{status:"已解决",verification:"人工验证触发恢复"});
    await desktop.getByRole("button",{name:"填写验证后进度"}).waitFor();
    assert.equal(snapshot.data.machineTasks[0].status,"verify");
    await desktop.getByRole("link",{name:"现场记录与旧日报"}).click();
    await click(desktop,"记录工作");
    await edit(desktop,{type:"parameter",machineTaskId:snapshot.data.machineTasks[0].id,status:"doing",title:"匿名参数变更"});
    assert.equal(snapshot.data.records[0].machineTaskId,snapshot.data.machineTasks[0].id);
    await desktop.getByRole("link",{name:"工作台",exact:true}).click();
    await desktop.goto(base+"#ticket/"+snapshot.data.tickets[0].id);
    await click(desktop,"查看机台");
    desktop.once("dialog",prompt=>prompt.accept());
    await desktop.locator(".m-task").filter({has:desktop.getByText("触发通讯",{exact:true})})
      .getByRole("button",{name:"删除任务"}).click();
    await desktop.getByText("任务已删除",{exact:true}).waitFor();
    assert.ok(snapshot.data.machineTasks[0].archivedAt);
    assert.equal(snapshot.data.machineProgress.length,3);
    await click(phone,"机台总览");
    await click(phone,"刷新");
    await click(phone,"项目与工位");
    await click(phone,"＋ 新建项目");
    await edit(phone,{name:"匿名项目 B"});
    await click(phone,"机台总览");
    await addMachine(phone,4,"演示上线设备");
    await progress(phone,"视觉定位",{work:"完成另一项目定位检查",status:"verify"});
    await click(phone,"工程进度导出");
    const mobileDownload=phone.waitForEvent("download");
    await click(phone,"下载 Excel");
    const phoneBook=new ExcelJS.Workbook();
    await phoneBook.xlsx.readFile(await (await mobileDownload).path());
    assert.equal(phoneBook.worksheets[1].rowCount,5);
    assert.ok(phoneBook.worksheets[1].getColumn(1).values.includes("匿名项目 B"));
    assert.deepEqual(errors,[]);
    console.log("PASS: 项目、3 机台、6 任务、当日覆盖、补录、历史、真实 Excel、手机布局、双上下文同步、关联工单与排查、归档保留记录");
    console.log(sample);
  } finally {
    await browser.close();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});