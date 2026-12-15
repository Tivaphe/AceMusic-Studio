# 🎵 AceMusic Studio

**Create full songs — vocals and instruments — on your own computer. No subscription, no cloud, no account.**

Type a **title**, a **description** and, if you want singing, some **lyrics**.
AceMusic Studio generates the track locally with
[ACE Music V1 Flash](https://huggingface.co/audio-cpp/ACE-Music-V1-Flash-GGUF)
(through [audio.cpp](https://github.com/0xShug0/audio.cpp)), saves it as 48 kHz
stereo WAV and files it in a replayable history.

AceMusic Studio is an adaptation of [YueStudio](https://github.com/Tivaphe/YuEStudio)
(Tivaphe, MIT) to the ACE Music V1 Flash model. Full documentation (French):
[LISEZ-MOI.md](LISEZ-MOI.md) · Writing guide: [GUIDE-ECRITURE.md](GUIDE-ECRITURE.md).

## Highlights

- **2 fields, 1 button** — title + description → Generate. Lyrics are **optional**: empty = instrumental.
- **Explicit duration** — 10 to 600 seconds, instead of guessing lyric length.
- **Zero dependencies** — stdlib-only Python server, vanilla HTML/CSS/JS UI, no CDN.
- **One self-contained GGUF per quality** (Q4 4.89 GB · Q8 6.77 GB ⭐ · F16 10.30 GB), lazy loading, VRAM eco mode (`mem_saver`), auto-unload when idle or when you close the tab/window.
- Queue, full history (copy/reuse/regenerate/notes/favourites, JSON export/import), dark/light/system themes, **French/English UI**.
- Lyrics-writing help: a ready-to-paste prompt for ChatGPT / Claude / Gemini / Mistral (no local LLM download).
- Everything stays on `127.0.0.1`; closing the window unloads the model and stops the engine.

## Install

**Windows** (Python 3.12 once: `winget install -e --id Python.Python.3.12`):

```bat
1-INSTALLER.bat   :: engine + Q8 model (~7 GB, resumable)
2-LANCER.bat      :: starts everything, opens http://127.0.0.1:8091
```

**Linux / macOS**:

```sh
./install.sh      # auto backend: CUDA / Vulkan / Metal / CPU
./lancer.sh       # http://127.0.0.1:8091
```

Needs: NVIDIA 8 GB+ (CUDA), Vulkan GPU, Apple Silicon, or CPU (slow);
16 GB RAM; Linux binaries require glibc ≥ 2.38 (Ubuntu 24.04+).

## Usage

1. **Title** (auto-suggested if empty).
2. **Description** — one full sentence, English recommended: genre, voice,
   instruments, mood, structure. E.g. *"An English indie pop song with a clear
   warm lead vocal, acoustic guitar, piano, bass and steady drums. Sing the
   supplied lyrics in order with verse, chorus and bridge sections."*
3. **Lyrics** (optional) with `[Verse]`, `[Chorus]`, `[Bridge]` tags — empty = instrumental.
4. **Duration** in the advanced settings (≈ 10 s of singing per lyric line), then 🎵 Generate.

Advanced: quality, lyrics language, seed, diffusion steps (15), sampler
(AB3/Euler), loop depth (1–3), score-first (ABC), VRAM eco mode.
Description + lyrics are capped at 4000 characters total (4096 engine prompt limit).

## Licenses

App code: **MIT** (adapted from YueStudio, MIT). audio.cpp: MIT.
Model weights: **ACE Music V1 Flash Community License** — visible ACE Music
attribution required, commercial/service conditions apply: read the model
license before any commercial use.
