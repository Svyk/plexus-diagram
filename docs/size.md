# Bundle size

Measured 2026-12-11. The size gate fails when an artifact is at or over its budget. 1 KB = 1024 bytes.

| artifact | bytes | budget |
| --- | ---: | --- |
| extension.js | 3116790 | 921600 (900 KB) |
| extension.css | 330969 | 92160 (90 KB) |

Start code in extension.js: 2384001 bytes. The rest of the file is the pieces below, kept as deflated text and only inflated and evaluated on first use. Roam Depot publishes extension.js and extension.css alone and remote code is ruled out, so pieces cannot leave the file, and extension.js cannot reach its budget.

| piece | code bytes | CSS bytes | stored bytes |
| --- | ---: | ---: | ---: |
| changelog | 195603 | 0 | 94848 |
| parse | 546028 | 20959 | 275724 |
| read | 86317 | 18724 | 45884 |
| ai | 110612 | 13590 | 61592 |
| views | 46177 | 6755 | 25800 |
| io | 12888 | 0 | 7472 |
| tools | 204245 | 59448 | 107896 |
| atlas | 206513 | 32399 | 111628 |

Regenerate with `node scripts/size-report.mjs --write docs/size.md`.

## Top 15 modules by output bytes

| bytes | module |
| ---: | --- |
| 733080 | `<stdin>` |
| 339090 | `src/view/board-view.js` |
| 219987 | `src/view/cards.js` |
| 144168 | `src/host/roam.js` |
| 121269 | `src/session.js` |
| 114996 | `src/feature.js` |
| 69746 | `src/view/chrome.js` |
| 36973 | `src/view/edges.js` |
| 34673 | `src/view/interactions.js` |
| 32832 | `src/settings.js` |
| 29794 | `src/view/tooltip-text.js` |
| 28599 | `src/model/board.js` |
| 23091 | `src/host/image-index.js` |
| 22536 | `src/view/page-chips.js` |
| 21638 | `src/view/menu-model.js` |

