# 外包AI面试助手

**Outsourcing AI Interview Assistant** · Windows x64 · v1.0.7

[![CI](https://github.com/elbmoz/outsourcing-ai-interview-assistant/actions/workflows/ci.yml/badge.svg)](https://github.com/elbmoz/outsourcing-ai-interview-assistant/actions/workflows/ci.yml)
[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/elbmoz/outsourcing-ai-interview-assistant)

外包AI面试助手是一个 Windows x64 桌面项目，支持面试提词、实时转录、图文解题和手机协作。启动后直接进入主页，无需机器码、激活码或账号。可以在「帮助和支持」离线查看内置示例，也可以接入自己的模型和语音服务。

源码和开发流程在此仓库维护。查看[变更记录](CHANGELOG.md)、[架构说明](docs/ARCHITECTURE.md)、[本地开发](docs/DEVELOPMENT.md)和[云端开发](docs/CLOUD_DEVELOPMENT.md)。

## 应用界面

以下截图来自 v1.0.6 实际应用，使用独立测试配置和示例问答。

**面试会话**：左侧显示实时转录和简短回答，中间为详细回答，右侧为预测下一问及建议简答。

![面试会话：实时转录、简短回答、详细回答和预测简答](docs/screenshots/interview-session.png)

<details>
<summary>查看电脑主页</summary>

选择电脑端提词方式，进入面试或笔试练习。

![电脑主页：提词方式选择与面试、笔试入口](docs/screenshots/desktop-home.png)

</details>

<details>
<summary>查看 AI 上下文与系统提示词配置</summary>

填写岗位背景，编辑各区域的完整系统提示词，也可以单独恢复默认。

![AI 上下文：用户背景和可编辑的系统提示词](docs/screenshots/context-prompts.png)

</details>

<details>
<summary>查看手机协作界面</summary>

配对后同步查看题目与回答，并可从手机提交练习问题。

<img src="docs/screenshots/mobile-companion.png" alt="手机协作：查看同步问答、预测简答和提交练习题" width="320">

</details>

## 打开应用

从 [Releases](https://github.com/elbmoz/outsourcing-ai-interview-assistant/releases) 下载 Windows 便携版 ZIP，完整解压后双击其中的 `外包AI面试助手.exe`。本地构建输出为 `dist\外包AI面试助手-1.0.7\外包AI面试助手.exe`。移动便携版时，请移动整个版本文件夹。每个版本输出到独立目录，避免 Windows 沿用旧版本路径的文件图标与预览缓存。

| 工作流 | 用法 |
| --- | --- |
| 面试演练 | 由主页开启。输入问题后可以同时生成回答提纲和完整回答。配置语音服务后可开启麦克风或系统声音。 |
| 图文练习 | 导入本机图像，或从选择器截取一个窗口或屏幕。可以缓存多张图片，选用支持图像输入的模型一起提问。 |
| 多角色演练 | 在API 配置中填写腾讯云凭据。开始语音后，在转录中标记练习者对应的说话人。 |
| 手机协作 | 电脑和手机连接同一局域网。在电脑打开「手机协作」，在手机浏览器打开显示的地址并输入配对码。手机可查看回答、提交问题和控制会话。 |
| 本地知识库 | 在「AI 上下文」选择 Markdown 目录并填入岗位背景。每份文档可使用包含 `name` 和 `description` 的 YAML 头。完整回答会引用匹配的资料。 |
| 练习记录 | 在「历史记录」搜索、回看、重命名、导出 JSON 或删除已结束的记录。 |

## 截图、音频和手机控制

「AI 上下文 → 系统提示词」完整显示简短回答、详细回答、图片解题和预测简答使用的系统提示词，可分别编辑和恢复默认。修改后点击「保存训练资料」，从下一次生成开始生效。编辑的内容直接替换对应的默认提示词，四个区域都会继续追加用户背景，详细回答还会追加命中的知识库资料。留空保存恢复默认。1.0.6 默认按固定标题和要点组织输出；升级时自动替换未修改的旧默认值，保留自定义内容。更早版本的补充要求会合并为可编辑的完整提示词。

面试界面在详细回答右侧显示「预测简答」，默认开启。每道文字或语音问题额外并发一次预测请求，参考最近最多8个实际问题和当前会话背景，沿用简短回答的风格，输出一个预测问题与建议简答。预测输出上限为512 tokens，超时45秒。新问题到来或清除上下文会取消尚未完成的旧预测，预测错误不会中断当前回答。预测单独保存，不写入实际问答上下文，可在历史记录和手机端查看。可在「设置 → 回答与图像」关闭，关闭后不再发起预测请求。图片题与笔试不自动预测。

在会话中选择截图来源后，可以使用「截图进入缓存」和「截图并发送」。发送会将已缓存图像和当前画面按顺序一起提交，完成回答后清空对应缓存，失败时保留。原始图片保存在会话内存中。开启图片摘要时，从图像回答的首行提取摘要用于后续上下文，关闭时使用截图标记。

笔试自动截图默认关闭。开启后，进入笔试使用首个屏幕，默认每 5 秒检查一次，也可以在会话中切换来源。程序比较图像指纹，画面变化超过设置阈值时才请求新回答。自动截图独立处理当前画面，保留手动缓存。暂停后停止检查，继续后恢复。

扬声器和麦克风可分别设置断句时长。扬声器门限用于在系统声音较大时暂时静音候选人麦克风，设置为 -80 dBFS 时关闭门控。暂停前正在采集的音频会在继续时重新连接。

主页切换到电脑与手机提词模式时开启局域网服务。手机可以发起截图发送和缓存操作。电脑需先选定来源，手机会显示缓存张数与暂停状态。配对信任保留 30 天，清除本机数据时一并删除。更换电脑 IP、主机名、清除浏览器 Cookie 或端口被占用后可能需要重新打开地址或配对。

简短、详细、图片和预测简答四个区域默认关闭思考，可在「设置 → 回答与图像」分别打开。1.0.7 默认自动识别 DeepSeek 官方接口，并明确发送 `thinking.type: disabled`；旧版“使用服务商默认参数”会迁移为自动识别，保留已开启的分区开关和手动选择的兼容格式。连接测试也明确关闭思考。其他服务需要手动选择其支持的参数格式；未识别的服务或选择“不发送参数”时沿用服务端行为，四个开关会禁用并显示说明。 [DeepSeek 思考参数](https://api-docs.deepseek.com/guides/thinking_mode/) · [百炼兼容参数](https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions/)

## 配置服务

「API 配置」接收 OpenAI 兼容的 Chat Completions 地址和模型名。已在电脑运行的兼容服务可以使用回环地址，例如 `http://127.0.0.1:11434/v1`。模型 API Key 是否必填取决于服务端。

使用 DeepSeek 官方服务时，点击「填入 DeepSeek 官方配置」，确认基础地址为 `https://api.deepseek.com`，填写密钥后点击「保存并测试连接」。模型名称默认填入 `deepseek-flash`，已有模型名称会保留。输入框中的灰色示例不是实际配置值，密钥保存后留空则继续使用本机已保存的密钥。语音识别使用独立的「测试识别」按钮。

阿里云百炼使用 Fun-ASR Realtime，腾讯云使用实时 ASR。多角色演练调用腾讯云支持说话人分离的 V2 接口。录音前先保存配置，选择输入并测试转录。 [百炼 WebSocket 接口](https://help.aliyun.com/zh/model-studio/fun-asr-realtime-websocket-api) · [腾讯云 ASR V2](https://cloud.tencent.com/document/product/1093/131127)

配置及历史记录保存在 `%APPDATA%\WaibaoAIInterviewAssistant`。首次启动会自动从早期版本迁移配置、加密密钥、历史和手机配对记录，保留旧目录备份，已有新目录时不会覆盖。应用用 Windows 系统加密保存密钥。语音、题目、相关上下文及附图按所选功能发送给你配置的服务。

## 窗口隐私控制

启动时默认开启窗口捕获保护、隐藏任务栏入口、窗口置顶和会话不抢焦点。可在「设置 → 窗口隐私」修改。

若共享屏幕期间进入会话后本机窗口消失，可关闭「会话窗口不抢焦点」以兼容共享软件。屏幕捕获保护与该选项独立。窗口样式切换会保留原先的本机可见状态，手动隐藏的窗口不会自动弹回。

| 操作 | 入口 |
| --- | --- |
| 显示／隐藏窗口 | 默认 `Ctrl + \`，或右上角横线 |
| 切换鼠标穿透 | 默认 `Ctrl + M` |
| 恢复窗口操作 | 点击系统托盘图标，或再次打开应用 |
| 会话键盘输入 | 点击会话顶栏「允许输入」，结束输入后可恢复不抢焦点 |
| 修改全局快捷键 | 在设置的「全局快捷键」填写组合，例如 `Control+Alt+H`，保存后立即生效 |
| 截图并发送／缓存 | 默认 `Ctrl + Enter` ／ `Ctrl + Shift + Enter` |
| 移动窗口 | 默认 `Ctrl + 方向键` |
| 滚动回答 | 默认 `Ctrl + Shift + ↑ / ↓` |
| 上一条／下一条回答 | 默认 `Ctrl + Shift + [ / ]` |
| 切换明暗主题 | 默认 `Ctrl + Shift + L` |
| 保存并退出 | 默认 `Ctrl + Shift + Q` |
| 紧急清除并退出 | 默认 `Ctrl + Shift + E`，直接清除配置、密钥、历史与配对记录 |

窗口使用 Electron 的系统内容保护接口。本机曾验证 Windows 排除标志、全局快捷键和恢复操作；这不等于所有共享软件的画面都相同。共享平台的实际画面与捕获实现有关，需要逐个平台核验。 [Electron 窗口内容保护](https://www.electronjs.org/docs/latest/api/browser-window#winsetcontentprotectionenable-macos-windows)

## 开发和验证

推荐使用 Node.js 24（最低 22.12）在 Windows 上运行。

```powershell
npm ci
npm run build:native
npm start
npm run build
npm test
npm run package:win
```

桌面界面位于 `ui`，手机界面位于 `mobile`，本地服务位于 `src`，Windows 音频采集模块位于 `native`。应用 Logo 原图保存在 `ui/logo.png`，打包时按原图生成不同尺寸的 PNG、ICO 并写入 Windows 程序属性，供桌面、手机端和托盘统一使用。桌面窗口四周使用荧光白色圆角边框。英文仓库及包名为 `outsourcing-ai-interview-assistant`，应用显示名和原数据目录保持兼容。

云端 Linux 可以执行 `bash scripts/setup-cloud.sh`，完成依赖安装、语法检查和回归测试。Windows 音频、桌面窗口和会议共享行为需在 Windows 上验证。GitHub Actions 同时检查 Linux/Windows，并提供 Windows 打包产物。仓库不包含本机密钥、个人背景、历史记录或预编译 EXE。
