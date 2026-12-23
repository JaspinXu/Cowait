# 2026-12-24：用真的程序验证

用户要求把上一轮说“还没验证”的都解决并测完：Antigravity、Gemini CLI、Qwen Code 的适配，手机页在 macOS 和 Linux 上。

## Antigravity（`agy` 1.6.3，装在用户电脑上）

- 项目里的 `.agents/hooks.json` 会加载，hook 会跑；真实的 `SessionStart`、`PreInvocation`、`Stop`（`terminationReason: "ERROR"`）和 `fromAntigravity` 对得上，日志里是一条 `prompt` 和一条带原因的 `stop`。
- 没验到：`PostToolUse`（改文件、命令）、中途的留言、停下时的留言。用户的两个账号都没有可用的订阅，模型一步都不肯走。用户决定以后再测。
- 补验的办法：在一个草稿项目里 `cowait install antigravity --project`，`COWAIT_HOME` 指到草稿目录，`agy -p "…"` 让它改一个文件、跑一条命令，看 `events.jsonl`。

## Gemini CLI、Qwen Code：真的程序 + 假的模型

- **为什么这样测**：两个都能把模型地址指到本机。一个小服务按剧本回答（改文件、新建文件、跑命令、说完了），CLI、hook、`cowait install`、数据文件全是真的，不要账号、不花钱，能放进 CI。用户目录也指到测试自己的文件夹，不碰本机的配置。
- **抓到一个文档里看不出的错**：Gemini CLI 被 `deny` 留住以后，把理由当成新消息再发一次 `BeforeAgent`，面板多出一轮，标题是“[Cowait] While you were working…”。先写了会失败的测试再修。
- Qwen Code 交互时会弹框请你同意项目里的 hook（和我们写的一致）；无人值守时要在它自己的设置里打开文件夹信任。
- Gemini CLI 在 GitHub 的机器上（看 `GITHUB_SHA`）会藏起大部分环境变量，hook 拿不到 `COWAIT_HOME`：只影响测试，测试里去掉了 `GITHUB_*`。
- `agents.yml` 在三个系统上跑，改了相关代码跑，每周也跑一次：这些工具更新快，hook 变了我们要先知道。
