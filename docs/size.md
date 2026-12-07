# Bundle size

Measured 2026-12-07. The size gate fails when an artifact is at or over its budget. 1 KB = 1024 bytes.

| artifact | bytes | budget |
| --- | ---: | --- |
| extension.js | 2677502 | 921600 (900 KB) |
| extension.css | 276374 | 92160 (90 KB) |

Start code in extension.js: 2053938 bytes. The rest of the file is the pieces below, kept as deflated text and only inflated and evaluated on first use. Roam Depot publishes extension.js and extension.css alone and remote code is ruled out, so pieces cannot leave the file, and extension.js cannot reach its budget.

| piece | code bytes | CSS bytes | stored bytes |
| --- | ---: | ---: | ---: |
| changelog | 167060 | 0 | 81884 |
| parse | 545846 | 20959 | 275616 |
| read | 82964 | 18660 | 44436 |
| ai | 110354 | 13590 | 61424 |
| views | 42718 | 6755 | 24092 |
| io | 11368 | 0 | 6660 |
| tools | 117139 | 26128 | 61480 |
| atlas | 118335 | 17425 | 66132 |

Regenerate with `node scripts/size-report.mjs --write docs/size.md`.

## Top 15 modules by output bytes

| bytes | module |
| ---: | --- |
| 623801 | `<stdin>` |
| 300790 | `src/view/board-view.js` |
| 192283 | `src/view/cards.js` |
| 121005 | `src/host/roam.js` |
| 108559 | `src/session.js` |
| 93229 | `src/feature.js` |
| 49419 | `src/view/chrome.js` |
| 36659 | `src/view/edges.js` |
| 31940 | `src/view/interactions.js` |
| 29886 | `src/settings.js` |
| 26995 | `src/view/tooltip-text.js` |
| 25746 | `src/model/board.js` |
| 23078 | `src/host/image-index.js` |
| 22550 | `src/view/page-chips.js` |
| 19970 | `src/relchips.js` |

