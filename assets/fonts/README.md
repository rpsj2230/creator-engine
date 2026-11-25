# Fonts used by the render worker

These files are drawn into videos and slide images by the worker
(`.github/workflows/render.yml`). They are kept in the repository so rendering
never depends on downloading fonts while a job is running.

| File | Family | Used for |
| --- | --- | --- |
| `Inter-Regular.otf`, `Inter-Bold.otf` | Inter | The default brand font on slide images |
| `NotoSansDevanagari-Regular.ttf`, `NotoSansDevanagari-Bold.ttf` | Noto Sans Devanagari | Hindi text on slides and in video captions |
| `Anton-Regular.ttf` | Anton | The bold words on video covers and the title card that opens each video |
| `Kalam-Regular.ttf`, `Kalam-Bold.ttf` | Kalam | The handwriting on whiteboard explainer scenes (English and Hindi) |

All four families are published under the SIL Open Font License 1.1, which
permits bundling and redistribution with software. Inter is copyright The Inter
Project Authors (https://github.com/rsms/inter); Noto Sans Devanagari is
copyright The Noto Project Authors (https://github.com/notofonts/devanagari);
Anton is copyright 2020 The Anton Project Authors
(https://github.com/googlefonts/AntonFont); Kalam is copyright 2014 Indian Type
Foundry (https://github.com/itfoundry/kalam). The licence
text is at https://openfontlicense.org.
