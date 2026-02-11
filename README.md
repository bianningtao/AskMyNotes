
# Ask My Notes

Ask My Notes 是一个面向 Obsidian 的侧栏对话插件，可基于指定文件/文件夹上下文与模型进行实时问答。

## 功能概览
- 自动适应侧栏宽度的对话布局，一体化输入框+模型切换+发送按钮。
- 输入框支持 `@` 选择多个文件或文件夹作为上下文，Enter 即发送（Shift+Enter 换行）。
- 使用任意兼容 OpenAI Chat Completions 的接口：在插件设置中填入 API Base URL、API Key、默认模型及可选模型列表（示例说明，未预置任何真实值）。
- 流式响应 + 随时停止；回答与上下文 pill、错误态即时呈现。
- 问答气泡支持复制图标，助手回复可一键重新生成。 
- 会话标题自动由 AI 概括（≤10 字），点击标题旁的历史图标即可切换/删除/新建会话。

## 安装构建
```bash
npm install
npm run build
```
产物 `main.js`、`manifest.json`、`styles.css` 复制或软链至目标库的 `.obsidian/plugins/ask-my-notes/` 目录即可侧载测试。

## 使用指南
1. 在插件设置中填入你的 API Base URL、API Key、默认模型以及可用模型列表（示例：`https://api.your-provider.com/v1/chat/completions` / `sk-xxx` / `gpt-4o-mini`）。
2. 通过功能区图标或命令面板打开 “Ask My Notes” 侧栏。
3. 选择或搜索会话，或点击“新建会话”。
4. 输入问题，若需引用文档可按 `@` 挑选文件/文件夹；回车即可发送，过程中可点击“停止”。
5. 历史记录支持关键字过滤、点击切换、删除以及清空当前会话。

## 自定义想法
- 为上下文加载加入嵌入检索或基于 frontmatter 的自动筛选。
- 将聊天记录同步到指定 daily note / JSON 文件。
- 支持多模型并发或函数调用等高级推理模式。
