# Changelog

## 1.3.0 — 2026-12-11

首次公开发布。

- 插件根目录即 npm 包，`joycode-shim`（`server.mjs`）随包分发，默认从包内拉起。
- 新增 `settings.section` 设置页与 `sidebar.panellist` / `main` 侧栏面板，诊断 provider 注册、shim 健康与模型漂移。
- 「重新探测」改为成功提示「已保存」、失败提示「刷新失败：原因」并保留上次数据。
- 调试日志改为仅在 `JOYCODE_DEBUG=1` 时写入 `/tmp/dsh-joycode.log`。
- 补全中英文 README、LICENSE 与包元数据（repository / homepage / bugs / bin）。

## 1.2.0

- Web 半身加入设置页与侧栏面板；provider 注册与 shim 生命周期拆分。

## 1.1.0

- 支持 `autoStartShim`：启动时探活并按需拉起 shim，退出时回收自己拉起的进程。

## 1.0.0

- 首个可用版本：注册 `joycode` provider，把本机 JoyCode CLI 额度接进 DSH 模型选择器。
