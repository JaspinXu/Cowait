# Cowait 架构细节

> [AGENTS.md](../AGENTS.md) 里是概览和文件地图；这里是每一块为什么这样做、具体怎么做。改到哪一块，先读哪一条。

```
Claude Code ──hooks──▶ hook（dist/hook.js 或 cowait hook）──append──▶ data/events.jsonl ──poll 400ms──▶ 面板（Ink TUI）
     ▲                       │                                                                         │
     └── additionalContext / ┘◀── 按会话/项目原子认领 ── data/feedback/*.json ◀──────────────────── 你写的话（n / m）
         一次性拦 Stop
```

## Hook 事件

`UserPromptSubmit`、`PostToolUse`（matcher `*`）、`PostToolUseFailure`（工具失败时代替 `PostToolUse` 来，**命令以非 0 退出也算**：测试没过、构建到一半停了；命令在那之前改的文件一样要查）、`Stop`、`StopFailure`（API 出错停下：额度、过载等，面板立刻提示、这一轮不给金币）、`Notification`（只有 `permission_prompt`、`idle_prompt`、`elicitation_*` 才算“Claude 需要你”）、`SessionEnd`。Claude Code 自己送进来的消息（子代理回报 `<agent-message …>`、后台任务通知）也会触发 `UserPromptSubmit`：记成不带文字的 `sys` 事件，进行中的一轮不拆开。故意**不**挂 `PreToolUse`。参数里带标记 `--cowait-hook`，安装/卸载靠它识别。**写成 exec form**：`{"type":"command","command":"<node>","args":["<root>/dist/hook.js","--cowait-hook"]}`（独立可执行文件是 `"<exe>"` + `["hook","--cowait-hook"]`），Claude Code ≥ 2.1.139 不经 shell 直接启动。1.1 及以前写的是一行命令 `"<node>" "<hook.js>" --cowait-hook`：Claude Code 用 PowerShell 跑 hook 时（没装 Git Bash，本机装了也是）PowerShell 把带引号的第一个词当字符串，**一个 hook 都不跑**。面板启动时 `refreshHooks` 把旧写法原地升级（只在 Windows、Claude Code 够新时；备份进 `<数据目录>/backups`），`doctor` 会标出旧写法和太旧的 Claude Code。状态栏没有 exec form，用 `portableCommand`（Windows 上程序路径不加引号，有空格就用 PATH 里的名字），PowerShell 和 Git Bash 都能跑。所有 settings 备份都放 `<数据目录>/backups`，不放项目的 `.claude/` 里（git 不忽略，可能被提交）。
## hook 的铁律

无第三方依赖、永远 exit 0、4 秒硬超时、只在有留言要转达时才输出。`COWAIT_INTERNAL=1` 时什么都不做。Windows 上退出前要等 `stdout.write` 回调。`hook.ts` 的入口判断靠 esbuild define `__COWAIT_HOOK_ENTRY__`（否则 cli 包里也带着 hook 代码，每条命令都会触发一次 hook）。延迟：Windows 独立可执行文件约 32 ms，`node dist/hook.js` 约 50 ms。
## 别的 AI 编程工具（`agents.ts`、`tools.ts`）

- **做法是适配器**：Claude Code 的 payload 形状是唯一的内部格式。`readPayload(agent, …)` 把 Codex、Antigravity、Gemini CLI、Qwen Code 的 payload 翻成它，`noteReply` / `quietReply` 把回答翻回去。`events.ts`、`feedback.ts`、reducer 都不知道有别的工具，只在事件上多一个 `a`（Claude Code 不写）。加一个工具：`agents.ts` 加一段翻译，`tools.ts` 的 `OTHERS` 加一行表，`ALIASES`，`test/agents.test.ts` 用它文档里的 payload。
- **谁在说话**：hook 命令行里的 `--agent=<id>`，不猜 payload。
- **Codex 的补丁**：改文件只有 `apply_patch` 一个工具，一个补丁可以有很多文件，没有行号；`parsePatch` 按 `@@` 段变成前后对照，和 Edit / MultiEdit / Write 同一条路。
- **`marks/<会话>`**（Claude Code 没有）：记这个会话的阶段和上一个 hook 的时间。Codex、Antigravity、Gemini 不报命令跑了多久，`shelledits` 的时间窗口就从上一个 hook 算起；Antigravity 没有“用户发了消息”的事件，`PreInvocation` 是每次调模型前都来一次，要靠阶段判断是不是新的一轮。
- **留言**：Antigravity 的 `PostToolUse` 不收文字，留言等下一次 `PreInvocation`；停下时各家的词不同（`block` / `deny` / `continue`）。
- **Gemini CLI 的多出来一条消息**：`AfterAgent` 用 `deny` 留住它以后，它把理由当成新消息再发一次 `BeforeAgent`。以 `[Cowait] ` 开头的就是我们自己的留言，算同一轮，不开新的一轮。
- **真的程序 + 假模型**（`test/agents.real.test.ts`，`agents.yml`）：模型地址指到本机一个按剧本回答的小服务，CLI、hook、数据文件都是真的，不要账号。hook 文档没写的行为（上面那条）只有这样才看得到。每周跑一次，对方改了 hook 我们先知道。
- **请求批准**：Codex 的 `PermissionRequest` 只记工具名（命令里可能有 token），什么都不输出，绝不替用户决定。
- **命令行**（`shellLine`）：Codex、Antigravity、Gemini 的 hook 是一行命令，交给它们自己的 shell。Windows 上 cmd 和 PowerShell 都要能跑：程序名不加引号、反斜杠；路径里有空格就写 `node`。
- **装到哪**：`tools.ts` 的表。Codex 的新 hook 要用户在 `/hooks` 里信任后才跑，`trustStep` 是给用户看的那句话。项目里的配置文件已经进 git 的，拒绝写（里面是这台电脑的路径）。
- **称呼**：文案都按 Claude 写。`t()` 在填变量**之前**把 Claude 换成对应的名字，所以用户自己的话不会被改。说眼前这个会话的键（`ABOUT_NOW`）用它的名字，累计的用唯一的那个名字或者 “AI”。

## 命令改的文件（`shelledits.ts`）

