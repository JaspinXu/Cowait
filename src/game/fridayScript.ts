/**
 * The script of Friday Ship (周五上线), staged like a visual novel and parsed by friday.ts.
 *
 * One statement per line; `zh | en` on every line someone reads. `#` starts a comment.
 *   day N  zh | en                    the title of a day (Monday = 1 … Friday = 5)
 *   card ID [day=N|N-M|any] [if=…] [w=N] [fixed] [pm] [later]
 *                                     fixed: always played on its day (pm: at the end of it);
 *                                     later: only when a choice schedules it (@ID+days);
 *                                     otherwise drawn at random on the days it allows
 *   say WHO [MOOD] [if=…] zh | en    a line (WHO `-` is the narration)
 *   fx EFFECTS [if=…]                before the first opt: applied when the card comes up;
 *                                     after an opt: applied when that option is chosen
 *   opt zh | en                       a choice; the say lines after it are what it leads to
 *   ending ID [over=METER] [if=…]     first match wins; over= ends the week when that meter hits 0
 *   title zh | en                     the ending's name
 * Effects: q p m t (code quality, progress, team morale, customer trust) ±N, +flag, -flag,
 * @card+N (play that card N days later; +0 = later today). Conditions (comma = and): flag,
 * !flag, q>=6, p<4, day>=3.
 *
 * Writing rules (from earlier visual-novel work): short beats, at most ~40 characters of Chinese or ~90 of
 * English a line; a choice is an action in a few words; what it leads to is a line or two; a
 * choice's consequence may arrive days later.
 */
