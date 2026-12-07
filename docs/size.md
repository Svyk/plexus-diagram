# Bundle size

Measured 2026-12-06. The size gate fails when an artifact is at or over its budget. 1 KB = 1024 bytes.

| artifact | bytes | budget |
| --- | ---: | --- |
| extension.js | 2588189 | 921600 (900 KB) |
| extension.css | 267285 | 92160 (90 KB) |

Start code in extension.js: 1998088 bytes. The rest of the file is the pieces below, kept as deflated text and only inflated and evaluated on first use. Roam Depot publishes extension.js and extension.css alone and remote code is ruled out, so pieces cannot leave the file, and extension.js cannot reach its budget.

| piece | code bytes | CSS bytes | stored bytes |
| --- | ---: | ---: | ---: |
| changelog | 159198 | 0 | 78396 |
| parse | 545648 | 20959 | 275456 |
| read | 82942 | 18660 | 44420 |
| ai | 110227 | 13590 | 61332 |
| views | 42674 | 6755 | 24072 |
| io | 11324 | 0 | 6644 |
| tools | 111147 | 22771 | 57564 |
| atlas | 70054 | 5915 | 40444 |

Regenerate with `node scripts/size-report.mjs --write docs/size.md`.

## Top 15 modules by output bytes

| bytes | module |
| ---: | --- |
| 590331 | `<stdin>` |
| 292092 | `src/view/board-view.js` |
| 187977 | `src/view/cards.js` |
| 120095 | `src/host/roam.js` |
| 106728 | `src/session.js` |
| 88402 | `src/feature.js` |
| 45492 | `src/view/chrome.js` |
| 33749 | `src/view/edges.js` |
| 31402 | `src/view/interactions.js` |
| 28354 | `src/settings.js` |
| 26683 | `src/view/tooltip-text.js` |
| 24442 | `src/model/board.js` |
| 23091 | `src/host/image-index.js` |
| 22509 | `src/view/page-chips.js` |
| 20033 | `src/relchips.js` |