Claude 常用 Bash/PowerShell（`sed -i`、脚本、生成器）改文件，Edit 工具的 payload 里没有这些。`PostToolUse` 或 `PostToolUseFailure` 的 Bash/PowerShell 事件之后，hook 用 `git status --porcelain -z` 找 mtime 落在 `[现在 - duration_ms - 1.5 s, 现在 + 1.5 s]` 的文件，`git diff HEAD` 拿差异（新文件整个读），记进事件的 `edits`，面板给每个文件一张 `kind: shell` 卡（标“命令改的 · 对比上次提交”）。只读命令（`ls`/`cat`/`grep`/`git status`/`Get-Content`…，有 `>` 重定向、反引号、`$(`、`{` 就不算只读；`env`、`sort -o`、`uniq 入 出`、`xxd 入 出`、`tree -o`、`git --output` 这类“看着只读其实会写”的在 `WRITES_WITH` 里）不查；`git diff HEAD` 失败时只有确认没有 HEAD（`rev-parse --verify` 返回 1）才把已跟踪文件当新文件，其他失败（超时、对象坏了）这些文件不出卡，绝不把改动显示成新建；git 单次超时 2.5 秒、整次检查最多 3.2 秒；一小时内 `git status` 超时两次的仓库，这一小时里不再查（`<数据目录>/slowgit/` 记超时的时间点）。项目里未跟踪的子仓库（`?? dir/` 且里面有 `.git`，不是 submodule）也会查，最多 3 个，但只查 `plainRepo` 的：`.git` 是普通目录、config 里没有 fsmonitor/filter/include（解压来的压缩包可能带恶意 `.git/config`，git status 会执行 fsmonitor 和 clean filter，2026-12-08 本机复现过），查的时候还加 `-c core.fsmonitor=false`。状态循环用 `lstat`，命令建的符号链接不跟进去读。二进制文件出一张不显示内容的卡（`noText: 'binary'`）：git 只认含 0 字节的文件为二进制，所以另外用 `looksBinary` 看前 8 KB（有 0 字节，或超过三成是乱码/控制字符；Latin-1、GBK 这类别的编码的文本文件仍算文本）判断新文件和改过的文件；超过 256 KB 的新文件是 `noText: 'large'`。命令卡带文件的 `mtime`：同一轮里这个文件的卡最近一次记录时间（`last ?? t`）不早于它，说明是前一个 Edit/Write 写的、命令没再动，reducer 直接跳过（往前多看的 1.5 秒会把它带进来）。代价：Windows 上可能写文件的命令 hook 从约 80 ms 变成约 250 ms（主要是启动 git）。已知限制：命令删掉、改名、恢复成上次提交（`git restore`、`git stash`）的文件不出卡；差异对比的是上次提交，之前几轮没提交的改动会一起出现。

**改完就提交的命令**（`headBefore`）：`sed -i … && git commit -am …`、`npm version` 跑完，`git status` 是干净的。git 在 `.git/logs/HEAD` 里记着 HEAD 每次为什么动、从哪动到哪（reflog）：从最后一行往回数，连着的、时间落在命令窗口里的 `commit` / `commit (amend)` / `commit (initial)` / `revert` / `cherry-pick`，最早那条之前的提交就是对比的起点（仓库的第一次提交和空树比），之后提交过的文件（修改时间也要在窗口里）按它出差异，标 `committed`。读这个文件不用多启动一次 git，绝大多数命令没有提交，一毫秒内就知道。`pull`、`merge`、`rebase`、切分支带来的不算：那不是 Claude 写的，也可能有几千个文件。
- **你紧挨着命令之前自己提交的不能算进来**：日志里的时间只到秒，提交对象那个文件的修改时间才是准确的那一刻，两个取早的（对象被 `gc` 打包了就只剩日志）。命令文本里有 `commit`、`version`、`release` 这类词才往前宽限 1.5 秒，否则只宽限 0.3 秒（`--version` 这样的选项不算这个词）。
- **两次对比，各用各的旧版本**：已提交的文件和“之前那个提交”比，其余和 HEAD 比。文件和之前那个提交没差别、和 HEAD 却有（提交完又改回去了），按 HEAD 显示。卡片的 `base` 必须来自它自己那次对比：曾经两次共用一张表，第一次提交的文件拿到了 HEAD 的版本号，按 `x` 就把整个文件撤成了空的。第一次提交里的文件没有“之前的样子”，所以没有 `base`，按 `x` 是请 Claude 撤。

**超过 40 个文件**：最近改的 40 个各有一张卡，其余的合成一张只有名字的（`noText: 'rest'`，最多列 100 个）。它按多少下 `y` 都不算审过：没有内容可看。没提交过的文件有几万个时按时间停，不按个数：`lstat` 两万个约 0.3 秒，留 1 秒给后面的 git；`git status` 自己就用掉两秒多时，仍然保证有 0.3 秒看文件（`LOOK_MS`，坑 52）。新文件合起来太大、来不及逐行读的，也有一张写着“太大”的卡，不能连名字都没有。知道但没管的：磁盘慢到一秒看不完那些没提交的旧文件时，排在后面的那个会漏掉，也没有提示（每看一个文件要多花 1 毫秒、旧文件又有两千多个才会碰到）。空文件写明是空的，看够时间一样算审过。

**同一个文件只显示一遍**（reducer 的 `standIn`）：每条命令的差异都是对比 HEAD 的，已经包含前面的，所以卡片上用它顶替同一轮里前一条命令的那份，也顶替“文件还和提交一样”之后的那些 Edit；Claude 改完再跑一次格式化，你只看到最后的样子（标「修改 + 命令 · 对比上次提交」，`folded`）。怎么知道文件什么时候和提交一样：命令这份记着提交的整份文本的摘要（`from`），和卡片上每次改动前后的摘要（`from`、`left`）、卡片开头的（`start`）比（`firstSince`）。留在卡上不顶替的：
- 提交之前的：Claude 中途提交过，之后的差异从新的提交算起，不再包含前面的。命令的每份带着 `base`（差异 `index` 行里已提交内容的 blob id，前 12 位），一样才换。用 blob id 而不是 HEAD 的 sha：它就在已经拿到的 diff 里，不用多跑一次 git；而且只有这个文件被提交了它才变；
- 文件从来没和提交一样过（你自己有没提交的改动）、或者命令的差异太长没记全；
- Edit 删掉的是你没提交过的一行：git 不知道有过它，只有 Edit 那份看得出来（`tookYours`）。版本链没断过（每次 Edit 都从上一次留下的样子开始）就不可能有这种行；断过以后按行数：Edit 一共删掉的，减去它们自己加的、减去提交里有而现在没了的，还多出来的就是你的。

留下的 Edit 里，新增的行一条都不在命令那份差异里的，标“已不在改动里”（`out`）：你看过它，但文件里已经没有了，不能再摆成“新增”的样子。

`git diff` 的参数写死前缀和完整 id（`--src-prefix=a/ --dst-prefix=b/ --full-index`），不受用户 git 配置影响。输出超过上限（ENOBUFS）时，超过 256 KB 的文件只记 `noText: 'large'`，其余的重新 diff 一次。

