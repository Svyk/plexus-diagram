# Bundle size

Measured 2026-12-07. The size gate fails when an artifact is at or over its budget. 1 KB = 1024 bytes.

| artifact | bytes | budget |
| --- | ---: | --- |
| extension.js | 2670254 | 921600 (900 KB) |
| extension.css | 276242 | 92160 (90 KB) |

Start code in extension.js: 2047190 bytes. The rest of the file is the pieces below, kept as deflated text and only inflated and evaluated on first use. Roam Depot publishes extension.js and extension.css alone and remote code is ruled out, so pieces cannot leave the file, and extension.js cannot reach its budget.

| piece | code bytes | CSS bytes | stored bytes |
| --- | ---: | ---: | ---: |
| changelog | 167060 | 0 | 81884 |
| parse | 545776 | 20959 | 275564 |
| read | 82942 | 18660 | 44420 |
| ai | 110227 | 13590 | 61328 |
| views | 42674 | 6755 | 24072 |
| io | 11324 | 0 | 6644 |
| tools | 117125 | 26082 | 61444 |
| atlas | 117755 | 17425 | 65868 |

Regenerate with `node scripts/size-report.mjs --write docs/size.md`.

## Top 15 modules by output bytes

| bytes | module |
| ---: | --- |
| 623301 | `<stdin>` |
| 298895 | `src/view/board-view.js` |
| 190533 | `src/view/cards.js` |
| 121005 | `src/host/roam.js` |
| 108444 | `src/session.js` |
| 92778 | `src/feature.js` |
| 49419 | `src/view/chrome.js` |
| 36538 | `src/view/edges.js` |
| 31920 | `src/view/interactions.js` |
| 29886 | `src/settings.js` |
| 26995 | `src/view/tooltip-text.js` |
| 25746 | `src/model/board.js` |
| 23078 | `src/host/image-index.js` |
| 22536 | `src/view/page-chips.js` |
| 19970 | `src/relchips.js` |

