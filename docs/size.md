# Bundle size

Measured 2026-12-09. The size gate fails when an artifact is at or over its budget. 1 KB = 1024 bytes.

| artifact | bytes | budget |
| --- | ---: | --- |
| extension.js | 3029282 | 921600 (900 KB) |
| extension.css | 329356 | 92160 (90 KB) |

Start code in extension.js: 2314289 bytes. The rest of the file is the pieces below, kept as deflated text and only inflated and evaluated on first use. Roam Depot publishes extension.js and extension.css alone and remote code is ruled out, so pieces cannot leave the file, and extension.js cannot reach its budget.

| piece | code bytes | CSS bytes | stored bytes |
| --- | ---: | ---: | ---: |
| changelog | 187280 | 0 | 91144 |
| parse | 546005 | 20959 | 275700 |
| read | 86295 | 18724 | 45884 |
| ai | 110591 | 13590 | 61576 |
| views | 42850 | 6755 | 24168 |
| io | 12888 | 0 | 7476 |
| tools | 185546 | 58084 | 99080 |
| atlas | 199670 | 32290 | 108020 |

Regenerate with `node scripts/size-report.mjs --write docs/size.md`.

## Top 15 modules by output bytes

| bytes | module |
| ---: | --- |
| 715266 | `<stdin>` |
| 334401 | `src/view/board-view.js` |
| 218169 | `src/view/cards.js` |
| 137005 | `src/host/roam.js` |
| 116960 | `src/session.js` |
| 115011 | `src/feature.js` |
| 69214 | `src/view/chrome.js` |
| 36975 | `src/view/edges.js` |
| 34670 | `src/view/interactions.js` |
| 32827 | `src/settings.js` |
| 28594 | `src/view/tooltip-text.js` |
| 28521 | `src/model/board.js` |
| 23097 | `src/host/image-index.js` |
| 22550 | `src/view/page-chips.js` |
| 21638 | `src/view/menu-model.js` |

