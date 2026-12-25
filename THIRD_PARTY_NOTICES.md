# Third-Party Notices

DirectorBridge is licensed under GNU GPL v3.0 (see `LICENSE`). It is designed
to interoperate with the following independent projects. Their code, models,
binaries, and assets are not bundled in this repository unless explicitly
stated, and remain under their own licenses and copyrights.

| Project | Author / Maintainer | License | Repository |
| :--- | :--- | :--- | :--- |
| ComfyUI-MiniMaxH3-TimelineDirector | Songssx | GPL-3.0 | https://github.com/Songssx/ComfyUI-MiniMaxH3-TimelineDirector |
| ComfyUI-MiniMaxH3-PrefixStream | knoic | MIT | https://github.com/knoic/ComfyUI-MiniMaxH3-PrefixStream |
| ComfyUI-VideoHelperSuite | Kosinkadink and contributors | GPL-3.0 | https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite |
| ComfyUI | Comfy Org and contributors | GPL-3.0 | https://github.com/Comfy-Org/ComfyUI |
| Tela | sfumato-ai | BUSL-1.1 | https://github.com/sfumato-ai/tela |

## TimelineDirector

DirectorBridge calls TimelineDirector's sampling, encoding, Drift-Control,
SelfLift, Tela handoff, and audio-policy APIs at runtime. TimelineDirector is
distributed separately under GPL-3.0. No TimelineDirector source files are
included in this repository. Users must install TimelineDirector under its own
license.

## PrefixStream

DirectorBridge interoperates with PrefixStream's Clip Bin APIs, metadata, and
frontend DOM/classes. PrefixStream is distributed separately under the
following MIT license:

```text
MIT License

Copyright (c) 2026 knoic

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## ComfyUI and VideoHelperSuite

The included example workflows use ComfyUI core nodes and
`VHS_VideoCombine` from ComfyUI-VideoHelperSuite. Both projects are licensed
under GPL-3.0 and are installed separately by the user.

## Tela

Tela is an optional acceleration runtime. No Tela binaries (`libtela.so`,
`libh3.so`, `tela.dll`, `h3.dll`) are included in this repository. Users who
build or use Tela do so under the upstream BUSL-1.1 terms and any applicable
commercial license.

## Models and Generated Content

MiniMax H3 models, CLIP encoders, VAE weights, LoRA files, and other model
assets are not included in this repository. Their licenses and the terms for
generated content are governed by their respective providers.