一条命令改了很多文件时，hook 把这个事件拆成几行（`hook.ts` 的 `inLines`，每行 1 MB 以内）：面板一次最多读 4 MB，一行比这还长就会被整个跳过，那条命令改的文件一个都看不到。没有新建成的文件（创建时间在命令开始之前）标 `@@ not in git @@`，不叫新文件。

## 按轮审阅（`engine/reducer.ts`、`ui/Review.tsx`）

`prompt` 事件开一个 `TurnMeta`（`key = sid@turnStart`，`title` 来自事件的 `p`），同一轮里同一个文件的修改合到一张卡的 `more` 里（每卡最多 20 处）。面板按轮分组、**最新的一轮在前**，选中项按卡片 id 记（不按下标，新改动进来光标不会跳）。旧版本存下的没有 `turn` 的卡片，`normalizeState` 按会话和 10 分钟静默切成轮。
**看过之后又改的**：`applyVerdict` 认真看过的卡（不是扫一眼），每处改动记 `seen`；这张卡再被改时，`cardDiff` 把没看过的排前面、看过的排后面变淡，读够时间也只算新的那部分。命令改的差异每次都是对比提交的全部，`markRead` 找出看过的那几段：同样的内容还要在同一个地方，顺着版本链把位置换算回提交里的行号再比，长行连没显示的那一截也要一样，不然 `[dev]` 里看过的 `allow=true` 会让 `[prod]` 里的那行不用看就过。文件和卡片上记的一个字节不差（`now`），就是命令没动它，不重新打开；记不到哈希的（hook 去读时格式化工具已经又写过），除了看修改时间，还要求命令那份里的每一行卡片上都已经有。命令去掉了你看过的几处，写明去掉了几处（`gone`），不管它同时有没有改别的。

**一行里改了哪几个词**（`engine/words.ts`）：删的行和加的行先按字符二元组的 Dice 相似度配对（动态规划，保持先后顺序），配上的再按词做最长公共子序列，不在里面的词标出来。差得太多的两行不配、整行都变了不标：满屏高亮等于没有。

**长行**（`events.ts` 的 `fitLines`）：Markdown 的一段、一条提示词、一行 JSON 都是几百上千字符的一行，截到固定长度会把改动本身截掉。所以 hook 趁还拿着整行的时候，给一段里删掉的和新增的长行配对（头尾相同的字符最多的先配），只留不同的那一段和两边的一点上下文，截断的地方标 `… `。跨改动比较时不能用显示的文字（两行可能只有没显示的部分不同），用 `ids` 里整行的摘要；撤的时候用 `raw` 和 `sum`，显示截成什么样都不影响。配过对的两行，词级标记也认得是同一行，加了一大段话也照样标出来。前后对照形式的改动（Codex 等，没有 patch）原文整段都在日志里，显示的时候再截。没选另外两种做法：只在日志里记一笔“截过”、要按 `o` 打开才算看过，那改 README 几乎每次都要离开面板；把上限提到几千字符、在面板里折叠，日志会大十倍。

## 撤掉一处改动（`undo.ts`、`engine/follow.ts`）

`x` 真的改磁盘上的文件，所以只有一条规矩：**要么和原来一个字节不差，要么一个字都不写**，改为给 Claude 留言请它撤。

**什么时候动手**：文件和这张卡上最后一次改完时逐字节相同（`card.now`，整份文件的 SHA-1）。一个字节都没变，就没有别人写过，每一处都还在它说的位置，没有要猜的。连着退好几次改动时，每一步都要正好落在上一次改动留下的版本上（`whole.now`）；整张卡退完，还要等于第一次改动之前的文本（`card.start`）。哪一步对不上就不撤，返回原因：`changed` 有别人写过，`partial` 说不准原来是什么样，`gone` 文件没了。

