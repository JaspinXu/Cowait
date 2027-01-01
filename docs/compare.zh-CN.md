# Cowait 和同类工具的比较

[English](compare.md) · **简体中文**

围绕“等 Claude Code 干活”这段时间，已经有不少工具。这一页把 Cowait for Claude Code 和它们放在一起比，方便你挑合适的。其他工具的描述来自它们 2026 年 11 月时的公开页面和公告；如果哪里过时了，欢迎[提个 issue](https://github.com/JaspinXu/Cowait/issues)。

## 一览

| | 用来做什么 | 和 Cowait 的关系 |
|---|---|---|
| **Claude Code 自带的 `/diff` 面板** | 在全屏模式下，对话旁边显示未提交的改动 | 看 diff 最省事的办法。Cowait 默认让你歇着，想看的时候改动按轮摆好，能把你的话转给 Claude、一个键撤掉其中一处，也记录你真正看过多少 |
| **会话监控**（[ccglance](https://www.hunted.space/product/ccglance)、[Crystl](https://crystl-web.pages.dev/blog/reviewing-agent-work)） | 同时盯多个会话、权限确认、任务完成提醒 | Cowait 也会在 Claude 干完或要你确认时响铃，干完时用一句话告诉你结果。它是陪你等的面板，不做多会话的看板 |
| **在编辑器里审**（[Wing IDE 的审阅按钮](https://wingware.com/doc/claudecode/tool)）、**kizu** | 在 IDE 或审阅终端里看 Claude 的 diff | 和 Cowait 的审阅页最接近。Cowait 多了：写一句话 Claude 下一步就看到、没看过就不算的审阅覆盖率、等的时候有东西玩 |
| **游戏**（[claudemon](https://www.producthunt.com/posts/claudemon)、[Claude Code Arcade](https://www.everydev.ai/tools/claude-code-arcade)、ClaudeLab） | Claude 干活时玩点什么 | Cowait 默认游戏随便玩；和纯小游戏的不同是歇着也知道 Claude 干得怎么样，想看改动、想撤掉就在同一个面板 |
| **学习**（sidequest） | Claude 干活时在旁边学一个无关的主题 | Cowait 的抽认卡还能用 Claude 刚写的代码出题 |
| **spinner 广告**（Kickbacks.ai、spinyield、IdleAds） | 把转圈动画当广告位，分广告收入 | Cowait 没有广告，也不收集任何数据 |

## Claude Code 自带的 `/diff` 面板

从 Claude Code v2.1.260 起，`/diff` 会在全屏模式下于对话旁边打开一个面板，显示 Claude 正在做的未提交改动（[版本更新解读](https://dev.classmethod.jp/en/articles/20260904-cc-updates-v2-1-260/)）。如果你只是想看看 diff，直接用它：自带、零配置。

Cowait 在另一个层面上：

- **按轮，而不是按工作区。** 每一轮的标题就是你当时说的话，带用时和测试结果；同一轮里一个文件改了几次就合在一起看。
- **不打断也能纠偏。** 针对某个文件（或者随便什么）写一句话，Claude 下一次调用工具时就会看到，只送给对应的会话和项目。
- **撤掉一处，不用整轮退回去。** Claude Code 的 `/rewind` 是[退回到某条消息之前](https://code.claude.com/docs/en/checkpointing)，只被 shell 命令改过的文件它不管。Cowait 的 `x` 只撤一个文件，或者文件里的一处，Claude 接着干活；命令改的也能撤，并且会告诉 Claude，免得它又改回去。
- **覆盖率不掺水。** 只有在屏幕上停留够久的文件才算审过；`cowait report` 能生成按天、按项目的报告。
- **独立的窗格。** 它待在 Claude Code 旁边，任何终端都行，不在 Claude Code 的全屏界面里。

## 会话监控和提醒

[ccglance](https://www.hunted.space/product/ccglance) 是一个 macOS 浮动面板，按项目列出多个会话，哪个在等权限确认就立刻标出来。[Crystl](https://crystl-web.pages.dev/blog/reviewing-agent-work) 在 Claude 需要确认、出错或完成时发通知，并提供对话和终端输出的分屏视图。

如果你同时跑很多会话，主要想知道哪个在等你，它们更合适。Cowait 显示你正在用的这个会话的状态（工作中、在等你、需要确认、这一轮比平时久没久），Claude 干完时响铃，用一句话告诉你结果；想细看，它改了什么在同一个面板里。它在终端里运行，Windows、macOS、Linux 都行。

## 在编辑器或审阅终端里审

Wing IDE 在 Claude 空闲且有改动时显示一个审阅按钮，点开就是 diff 视图（[文档](https://wingware.com/doc/claudecode/tool)）。kizu 是一个实时盯 diff、可以行内审阅的终端工具。

它们和 Cowait 的审阅页最接近。在 Cowait 里审阅是自愿的：默认改动安静地等在审阅页，想边等边看可以换成“顺便看改动”。区别在于：Cowait 在 Claude 还在干活时就能一个文件一个文件地审；你的话通过 Claude Code 的 hooks 送达（作为 `additionalContext`，或者在一轮结束时拦一次），不用另发一条消息；你撤掉的改动真的从文件里拿掉，原因 Claude 也看得到；覆盖率也做不了假，扫一眼就过的不算。

## 等待时玩游戏

[claudemon](https://www.producthunt.com/posts/claudemon) 是一个宝可梦风格的游戏，Claude 干活时自动推进，在另一个终端标签页里战斗。[Claude Code Arcade](https://www.everydev.ai/tools/claude-code-arcade) 把状态栏变成由 Claude 活动驱动的街机游戏。ClaudeLab 是等距像素风的办公室动画。

Cowait 也有游戏：周五上线（和 AI 编程搭档共事一周的像素视觉小说）、捉虫地牢（卡牌闯关）、栈机谜题（每天一道，人人同题）、代码速打（照着打真实的代码）。默认（歇会儿）游戏全部免费，Claude 一开工面板就回到游戏页（你停在学习、手机、我这几页就不动）。干完时响铃，说一句结果，比如“Claude 改好了，动了 3 个文件，测试通过”；想看改了什么按 Enter，按别的键接着玩。和纯小游戏的不同就在这里：歇着也知道 Claude 干得怎么样，想看改动、想撤掉，都在同一个面板。

想边等边审的人可以换成“顺便看改动”（「我 → 设置」第一行，或 `cowait config style review`）：能量靠认真看改动、刷卡、做今日任务来赚，每天第一班「周五上线」和每日谜题免费，其余要花能量；在「周五上线」里，当天认真看过 Claude 改的 3 个文件，每个选项才会标出让哪些指标升、哪些降。两种用法里，买装备的金币都只来自 Claude 的成果（真正干了活的一轮、通过的测试），空转二十分钟什么都没干成的一轮不会多给。

## 等待时学习

sidequest 用 hooks 判断 Claude 是否在忙，然后用小模型在旁边教你一个无关的主题。Cowait 的学习页是间隔重复的抽认卡（Git、网络、并发、LLM、系统设计），也能让 AI 按任意主题出题，或者直接拿 Claude 刚改的代码考你，学的东西指向你自己的项目。

## spinner 广告

Kickbacks.ai、spinyield、IdleAds 等把转圈动画的文字换成赞助内容并分成收入。Cowait 没有广告、没有账号、没有遥测；除非你让 AI 出题，否则你的代码不会离开这台电脑。

## 什么时候 Cowait 不适合你

- 你想在 IDE 里审：编辑器集成更合适。
- 你只想玩游戏，不关心 Claude 干得怎么样：随便一个小游戏就够了，用不着接 hooks。
- 你同时跑很多会话，想要一个总览看板：试试会话监控工具。
- 你不想在 Claude Code 的配置里加任何东西：Cowait 需要 hooks（欢迎页里按 Enter 只对当前项目生效、按 `g` 对所有项目生效，`cowait install` 对所有项目生效，加 `--project` 只对当前项目；都会先备份配置文件，`cowait uninstall` 只删它自己加的条目）。
- 你只想看 diff，用不上游戏和抽认卡：`/diff` 已经自带了。
