/* Browser acceptance. Run after building _dist with test build variables. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const { chromium } = require(process.env.PLAYWRIGHT_PATH ||
  require.resolve("playwright", { paths: [path.join(process.env.APPDATA || "", "npm/node_modules"), process.cwd()] }));
const ExcelJS = require("exceljs");
let base = process.env.V11_BASE;
const shanghai = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });
const day = shanghai.format(new Date());
const previousDay = shanghai.format(new Date(Date.now() - 86400000));
const olderDay = shanghai.format(new Date(Date.now() - 172800000));
const snapshot = { revision:0, data:{ projects:[], stations:[], tickets:[], tasks:[], records:[], versions:[] } };
const errors = [];
let dropNextAcknowledgment = false;
const fakeSdk = `window.supabase={createClient:()=>({
  auth:{getSession:async()=>({data:{session:{user:{id:window.qaUser || "acceptance"}}}}),onAuthStateChange:()=>{}},
  rpc:(method,args)=>({abortSignal:()=>window.qaRpc({method,args})})
})};`;

async function pageFor(browser, viewport, { clipboard = false } = {}) {
  const context = await browser.newContext({viewport, acceptDownloads:true, permissions:clipboard ? ["clipboard-read","clipboard-write"] : []});
  await context.exposeBinding("qaRpc", (_,{method,args}) => {
    if (method === "workbench_read") return { data:snapshot };
    if (args.expected_revision !== snapshot.revision) return { error:{message:"WORKBENCH_CONFLICT"} };
    snapshot.data = args.workspace_data;
    const revision = ++snapshot.revision;
    if (dropNextAcknowledgment) {
      dropNextAcknowledgment = false;
      return { error:{message:"simulated lost acknowledgment"} };
    }
    return { data:revision };
  });
  await context.route("**/assets/supabase.js*", route => route.fulfill({ contentType:"application/javascript", body:fakeSdk }));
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

async function fieldWorkflow(browser) {
  const desktop = await pageFor(browser,{width:1440,height:900});
  let phone = await pageFor(browser,{width:390,height:844});
  const findMachine = code => snapshot.data.machines.find(machine => machine.code === code);
  const machine = (page, code) => page.locator(".m-item").filter({ hasText: code });
  const openQuick = (page, code) => machine(page,code).getByRole("button",{name:"记进度",exact:true}).click();
  const closingRow = (page,code) => page.locator(".m-closing-row").filter({hasText:code});
  const editor = page => page.locator("#machine-editor");
  const save = page => editor(page).getByRole("button",{name:"保存",exact:true}).click();
  const input = (page,name) => editor(page).locator('[name="'+name+'"]');
  const count = code => snapshot.data.machineProgress.filter(p=>p.machineId===findMachine(code).id).length;

  await click(desktop,"收工检查");
  await closingRow(desktop,"A01").getByText(/今日未填写/).waitFor();
  await closingRow(desktop,"A03").getByRole("button",{name:"标记今日无安排"}).click();
  await closingRow(desktop,"A03").getByText("今日无安排",{exact:true}).waitFor();
  assert.deepEqual(findMachine("A03").noWorkDates,[day]);
  await click(desktop,"前往导出");
  await desktop.locator(".m-summary-row").filter({hasText:"A03"}).getByText("今日无安排",{exact:true}).waitFor();
  await click(desktop,"下载 Excel");
  await editor(desktop).getByText(day,{exact:true}).waitFor();
  await editor(desktop).getByText(/所选项目的全部机台/).waitFor();
  await click(desktop,"取消");

  await openQuick(phone,"A03");
  const firstTaskId = await input(phone,"quickTask").inputValue();
  assert.equal(await input(phone,"date").inputValue(),day);
  await phone.context().setOffline(true);
  await input(phone,"work").fill("手机断网草稿");
  await input(phone,"status").selectOption("blocked");
  await input(phone,"problem").fill("等待联调窗口");
  await input(phone,"waitingFor").fill("电气同事");
  await input(phone,"needs").fill("开放 PLC 联调窗口");
  await input(phone,"followUp").fill(day+"T17:00");
  await save(phone);
  await editor(phone).getByText(/网络已中断/).waitFor();
  assert.equal(count("A03"),0);
  await click(phone,"取消");
  await phone.getByText(/此设备有 1 条未同步草稿/).waitFor();
  assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  await phone.context().setOffline(false);
  const phoneContext = phone.context();
  const anotherAccount = await phoneContext.newPage();
  await anotherAccount.addInitScript(() => { window.qaUser = "different-account"; });
  await anotherAccount.goto(base);
  await anotherAccount.getByRole("heading",{name:"今日机台概览"}).waitFor();
  assert.equal(await anotherAccount.getByText(/未同步草稿/).count(),0);
  await anotherAccount.close();
  await phone.close();
  phone = await phoneContext.newPage();
  phone.setDefaultTimeout(7000);
  phone.on("pageerror",error=>errors.push(error.message));
  await phone.goto(base);
  await phone.getByText(/此设备有 1 条未同步草稿/).waitFor();
  await openQuick(phone,"A03");
  assert.equal(await input(phone,"quickTask").inputValue(),firstTaskId);
  assert.equal(await input(phone,"work").inputValue(),"手机断网草稿");
  assert.equal(await input(phone,"waitingFor").inputValue(),"电气同事");
  await save(phone);
  await editor(phone).waitFor({state:"hidden"});
  assert.equal(count("A03"),1);
  assert.deepEqual(findMachine("A03").noWorkDates,[]);
  assert.equal(await phone.getByText(/未同步草稿/).count(),0);

  await click(desktop,"刷新");
  await click(desktop,"机台总览");
  await openQuick(desktop,"A03");
  assert.equal(await input(desktop,"quickTask").inputValue(),firstTaskId);
  assert.equal(await input(desktop,"work").inputValue(),"手机断网草稿");
  await openQuick(phone,"A03");
  await input(desktop,"work").fill("电脑更新");
  await input(phone,"work").fill("手机并行更新");
  await save(desktop);
  await editor(desktop).waitFor({state:"hidden"});
  await save(phone);
  const conflict = editor(phone).getByRole("region",{name:"版本差异"});
  await conflict.getByText("电脑更新",{exact:true}).waitFor();
  await conflict.getByText("手机并行更新",{exact:true}).waitFor();
  assert.equal(snapshot.data.machineProgress.find(p=>p.taskId===firstTaskId).work,"电脑更新");
  await click(phone,"保留云端版本");
  assert.equal(await input(phone,"work").inputValue(),"电脑更新");
  await click(phone,"取消");

  await openQuick(desktop,"A03");
  await openQuick(phone,"A03");
  await input(desktop,"work").fill("电脑第二次更新");
  await input(phone,"work").fill("确认后的手机版本");
  await save(desktop);
  await editor(desktop).waitFor({state:"hidden"});
  await save(phone);
  await conflict.getByText("电脑第二次更新",{exact:true}).waitFor();
  await click(phone,"保存本地版本");
  await editor(phone).waitFor({state:"hidden"});
  assert.equal(snapshot.data.machineProgress.find(p=>p.taskId===firstTaskId).work,"确认后的手机版本");

  await click(desktop,"刷新");
  await openQuick(desktop,"A03");
  await input(desktop,"work").fill("不同记录的更新也可保留");
  await openQuick(phone,"A02");
  await input(phone,"work").fill("另一机台独立更新");
  await save(phone);
  await editor(phone).waitFor({state:"hidden"});
  await save(desktop);
  await editor(desktop).waitFor({state:"hidden"});
  assert.equal(snapshot.data.machineProgress.find(p=>p.taskId===firstTaskId).work,"不同记录的更新也可保留");
  assert.equal(count("A03"),1);

  await openQuick(desktop,"A03");
  await input(desktop,"work").fill("云端已提交但确认包丢失");
  dropNextAcknowledgment = true;
  await save(desktop);
  await editor(desktop).getByText(/云端暂未确认/).waitFor();
  const acknowledgedRevision = snapshot.revision;
  await save(desktop);
  await editor(desktop).waitFor({state:"hidden"});
  assert.equal(snapshot.revision,acknowledgedRevision);
  assert.equal(count("A03"),1);

  await click(desktop,"工程进度导出");
  const row = desktop.locator(".m-summary-blocked").filter({hasText:"A03"});
  await row.getByText(/开放 PLC 联调窗口/).waitFor();
  assert.match(await desktop.locator("#compact-report").inputValue(),/电气同事/);
  const xlsx = desktop.waitForEvent("download");
  await click(desktop,"下载 Excel");
  await click(desktop,"确认下载");
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await xlsx).path());
  assert.ok(book.getWorksheet("机台汇总").getColumn(10).values.some(s=>typeof s==="string" && s.includes("开放 PLC 联调窗口")));
  console.log("PASS: 首页快填、收工检查、无安排、断网草稿关页恢复及账号隔离、两种冲突选择、独立记录重试、确认包丢失回读去重、阻塞协同进日报和 Excel");
}

