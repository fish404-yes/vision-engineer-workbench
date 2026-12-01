((global) => {
  "use strict";

  function create(host) {
    const model = global.MachineData;
    const memory = new Map();
    const prefix = () => "ve.progress-draft." + encodeURIComponent(host.userId()) + ".";
    const keyFor = (taskId, date) => prefix() + encodeURIComponent(taskId) + "." + date;
    const stores = [["device","localStorage"],["tab","sessionStorage"]];

    function stored(name, key) {
      try {
        const draft = JSON.parse(global[name].getItem(key));
        return draft && typeof draft.taskId==="string" && typeof draft.date==="string" &&
          typeof draft.baseline==="string" && typeof draft.editedAt==="string" && draft.values &&
          key === keyFor(draft.taskId,draft.date) ? draft : null;
      }
      catch { return null; }
    }

    function read(taskId, date) {
      const key = keyFor(taskId, date);
      let draft = memory.get(key);
      for (const [location,name] of stores) {
        const row = stored(name,key);
        if (row && (!draft || row.editedAt > draft.editedAt)) draft = {...row,location};
      }
      return draft || null;
    }

    function put(taskId, date, values, baseline) {
      const key = keyFor(taskId, date);
      const draft = { taskId, date, values: model.progressValues(values), baseline,
        id:crypto.randomUUID(), editedAt: new Date().toISOString(), location:"page" };
      memory.set(key,draft);
      for (const [location,name] of stores) {
        try {
          global[name].setItem(key,JSON.stringify(draft));
          draft.location=location;
          break;
        } catch {}
      }
      return draft;
    }

    function remove(taskId, date, draft) {
      const key = keyFor(taskId, date);
      const matches = row => !draft || (row && (row.id === draft.id || row.editedAt < draft.editedAt));
      if (matches(memory.get(key))) memory.delete(key);
      for (const [,name] of stores) {
        try { if (matches(stored(name,key))) global[name].removeItem(key); } catch {}
      }
    }

    function list() {
      const accountPrefix = prefix();
      if (!host.userId()) return [];
      const drafts = new Map([...memory].filter(([key]) => key.startsWith(accountPrefix)));
      for (const [location,name] of stores) {
        try {
          const storage = global[name];
          for (let i = 0; i < storage.length; i++) {
            const key = storage.key(i);
            if (!key?.startsWith(accountPrefix)) continue;
            const draft = stored(name,key);
            if (draft && (!drafts.has(key) || draft.editedAt > drafts.get(key).editedAt)) {
              drafts.set(key,{...draft,location});
            }
          }
        } catch {}
      }
      return [...drafts.values()].sort((a,b) => b.editedAt.localeCompare(a.editedAt));
    }

    function clear() {
      for (const draft of list()) remove(draft.taskId,draft.date);
    }

    async function save(taskId, values, baseline, update) {
      const requested = model.progressValues(values);
      for (let attempt = 0; attempt < 2; attempt++) {
        const current = model.recordFor(host.db(), taskId, values.date);
        const version = model.recordVersion(current);
        if ((attempt > 0 || version !== baseline) && current &&
            JSON.stringify(model.progressValues(current)) === JSON.stringify(requested)) {
          return { matched: true };
        }
        if (version !== baseline) return { conflict: current || null };
        try {
          await host.save(next => update(next, taskId, values));
          return { saved: true };
        } catch (error) {
          if (error.code !== "WORKBENCH_CONFLICT") throw error;
          await host.refresh();
        }
      }
      const current = model.recordFor(host.db(),taskId,values.date);
      if (current && JSON.stringify(model.progressValues(current)) === JSON.stringify(requested)) return { matched:true };
      if (model.recordVersion(current) !== baseline) return { conflict:current || null };
      throw Error("另一设备仍在更新，请稍后重试。");
    }

    return { read, put, remove, list, clear, save };
  }

  global.ProgressSync = { create };
})(globalThis);
