# 工业视觉工程师工作台

按项目管理机台，按任务记录每天调试进度。工作台支持快速排查、故障工单、参数变更、测试验收、微信日报和 Excel 工程进度表。通过同一个 HTTPS 地址在电脑和手机浏览器使用。工作数据由 Supabase 按账号保存，GitHub 只保留程序和部署文件。

- [GitHub Pages](https://fish404-yes.github.io/vision-engineer-workbench/)
- [代码仓库](https://github.com/fish404-yes/vision-engineer-workbench)
- [阶段测试报告](TEST_REPORT.md)

## 配置 GitHub Pages

1. 在仓库 Settings → Pages 选择 GitHub Actions。
2. 在 Settings → Secrets and variables → Actions → Variables 创建 `SUPABASE_URL` 和 `SUPABASE_PUBLISHABLE_KEY`。填写 Supabase 项目 HTTPS URL 和 `sb_publishable_` 开头的公开客户端密钥。
3. 推送到 `main` 或手动运行 **Deploy Workbench to Pages**。缺少两个配置值时只显示配置提示。构建明确列出部署文件，仓库数据库、备份和初始化 SQL 均不会进入 Pages 成品。

## 初始化 Supabase

1. 初次部署时在新项目的 SQL Editor 依次执行 `supabase/migrations/202612010001_workbench.sql` 和 `supabase/migrations/202612010002_machine_progress.sql`。V1.0 升级只执行第二个文件。保持 `workbench_private` 在 Data API 暴露 schema 列表之外。
2. 在 Authentication 的配置中禁用公开注册和匿名登录，保留 Email/Password。用 Dashboard 的 Users 创建已确认的个人用户，由账号持有人设置密码。
3. 在 SQL Editor 用该用户 UUID 执行下列语句。每个用户只读取自己的工作区。同一用户的电脑和手机读取同一工作区。

   ```sql
   insert into workbench_private.authorized_users (user_id)
   values ('替换为实际用户UUID'::uuid)
   on conflict do nothing;
   ```

4. 将 Auth 的 Site URL 设为 Pages 的完整 HTTPS 路径。应用使用密码登录和公钥，管理员密码、数据库连接串、secret key 和服务角色密钥只在管理端使用。

## 现场使用

- 在「项目与工位」建立匿名项目或使用已有项目。回到「机台总览」，新增机台。进入机台后创建调试任务。每项任务可关联该项目工位。
- 「记录进度」默认当天，可切换日期补录。每项任务每天一条记录，再次保存会更新原记录。删除任务会将任务从在用列表归档，并保留历史和关联记录。
- 「工程进度导出」默认当天和全部机台。可按日期、项目和机台筛选，下载双工作表 Excel，或复制同源精简日报到微信。当天未填会显式显示。历史 Excel 的任务状态来自当日及以前发生的变更，进展和计划取自所选日期实际录入。
- 在「故障快速排查」按现象检查并保存证据。故障工单、参数变更与测试验收可关联机台任务。验证通过并由工程师将关联工单标为已解决后，可再填写任务进度。
- 旧工位待办继续在「工位工作台」使用。旧汇报继续在「现场记录与旧日报」按日期查看。旧工位的机台归属由工程师在任务里手动关联。
- 页面确认云端已保存后再离开。断网时留在编辑页面，恢复网络后重试。同一账号在另一设备先保存时，请保留输入、刷新核对后再提交。
- 手机打开 HTTPS 网站后，在 Safari 的共享菜单选「添加到主屏幕」，或在 Android Chrome 菜单中选「添加到主屏幕」。

在公司批准前，现场客户名称、设备序列号、产品图片、工艺参数和图纸留在原有授权环境。旧 SQLite 数据仍在原电脑，未并入本项目云端记录。

## 构建

Node.js 24 环境下执行 `npm ci` 和 `npm run build`。成品输出到 `_dist/`，用于 HTTPS 静态托管。测试可使用临时匿名记录。正式数据保存在云端，浏览器标签页只保留认证会话和内存中的编辑内容，浏览器另存的当前项目与工位仅为选择偏好。

## V1.1 数据升级

V1.1 在同一个账号级 JSONB 工作区中增加 `machines`、`machineTasks` 和 `machineProgress`。增量 SQL 添加数据约束，校验项目归属、机台编号、任务、工位及同一任务同日唯一性。原记录及修订号原样保留，权限继续由现有登录、授权名单与 Supabase RLS 控制。Excel 在浏览器使用锁定版本的 ExcelJS 生成，导出时只读取已加载的工作区。