async function fieldClosing(browser) {
  const phone = await pageFor(browser,{width:390,height:844});
  const modal = phone.locator("#machine-editor");
  await click(phone,"项目与工位");
  await click(phone,"＋ 新建项目");
  await edit(phone,{name:"收工流程测试项目"});
  const project = snapshot.data.projects.find(row=>row.name==="收工流程测试项目");
  await click(phone,"机台总览");
  await addMachine(phone,5,"手机收工测试机台");
  const machine = snapshot.data.machines.find(row=>row.code==="A05");
  assert.equal(machine.projectId,project.id);
  const firstTask = snapshot.data.machineTasks.find(row=>row.machineId===machine.id && row.title==="触发通讯");

  await progress(phone,"触发通讯",{date:previousDay,status:"blocked",work:"只属于昨天的调试记录",
    problem:"等待电气联调",waitingFor:"电气班组",needs:"开放联调窗口",followUp:olderDay+"T09:00"});
  await phone.locator(".m-task").filter({has:phone.getByText("触发通讯",{exact:true})})
    .getByRole("button",{name:"编辑任务"}).click();
  await edit(phone,{status:"blocked"});
  await click(phone,"机台总览");
  const followUp = phone.getByRole("region",{name:"阻塞跟进"}).locator(".ops-followup").filter({hasText:"A05"});
  await followUp.getByText("跟进已超时",{exact:true}).waitFor();
  await followUp.getByText(/等待 电气班组.*需协调 开放联调窗口/).waitFor();
  await followUp.getByRole("button",{name:"记录跟进"}).click();
  assert.equal(await modal.locator("[name=work]").inputValue(),"");
  assert.equal(await modal.locator("[name=waitingFor]").inputValue(),"电气班组");
  await click(phone,"取消");

  await click(phone,"收工检查");
  await phone.locator("#machine-closing-filter [name=project]").selectOption(project.id);
  await phone.locator("#machine-closing-filter [name=machine]").selectOption(machine.id);
  assert.equal(await phone.locator(".m-closing-row").count(),1);
  await click(phone,"开始连续补填");
  await modal.getByRole("heading",{name:/A05.*触发通讯/}).waitFor();
  assert.equal(await modal.locator("[name=date]").inputValue(),day);
  await modal.locator("[name=work]").fill("完成首项实际联调");
  await modal.locator("[name=status]").selectOption("verify");
  await modal.locator("[name=plan]").fill("明天独立复测");
  await phone.context().setOffline(true);
  await click(phone,"保存并补下一项");
  await modal.getByText(/网络已中断/).waitFor();
  await modal.getByRole("heading",{name:/A05.*触发通讯/}).waitFor();
  assert.equal(snapshot.data.machineProgress.some(row=>row.taskId===firstTask.id && row.date===day),false);
  await phone.context().setOffline(false);
  await click(phone,"保存并补下一项");
  await modal.getByRole("heading",{name:/A05.*视觉定位/}).waitFor();
  assert.equal(await modal.locator("[name=work]").inputValue(),"");
  await edit(phone,{work:"完成第二项实际定位",status:"doing"},"保存并前往导出");
  await phone.getByRole("heading",{name:"工程进度导出"}).waitFor();
  const exportForm = phone.locator("#machine-export-filter");
  assert.equal(await exportForm.locator("[name=date]").inputValue(),day);
  assert.equal(await exportForm.locator("[name=project]").inputValue(),project.id);
  assert.equal(await exportForm.locator("[name=machine]").inputValue(),machine.id);
  const requested = phone.waitForEvent("download");
  await click(phone,"下载 Excel");
  await click(phone,"确认下载");
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await (await requested).path());
  assert.equal(book.worksheets[0].rowCount,8);
  assert.equal(book.worksheets[0].getCell("G7").value,"完成首项实际联调");
  assert.equal(book.worksheets[0].getCell("J7").value,"明天独立复测");
  assert.equal(book.worksheets[0].getCell("G8").value,"完成第二项实际定位");

  await click(phone,"保存定稿");
  await edit(phone,{},"确认保存定稿");
  const comparison = phone.getByRole("region",{name:"定稿差异"});
  await comparison.getByText("当前内容与这版定稿一致。",{exact:true}).waitFor();
  await click(phone,"机台总览");
  assert.equal(await followUp.count(),0);
  await phone.locator(".m-item").filter({hasText:"A05"}).getByRole("button",{name:"查看机台"}).click();
  await progress(phone,"触发通讯",{work:"补录首项验收结论",status:"done"});
  await phone.locator(".m-task").filter({has:phone.getByText("触发通讯",{exact:true})})
    .getByRole("button",{name:"编辑任务"}).click();
  await edit(phone,{title:"触发通讯复测"});
  await click(phone,"新增调试任务");
  await edit(phone,{title:"新增巡检任务"});
  await click(phone,"工程进度导出");
  await comparison.getByText(/新增 1 项 · 修改 1 项/).click();
  await comparison.getByText("待验证 → 已完成",{exact:true}).waitFor();
  await comparison.getByText("补录首项验收结论",{exact:true}).waitFor();
  await comparison.getByText(/新增明细.*新增巡检任务/).waitFor();
  const first = snapshot.data.machineEditions.find(row=>row.scope.machineId===machine.id);
  assert.equal(first.rows.detail[0][5],"触发通讯");
  assert.equal(first.rows.detail[0][7],"待验证");
  assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);

  await exportForm.locator("[name=audience]").selectOption("external");
  assert.equal(await comparison.count(),0);
  await click(phone,"收工检查");
  const closing = phone.locator("#machine-closing-filter");
  await closing.locator("[name=date]").fill(previousDay);
  await click(phone,"前往导出");
  assert.equal(await exportForm.locator("[name=date]").inputValue(),previousDay);
  assert.equal(await exportForm.locator("[name=machine]").inputValue(),machine.id);
  assert.equal(await exportForm.locator("[name=audience]").inputValue(),"external");
  await phone.context().close();
  console.log("PASS: 手机连续补填断网停留、保存确认后接续、范围沿用和下载回读、超时跟进、定稿差异与对外隔离");
}

