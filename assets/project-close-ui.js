((global) => {
  "use strict";

  function create(host) {
    const {db,project,esc,button,heading,editor,input,area,option,select,toast,render,save,stamp} = host;
    const data = global.MachineData;
    const model = global.ProjectClose;
    const backup = global.MachineBackup;
    let projectId = "", draft = null;

    const getFinal = id => model.savedFor(db(),id);
    const range = final => final.firstDay ? final.firstDay + " 至 " + final.lastDay : "暂无工程进度记录";
    const metrics = final => {
      const {summary,finalTasks,history} = final.rows;
      return summary.length + " 台机台 · " + finalTasks.length + " 项任务 · " + history.length + " 条工程进度";
    };

    function preview() {
      if (!draft) return "";
      const remaining = draft.rows.finalTasks.filter(row=>row[7]!==data.statuses.done).length;
      return '<section class="card m-card pc-preview"><div class="panelhead"><h2>最终总结预览</h2>' +
        button("project-save-final","保存最终总结","",true) + '</div><div class="pc-pad"><p><strong>' +
        esc(draft.projectName) + '</strong> · 结项 ' + esc(draft.date) + '</p><p>' + esc(metrics(draft)) +
        ' · ' + remaining + ' 项尚未完成</p><p>记录日期 · ' + esc(range(draft)) +
        '</p><p class="pc-note">' + esc(draft.conclusion) + '</p></div></section>';
    }

    function archive() {
      const finals = db().projectClosures.toSorted((a,b)=>b.savedAt.localeCompare(a.savedAt));
      return '<section class="card m-card"><div class="panelhead"><h2>已保存的项目最终总结</h2></div>' +
        (finals.length ? finals.map(final=>{
          const active = db().projects.some(row=>row.id===final.projectId);
          return '<article class="ops-row pc-entry"><div><strong>' + esc(final.projectName) + '</strong><small>' +
            esc([final.projectCode,"结项 "+final.date,metrics(final)].filter(Boolean).join(" · ")) + '</small><small>' +
            esc(final.cleanedAt ? "工作资料已清理 · "+stamp(final.cleanedAt) : "保存于 "+stamp(final.savedAt)) +
            '</small><p class="pc-note">' + esc(final.conclusion) + '</p></div><div class="m-actions">' +
            button("project-download-final","下载最终 Excel",final.projectId) +
            (active && !final.cleanedAt ? button("project-clean-data","清理项目资料",final.projectId) : "") + '</div></article>';
        }).join("") : '<p class="ops-foot">暂无已保存的项目总结。</p>') + '</section>';
    }

    function view() {
      const projects = db().projects;
      if (!projects.some(row=>row.id===projectId)) projectId = projects.find(row=>row.id===project())?.id || projects[0]?.id || "";
      const sources = projects.map(row=>option(row.id,row.name,projectId)).join("");
      const final = getFinal(projectId);
      return heading("项目结项","汇总实际工程进度，保存一份最终总结", "") +
        (projectId ? '<section class="card m-card"><div class="panelhead"><h2>生成项目总结</h2></div>' +
          '<form id="project-close-form" class="pc-pad"><div class="m-form-grid">' +
          select("project","待结项项目",sources) +
          input("date","结项日期",draft?.date || final?.date || data.today(),'type=date required max="'+data.today()+'"') +
          area("conclusion","结项结论与遗留事项",draft?.conclusion || final?.conclusion || "",
            'required maxlength=1200 rows=4 placeholder="填写已交付成果、验收结论和需要交接的事项"') +
          '</div><div class="pc-actions"><button class="btn primary" type="submit">生成总结预览</button></div></form></section>' : "") +
        preview() + archive();
    }

    async function saveFinal() {
      if (!draft) return toast("请先生成总结预览。");
      const snapshot = draft;
      await save(next=>model.saveFinal(next,snapshot));
      draft = null;
      render();
    }

    async function download(id) {
      const final = getFinal(id);
      if (!final) return toast("找不到这份最终总结。");
      await host.loadExcel();
      await global.MachineExcel.downloadCloseout(final);
    }

    function clean(id) {
      const final = getFinal(id);
      if (!final || final.cleanedAt) return;
      const source = backup.projectRows(db(),id);
      const [selected] = source.projects;
      const ids = new Set(source.machineTasks.map(task=>task.id));
      const localDrafts = host.listProgressDrafts().filter(row=>ids.has(row.taskId)).length;
      const counts = Object.entries(source).filter(([,rows])=>rows.length).map(([key,rows])=>
        '<li>'+esc(backup.labels[key])+' <strong>'+rows.length+'</strong></li>').join("");
      editor("清理项目资料",'<div class="wide pc-warning"><p><strong>'+esc(selected.name)+'</strong> 的最终总结已保存。</p>' +
        '<p>确认后将永久清理以下工作资料。跨项目定稿、通用任务模板和已保存的最终总结仍可查阅。</p>' +
        '<ul class="pc-counts">'+counts+'</ul>' +
        (localDrafts ? '<p>此设备有 '+localDrafts+' 条本项目未同步草稿。确认清理也会清除这些草稿。</p>' : "") +
        '</div>' + input("confirmation","输入完整项目名称确认","",'required autocomplete="off" spellcheck="false"'), async ({confirmation})=>{
          let cleared = [];
          await save(async next=>{ cleared = await model.clean(next,id,confirmation); });
          host.clearProjectDrafts(cleared);
          if (draft?.projectId===id) draft = null;
          host.refreshProjectSelection();
        },null,{submitLabel:"永久清理此项目",danger:true,confirmDiscard:false});
    }

    document.addEventListener("change",event=>{
      if (event.target.name!=="project" || !event.target.closest("#project-close-form")) return;
      projectId = event.target.value;
      draft = null;
      render();
    });
    document.addEventListener("input",event=>{
      if (!draft || event.target.name==="project" || !event.target.closest("#project-close-form")) return;
      draft = null;
      document.querySelector(".pc-preview")?.remove();
    });
    document.addEventListener("submit",async event=>{
      if (event.target.id!=="project-close-form") return;
      event.preventDefault();
      const form = event.target;
      const submit = form.querySelector("button[type=submit]");
      const fields = new FormData(form);
      submit.disabled = true;
      try {
        const next = await model.prepare(db(),fields.get("project"),fields.get("date"),fields.get("conclusion"));
        if (!form.isConnected || projectId!==next.projectId || form.elements.date.value!==fields.get("date") ||
            form.elements.conclusion.value!==fields.get("conclusion")) return;
        draft = next;
        render();
      } catch (error) { toast(error.message); }
      finally { submit.disabled = false; }
    });

    return {view,actions:{
      "project-save-final":saveFinal,"project-download-final":download,"project-clean-data":clean,
    }};
  }

  global.ProjectCloseUI = {create};
})(globalThis);
