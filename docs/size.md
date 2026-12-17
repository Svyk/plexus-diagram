# Bundle size

Measured 2026-12-16. The size gate fails when an artifact is at or over its budget. 1 KB = 1024 bytes.

| artifact | bytes | budget |
| --- | ---: | --- |
| extension.js | 3853727 | 921600 (900 KB) |
| extension.css | 354033 | 92160 (90 KB) |

Start code in extension.js: 2767668 bytes. The rest of the file is the pieces below, kept as deflated text and only inflated and evaluated on first use. Roam Depot publishes extension.js and extension.css alone and remote code is ruled out, so pieces cannot leave the file, and extension.js cannot reach its budget.

| piece | code bytes | CSS bytes | stored bytes |
| --- | ---: | ---: | ---: |
| changelog | 234784 | 0 | 114340 |
| parse | 546338 | 20959 | 275916 |
| clip | 17798 | 2432 | 11188 |
| print | 34085 | 1324 | 19324 |
| chute | 5168 | 1615 | 3944 |
| outline | 11576 | 877 | 7008 |
| lift | 204459 | 5108 | 112916 |
| hlact | 20166 | 838 | 12784 |
| read | 292751 | 50371 | 157128 |
| ai | 110636 | 13590 | 61608 |
| views | 84997 | 14486 | 45516 |
| thumb | 4360 | 0 | 2780 |
| io | 12923 | 0 | 7496 |
| tools | 229224 | 66573 | 120968 |
| atlas | 246592 | 37334 | 130248 |

Regenerate with `node scripts/size-report.mjs --write docs/size.md`.

## Top 15 modules by output bytes

| bytes | module |
| ---: | --- |
| 1086452 | `<stdin>` |
| 396506 | `src/view/board-view.js` |
| 244753 | `src/view/cards.js` |
| 155257 | `src/host/roam.js` |
| 153732 | `src/session.js` |
| 118925 | `src/feature.js` |
| 73516 | `src/view/chrome.js` |
| 39292 | `src/view/edges.js` |
| 36909 | `src/view/tooltip-text.js` |
| 36167 | `src/view/interactions.js` |
| 35183 | `src/settings.js` |
| 29418 | `src/model/board.js` |
| 27508 | `src/host/image-index.js` |
| 24356 | `src/view/menu-model.js` |
| 22524 | `src/view/page-chips.js` |