- **为什么这么严**：前四版都允许“文件又变过也撤”，靠文本找出哪一处是 Claude 的：从“只有一处一样”，到整个文件按增删最少对齐，到上下各 3 行都原样在。每一版都被找到反例，最后一版和 `git apply -R` 要求一样，git 自己也错：你把 Claude 改过的那节配置复制了一份、再改掉原来那份，撤到的是复制出来的。**一行写了什么，证明不了是谁写的；整份文件的摘要能证明没人动过。** 代价是有格式化 hook 的项目、你自己又改过的文件，要请 Claude 撤。
- **纯函数 `without(文本, 卡片, 哪一处)`**：磁盘、界面都不在里面，才能拿随机文件测。只撤一处时，后面的改动不能碰过它和它上下 3 行，也不能一处夹在它两边（`trail`）；它挪了几行是按后面改动的增删数出来的（`movedBy`），不是找出来的。撤的若是卡上最后一次改动里的，也要先核对文件就是那一次留下的：前面撤掉过别的，中间就可能隔着你的改动。
- **测试**（`test/undo.test.ts`，固定种子）：整张卡和按任意顺序逐处撤都要回到原样；一堆长得一样的行里，按“每一行是哪一行”核对，该撤的必须撤对、拒绝的必须有理由；和 `git apply -R` 对拍；Edit、命令、提交、你的改动混在一起时，卡片上必须正好是文件里剩下的。改了 `undo.ts`、`follow.ts`、`reducer.ts` 的 `standIn` / `markRead`、`events.ts` 里算摘要的地方，都要跑一次 `UNDO_RUNS=30000`：手写的用例想不到的错都是它抓的。
- **够显示的和够写盘的是两回事**（`events.ts`）：日志里长行会截断、控制字符会去掉、行首的制表符在 Claude Code 的 patch 里已经是空格了。所以改完的样子照工具自己说的（`leaves`：原文里哪段换成哪段，或者整份内容）算出来，再和 patch **逐行按位置**核对（`leftBy`）：新增的行只许差在制表符，其余的行必须一字不差。对上了才有 `left`、才标 `exact`。**只差空白、patch 里又没提的行，补进 patch**（`patchOf`）：Claude Code 是先把制表符换成空格再比的，Qwen Code 比的时候不看空白，所以 Write 顺手把远处的制表符换成空格，它们给的 patch 里一个字都没有，而 Makefile、Python 里这种改动会让程序跑不起来。补出来的一删一加看着一样，就把制表符画成 `→`。其余对不上的当 patch 没说全，另存整份原文。删掉的行和显示的不同就把原文存进 `raw`；留下的行和显示的不同就记一个指纹（`sum`）。名字里有 `safeText` 去掉的字符的文件标 `odd`，永远不写盘：卡片上的名字可能是另一个文件的。
- **没有行号的改动**（`pinDown`，在 hook 里做）：payload 里有原文的，按工具自己说的结果算位置；没有的（Codex 的补丁），连同它带的上下文在文件里找，只有一处对得上才算。补丁里写了 `@@ 某个标题` 的一段不找：标题说的是在哪一节，这里没法核对，同样的几行可能在另一节里也有。
- **记不全的**（整个重写的大文件、notebook）：hook 把改之前的全文存进 `<数据目录>/before/`（最多两天、合计 100 MB，旧的先删）。hook 去读文件时，别人（格式化工具、你）可能已经又写过：和工具自己说的结果对不上就不记。
- **删文件是最重的一步，只认工具自己说的“新建”**：Claude Code 的 Write/Edit 说了才算，内容还和当时一样才删。下面几种都改为请 Claude 撤：新建之后又有命令改过它；Codex 的 `Add File`（已有的文件它也会盖过去，照样叫“Add”）；提交里已经有它，或者问不到 git。
- **命令改的**：卡片上是对比提交的差异，所以撤就是回到那次提交，你自己没提交的也会一起撤，撤整个文件或只撤一处，按 Enter 之前都写明白。差异太长没记全的、图片，从 git 里取提交的版本，条件是第一次改动之前的文本就是它，或者这张卡上只有命令改过、对比的是同一个版本。**git 不认识的文件不撤**（`isUntold`）：命令动手之前它是什么样、在不在，都没人知道，可能就是你自己的文件，创建时间也证明不了（`sed -i` 这类先写临时文件再改名的，老文件看着也是新的）。
- **写之前最后看一眼**（`undo.apply`）：读文件、问 git、存副本都做完，再读一次文件，和开头读的一个字节不差才写，不然就不撤。剩下的空隙只有一次读和一次写之间。
- **换行**：放回去的行用那个位置现在的换行。整个文件一个换行都不剩时不猜，算 `partial`。整张卡一起撤、里面有 Write 或命令时，再和提交的版本比一次（`withItsLineBreaks`）：Claude Code 的 Write 会把 CRLF 悄悄全改成 LF（坑 41），不少命令也会，而 git 的补丁里看不出来。内容和提交的一样就连换行、BOM 一起还原；换行和提交的不一样、又说不清原来是哪种，就不撤。磁盘上原来是 LF 还是 CRLF，git 开着 `core.autocrlf` 时提交里没有，要看索引里记的文件大小。
- **放回去（`u`）**：写之前先把当时的内容存进 `<数据目录>/undone/`（最多七天、合计 100 MB，放回去就删；过期的在面板启动时也清一次，不然以后再没撤过的人，副本会一直留着），记下副本和写完的文件的哈希，两个都对得上才放回去。
- **面板自己写的文件不能算成 Claude 改的**：这时要是有命令在跑，hook 会按时间窗口把它算进去。`State.wrote` 记面板写完的哈希和修改时间，两样都一样才跳过：别的命令以后写回同样的内容，那是新的一次改动，要给你看。文件里出现过别的内容，这个记号就作废。
- **撤掉一处之后卡片上剩什么**（`dropChange`）：后面的改动行号跟着挪，每个版本的摘要重算成“没有这一处”的样子，剩下的还能接着撤。撤的是命令那份里的一处时，它前面、提交之后的 Edit 也从卡上拿下来（内容都在命令那份里）。文件回到第一次改动之前的样子，这张卡就没了，除非 Edit 还删掉过你没提交的行：那一行没有回来，得留在卡上让你看见。请 Claude 撤的，只有那一处离开，其余的还等你看。
- **按 `x` 到按 Enter 之间 Claude 还在改**（`Review.tsx`）：选中的那一处按 `keyOf` 认（对比的是哪个版本、从哪一行起、改了什么、长行的指纹），恰好一处对得上才继续；它自己被改掉了就取消，绝不会变成撤整个文件。这段时间点别的文件没有反应，不然原因是对着这个文件写的，撤的却是另一个。会撤到哪一步（回到上次提交、连你自己没提交的一起）和“文件又变了，看一眼再按 Enter”都写在正文里、输入行的上面，不写在底栏：底栏会被别的提示盖住，盖住的恰好是要不要按下去的理由。写留言时也一样：打字期间文件又改了，留言照发，新的那部分还等你看。
- **告诉 Claude**（`feedback.ts` 的 `undoText`）：只陈述事实，不下命令：用户做了什么、文件现在是什么样、用户想要什么，最后是你的原因。措辞是拿真的会话一种一种试出来的（坑 49），改一个字都要重跑。只说第一行时它以为只撤了那一行（实测），所以报的是行号范围，而且是现在的行号；一处里既加了又删了的，两样都说；请它撤的，说的是“你改的时候在第几行”，说清楚改动还在磁盘上（不然它以为已经撤完了）、不是它写的要留着、说的是磁盘上的文件而不是提交（不然它会去改历史，试的时候有一次把整个仓库的第一次提交删了）。命令改的一处里可能有你自己的几行，所以说的是“用户把这一处放回了提交时的样子”，不说是它的改动。还没送达就按 `u`，留言直接收回；已经送达就再说一句“放回去了”。
- **已经提交了的**（`still`）：撤的是磁盘上的文件，最后一次提交里还是有它。面板说“提交里还有它”，给 Claude 的话也写明，不然它看到工作区多出一处改动，会以为是自己漏提交的。
- 撤掉的卡算 `flag`；同一张卡放回去再通过不重复给能量（`paid`）。
- 演示里的项目没有文件，`demo.ts` 的 `fakeUndo` 顶替。

## 诚实审阅

`Review.tsx` 的模块级 `dwell` 累计每张卡当前内容（`id:处数:最后一次改动的时间`，命令改的文件处数不变、内容会换）**真正显示在屏幕上的时长**（切走、看帮助时暂停），`inSight` 记这份内容里哪几处改动在屏幕上出现过（新增的行至少一行；没有新增行的，删掉的一行。一处先删三十行再加三十行，第一屏全是旧代码，那不算看到了改动；长行折成好几排、开头那几排是原来就有的，要标出新词的那几排出现过才算，见 `newIn`。而且要是真的画出来的：画面正要跳到新内容的那一帧不算，窗格太矮被切掉的行也不算，所以正文能画几行是照剩下的高度算的，标签和首次提示先让位），`opened` 记按 `o` 打开过的，以及打开时文件还是不是这张卡说的那一版（`stillHolds`）：下一轮已经整个重写过的，打开看到的是另一份东西。`y`、`Y`、`n`、撤整张卡都用同一个 `unreadBecause`，三样都够才算看过：`isSkim(改动行数, 显示时长)` 通过；没有一处从没出现过；卡片放不下的（`clip` 截掉的、一行里改得太长的 `long`、图片和太大的文件、超过 20 处时没看过就被挤掉的 `missed`）按 `o` 打开过。不够就算“没看就过”（照样生效，但不加能量、不计覆盖率），底栏说明是太快、有几处没翻到，还是有内容没打开。没看完就写了留言的，出现过的那几处记为读过，没出现过的下次照样当新的排在前面；卡片放不下的那一截没打开过，也一直算没看过（`readAlready`，四个键共用）。按“处”而不是按“行”算：一处五十行的新函数，看个开头就懂的人不必翻到底；但你根本不知道下面还有一处，就不能替你说看过了。撤掉一处以后其余的内容没变，两样都带过去。内容变了、而第一处不同在画面上方时，画面滚过去（正在写留言时不动）。整轮每个文件都真看过 → `fullTurn`（每轮只奖励一次，`TurnMeta.full`）。放了 24 小时没人看的卡由 `sweep` 归档成跳过（`totals.expired`）；歇会儿时照样归档，只是不弹提示。
## 两种用法（`style`，`config.ts`）

