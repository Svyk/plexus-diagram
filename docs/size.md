# Bundle size

Measured 2026-12-10. The size gate fails when an artifact is at or over its budget. 1 KB = 1024 bytes.

| artifact | bytes | budget |
| --- | ---: | --- |
| extension.js | 3057821 | 921600 (900 KB) |
| extension.css | 330206 | 92160 (90 KB) |

Start code in extension.js: 2331180 bytes. The rest of the file is the pieces below, kept as deflated text and only inflated and evaluated on first use. Roam Depot publishes extension.js and extension.css alone and remote code is ruled out, so pieces cannot leave the file, and extension.js cannot reach its budget.

| piece | code bytes | CSS bytes | stored bytes |
| --- | ---: | ---: | ---: |
| changelog | 192088 | 0 | 93264 |
| parse | 546028 | 20959 | 275724 |
| read | 86317 | 18724 | 45892 |
| ai | 110612 | 13590 | 61592 |
| views | 42892 | 6755 | 24188 |
| io | 12888 | 0 | 7476 |
| tools | 198146 | 59265 | 105016 |
| atlas | 206513 | 32001 | 111544 |

Regenerate with `node scripts/size-report.mjs --write docs/size.md`.

## Top 15 modules by output bytes

| bytes | module |
| ---: | --- |
| 726923 | `<stdin>` |
| 338322 | `src/view/board-view.js` |
| 218170 | `src/view/cards.js` |
| 137398 | `src/host/roam.js` |
| 116964 | `src/session.js` |
| 115096 | `src/feature.js` |
| 69754 | `src/view/chrome.js` |
| 36976 | `src/view/edges.js` |
| 34675 | `src/view/interactions.js` |
| 32831 | `src/settings.js` |
| 28594 | `src/view/tooltip-text.js` |
| 28531 | `src/model/board.js` |
| 23103 | `src/host/image-index.js` |
| 22549 | `src/view/page-chips.js` |
| 21638 | `src/view/menu-model.js` |

