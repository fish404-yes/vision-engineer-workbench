((global) => {
  "use strict";

  function create(host) {
    const {db,esc,button,heading,editor,input,select,area,option,toast,go,save,render,copy} = host;
    const data=global.MachineData;
    const operations=global.MachineOperations;
    const backup=global.MachineBackup;
    let searchState={ query:"",project:"",type:"",kind:"",from:"",until:"" };
    let resultsOpen=false, showAllAlerts=false;
    let exportProject="", upload=null, uploadNotice="", uploadSequence=0;
    const stateLabels=(map,value)=>Object.entries(map).map(([id,label])=>option(id,label,value)).join("");
    const projectOptions=(current,withAll)=> (withAll ? option("","全部项目",current) : "")+
      db().projects.map(project=>option(project.id,project.name,current)).join("");
    const empty=msg=>'<p class="m-empty">'+esc(msg)+'</p>';
    const refs=items=>items.length ? '<ul class="ops-links">'+items.map(item=>'<li><a href="'+esc(item.href)+'">'+
      esc(item.label+" · "+item.name)+'</a></li>').join("")+'</ul>' : "";

    function alertPanel(groups) {
      const alerts=operations.alerts(groups,data.today());
      if (!alerts.length) return "";
      const visible=showAllAlerts ? alerts : alerts.slice(0,5);
      return '<section class="card m-card"><div class="panelhead"><h2>关键节点预警</h2><span>'+
        alerts.length+' 项</span></div>'+visible.map(entry=>{
        const {node,machine,project,level}=entry;
        return '<article class="ops-row"><div><strong>'+esc(node.title)+'</strong><small>'+
          esc([project?.name,machine.code,machine.name,node.dueDate].filter(Boolean).join(" · "))+'</small>'+
          (node.result ? '<p>'+esc(node.result)+'</p>' : '')+'</div><div class="m-actions">'+
          '<span class="ops-urgency '+level+'">'+operations.urgency[level]+'</span>'+button("machine-view","查看机台",machine.id)+
          '</div></article>';
      }).join("")+(alerts.length>5 ? '<div class="ops-foot">'+button("toggle-alerts",showAllAlerts ? "收起预警" : "查看全部预警")+'</div>' : '')+'</section>';
    }

    function followUpPanel(groups) {
      const entries = operations.followUps(groups);
      if (!entries.length) return "";
      const renderRows = rows => rows.map(({task,machine,project,record,due,overdue})=>{
        const coordination = [
          record.waitingFor && "等待 " + record.waitingFor,
          record.needs && "需协调 " + record.needs,
          record.plan && "下一步 " + record.plan,
        ].filter(Boolean).join(" · ");
        return '<article class="ops-row ops-followup"><div><strong>' + esc(task.title) + '</strong><small>' +
          esc([project?.name,machine.code,machine.name,due.replace("T"," ")].filter(Boolean).join(" · ")) +
          '</small>' + (record.problem ? '<p>' + esc(record.problem) + '</p>' : "") +
          (coordination ? '<p>' + esc(coordination) + '</p>' : "") + '</div><div class="m-actions">' +
          '<span class="ops-urgency ' + (overdue ? "overdue" : "soon") + '">' +
          (overdue ? "跟进已超时" : "今天跟进") + '</span>' + button("progress-followup","记录跟进",task.id) + '</div></article>';
      }).join("");
      return '<section class="card m-card" aria-label="阻塞跟进"><div class="panelhead"><h2>阻塞跟进</h2><span>' +
        entries.length + ' 项</span></div>' + renderRows(entries.slice(0,5)) +
        (entries.length>5 ? '<details class="ops-followup-more"><summary>查看其余 ' + (entries.length-5) +
          ' 项</summary>' + renderRows(entries.slice(5)) + '</details>' : "") + '</section>';
    }

    function milestonePanel(machine) {
      const nodes=(machine.milestones || []).slice().sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
      return '<section class="card m-card"><div class="panelhead"><h2>关键节点</h2>'+
        button("node-new","新增节点",machine.id)+'</div>'+
        (nodes.length ? nodes.map(node=>{
          const risk=operations.nodeRisk(node,data.today());
          return '<article class="ops-row"><div><strong>'+esc(node.title)+'</strong><small>计划 · '+esc(node.dueDate)+
            (node.completedDate ? " · 实际 "+esc(node.completedDate) : "")+'</small>'+
            (node.result ? '<p>'+esc(node.result)+'</p>' : '')+'</div><div class="m-actions"><span class="ops-urgency '+esc(risk||node.status)+'">'+
            esc(operations.urgency[risk] || operations.nodeStates[node.status])+
            '</span>'+button("node-edit","编辑节点",machine.id+"|"+node.id)+'</div></article>';
        }).join("") : empty("添加联调完成、试生产验证或客户验收等节点。"))+'</section>';
    }

    function editNode(machineId,nodeId) {
      const machine=db().machines.find(row=>row.id===machineId);
      const node=(machine?.milestones || []).find(entry=>entry.id===nodeId)||{};
      editor(nodeId?"编辑关键节点":"新增关键节点",
        input("title","节点名称",node.title,"required maxlength=120")+
        input("dueDate","计划日期",node.dueDate,"type=date required")+
        select("status","节点状态",stateLabels(operations.nodeStates,node.status||"planned"))+
        input("completedDate","实际完成日期",node.completedDate,'type=date max="'+data.today()+'"')+
        area("result","实际结果或阻塞说明",node.result,"rows=3 maxlength=1800"),
        values=>save(next=>operations.saveNode(next,machineId,nodeId,values)),form=>{
          const fld=form.elements.completedDate;
          function update() {
            const isDone=form.elements.status.value==="done";
            fld.closest("label").hidden=!isDone;
            fld.required=isDone;
          }
          form.elements.status.onchange=update;
          update();
        });
    }

    function handoffView(machineId) {
      const group=data.scope(db(),data.today(),"",machineId)[0];
      if (!group) return empty("机台不存在。");
      const {machine,project,counts}=group;
      const nodes=(machine.milestones || []).filter(row=>row.status!=="done");
      const tasks=operations.handoff(group);
      const label=[project?.name,machine.code,machine.name].filter(Boolean).join(" · ");
      const last=group.tasks.map(t=>t.latestRecord).filter(row=>row?.work)
        .sort((a,b)=>b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt))[0];
      const lines=[label+"｜交接 "+data.today(),
        ["机台状态 "+data.machineStates[machine.status],machine.owner && "负责人 "+machine.owner,
         machine.stage && "阶段 "+machine.stage].filter(Boolean).join(" · "),
        "任务 "+group.tasks.length+" 项，已完成 "+counts.done+"，待验证 "+counts.verify+"，阻塞 "+counts.blocked,
        last ? "最近工作 "+last.date+" "+last.work : "最近工作暂无记录",
        ...nodes.map(row=>"节点 "+row.title+"｜"+row.dueDate+"｜"+operations.nodeStates[row.status]+(row.result?"｜"+row.result:"")),
        ...tasks.map(row=>[
          row.task.title+"｜"+data.statuses[row.status],
          row.record?.problem && "问题 "+row.record.problem, row.coordination, row.next && "下一步 "+row.next,
        ].filter(Boolean).join("｜")),
      ];
      return heading("机台交接",label,button("machine-view","返回机台",machineId)+button("copy-handoff","复制交接"))+
        '<section class="card m-card"><div class="panelhead"><h2>现场摘要</h2></div>'+
        '<textarea class="m-report ops-handoff" id="handoff-text" aria-label="机台交接文本" readonly>'+esc(lines.join("\n"))+'</textarea></section>'+
        '<section class="card m-card"><div class="panelhead"><h2>待跟进任务</h2></div>'+
        (tasks.length ? tasks.map(row=>'<article class="ops-row"><div><strong>'+esc(row.task.title)+'</strong><small>'+
          esc(data.statuses[row.status])+'</small>'+(row.record?.problem ? '<p>问题 · '+esc(row.record.problem)+'</p>' : '')+
          (row.coordination ? '<p>'+esc(row.coordination)+'</p>' : '')+(row.next ? '<p>下一步 · '+esc(row.next)+'</p>' : '')+
          refs(operations.references(db(),group,row.task.id))+'</div></article>').join("") : empty("暂无待跟进任务。"))+'</section>'+
        '<section class="card m-card"><div class="panelhead"><h2>关联工单与验收</h2></div>'+
        (refs(operations.references(db(),group)) || empty("暂无关联记录。"))+'</section>';
    }

    function searchView() {
      const types=[...new Set(db().machines.flatMap(row=>row.type ? [row.type] : []))].sort((a,b)=>a.localeCompare(b,"zh-CN"));
      const kinds=["故障工单","参数变更","测试验收","机台进度"];
      const results=resultsOpen ? operations.search(db(),searchState) : [];
      return heading("跨机台历史检索","查找以往工单、现场记录与验收结果","")+
        '<section class="card m-card"><div class="panelhead"><h2>检索范围</h2></div><form class="m-filters" id="ops-search">'+
        input("query","关键词",searchState.query,'maxlength=140 placeholder="例如 触发 漏拍"')+
        select("project","项目",projectOptions(searchState.project,true))+
        select("type","设备类型",option("","全部类型",searchState.type)+types.map(row=>option(row,row,searchState.type)).join(""))+
        select("kind","记录类别",option("","全部记录",searchState.kind)+kinds.map(row=>option(row,row,searchState.kind)).join(""))+
        input("from","开始日期",searchState.from,"type=date")+input("until","截止日期",searchState.until,"type=date")+
        '<button type="submit" class="btn primary">搜索</button></form></section>'+
        (resultsOpen ? '<section class="card m-card"><div class="panelhead"><h2>检索结果</h2><span>'+results.length+' 条</span></div>'+
          (results.length ? results.slice(0,100).map(row=>'<article class="ops-row"><div><strong>'+esc(row.title)+'</strong><small>'+
            esc([row.date,row.kind,row.project.name,row.machine?.code,row.machine?.name].filter(Boolean).join(" · "))+'</small>'+
            (row.summary ? '<p>'+esc(row.summary)+'</p>' : '')+'</div><a class="btn" href="'+esc(row.url)+'">打开原记录</a></article>').join("")+
            (results.length>100 ? empty("仅显示最近 100 条，可缩小日期或项目范围。") : "") : empty("没有找到符合条件的记录。"))+
          '</section>' : "");
    }

    function backupView() {
      const selected=exportProject || db().projects[0]?.id || "";
      let preview="";
      if (upload) {
        const table=Object.entries(upload.plan.counts);
        const total=table.reduce((sum,[,row])=>sum+row.add,0);
        preview='<div class="ops-foot"><strong>'+esc(upload.plan.project.name)+'｜恢复预览</strong>'+
          '<table class="ops-backup-table"><thead><tr><th>数据</th><th>新增</th><th>已存在</th><th>冲突或跳过</th></tr></thead><tbody>'+
          table.map(([name,row])=>'<tr><td>'+esc(backup.labels[name])+'</td><td>'+row.add+'</td><td>'+row.same+'</td><td>'+row.conflict+'</td></tr>').join("")+
          '</tbody></table><details class="ops-restore-preview"><summary>查看恢复明细</summary><ul>'+
          upload.plan.items.map(item=>{
            const states={add:"新增",same:"已存在",conflict:"跳过"};
            return '<li><strong>'+esc(states[item.state])+'</strong> · '+esc(
              [backup.labels[item.name],item.title,item.when,item.reason].filter(Boolean).join(" · "))+'</li>';
          }).join("")+'</ul></details><p>'+esc(total ? "确认后只新增上述缺失记录。":"当前没有可新增记录。")+'</p>'+
          (total ? button("restore-project","确认恢复", "",true) : "")+'</div>';
      }
      return heading("项目备份与恢复","在本机下载单项目的记录，也可预览备份并增量恢复","")+
        '<section class="card m-card"><div class="panelhead"><h2>下载项目备份</h2></div>'+
        '<div class="m-filters"><label>选择项目<select id="ops-backup-project">'+projectOptions(selected,false)+'</select></label>'+
        button("backup-project","下载备份")+'</div><p class="ops-foot wf-muted">备份可能包含内部现场记录。请存入你有权限的安全位置。</p></section>'+
        '<section class="card m-card"><div class="panelhead"><h2>恢复项目备份</h2></div><div class="m-filters"><label>选择备份文件'+
        '<input type="file" id="ops-backup-file" accept=".json,application/json"></label></div>'+
        (uploadNotice ? '<p class="ops-foot" role="status">'+esc(uploadNotice)+'</p>' : '')+preview+'</section>';
    }

    function downloadBackup() {
      const value=document.querySelector("#ops-backup-project")?.value;
      const file=backup.exportProject(db(),value);
      const url=URL.createObjectURL(new Blob([JSON.stringify(file)],{type:"application/json"}));
      const anchor=document.createElement("a");
      anchor.href=url;
      anchor.download="视觉工作台_项目备份_"+data.today()+".json";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    }

    async function inspectFile(file) {
      const generation=++uploadSequence;
      upload=null;
      uploadNotice="";
      if (!file) { render(); return; }
      try {
        if (file.size > 8*1024*1024) throw Error("文件超过现有工作区单次保存上限。");
        let decoded;
        try { decoded=JSON.parse((await file.text()).replace(/^\uFEFF/,"")); }
        catch { throw Error("文件无法读取为工作台备份。"); }
        const plan=backup.preview(db(),decoded);
        if (generation!==uploadSequence) return;
        upload={file:decoded,plan};
      } catch(error) {
        if (generation!==uploadSequence) return;
        uploadNotice=error.message;
      }
      render();
    }

    function confirmRestore() {
      if (!upload) return;
      const {file,plan}=upload;
      const size=Object.values(plan.counts).reduce((sum,row)=>sum+row.add,0);
      if (!size) return;
      editor("确认恢复项目备份",'<p class="wide">项目 · '+esc(plan.project.name)+'<br>新增记录 · '+size+
        '<br>已存在和冲突的内容会保留当前版本。</p>',
        async()=>{
          await save(next=>backup.restore(next,file,plan.signature));
          upload={file,plan:backup.preview(db(),file)};
          uploadNotice="已恢复 "+size+" 条记录。";
        },null,{submitLabel:"恢复缺失记录"});
    }

    document.addEventListener("submit",event=>{
      if (event.target.id!=="ops-search") return;
      event.preventDefault();
      const values=Object.fromEntries(new FormData(event.target));
      if (values.from && values.until && values.from>values.until) return toast("开始日期应早于或等于截止日期。");
      searchState=values;
      resultsOpen=true;
      render();
    });
    document.addEventListener("change",event=>{
      if (event.target.id==="ops-backup-project") exportProject=event.target.value;
      if (event.target.id==="ops-backup-file") void inspectFile(event.target.files[0]);
    });
    return {
      alertPanel,followUpPanel,milestonePanel,handoffView,searchView,backupView,
      actions:{
        "toggle-alerts":()=>{showAllAlerts=!showAllAlerts;render();},
        "node-new":id=>editNode(id),
        "node-edit":key=>editNode(...key.split("|")),
        handoff:id=>go("handoff/"+id),
        "copy-handoff":()=>{const field=document.querySelector("#handoff-text");return copy(field.value,field);},
        "backup-project":downloadBackup,
        "restore-project":confirmRestore,
      },
    };
  }

  global.MachineOperationsUI={create};
})(globalThis);