`style` 是 `relax`（歇会儿，默认）或 `review`（顺便看改动），空着表示还没问过、按 `relax` 算，代码里统一用 `relaxed(cfg)` 判断。为什么默认歇着：不看代码的人，未审的改动要攒 24 小时才清掉，旧规则“有待审就去审阅页”会让自动切换永远停在审阅页，游戏出不来，顶上的数字和能量也一直在催。

| | `relax` | `review`（1.6 以前的样子） |
|---|---|---|
| 页签顺序（`modesFor`） | 游戏、学习、手机、审阅、我 | 审阅、游戏、学习、手机、我 |
| 改动来了 | 不切页，不显示未审数量 | 切到审阅页（在我、手机页或战斗中不动），页签带数量 |
| 游戏价钱（`price`） | 免费，界面上不出现 ⚡ | 花 ⚡ |
| 周五上线洞察 ▲▼ | 一直开着 | 当天认真看过 3 个文件才开 |
| Claude 干完 | 一句话结果，有没看的改动时按 Enter 去看 | 带待审数的提醒 |
| 今日任务（`questsFor`） | 三件玩的，没有审代码的 | 审阅、学习、游戏各一件 |
| 每周回顾、状态栏 | 不提审阅覆盖率和待审数 | 都显示 |

歇会儿时的文案走 `i18n.ts` 的 `REST` 表（App 渲染时 `setResting`），表里没有的键自动去掉 “+N⚡”；帮助页另写一份（`restHelp`）。能量照常在后台记，换到 `review` 就能看到。审阅页的功能两种一样，没看过不算审过，覆盖率在 `cowait stats` / `cowait report` 里照查。金币两种都只看 Claude 的成果。

## 进度（`engine/progress.ts`）

调用方用 `track(s, 活动)` 记今天的 `DayStat`（`state.days`，留 120 天）和 XP；App 的 `update()` 之后调用 `settleProgress` 发放任务/成就/升级并返回事件（第一次 settle 时 `level === 0`，已经满足的成就静默发放，不刷屏）。「我」页和审阅页空着时的七天打卡行由 `lastWeek()` 从 `state.days` 算，没有另存数据。连续天数两种用法一样（`activeDay`）：认真看过或标出 ≥1 个文件、刷 ≥5 张卡、解出谜题（每日的或练习的）、上完一班、打完一轮速打、地牢打过一层，任一就算；只打开面板不算。只玩游戏以前不算，现在算。今日任务按日期哈希挑：`review` 是审阅/学习/游戏各一个；`relax` 从每日谜题、上一班、刷 5 张卡、地牢两层、速打这五件里取三件，每天换（`settleProgress`、`questProgress` 都要传 `relax`）。中途换用法，还没做完任何一件时任务跟着换；做完一件之后这一天就固定用那一套（`quests.relax`），不然换一下能领两份奖励。周回顾：每周第一次打开时显示上周（`lastRecap` 记已显示的周）。
## 留言

每条带 `cwd` 和 `sid`；`claimNotes(cwd, sid)`：认领靠 `wx` 独占创建 `.claim` 文件（几个工具同时跑也只送一次，60 秒没删的认领算过期）；带 `sid` 的留言只给那个会话，除非它已结束（`SessionEnd` 记在 `<数据目录>/ended/`）或留言超过 30 分钟；不带 `sid` 的只拿当前目录等于或在留言项目之内的，**不拿父目录的**；子代理（payload 里有 `agent_id`）**不拿**留言。标题说清这是用户在旁边的面板里做的事、和当前这条消息谁先谁后，下面每行一件：你手打的标明是你写的原话，面板自己写的（撤掉、放回去）是陈述句。hook 的输出写成功之后才删留言。解析失败改名 `*.unreadable`，绝不静默删除。送达：`PostToolUse`/`UserPromptSubmit` 用 `additionalContext`；`Stop` 时 `stop_hook_active` 为假就 block 一次。
## 面板外壳（`ui/App.tsx`）

五个页面（顺序看 `style`）+ 四个浮层（欢迎页 `welcome`、用法选择 `style`、周回顾 `recap`、帮助 `help`）。底栏只有一行：当前页面通过 `useHint` 上报的按键提示 + `? 帮助`；打字/速打时不显示 `? 帮助`。提示（toast）分两种：反馈（`✓ +1⚡`）立即替换上一条反馈；奖励（任务、成就、升级、新版本）排队，并且用 `setTimeout(0)` 排在调用方自己的反馈之后。完成提醒带 `turn` 时按 Enter 跳到那一轮（`focusTurn`）。歇会儿时的完成提醒是一句话：改了几个文件、测试过没过（没过时黄框），只聊天的一轮说“回你话了”；窄窗格里一行放不下就占两行，不能把最后的“测试没过”截掉。欢迎页、用法选择、周回顾开着时不画提醒（按键归它们），关掉之后再说。除了手机页，每个页面第一次打开时顶上有一行黄色提示（`state.tips` 记看过的页面），第一次按键或点击就消失。欢迎页的 `d` 让 `cli.ts` 的 `runPanel` 先退出当前面板、在 `data/demo` 跑演示（`back` 模式），演示结束再打开真面板（`panelOnce` 循环）。

`style` 还空着时问一次“Claude 干活的时候，你想……”（`StyleQuestion`）：新用户在欢迎页之后，老用户升级后打开时。`1`/`2` 选，Enter 和 Esc 取标着 ▸ 的那个（累计认真看过或标出 10 个文件以上的人默认标“顺便看改动”，其余标“歇会儿”），`q` 退出、下次再问。之后在「我 → 设置」第一行或 `cowait config style relax|review` 换，`none` 下次再问。歇会儿时第一屏就是游戏页，所以没接入 hook 的说明在游戏页上也有一行。

