# 宣传片

76 秒，1920×1080，30 fps，英文旁白。成片在 `docs/media/`：`film-en.mp4`、烧了中文字幕的 `film-zh.mp4`、
官网用的封面 `film-poster.jpg` 和 README 用的两张封面 `film-en.jpg` / `film-zh.jpg`；官网的「76 秒看懂 Cowait」一节
按页面语言放其中一个。字幕文件在 `subtitles/`（中英各一份 SRT）。

讲的顺序：用 Claude Code 一半时间在等、代码没人看就过去了 → 片名 → `/cowait` 打开分屏 → 每一轮改了什么、
写一句话 Claude 下一步就看到、`Y` 整轮通过 → 扫一眼不算（0.2 秒和 1.9 秒的对比）→ 周五上线、每日谜题、代码速打、
抽认卡 → 连续天数和今日任务 → 片尾的安装命令。每句话都对得上 README 里写的功能和数字。

## 怎么做的

- **面板画面是真的。** `capture.tsx` 用 `src/ui/App` 在假终端里（`test/render.js` 的 `renderSized`）跑脚本化的几轮
  Claude，录下每一帧的 ANSI 和停留时长；`capture.mjs` 把它打包运行，转成和 `scripts/media/record.mjs` 一样的
  单元格 HTML，相同的行只存一次，写进 `film/panel.json`。界面改了就重录：`node promo/capture.mjs`。
- 左边的 Claude Code 窗口是照着它的样子重画的（不是截图）。
- 画面是一个网页（`film/index.html` + `film.js`）：`window.__render(t)` 按时间直接画出任意一帧，不依赖上一帧，
  所以可以多进程并行截图。`render.mjs` 用本机 Chrome（playwright-core）逐帧截图，`mix.py` 混音，ffmpeg 编码。
- 剪辑点都落在音乐的小节线上（135 BPM，一小节 1.77792 秒）。
- 旁白：Kokoro-82M 的 af_heart 音色，`voice/tts.py voice/lines.json voice/` 生成，并用 faster-whisper 听写核对。
  台词里写成 "Co-wait" 是为了读对，字幕写 Cowait。人声统一到 -11.5 dB RMS，说话时音乐压低 9 dB，
  按键、提示音是合成的，整片响度 -14 LUFS。

## 重渲

音乐不进仓库：从 Pixabay 下载「Funky Friday Night」（melodyayresgriffiths，
<https://pixabay.com/music/video-games-funky-friday-night-chiptune-upbeat-electronic-synth-90s-happy-160030/>，
Pixabay Content License），存成 `promo/music/funky-friday-night.mp3`。需要 Node、Python（numpy、scipy）、ffmpeg 和
本机 Chrome；playwright-core 取 npx 缓存里最新的一版（没有就先 `npx playwright-core --version`）。

```bash
node promo/capture.mjs                                       # 面板画面 → promo/film/panel.json（界面改了才需要）
node promo/render.mjs --out <帧目录> --every 15 --audit      # 每 0.5 秒一帧，检查文字有没有出安全区
node promo/render.mjs --out <帧目录> --mp4 <母版.mp4>        # 整片 + 混音（约 1 分钟）
```

网页版（小于 10 MB）和烧中文字幕的版本：

```bash
ffmpeg -i <母版.mp4> -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart docs/media/film-en.mp4
# 中文版：字幕放成一行，贴着画面下沿
ffmpeg -i <母版.mp4> -vf "subtitles=<单行中文.srt>:force_style='FontName=Microsoft YaHei,FontSize=10,Bold=1,BorderStyle=3,Outline=2.5,Shadow=0,MarginV=4,OutlineColour=&H60201810,BackColour=&H60201810'" \
  -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart docs/media/film-zh.mp4
```

改了功能、数字或文案，旁白、`film.js` 里的画面和 `subtitles/` 要一起改。
