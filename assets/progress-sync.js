((global) => {
  "use strict";

  function create(host) {
    const model = global.MachineData;
    const memory = new Map();
    const prefix = () => "ve.progress-draft." + encodeURIComponent(host.userId()) + ".";
    const keyFor = (taskId, date) => prefix() + encodeURIComponent(taskId) + "." + date;

    function read(taskId, date) {
      const key = keyFor(taskId, date);
      if (memory.has(key)) return memory.get(key);
      try { return JSON.parse(sessionStorage.getItem(key)); }
      catch { return null; }
    }

    function put(taskId, date, values, baseline) {
      const key = keyFor(taskId, date);
      const draft = { taskId, date, values: model.progressValues(values), baseline, editedAt: new Date().toISOString() };
      memory.set(key, draft);
      try {
        sessionStorage.setItem(key, JSON.stringify(draft));
        return true;
      } catch {
        draft.restorable = false;
        try { sessionStorage.removeItem(key); } catch {}
        return false;
      }
    }

    function remove(taskId, date) {
      const key = keyFor(taskId, date);
      memory.delete(key);
      try { sessionStorage.removeItem(key); } catch {}
    }

    function list() {
      const accountPrefix = prefix();
      const drafts = new Map([...memory].filter(([key]) => key.startsWith(accountPrefix)));
      try {
        for (let i = 0; i < sessionStorage.length; i++) {
          const key = sessionStorage.key(i);
          if (!key?.startsWith(accountPrefix) || drafts.has(key)) continue;
          const draft = JSON.parse(sessionStorage.getItem(key));
          if (draft) drafts.set(key,draft);
        }
      } catch {}
      return [...drafts.values()].sort((a,b) => b.editedAt.localeCompare(a.editedAt));
    }

    function clear() {
      for (const draft of list()) remove(draft.taskId,draft.date);
    }

    async function save(taskId, values, baseline, update) {
      const requested = model.progressValues(values);
      for (let attempt = 0; attempt < 2; attempt++) {
        const current = model.recordFor(host.db(), taskId, values.date);
        if (attempt > 0 && current && JSON.stringify(model.progressValues(current)) === JSON.stringify(requested)) {
          return { matched: true };
        }
        if (model.recordVersion(current) !== baseline) return { conflict: current || null };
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