欢迎页只问一件事：Pip 说一句面板是干什么的，下面是键帽样子的选项，Enter 那一项底下写明会改哪个文件（`.claude/settings.local.json`）。Pip（`ui/Pip.tsx` 的 `WithPip`）还出现在审阅页等第一处改动和全部看完的时候，和「周五上线」共用 `fridayArt.ts` 的像素；窄于 56 列（`MIN_W`）或终端没有颜色时不画，文字占满整行。
## 试玩（npx / pnpm dlx / bunx）

`runtime.ts` 的 `isTrial()` 看程序所在路径里有没有 `_npx`、`dlx`、`bunx-`。试玩时面板和 `cowait demo` 都能用，但**不写 hook**：hook 里记的是程序的绝对路径，这些目录是缓存，一清掉每次工具调用都会报错。三处一起守：`install()` 抛 `trial_first`，欢迎页的接入选项换成先安装的提示，`cli.ts` 不跑 `refreshHooks`。单独跑的 `cowait demo` 退出后在普通屏幕上打印下一步：试玩的先给安装命令，装过的直接给 `cowait split`。
## 鼠标（`ui/mouse.tsx`）

`installMouse` 打开 SGR 鼠标上报、给 stdin 的 `read` 打补丁，把 `ESC [ < b ; x ; y M` 从按键流里拆出来；`Click` 组件记下自己在屏幕上的矩形（Yoga 布局算出来的），`dispatchMouse` 先命中测试再通知 `watchMouse`（先后顺序不能反：提示消失会让布局上移）。没点中任何东西时滚轮 = 上下键、右键 = Esc。底栏的按键提示也能点（`pressKey` 把按键注入 stdin）。`cfg.mouse=false` 关掉（拖动才能选中文字）。
## 手机页（`phone.ts`、`winctl.ts`、`ui/Phone.tsx`）

Windows + iPhone 用 Pane，Mac + iPhone 用 iPhone 镜像，Android 用 scrcpy（Linux 没有 iPhone 方案）。`detect` 查装没装、连没连（Apple 那项看的是 usbmuxd 的 27015 端口有没有人听，和 Pane 一样：商店版 Apple Devices 装了但没打开过时服务不跑，`appleIdle` 给出打开它的 `shell:AppsFolder\…!App`）（`phone.detect` 可替换，测试和录图用固定结果），`steps` 生成清单（ok/todo/manual）。`PhoneSession` 启动程序（detached）、等窗口出现、放进手机页（见下一条；做不到时摆到终端旁边：`dock` 先右边，再左边，都放不下才盖在面板上），跟着 Claude：`turn_done`/`attention` 收起，下一轮开始时只把**自己收起的**窗口不抢焦点地放回来。窗口控制 `winctl.ts`：Windows 是常驻的 PowerShell 助手（`Add-Type` 的 C#，按行收发命令，EnumWindows/SetWindowPos TOPMOST/ShowWindow），找面板所在终端靠 `AttachConsole(面板 pid)` → `GetConsoleWindow` → `GetAncestor(GA_ROOTOWNER)`；macOS 用 osascript（要辅助功能权限），Linux 用 xdotool（关窗口按 `windowquit` → `wmctrl -c` → `windowclose` 的顺序：Ubuntu 的 xdotool 3.20160805 没有 `windowquit`，`windowclose` 是销毁窗口、程序因 X 错误退出）。窗口标题用 Base64 传给助手（PowerShell 按控制台代码页读输入，Pane 标题里的“—”会变乱码）；Pane 按完整标题前缀 `Pane — ` 找（Chrome 的窗口类所有 Chromium/Electron 应用都用）。`PhoneSession` 的收起/放回/摆放/同步用 promise 链串行（Claude 干完又马上开工时两个操作会撞车）。用户选过的 Pane.exe 不见了就让用户重选，不自动换成别的下载。实测：Windows + Pane 用真 iPhone、Windows + scrcpy 用 Android 模拟器，Linux 和 macOS + scrcpy 在 CI 里用模拟器（见下）；只有 macOS 的 iPhone 镜像没有实测过。
Linux 上两条只有真的程序才看得出来的规矩：窗口建好但程序还没显示它（没有 `WM_STATE`）时当作还没出现，scrcpy 要等手机的第一帧画面才显示窗口，3.3.4 在那之前被改大小会除以零退出；重新显示窗口（`windowmap`）时窗口管理器会把键盘交给它，所以 `XdoCtl.appear` 先记下谁在前台，不该抢时再还回去。

macOS 上也有两条：进程在不等于窗口在（scrcpy 起来几秒后才有窗口，iPhone 镜像关了窗口还留着进程），`state` 要数窗口；scrcpy 不是 .app，`tell application … to quit` 对它不起作用也不报错，按 `bundle identifier` 分开，没有的就点它窗口的关闭按钮。收起在最前面的 scrcpy 时，macOS 会把键盘给 Finder，所以抢键盘之前先记下前台是谁，收起时还回去。

**真的程序**（`phone.yml`）：`test/phone.real.test.ts` 用安卓模拟器 + 真的 scrcpy 走一遍打开、收起、弹出、关闭，Linux 两组（apt 的和最新的 scrcpy），Intel Mac 一组（苹果芯片的 GitHub 机器跑不了模拟器；Android 11 启动要 6 分钟）；`test/mac.test.ts` 在新的 macOS 上用 TextEdit 代替手机窗口，半分钟出结果。模拟器不开画面也行，scrcpy 照样能投；GitHub 的机器没有声卡，要给 SDL 一个假的。

## 手机放进手机页（2026-12-09，只在 Windows Terminal）