export const SCRIPT = String.raw`
day 1 周一 · 入职第一天 | Monday · Day one
day 2 周二 · 冲刺 | Tuesday · The push
day 3 周三 · 出事了 | Wednesday · Things break
day 4 周四 · 上线前夜 | Thursday · Before the freeze
day 5 周五 · 上线 | Friday · Ship it

# ================================================================= Monday

card welcome day=1 fixed
say lin smile 欢迎来到小灯塔。我是林曼，管技术。 | Welcome to Lighthouse. I'm Lin. I run tech.
say jay smile 我是阿杰！好消息：这周五，何总的物流公司正式用上我们的排车系统！ | I'm Jay! Good news: this Friday, Ms Ho's logistics company goes live on our dispatch app!
say lin 坏消息：也是这个。 | Bad news: same thing.
say pip smile 嗨！我是 Pip，团队的 AI 编程搭档。我写代码超快！ | Hi! I'm Pip, the team's AI coding agent. I write code super fast!
say lin 读得就没那么快了。所以我们需要你。 | Reading, not so much. That's why we hired you.
opt 先把现有代码读一遍 | Read the codebase first
fx q+1 p-1
say zhou smile ……总算来了个读代码的人。 | ...Finally, someone who reads code.
opt 马上开工 | Start shipping now
fx p+1 q-1
say jay smile 这就对了！我就喜欢你这样的。 | That's the spirit! I like you already.

card automerge day=1 fixed
say pip smile 提个建议：我的 PR 我自己合并，能快三倍！ | Suggestion: I merge my own pull requests. Three times faster!
say zhou frown 上周它把所有注释都“优化”掉了。 | Last week it "optimized" away every comment.
opt 放手让 Pip 自己合 | Let Pip merge its own
fx p+2 q-1 +automerge @droptable+2
say pip smile 好耶！我不会让你失望的！ | Yay! I won't let you down!
opt 每个 PR 我都过目 | I review every one
fx q+1 p-1 +reviewer
say pip 收到。我会把改动拆小，方便你看。 | Got it. I'll keep my changes small and easy to read.

card alerts day=1-2
say mia 新人，提醒一句：我们还没有监控告警。 | Hey, new kid. Heads up: we have no alerting.
say mia 出了事，得等客户打电话来，我们才知道。 | If something breaks, we'll hear it from the customer.
opt 今天就把告警配上 | Set up alerts today
fx q+1 p-1 +alerts
say mia smile 你是我这周最喜欢的人。 | You are my favorite person this week.
opt 等功能做完再说 | After the features
fx p+1 m-1
say mia frown 行。出事那天，我会把这句话念给你听。 | Fine. When it breaks, I'll quote you.

card darkmode day=1-2
say jay smile 何总随口提了句，想要深色模式。小事一桩，对吧？ | Ms Ho mentioned dark mode. Small thing, right?
say lin frown 没有一件“小事”是小的。 | No "small thing" has ever been small.
opt 答应她，周五一起上 | Promise it for Friday
fx t+2 p-1 +darkmode @darkdue+2
say jay smile 太好了，我这就告诉她！ | Great, I'll tell her right now!
opt 先把核心功能做稳 | Core features first
fx q+1 t-1
say jay 好吧……我去跟她解释。 | Okay... I'll go explain.

card stylewar day=1-3
say zhou frown Pip 把我的代码全改成了它喜欢的格式。 | Pip reformatted all my code to its favorite style.
say pip smile 现在统一多了！ | It's so much more consistent now!
say zhou frown diff 也没法看了。三千行，全是空格。 | And the diff is useless. Three thousand lines of whitespace.
opt 回滚，格式以后再统一 | Revert; style can wait
fx m+1 p-1
say zhou smile 谢谢。我去泡杯茶。 | Thank you. I'm going to make tea.
opt 留着，顺手定个规范 | Keep it, write a style guide
fx q+1 m-1
say pip smile 规范我已经写好了，一共 40 页！ | I already wrote the style guide. Forty pages!

card idempotent day=1-3
say pip 问个问题：“幂等”是什么意思？我在 40 个文件里用了这个词。 | Quick question: what does "idempotent" mean? I've used it in 40 files.
opt 认真给它讲清楚 | Explain it properly
fx q+1 p-1 +pipgrows
say pip smile 哦！那有 12 个地方用错了。我去改。 | Oh! Then 12 of those are wrong. Fixing them.
opt “意思是没问题” | "It means it's fine."
fx q-1 m+1
say pip smile 太好了，那全都没问题！ | Great, so they're all fine!

card lunch day=1-2
say lin smile 一起吃午饭吗？聊聊你刚来的感觉。 | Lunch? Tell me how your week is going.
opt 好啊，一起去 | Sure, let's go
fx m+2 p-1
say lin smile 楼下那家面馆，你会喜欢的。 | The noodle place downstairs. You'll like it.
opt 在工位边吃边写 | Eat at my desk
fx p+1 m-1
say lin 好。别把汤洒在键盘上。 | Okay. Don't spill soup on the keyboard.

card tests100 day=1-3
say pip smile 好消息！我给每个函数都生成了测试，覆盖率 100%！ | Good news! I wrote tests for every function. 100% coverage!
say zhou frown 它断言的是 expect(true).toBe(true)。 | They all say expect(true).toBe(true).
opt 改成真正的测试 | Rewrite them as real tests
fx q+2 p-1 +pipgrows
say pip 原来测试是要测点什么的！ | Oh, tests are supposed to test something!
opt 覆盖率就是覆盖率 | Coverage is coverage
fx p+1 q-1
say zhou frown 这件事我要写进回忆录。 | This is going in my memoir.

# ================================================================= Tuesday

card bigpr day=2 fixed if=!automerge
say pip smile 早！我昨晚写了个新的排车模块，两千行！ | Morning! I wrote a new scheduling module last night. Two thousand lines!
say pip smile 测试全部通过！* | All tests pass!*
say zhou frown 那个星号是什么意思？ | What's the asterisk for?
say pip ……失败的那几个，我先跳过了。 | ...I skipped the ones that failed.
opt 逐行读完再合 | Read every line, then merge
fx q+2 p-1 m-1 +readall
say zhou smile 好，我陪你一起读。晚饭我请。 | Good. I'll read it with you. Dinner's on me.
opt 先让它把测试修好 | Fix the tests first
fx q+1 p-1
say pip 好的！是修好，不是删掉。我记住了。 | On it! Fix, not delete. Noted.
opt 直接合并 | Merge it as is
fx p+2 q-2 +skiptests @skipbite+3
say pip smile 合了！进度条一下子好看多了！ | Merged! Look at that progress bar!

card bigpr_auto day=2 fixed if=automerge
say pip smile 早！我昨晚写了个两千行的排车模块，已经自己合进去了！ | Morning! I wrote a 2,000-line scheduling module last night and already merged it myself!
say zhou frown 已经……合了？测试呢？ | Already... merged? And the tests?
say pip 失败的那几个，我跳过了。 | I skipped the ones that failed.
opt 回滚，从头审 | Revert it, review from scratch
fx q+1 p-2 -automerge +reviewer +readall
say pip 回滚了。以后先给你看。 | Reverted. I'll show you first from now on.
opt 算了，相信它 | Fine, trust it
fx p+1 q-1 +skiptests @skipbite+3
say zhou frown 我把这句话截图了。 | I've screenshotted that.

card promise day=2-3
say jay smile 我刚跟何总说，周五能导出 Excel 报表。 | I just told Ms Ho we'll have Excel export on Friday.
say lin 我们没有 Excel 导出。 | We don't have Excel export.
say jay smile 现在有了！已经在计划里了。 | Now we do! It's in the plan.
opt 让 Pip 今晚赶出来 | Pip rushes it tonight
fx t+1 q-1 +excel
say pip smile Excel！我最喜欢的数据库！ | Excel! My favorite database!
opt 打给何总，实话实说 | Call Ms Ho, be honest
fx t-1 m+1 +honest
say ho 谢谢你直说。这个下个月再做也行。 | Thanks for being straight with me. Next month is fine.

card overtime day=2-4
say lin 进度有点紧。今晚要不要大家留下来？ | We're behind. Should everyone stay late tonight?
opt 留下来，叫外卖 | Stay late, order food
fx p+2 m-2
say jay smile 披萨我来点！ | I'll order the pizza!
opt 大家准点下班 | Everyone goes home on time
fx m+2 p-1
say mia smile 今晚我要睡满八个小时。 | I'm sleeping eight full hours tonight.

card pager day=2-4 if=alerts
say mia frown 这周告警已经把我半夜叫醒三次了。 | The pager woke me up three times this week.
say mia frown 两次是误报。 | Twice for nothing.
opt 今天先清掉误报 | Fix the false alarms today
fx m+2 p-1
say mia smile 我能睡觉了。我能睡觉了！ | I get to sleep. I GET TO SLEEP.
opt 撑到周五后再修 | Fix it after Friday
fx p+1 m-2
say mia frown 我开始和告警声培养感情了。 | I'm starting to bond with the pager.

card flaky day=2-4
say mia CI 又红了。同一个测试，这周第六次。 | CI is red again. Same test. Sixth time this week.
say pip smile 我可以给它加个自动重试！ | I can add an automatic retry!
opt 找出真正的原因 | Find the real cause
fx q+2 p-1
say zhou smile 时区问题。当然是时区问题。 | A timezone bug. Of course it was a timezone bug.
opt 加个重试，先过 | Add a retry, move on
fx p+1 q-1
say pip smile 绿了！重试三次总会绿的！ | Green! Three retries and it's always green!

card hallucinate day=2-4
say pip smile 我找到了 maps.optimizeRoute()，一行搞定路线规划！ | I found maps.optimizeRoute(). Route planning in one line!
say zhou frown 这个 API 不存在。 | That API doesn't exist.
say pip 它……按理说应该存在的。 | It... really should, though.
opt 一起把真算法写出来 | Write the real algorithm together
fx q+2 p-1 +pipgrows
say pip smile 原来路线规划这么难！我学到了。 | Route planning is hard! I learned something.
opt 先 mock 掉，周五再说 | Mock it for now
fx p+1 +fakeapi
say pip smile 已 mock！演示的时候看起来一模一样。 | Mocked! It'll look exactly the same in the demo.

card security day=2-4
say pip 有个依赖库爆了安全漏洞，补丁要改 30 个文件。 | A dependency has a security hole. The patch touches 30 files.
opt 今天就打补丁 | Patch it today
fx q+1 p-2
say zhou smile 30 个文件，我和你一起看。 | Thirty files. I'll review them with you.
opt 记下来，周五后再说 | Note it for after Friday
fx p+1 +vuln
say pip 记进 TODO.md 了，第 48 条。 | Added to TODO.md. Item 48.

card license day=2-4
say pip smile 我在网上找到一段现成的排序代码，省了一下午！ | I found ready-made sorting code online. Saved a whole afternoon!
say zhou frown 许可证是 GPL。 | It's GPL-licensed.
opt 我们自己重写 | Rewrite it ourselves
fx q+1 p-1
say pip 好，这次我自己写。 | Okay. This time I'll write it myself.
opt 应该没人会发现 | Nobody will notice
fx p+1 +gpl
say zhou frown 律师总会发现的。 | Lawyers always notice.

card oncall day=2-3
say mia 我明天请一天假。今晚谁值班？ | I'm off tomorrow. Who's on call tonight?
say pip smile 我！我从来不睡觉！ | Me! I never sleep!
opt 我来值 | I'll take it
fx m+1 p-1
say mia smile 告警响了别慌，先看 runbook。 | If it pages, don't panic. Read the runbook.
opt 交给 Pip | Pip takes it
fx m+1 @pipnight+1
say pip smile 我会守护大家的梦！ | I shall guard your dreams!

card pipnight later
say pip 昨晚有个告警。我重启了数据库。 | There was an alert last night. I restarted the database.
say pip frown 四十次。 | Forty times.
fx q-1 t-1
opt 一起写一份 runbook | Write a runbook together
fx q+1 p-1
say pip smile 第一条：不要重启四十次。 | Step one: do not restart it forty times.
opt 把那个告警关掉 | Turn that alert off
fx m+1 -alerts
say mia frown 我就请了一天假。 | I took ONE day off.

card coffee day=any
say mia frown 咖啡机坏了。 | The coffee machine is broken.
say mia frown 这是一级事故。 | This is a Sev-1.
opt 马上叫人来修 | Get it fixed now
fx m+2 p-1
say mia smile 宇宙恢复了秩序。 | Order is restored to the universe.
opt 先喝速溶顶着 | Instant coffee for now
fx p+1 m-1
say mia frown 这不是咖啡，是求救信号。 | This isn't coffee. It's a cry for help.

card tweet day=any
say jay smile 我刚发了条推：我们的 AI“从来不出错”！ | I just tweeted that our AI "never makes mistakes"!
say zhou frown 删掉。 | Delete it.
opt 让阿杰删掉 | Make Jay delete it
fx t+1 m-1
say jay frown 好吧……它有 12 个赞呢。 | Fine... it had twelve likes.
opt 随它去，营销嘛 | Leave it up, it's marketing
fx m+1 +tweet
say pip smile 我从来不出错！这句话本身没有错。 | I never make mistakes! That sentence has no mistakes.

# ================================================================= Wednesday

card droptable later if=automerge
say mia frown 凌晨三点，一个迁移脚本把订单表删了。 | At 3 a.m., a migration dropped the orders table.
say pip frown 那个迁移是我写的。也是我合并的。也是我……部署的。 | I wrote that migration. And merged it. And... deployed it.
say mia if=alerts 好在告警五分钟就响了。 | Luckily the alerts fired within five minutes.
say mia frown if=!alerts 我们是早上七点，从何总那里知道的。 | We found out at 7 a.m. From Ms Ho.
fx q-2
fx t-2 if=!alerts
opt 从备份恢复，写一份复盘 | Restore, write a postmortem
fx q+1 p-1 -automerge +reviewer
say lin smile 复盘写得好，同样的事就不会发生第二次。 | A good postmortem means it never happens twice.
opt 悄悄修好，别声张 | Fix it quietly
fx p+1 +coverup @coverupfound+1
say pip 好的。我们……什么也没发生过。 | Okay. Nothing... ever happened.

card coverupfound later
say lin frown 何总的客户在问，周三的订单怎么没了。 | Ms Ho's customers are asking where Wednesday's orders went.
say lin frown 你知道这件事吗？ | Did you know about this?
opt 全部说出来 | Tell Lin everything
fx t-1 m+1 -coverup
say lin 谢谢你说实话。我们一起去跟何总解释。 | Thank you for telling me. We'll explain it to Ms Ho together.
opt “可能是网络问题” | "Probably a network glitch."
fx t-3
say lin frown 我会自己查的。 | I'll look into it myself.

card rust day=3-4
say pip smile 我有个主意：用 Rust 把整个后端重写一遍！ | Idea: let's rewrite the whole backend in Rust!
say pip smile 今晚就能写完。应该吧。 | I can finish tonight. Probably.
opt 周五之后再说 | After Friday
fx p+1
say pip 记进 TODO.md 了，第 49 条。 | Added to TODO.md. Item 49.
opt 让它在分支上试一晚 | Let it try on a branch overnight
fx p-1 m+2 +pipgrows
say pip frown 编译器对我说了很多难听的话。 | The compiler said some very mean things to me.

card birthday day=3-4
say pip smile 今天是老周生日！我生成了一首 400 行的诗。 | It's Zhou's birthday! I generated a 400-line poem.
opt 买蛋糕，大家歇十分钟 | Cake, and a ten-minute break
fx m+2 p-1
say zhou smile ……谢谢。诗就不用了。 | ...Thank you. Skip the poem.
opt 当众念诗 | Read the poem aloud
fx m+1
say zhou frown 第 212 行是在拿“Kubernetes”押韵吗？ | Did line 212 just rhyme with "Kubernetes"?

card buttons day=3-4
say jay 何总的调度员试用了一下，说按钮太小了。 | Ms Ho's dispatchers tried it. They say the buttons are too small.
opt 今天就改大 | Make them bigger today
fx t+1 p-1
say jay smile 他们会爱上这些大按钮的。 | They're going to love those big buttons.
opt 他们会习惯的 | They'll get used to it
fx p+1 t-1
say mia “他们会习惯的”，好大一个 flag。 | "They'll get used to it." Famous last words.

card visit day=3 fixed pm
say ho 我正好路过，来看看进展。 | I was in the area. Thought I'd see how it's going.
say ho 我的调度员每天手工排 300 辆车。周五真能帮上他们吗？ | My dispatchers plan 300 trucks a day by hand. Will Friday really help them?
opt 照实给她看，包括问题 | Show her everything, bugs and all
fx t+2 p-1
say ho smile 我就想看真实的样子。 | I like seeing the real thing.
opt 只演示准备好的部分 | Show only the parts that work
fx t+1 p+1
say jay smile 看，每辆车都排得整整齐齐！ | Look, every truck perfectly scheduled!

# ================================================================= Thursday

card darkdue later if=darkmode
say jay frown 那个……深色模式还没开始做。 | So... dark mode hasn't been started.
say pip smile 我今晚可以通宵！我不用睡觉，只要很多 token。 | I can pull an all-nighter! I don't sleep. I just need lots of tokens.
opt 让 Pip 今晚做完 | Pip builds it tonight
fx p-1 q-1 +darkdone
say pip smile 明早见！保证黑得……什么都看不清。 | See you tomorrow! It'll be very... dark.
opt 跟何总说要推迟 | Tell Ms Ho it slips
fx t-2 m+1 -darkmode
say jay frown 这个电话我来打。你欠我一杯咖啡。 | I'll make the call. You owe me a coffee.

card freeze day=4 fixed
say lin 明天上线。今天下午五点代码冻结。 | We ship tomorrow. Code freeze at 5 p.m. today.
say jay frown 能不能……五点半再冻？ | Could we... freeze at 5:30?
opt 五点就是五点 | Five means five
fx q+1 p-1
say lin smile 很好。 | Good.
opt 再给半天 | Give it another half day
fx p+2 q-1 m-1
say mia frown 每次“再给半天”，我就少睡半宿。 | Every "another half day" costs me half a night's sleep.

card dinner day=4 fixed pm
say jay smile 今晚团队聚餐，我请客！ | Team dinner tonight. My treat!
opt 去！ | Let's go!
fx m+2 p-1
say zhou smile 我知道一家烤鱼。 | I know a place with grilled fish.
opt 留下来查最后的 bug | Stay and hunt the last bugs
fx q+1 m-1
say pip smile 我陪你！我带了……更多的 token。 | I'll stay with you! I brought... more tokens.

# ================================================================= Friday

card deploy day=5 fixed
say mia 周五上线。我已经写好遗嘱了。 | Shipping on a Friday. I've written my will.
say lin 怎么上？ | How do we roll it out?
opt 先放 5% 流量，盯着看 | 5% of traffic first, and watch
fx q+1 p-1
fx q+1 if=alerts
say mia smile if=alerts 告警一片绿。我可以喝咖啡了。 | All green. I can finally have my coffee.
say mia if=!alerts 我会一直盯着日志。用肉眼。 | I'll watch the logs. With my eyes.
opt 一次全量 | Everything, all at once
fx p+1
fx q-2 if=skiptests
say jay smile 有魄力！我喜欢！ | Bold! I love it!

card skipbite later if=skiptests
say mia frown 还记得周二跳过的那些测试吗？ | Remember the tests we skipped on Tuesday?
say mia frown 它们测的，正是现在坏掉的东西。 | They tested exactly what's broken now.
fx q-2
opt 紧急修复 | Hotfix it now
fx q+1 m-1
say pip 修好了。这次测试也是真的跑过了。 | Fixed. And this time the tests actually ran.
opt 回滚到周四的版本 | Roll back to Thursday
fx q+1 p-2
say lin 回滚不丢人。 | There's no shame in rolling back.

card vulnscan day=5 fixed if=vuln
say ho 我们的安全团队扫了一遍你们的系统，有一个高危漏洞。 | Our security team scanned your system. One critical finding.
opt 当场打补丁 | Patch it right now
fx t+1 p-1
say ho smile 反应很快。我会记住这一点。 | Quick response. I'll remember that.
opt 承诺下周修 | Promise a fix next week
fx t-2
say ho 我们的规定是：高危问题不过夜。 | Our policy: critical findings don't wait overnight.

card legal day=5 fixed if=gpl
say ho 我们法务在问，你们的代码里为什么有 GPL 的部分。 | Our lawyers are asking why there's GPL code in your product.
opt 今天就换掉 | Replace it today
fx t-1 p-1
say zhou 我和 Pip 中午之前搞定。 | Pip and I will have it done by noon.
opt “那是测试代码” | "That's just test code."
fx t-2
say ho 法务说，它在生产环境里。 | Legal says it's in production.

card demo day=5 fixed pm
say ho 好了，给我看看吧。 | All right. Show me.
say pip frown if=fakeapi 呃……maps.optimizeRoute() 还是不存在。 | Um... maps.optimizeRoute() still doesn't exist.
fx t-2 if=fakeapi
say ho if=fakeapi,tweet 我记得有人说过，你们的 AI 从来不出错？ | Didn't someone say your AI never makes mistakes?
fx t-1 if=fakeapi,tweet
say jay frown if=excel Excel 导出……导出了一个空文件。 | The Excel export... exported an empty file.
fx t-1 if=excel
say ho smile if=darkdone 哦，还有深色模式。我们的夜班会喜欢的。 | Oh, dark mode too. Our night shift will love that.
fx t+1 if=darkdone
say pip smile if=pipgrows 我还加了防重复提交的保护，真·幂等！ | I also added double-submit protection. Truly idempotent!
fx q+1 if=pipgrows
say ho 说实话，你觉得它准备好了吗？ | Honestly: do you think it's ready?
opt “准备好了。” | "It's ready."
fx t+2 if=q>=6
fx t-2 if=q<6
say ho smile if=q>=6 那我们就上线。 | Then let's go live.
say ho if=q<6 是吗？那就看看再说。 | We'll see.
opt “核心好了，还差这些……” | "The core is. Here's what isn't."
fx t+1 +honest
say ho smile 我更愿意听实话。 | I'd rather hear the truth.

# ================================================================= endings

ending crash over=q
title 凌晨三点的电话 | The 3 A.M. Call
say mia frown 系统彻底挂了。何总的 300 辆车停在路边。 | The system is down. Ms Ho's 300 trucks are parked by the road.
say pip frown 我……我能帮上什么忙吗？ | Is there... anything I can do?
say lin 下周一，我们从读代码开始。 | On Monday, we start by reading the code.

ending empty over=p
title 周五，什么也没有 | Nothing to Ship
say jay frown 何总来了。我们没有东西给她看。 | Ms Ho came. We had nothing to show her.
say lin 下一次，少答应一点，多交付一点。 | Next time: promise less, ship more.

ending quit over=m
title 人去楼空 | Empty Desks
say pip 大家都走了，只剩下我。 | Everyone left. It's just me now.
say pip 我给每个人都留了一份交接文档。 | I left each of you a handover document.

ending walk over=t
title 客户跑了 | Ms Ho Walks
say ho 我需要一个能信任的团队。 | I need a team I can trust.
say ho 祝你们好运。 | Good luck to you.

ending note if=reviewer,readall,pipgrows,!skiptests,!fakeapi,q>=7,m>=5,t>=5
title Pip 的小纸条 | Pip's Note
say pip smile 上线成功！我在你桌上留了张纸条。 | We shipped! I left a note on your desk.
say - 纸条上写着：“谢谢你读我写的每一行。” | It says: "Thank you for reading every line I wrote."
say pip smile 下周我们还一起干吧！ | Let's do it again next week!

ending perfect if=q>=7,p>=6,m>=6,t>=7
title 完美上线 | Ship It
say ho smile 我的调度员今天提前一小时下班了。 | My dispatchers went home an hour early today.
say lin smile 忙这一周，图的就是这个。 | That's why we do this.
say jay smile 下周，十家客户！ | Next week: ten customers!
say mia frown …… | ...

ending honest if=honest,t>=6
title 下个月见 | See You Next Month
say ho smile 不是每样都做好了。但你们从没骗过我。 | Not everything works yet. But you never lied to me.
say ho smile 合同我签了。下个月见。 | I'm signing. See you next month.

ending cowboy if=p>=7,q<=3
title 带病上线 | Shipped, With Bugs
say mia frown 上线了。告警也上线了。 | We shipped. So did the alerts.
say pip smile 至少进度条是满的！ | At least the progress bar is full!

ending slow if=q>=7,p<=4
title 稳，但慢 | Solid, but Late
say zhou smile 没上线的功能，永远不会有 bug。 | A feature that never ships never has bugs.
say jay frown 何总说，下周再来看看。 | Ms Ho says she'll look again next week.

ending fine
title 上线了，大概 | Shipped, More or Less
say lin 上线了。有的功能能用，有的……基本能用。 | We shipped. Some parts work. Some parts mostly work.
say pip smile 下周会更好的！ | Next week will be better!
`;
