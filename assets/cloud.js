(() => {
  "use strict";

  const config = window.VISION_CONFIG;
  const client = config?.url && config.key && window.supabase?.createClient(config.url, config.key, {
    auth: { storage: sessionStorage, detectSessionInUrl: false },
  });
  let signedIn = false;
  let readyUser = "";
  let pending;
  let unsynced = false;
  let signingOut = false;

  function status(message, kind = "") {
    const band = document.getElementById("cloud-status");
    if (!band) return;
    band.hidden = !message;
    band.textContent = message;
    band.dataset.kind = kind;
  }
  function connection() {
    if (!navigator.onLine) status("网络已中断。编辑内容尚未同步，请保持此页，恢复网络后重试。", "error");
    else if (unsynced) status("云端尚未确认保存。请保持当前页面并重试。", "error");
    else status("");
  }
  async function rpc(functionName, args) {
    if (!navigator.onLine) throw Error("网络已中断。请保持此页，恢复网络后重试。");
    const { data, error } = await client.rpc(functionName, args).abortSignal(AbortSignal.timeout(16000));
    if (!error && data !== null) return data;
    if (error?.code === "42501") throw Error("当前账号未获工作台授权，请联系管理员。");
    if (error?.message === "WORKBENCH_CONFLICT") {
      const conflict = Error("另一设备已有更新。本次未覆盖云端数据。");
      conflict.code = "WORKBENCH_CONFLICT";
      throw conflict;
    }
    if (error?.message === "WORKBENCH_INVALID") throw Error("数据结构或容量不符合要求，云端未保存。");
    throw Error("云端暂未确认，请检查网络和 Supabase 配置后重试。");
  }
  function gate() {
    const node = document.getElementById("cloud-gate");
    node.hidden = false;
    node.innerHTML = '<div class="cloud-login"><div class="cloud-kicker">VISION WORKBENCH</div><h1>工业视觉工程师工作台</h1>' +
      (client ? '<p>使用已获授权的个人账号登录。</p><form><label>电子邮箱<input name="email" type="email" autocomplete="username" required></label><label>密码<input name="password" type="password" autocomplete="current-password" required></label><button type="submit">登录工作台</button></form>' : '<p>网站已构建。管理员完成 Supabase 配置后即可登录。</p>') +
      '<div role="alert" class="cloud-error"></div></div>';
    return node;
  }
  async function connect(open) {
    const node = gate();
    if (!client) return;
    const form = node.querySelector("form");
    const notice = node.querySelector("[role=alert]");
    const button = form.querySelector("button");
    async function enter(user) {
      readyUser = user.id;
      const snapshot = await rpc("workbench_read");
      try {
        await open(snapshot);
      } catch {
        throw Error("工作台页面加载失败，请刷新重试。");
      }
      signedIn = true;
      node.hidden = true;
      document.getElementById("cloud-workspace").hidden = false;
      connection();
    }
    client.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT" && signedIn) {
        if (signingOut) window.dispatchEvent(new Event("ve:signout"));
        document.getElementById("cloud-workspace").hidden = true;
        location.reload();
      }
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      button.disabled = true;
      notice.textContent = "";
      try {
        const fields = new FormData(form);
        const { data, error } = await client.auth.signInWithPassword({
          email: fields.get("email").trim(), password: fields.get("password"),
        });
        form.elements.password.value = "";
        if (error) throw Error("登录失败。请检查邮箱、密码或网络。");
        await enter(data.user);
      } catch (error) {
        notice.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
    button.disabled = true;
    try {
      const { data: { session } } = await client.auth.getSession();
      if (session) await enter(session.user);
    } catch (error) {
      notice.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  async function save(revision, next) {
    unsynced = true;
    const signature = JSON.stringify([readyUser, revision, next]);
    if (pending?.signature !== signature) pending = { signature, token: crypto.randomUUID() };
    status("正在等待云端确认…");
    try {
      const saved = await rpc("workbench_save", {
        expected_revision: revision, save_token: pending.token, workspace_data: next,
      });
      if (!Number.isSafeInteger(saved) || saved !== revision + 1) throw Error("云端尚未确认本次版本。");
      pending = undefined;
      unsynced = false;
      connection();
      return saved;
    } catch (error) {
      status(error.message + " 当前输入仍在本页。", "error");
      throw error;
    }
  }

  function confirmLoaded() {
    pending = undefined;
    unsynced = false;
    connection();
  }

  async function logout() {
    signingOut = true;
    try {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) status("退出失败，请检查网络后重试。", "error");
    } finally {
      signingOut = false;
    }
  }
  window.addEventListener("offline", connection);
  window.addEventListener("online", connection);
  window.Cloud = { connect, save, load: () => rpc("workbench_read"), logout, confirmLoaded, userId: () => readyUser };
})();