async function projectCloseout(browser) {
  const desk = await pageFor(browser,{width:1440,height:900});
  const projectName = "视觉设备结项演示";
  const closeForm = desk.locator("#project-close-form");
  const modal = desk.locator("#machine-editor");
  const archive = desk.locator(".pc-entry").filter({hasText:projectName});
  const notes = "已完成触发通讯联调。定位任务仍需复测，已列入交接。";
  const prepare = async (date,conclusion) => {
    await closeForm.locator("[name=date]").fill(date);
    await closeForm.locator("[name=conclusion]").fill(conclusion);
    await click(desk,"生成总结预览");
  };
  const saveFinal = async () => {
    await click(desk,"保存最终总结");
    await desk.getByRole("heading",{name:"最终总结预览"}).waitFor({state:"hidden"});
    await archive.getByText(/保存于/).waitFor();
  };
  const cleanButton = () => archive.getByRole("button",{name:"清理项目资料"});
  const confirmClean = async name => {
    await modal.locator("[name=confirmation]").fill(name);
    await modal.getByRole("button",{name:"永久清理此项目"}).click();
  };
  const readFinal = async (page,saveAs) => {
    const pending = page.waitForEvent("download");
    await page.locator(".pc-entry").filter({hasText:projectName}).getByRole("button",{name:"下载最终 Excel"}).click();
    const file = await pending;
    assert.equal(file.suggestedFilename(),"项目总结_FIN-01_"+day+".xlsx");
    if (saveAs) await file.saveAs(saveAs);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(await file.path());
    return book;
  };

  await click(desk,"项目与工位");
  await click(desk,"＋ 新建项目");
  await edit(desk,{name:projectName,projectCode:"FIN-01",first:"结项演示工位"});
  const project = snapshot.data.projects.find(row=>row.name===projectName);
  await click(desk,"机台总览");
  await addMachine(desk,6,"结项演示机台");
  const machine = snapshot.data.machines.find(row=>row.code==="A06");
  const ownTasks = snapshot.data.machineTasks.filter(row=>row.machineId===machine.id);
  const ownIds = new Set(ownTasks.map(row=>row.id));
  await progress(desk,"触发通讯",{date:previousDay,work:"上一日实际核对 PLC 时序",plan:"次日实际联调",status:"verify"});
  await progress(desk,"触发通讯",{work:"联调通过并记录计数",status:"done"});
  await progress(desk,"视觉定位",{work:"复核初始样件",problem:"等待补充样件",plan:"补齐后再复测",status:"blocked"});
  await click(desk,"工位工作台");
  await click(desk,"新建工单");
  await edit(desk,{title:"匿名原始工单 QA_PRIVATE_SOURCE",machineTaskId:ownTasks[1].id});
  const ticket = snapshot.data.tickets.find(row=>row.title.includes("QA_PRIVATE_SOURCE"));
  await desk.getByRole("link",{name:"现场记录与旧日报"}).click();
  await desk.locator("#projectSelect").selectOption(project.id);
  await click(desk,"记录工作");
  await edit(desk,{type:"parameter",machineTaskId:ownTasks[0].id,status:"doing",title:"匿名过程参数 QA_PRIVATE_PARAM"});
  await desk.getByRole("link",{name:"工作台",exact:true}).click();
  await click(desk,"工程进度导出");
  await desk.locator("#machine-export-filter [name=project]").selectOption(project.id);
  await click(desk,"保存定稿");
  await edit(desk,{},"确认保存定稿");
  assert.ok(snapshot.data.machineEditions.some(row=>row.scope.projectId===project.id));
  const shared = snapshot.data.machineEditions.filter(row=>!row.scope.projectId && !row.scope.machineId);
  assert.ok(shared.length);

  await click(desk,"项目结项");
  await closeForm.locator("[name=project]").selectOption(project.id);
  await prepare(previousDay,notes);
  await desk.getByText(/最新工程进度日期为/).waitFor();
  assert.equal(await archive.count(),0);
  await prepare(day,notes);
  await desk.locator(".pc-preview").getByText(/3 条工程进度 · 1 项尚未完成/).waitFor();
  await saveFinal();
  const first = await readFinal(desk);
  assert.deepEqual(first.worksheets.map(ws=>ws.name),["项目总结","任务最终状态","工程进度明细"]);
  assert.equal(first.worksheets[0].getCell("A7").value,notes);
  assert.equal(first.worksheets[0].getCell("E10").value,1);
  assert.equal(first.worksheets[0].getCell("H10").value,1);
  assert.equal(first.worksheets[1].getCell("A6").value,"记录日期");
  assert.equal(first.worksheets[1].getCell("H6").value,"最终状态");
  assert.equal(first.worksheets[1].getCell("H8").value,"阻塞");
  assert.equal(first.worksheets[2].getCell("G7").value,"上一日实际核对 PLC 时序");
  assert.equal(first.worksheets[2].getCell("J7").value,"次日实际联调");
  assert.equal(first.worksheets[2].getCell("A7").value.toISOString().slice(0,10),previousDay);
  assert.equal(first.worksheets[2].autoFilter,"A6:J9");
  assert.equal(first.views[0].activeTab,0);
  assert.doesNotMatch(JSON.stringify(first.worksheets.flatMap(ws=>ws.getSheetValues())),/QA_PRIVATE|匿名项目 A|匿名项目 B/);

  await cleanButton().click();
  await confirmClean("名称填错");
  await modal.getByText("输入的项目名称不一致。",{exact:true}).waitFor();
  assert.ok(snapshot.data.projects.some(row=>row.id===project.id));
  await click(desk,"取消");

  const phone = await pageFor(browser,{width:390,height:844});
  await phone.locator(".m-item").filter({hasText:"A06"}).getByRole("button",{name:"查看机台"}).click();
  await progress(phone,"触发通讯",{work:"联调通过并补充复核结果",status:"done"});
  await cleanButton().click();
  await confirmClean(projectName);
  await modal.getByText(/另一设备已有更新/).waitFor();
  assert.ok(snapshot.data.projects.some(row=>row.id===project.id));
  await click(desk,"取消");
  await click(desk,"刷新");
  await cleanButton().click();
  await confirmClean(projectName);
  await modal.getByText(/项目记录已变化/).waitFor();
  assert.ok(snapshot.data.machineProgress.some(row=>ownIds.has(row.taskId)));
  await click(desk,"取消");

  await prepare(day,notes);
  await saveFinal();
  assert.equal(snapshot.data.projectClosures.filter(row=>row.projectId===project.id).length,1);
  const unrelatedMachines = snapshot.data.machines.filter(row=>row.projectId!==project.id);
  const unrelatedProgress = snapshot.data.machineProgress.filter(row=>row.projectId!==project.id);
  await cleanButton().click();
  await modal.getByText("故障工单",{exact:false}).waitFor();
  await confirmClean(projectName);
  await archive.getByText(/工作资料已清理/).waitFor();
  for (const key of ["projects","stations","machines","machineTasks","machineProgress","records","versions"]) {
    assert.equal(snapshot.data[key].some(row=>row.projectId===project.id || row.id===project.id),false);
  }
  assert.ok(!snapshot.data.tickets.some(row=>row.id===ticket.id));
  assert.ok(!snapshot.data.machineEditions.some(row=>row.scope.projectId===project.id));
  assert.deepEqual(snapshot.data.machineEditions.filter(row=>!row.scope.projectId && !row.scope.machineId),shared);
  assert.deepEqual(snapshot.data.machines,unrelatedMachines);
  assert.deepEqual(snapshot.data.machineProgress,unrelatedProgress);
  await click(phone,"刷新");
  await click(phone,"项目结项");
  const folder = await fs.mkdtemp(path.join(os.tmpdir(),"vision-project-closeout-"));
  const sample = path.join(folder,"项目总结_FIN-01_"+day+".xlsx");
  const final = await readFinal(phone,sample);
  assert.equal(final.worksheets[2].getCell("G8").value,"联调通过并补充复核结果");
  assert.equal(final.worksheets[1].getCell("H8").value,"阻塞");
  assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  await phone.context().close();
  await desk.context().close();
  console.log("PASS: 项目总结生成与 Excel 回读，错误确认、并行修改和过期总结均拦截清理，清理后可跨会话重下且其他项目资料完整");
  console.log(sample);
}

