# 云端迁移阶段测试报告

## 1. GitHub 仓库与结构

已在 `fish404-yes/vision-engineer-workbench` 建立公开代码仓库，提交并推送 `main`。检查了提交清单及构建白名单，本机 SQLite、数据目录、备份和旧启动器均排除。npm 依赖锁文件、JS 语法检查和 Git diff 检查通过。

## 2. GitHub Pages

[首次 Actions 自动部署](https://github.com/fish404-yes/vision-engineer-workbench/actions/runs/46574105006) 成功。线上地址返回 HTTP 200，首页引用正确的云端客户端脚本。缺少 Supabase 项目设置时发布配置提示页。Pages 成品包含手机 Web App Manifest 和图标。

## 3. Supabase Auth 和数据库

在本地 PGlite PostgreSQL 环境执行了迁移，模拟 Supabase 的数据库角色和 Auth 声明。验证了匿名角色无权调用、未授权用户被拒、匿名 JWT 被拒、授权名单不可读、用户之间数据隔离、正常保存及读取、相同保存令牌重试、旧版本冲突拒绝。正式 Supabase Dashboard 停在登录页。实际 Auth/REST、授权名单与远程数据库尚待初始化和验证。

## 4. 项目、快速排查及工单

在 Chrome 用隔离的模拟云端接口测试新建项目与工位、今日任务完成日期、新建工单、异常结果保存和恢复。模拟接口仅在浏览器测试中启用，部署成品没有模拟接口。

## 5. 日报与历史

在 Chrome 390px 手机尺寸验证了管理简报默认一屏、编辑、断网提示与保留输入、恢复后云端确认、纯文本复制、打印内容可见和历史回读。执行日报验证了自动读入模拟工作区的新建任务、排查结果和故障工单。实际 Supabase 写入和真机打印尚待验证。

## 6. 公司电脑与个人手机

两个独立 Chrome 浏览器上下文可从同一模拟服务读取同一工作区。公司电脑和个人手机在实际网络下登录、同步及添加到主屏幕待实测。