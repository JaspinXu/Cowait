# 宣传片

一条片子两种语言：`docs/media/film-en.mp4`（46 秒）和 `film-zh.mp4`（43 秒），1920×1080，30 fps，各自的旁白、字幕和面板语言。
官网的「四十多秒，看一遍」一节按页面语言放其中一个，封面是 `film-poster-en.jpg` / `film-poster-zh.jpg`。

讲的是默认用法（歇会儿）：派个活就开始等 → 拿起手机，二十分钟后抬头，它十九分钟前就干完了 → 把休息放到它旁边，面板问一句「歇会儿，还是顺便看改动」→
它开工，游戏就来了（周五上线、捉虫地牢、每日谜题）→ 铃响一声，一句话说清结果 → 想看按 Enter，没人让它改的那处按 x 撤掉 → 不想看就接着玩 → 片尾的试玩命令。
2026-12 那条 76 秒的讲的是「顺便看改动」，还有一版没发过的竖屏中文，都在 git 历史里。

## 怎么做的

- **面板画面是真的。** `capture.tsx` 用 `src/ui/App` 在假终端里（`test/render.js` 的 `renderSized`）跑一次完整的休息，录下每一帧的 ANSI 和停留时长；`capture.mjs` 把它打包运行，
  转成和 `scripts/media/record.mjs` 一样的单元格 HTML，相同的行只存一次，写进 `film/panel.json`（英文）和 `film/panel.zh.json`。录成四段：开头、地牢、谜题、一分钟后的结尾，
  顶栏的计时在片子里才是连着走的。每日谜题天天换，脚本用游戏自己的求解器算出当天的解再按。
- 左边的 Claude Code 窗口是照着它的样子重画的（不是截图），手机也是画的。两边的数字要对得上：左边写的用时、每个文件加减几行，和面板录出来的一样。
- **画面跟着旁白走。** `voice/lines.json` 是字幕，`voice/times.py` 听录音、量出每个字什么时候说，写进 `film/voice.<语言>.js`；`film.js` 里的时刻都从它算
  （`said("c6", "pressx")` 就是说到 “press X” 的那一刻），所以两种语言共用一份代码，换一句录音也不用手调。
- 画面是一个网页（`film/index.html` + `film.js`）：`window.__render(t)` 按时间直接画出任意一帧，不依赖上一帧，所以可以多进程并行截图。`render.mjs` 用本机 Chrome 逐帧截图，`mix.py` 混音，ffmpeg 编码。
- 镜头推近面板时，顶边始终留在画面里（`p(z)`）：状态行和页签被裁掉过，看着像穿帮。
- 旁白：即梦的 seedtts（英文，“Good Guy”）和 seed_audio 1.5（中文，参考音色），合成后剪掉吸气、收紧停顿。中文稿里 Claude 写成 “Clawd” 才念得对。英文不要剪词尾：轻声的 t、k 会被当成静音剪掉。
- 配乐 `music/chill-lofi-melody.mp3` 是 holizna 的「Chill Lofi Melody Loop 95 BPM」（Freesound 629147，CC0），音效是 Kenney 的 Interface Sounds（CC0），所以都进了仓库；铃声和键盘声是 `mix.py` 合成的。整片 -14 LUFS。

## 重渲

需要 Node、Python（numpy、scipy）、ffmpeg 和本机 Chrome；playwright-core 取 npx 缓存里最新的一版（没有就先 `npx playwright-core --version`）。中文字用本机的 MiSans 或思源黑体。

```bash
node promo/capture.mjs && node promo/capture.mjs --lang zh                 # 面板画面（界面改了才需要，各约 50 秒）
python promo/voice/times.py                                                # 旁白的时间（换了录音才需要，要 faster-whisper）
node promo/render.mjs --out <帧目录> --at 12.5,40                          # 看某几秒
node promo/render.mjs --out <帧目录> --mp4 <母版.mp4>                      # 英文整片，约一分钟；中文加 --lang zh
ffmpeg -i <母版.mp4> -c:v libx264 -preset slow -crf 25 -pix_fmt yuv420p -color_range tv -c:a aac -b:a 128k -movflags +faststart docs/media/film-en.mp4
```

改了功能、数字或文案，旁白、`film.js` 里的画面和 `voice/lines.json` 要一起改。