async function shiftContinuity(browser) {
  const page=await pageFor(browser,{width:1440,height:900},{clipboard:true});
  const phone=await pageFor(browser,{width:390,height:844});
  const opening = code => page.locator(".m-item").filter({hasText:code}).getByRole("button",{name:"查看机台"}).click();
  const taskCard=title=>page.locator(".m-task").filter({has:page.getByText(title,{exact:true})}).first();
  const rowFor=title=>snapshot.data.machineTasks.find(task=>task.title===title &&
    task.machineId===snapshot.data.machines.find(machine=>machine.code==="A03").id);
  const cardAction=(title,name)=>taskCard(title).getByRole("button",{name,exact:true}).click();
  const modal=page.locator("#machine-editor");
  const title="上相机 Mark 点定位";
  const standard="相同样件连续复测，结果满足现场约定";
  const firstWork="已完成定位复测并保留验收结果";
  await opening("A03");
  await click(page,"套用模板");
  await modal.getByRole("checkbox").nth(1).uncheck();
  await modal.getByRole("checkbox").nth(2).uncheck();
  await modal.getByRole("checkbox").nth(3).uncheck();
  await modal.getByRole("checkbox").nth(4).uncheck();
  await click(page,"添加所选任务");
  await modal.waitFor({state:"hidden"});
  assert.equal(snapshot.data.machineTasks.filter(t=>t.machineId===rowFor(title).machineId).length,3);
  assert.equal(rowFor(title).status,"todo");
  await cardAction(title,"编辑任务");
  await edit(page,{acceptanceCriteria:standard});

  await progress(page,title,{date:previousDay,plan:"复核定位样件",status:"doing"});
  await progress(page,"视觉定位",{date:previousDay,plan:"确认本日无须执行的试验",status:"todo"});
  await click(page,"机台总览");
  const review = page.locator(".wf-current").filter({hasText:title});
  await review.getByText("复核定位样件",{exact:true}).waitFor();
  await review.getByRole("button",{name:"列为今日待办"}).click();
  await edit(page,{plan:"抽取复核样件并验证定位"},"确认待办");
  assert.equal(rowFor(title).planReviews[day].state,"accepted");
  await page.locator(".wf-current").filter({hasText:"A03 · 视觉定位"}).getByRole("button",{name:"今日略过"}).click();
  await page.locator(".wf-current").filter({hasText:"A03 · 视觉定位"}).waitFor({state:"hidden"});
  assert.equal(rowFor("视觉定位").planReviews[day].state,"skipped");
  assert.equal(snapshot.data.machineProgress.filter(row=>row.taskId===rowFor(title).id && row.date===day).length,0);

  await opening("A03");
  await cardAction(title,"记录进度");
  assert.equal(await modal.locator("[name=work]").inputValue(),"");
  await modal.getByText(/已确认待办 · 抽取复核样件并验证定位/).waitFor();
  await modal.locator("[name=status]").selectOption("done");
  await modal.getByRole("button",{name:"保存",exact:true}).click();
  await modal.getByText(/请填写验收结果并确认通过/).waitFor();
  assert.equal(snapshot.data.machineProgress.filter(row=>row.taskId===rowFor(title).id && row.date===day).length,0);
  await edit(page,{status:"done",acceptanceOutcome:"pass",acceptanceEvidence:"复测结果符合现场约定",work:firstWork});
  assert.equal(rowFor(title).status,"done");
  const passed=snapshot.data.machineProgress.find(row=>row.taskId===rowFor(title).id && row.date===day);
  assert.equal(passed.acceptanceStandard,standard);
  assert.equal(passed.acceptanceOutcome,"pass");
  await page.getByText(/当时验收条件 · 相同样件/).waitFor();

  await click(page,"存为模板");
  await edit(page,{name:"定位案例模板"},"保存任务模板");
  const savedTemplate=snapshot.data.machineTemplates.find(template=>template.name==="定位案例模板");
  assert.equal(savedTemplate.items.find(item=>item.title===title).acceptanceCriteria,standard);
  await click(page,"机台总览");
  await opening("A04");
  await click(page,"套用模板");
  await modal.locator("[name=templateId]").selectOption(savedTemplate.id);
  for (const checkbox of await modal.getByRole("checkbox").all()) {
    const label = await checkbox.locator("..").innerText();
    if (!label.includes(title)) await checkbox.uncheck();
  }
  await click(page,"添加所选任务");
  await modal.waitFor({state:"hidden"});
  const copied=snapshot.data.machineTasks.find(item=>item.title===title && item.id!==rowFor(title).id);
  assert.equal(copied.status,"todo");
  assert.ok(!copied.planReviews);
  assert.equal(copied.acceptanceCriteria,standard);
  assert.ok(!snapshot.data.machineProgress.some(row=>row.taskId===copied.id));

  await click(page,"工程进度导出");
  await click(page,"保存定稿");
  await click(page,"确认保存定稿");
  await modal.waitFor({state:"hidden"});
  const firstEdition=structuredClone(snapshot.data.machineEditions[0]);
  assert.equal(firstEdition.number,1);
  assert.match(firstEdition.text,/已完成定位复测并保留验收结果/);
  await click(page,"机台总览");
  await opening("A03");
  await progress(page,title,{work:"发布后的补充进度"});
  await click(page,"工程进度导出");
  await click(page,"保存定稿");
  await click(page,"确认保存定稿");
  await modal.waitFor({state:"hidden"});
  assert.equal(snapshot.data.machineEditions[1].number,2);
  assert.deepEqual(snapshot.data.machineEditions[0],firstEdition);
  await page.locator(".wf-edition").filter({hasText:"第 1 版"}).getByRole("button",{name:"查看定稿"}).click();
  assert.match(await modal.getByLabel("定稿文本").inputValue(),/已完成定位复测/);
  const originalDownload=page.waitForEvent("download");
  await click(page,"下载定稿 Excel");
  const xlsx=await originalDownload;
  assert.equal(xlsx.suggestedFilename(),"工程进度日报_"+day+"_第1版.xlsx");
  const originalBook=new ExcelJS.Workbook();
  await originalBook.xlsx.readFile(await xlsx.path());
  const workCells=originalBook.getWorksheet("机台任务明细").getColumn(7).values;
  assert.ok(workCells.includes(firstWork) && !workCells.includes("发布后的补充进度"));

  await click(page,"一周进展");
  const summary=await page.getByLabel("一周摘要文本").inputValue();
  assert.match(summary,/近七天完成[\s\S]*上相机 Mark 点定位/);
  assert.match(summary,/仍在阻塞[\s\S]*触发通讯/);
  assert.doesNotMatch(summary,/确认本日无须执行的试验/);
  await page.locator("#week-filter [name=until]").fill(previousDay);
  await click(page,"更新摘要");
  const lastWeek=await page.getByLabel("一周摘要文本").inputValue();
  assert.ok(lastWeek.includes('近七天完成\n暂无已完成记录。'));
  assert.match(lastWeek,/复核定位样件/);
  await click(phone,"刷新");
  await click(phone,"工程进度导出");
  await click(phone,"一周进展");
  await phone.getByLabel("一周摘要文本").waitFor();
  assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  console.log("PASS: 选择模板任务、复制结构、昨日计划确认或略过、验收拦截及回读、两版定稿与旧 Excel、按日期周摘要及手机视口");
}

