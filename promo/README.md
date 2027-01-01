# 宣传片

76 秒，1920×1080，30 fps，英文旁白（另有中文配音的竖屏版，见最后一节）。成片在 `docs/media/`：`film-en.mp4`、烧了中文字幕的 `film-zh.mp4`
和官网用的封面 `film-poster.jpg`；官网的「想边等边看改动？」一节
按页面语言放其中一个。**讲的是「顺便看改动」这种用法**（`style: 'review'`，1.6 以前只有这一种）；
1.7.0 起默认是「歇会儿」，那种用法还没有片子，要做就另做一条。字幕文件在 `subtitles/`（中英各一份 SRT）。

讲的顺序：用 Claude Code 一半时间在等、代码没人看就过去了 → 片名 → `/cowait` 打开分屏 → 每一轮改了什么、
写一句话 Claude 下一步就看到、`Y` 整轮通过 → 扫一眼不算（0.2 秒和 1.9 秒的对比）→ 周五上线、每日谜题、代码速打、
抽认卡 → 连续天数和今日任务 → 片尾的安装命令。每句话都对得上 README 里写的功能和数字。

## 怎么做的

- **面板画面是真的。** `capture.tsx` 用 `src/ui/App` 在假终端里（`test/render.js` 的 `renderSized`）跑脚本化的几轮
  Claude，录下每一帧的 ANSI 和停留时长；`capture.mjs` 把它打包运行，转成和 `scripts/media/record.mjs` 一样的
  单元格 HTML，相同的行只存一次，写进 `film/panel.json`。界面改了就重录：`node promo/capture.mjs`（中文加 `--lang zh`，
  两种语言可以同时跑，各给一个草稿目录）。每日谜题天天换，脚本用游戏自己的求解器算出当天的解再按。
- 左边的 Claude Code 窗口是照着它的样子重画的（不是截图）。
- 画面是一个网页（`film/index.html` + `film.js`）：`window.__render(t)` 按时间直接画出任意一帧，不依赖上一帧，
  所以可以多进程并行截图。`render.mjs` 用本机 Chrome（playwright-core）逐帧截图，`mix.py` 混音，ffmpeg 编码。
- 剪辑点都落在音乐的小节线上（135 BPM，一小节 1.77792 秒）。
- 旁白：Kokoro-82M 的 af_heart 音色，`voice/tts.py voice/lines.json voice/` 生成，并用 faster-whisper 听写核对。
  Kokoro 不装在常用的 Python 环境里，单独建一个（2026-12-11 在 Python 3.13 上实测过）：
  `uv venv --python 3.13 <目录>`，再 `uv pip install --python <目录>/Scripts/python.exe kokoro soundfile faster-whisper "av<19" pip`，
  然后 `<目录>/Scripts/python promo/voice/tts.py promo/voice/lines.json promo/voice [句子编号…]`。`av<19` 是因为 faster-whisper 1.2.1
  还在用 PyAV 19 删掉的参数（`metadata_errors`），听写会直接报错；`pip` 是给 misaki 第一次运行时装 spaCy 的英文模型用的。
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
node promo/render.mjs --out <帧目录> --mp4 <母版.mp4> --audio docs/media/film-en.mp4   # 只改了画面：沿用成片的声音，不用下音乐
```

网页版（小于 10 MB）和烧中文字幕的版本（沿用旧声音时把 `-c:a aac -b:a 128k` 换成 `-c:a copy`，免得再压一遍）：

```bash
ffmpeg -i <母版.mp4> -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart docs/media/film-en.mp4
# 中文版：字幕放成一行，贴着画面下沿
ffmpeg -i <母版.mp4> -vf "subtitles=<单行中文.srt>:force_style='FontName=Microsoft YaHei,FontSize=10,Bold=1,BorderStyle=3,Outline=2.5,Shadow=0,MarginV=4,OutlineColour=&H60201810,BackColour=&H60201810'" \
  -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart docs/media/film-zh.mp4
```

改了功能、数字或文案，旁白、`film.js` 里的画面和 `subtitles/` 要一起改。

## 中文竖屏版（抖音、小红书、B 站）

同一条时间线还能渲出中文配音的竖屏版：1080×1920，一个文件原样发抖音、小红书和 B 站（前两个竖屏是原生的，
B 站手机端点开是竖屏全屏）。成片、各平台的封面和发布文案放在仓库外：发布用的东西不进仓库。

- **一条时间线，两个版本。** `render.mjs --cut zh` 给网页加 `?cut=zh`；`lib.js` 的 `L(英, 中)` 选文字，`F(横, 竖)` 选布局里的数值。
  英文的数值原样保留，英文片一帧不变：改了 `lib.js` 或 `film.js` 之后用 `--at` 抽几帧，和 `docs/media/film-en.mp4` 的同一帧比 PSNR
  （40 dB 以上就只是压缩的差别）。
- **旁白**：edge-tts 的 zh-CN-XiaoxiaoNeural（微软在线服务，只发台词文本）。`python promo/voice/zh.py [key…]` 生成
  `voice/zh/<key>.mp3` 和 `voice/zh/timing.json`（每个词的起止时间）。画面用 `sayAt(台词, 词)` 对到说出某个词的那一刻，
  字幕由 `cuesFrom` 按标点、再按离中间最近的词边界切成每条最多 14 个字（拉丁字母算半个）。改台词只要重跑 `zh.py`，
  画面跟着词走，不用手调时间。听写核对用 faster-whisper；它把同音字和英文词听错是识别的问题，拿不准时用 MFCC + DTW
  把这句和几种读法的合成音比一比。产品名不念（Xiaoxiao 读不好），屏幕上写 Cowait；「Claude」它读得和英文的 Clawed 一样，whisper 听成 Cloud 不用管。
- **字体**：思源黑体（Noto Sans SC）（SIL OFL 1.1，`film/fonts/OFL.txt`），由 `python promo/fonts.py` 从 `C:/Windows/Fonts` 子集化成 woff2，
  只留片子用到的字；改了中文文案要重跑。`@font-face` 只覆盖中日韩区段（`unicode-range`），英文片里的 ⎿ ✻ 这类符号仍走原来的字体。
  不用微软雅黑（方正的字，商用要授权）。
- **安全区**：竖屏里的文字只放在 x 60–1020、y 220–1460，并避开右边 x ≥ 950、y 840–1460：上面是顶部标签栏，下面是标题和文案，
  右边是抖音、小红书点赞那一列按钮。字幕在 y 1350 附近。`--audit` 逐帧查出界的文字。
- **封面**：`--cover WxH` 只渲 `cover` 那一场。1080×1920 给抖音（主页网格只显示中间 3:4，所以内容放在正中）、1080×1440 给小红书、
  1920×1080 和 1280×960 给 B 站。
- **AI 标识**：成片的 mp4 `comment` 元数据写明旁白是合成语音、游戏立绘是 AI 画的；上传时还要在平台上勾选 AI 声明
  （《人工智能生成合成内容标识办法》）。

```bash
pip install edge-tts fonttools brotli
node promo/capture.mjs --lang zh                                  # 中文面板 → promo/film/panel.zh.json（界面改了才需要）
python promo/voice/zh.py                                           # 中文旁白 + 词的时间
python promo/fonts.py                                              # 中文字体子集
node promo/render.mjs --cut zh --out <帧目录> --every 15 --audit
node promo/render.mjs --cut zh --out <帧目录> --mp4 <成片.mp4> --crf 17
node promo/render.mjs --cut zh --cover 1080x1440 --png <封面.png> --out <临时目录>
```
