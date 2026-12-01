/* Local entry and review of the source records used by the report center. */
(() => {
  'use strict';

  const types = {station: '项目与工位记录', check: '调试检查清单', issue: '故障工单', parameter: '参数变更记录', test: '测试验收记录'};
  const states = {planned: '计划中', doing: '进行中', verify: '待验证', done: '已完成', open: '未解决', resolved: '已解决'};
  const projectRisks = {auto: '根据记录判断', green: '绿色 · 正常', yellow: '黄色 · 风险', red: '红色 · 阻塞或已影响里程碑'};
  const recordRisks = {'': '未标记', potential: '存在潜在风险', blocked: '已阻塞或已影响里程碑'};
  const localToday = () => {
    const now = new Date();
    return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  };
  const newId = () => crypto.randomUUID();
  const make = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  function button(label, action, style = 'wb-entry-btn') {
    const btn = make('button', style, label);
    btn.type = 'button';
    btn.addEventListener('click', action);
    return btn;
  }
  function fillOptions(select, choices, value) {
    select.replaceChildren();
    for (const [key, text] of Object.entries(choices)) select.add(new Option(text, key));
    select.value = String(value ?? '');
  }
  function field(container, name, title, value, opts = {}) {
    const label = make('label', 'wb-entry-field' + (opts.wide ? ' wb-entry-wide' : ''));
    const caption = make('span', 'wb-entry-label', title);
    const el = make(opts.choices ? 'select' : opts.multiline ? 'textarea' : 'input');
    if (opts.choices) fillOptions(el, opts.choices, value);
    else {
      if (opts.multiline) el.rows = 2;
      else el.type = opts.type || 'text';
      el.value = String(value ?? '');
    }
    el.name = name;
    el.required = !!opts.required;
    if (el.required) caption.append(make('span', 'wb-entry-required', ' *'));
    for (const key of ['min', 'max', 'step', 'placeholder']) {
      if (opts[key] !== undefined) el[key] = opts[key];
    }
    el.addEventListener('input', () => el.setCustomValidity(''));
    label.append(caption, el);
    if (opts.hint) label.append(make('small', '', opts.hint));
    container.append(label);
    return el;
  }
  const section = (container, title) => container.append(make('h3', 'wb-entry-section', title));
  const percentOpts = {type:'number', min:0, max:100, step:'any', placeholder:'待补充'};

  function open(kind, context) {
    const {db} = context;
    const today = localToday();
    const date = context.date || today;
    const projectId = context.projectId || db.projects[0]?.id || '';
    const project = db.projects.find(p => p.id === projectId);
    const stations = db.stations.filter(s => s.projectId === projectId);
    const stationId = stations.some(s => s.id === context.stationId) ? context.stationId : '';
    const stationNames = Object.fromEntries(stations.map(s => [s.id, s.name]));
    const dialog = make('dialog', 'wb-entry-dialog');
    dialog.setAttribute('aria-labelledby', 'wb-entry-title');
    const head = make('header', 'wb-entry-head');
    const title = make('h2');
    title.id = 'wb-entry-title';
    const close = button('×', () => dialog.close(), 'wb-entry-close');
    close.setAttribute('aria-label','关闭');
    head.append(title, close);
    const body = make('div','wb-entry-body');
    const foot = make('footer','wb-entry-foot');
    dialog.append(head, body, foot);
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    document.body.append(dialog);
    dialog.showModal();

    function reset(label) {
      title.textContent = label;
      body.replaceChildren();
      foot.replaceChildren();
      body.scrollTop = 0;
    }
    function openForm(label, collection, original, build, selection, validate) {
      reset(label);
      const form = make('form','wb-entry-form');
      form.id = 'wb-entry-form';
      form.autocomplete = 'off';
      body.append(form);
      build(form, original || {});
      const err = make('p','wb-entry-error');
      err.setAttribute('role','alert');
      form.append(err);
      const submit = make('button','wb-entry-btn wb-entry-primary','保存');
      submit.type = 'submit';
      submit.setAttribute('form', form.id);
      foot.append(button('取消', () => dialog.close()), submit);
      form.addEventListener('submit', async ev => {
        ev.preventDefault();
        if (submit.disabled) return;
        for (const el of form.querySelectorAll('input[required], textarea[required]')) {
          if (!el.value.trim()) {
            el.setCustomValidity('请填写此项。');
            el.reportValidity();
            return;
          }
        }
        const values = Object.fromEntries(Array.from(new FormData(form), ([k,v]) => [k, String(v).trim()]));
        if (validate && !validate(values, form)) return;
        const entry = {...original, id: original?.id || newId(), ...values};
        if (collection !== 'projects') entry.projectId = projectId;
        const rows = original ? db[collection].map(item => item.id === entry.id ? entry : item) : [...db[collection], entry];
        submit.disabled = true;
        try {
          const ok = await context.save({...db, [collection]: rows}, selection(entry));
          if (ok === false) throw new Error('请检查存储空间后重试。');
          dialog.close();
        } catch (error) {
          err.textContent = '未能保存。' + (error.message || '');
          err.scrollIntoView({block:'nearest'});
        } finally {
          submit.disabled = false;
        }
      });
      form.querySelector('input,select,textarea')?.focus({preventScroll:true});
    }
    function editProject(original) {
      openForm(original ? '编辑项目' : '新建项目', 'projects', original, (f, p) => {
        field(f, 'name', '项目名称', p.name, {required:true, placeholder:'输入项目名称'});
        field(f, 'customer', '客户名称', p.customer);
        field(f, 'deadline', '计划交付日期', p.deadline, {type:'date'});
        field(f, 'progress', '已确认整体进度（%）', p.progress, percentOpts);
        section(f, '项目状态');
        const risk = field(f, 'risk', '项目风险等级', p.risk || 'auto', {choices:projectRisks});
        field(f, 'updatedDate', '信息确认日期', original ? (p.updatedDate || date) : date, {type:'date',required:true,max:today});
        const note = field(f, 'riskNote', '风险依据与处理方案', p.riskNote, {wide:true, multiline:true});
        const checkRisk = () => {note.required = ['yellow','red'].includes(risk.value);};
        risk.addEventListener('change',checkRisk);
        checkRisk();
        field(f, 'achievement','确认日主要成果',p.achievement,{multiline:true});
        field(f, 'impact','对交付的影响',p.impact,{multiline:true});
        field(f, 'next','下一步计划',p.next,{multiline:true});
        field(f, 'request','需协调或决策的事项',p.request,{multiline:true});
      }, p => ({projectId:p.id, stationId:original ? stationId : '', date}));
    }
    function editStation(original) {
      openForm(original ? '编辑工位' : '新增工位','stations',original,(f,s) => {
        f.append(make('p','wb-entry-context',project.name));
        field(f,'name','工位名称',s.name,{required:true});
        field(f,'equipment','设备名称或编号',s.equipment);
        field(f,'planDate','计划完成日期',s.planDate,{type:'date'});
        field(f,'actualDate','实际完成日期',s.actualDate,{type:'date',max:today});
        field(f,'progress','已确认工位进度（%）',s.progress,percentOpts);
        field(f,'updatedDate','进度确认日期',s.updatedDate || date,{type:'date',max:today,required:true});
      }, s => ({projectId,stationId:s.id,date}));
    }
    function editRecord(original) {
      openForm(original ? '编辑现场记录' : '新增现场记录','records',original,(f,r) => {
        f.append(make('p','wb-entry-context',project.name));
        const type = field(f,'type','记录来源',r.type || 'station',{choices:types,required:true});
        const station = field(f,'stationId','所属工位',r.stationId ?? stationId,{choices:{'':'项目级记录',...stationNames}});
        const links = (db.machineTasks || []).filter(task => task.projectId === projectId &&
          (!task.archivedAt || task.id === r.machineTaskId));
        const task = field(f,'machineTaskId','关联机台任务',r.machineTaskId,{choices:{'':'不关联'}});
        const taskChoice = () => ({
          '':'不关联',
          ...Object.fromEntries(links.filter(t => !station.value || !t.stationId || t.stationId === station.value || t.id === r.machineTaskId)
            .map(t => [t.id, (db.machines || []).find(m => m.id === t.machineId)?.code + ' · ' + t.title]))
        });
        fillOptions(task,taskChoice(),r.machineTaskId || '');
        station.addEventListener('change', () => fillOptions(task,taskChoice(),task.value));
        const recordDate = field(f,'date','记录日期',r.date || date,{type:'date',required:true});
        const status = field(f,'status','实际状态',r.status || '',{choices:{'':'请选择状态'},required:true});
        field(f,'title','事项或问题',r.title,{wide:true,required:true,placeholder:'简述现场发生的工作或问题'});
        field(f,'detail','工作详情或问题现象',r.detail,{wide:true,multiline:true});
        const completed = field(f,'completedDate','实际完成或解决日期',r.completedDate || '',{type:'date',max:today});
        const result = field(f,'result','实测或验收结果',r.result,{wide:true,multiline:true,placeholder:'有实测依据时填写'});
        const risk = field(f,'risk','风险标记',r.risk || '',{choices:recordRisks});
        const action = field(f,'action','处理进展或解决方案',r.action,{multiline:true});
        field(f,'next','下一步工作',r.next,{multiline:true});
        field(f,'resource','所需资源',r.resource,{multiline:true});
        function syncState() {
          const closed = ['done','resolved'].includes(status.value);
          completed.closest('label').hidden = !closed;
          completed.required = closed;
          completed.min = recordDate.value;
          if (closed && !completed.value) {
            const defaultCompletion = original && !['done','resolved'].includes(original.status) ? date : recordDate.value;
            completed.value = defaultCompletion >= recordDate.value ? defaultCompletion : recordDate.value;
          }
          if (!closed) completed.value = '';
          recordDate.max = status.value === 'planned' ? '' : today;
          result.closest('label').hidden = type.value !== 'test' && !result.value;
          action.required = risk.value === 'potential';
        }
        function syncType(initial = '') {
          const allowed = type.value === 'issue' ? ['open','doing','verify','resolved'] : ['planned','doing','verify','done'];
          if (initial && r.type === type.value && states[initial] && !allowed.includes(initial)) allowed.push(initial);
          const choices = Object.fromEntries(allowed.map(s => [s,states[s]]));
          fillOptions(status, {'':'请选择状态',...choices}, allowed.includes(initial) ? initial : '');
          syncState();
        }
        type.addEventListener('change',() => syncType(status.value));
        status.addEventListener('change',syncState);
        recordDate.addEventListener('change',syncState);
        risk.addEventListener('change',syncState);
        syncType(r.status);
      }, r => ({projectId,stationId, date:r.date}));
    }
    function listRecords() {
      reset('现场记录');
      body.append(make('p','wb-entry-context',project.name));
      const filters = make('div','wb-entry-filters');
      const bySource = field(filters,'bySource','记录来源','',{choices:{'':'全部来源',...types}});
      const byStation = field(filters,'byStation','工位',stationId || '*',{choices:{'*':'全部工位','':'项目级记录',...stationNames}});
      const byDate = field(filters,'byDate','记录日期','',{type:'date'});
      const rows = make('div','wb-entry-list');
      body.append(filters, rows);
      function refresh() {
        rows.replaceChildren();
        const filtered = db.records.filter(r => r.projectId === projectId &&
          (!bySource.value || r.type === bySource.value) &&
          (byStation.value === '*' || (r.stationId || '') === byStation.value) &&
          (!byDate.value || r.date === byDate.value)).sort((a,b) => b.date.localeCompare(a.date));
        if (!filtered.length) rows.append(make('p','wb-entry-empty','当前条件下没有现场记录。'));
        for (const r of filtered) {
          const row = make('div','wb-entry-row');
          const info = make('div','wb-entry-row-main');
          info.append(make('small','',[r.date, types[r.type], stationNames[r.stationId] || '项目级'].join(' · ')),
            make('strong','',r.title));
          const tag = make('span','wb-entry-tag',states[r.status] || '待补充');
          row.append(info, tag, button('编辑',() => editRecord(r)));
          rows.append(row);
        }
      }
      filters.addEventListener('change',refresh);
      refresh();
      const setup = make('details','wb-entry-setup');
      setup.append(make('summary','','维护项目与工位'));
      const setupList = make('div','wb-entry-list');
      function setupRow(label, handler) {
        const row = make('div','wb-entry-row');
        row.append(make('span','wb-entry-row-main',label), button('编辑',handler));
        setupList.append(row);
      }
      setupRow(project.name, () => editProject(project));
      stations.forEach(s => setupRow([s.name,s.equipment].filter(Boolean).join(' · '), () => editStation(s)));
      setupList.append(button('新增工位',() => editStation()));
      setup.append(setupList);
      body.append(setup);
      foot.append(button('关闭',() => dialog.close()),button('新增记录',() => editRecord(),'wb-entry-btn wb-entry-primary'));
    }

    if (kind === 'project' || !project) editProject(db.projects.find(p => p.id === context.editId));
    else if (kind === 'station') editStation(stations.find(s => s.id === context.editId));
    else if (kind === 'record') editRecord(db.records.find(r => r.projectId === projectId && r.id === context.editId));
    else listRecords();
  }
  window.RecordsUI = {open};
})();