`Phone.tsx` 把按钮下面空白的格子范围（`slot`）报给 `PhoneSession`；助手用 UI Automation 找面板所在的 `TermControl`（第一行以 `Cowait` 开头、大小和面板差不多），由 `Cowait`/`owait` 两段文字的起点算出格子大小（**范围的矩形比文字宽一格**），`onPanel` 按手机宽高比算出像素位置（安卓读 `adb shell wm size`）。`Dock`：去掉标题栏和边框（浏览器自己画的边框用 `SetWindowRgn` 裁成圆角矩形，`inset` 是页面量出来的）、owner 设成终端窗口（跟着最小化、不盖住别的程序），跟随线程每 30 ms 对齐位置、**裁剪区域不见了就重新裁**（`GetWindowRgnBox`；2026-12-09 用户截图里出现过标题栏压在按钮上，没查出是谁清掉的，Chrome 对主题/设置/DWM/激活等消息都不会清，所以靠跟随线程兜底；`recuts` 命令可查重裁了几次）、约每秒三次看终端标签页还在不在前台。助手进程意外退出后 `WindowsCtl.lost()` 返回一次 true，`PhoneSession.sync` 据此重新 dock。手机页上面几行（`topRef`）的实际高度决定手机从哪一行开始（按键行窄屏会折成两行）。`x` 发 WM_CLOSE。面板退出前 `letGoOfWindows` 关掉助手的输入并等它退出：助手读到输入结束就把窗口放回成普通窗口、收到任务栏（Node 退出时会结束子进程，不等就来不及）。**iPhone 用 Cowait 自己的窗口**（`phoneview.ts`；只对 Pane 1.4 及更早有效，1.5.0 起 Pane 不让别的程序读画面，手机就留在 Pane 自己的窗口里，状态是 `paneOwn`）：Pane 开始投屏后（本机 8766 端口的 `/codec` 能读），Cowait 在 127.0.0.1 起一个带随机口令路径的小服务（只认自己的 Host、Origin 只能没有或同源），把 Pane 推流服务的 `/codec`、`/stream.bin` 和触控/按键接口转给一个页面，用 Chrome/Edge 的 `--app` 窗口（独立 profile `<数据目录>/phone-window`）打开：WebCodecs 解码、按物理像素高质量缩放，右键 = Home；Pane 自己的窗口最小化。页面出不来就退回 Pane 的窗口。窗口比例用 `/codec` 报告的屏幕尺寸（`viewer.shape()`）。**滚轮**（`WHEEL_JS` 的 `wheelDrag`，单独可测）：手指每 16 ms 最多走屏幕 1.2%、滚轮停 120 ms 后原地按住约 100 ms 再抬起；直接跳到位再抬起会被 iOS 当成快速一划（实测旧方式抬起后画面又滑了 1100 多像素，短视频直接翻到下一条）。**手机按键**（`viewer.press`）：Node 直接 POST 到 Pane 推流服务的 `/button`（`{name, state:'press'}`），多任务 = Home 连按两次、通知/控制中心 = 从屏幕最顶边左/右往下划（`/touch`）；**截图**（`viewer.shot`）：页面通过 `events`（SSE）收到请求，把当前帧按手机原分辨率画成 PNG POST 回 `shot`，存到“图片/Cowait”（没有图片文件夹就放数据目录）。
## 周五上线（`game/friday*.ts`、`ui/Friday.tsx`、`ui/Pixel.tsx`）

剧本是 `fridayScript.ts` 里的双语 DSL（`day`/`card`/`say`/`fx`/`opt`/`ending`，格式写在文件头注释），加载时由 `parseStory` 解析，出错报行号；`test/friday.test.ts` 检查 flag 有读必有写、`@card+N` 排的卡都标了 `later`、文案长度、平衡（蒙特卡洛：随机玩家约一半撑到周五，看洞察的玩家 >85%，1500×2 局里每个结局都出现过）。引擎是纯函数、带种子：一周 5 天、每班约 6 张卡（固定卡 + 到期的后果卡 + 加权抽卡 + 下午固定卡），每班结束 `DAILY_WORK` 进度 +1，任一指标归零立刻进对应结局。立绘是 28×28 像素（Codex image_gen 画；所有帧合在 `scripts/art/portraits.png` 一张图里，`python scripts/art/pixelate.py` 生成调色板数据 `fridayArt.ts`，别手改），用半块字符 `▀` 画（前景是上像素、背景是下像素），嘴型/眨眼是补丁坐标；没颜色（`NO_COLOR`、哑终端）就不画立绘。打字机用 `useRefState`（同坑 1），`cfg.motion=false` 时整行直接出来。界面：立绘在左、右边是这一拍说过的话（旧的变灰，放不下先丢最早的），选项在下面。立绘放哪由 `Friday.tsx` 的纯函数 `stageLayout` 决定，按顺序取第一个放得下的：完整立绘在左（≥ 54 列）→ 完整立绘在上、空一行再接对话（≥ 28 列；`cowait split` 默认 40% 在常见窗口下只有 40–50 列，2026-12-08 用户 45×30 的面板原来一个人都不画）→ 半尺寸小头像在左（14×7，≥ 36 列）→ 小头像在上；完整的最少 10 行、小的最少 5 行，从下往上裁（先裁肩膀），没颜色或实在放不下才不画。小头像是 `Pixel.tsx` 的 `miniFrame` 在运行时缩出来的：2×2 取权重最大的颜色，越少见的颜色权重越高（眼睛、嘴才不会被脸色盖掉），取样起点按基础图挑一次、所有帧共用（每帧各挑会抖）。指标条五格放不下（中文 43 列、英文 44 列）就改三格。歇会儿时每班都免费、洞察一直开着（选项显示 ▲▼）；`review` 时每天第一班免费（`fridayFree`），再上一班 2⚡，当天认真审过 3 个文件才开洞察。结算在 `meta.ts` 的 `settleFriday`。
## 游戏页

`Game.tsx` 是列表（周五上线排第一），`state.arcade` 记当前打开的游戏；`Dungeon.tsx`（原来的捉虫地牢，Esc 回列表，进度保留）、`Puzzle.tsx`（每日谜题按本地日期做种子，免费；练习不限次数）、`Sprint.tsx`（价钱都过 `price()`，歇会儿时免费；**进行中占住整个键盘**：`setTyping(true)`，所以 `q`/`?`/Tab 都是普通字符；回合在 ref 里，暂停或结束时才写回 state，避免每个键都整份存盘）。游戏引擎都是纯函数、带种子、可序列化（`game/engine.ts`、`game/stack.ts`、`game/sprint.ts`）。
## 启动外部程序

`src/exepath.ts` 在 `cli.ts`/`hook.ts` 最先 import，设 `NoDefaultCurrentDirectoryInExePath=1`（Windows 默认会先在当前目录找程序，别人仓库里的 `wt.exe`/`claude.bat` 会被执行）；Windows 自带工具用 `systemExe()` 全路径，`wt.exe` 用 `onPath()` 只在 PATH 的绝对目录里找，需要 shell 时用 `shellExe()`（全路径的 cmd.exe）。新加的 spawn 都要走这几个函数。AI 卡组的 `claude -p` 用 `--tools ""`、`--strict-mcp-config`、`--setting-sources user`、关掉 hooks 和自动记忆的 `--settings` 文件、`--no-session-persistence`，在 `mkdtemp` 建的私有临时目录里跑，跑完删掉。
## 其他

