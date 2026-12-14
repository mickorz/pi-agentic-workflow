# PMS —— pm-service 包化执行进度（2026-12-14）

任务：把「开机自启 + PM2 后台托管」模块从微信服务线通用化抽包，给其他项目复用。
设计：`dev-docs/design/2026-12-14/2026-12-14-pm-service包化设计.md`

## 里程碑状态

| 阶段 | 状态 | 说明 |
|---|---|---|
| M1 评估 + 设计文档 | 完成 | 通用度评估 ~70%，业务耦合 4 点（spec/hooks 全覆盖） |
| M2 packages/pm-service 包 | 完成 | pm2/ecosystem/lifecycle/autostart/logrotate/cli 六模块，零依赖 |
| M3 wechat-service.ts 瘦身 | 完成 | 456→约 210 行，纯业务装配（spec + hooks） |
| M4 单测迁移 + 全量验证 | 完成 | 包级 17 用例 + 装配层 8 用例共 25 PASS；typecheck 全绿 |
| M5 生产冒烟 + 进度文档 + 提交 | 完成 | service restart 真机走新代码路径 exit 0 |

## 交付清单

- `packages/pm-service/`：新包（package.json/tsconfig/index/src 六模块/README）
- `src/cli/commands/wechat-service.ts`：瘦身为业务装配层
- `src/cli/commands/wechat-login.ts`：findPm2App 调用补 name 参数（包内 name 必填化）
- `tests/unit/pm-service.test.ts`：新增包级测试；`tests/unit/wechat-service.test.ts`：重写为装配层视角
- `package.json`：根 build 链插入 pm-service（无依赖排首位）
- `dev-docs/experience/2026-12-14/2026-12-14-build中间态撞运行服务-workspace-symlink.md`：踩坑沉淀

## 关键决策

- 锁（service-lock）与优雅停止（service-shutdown）**不随包迁移**：运行时语义 vs 部署管理层，
  包经 startGuard hook 间接消费锁
- `findPm2App` 的 name 参数必填化（通用包不带 "wechat-bot" 默认值）
- autostart/logrotate 用 Node 进包（bin 直用），tools/wechat 两个 Python 脚本保留作装机对照
- status 输出顺序对齐包化前：进程态/data 在前、业务聚合行居中、崩溃/日志在后

## 验证证据

- 包构建 + 根 build + typecheck 全绿；`npm test` 与基线同名失败（worker-supervisor 1 例既有）
- 冒烟：`node dist/cli/index.js wechat service status` 输出契约逐行一致（综合状态/PM2/data/锁/Bot/版本/统计/崩溃/日志）；
  `service restart` 真机 exit 0
- 测试抓到真 bug 一枚：tsx file URL 缺 `--import ` 前缀（原版在模板里拼接，包化后移入业务 spec 补齐）

## 遗留问题

- **既有（非本任务引入）**：wechat-bot 服务自 2026-12-14 09:13 起崩溃循环——`bot-adapter.ts` 动态 import
  `thirdparties/pi-wechat-assistant/src/bridge/auth.ts`，该 thirdparties 已不存在；前台形态同样会挂。待 pi-wechat-assistant 线处理
- worker-supervisor.test.ts 1 例失败为 HEAD 既有（stash 验证），与本任务无关
- 工作区另有三个非本任务测试文件改动（.ts→.js import 后缀，51 用例全 PASS），疑似上个 session 遗留，随本批一并提交
- pm-service 尚未发布 npm（与五包同批，待用户 npm login 后统一 publish）