async function operationsV14(browser) {
  const web=await pageFor(browser,{width:1440,height:900},{clipboard:true});
  const phone=await pageFor(browser,{width:390,height:844});
  const modal=web.locator("#machine-editor");
  const openMachine=(page,code)=>page.locator(".m-item").filter({hasText:code}).getByRole("button",{name:"查看机台",exact:true}).click();
  const nodeRow=title=>web.locator(".ops-row").filter({hasText:title});
  const machine=()=>snapshot.data.machines.find(row=>row.code==="A03");
  const machineTask=()=>snapshot.data.machineTasks.find(row=>row.machineId===machine().id && row.title==="触发通讯");
  await openMachine(web,"A03");
  await click(web,"新增节点");
  await edit(web,{title:"待完成联调",dueDate:previousDay});
  await click(web,"新增节点");
  await edit(web,{title:"试生产验证",dueDate:day,status:"blocked",result:"等待试产样品"});
  await click(web,"机台总览");
  await web.getByRole("heading",{name:"关键节点预警"}).waitFor();
  await nodeRow("待完成联调").getByText("逾期",{exact:true}).waitFor();
  await nodeRow("试生产验证").getByText("阻塞",{exact:true}).waitFor();
  await openMachine(web,"A03");
  await nodeRow("待完成联调").getByRole("button",{name:"编辑节点"}).click();
  await modal.locator("[name=status]").selectOption("done");
  await modal.locator("[name=completedDate]").fill(day);
  await click(web,"保存");
  await modal.getByText(/完成节点前/).waitFor();
  await edit(web,{result:"实际触发联调通过"});
  await click(web,"机台总览");
  assert.equal(await nodeRow("待完成联调").count(),0);

  await click(web,"工位工作台");
  await click(web,"新建工单");
  await edit(web,{title:"联调漏拍待复查",solution:"复核边沿接收",machineTaskId:machineTask().id});
  await click(web,"机台总览");
  await openMachine(web,"A03");
  await click(web,"机台交接");
  const handoff=await web.getByLabel("机台交接文本").inputValue();
  assert.match(handoff,/试生产验证/);
  assert.match(handoff,/开放 PLC 联调窗口/);
  const links=web.getByRole("link",{name:/联调漏拍待复查/});
  assert.ok(await links.count()>0);
  await links.first().click();
  await web.getByRole("heading",{name:"联调漏拍待复查"}).waitFor();
  await click(web,"历史检索");
  const form=web.locator("#ops-search");
  await form.locator("[name=query]").fill("边沿 复查");
  await form.locator("[name=type]").selectOption(machine().type);
  await form.locator("[name=from]").fill(day);
  await form.locator("[name=until]").fill(day);
  await click(web,"搜索");
  await nodeRow("联调漏拍待复查").getByRole("link",{name:"打开原记录"}).click();
  await web.getByRole("heading",{name:"联调漏拍待复查"}).waitFor();
  await click(web,"历史检索");
  await form.locator("[name=query]").fill("发布后的补充进度");
  await form.locator("[name=kind]").selectOption("机台进度");
  await click(web,"搜索");
  await nodeRow("上相机 Mark 点定位").getByRole("link",{name:"打开原记录"}).click();
  assert.equal(await web.locator("#machine-history-filter [name=date]").inputValue(),day);

  await click(web,"项目与工位");
  await click(web,"编辑项目");
  await edit(web,{publicLabel:"对外项目甲",publicCustomer:"对外客户甲"});
  const privateWork="内部专用识别串：X-793";
  const shareWork="已完成触发复核";
  await click(web,"机台总览");
  await openMachine(web,"A03");
  await click(web,"编辑机台");
  await modal.getByText("对外显示（可选）",{exact:true}).click();
  await edit(web,{owner:"内部姓名-839",publicCode:"PUB-C",publicLabel:"对外设备",publicOwner:"班组甲"});
  const taskCard=web.locator(".m-task").filter({has:web.getByText("触发通讯",{exact:true})}).first();
  await taskCard.getByRole("button",{name:"编辑今日进度"}).click();
  await modal.getByText("对外摘要（可选）",{exact:true}).click();
  await edit(web,{work:privateWork,problem:"内部参数 721",shareWork,shareIssue:"等待验证材料",sharePlan:"确认样件后复测"});
  await click(web,"工程进度导出");
  assert.match(await web.getByLabel("精简日报文本").inputValue(),/X-793/);
  await web.locator("#machine-export-filter [name=audience]").selectOption("external");
  const outward=await web.getByLabel("精简日报文本").inputValue();
  assert.match(outward,/对外客户甲/);
  assert.match(outward,/PUB-C/);
  assert.match(outward,/等待验证材料/);
  assert.doesNotMatch(outward,/A03|匿名项目 A|触发通讯|X-793|内部参数|PLC 联调窗口|839/);
  const requested=web.waitForEvent("download");
  await click(web,"下载 Excel");
  await modal.getByText(/对外版 · 机台任务明细/).waitFor();
  await click(web,"确认下载");
  const download=await requested;
  assert.equal(download.suggestedFilename(),"工程进度日报_"+day+"_对外.xlsx");
  const shareBook=new ExcelJS.Workbook();
  await shareBook.xlsx.readFile(await download.path());
  assert.equal(shareBook.getWorksheet("机台汇总").getCell("H1").value,"对外版");
  const cells=shareBook.worksheets.flatMap(sheet=>sheet.getSheetValues()).flat().filter(v=>typeof v==="string").join("|");
  assert.match(cells,/对外设备 \/ 班组甲/);
  assert.match(cells,/等待验证材料/);
  assert.doesNotMatch(cells,/A03|X-793|内部参数|839|匿名项目 A/);
  await click(web,"保存定稿");
  await click(web,"确认保存定稿");
  await modal.waitFor({state:"hidden"});
  assert.equal(snapshot.data.machineEditions.at(-1).scope.audience,"external");
  assert.doesNotMatch(snapshot.data.machineEditions.at(-1).text,/X-793/);

  const rootId=snapshot.data.projects[0].id;
  await web.locator("#machine-export-filter [name=project]").selectOption(rootId);
  await click(web,"保存定稿");
  await click(web,"确认保存定稿");
  await modal.waitFor({state:"hidden"});
  assert.equal(snapshot.data.machineEditions.at(-1).scope.projectId,rootId);

  await click(web,"项目备份");
  const exportWaiting=web.waitForEvent("download");
  await click(web,"下载备份");
  const exported=JSON.parse(await fs.readFile(await (await exportWaiting).path(),"utf8"));
  assert.equal(exported.data.projects.length,1);
  assert.equal(exported.data.projects[0].name,"匿名项目 A");
  assert.equal(exported.data.machines.length,3);
  assert.ok(!exported.data.machines.some(row=>row.code==="A04"));
  assert.equal(exported.data.machineEditions.length,1);
  assert.ok(!exported.data.machineEditions.some(row=>!row.scope.projectId && !row.scope.machineId));
  assert.ok(exported.data.tickets.some(row=>row.title==="联调漏拍待复查"));
  const target=exported.data.machineProgress.find(row=>row.taskId===machineTask().id && row.date===day);
  const oldDay=new Date(day+"T00:00:00Z");
  oldDay.setUTCDate(oldDay.getUTCDate()-9);
  const missing={...target,date:oldDay.toISOString().slice(0,10),work:"备份恢复样例"};
  const originalCount=snapshot.data.machineProgress.length;
  exported.data.machineProgress.push(missing);
  exported.data.projects[0].name="备份中的不同名称";
  await web.locator("#ops-backup-file").setInputFiles({
    name:"workbench-test.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(exported))
  });
  await web.getByText("备份中的不同名称｜恢复预览").waitFor();
  const projectCounts=await web.locator(".ops-backup-table tr").filter({hasText:/^项目/}).locator("td").allTextContents();
  assert.deepEqual(projectCounts,["项目","0","0","1"]);
  await web.getByText("查看恢复明细",{exact:true}).click();
  await web.locator(".ops-restore-preview").getByText(/进度 · 触发通讯/).first().waitFor();
  await web.locator(".ops-restore-preview").getByText(/当前记录与备份不同/).waitFor();
  assert.equal(snapshot.data.machineProgress.length,originalCount);
  await click(web,"确认恢复");
  await click(web,"恢复缺失记录");
  await web.getByText("已恢复 1 条记录。").waitFor();
  assert.equal(snapshot.data.machineProgress.length,originalCount+1);
  assert.equal(snapshot.data.projects[0].name,"匿名项目 A");
  assert.ok(snapshot.data.machineProgress.some(row=>row.work==="备份恢复样例"));
  await web.locator("#ops-backup-file").setInputFiles({
    name:"invalid.json",mimeType:"application/json",buffer:Buffer.from('{"format":"wrong"}')
  });
  await web.getByText(/文件格式不匹配/).waitFor();
  assert.equal(snapshot.data.machineProgress.length,originalCount+1);

  await click(phone,"刷新");
  await openMachine(phone,"A03");
  await click(phone,"机台交接");
  assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  console.log("PASS: 节点预警和完工条件、机台交接原链接、筛选检索、对外 Excel 字段隔离和定稿、项目备份范围与增量恢复、手机布局");
}

