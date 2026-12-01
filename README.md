# 工业视觉工程师工作台

现场项目、工位、快速排查、故障工单及汇报中心。通过同一个 HTTPS 地址在电脑和手机浏览器使用。工作数据由 Supabase 按账号保存，GitHub 只保留程序和部署文件。

- [GitHub Pages](https://fish404-yes.github.io/vision-engineer-workbench/)
- [代码仓库](https://github.com/fish404-yes/vision-engineer-workbench)
- [阶段测试报告](TEST_REPORT.md)

## 配置 GitHub Pages

1. 在仓库 Settings → Pages 选择 GitHub Actions。
2. 在 Settings → Secrets and variables → Actions → Variables 创建 `SUPABASE_URL` 和 `SUPABASE_PUBLISHABLE_KEY`。填写 Supabase 项目 HTTPS URL 和 `sb_publishable_` 开头的公开客户端密钥。
3. 推送到 `main` 或手动运行 **Deploy Workbench to Pages**。缺少两个配置值时只显示配置提示。构建明确列出部署文件，仓库数据库、备份和初始化 SQL 均不会进入 Pages 成品。

## 初始化 Supabase

1. 新建项目。在 SQL Editor 执行 `supabase/migrations/202612010001_workbench.sql`。保持 `workbench_private` 在 Data API 暴露 schema 列表之外。
2. 在 Authentication 的配置中禁用公开注册和匿名登录，保留 Email/Password。用 Dashboard 的 Users 创建已确认的个人用户，由账号持有人设置密码。
3. 在 SQL Editor 用该用户 UUID 执行下列语句。每个用户只读取自己的工作区。同一用户的电脑和手机读取同一工作区。

   ```sql
   insert into workbench_private.authorized_users (user_id)
   values ('替换为实际用户UUID'::uuid)
   on conflict do nothing;
   ```

4. 将 Auth 的 Site URL 设为 Pages 的完整 HTTPS 路径。应用使用密码登录和公钥，管理员密码、数据库连接串、secret key 和服务角色密钥只在管理端使用。

## 现场使用

- 首次登录后建立匿名化项目与工位，填写非敏感摘要。
- 在主工作台按现象调用快速排查规则，逐项记录证据，或直接建故障工单。
- 打开「工程进度与领导汇报」，录入工位工作、调试检查、参数变更和测试验收。主工作台的故障工单直接进入汇报汇总。
- 选择项目、日期和工位，生成日报或管理简报。人工修改并确认后可以查询历史版本。复制按钮输出纯文本，打印按钮可调用浏览器的 PDF 输出。
- 页面确认云端已保存后再离开。断网时留在编辑页面，恢复网络后重试。同一账号在另一设备先保存时，请保留输入、刷新核对后再提交。
- 手机打开 HTTPS 网站后，在 Safari 的共享菜单选「添加到主屏幕」，或在 Android Chrome 菜单中选「添加到主屏幕」。

在公司批准前，现场客户名称、设备序列号、产品图片、工艺参数和图纸留在原有授权环境。旧 SQLite 数据仍在原电脑，未并入本项目云端记录。

## 构建

Node.js 24 环境下执行 `npm ci` 和 `npm run build`。成品输出到 `_dist/`，用于 HTTPS 静态托管。测试可使用临时匿名记录。正式数据保存在云端，浏览器标签页只保留认证会话和内存中的编辑内容，浏览器另存的当前项目与工位仅为选择偏好。