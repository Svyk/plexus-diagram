# Bundle size

Measured 2026-12-08. The size gate fails when an artifact is at or over its budget. 1 KB = 1024 bytes.

| artifact | bytes | budget |
| --- | ---: | --- |
| extension.js | 2766652 | 921600 (900 KB) |
| extension.css | 300384 | 92160 (90 KB) |

Start code in extension.js: 2120084 bytes. The rest of the file is the pieces below, kept as deflated text and only inflated and evaluated on first use. Roam Depot publishes extension.js and extension.css alone and remote code is ruled out, so pieces cannot leave the file, and extension.js cannot reach its budget.

| piece | code bytes | CSS bytes | stored bytes |
| --- | ---: | ---: | ---: |
| changelog | 170951 | 0 | 83628 |
| parse | 545846 | 20959 | 275624 |
| read | 84315 | 18724 | 45084 |
| ai | 110354 | 13590 | 61436 |
| views | 42740 | 6755 | 24104 |
| io | 11368 | 0 | 6660 |
| tools | 130957 | 30947 | 69172 |
| atlas | 144465 | 21687 | 79020 |

Regenerate with `node scripts/size-report.mjs --write docs/size.md`.

## Top 15 modules by output bytes

| bytes | module |
| ---: | --- |
| 646814 | `<stdin>` |
| 306722 | `src/view/board-view.js` |
| 204832 | `src/view/cards.js` |
| 129648 | `src/host/roam.js` |
| 108576 | `src/session.js` |
| 98238 | `src/feature.js` |
| 65521 | `src/view/chrome.js` |
| 36628 | `src/view/edges.js` |
| 33446 | `src/view/interactions.js` |
| 30925 | `src/settings.js` |
| 27500 | `src/view/tooltip-text.js` |
| 27452 | `src/model/board.js` |
| 23091 | `src/host/image-index.js` |
| 22545 | `src/view/page-chips.js` |
| 20304 | `src/relchips.js` |