async function localPreview() {
  const root=path.resolve("_dist");
  const mime={html:"text/html; charset=utf-8",js:"text/javascript; charset=utf-8",css:"text/css; charset=utf-8",
    json:"application/json; charset=utf-8",png:"image/png",webmanifest:"application/manifest+json"};
  const server=http.createServer(async (request,response)=>{
    try {
      const pathname=decodeURIComponent(new URL(request.url,"http://127.0.0.1").pathname);
      const target=path.resolve(root,"."+ (pathname==="/" ? "/index.html" : pathname));
      if (!target.startsWith(root+path.sep)) { response.writeHead(403).end(); return; }
      const bytes=await fs.readFile(target);
      response.writeHead(200,{"Content-Type":mime[path.extname(target).slice(1)] || "application/octet-stream"}).end(bytes);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  base="http://127.0.0.1:"+server.address().port+"/";
  return server;
}

async function main() {
  const server=base ? null : await localPreview();
  let browser;
  try {
    browser=await chromium.launch({channel:process.env.V11_BROWSER || "chrome"});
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
    await click(desktop,"确认下载");
    const file=await download;
    assert.equal(file.suggestedFilename(),"工程进度日报_"+day+".xlsx");
    const folder=await fs.mkdtemp(path.join(os.tmpdir(),"vision-workbench-xlsx-"));
    const sample=path.join(folder,file.suggestedFilename());
    await file.saveAs(sample);
    const book=new ExcelJS.Workbook();
    await book.xlsx.readFile(sample);
    assert.deepEqual(book.worksheets.map(s=>s.name),["机台任务明细","机台汇总"]);
    const detail=book.worksheets[0], summary=book.worksheets[1];
    assert.equal(book.views[0].activeTab,1);
    assert.equal(detail.rowCount,12);
    assert.equal(summary.rowCount,9);
    assert.equal(summary.getCell("A1").value,"工程进度日报");
    assert.match(summary.getCell("A2").value,new RegExp(day));
    assert.equal(summary.getCell("H1").value,"内部版");
    assert.equal(detail.getCell("G7").value,"复核触发信号");
    assert.equal(detail.getCell("H7").value,"待验证");
    assert.equal(detail.getCell("J7").value,"复测连拍");
    assert.equal(detail.getCell("I7").value,null);
    assert.equal(detail.getCell("A7").numFmt,"yyyy-mm-dd");
    assert.equal(detail.getCell("H7").font.color.argb,"FF8E5D13");
    assert.equal(detail.getCell("G7").alignment.wrapText,true);
    assert.equal(detail.autoFilter,"A6:J12");
    assert.equal(summary.autoFilter,"A6:J9");
    assert.equal(detail.views[0].ySplit,6);
    assert.equal(summary.views[0].ySplit,6);
    assert.equal(summary.views[0].zoomScale,90);
    assert.equal(detail.pageSetup.printTitlesRow,"6:6");
    assert.ok(detail.getColumn(7).width>20);
    assert.equal(summary.getCell("E8").value,1);
    assert.equal(summary.getCell("G7").value,1);
    assert.equal(summary.getCell("I9").value,"未填写");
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
    await click(phone,"确认下载");
    const phoneBook=new ExcelJS.Workbook();
    await phoneBook.xlsx.readFile(await (await mobileDownload).path());
    assert.equal(phoneBook.worksheets[1].rowCount,10);
    assert.ok(phoneBook.worksheets[1].getColumn(1).values.includes("匿名项目 B"));
    await fieldWorkflow(browser);
    await shiftContinuity(browser);
    await operationsV14(browser);
    await fieldClosing(browser);
    await projectCloseout(browser);
    assert.deepEqual(errors,[]);
    console.log("PASS: 项目、3 机台、6 任务、当日覆盖、补录、历史、真实 Excel、手机布局、双上下文同步、关联工单与排查、归档保留记录");
    console.log(sample);
  } finally {
    await browser?.close();
    if (server) await new Promise(resolve=>server.close(resolve));
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
