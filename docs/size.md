# Bundle size

Measured 2026-12-07. The size gate fails when an artifact is at or over its budget. 1 KB = 1024 bytes.

| artifact | bytes | budget |
| --- | ---: | --- |
| extension.js | 2754356 | 921600 (900 KB) |
| extension.css | 299886 | 92160 (90 KB) |

Start code in extension.js: 2109790 bytes. The rest of the file is the pieces below, kept as deflated text and only inflated and evaluated on first use. Roam Depot publishes extension.js and extension.css alone and remote code is ruled out, so pieces cannot leave the file, and extension.js cannot reach its budget.

| piece | code bytes | CSS bytes | stored bytes |
| --- | ---: | ---: | ---: |
| changelog | 170261 | 0 | 83296 |
| parse | 545846 | 20959 | 275624 |
| read | 83034 | 18660 | 44496 |
| ai | 110354 | 13590 | 61428 |
| views | 42740 | 6755 | 24108 |
| io | 11368 | 0 | 6660 |
| tools | 130816 | 30947 | 69132 |
| atlas | 142470 | 21687 | 77984 |

Regenerate with `node scripts/size-report.mjs --write docs/size.md`.

## Top 15 modules by output bytes

| bytes | module |
| ---: | --- |
| 644811 | `<stdin>` |
| 304896 | `src/view/board-view.js` |
| 202081 | `src/view/cards.js` |
| 127845 | `src/host/roam.js` |
| 108570 | `src/session.js` |
| 96869 | `src/feature.js` |
| 64379 | `src/view/chrome.js` |
| 36658 | `src/view/edges.js` |
| 33277 | `src/view/interactions.js` |
| 30925 | `src/settings.js` |
| 27500 | `src/view/tooltip-text.js` |
| 27477 | `src/model/board.js` |
| 23099 | `src/host/image-index.js` |
| 22551 | `src/view/page-chips.js` |
| 20316 | `src/relchips.js` |

