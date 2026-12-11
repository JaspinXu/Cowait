# 2026-12-11 · Python 环境迁移

用户把本机的 Python 从 Anaconda 2023.09（Python 3.11）换成了 Miniforge（Python 3.13，包都升到最新：numpy 2.5、scipy 1.18、
Pillow 13、edge-tts 7.4、fonttools 4.69……）。Cowait 本身是 Node / TypeScript，不受影响；用到 Python 的只有立绘脚本和宣传片。
逐个在新环境里实测：

- **写死的路径和版本上限**：仓库里没有 anaconda、Python 3.11 的路径，Python 脚本也没有依赖上限。只有 AGENTS.md 的本机环境说明
  还写着“Python 3.11（anaconda）”，改了。
- **`scripts/art/pixelate.py`**（Pillow 13）：重新生成的 `src/game/fridayArt.ts` 和仓库里逐字节一样。
- **`promo/mix.py`**（numpy 2.5、scipy 1.18）：用 `render.mjs` 把英文片整片渲了一遍（配乐不在仓库里，临时用合成的音代替），
  混音正常，整片 -14.0 LUFS。
- **`promo/voice/zh.py`**（edge-tts 7.4.2）：生成正常，词的时间照样有。
- **`promo/fonts.py`**（fonttools 4.69）：能跑。顺带发现仓库里的中文字体子集是旧的，比现在的 `film.js` 少 12 个字，其中「面板」
  两个字画在中文封面的标语里，一直是用系统后备字体画的（不显眼，但和旁边的字不是一种字体）。重新生成后一起提交了。
- **`promo/voice/tts.py`**（Kokoro）：Kokoro 从来不在 conda 环境里，之前是在一个临时 venv 里跑的，文档没写怎么建。在 Python 3.13
  上实测：kokoro 0.9.4 + torch 2.15 生成的旁白和仓库里的一样长；后面的 faster-whisper 1.2.1 遇到 PyAV 19 直接报错（它还在传
  PyAV 19 删掉的 `metadata_errors` 参数），固定 `av<19` 就好。建这个环境的命令写进了 `promo/README.md`，`tts.py` 开头的用法
  不再指向那个早就删掉的 `kvenv`。

实测用的临时环境、渲染产物和替代配乐都在仓库外，测完删了。
