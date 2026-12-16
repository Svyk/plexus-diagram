# Margin notes code, copied

`core/` (pure logic) and `kit/` (DOM pieces and `kit.css`) are copied byte for byte from the roam-margin-notes repository.

Commit: 64f11c7d44a3d2aa8d6fc13885010104bfcdab3c

Never edit here; fix in roam-margin-notes and run the tool again:

    node tools/vendor-margin.mjs <path to roam-margin-notes> <commit>

`manifest.json` records the sha256 of every file; `test/vendor-margin.test.js` checks it.
