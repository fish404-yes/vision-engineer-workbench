((global) => {
  "use strict";

  function create(host) {
    const {esc, button, heading, editor, db, save, toast, render, go, copy, select, input, area, option} = host;
    const workflow = global.MachineWorkflow;
    const data = global.MachineData;
    const excel = global.MachineExcel;
    let weekEnd = data.today();
    let weekProject = "";

    function applyTemplate(machineId) {
      const templates = workflow.templates(db());
      editor("套用任务模板", select("templateId","选择模板",templates.map(row=>option(row.id,row.name,"")).join("")) +
        '<div class="wide wf-checklist" aria-label="选择要添加的任务"></div><p class="wide wf-muted">已有同名任务会直接保留。</p>',
        async (_,form) => {
          const indexes = [...form.querySelectorAll("[data-template-item]:checked")].map(box=>Number(box.value));
          let count;
          await save(next=>{ count=workflow.applyTemplate(next,machineId,form.elements.templateId.value,indexes); });
          toast("已添加 " + count + " 项模板任务");
        }, form => {
          const list = form.querySelector(".wf-checklist");
          function showItems() {
            const template = templates.find(row=>row.id===form.elements.templateId.value);
            list.innerHTML = template.items.map((task,index) => '<label><input type="checkbox" data-template-item value="' +
              index + '" checked><span>' + esc(task.title) + (task.stationLabel ? " · "+esc(task.stationLabel) : "") + '</span></label>').join("");
          }
          showItems();
          form.elements.templateId.onchange = showItems;
        }, {submitLabel:"添加所选任务"});
    }

    function saveTemplate(machineId) {
      editor("保存机台任务模板", input("name","模板名称","","required maxlength=80") +
        '<p class="wide wf-muted">模板保留在用任务的名称、工位标签、顺序和验收条件。新机台套用后可单独修改。</p>',
        values=>save(next=>workflow.saveTemplate(next,machineId,values.name)), null, {submitLabel:"保存任务模板"});
    }

    function taskPlan(task, brief=false) {
      const entry = workflow.carryover(db(),task);
      if (!entry || (brief && entry.review?.state === "skipped")) return "";
      const { review } = entry;
      let label = "昨日计划待确认";
      if (review?.state === "accepted") label = "今日待办";
      if (review?.state === "skipped") label = "今日已略过";
      return '<div class="wf-plan"><small>' + label + '</small><p>' + esc(review?.text || entry.plan) +
        '</p><div class="m-actions">' + button("review-plan",review?.state === "accepted" ? "修改待办" : "列为今日待办",task.id) +
        (review?.state !== "skipped" ? button("skip-plan","今日略过",task.id) : "") + '</div></div>';
    }

    function todayPlans(groups, date) {
      const entries = [];
      for (const {machine,tasks} of groups) {
        for (const {task,status} of tasks) {
          if (status==="done") continue;
          const card = taskPlan(task,true);
          if (card) entries.push('<article class="wf-current"><strong>'+esc(machine.code+" · "+task.title)+'</strong>'+card+'</article>');
        }
      }
      if (!entries.length) return "";
      return '<details class="card m-card wf-today" open><summary>今日待办（' +
        entries.length + '） <small class="wf-muted">' + esc(date) + '</small></summary>' + entries.join("") + '</details>';
    }

    function editPlan(taskId) {
      const task = db().machineTasks.find(row=>row.id===taskId);
      const item = task && workflow.carryover(db(),task);
      if (!item) return toast("未找到可接续的计划。");
      editor("确认今日待办", '<p class="wide wf-muted">来自 '+esc(item.sourceDate)+" · "+esc(task.title)+'</p>' +
        area("plan","今日待办",item.review?.text || item.plan,"required maxlength=3000 rows=3"),
        values=>save(next=>workflow.reviewPlan(next,taskId,data.today(),"accepted",values.plan)),null,{submitLabel:"确认待办"});
    }

    function dayScope(filters, groups) {
      const selected = filters.machine ? groups.find(group=>group.machine.id===filters.machine) : null;
      return {
        date:filters.date, projectId:filters.project, machineId:filters.machine, audience:filters.audience,
        projectName:filters.project && groups[0]?.project?.name ? groups[0].project.name : "全部项目",
        machineName:selected ? selected.machine.code + " · " + selected.machine.name : "全部机台",
      };
    }

    function finalize(filters, groups) {
      if (!groups.length) return toast("所选范围暂无机台。");
      const scope = dayScope(filters,groups);
      const rows = excel.rowsFor(groups,scope.date);
      const draft = data.summarize(groups,scope.date);
      editor("保存日报定稿", '<div class="wide m-export-confirm"><p>日期 · '+esc(scope.date)+
        '</p><p>范围 · '+esc(scope.projectName+" / "+scope.machineName)+'</p>' +
        '<p>保存此刻的微信文本和两张 Excel 工作表。下次保存会生成新版本。</p></div>',
        () => save(next=>workflow.saveEdition(next,scope,rows,draft)),null,{submitLabel:"确认保存定稿"});
    }

    function editionsFor(filters) {
      const key = workflow.scopeKey({date:filters.date,projectId:filters.project,machineId:filters.machine,audience:filters.audience});
      return db().machineEditions.filter(row=>workflow.scopeKey(row.scope)===key).sort((a,b)=>b.number-a.number);
    }

    function comparison(filters,groups,draft) {
      const previous = editionsFor(filters)[0];
      if (!previous) return "";
      const changes = workflow.detailChanges(previous.rows,excel.rowsFor(groups,filters.date));
      const textChanged = previous.text!==draft;
      const label = {added:"新增明细",removed:"移出明细",modified:"修改"};
      const value = content => esc(content || "空白");
      const line = row => row.slice(1,4).concat(row[5]).filter(Boolean).join(" · ");
      const title = '<div class="panelhead"><h2>与第 ' + previous.number + ' 版定稿比较</h2></div>';
      if (!changes.length && !textChanged) return '<section class="card wf-compare" aria-label="定稿差异">' +
        title + '<p class="ops-foot">当前内容与这版定稿一致。</p></section>';
      const counts = Object.keys(label).map(kind=>[kind,changes.filter(change=>change.kind===kind).length])
        .filter(([,count])=>count).map(([kind,count])=>({"added":"新增","removed":"移出","modified":"修改"})[kind]+" "+count+" 项");
      return '<section class="card wf-compare" aria-label="定稿差异">' + title +
        (changes.length ? '<details class="wf-differences"><summary>' + esc(counts.join(" · ")) + '</summary>' +
          changes.map(({kind,row,fields})=>{
            const isNewLog = fields?.some(field=>field.index===6 && field.from==="未填写" && field.to && field.to!=="今日无安排");
            const state = fields?.find(field=>field.index===7);
            const contentFields = fields?.filter(field=>field.index!==7);
            return '<article class="wf-diff-row"><strong>' + esc(isNewLog ? "补录进展" : label[kind]) + ' · ' +
              esc(line(row)) + '</strong>' +
              (state ? '<span class="wf-diff-status">' + value(state.from) + ' → ' + value(state.to) + '</span>' : "") +
              (contentFields?.length ? '<dl>' + contentFields.map(({index,from,to})=>
                '<div><dt>' + esc(excel.detailHeaders[index]) + '</dt><dd><small>上次</small><span>' + value(from) +
                '</span></dd><dd><small>当前</small><span>' + value(to) + '</span></dd></div>').join("") + '</dl>' : "") +
              (!fields ? '<p>' + esc([row[7],row[6]].filter(Boolean).join(" · ")) + '</p>' : "") + '</article>';
          }).join("") + '</details>' : "") +
        (textChanged ? '<details class="wf-differences"><summary>微信日报文字有变化</summary>' +
          '<div class="wf-diff-text"><div><strong>上次定稿</strong><p>' + esc(previous.text) + '</p></div>' +
          '<div><strong>当前预览</strong><p>' + esc(draft) + '</p></div></div></details>' : "") + '</section>';
    }

    function editions(filters) {
      const entries = editionsFor(filters);
      return '<section class="card m-card"><div class="panelhead"><h2>此日期与范围的定稿</h2></div>' +
        (entries.length ? entries.map(row=>'<article class="wf-edition"><div><strong>第 '+row.number+' 版</strong>' +
          '<small>'+esc(host.stamp(row.savedAt))+'</small></div>'+button("open-edition","查看定稿",row.id)+'</article>').join("") :
          '<p class="m-empty">暂无定稿。</p>') + '</section>';
    }

    function openEdition(id) {
      const edition = db().machineEditions.find(row=>row.id===id);
      if (!edition) return;
      const {scope} = edition;
      const summary = edition.rows.summary;
      editor("日报定稿 · 第 "+edition.number+" 版", '<div class="wide m-export-confirm"><p>' +
        esc([scope.date,scope.projectName,scope.machineName,summary.length+" 台"].join(" · "))+'</p>' +
        '<button type="button" class="btn wf-copy-edition">复制定稿</button></div>' +
        '<label class="wide">定稿文本<textarea rows="8" readonly aria-label="定稿文本">' + esc(edition.text)+'</textarea></label>',
        async () => { await host.loadExcel(); await excel.downloadRows(edition.rows,scope.date,edition.number,scope.audience); },
        form=>{ form.querySelector(".wf-copy-edition").onclick=()=>copy(edition.text,form.querySelector("textarea")); },
        {submitLabel:"下载定稿 Excel"});
    }

    function weekView() {
      const options = option("","全部项目",weekProject)+db().projects.map(p=>option(p.id,p.name,weekProject)).join("");
      return heading("一周进展","按截至日期汇总近七天的任务记录",button("export","返回日报导出")) +
        '<section class="card m-card"><div class="panelhead"><h2>选择统计范围</h2></div><form id="week-filter" class="m-filters">' +
        input("until","截至日期",weekEnd,'type=date max="'+data.today()+'" required') + select("project","项目",options) +
        '<button class="btn" type="submit">更新摘要</button></form></section>' +
        '<section class="card m-card"><div class="panelhead"><h2>一周摘要</h2>'+button("copy-week","复制周摘要")+'</div>' +
        '<textarea class="m-report" id="week-report" aria-label="一周摘要文本" readonly>'+
        esc(workflow.week(db(),weekEnd,weekProject))+'</textarea></section>';
    }

    document.addEventListener("submit",event=>{
      if (event.target.id!=="week-filter") return;
      event.preventDefault();
      const form = new FormData(event.target);
      if (!data.validDate(form.get("until")) || form.get("until")>data.today()) return;
      weekEnd=form.get("until");
      weekProject=form.get("project");
      render();
    });

    return {
      todayPlans, taskPlan, editions, comparison, finalize, weekView,
      actions: {
        "apply-template":applyTemplate,
        "save-template":saveTemplate,
        "review-plan":editPlan,
        "skip-plan":async id=>{ await save(next=>workflow.reviewPlan(next,id,data.today(),"skipped")); render(); },
        "open-edition":openEdition,
        week:()=>go("week"),
        "copy-week":()=>{ const field=document.querySelector("#week-report"); return copy(field.value,field); },
      },
    };
  }

  global.MachineWorkflowUI = { create };
})(globalThis);
