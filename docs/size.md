# Bundle size

Measured 2026-12-09. The size gate fails when an artifact is at or over its budget. 1 KB = 1024 bytes.

| artifact | bytes | budget |
| --- | ---: | --- |
| extension.js | 2929987 | 921600 (900 KB) |
| extension.css | 323144 | 92160 (90 KB) |

Start code in extension.js: 2265252 bytes. The rest of the file is the pieces below, kept as deflated text and only inflated and evaluated on first use. Roam Depot publishes extension.js and extension.css alone and remote code is ruled out, so pieces cannot leave the file, and extension.js cannot reach its budget.

| piece | code bytes | CSS bytes | stored bytes |
| --- | ---: | ---: | ---: |
| changelog | 178118 | 0 | 87056 |
| parse | 546004 | 20959 | 275704 |
| read | 86294 | 18724 | 45884 |
| ai | 110591 | 13590 | 61576 |
| views | 42850 | 6755 | 24168 |
| io | 12888 | 0 | 7472 |
| tools | 137280 | 33091 | 72624 |
| atlas | 162553 | 24417 | 88376 |

Regenerate with `node scripts/size-report.mjs --write docs/size.md`.

## Top 15 modules by output bytes

| bytes | module |
| ---: | --- |
| 664996 | `<stdin>` |
| 326858 | `src/view/board-view.js` |
| 218142 | `src/view/cards.js` |
| 135495 | `src/host/roam.js` |
| 116382 | `src/session.js` |
| 111344 | `src/feature.js` |
| 68175 | `src/view/chrome.js` |
| 36947 | `src/view/edges.js` |
| 34671 | `src/view/interactions.js` |
| 31784 | `src/settings.js` |
| 28412 | `src/model/board.js` |
| 28384 | `src/view/tooltip-text.js` |
| 23105 | `src/host/image-index.js` |
| 22548 | `src/view/page-chips.js` |
| 21386 | `src/view/menu-model.js` |