事件日志 2 MB 滚动（面板关着时 hook 自己在 8 MB 时换成 `events.1.jsonl`；状态里的 `logHead` 是第一行的哈希，记着 `offset` 属于哪个文件，换过文件就先把旧的读完再读新的）；状态文件写坏了从 `state.json.bak` 恢复（被杀毒软件等占着时先等最多 3 秒，不算损坏）；显示到终端的外来文字（改动、路径、标题、通知、模型写的抽认卡）都过 `events.ts` 的 `safeText`（终端转义变 `␛`，双向控制字符变 `⁇`）；macOS/Linux 上数据目录 0700、文件 0600；面板状态用户操作立即落盘、日志折叠的变化最多 3 秒一次；比现在早 15 秒以上的信号不提醒；面板单实例 `data/panel.lock`（过期的锁只有拿到 `panel.lock.takeover` 的那个面板能删，删之前再看一眼；活着的锁从不移动）；`cowait close` 往数据目录写 `panel.quit`（`{pid}`，持锁面板的 PID），面板每次轮询第一件事就是取走它、像按 `q` 一样退出（先存盘），PID 不对的请求直接丢掉（上一个面板没取走的）。命令最多等 8 秒，**请求被取走并且锁释放**才算关掉（锁只是不见了或过期了不算：面板正切到演示、或者卡住了）；真数据目录没有面板时再看 `<数据目录>/demo`（演示有自己的锁），演示里收到关闭请求整个进程退出，不回到真面板（`panelOnce` 返回 `closed`）；数据目录 `COWAIT_HOME` > 独立可执行文件 `~/.cowait` > clone `<root>/data` > npm `~/.cowait`。
## 界面布局

按 60 列窄分屏设计，测试里中英文各有一次 60×26 全界面溢出检查；预览脚本还查过 46 列。大段文字用 `Para`/`Labeled`（`text.ts` 的 `wrapText`）。

## 自动切换页面（`engine/predict.ts` 的 `chooseMode`，`ui/App.tsx` 的 tick）

自动切换（`a`）只在“该换了”的时刻选页面：一轮开始、审阅队列清空、面板刚打开。

歇会儿（`relax`）：`chooseMode` 一律给游戏页。一轮开始时只有停在审阅页才跳走，已经在游戏、学习、手机、我这几页就不动；新改动来了不切页。看改动是绕个道：在那一句结果上按 Enter 去看的，`App.tsx` 的 `cameFrom` 记着你从哪一页来，按 Esc、全部收起、或者下一轮开始都回那一页；用 Tab 走过来的回游戏页。换页时页面会卸载，想回来还在原处的东西放进 `places`（App 里的一个 Map，随面板活着，不写存档）：「周五上线」记着演到哪一句，按周的 `seed` 和场次核对，换了一周就不认。

`review` 的顺序：有待审的改动 → 审阅；还从没来过一轮也没有过卡片（新用户）→ 审阅；**没有会话在忙**（Claude 在等你，下一条消息该你写）→ 审阅；预计等得短 → 学习；能玩（有能量或今天还有免费的）→ 游戏，否则学习。面板第一次轮询（`firstTick`）补上关着时攒下的日志后也选一次：关着时 Claude 改了文件，打开就在审阅页；用户自己选的页面（关掉自动模式）不动。

## 在编辑器里打开（`editor.ts`，审阅页 `o`）

找编辑器的顺序：设置 `editor`（命令模板，`{file}`、`{line}`，没写 `{file}` 就把文件接在最后）> `$VISUAL`/`$EDITOR`（只认识 GUI 编辑器：VS Code 系 `-g file:line`、Zed/Sublime `file:line`、JetBrains 系 `--line N file`；vim 这类终端编辑器会占住面板，不用）> 所在的编辑器终端（`TERM_PROGRAM=vscode`，有 `CURSOR_TRACE_ID` 是 Cursor）> PATH 上找到的第一个。跳到哪一行：`Review.tsx` 的 `lineToOpen`，第一处新增的行，没有就第一处上下文或删除的行。Windows 上 `code` 是 `code.cmd`：`.cmd`/`.bat` 必须经全路径 `cmd.exe /d /s /c "<每个词加引号>"`（`windowsVerbatimArguments`），含 `"`、`%`、换行的词直接拒绝（cmd 里没有安全的转义）。启动是 detached、不等它退出，`spawn` 事件到了就算打开。测试里替换 `editor.command`/`editor.open`。

## 关键数字

- 经济（⚡ 的价钱只在 `review` 时收、界面上才显示）：认真审过 +1⚡，针对文件留言 +2⚡，刷卡 +1⚡，今日任务 +2⚡，成就 +3⚡，每日首次打开 +5⚡，通关 / 撑到周五 +5⚡（加班模式 ×2），新结局 +3⚡。地牢 3⚡、速打 1⚡、练习谜题 1⚡、当天第二班起 2⚡；每日谜题和每天第一班免费。干活的一轮 +3💰，测试通过再 +10💰。
- XP：审过 10、标出问题 15、留言 5、刷卡 3、每日谜题 20 + 每星 5、练习 8、速打 10、地牢每层 5、通关 50、整轮看完 10、任务 20、上完一班 15、撑到周五 50。升级所需 `100 + 40 × (等级 - 1)`。称号：实习生 1 / 初级 3 / 工程师 6 / 高级 10 / 资深 15 / 首席 20 / 传奇 30。成就 24 个。
- 周五上线：指标 0–10、开局各 5，四个指标质量/进度/士气/信任；10 个结局（4 个归零坏结局 + 6 个周五结局，按剧本里的顺序取第一个满足的）。平衡（各 3000 周）：随机玩家撑到周五约 47%，看洞察的玩家约 98%。
- 手机窗口：距屏幕顶 44、边距 8（都乘 DPI 缩放）；宽高比 Pane 0.62、scrcpy 0.48、iPhone 镜像 0.46；等新窗口最多 25 秒，每 400 ms 看一次。
- 扫一眼：`min(4000, 600 + 80 × 改动行数)` ms 的**显示时长**（一行每 100 个字符算一行：Markdown 的一段就是一行）；刷卡最短 1500 ms。
- 日志里每次改动最多记 800 行、每段文字 24,000 字，多出来的只记行数（`clip`）。原来是 240 行、4000 字，批量替换和格式化很容易超过。
- 超过 400 字符的行只记改了的那一段，两边各留 100 字符；一行里改动超过 4000 字符的截断并记 `long`（三个项目的历史里 235 行改过的长行，没有一行超过）。一次改动里长行合计最多多占 64 KB，再多的每行只记 400。没改的长行只记开头 200 字符。
- 卡片：每卡最多 20 处、队列上限 150 张、24 小时归档。轮次元数据留 60 个，每日统计留 120 天。
- 栈机谜题：难度 1/2/3 = 4/5/6 个按钮、标准步数 3–4/4–5/5–7；周一二难度 1、周三四 2、周五到周日 3；编号从 2026-11-01 = #1 开始。用了提示最多两星。
- 代码速打：5 行；两次按键间隔最多算 3 秒；准确率 ≥ 90% 且 ≤ 250 WPM 才算纪录。
- 游戏平衡（贪心机器人）：裸装通关约 44%，满装备约 94%。加班模式：敌人血量 ×1.3、攻击 +2。
