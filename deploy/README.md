# Plexus Diagram

A Heptabase-style whiteboard for Roam `{{[[diagram]]}}` blocks. Cards, colored sections, and connections on an infinite canvas, where every object is a real Roam block: sections are parent blocks of their cards, connections are blocks that link both ends, and relationships already in your graph show up as arrows.

- **Think on a canvas, keep it in your graph.** Cards are blocks, pages, block refs, images, tables, PDFs and nested boards. Moving a card into a section moves its block; an arrow writes a block that links both ends, so it shows in backlinks.
- **Boards that follow your graph.** A board or a section can follow a block's children, a query, linked references, a page's headings, your recent journals, its Inbox, or another board. New items wait in a tray until you place them.
- **Sections that write back.** Bind a section to a tag or an attribute, or split it into lanes by an attribute's value, and dropping a card writes the change on its block. Apply a board's order back to the outline.
- **Works with Roam AI.** AI agents on Roam MCP can read boards, add cards and sections, connect and arrange them.
- **Read and parse PDFs.** Roam's own PDF reader beside the board, highlights as cards, and a parser that turns a PDF into headings, lists and tables you can insert.
- **Margin notes.** Write a note beside a highlight in a PDF, a web article or a book, and link it with a label to one or more highlights. Each link is a plain Roam attribute on the note.
- **Board to outline.** Option-drag cards, a selection or a section out of the board onto any Roam outline to drop references in reading order, nested by section; Option+Shift drops aliases. **Copy as references** in the Export menu copies the same list.
- **Big boards stay quick.** Boards of more than a thousand cards open from a snapshot and pan and zoom smoothly.

![A reading-map board: sections, page cards and labeled connections](https://raw.githubusercontent.com/Svyk/plexus-diagram/v3.39.1/docs/img/board-light.png)

## Install

1. In Roam, open **Roam Depot** from the left sidebar. **Settings → Roam Depot → Browse** and the command palette's **Roam Depot Marketplace** open the same place.
2. Search for **Plexus Diagram** and press **Install**. It starts at once, with no reload.
3. Run **Plexus Diagram: New whiteboard here** from the command palette, or type `{{[[diagram]]}}` in a block and run **Plexus Diagram: Enhance this diagram**. The [Quick start](#quick-start) takes it from there.

- **Yours, in this graph.** An install is per person and per graph, so install it in each graph where you want boards. You need edit access to the graph.
- **Updates.** Roam Depot installs updates for you: it checks when the graph loads and about every 12 hours, and **Update all** in the Roam Depot tab checks now.
- **Settings and hotkeys.** In Roam's **Settings**, Plexus Diagram has its own tab under **Extension Settings**, where you can also set hotkeys for its commands. See [Settings](#settings).
- **For the whole graph.** A graph admin can install it for everyone with the globe button in the Roam Depot tab. Members confirm it first, use the admin's settings (they can still set their own hotkeys), and can opt out. Plexus keeps parse keys and the parse helper token in each browser, never in its settings, so a whole-graph install shares none of them.
- **People without Plexus** see Roam's own diagram over the same blocks, and every card, section and connection is still a block they can read. Turn on **Keep a static picture** on a board when they should see its picture too.

To try a build before it reaches Roam Depot, see [Developer build](#developer-build).

## Quick start

1. Run **Plexus Diagram: New whiteboard here** in a block. A new board opens under it.
2. Double-click the empty board, or press N, and type to make a note card. Drag a page from the left sidebar, or any bullet from the outline, to add it as a card.
3. Press G and drag to make a section, then drop cards into it. In the outline, those cards are now the section's child blocks.
4. Drag from the dots on a card's edge to another card. The connection is a block that links both ends, so it shows in both pages' linked references.
5. Press `?` on the board for every shortcut, and run **Plexus Diagram: Commands…** for every action.
6. Cmd+Z (Ctrl+Z) undoes any of it. It is Roam's own undo.

## Roam Depot build

The build Roam Depot installs (`extension.js` at the repo root) leaves out In-browser reading (beta) and the anydoc converter, so it has no Office or ebook files, no Convert to cards for them, and no Alternative read. Scans are read by the local helper. It is one plain bundle with no `eval` or `new Function`, so every line is in the code Roam reviews. The GitHub Pages URL install (`https://svyk.github.io/plexus-diagram`) has both.

## Start a board

- **Every diagram is a Plexus board.** Settings, **Every diagram is a Plexus board** is on by default, so every `{{[[diagram]]}}` block shows the board at once. Nothing is saved to the graph until you change the board; your first edit writes the board marker in the same undo step. A diagram that already has native shapes stays Roam's own, with an **Open as Plexus board** button over it that imports the shapes and arrows. **Plexus Diagram: Restore native diagram** sticks. Turn the setting off and a `{{[[diagram]]}}` block opens as a Roam diagram until you run **Plexus Diagram: Enhance this diagram** or **Plexus Diagram: New whiteboard here**. A choice you saved earlier is kept; only a new install starts with it on.
- **Plexus Diagram: New whiteboard here** (palette or slash) creates `{{[[diagram]]:Untitled board}}` under the focused block and opens it.
- **Plexus Diagram: Commands…** (palette, or **Commands…** at the top of a board's More menu) opens the command sheet: every action in groups, with a search field, and keeps the block that was focused. See [Commands](#commands). Slash still runs each action by its **Plexus Diagram:** name.
- **Plexus Diagram: Enhance this diagram** turns an existing native diagram into a board. Native node positions, groups (become sections), and edges (become connections) are imported. Native diagrams you never enhance or open as a board are never touched; with Every diagram is a Plexus board on (the default), an empty diagram opens as a board and is saved only when you change it.
- **Keep a static picture** (board menu) is opt-in per board. It writes the PNG export as the first child of the board block, so readers without Plexus (public graphs, Roam Publish) see the board when they expand that block (Roam shows them an empty native diagram above it). It refreshes only by hand: **Refresh static picture** in the menu, the camera button in the toolbar, or **Plexus Diagram: Refresh static picture**. The picture is light and plain, without the board's tone or grid, at most 4096 px on its longest side, and the old file stays in Roam's storage, as it does when you delete any image block, so undo still shows it. It is not Snapshots, which save layouts.
- **Plexus Diagram: Restore native diagram** gives the block back to Roam's React Flow view. Content is not deleted.
- Opening a board's block page (zoomed in) shows it full screen. **Plexus Diagram: Fullscreen this diagram** does the same from anywhere.
- Going to a diagram always opens it full screen on its own block page, whatever Fullscreen on zoom says: from Trails, Show on board, a saved view chip, an image or PDF pin that points at a board, the Boards panel, a board card's Open own page, and **Plexus Diagram: New whiteboard here**. A board you read inline on a page, a daily note or in linked references stays inline, and so does the right sidebar.
- A board opened from the map, the board finder, the board switcher, a crumb or a card's Open shows full screen over the page you are on, and Roam's route stays where it is. A board already inline on that page goes full screen where it is and goes back when you close it. Back and Forward move through these opens, and a Roam reload reopens the board.
- **Links to a board open in place too.** A plain click on a block alias to a board, a Roam link to a board in this graph, or an alias in a card opens the board full screen over the page, from the first click of a session. Back (the board's Back button, Cmd+[, the mouse's Back button or Roam's Back arrow) returns to the page at the same scroll, and Forward opens the board again. A link to the board that is already open makes its name pulse. Shift-click and Cmd-click keep Roam's handling. A full URL counts only when it is on the Roam site you are using and names this graph; the same link on another site, or to a copy of the graph, is left to the browser and Roam. Roam also keeps the board's bullet, its rows in Roam's search, and links to a Roam diagram that is not a Plexus board; a block ref or an embed of a board already shows the board. Settings, **Board links open in place**, turns this off.

Boards enhanced with 0.6 upgrade to the 1.0 format once, the first time they are opened.

## All diagrams (the Atlas)

**Plexus Diagrams** in Roam's left sidebar, under All Pages, opens a map of every diagram in the graph over the main area. A **Plexus Diagrams** button at the end of the left-hand group of Roam's top bar opens it too, and shows pressed while the map is open, so it is one click away with the left sidebar collapsed. Roam's top bar and both sidebars stay usable. Every board's toolbar has an **All diagrams** button right after Back; it opens the map where that board's tile is, with the tile focused. **Plexus Diagram: All diagrams** is in the command palette, so it can take a hotkey. The entry, the button and the command open the top level, **All diagrams**.

- Each diagram is a tile with a small drawing of its cards, sections and arrows. Daily pages group by year and month, and boards inside a board sit inside its tile. **Recent** lists the boards you opened last.
- **`+ N more`** on a board tile unfolds the tile in place: it grows over the map and shows every board inside it as chips, the boards straight inside first, then deeper boards grouped under **Inside <board name>**. With more than 12 boards a **Filter boards** field appears in its header, and a match keeps the boards above it. It shows up to 300 chips; past that it says how many more and asks you to type to filter. A chip opens its board, F2 renames it, and a right-click gives the tile menu (Rename, Move up a level, Delete board… and the rest). Arrow keys move between chips and Enter opens one. Esc, **Show less**, a click outside, a pan or a zoom fold the tile back; with a chip's menu open, Esc closes the menu first. A tile or chip menu takes the keyboard when it opens (right-click, the menu key or Shift+F10): arrows, Home and End move in it, and Tab closes it and moves on. After a board is deleted from the unfolded tile, the next board in it has the keyboard. A wheel inside the unfolded tile scrolls it. A rename, or the map laying out again after a background refresh, keeps the tile unfolded with its filter and scroll; it folds only when its board leaves the map. When the map is zoomed far out, a press where the chip would be opens the tile's own board.
- Pages nest by their titles, the way Roam's namespaces do: `Projects/Alpha` is inside `Projects`. At the top level a page with up to six diagrams and nothing under it shows its tiles; a bigger page, or one with pages under it, is a card with up to four previews and its counts (`14 diagrams · 5 sub-pages`). A namespace with no page of its own is dashed. While the map is open, the card counts on tiles and chips follow changes made elsewhere within a few seconds, read only when Roam is idle.
- Click a page card, a chip or a page header to open that page inside the map. It shows the page's diagrams, then its sub-pages as cards, then the sub-pages with no diagram yet as small chips (24, then `+ N more`). The title becomes a breadcrumb (`All diagrams › Projects › Alpha`); click a crumb to go back to that page. Shift- or Cmd/Ctrl-click a page opens it in the right sidebar; Alt-click, or **Open page** in the toolbar, opens it in Roam's page view (**Create & open page** for a namespace).
- A page opens near the top of the map with its tiles at full size. Zoomed far out, each tile keeps its name. A board with no cards says **Empty board**, and a board whose block has been deleted says **Its block is gone**.
- **New sub-page** (inside a page) makes a page under it and selects it in the level. When the page already exists the button says **Open** and enters it. **New diagram** adds an Untitled board at the end of the page you are in, making the page first for a namespace; at the top level it uses today's daily page. Both stay in the map: the new tile is selected and its name is ready to type. Enter keeps the name, Esc keeps Untitled, and an empty name is refused. Right-click empty space in a page for **New diagram here** and **New sub-page**. F2 on a selected tile, or **Rename** in its menu, renames a board in one undo step. There is no New page at the top level: make the page in Roam, then use the **Go to <page>** chip, which enters the page Roam shows under the map.
- Click a tile to open that board full screen, in place: the Roam page under the map does not change. The tile grows into the board, Back brings the map back on the page it was on, with that tile focused, Forward opens the board again, and reloading Roam reopens the board that was open. Cmd/Ctrl-click or Shift-click opens it in the right sidebar; Alt-click goes to its block in the page.
- **Tile menu.** Right-click a tile, or a chip in an unfolded tile: Open, Open in sidebar, Go to block, Rename, Move up a level and Move out to page (nested boards only), Convert to Plexus board (Roam diagrams only), Copy block reference, and, after a divider, **Delete board…** (Plexus boards only).
- **Move up a level** takes a nested board out of the board that holds it, into the board (or the page) one level up, and names that place beside the item. The board lands next to the board it came from. Two or more levels deep, **Move out to page** puts it straight on the page. Each move is one undo step, and focus stays on the board.
- **Delete board…** first reads the board once and shows what the delete does. It counts the cards, sections and arrows that go, the boards inside with their cards (a board under a card's child rows counts too), and the blocks in all. Cards are counted the same way everywhere: the tile, an unfolded tile's chips, the dialog and the library's board cards all count section members as cards, and sections, boards inside and arrows not. It says how many cards only point at a page or a block elsewhere (the card goes, the page or block stays), and how many blocks elsewhere link to the board or to something in it (**Show** lists up to ten). Roam turns each link to the board, or to a card in it, into plain text, shortcuts and embeds included. Undo puts the links back, except ones edited since the delete; above 500 links it puts back the first 500. **Cancel** has the focus, Esc cancels and Enter never deletes. A board of 25 blocks or more, or with a board inside, has a button that reads **Hold to delete** and the block count, and deletes only after a one-second hold; the hold lets go when the window loses focus. If the board changes while the dialog is open, nothing is deleted: the dialog shows the new numbers, says the board changed, and asks you to confirm again. The delete is one Roam write. The tile fades and focus moves to the next tile in its group, or the one before it, or else to the tile that held the board. For 12 seconds the toast offers **Undo**, which rebuilds the board with the same blocks and puts those links back; a large board comes back in steps, with progress in the toast. Undo brings back the blocks with the same ids, text, order and layout, but not their created and edited times or their authors: Roam stamps new ones. If Undo stops part way, the toast says how far it got (`Restored 75 of 301 blocks`) and offers **Retry**. Each delete keeps its own Undo, and any other message shows as a second line under it. If you close the map while an Undo is offered, the Undo moves to a toast on the page. A toast on the map or a board moves up when another extension's bar covers the bottom of the window, so Undo stays clickable. After Undo, focus goes to the board's tile. A board over 2,000 blocks, or with Roam's own diagram shapes, has no Plexus Undo (the dialog says so), and only Roam's Cmd+Z right after brings it back. When Roam's Cmd+Z brings a board back, the open map shows it again. The board's place, view and other saved state on this device are kept while Undo is offered and forgotten when the 12 seconds end without an Undo.
- Back and Forward walk the pages you visited in the map. Esc clears the search, then goes up one page, then closes the map at the top. The close button, the sidebar entry and the top bar button close the map in one step from any page.
- Type to search titles, pages and dates (`dec 2026`). The search keeps its text from page to page; inside a page it counts the matches there and in the whole graph. Arrows move between tiles, page cards and chips, and Enter opens the focused one.
- Drag a tile onto another board to move it in, onto a page (a page card, a chip or a crumb) to move it there, or onto empty space inside its board to move it out. Dropping on a namespace makes its page. One Undo is offered for 10 seconds. Diagrams that still have Roam's own shapes cannot take a board until they are converted.
- **Arrange a page by hand.** Inside a page, drag tiles, stacks and sub-page chips to place them. They snap to their neighbours, hold Alt to turn snapping off, and a drop never overlaps another tile. Esc cancels a drag. The first drop keeps every other tile where it is. **Tidy up** goes back to the automatic layout and offers an Undo. The top level always stays automatic. Dropping a board tile on another board tile still moves it in. The arrangement is saved in an extension setting, not in blocks (see below).
- **Board finder.** Rest the pointer on Plexus Diagrams in the left sidebar (a quarter second) or on the top bar button (a little longer) for a finder: search, recent boards and every diagram as a tree by page and namespace, with the board you are on marked. Arrow keys, Enter and Esc work, and Open map opens this map. The tree has guide lines, remembers the branches you fold and opens on the path to the board you are on; search lists matches with their path, and you can sort by outline, title or recent. A board linked from another page shows there too, with ↗. The chevron after a board's breadcrumb opens the same finder under the header (Switch board). It reads nothing from the graph once the map has been prepared.
- Resting the pointer on a tile or a finder row for a moment prepares that board: it reads the saved picture and the board's block. It writes nothing and starts no watch.
- Opening the map, and moving between its pages, reads the graph and writes nothing; only New sub-page, New diagram, Create & open page, a rename, a move, Move up a level and Delete board… write. Arranging a page writes one extension setting, saved a moment after a burst of drops. The map's index is built in memory once per session, after the first board on the page has loaded; none of the index is stored on the device. Settings, **Plexus Diagrams in the left sidebar**, removes the entry, and **Plexus Diagrams button in the top bar** removes the button; either, both or neither can be on.

**Plexus Diagram: Convert all Roam diagrams to Plexus boards** (Commands sheet) converts every diagram that is not a Plexus board yet. It first shows how many diagrams it found (with shapes, empty), how many writes it will make and how long that takes, and what it skips (diagrams you restored to Roam's view on purpose). It then converts one diagram at a time, about 600 writes a minute so Roam's sync keeps up, and **Stop** finishes the one in hand and leaves the rest. Roam's own diagram data is not touched: **Plexus Diagram: Restore native diagram** still works on each board.

## Commands

Every command starts with **Plexus Diagram:**, and most act on the board you are on, so open the board or focus a block on its page first. No command has the same name as a Roam Plexus command (theirs start with **Plexus:**). Before 3.57.0 these commands started with **Plexus:** too. Roam stores hotkeys by command name, so a hotkey you set on an old **Plexus:** command has to be set again on its **Plexus Diagram:** name in Roam's hotkey settings.

**Command palette** (Cmd+P or Ctrl+P) has three entries, so the palette stays short:

| Command | What it does |
|---|---|
| Plexus Diagram: Commands… | Opens a sheet with every command below and keeps the block you had focused |
| Plexus Diagram: New whiteboard here | Creates `{{[[diagram]]:Untitled board}}` under the focused block and opens it |
| Plexus Diagram: All diagrams | Opens the map of every diagram at the top level, or closes it. See [All diagrams](#all-diagrams-the-atlas) |

**The command sheet.** Plexus Diagram: Commands…, or **Commands…** at the top of a board's More menu, opens a sheet titled **Plexus Diagram**. The caret is in its search field, **Search Plexus Diagram commands…**. The commands sit in groups: Board, View, Export, Convert and repair, PDF, and Settings and help. With the field empty, the last three commands you ran come first under **Recent**. Typing filters every group by the command's name or its group's name, and the first match is picked; ArrowUp and ArrowDown move, Enter runs the picked command, and Esc or a click outside closes the sheet. The sheet shows each name without the **Plexus Diagram:** part; rest on a row to see the full name. Keys typed in the sheet never reach Roam or the board, and Tab and Shift+Tab move between the field and the rows without leaving the sheet. When it closes, focus goes back where it was, for example the block you were editing or the library's search field. The recent list is kept in this browser (`plexus-diagram:recent-commands`).

**Slash menu and the command sheet.** Type `/` in a block and then the name, or pick it in the command sheet:

| Command | What it does |
|---|---|
| Plexus Diagram: Enhance this diagram | Turns a native diagram into a board. Its nodes become cards, groups become sections, and edges become connections |
| Plexus Diagram: New whiteboard here | The same as the palette entry |
| Plexus Diagram: Restore native diagram | Gives the block back to Roam's own diagram view. Nothing is deleted, and the choice sticks |
| Plexus Diagram: Fullscreen this diagram | Opens the board full screen, or leaves full screen. Esc also leaves |
| Plexus Diagram: Export board as SVG | Downloads the board as an SVG picture, with its tone and grid (Settings, Export background) |
| Plexus Diagram: Export board as JSON Canvas | Downloads the board as an Obsidian `.canvas` file |
| Plexus Diagram: Refresh static picture | Writes a new static picture for a board that has Keep a static picture on |
| Plexus Diagram: Copy board as text | Copies the board to the clipboard as a Markdown outline. On each level the cards come before the sections, so a section's heading holds only its own cards. A block reference prints the text of the block it points to, two levels deep; an alias keeps its label, and a block that cannot be read prints `(block reference)` |
| Plexus Diagram: Parse PDF | Parses the PDF in the block into headings, lists and tables you can insert. See [Parse a PDF](#parse-a-pdf) |

**Commands sheet only:**

| Command | What it does |
|---|---|
| Plexus Diagram: Add page… | Searches for a page and adds it to the board as a page card |
| Plexus Diagram: New drawing here | Creates a Roam drawing and a card on the board that refers to it |
| Plexus Diagram: Resurface here | Inserts the resurface button, `{{[[plexus-resurface]]}}`, under the focused block. On a daily page it lists cards from earlier days. Needs Settings, Resurface |
| Plexus Diagram: Move PDFs to their own pages | Moves each PDF card's block to a page of its own and leaves a link to that page on the board. It shows what it will move first, works on this board only, and is one undo step |
| Plexus Diagram: Fold tables under captions | Puts each table card under a folded caption block |
| Plexus Diagram: Fold queries on this page | Puts each `{{query}}` on the board's page under a folded caption block. Queries inside diagrams are left alone |
| Plexus Diagram: Fold sections in the outline | Folds the section blocks in Roam's outline, so it does not list every card. It shows a count first, works on this board only, and is one undo step |
| Plexus Diagram: Unfold sections | Opens those section blocks again |
| Plexus Diagram: Find related to the selected card | Runs Roam's search on the selected card's text and shows the results in the library |
| Plexus Diagram: Toggle ref arrows | Shows or hides the faint arrows that references between cards draw |
| Plexus Diagram: Copy speed report | Copies a short text report of the slow moments Plexus has seen in this tab (200 ms or more) with what caused each, how your pans, zooms, drags and typing went, causes that repeat on a timer, and built-in functions another extension has replaced for the whole page. See [Remembering](#remembering) |
| Plexus Diagram: All diagrams | The same as the palette entry |
| Plexus Diagram: Open the library | Opens the board's library in the side panel. See [The library](#the-library) |
| Plexus Diagram: Convert all Roam diagrams to Plexus boards | Converts every diagram that is not a Plexus board yet, one at a time, after showing the counts. Stop leaves the rest as they were |

**Block menu.** Right-click a block's bullet. Each row shows only on the blocks it fits:

| Command | What it does |
|---|---|
| Plexus Diagram: Enhance | On a diagram block, the same as Enhance this diagram |
| Plexus Diagram: Show on board | On a block that is a card on a board, opens that board with the card selected |
| Plexus Diagram: Add to board… | Adds the block to a board you pick, as a `((ref))` card |
| Plexus Diagram: Parse PDF | On a block with a PDF, the same as the slash command |
| Plexus Diagram: Mark image region | On an image block, marks a region of the picture that a card or an arrow can point to. See [Regions and views](#regions-and-views) |

## Surfaces

An enhanced board keeps Roam's diagram controls and adds to them (the 1.3 native set: the rail, Edit Block, the Properties panel (now Style in the side panel), and the note-card hover).

![The same board in a dark Roam theme](https://raw.githubusercontent.com/Svyk/plexus-diagram/v3.39.1/docs/img/board-dark.png)

- **Rail.** The vertical stack on the right (Settings can switch it to a horizontal bar): zoom in, zoom out, fit view, Toggle Minimap, Save PNG, Open outline in sidebar, Edit Block, Maximize, the zoom percent, and the version badge. Edit Block opens the diagram block's text. Esc returns to the board. The badge opens this version's changelog from the bundle. No network.
- **Style.** In the side panel's Tools list. It edits the selection: text, title size, title color, title fill, area fill, fill, border, edges, and sections. Reset default clears that selection's overrides. Background, on the board, sets this board's pattern and tone.
- **Board bar.** The top row: Back, breadcrumbs, Library and a plain +, Info, graph links, Find, and More. **Library** opens the [library](#the-library) in the side panel and shows pressed while it is open; a small dot marks it until you first press it on this device, and on a narrow board only its icon shows. The **+** opens the Add menu (the same grouped menu as a right-click on empty board) under the button. Back is the first control and returns to where the board was opened from: the map, the parent board or the page (it hides when there is nowhere to go). The page crumb goes up to that page in the map; Cmd/Ctrl-click opens the page in Roam, Shift-click in the sidebar. The last breadcrumb and the bar's bottom edge take the board's own color. More starts with **Commands…** (the command sheet, with its palette name under it) and holds export, Copy board link (a link that opens this board), templates, snapshots, background, dock position and a Views submenu (Gallery, Timeline, Graph); the same Views submenu is in the canvas right-click menu. Hovering any control shows a tooltip with its name, shortcut and a one-line description (Settings, Hover tooltips and Tooltip delay). A selection shows a context bar: colors, align, distribute, and, for a connection, direction, route, dash, weight, and label. Toolbar layout in Settings: Split (default, tools in the dock), Classic (tools in the top bar, as in 2.1), or Dock only (the bar appears when the pointer is near the top edge).
- **Export as references.** **Copy as references**, next to **Copy as outline** in the Export menu and the board menu, copies the selection, or the whole board, as a nested list of `((block))` and `[[page]]` references in reading order, ready to paste into a Roam outline.
- **Export pictures.** More, Export, **Export as SVG** or **Export as PNG**, the rail's **Save PNG**, and **Copy selection as PNG** on cards draw the board as it looks: its tone and its dots, lines or grid as they show at 100 % zoom, over the whole picture, lined up with the cards as on screen. Plain and Flat grey give the tone only. Arrows go under cards and over sections, an uncoloured section has no fill (and in dark mode no section has a fill), a card that is only a block reference shows that block's text, and a mind map node that is a block reference shows the block's text in a box sized for it. Settings, **Export background**, set to transparent, draws no canvas at all: only the cards, sections and arrows. The static picture (Keep a static picture) stays plain and light.
- **JSON Canvas.** Right-click the board and pick **Import JSON Canvas…** to turn an Obsidian `.canvas` file into a nested board: text, file and link nodes become cards, groups become sections, edges become arrows. **Export as JSON Canvas** (More, or the palette) saves the open board as a `.canvas` file.
- **Panel.** Library opens the side panel, to the left of the rail, 420 px wide by default; Cmd+Option+\ opens and closes it. Library and Info are always on top; the other tabs (Related, Calendar, Contents, Trails, Changed, Boards, Style) are in a Tools list, and the last one you used gets a button. The panel and a PDF reader share the space: both get narrower before either one closes. The [library](#the-library) finds pages, blocks, days, PDFs, pictures and boards and shows them as cards to drag onto the board; [Calendar](#the-calendar) shows the graph's daily pages as a month. **Cards** and **Calendar** at the top of those two tabs switch between them. Related lists what the selected card links to and what links to it. Info (also the I key) shows the card or the board. Boards lists saved views: a small map, Go, Copy ref, Rename, and Delete. Go restores the camera and writes nothing. Contents lists the board's sections, landmarks, trails and saved views in outline order; click a row to fly there. The outline in the sidebar is the same canvas, not a second copy of the bullets.
- **Tool bar.** The floating bar on the board's left edge (Settings, Tool dock position, can put it at the bottom or top): Select (V), Hand (H), Card (N), Text (T), Sticky (S), Shape (R), Mind map (O), Section (G), Board (W), Table (B), Connect (C). A standard board shows all the tools (12 with the Task tool on); a short board folds the last ones into **More tools**, which shows the tool you have armed. Every create tool shows where its object will land, at real size, before you click. The active tool has a sliding highlight; double-click a tool to lock it (padlock). With Card, Sticky, Section or Shape active the bar shows that tool's options beside it: with nothing selected a color, look or shape sets the next item you create (kept in memory only); with a selection it restyles the selection. Position, shape, labels and size are in Settings; a board can pick its own position from More, Dock position for this board. Esc puts an armed tool down, Connect and Hand too, and returns to Select before it leaves the board; while a tool is locked, Esc clears the selection first and then unlocks the tool. Below zoom 0.2 the bar keeps Select, Hand and Board. Hide it with Show tool palette.
- A note card is a plain block. Hover shows Color, Expand, and References.

![The tool dock with the Card tool active: colors and the Block or Card look](https://raw.githubusercontent.com/Svyk/plexus-diagram/v3.39.1/docs/img/palette.png)

## Using the board

| Do | How |
|---|---|
| Pan | Drag empty board with any of Select, Hand or Connect; trackpad scroll, Space + drag, middle-drag |
| Zoom | Pinch or Ctrl/Cmd + scroll, `−` / `+`, click the % to reset, Shift+1 fit all, Shift+2 fit selection. Zoom keys keep the selected card in place; on a board too large to fit, Fit all shows the busiest area and offers Fit all for the whole board. |
| Select | Click; Shift-click to add; Shift-drag on empty board for a selection box (Settings, Drag on empty canvas: Select makes every empty drag a box); Alt-drag lasso; Cmd+A |
| New card | Double-click empty board, or N. Type right away; an empty new card disappears when you click away |
| Edit a card | Double-click or Enter. Roam's own editor opens in the card. A page card edits in place: same size and look, the cursor lands on the row you clicked, Esc returns to the same view. The card keeps its size while you edit, and its arrows stay attached; the editor fills the card and the card grows only if your text is taller. Esc to finish. Or click the text of the one selected card: the caret lands where you clicked (Settings, Edit with one click, makes the first click edit). The pointer is a text cursor wherever a click would edit. When the edit ends, a card you have not sized by hand fits its text, and cards it would cover glide down or right; one Undo puts it all back. |
| Open | Click a `[[link]]` in a card to go there (Shift-click: sidebar). An alias in a card that links to a Plexus board opens that board in place (Settings, Board links open in place). Context bar: Open in sidebar |
| Move / resize | Drag a card (from anywhere, links included); drag the right edge, bottom edge, or corner. Alignment guides snap to neighbours. The Hand tool moves cards and resizes too: drag a card to move it, a grip to resize, empty board to pan (Space-drag always pans). Page cards have a wide grip band and a corner above the scrollbar. Grips, connection dots and arrow-end handles keep the same size on screen at every zoom. Dragging a card's height fixes it (pin dot on the bottom grip; double-click the grip to fit the text again). You can resize the card you are editing. |
| Section | G, then drag (or click for a default size). Cmd+G wraps the selection. Drop cards in and out of sections. A section grows to contain a card moved or resized past its edge (24 px padding, cascading through nested sections) and pushes the sections in its way, in the same undo step (pinned items never move); Fit to contents shrinks it, and Auto-fit in the menu turns it off for one section |
| Connect | Drag from a card's port (the dots on its edges) to another card or section. Drop on empty board to create a new linked card. C turns the whole card into a handle. A release over an image ends on the image card, or on a region when you release over its outline. Hold ⌥ while releasing over an image to mark a new region as the end: the end stays at the pointer, drag a box or a pen stroke on the picture (P switches, and the choice is remembered), and the region and the arrow are written together (Esc cancels, nothing written). With the Connect tool, ⌥-drag on a picture starts a region the same way and the arrow then starts from it; click where it should end. A hint "⌥ to mark a region · P switches pen" shows while the arrow is over an image. Deleting that arrow also deletes the region when nothing else uses it |
| Text | T for a free heading on the board (16/24/32/48) |
| Sticky notes | S, then click the board. A sticky is a real Roam block in a coloured note: drag the header bar to move it, click once in the note to type (tags, images, links, refs and the slash menu all work), drag a corner or edge to resize. The header has a colour dot (pick one of ten) and a minimize toggle that folds the note to its header; the choice is saved with the note. Stickies persist: there is no close button, and an empty sticky stays. Delete (or the menu) removes one, and Cmd+Z brings it back |
| Nested board | W, then click or drag; or select cards → **Move into new board**. Double-click a board card to go inside; the breadcrumb (`Parent › Child`) and Esc take you back up. Drag a card onto a board card to move it in. A new sub-whiteboard, from W or from Add, Sub-whiteboard, leaves you on the board with the new board selected and its name ready to type; Cmd+Z in the untouched name removes it. A drag draws the board at the size you drew. The first crumb is the page the board is on (a daily note shows its date). Click the current crumb to rename the board you are in; a board with no name shows its first card's text. |
| Drag from Roam | Drag any bullet from the outline or sidebar onto the board to add it as a `((ref))` card |
| Right-click menu | Right-click empty board, a card, section, text, connection, or a multi-selection. The board menu (toolbar More) has export, fold all, journals, background. The empty-board menu is an **Add** menu in groups: Card, Task (with the Task tool on) and Chat; Upload files, Journal, Calendar and Page; Text, Sticky, Shape, Mind map, Section, Table and Drawing; Sub-whiteboard, Whiteboard shortcut and From template; then Paste. Rows with choices open a submenu, and typing filters every row, submenu rows included |
| Page cards | Add page… in the canvas menu searches for a page; dropping a page from the left sidebar does the same. A page card shows the title as a header (click opens the page, Shift-click the sidebar) and the whole outline, scrolling inside the card. Click a row to edit that block. A row that holds a board shows it as a small map with its title and item count (a one-line chip after four, and for the board you are on, "this board"); click opens it, Shift-click opens it in the sidebar. A row Roam cannot render shows its raw text. Roam's right sidebar title, links inside blocks and search results carry no drag data, so they cannot be dropped |
| Arrows to blocks | Drag an arrow end over a page card: the row under the pointer lights up and the arrow connects to that block with a `((ref))` (so it shows in Roam's backlinks); the title connects to the page. The end follows the row when the card scrolls and shows a marker at the edge when the row is out of view (click it to scroll there). Select an arrow to drag its end handles; the arrow menu has Connect to the page instead. The arrow continues into the card and its head stops beside the row; the row keeps a mark in the arrow's color. Hover either one and both light up; a row scrolled out of view becomes a pill at the card edge (click it to scroll back). |
| Drop chute | Section menu, **Make a drop chute**, or **Make a drop chute for the selected section** in the command sheet. See [Drop chutes](#drop-chutes) |
| Drop on a child row | Drag a card over another card's child row (a folded card unfolds after half a second). The row lights up and the dragged cards turn see-through; drop to add each card's ref as the row's last child: `((uid))` for a note or block card, `[[Page]]` for a page card. The cards snap back. One undo step. Hold Shift to move the card instead |
| Ref arrows | `[[page]]`, `#tag`, `((block))` and `Attr::` refs in note cards and child rows to other cards on the board draw as faint arrows; a followed tree draws parent-to-child lines the same way. Toggle Ref arrows in the board menu. Boards over 400 items draw none. Pin ref arrows on a card's context bar turns up to 20 of them into connections, in one undo step. Drawing them writes nothing |
| Card properties | Board menu, Card properties: pick up to six `Name::` attributes to show as read-only chips on cards at detail zoom. Only the board's own pick is written; values are read only for cards on screen |
| Add to Desk | Card menu, Add to Desk puts the card's page or block on Roam's Desk, the same way Roam does. Roam must have made the Desk page once |
| Query filter | Use as filter on a query card keeps the cards whose block or page is in the query's results bright and dims the rest. It reads again after a save in this window. A pill names the filtering card; Stop filtering ends it. One filter at a time. Nothing is written |
| Calendar | Panel tab Calendar: the graph's daily pages as a month. Click a day for its page, its blocks and the pages made and edited that day; drag a day or a run of days onto the board. See [The calendar](#the-calendar). Looking writes nothing |
| Fullscreen tabs | Boards opened while fullscreen become tabs above the board bar, up to 9. Cmd/Ctrl+1 to 9 switch tabs; the list returns next time, per graph, stored on this device only |
| Touch | Pinch to zoom, two fingers to pan, long-press (half a second, still) for the menu, 44 px grips under a coarse pointer. Phones stay off with Disable on mobile |
| Highlighter colours | A card with `#bg-blue` or `#[[bg-blue]]` uses that colour when the colour highlighter is installed. A fill set on the card wins until you clear it. The colour picker's gear, Write as highlighter tag, stores one `#[[bg-name]]` in the block and clears the fill. One undo restores both. Hex, darker, and lighter stay on the card only. `#c:red` still colours text inside the card. |
| Card children | A card with child blocks shows only its own block and a ▸ N badge. Click the badge to open the children as an editable outline in the card (remembered per card); hover it to peek. The card menu has Spread children as cards: one card per child with an arrow back, in one undo step |
| Connections in Roam | A connection block (under a board's Connections) gets a small chip in the outline, the sidebar and linked references: "A —label→ B · on Board". Click it for a preview with a map of the two cards, the arrow and the target row; Open on board selects the connection (inside a nested board too), Open in sidebar opens the board block. Nothing is written The breadcrumb Roam draws above a connection block (in linked references and when zoomed into the block) opens the same preview on a plain click, with a ▦ mark; Shift, Cmd and Ctrl clicks keep Roam's behavior. The preview opens under the chip, else above or beside it, and never covers the chip or the block line |
| Duplicate | Alt+drag (Alt+Shift+drag makes `((ref))` cards) or Cmd+D |
| Copy / paste | Cmd+C, Cmd+V paste as `((ref))` cards, Cmd+Shift+V as copies (also from another board); pasted text becomes cards (bulk adds stop at 45 cards, so Roam's 50-change undo can reach them); pasted images upload and become cards |
| Move by keyboard | Arrows nudge the selection 1 px (Shift+Arrow 10 px); Alt+Arrow selects the nearest card in that direction (Alt+Shift+Arrow adds); Tab and Shift+Tab step through the outline order |
| Fold | Cmd/Ctrl+Alt+Enter folds or unfolds the selected cards |
| Pin | Pin (context bar or menu) locks a card, section, or text in place |
| Focus | F fades everything except the selection and its connections; Esc leaves |
| Quick look | Q shows the selected card and its children in an overlay. On a picture card it opens the picture viewer (see Pictures) |
| Present | P steps through the sections in outline order (arrows or Space, Esc to exit) |
| Expand outline | M (Expand outline) on one note, block, or page card lays its children out as cards around it, up to 24 branches. The card menu has the same action, Expand as mind map |
| Mind map | A note or block card can show its outline as a mind map: card menu, **Show as mind map**, and **Show as card** to go back. The card is the root and its child blocks are the nodes. Click a node to pick it. Tab adds a child and Enter a sibling below (Shift+Enter above); F2 or typing edits the node. Fold a node with Roam's own collapse and it shows a count bubble. Drag a node onto another to make it a child, or between two nodes to reorder; pressing the root moves the whole map, Esc during a drag puts the node back, and a drag on empty space inside a map pans the board. With a tool armed, a press on a node uses the tool, so Connect draws an arrow from a node. **Rotate mind map** flips it between horizontal and vertical, and **Copy branch as outline** on a node copies its branch as Roam text. A node that is only a block reference is sized for that block's text. The Mind map tool (O) drops a new map where you click |
| Shapes | Add, **Shape**, the Shape tool (R), or a text item's menu: a gallery of 35 shapes, 15 shown and the rest behind **Show more**. Style has the border width (thin, regular, thick), the line (solid, dashed) and the text alignment. The Shape tool shows the shape at its real size before you click; a click places it and a drag draws it |
| Whiteboard shortcut | Add, **Whiteboard shortcut…** picks a board and puts it on this one as a card. The card shows the board's name, its page, a picture and what it holds. **Open** goes in through it. If the board is deleted, the card says so and offers **Remove shortcut**. A board cannot hold a shortcut to itself. Drag a board from the Boards panel or the board finder onto the board to make one |
| Upload files | Add, **Upload files…** picks up to 20 files at once (images, PDFs, video, audio, text and other files). They land in a row, at the click for the canvas menu or to the right of the content from the toolbar, and one Undo removes them all. A text file keeps its first 8,000 characters, and the toast says when it cut one or left files out |
| Journal and Calendar | Add, **Journal** adds today, yesterday, this week or **Pick a day…**. **Calendar…** adds a range of daily pages, with presets (This week, Last 7 days, This month, Last month), a Start and an End, and a Grid or a month calendar. **Only days with notes** leaves out empty days, and **Keep up to date** makes the board follow the range as days pass (this week, or the last days up to today). One insert adds at most 92 days; one Undo removes them. The dialog remembers its choices on this device, shared with the Calendar tab, and has **Weeks start on Sunday** |
| Chat | Add, **Chat** asks AI about the selected cards, or the whole board when none is selected, in the Ask AI window. It sends the first 60 cards in reading order. **Add as card** in the answer window puts the answer next to those cards. It needs the Live AI Assistant extension; without it the item is off and says why |
| Turn into sub-board | Section menu, **Turn into sub-board** moves the section's cards into a new board that takes the section's place and name. One Undo puts everything back |
| Background | The Background button picks a pattern (dots, lines, grid, plain) and a tone for this board; Use as default saves it for every board. The Flat grey canvas replaces only the default pattern and tone, never a board's own |
| Delete | Delete/Backspace. The toast offers Undo; Cmd+Z / Shift+Cmd+Z are Roam's own undo and redo |
| Search | `/` filters the board and steps through matches |
| Library | **Library** in the board bar searches pages, blocks, days, PDFs, pictures and boards and shows them as cards; drag one onto the board, or click it to add it. Its Related tab lists what the selected card links to and is linked from. See [The library](#the-library) |
| Linked references as cards | On a page or block card, the menu's Add linked references as cards turns every block that references it into a `((ref))` card, so you can sort the backlinks on the board. Flat puts them in one grid beside the card; Grouped by page makes one section per page, titled with the page name. The new cards go to the right of anything already beside the card. When the card is in a section, they go into that section, which grows to hold them, unless growing would cover something beside it or the section does not grow (fit off); then they go outside it and keep clear of it. Blocks already on the board and blocks inside it are skipped. Up to 22 cards and sections in one undo step (fewer if auto-fit must also move cards in a crowded section); the toast says how many were left out |
| Save view | More → Save view…, or Shift+V, stores the camera as one view block. With cards selected, the context bar saves a view of that selection. The Boards tab lists the views. Go restores the camera and writes nothing |
| Connection why | Double-click a label to set the label and a why note. Enter saves both. The outline chip adds because. Shift+T opens a memory lane. The links menu can suggest shared references. Plexus Commands can insert a resurface button. Double-click an arrow to edit its label in place on the arrow; boards with Ask why on a new connection open the why note instead. |
| Public API | `window.PlexusDiagram` lists boards, opens a card or a saved view, adds cards, sections and arrows, and returns a small PNG of a board. |
| Roam Plexus on a board | A block ref of a Roam Plexus region shows the caption, a crop, Open drawing, and Open in sidebar. Without Roam Plexus the card is an ordinary block ref |
| Ink snapshot | Finishing a pen drawing saves a picture of the circled area, with the cards and pictures under it, into the ink block as `![Ink sketch](…)`, so outlines, references and arrow blocks show it. One undo takes back the drawing and its picture. **Refresh snapshot** in the ink card's menu does the same for an older drawing. Text exports still say Ink sketch |
| Drawing on a board | A block ref of a Roam drawing shows the picture. Regions lists its regions and adds a reference. New drawing here creates the drawing and the reference. The drawing block stays where it is |

The context bar above a selection has 10 colors for cards, sections, text, and connections; connection direction (→ ↔ —), flip, route (curve, straight, elbow), dashed line, weight, label, and notes.

### Drop chutes

A drop chute is a small pill that sends cards to a section far away on the board. It shows the section's name and colour, and in the outline it is a block that refers to the section.

- Drag cards onto the pill: they land in the section at free spots, in reading order, in one undo step (up to 14 at once). A section bound to a tag or an attribute tags them, and a section that fits its contents grows, as a drag does. Locked or pinned cards, sections and other chutes stay put.
- The tool dock lists the board's chutes; drop a card on an entry there.
- Hover a chute to see a dashed line to its section; click it to go there, and **← Back** returns for 8 seconds.
- The small number on a chute counts the cards sent through it since the board was opened. It is not stored.
- If the section is deleted, the pill says **Section missing** and offers to remove the chute.

### What it means in Roam

| On the board | In the graph |
|---|---|
| Card | A child block of the board: a note (its own text and children), a `[[page]]`, a `((block))`, an image, or a nested `{{[[diagram]]:Title}}` board (its own cards are its children) |
| Section | A block whose children are its cards. Title it `[[Root cause]]` and the section, with its cards, appears in Root cause's linked references |
| Connection | A block under the board's collapsed **Connections** child, reading `[[Seal failure]] → causes → [[Leak]]`. Both ends get a backlink. Its children are notes on the connection |
| Graph links (dashed) | Existing references and attributes between cards on the board, drawn automatically and colored by relation. Toggle with **Links** (Off / Attributes / All) or L |
| Write to graph | On a labelled connection, writes the attribute to the source: `causes:: [[Leak]]` on page Seal failure (a child of the block for block cards). When the source already has that attribute, the link is added to it (`Owner:: [[A]] [[B]]`, or a new child under a bare `Owner::`); a link that is already a value writes nothing and says Already in the graph. `roam/meta` and other pass-through attributes are refused |
| Layout | Position, size, and color live in each block's hidden properties (`:block/props`), so they move with the block and undo with Roam's undo |
| Background | A board's pattern and tone are `bg` and `bgColor` in the board block's properties; without them the board uses the default from Settings |
| Pinned, fit | `pinned` on an item locks it; `fit:false` on a section opts it out of auto-fit. Both are properties on the block |
| Badges | The small counts on a card (references, boards, open and done TODOs) are read from Roam and never written |
| Pan and zoom | Stored per device in local storage. Opening, panning, and zooming write nothing to the graph |
| Shape | A text item with `shape` in its properties (and `borderWidth` as `regular` or `thick`, and `borderStyle` as `dashed`, only when set). Text alignment is the item's `align`. Thin and solid are the defaults and are not stored |
| Mind map | `plexus.mind` on the card's block, `{}` for a default map; only `dir` (`down` for vertical), `spacing` and `colors` are stored when they differ. The nodes are the block's own child blocks, so folding a node is Roam's own collapse |
| Whiteboard shortcut | A card whose block text is `{{[[embed]]: ((board))}}`, with `shortcut` in its properties so a deleted board still reads as a shortcut |
| Hand-arranged map | Not in the graph. See [Remembering](#remembering) |
| Followed source | `follow` in the board's (or a section's) properties names the source. Each placed card keeps its source key. Cards you delete or mark Don't bring back are remembered on the board so they stay away |
| Bound section, lane | `bucket` (a tag or `Name:: value`) or `attr` with its band order, in the section's properties. The value itself is written on the card's block |

## The library

**Library** in the board bar, or **Plexus Diagram: Open the library** in the command sheet, opens the library in the side panel. It finds things in your graph and shows them as cards you can drag onto the board.

- **Before you type.** The library shows **Recent**, then **For this board**: up to 12 pages and blocks that a few cards on the board link to and that are not on the board yet. It reads them in the background after the list shows. An empty section is left out.
- **Search.** Type in **Search the library…**. The chips under it (All, Pages, Blocks, Days, PDFs, Pictures, Boards) narrow the results to one or more types; All clears them. Rest the pointer on a chip, or reach it with Tab, and a tooltip names it and says what it shows. On a narrow panel the chips show icons only. **Pages** with an empty search lists recent pages; **Blocks** alone asks for a word. **Cards** or **List** switches the view, and the choice is kept on this device. **Filters** holds sort, tag, days, page range, author, colour, meaning and the check boxes, with a count of the ones that are on and **Clear**. **Sort by** flips the order when you pick the same row again. Keys show at once and the results already listed narrow as you type; the search itself runs at a pause that follows your typing rhythm. With **Boards** on, a board deleted from the map leaves the results at once and comes back on Undo.
- **Cards.** Each result is a card 144 px tall: an icon for its kind, the title, a few of its lines, and a foot line with where it lives and how long ago it changed. A block card shows its text with its page in the foot; a day shows its date and first lines; a picture fills the card with its name in a corner; a board shows a small map and its card count; a PDF shows page 1 as its cover; a PDF highlight carries its colour bar. The words you searched for are marked. A card's lines arrive after the list shows, read in the background, and the card keeps its height. After you edit a page or block, its card shows the new lines within about 10 seconds. A board card counts its cards the same way as the map. The panel shows one column below 340 px, two at the default width, and three when you drag it wider.
- **On board.** A result already on the board has quieter text and an **On board** mark. A click on it takes you to its card on the board instead of adding it again; its add button says **Add again**. Rest on a card for its **+** and its open-in-sidebar button. Shift-click opens it in the right sidebar.
- **Roam Plexus drawings and shapes.** With Roam Plexus installed, two more chips show. **Drawings** lists your Excalidraw drawings with their thumbnail; adding one makes a drawing card that opens the drawing. **Shapes** lists the shapes on your `Plexus/Libraries` pages, drawn from their saved shape; adding one makes a picture card that points at the shape, so the library page stays the one copy. Space gives a quick look of either. Nothing is written to the drawing or the library page. Without Roam Plexus the chips do not show.
- **Not on this board.** The chip after the type chips hides every result that is already on the board, here and in a calendar day's lists. The foot says how many are hidden (`8 results · 4 on this board hidden`), a heading whose results are all hidden goes away, and a result you add leaves the list at once. Hidden results are not picked, added or stepped to. The choice is kept on this device (`plexus-diagram:library-not-on`).
- **PDF covers.** A cover the board already made paints at once. A new one is made only for a PDF result you can see in Cards view, one at a time, after the panel has been still for a moment, and at most 12 each time the library opens. Only a PDF kept in Roam's own file storage gets a cover; a PDF on another site keeps its icon and name, and nothing is fetched from that site. Covers stop while you pan, zoom or read a PDF. Settings, Prepare PDF covers in the background, off: the library makes none.
- **Add.** A click on a card adds it to the board as a card that points at the page or block.
- **Drag.** Drag a card onto the board. It hangs from the pointer at the size it will have on the board (up to 320 px), an outline marks where it will land (snapped to the grid when Snap to grid is on), and a line under it says what the drop will do: **New card**, **Into** a section, **Already on this board: adds a second card**, or **Not here** off the board. On the bare board a card or a stack lands in the nearest free space, clear of sections and cards, and the outline shows that place. A dropped card is one undo step.
- **Several at once.** Cmd-click (Ctrl-click) picks a card, and Shift-click extends the pick from the last one (with nothing picked, Shift-click opens the sidebar). Drag one of the picked cards and they all come, with a count. They land as a grid from the drop spot; dropped on a section, they all go into it and the section grows to fit. Cards already on the board are left out, and at most 45 new cards go in at a time: the count on the drag, the line under it (`45 of 60 new cards · 45 at a time`) and Add all's question say so. The toast says how many were added and how many were already here (`3 added, 2 already here`), and the new cards stay selected. Picks stay picked when the list repaints; a pick whose result left the list is dropped, and the foot says how many went. The foot of the list counts the results (`24 results`, or `24+ results` when there are more) and has **Add all**, which adds every result the same way; with cards picked it reads **Add 3**. Above 40 it asks first, and past 45 the question says that the first 45 new ones go in. One Undo removes them.
- **One block out of a page.** On a page or a day card each line is a block. Drag a line to add only that block as a `((block))` card; drag anywhere else on the card to add the page. **Show more blocks** shows the next ten lines in the card, and **Show fewer** folds them. A block already on the board says **On board** on its line.
- **Keys.** The caret stays in the search field, and Roam never sees these keys. Up and Down move between cards; Left and Right move a card at a time once the caret is at an end of the text. Enter adds the active card and hands focus to the board; Cmd+Enter (Ctrl+Enter) adds it and keeps focus in the library. On a page or a day card, Right at the end of the text steps into its lines; Up and Down move between them, Enter adds that block (or unfolds **Show more blocks**), and Left or Esc steps back out. With a card chosen by the arrow keys, Space opens it in Quick Look (a page, block, board or PDF) without placing it; Space or Esc closes it, and the arrows step to the next card while it is open. A space typed as part of the search stays text. Esc in the search field closes the library; on a chip or a button it closes what is open first (a list in Filters, Filters, Sort, More), then goes back to the search field. Closing the library hands focus to the board. Cmd+P (Ctrl+P) still opens Roam's command palette from the library, and Esc in the palette gives focus back where it was.
- Looking writes nothing. Adding writes the new cards in one undo step.

## The calendar

The **Calendar** tab of the side panel shows the graph's daily pages as a month. **Cards** and **Calendar** at the top of the panel switch between the library and the calendar.

- **The month.** Weeks start on Monday; click the weekday row to start them on Sunday. Days of the months before and after are dimmed and still work. Today is in the accent colour and the selected day is filled. Up to three dots show how many top-level blocks a day's page holds, a small number counts the pages made that day, and a ring marks a day whose page is already on the board.
- **Moving around.** ‹ and › step a month, **Today** goes to today, and the month's title opens a year view: twelve months, each with a bar for how much it holds. Click a month to go back to it.
- **Rest on a day** for a moment for a preview: its counts and its first lines.
- **Click a day** for what it holds, under its weekday and date: **Daily page**, **On this day** (its top-level blocks), **Created that day** and **Last edited that day** (other pages; a page made that day is not listed again as edited). Each has its count, and an empty one is left out. The rows are library cards, the same cards as the Library tab with their lines, and the Cards or List choice is shown on the day too: switching it in either place switches both. A click adds a card, a drag places it, a line drags out one block, and one already on the board says **On board**. A day with very many blocks shows its first 200 and ends with **N more on the page**, which opens the daily page in the sidebar. A day with nothing says **Nothing on this day** and offers **Add this day to the board**. Scrolling a day's rows folds the month to that week, with ‹ and › stepping a week; the title or the chevron (⌄) unfolds it.
- **A run of days.** Shift-click a second day, or sweep across days in the grid, or pick **This week**, **Last 7 days**, **This month** or **Last month**. The foot shows the count, **Calendar** or **Grid** (with **columns** for a grid), **Only days with notes**, **Place on board**, **More options…** and × to clear. **Place on board** adds the run as daily page cards in one undo step; **More options…** opens the Calendar dialog with the same run and choices. A run is at most 92 days; a longer one says `first 92 placed`. The choices are kept on this device (`plexus-diagram:calendar`) and shared with Add, **Calendar…**.
- **Drag** a day onto the board for that day's card, or drag a day inside a run to place the whole run where you drop it.
- **Keys** (with the grid focused): arrows move a day or a week, Shift+arrows extend the run, PageUp and PageDown change the month, Home or T goes to today, Enter places the run or adds the focused day, and Esc clears the run, then closes the panel. Tab reaches a day's cards (one stop per list): arrows move between them, Enter adds the card and Space opens it in Quick Look. Roam never sees these keys.
- Looking writes nothing: showing a month, resting on a day and picking days only read. A month's marks are read in the background and kept; when you come back to the tab after a minute or more, only the pages edited since are read again. A ring appears as soon as a day's card lands on the board.

## Follow a source

A board can follow something elsewhere in the graph and offer what is new there. The board never adds cards by itself: new items wait in the **Following** tray (the pill at the top right), which says what arrived and what left since your last visit. Place, drag a row onto the board, or Place all. Opening the board, panning and reading the source write nothing.

| Source | What it offers |
|---|---|
| A block's children | Each child block, as a `((ref))` card. Include the whole tree goes eight levels deep |
| A query | The blocks and pages a `{{query}}` block returns |
| Linked references of… | The blocks that reference a page or block |
| A page by headings… | One section per top-level H1–H3 heading of a page, holding the blocks under it. A block moved under another heading is marked Moved to, never moved on the board |
| Journals… | The last 1–31 days (7 by default) or this week. One column per day places each day's blocks under its daily page card |
| This board's Inbox | Daily-note blocks that cite the board, in an Arrivals strip, 20 per visit |
| Another board or section… | The cards of another board, or of one of its sections, as refs. A board cannot mirror itself or make a loop |

- **Where.** Board menu **Follow…**; on a card, the menu offers that block's children, that query, its linked references or its page by headings. A diagram written as `{{diagram ((uid))}}` (block ref, no colon) opens as a board that follows that block; nothing is written until the first edit.
- **A source per section.** Up to 8 sections can each follow their own source from the section menu. Placing writes the cards into that section. The tray keeps one group per section, then the board's own. An item two sources offer is placed by the first.
- **Left the source.** A placed card whose block left the source is marked "left the source" after two complete reads. It is never deleted or moved; Dismiss clears the mark. A partial or failed read never marks a card.
- **When it reads.** About 1.5 s after a save in this window, when the tray opens, when the window gets focus, and every 60 s, only while the board is on screen. A slow source waits while you type and reads at most once a minute while saves go on.
- **Stop following** keeps the placed cards and remembers what you chose not to bring back, so following the same source again does not return them.

## Sections that write to the graph

| Do | How |
|---|---|
| Bind to a tag or attribute | Section menu, Bind to tag or attribute…: `#reviewed` or `Status:: Review`. Dropping a card into the section writes that on the card's block (a ref card writes on the block it points to); dragging it out removes it. The write is part of the move, so one undo reverts both. Write section to graph tags every card already in it, 45 per undo step. `BT_attr` attributes cannot be bound |
| Attribute lanes | Section menu, Sub-lanes by attribute ▸ picks a `Name::` attribute. The section splits into one band per value plus none, and its cards move into their bands. Dropping a card in another band rewrites the block that holds the value (the text after `Name::`, or the child under a bare `Name::`) in the same undo step; a small drag within a band writes nothing. Pull blocks with `Name::` places the graph's blocks that have it. A value with no band shows on the card as loose; Add sub-lanes for new values gives it a band without moving the old band edges |
| Apply order to source | Selection or section menu. Reorders the real blocks under their Roam parent to the board's reading order. Only those blocks move, nothing is reparented, and the confirm names the parent. One Cmd+Z undoes the whole apply. Card positions stay |
| Keep outline order | Section menu. When the section's blocks are reordered in Roam, the section re-tidies its cards in the new order. Plexus's own apply and undo do not trigger it |

## Regions and views

An image region and a saved view are blocks under `{{[[plexus-regions]]}}`. That container is a child of the image or the board. It is not a card.

| Kind | Block |
|---|---|
| Image region | `{{[[plexus-region]]: k=img d=<image uid> f=<rx>,<ry>,<rw>,<rh>}} caption` |
| Saved view | `{{[[plexus-region]]: k=view d=<board uid> v=<x>,<y>,<w>,<h>}} caption` |
| PDF source pin | `{{[[plexus-pin]]: d=<pdf block uid> pg=<page> f=<rx>,<ry>,<rw>,<rh>}} quote` |

A PDF source pin has its own macro, so Roam Plexus (which owns `plexus-region`) never claims it. Pins sit under `{{[[plexus-pins]]}}`, a collapsed child of the PDF block. Plexus hides that row in the reading pane and in page cards. Older pins written as `{{[[plexus-region]]: k=pdf …}}` under `{{[[plexus-regions]]}}` still read and dedupe; new pins always use `plexus-pin`.

`f` is the crop as fractions of the picture. `v` is the camera. `ids=` can name up to 24 cards. Roam Plexus 0.33.0 reserves these two kinds.

Mark a region on the picture, or from the block menu. Plexus copies a block ref. Paste that ref on a daily note and the crop shows there. Save view stores the camera the same way. The image card shows a region count. Rename changes only the words after `}}`. Delete asks when another block still references the region.

| Do | How |
|---|---|
| Mark region | On an image card, Mark region, then drag a rectangle on the picture. Confirm stores the region under the image and copies a block ref. The first undo removes the region. The next undo removes the empty container |
| Mark image region | On an image block, right-click the bullet, then Extensions, then Plexus Diagram: Mark image region. Drag a rectangle and Confirm. The region is stored under the image and a block ref is copied. Escape writes nothing. The same region shows as a crop, at most 160px tall, in the outline, a block ref, an embed, the sidebar, and linked references. The crop has a 1px border and no shadow |
| Open a region | Hover a crop for a larger preview. Click opens the image on its board, zoomed to the region, or scrolls the outline image into view and pulses the region. Shift-click opens the board in the sidebar |
| Open a view | An inline view is a small map. Hover enlarges it. Click opens the board at that view and pulses the highlighted cards. Shift-click opens the board in the sidebar. The click does not write |

## PDFs

Roam's reader does the highlighting. A pdf block on the board is a card. Plexus adds the cover, highlight cards, page chips, and a reading pane beside the board.

The card cover is the page image, first page or the last page you read, with a tick for each highlight. Open opens the reading pane. Its pill zooms, fits the width, and shows the page. Tools shows Roam's toolbar, and the drawer lists highlights so you can place one on the board.

| Do | How |
|---|---|
| PDF on a board | A pdf block is a card. The cover shows the file name and the highlight count. Open reader mounts Roam's reader. Interact uses that reader. One reader is open at a time. |
| Highlight on a board | A block ref of a PDF highlight shows a colour bar, the passage or the area picture, and the page. Changing the colour tag updates the bar. A block that is not a highlight stays a normal ref. A child block under the highlight shows as its note |
| Open in reader | Opens a reading pane beside the board with Roam's reader and a list of the PDF's highlights (colour, page, note). Filter by colour, page or text. Place or drag a row to make a card, or drag a highlight straight out of the PDF onto the board; a highlight already on the board pulses. Clicking a row or a highlight card's footer scrolls the PDF to that highlight and flashes it. Closing the pane leaves the cards. |
| Page chips | A PDF card has one chip per page. Click pulses the cards from that page. Double-click opens the page. An arrow into a highlight shows the page. The outline says On board. These do not write |
| Add highlights | On a PDF card, Add highlights lists that page's highlights by date, with a colour bar and a page number. Place as grid or column. One undo removes those cards. Drag a highlight's bullet onto the board for one card. Drop a date and confirm to add only its highlights. Paste of a highlight ref is unchanged |
| Highlight colour | The tag lens can keep one highlight colour bright. An area picture uses its saved width and height. Mark region on an area card stores the region under that highlight. The page mark keeps the colour Roam painted |
| Highlight actions | Off by default, per board. Board menu, **Highlight actions…** gives each highlight colour an action: Find the cited paper, Skeptical reading or Ask with context. A highlight of that colour made in the reading pane, written by a photo lift, or chosen with **Run highlight actions** on a highlight card or clipping gets a result card beside it, linked by an arrow, in one undo step |

### Highlight actions

Highlight actions help you read; they do not read for you. No action writes a summary of a paper, and every AI card ends with an empty **My take** block for your own answer.

- **Find the cited paper** reads the citation in the highlight (`[12]`, `(Smith 2020)`, a superscript) or the reference you highlighted, finds it in the PDF's reference list, and puts the paper beside the highlight: the PDF or page already in your graph first, else a link card to its DOI or address (read only when you press Read). When it cannot tell which paper, the card shows the reference and "Not found: search the library", with a title search link.
- **Skeptical reading** asks Ask AI what holds up in the claim, what needs qualifying, what evidence would change it, and questions back to you. It never gives a verdict on the paper and names a source only when you can check it.
- **Ask with context** asks the note under the highlight (a question you wrote on paper and lifted counts), or the highlight itself, with the paragraph around it.

Suggested rules: green finds the cited paper, red (Roam's nearest to orange) is a skeptical reading and purple asks with context. They are offered in the editor and stay off until you press Save. Nothing runs when a board opens, a highlight with its result card is not run again, at most three run at once, and a failed run leaves no card and one quiet message. The AI actions use your Ask AI model; with none set up they send nothing and say "Set up Ask AI first".

## Margin notes

A margin note is a Roam block beside the passage it is about. It links to one or more highlights, and each link can carry a label. The links are ordinary Roam attributes on the note, so they show in the outline and in linked references, and read the same without Plexus. Made-up example:

```
- Steeping green tea hotter than 80 °C mostly brings out bitterness
    - contradicts:: ((highlight on brewing heat))
    - about:: ((highlight on water)) ((highlight on leaf size))
```

A note made from a highlight is that highlight's child block, as Roam's own PDF notes are, and needs no label. Further links are attributes under the note; a link with no label is `about::`. A label is 1 to 60 characters with no colon, not `quote`, and not a name Roam would not read back as an attribute.

| Do | How |
|---|---|
| Margin in the PDF reader | Open a PDF in the reading pane. The margin column beside the pages shows the notes on its highlights: their child notes, and notes anywhere in the graph that link to one of them. It scrolls with the pages; opening and scrolling write nothing. The ¶ **Margin notes** pill turns it off on this device (`pxd-read-margin` in this browser's local storage) |
| Link a note | Drag from a note's dot onto a highlight. The link is written under the note as `about:: ((highlight))`, one undo step. Click the label to rename it; your recent labels (`plexus-diagram:mgn-labels:<graph>` in local storage), the labels in view and Roam Compass relations are suggested |
| Follow a link | A link to a highlight in the same PDF jumps there, with a **Back** button. A link to anything else opens it in the sidebar. A link to a deleted block shows as missing, with a remove button; nothing is removed for you |
| Handwriting | A note written with the PDF pen, or lifted from paper, shows its ink above its words. Click the ink to see it larger. **Remove ink…** in the PDF reader's note menu takes it off and keeps the words |
| Narrow reader | The margin folds to a strip of markers; click one to open its note |
| Highlight drawer | Each highlight shows the first line of its margin note and how many links it has. Click to open the note |
| Note menu | A note's ⋯ menu: **Add to board** places the note and its highlights beside the PDF card in one step, and the board draws its links as arrows. **Open in sidebar** |
| Web and EPUB readers | Notes sit beside the text when the reader is wide and under their paragraph when it is narrow; the coloured tag above a note takes you to its highlight. Select words and press **Note**: the highlight and its note in one undo step. In a book the margin shows the open chapter's notes. In a long article, **Further down** lists notes whose highlight is past the loaded part; choose one to load the article to it |
| Web highlights | The selection bar has five colours and Highlight, Underline and Bar (a line in the margin beside the passage), in web pages as in books. A web highlight keeps its paragraph and position, so it paints where you made it, and can run across paragraphs. A web card now keeps up to 200 article rows (was 40); the reader shows 40, then **Show N more** |
| Arrows onto words | While drawing an arrow, hold it over `^^highlighted words^^` in a block card: the words outline and the arrow ends on them. The link is written at once as `about:: ((block))` with `quote:: the words` under it. Moving the arrow moves the link. Deleting the arrow leaves the link in the graph, drawn as a faint arrow. Arrows that end on words cannot be reversed |
| Arrows to highlights | An arrow from a block card to a highlight card is written to the graph at once as `about:: ((highlight))` under the block, and moving either end moves the link. An arrow can also end on a highlight painted inside a clipping. Deleting the arrow keeps the link, drawn as a faint arrow whose bar has **Remove link from graph**. Span links already in the graph show as faint arrows onto their words |

## Posters: clip, print, mark up, lift

Spread a paper out as a poster, mark it up with a pen, and bring the marks back. Clippings keep a live piece of a PDF page on the board; a print puts the board or PDF pages on paper with corner marks; a photo of the marked-up sheet lifts your ink back onto the board.

| Do | How |
|---|---|
| Clip to board | In the reading pane, select text and press **Clip to board**, drag **Clip a region to the board** over a figure, or drag a selection onto the board. The clipping shows that part of the page with its highlights, pen notes and typed notes, and repaints when a highlight changes. Click it to scroll the reader there |
| Reshape a clipping | Drag the card's edge handles. A pin only this card uses changes in place; a pin other cards share is copied, so they keep their view. One undo step |
| Highlight and clipping | **Show as clipping** on a highlight card shows its page region; **Show as highlight** goes back. **Set highlight to this extent** moves the highlight to the clipping's rectangle |
| Print as poster | Board menu, **Print as poster…**: the view, the selection or the whole board, on one sheet or tiled across and down, with paper, orientation and margin. Cards print with their text and open children; clippings print as pictures |
| Print pages for markup | On a PDF card, **Print pages for markup…** prints a page range |
| Print text for markup | **Print for markup…** on a web card or a page card, **Print…** in the web reader, or ⎙ in the EPUB reader prints the text with a wide note margin. Pick one column (notes on the right, or outside for two-sided printing) or two columns, Letter or A4, up to 60 sheets at a time. Highlights already there print as light bands. A web article is fetched in full for the print; nothing is written to it |
| Print sheets | Each sheet gets corner marks and a sheet code. The print writes one record per sheet under a collapsed **Print sheets** block; it shows as a small chip, not a card. Cancel writes nothing |
| Lift a photo | Drop or paste a photo of a printed sheet; Plexus offers **Lift onto board?** (or **Lift a photo…** in the board menu). The dialog finds the sheet from its code, or asks which sheet, and shows what it read: pen, highlighter and other marks, each with a toggle, and a Strength slider. Drag the corner handles if the paper's corners were cut off. Nothing is written until **Apply** |
| What a lift writes | Pen marks become ink sketches; highlighter bands become highlights (on a PDF sheet, Roam PDF highlights with the words under them); handwritten words become notes you can type over; an arrow between two cards or notes becomes a connection; a circle round words marks those words. Apply is one undo step. Lifting the same photo again adds nothing; a new photo of the sheet adds only its new marks |
| Lift a text sheet | A photo of a printed text sheet lifts back onto its source: highlights and underlines to the words, side bars to their lines (a Roam page keeps a side bar as ink), and a handwritten note to a margin note with its ink, linked to every mark it points at. Marks on text that changed since it printed, on an attribute line or on a task box alone are listed under **Place by hand**, with a **Show** button. Apply leaves alone a block that changed after the sheet was read or is open in Roam's editor |
| Notes with several links | Draw an arrow or a plain line from a handwritten note to each passage. On a PDF sheet the note goes under the first highlight with `about:: ((highlight))` for each further one; on a board sheet it becomes a card with a labelled connection to each |
| When a lift refuses | A photo with too much ink or texture, a board with no printed sheet, a sheet printed from Roam Plexus, or a PDF never opened in Roam's reader each get a plain message, and nothing is written |

The lift runs on this computer; the photo is uploaded only when **Keep lifted photos** is on (Settings, Cards). Sheets printed from Roam Plexus lift in Roam Plexus.

## Parse a PDF

Parse turns a PDF into text, headings, lists, tables and figures you can insert into Roam. Open the reading pane, then pick Parse. Read shows the PDF; Read + Outline puts the outline beside it (a narrow pane stacks them). The outline lists headings, tables, figures and formulas with their pages; search also finds paragraphs, and a heading row stands for its whole section when you insert, send, copy or drag. Nothing is written until you insert. The one exception is a read that cost time or money (High accuracy, the helper, or cloud): once it finishes, Plexus keeps it in the graph so your other computers can load it (Settings, Keep reads in the graph).

### Parse a PDF on any block

Right-click a block that holds a PDF and pick Plexus Diagram: Parse PDF, or type /Plexus Diagram: Parse PDF in the block. The block can hold a `{{[[pdf]]: …}}` PDF, a PDF upload, or a plain link to a `.pdf` file. Choose the whole PDF or a page range, and tick Also bring in highlights if the PDF has any in Roam. Plexus reads the PDF with the built-in parser and writes the result as child blocks under a "Parsed PDF · pages …" block. Nothing is written until you click Parse. Run it again and the new parse replaces the old one, including any edits you made under it. The toast after a parse has an Undo button that removes what that run wrote. A scanned page needs OCR from the Plexus helper, in the Roam Depot build too. Without the helper, scanned pages stay as placeholders and the toast says so.

### Set up PDF reading

Start at step 1 and stop when the reads are good enough. Each step adds to the one before.

| Step | What to do |
|---|---|
| 1. Built-in | Nothing to install. A PDF with a text layer parses as soon as you pick Parse |
| 2. Local helper | For scans. Open Engines, press Set up, run the command in Terminal, then press Pair. On a Mac this installs the light helper, about 15 MB, and starts it at login. The command is `curl -fsSL https://svyk.github.io/plexus-diagram/helper/install.sh \| sh` |
| 3. High accuracy | For rough, photographed or handwritten scans. Run `curl -fsSL https://svyk.github.io/plexus-diagram/helper/install.sh \| sh -s -- --docling --vlm`, then press Pair. This installs the Python helper with the page models. Nothing downloads at install. The first High accuracy read downloads PaddleOCR-VL-0.9B (about 1.9 GB, table crops), Qwen3-VL-8B-Instruct-4bit (about 5.8 GB, page text) and PP-DocLayoutV2 (about 204 MB, layout). All three are Apache-2.0, and each file is checked against a pinned SHA-256 hash. The setting High accuracy page reader decides how much goes through the page model. All (default) reads every scanned page, about ten times slower per scanned page. Doubtful reads only the pages the recogniser is unsure of. On an M1 Max with 64 GB, a 300-page scanned book takes roughly 25 to 60 minutes for printed scans and about 2 to 3 hours when every page goes through the page reader. These are estimates from measured per-page times. The reading stays on the Mac |
| 4. LlamaParse | For a rough scan, a real table or a figure. Get a key from LlamaIndex Cloud (cloud.llamaindex.ai) and save it in Engines. It stays on this device and never goes to the graph. The route is a paired helper with the cloud engine, then your relay URL, then the hosted relay. The confirm sheet shows the cost before anything is sent. Agentic is 10 credits a page at $1.25 per 1,000 credits, so a 300-page book is about $3.75. For the same book Fast is $0.38, Cost-effective $1.13 and Agentic Plus $16.88 |
| 5. Mistral OCR | For a scan when you will install nothing. Save a Mistral key in Engines (this device only, never the graph). The browser calls Mistral directly, with no helper and no relay. The confirm sheet shows the price |
| 6. Other computers | Keep reads in the graph is on by default. After a High accuracy, helper or cloud read, Plexus keeps the read in the graph, so your other computers load it instead of reading again. Turn it off in Settings, PDF parse |
| 7. Update the helper | Run the same install command again. The light helper installs the newest `helper-rs-v*` release (0.2.0 now). To refresh the Python helper, run the High accuracy command again |

### Reading on the page

Read on the page itself:

| Gesture | What happens |
|---|---|
| Select text | A small bar appears under the selection, below Roam's own highlight tip: Copy, Card (a note card beside the PDF with the text and its page), Quote (the same as a blockquote), and a drag handle. Esc closes it. Roam's tip still makes the highlight |
| Drag a selection | Press inside the selection and drag, or drag the bar's handle. A card-shaped ghost follows the pointer, takes the board's zoom over the board with a dashed outline, and the card lands where the ghost is. Hold Alt as you drop for a quote. Esc or a drop outside the board keeps the selection |
| Drag a highlight | A highlight on the page or a row in the highlight list drags the same ghost and places the highlight card. Hold Shift on a list row for the browser's own drag, to drop into a Roam block |
| Scanned pages | Once a scanned page has been read (Read text, or Read the scan with the helper), its words become an invisible text layer on the page. Selecting, copying, the bar and Roam's own highlighter then work on the scan. The layer is kept on this device per PDF, not in your graph |

The built-in parser needs no install. It reads text, headings, lists, ruled and borderless tables with merged cells, figures, and formulas as crops. It follows two-column order and removes running headers and footers.

The local helper reads scans with Apple Vision. On a Mac the default install is the light Rust helper, about 15 MB. Docling (layout, tables, formulas as LaTeX) and High accuracy are optional Python add-ons. Docling is about 1.1 GB; High accuracy adds about 8 GB of models on its first read. For a scanned page, Read the scan runs Apple Vision word boxes through the same table engine. To use it:

| Step | How |
|---|---|
| Install | Open Engines (from the notice under the reader header, or the pane gear), press Set up, copy the command and run it in Terminal. On a Mac it installs the light helper and starts it at login. Another system installs the Python helper |
| Pair | When the command says "Back to Roam: click Pair", press Pair. The token is stored for you; nothing is pasted. Pairing is open for 90 seconds. `plexus-parse-helper-rs pair` (or `plexus-parse-helper pair` for the Docling add-on) reopens it |
| Docling | Optional. Run the installer with `--docling`, then press Download on the helper row. A bar shows progress, and Cancel keeps what is fetched. The light helper has no model download |
| By hand | Run `plexus-parse-helper-rs token` (or `plexus-parse-helper token`) and paste the result into Advanced in Engines. The token stays in this browser, not in graph settings, so each browser pairs once. Forget token there turns the helper off |
| Scans | Read the scan appears on scanned pages when the helper's OCR is ready. The outline's Read text button asks for the same reading |

### In-browser reading (beta)

Not in the Roam Depot build (see Roam Depot build below); the GitHub Pages install has it. Without the helper, a scanned page can be read inside Roam. Engines has an In-browser reading (beta) row with Download: onnxruntime-web and the PP-OCRv5 mobile models, about 39 MB once, hash-checked and kept in this browser's Cache Storage. Read text on a scanned page downloads them first if they are not there yet; Cancel stops the download. Nothing is fetched when a board or the reader opens, and automatic reading never starts a download. When the local helper is ready, Read text uses the helper instead, because it reads more accurately.

Scanned tables are read less accurately than text layers, and small scanned labels can be misread, so check a scanned table before you insert it.

An insert is one Roam write per table or page range, plus the card layout. Roam Grid tables keep merged cells when Roam Grid 0.18.3 or later is installed.

### Which engine

Seven ways to read a PDF. The first five stay on this device. Cloud sends the PDF out only after you confirm the cost. Measured speed and accuracy for each engine are in [docs/parse-bench.md](https://github.com/Svyk/plexus-diagram/blob/main/docs/parse-bench.md).

| Engine | Reads | Install | Stays on this device? |
|---|---|---|---|
| Built-in parser | Born-digital text, headings, lists, ruled and borderless tables; figures and formulas as crops | None | Yes |
| In-browser reading (beta) (Pages install only) | Scans, in a Web Worker | Download in Engines, about 39 MB once | Yes |
| Local helper | Scans, through Apple Vision (macOS) | One command, then Pair; about 15 MB | Yes, it listens on this Mac only |
| Docling add-on | Layout, tables, formulas as LaTeX | `install.sh --docling`; about 1.1 GB | Yes |
| High accuracy (local) | Photographed, handwritten and old printed scans | `install.sh --docling --vlm`; about 8 GB of models on the first read | Yes |
| Cloud, LlamaParse | Headings, lists, tables with spans, figures with captions | A LlamaParse key in Engines | No: the PDF goes to LlamaParse after you confirm |
| Cloud, Mistral OCR | Headings, lists, tables from markdown or HTML, figures | A Mistral key in Engines | No: the PDF goes to Mistral after you confirm |

Which one should I use?

- The PDF has real text, and you can select it. Use the built-in parser.
- It is a scan, and you do not want to install anything. Use in-browser reading (Pages install only; the Depot build has no in-browser reading).
- It is a scan you care about, and you are on a Mac. Use the local helper (the light one, about 15 MB).
- You want a formula as LaTeX, or Docling's layout and tables. Add the Docling add-on (Python, about 1.1 GB).
- It is a rough, photographed or handwritten scan, you will wait rather than pay, and it must stay on the Mac. Use High accuracy (local). Install with `--docling --vlm`. It is slower than the plain helper and needs about 8 GB of models.
- It is a rough scan, a table the built-in parse missed, or a figure you want boxed. Use Cloud, LlamaParse. It is the main cloud read. Save a key in Engines (this device only). The route is a paired helper with the cloud engine, then your relay URL, then the hosted relay. Confirm in the outline before anything is sent. The sheet names LlamaParse, the region, the tier, the page count, and the estimate: pages × tier credits × $1.25/1000. Per 1,000 pages the tier is Fast $1.25, Cost-effective $3.75, Agentic $12.50, Agentic Plus $56.25. Agentic was 10 credits per page on 2026-10-09 without layout images. This read also asks LlamaParse to save layout images; whether that changes the credit count is not measured yet. A PDF longer than 10 pages defaults to this page. The same file with the same options is free if it was parsed in the last 48 hours.
- You will not install a helper or a relay, and weaker tables are acceptable. Use Mistral OCR. Not live-tested yet (a workspace without billing returned 429 with 0 requests per minute). Save a Mistral key in Engines (this device only, never the graph). The browser calls Mistral directly. The confirm names Mistral OCR, the page count, and $4 / 1,000 pages, with the date that price was checked (2026-10-09). Outline → Read with Mistral OCR. LlamaParse stays first in that menu and stays the default.

## Pictures

The library lists and searches the pictures in your graph, and a board has its own views for the pictures on it.

| Do | How |
|---|---|
| Browse | In the library, pick the Pictures chip (pictures and parsed PDF figures). Results show as a grid, newest first. The grid button beside Filters switches to a list. Show more adds 40. |
| Search | Words match a picture's name and the text of its block and page. A colour swatch or a colour word filters by colour. `-word` leaves results out. `text:word` searches only text read inside pictures (Settings, Read text in images). With Search pictures by what they show on, words also match what a picture shows. |
| Filter | Tag, days and every row under Filters narrow pictures too, including On this board and Not on any board. |
| More like this | Hover a picture in the panel, right-click a picture card, or use the button in the viewer. Select 2 to 8 picture cards for More like these. Type `-word` to narrow the list. |
| Gallery | More, Views, Gallery shows every picture on the board. Click a tile to open it in the viewer. Double-click to go to its card. |
| Viewer | Q on a picture card. Scroll or pinch to zoom, drag to pan, double-click for fit or 100%, Left and Right step through the board's pictures. The footer has the picture's colours, any text read inside it, Copy image and More like this. |

## Office files and ebooks

Not in the Roam Depot build; the GitHub Pages install has it. Drop a Word, PowerPoint, Excel, OpenDocument, CSV, or EPUB file on the board, or choose Convert to cards on a file-link card. Plexus fetches that file only after the drop or the menu choice. Nothing is fetched when the board opens.

| File | What happens |
|---|---|
| PDF | Built-in engine, always |
| Scan | OCR source, then the same table engine |
| Word, Excel, PowerPoint, OpenDocument, CSV, EPUB | anydoc, when you drop the file or choose Convert to cards |
| PDF, other reading | anydoc only if you choose Alternative read in the Outline engine menu. The label says no tables guarantee |

A spreadsheet keeps the first 300 rows and says so. A long ebook or deck writes at most 45 blocks, then offers the next 45. An encrypted upload stays in Roam's reader.

## Tasks and statuses (opt-in)

The Task tool and Better Tasks start off. Turn them on under Settings → Integrations. A Task tool you already saved stays on. With both off, the dock has no Task button and K does nothing.

| Do | How |
|---|---|
| Tasks on the board | The Task tool and Better Tasks start off. Turn them on under Settings, Integrations. A Task tool you already saved stays on. With both off, the dock has no Task button and K does nothing. With them on, K, then click the board, makes a task card: a Roam `{{[[TODO]]}}` block. With Better Tasks loaded, the card shows its checkbox, its title and chips for due date, project, priority, repeat, status, waiting-for and GTD. Click the due, project, priority or repeat chip to change it from a small popover; the change is made by Better Tasks, so Plexus never writes a `BT_attr` block itself, and Cmd+Z after a chip change is Roam's undo, not the board's. Cmd+Z right after K removes the new block in one step. Today's due date gets a teal border, an overdue task a red one, a done task is dimmed and struck through. Tick the checkbox on the card (it is a light checkbox of Plexus's own, so a board of many tasks stays under Better Tasks' 100-checkbox limit) and Better Tasks writes the completed date and, for a repeating task, the next occurrence on its daily or project page; a toast offers Add to board. Zoomed out, a task is a check box of at least 20 screen pixels with its due date. Dragging a task card onto a daily-page card (or a section named for a day) sets that day as its due date, the same attribute block keeps its uid; hold Shift to move the card only. A Kanban drop on Done goes through the same Better Tasks checkbox, so a repeating task also makes its next occurrence. Popovers, the children peek and the card menu open clear of the dock, top bar, rail, minimap and panels. The card menu has Make task for a plain note card. Better Tasks' own attribute blocks and its activity log never show as rows, badges or children on a card. Without Better Tasks the tool still makes a plain TODO card and the chips are read-only |
| Task statuses | With Roam Task Status Tags 0.9.0+ loaded, a task card shows its status glyph on the checkbox and a status chip. The ring left of the checkbox opens the status chooser (Shift-click removes). Card menu and multi-select: Status ▸, at most 45 cards. Task Status Tags writes the tag; Plexus writes nothing. Kanban has Lanes: Status (columns per status, No status, Done; `[` `]` move a focused card) |

## AI agents (Roam MCP)

On Roam builds that support extension tools, Plexus registers six tools that Roam AI agents can call. The graph must be open in a Roam client. Blocks a tool call writes are credited to the AI's user (Roam's user-uid); Plexus's own later upkeep writes are not. Each call is one undo step, so a call that would need more than 45 writes is refused with an error: split it into smaller calls.

- `list_boards` (read): boards in the graph, optionally filtered by page title.
- `read_board` (read): a board as text, plus sections, cards and arrows with positions.
- `add_cards` (edit): up to 45 cards per call, auto-placed unless given x and y.
- `add_section` (append): an empty titled section.
- `connect_cards` (append): an arrow between two items, with an optional label.
- `arrange_board` (edit): grid, row, column or outline layout.

Only boards that were enhanced in Roam are touched.

## Remembering

Lenses, trails, landmarks, the timeline, and resurface. Strength, Dust, the timeline, and card context are views: they read Roam and do not write the graph.

| Do | How |
|---|---|
| Trails | Card menu: Add to trail. Walk trail plays the stops in present mode with each stop's note. A trail is a block under the board's collapsed `Trails` child with `((card))` children in order; `((trail))` pasted anywhere in Roam shows a strip of stops you can click. Panel tab Trails lists them |
| Landmarks | Card menu: Make landmark. A landmark keeps a large glyph at every zoom (overview too) and shows on the minimap. Walk the board tours landmarks left to right, then down, or along a trail |
| Timeline | Info tab: the daily pages that mention a card on the board, with a count per day; click a day to open it. Lay out by date can use the first or last mention instead of a date attribute. Shift+T opens a memory lane |
| Strength and Dust | More menu. Strength thickens a connection whose ends are referenced a lot, share other boards and were edited recently (hover for the reason). Dust dims cards untouched for 6 months, 1 year or 2 years. Views only: nothing is written |
| Resurface | Allow the resurface macro from Settings → Integrations. A daily page lists cards from earlier days, and Plexus Commands can insert the button. The day list uses Resurface intervals (days, separated by commas) |
| Card context | Hover the info button to see when a card was made, the board, and cards from the same day. A block on a board shows a chip per board. Hover for a map. Click to open the card. These do not write |
| Open board | The board you have open from the map, the finder, the switcher or a crumb is remembered so a Roam reload reopens it. It is kept in this tab's session storage (`plexus-diagram:surface`) and in this browser's local storage (`plexus-diagram:surface:<graph>`), as the trail of board ids, the page it sits on and a time. The local copy is used only when the tab has none and the page is the same. Both are cleared when you close the board. Nothing is written to the graph |
| Hand arrangement | Where you put tiles in a page of the map. It is one extension setting, `atlas-arranged`, a JSON value keyed by graph and then by page, with each tile's place. It is not a block in your graph. Without extension settings it falls back to this browser's local storage. The setting is written once, a moment after a burst of drops, and never when a page opens |
| Slow moments | Plexus keeps the last 100 moments of 200 ms or more in memory, with the scripts that ran longest (Roam, Plexus or another extension, with a short file and function name) and which Plexus job was running. A cause that repeats at a steady interval is kept as one line with its count and period. While you pan, zoom, drag or type on a board, Plexus also counts frame times per kind of gesture (numbers only: no positions, cards or text). Another extension is named from the settings tab title in its own code; only that name and the code's size are kept. It holds no page titles, block text or graph name. It is gone when you reload. Plexus Diagram: Copy speed report copies it as text; nothing is sent |
| Library and calendar | On this device only, in this browser's local storage: whether the library shows Cards or List (`plexus-diagram:library-view`), whether you have pressed the Library button yet (`plexus-diagram:library-seen`), the calendar's layout, columns, Only days with notes and first day of the week, shared with the Calendar dialog (`plexus-diagram:calendar`), and the last three commands you ran from the command sheet (`plexus-diagram:recent-commands`). Nothing is written to the graph |
| Source chip | A block dragged from an `Articles/` or `Media Captures/` page shows the page title and its `Author::`. Click to open the page in the sidebar |

## Works with

Plexus Diagram, Roam Compass, and Roam Plexus notice each other. Settings → Integrations shows which of these are detected, with versions.

| Integration | What it adds | Settings → Integrations |
|---|---|---|
| Better Tasks | Task chips (due, project, priority, repeat, status, waiting-for, GTD), the light checkbox, and task edits. Plexus never writes a `BT_attr` block. Off leaves the TODO marker to Roam. Without Better Tasks the Task tool still makes a plain TODO and the chips are read-only | Better Tasks integration. Off by default. Task tool is its own switch, off unless you already saved it on |
| Task Status Tags | The status glyph, the status chip, the ring chooser, and Kanban lanes by status. The extension writes the tag. Plexus writes nothing. `[` and `]` move a focused card between lanes | Status line only. No on/off switch |
| Roam Plexus | A region ref shows the caption, a crop, Open drawing, and Open in sidebar. A drawing ref shows the picture. New drawing here creates the drawing and the reference. An image card can start an empty drawing beside it. If Roam Plexus is missing, the card is an ordinary block ref and that menu row stays hidden | Roam Plexus and Compass, shared with Compass |
| Compass | A card menu can open Compass on that page, and Compass can open the board that holds it. Expand with Compass pulls that card's neighbors onto the board. Compass can add cards, sections and arrows through the public API. If Compass is missing, those menu rows stay hidden | Roam Plexus and Compass, the same switch. Off hides Open in Compass and Expand with Compass, and stops thumbnail calls |
| Colour highlighter | A card with `#bg-blue` or `#[[bg-blue]]` uses that colour. A fill set on the card wins until you clear it. Write as highlighter tag stores one `#[[bg-name]]` and clears the fill. One undo restores both. Hex, darker, and lighter stay on the card. `#c:red` still colours text inside the card | Status line only. No on/off switch |

## Shortcuts

`?` opens this same list on the board. ⌘ means Command on a Mac and Ctrl elsewhere. Present keys apply only while a presentation is running. Arrow keys still nudge the selection 1 px, and Shift+arrows nudge 10 px. Trails, Tasks, and Regions rows are on the `?` sheet and are handled by that surface. They are not global shortcuts. K does nothing while the Task tool is off, and the `?` sheet hides that row then.

| Group | Keys | Action |
|---|---|---|
| Tools | V | Select |
| Tools | H | Hand |
| Tools | N | Card |
| Tools | K | Task |
| Tools | T | Text |
| Tools | S | Sticky |
| Tools | R | Shape |
| Tools | O | Mind map |
| Tools | G | Section |
| Tools | W | Board |
| Tools | B | Table |
| Tools | C | Connect |
| Tools | D | Pen |
| Edit | Enter | Edit, open, or rename |
| Edit | F2 | Rename page |
| Edit | ⌘D | Duplicate |
| Edit | Delete | Delete |
| Edit | Shift+Delete | Delete with contents |
| Edit | ⌘Z | Undo |
| Edit | ⌘⇧Z | Redo |
| Edit | ⌘⌥Enter | Fold selection |
| Edit | ⌘G | Wrap in a section |
| Edit | ⌥-drag out of board | Drop references into a Roam outline |
| Edit | ⌥⇧-drag out of board | Drop aliases into a Roam outline |
| Select | ⌘A | Select all |
| Select | Tab | Next in outline |
| Select | Shift+Tab | Previous in outline |
| Select | ⌥+arrows | Select nearest |
| Select | Shift+⌥+arrows | Add nearest |
| Select | Shift+F10 | Card menu |
| Select | M | Expand outline |
| View | Space | Hold to pan |
| View | ⌘+ | Zoom in |
| View | ⌘- | Zoom out |
| View | ⇧0 | Zoom to 100% |
| View | ⇧1 | Fit all |
| View | ⇧2 | Fit selection |
| View | Arrows | Nudge |
| View | Shift+arrows | Nudge by 10 |
| View | L | Cycle links |
| View | / or ⌘F | Find on board |
| View | I | Info |
| View | ⌘⌥\ | Open or close the side panel |
| View | F | Focus |
| View | Q | Quick Look |
| View | P | Present |
| View | ? | Shortcuts |
| View | Shift+V | Save view |
| View | Shift+T | Memory lane |
| View | Escape | Close or step back |
| Navigate | ⌘[ | Back |
| Navigate | ⌘] | Forward |
| Navigate | ⌘1 | Board tab 1 |
| Navigate | ⌘2 | Board tab 2 |
| Navigate | ⌘3 | Board tab 3 |
| Navigate | ⌘4 | Board tab 4 |
| Navigate | ⌘5 | Board tab 5 |
| Navigate | ⌘6 | Board tab 6 |
| Navigate | ⌘7 | Board tab 7 |
| Navigate | ⌘8 | Board tab 8 |
| Navigate | ⌘9 | Board tab 9 |
| Present | → ↓ Space | Next |
| Present | ← ↑ | Previous |
| Trails | Alt+↑ / Alt+↓ | Reorder a trail stop |
| Trails | Enter | Walk from this stop |
| Tasks | [ | Previous status lane |
| Tasks | ] | Next status lane |
| Regions | Arrows | Nudge region 1 px |
| Regions | Shift+arrows | Nudge region 10 px |
| Regions | Enter | Confirm region |
| Regions | Esc | Cancel region |

These keys work in the library, the calendar, the command sheet and an unfolded map tile. They are not on the `?` sheet, and Roam never sees them.

| Group | Keys | Action |
|---|---|---|
| Library | ↑ / ↓ | Move between cards |
| Library | ← / → | Move a card at a time, at an end of the search text |
| Library | → | Step into a page or day card's lines, at the end of the search text |
| Library | Enter | Add the card, or the line, and go to the board |
| Library | ⌘Enter | Add the card, or the line, and stay in the library |
| Library | Space | Quick Look of the card chosen with the arrow keys; Space or Esc closes it |
| Library | Esc | Step out of a card's lines, then close the library (on a chip or a button: close what is open, then back to the search field) |
| Library | ⌘-click | Pick a card |
| Library | Shift-click | Extend the pick (with nothing picked, open in the sidebar) |
| Calendar | Arrows | Move a day, or a week |
| Calendar | Shift+arrows | Extend the run of days |
| Calendar | PageUp / PageDown | Previous or next month |
| Calendar | Home or T | Today |
| Calendar | Enter | Place the run, or add the day |
| Calendar | Esc | Clear the run, then close the panel |
| Calendar | Space | Quick Look of the focused card in a day's lists |
| Commands | ↑ / ↓ | Move between commands |
| Commands | Enter | Run the command |
| Commands | Esc | Close the sheet |
| Map | Arrows | Move between chips in an unfolded tile |
| Map | F2 | Rename the board |
| Map | Esc | Fold the unfolded tile (a chip's open menu closes first) |
| Map | Menu key or Shift+F10 | Open the menu of the focused tile or chip |

## Limits

- Roam's undo stack holds 50 changes. A move of many cards, an align, a distribute, a paste, a mind map, and a template insert are each one undo step.
- A bulk add creates at most 45 cards, so that undo can still reach them.
- Expand outline adds at most 24 branches.
- A mind map draws at most 2,000 nodes.
- Upload files takes 20 files at a time and keeps the first 8,000 characters of a text file.
- One Calendar insert, or one run of days in the Calendar tab, adds at most 92 days.
- The library asks before Add all adds more than 40 cards, and a drag of picked cards or Add all writes at most 45 new cards at a time. A day in the calendar lists its first 200 blocks. A page card in the library shows up to 200 of its lines.
- An unfolded map tile shows up to 300 chips; the filter finds the rest.
- Delete board… keeps its Undo for 12 seconds, for boards of up to 2,000 blocks without Roam's own diagram shapes. Larger boards come back only through Roam's own Cmd+Z.
- Chat sends the first 60 cards, in reading order.

### Writes and undo per gesture

Each row is the most writes one gesture makes, measured by `test/pol-2-writes.test.js`. A longer input stops at 45 writes and shows the undo-cap toast. One Roam undo step is one Cmd+Z. Mark region writes the regions container and the region as two steps when the image card has no container yet, and one step when that container is already there.

| Gesture | Writes (max) | Roam undo steps |
| --- | --- | --- |
| Mark region | 2 (≤ 3) | 2, or 1 if the container exists |
| ⌥ box region as an arrow end | 3, or 4 on a board with no Connections yet | 1 |
| Save view | 2 (≤ 2) | 1 |
| Add trail stop | 1, or 2 with a note | 1 |
| Add selection to trail | 45 (≤ 45) | 1 |
| New trail from a selection | 45 | 1 |
| Move a trail stop | 1 | 1 |
| Delete a trail | 1 | 1 |
| Place highlights | 45 per chunk (≤ 45) | 1 per chunk |
| Highlight note | 1 | 1 |
| Why | 1 | 1 |
| Landmark | 1 per item (≤ 45) | 1 |
| Status change | 0 by Plexus | 0 |
| Journal drag | 1 | 1 |
| Lay out by date | 45 | 1 |
| Source chip | 0 | 0 |
| Lenses and timeline viewing | 0 | 0 |
| Card or Quote from a PDF selection, or a dropped selection | 2 | 2 |
| Select, copy, drag preview, text layer | 0 | 0 |

These gestures are not in the table above. Each is one Roam undo step, however many blocks it writes: Upload files, a Calendar insert, Turn into sub-board and Move into new board, a library drop or Add all, Place on board in the Calendar tab, Move up a level, Delete board…, a rename of a tile, Show as mind map and Show as card, each mind map node add, move and delete, and the cards and arrow one highlight action adds. When one of the first four makes more than 45 writes, Plexus records its own undo entry so it is still one Cmd+Z.

## Settings

In Roam's **Settings**, open the **Plexus Diagram** tab under **Extension Settings**. Each change applies on the open board. **Reset Plexus settings** puts every value back to its default (and turns Edit with one click off on this device).

| Group | Setting | What it does |
|---|---|---|
| Cards | Default card look | New note cards. Block is a plain Roam block. Card keeps a title row. |
| Cards | Default card width | Width of a new card, in pixels. |
| Cards | Default card height | Height of a new card, in pixels. |
| Cards | Edit with one click | Off. On this device only: the first click on a card's text opens it for editing. Off, a click selects and a click on the selected card's text edits. |
| Cards | Enter in a card | Newline adds a line to the card's block, like a native Roam diagram. Child makes a new child block inside the card. |
| Cards | Show card badges | Show how many references, tasks, and children a card has. |
| Cards | Space out cards | After a move, push cards apart when they overlap. |
| Cards | PDF card cover | First page, or the last page read. First page is the default. |
| Cards | Prepare PDF covers in the background | On. A quiet board prepares a cover for a visible PDF that has none: Roam's PDF engine draws page 1 when it is reachable, otherwise a hidden reader does. PDF results in the library follow the same setting. |
| Cards | Highlight click opens | Reader (default) or Sidebar. Shift-click on a highlight card's chip always opens the sidebar; the chip's arrow lists Reader, Sidebar and Open page in main. |
| Cards | PDF pages in dark mode | Off, Dim, or Invert. Dim is the default. Applies when the board is dark, to the page canvas only, so highlight marks stay readable. Off keeps white pages. |
| Cards | Keep lifted photos | On. After a photo lift, upload the photo under its print record so the markup can be seen later. |
| PDF reader | PDF dark mode | Off, Follow Roam, or On. Follow Roam is the default. Inverts the page canvas in Roam's own PDF window (sidebar and main view) so the page matches a dark graph. Pictures drawn on the page invert with the text. Plexus paints them back when it can read their place. Highlights and parsed outlines stay. The reader beside the board is left alone. |
| Integrations | Better Tasks integration | Use Better Tasks for task chips, the light checkbox, and task edits. Off leaves the TODO marker to Roam. Starts off. |
| Integrations | Task tool | Show the Task tool (K) in the dock. Starts off. A saved on stays on. |
| Integrations | Task chips | Full (due date, project, priority, repeat, status), due only, or none. |
| Integrations | Default project for new tasks | A page name. A task made from the board gets it as its Better Tasks project. Empty uses Better Tasks' own default. |
| Integrations | Roam Plexus and Compass | Use Roam Plexus and Compass when they are loaded. Off hides Open in Compass and Expand with Compass, and stops thumbnail calls. |
| Integrations | Board chips | Show a board chip under a block that is a card on a board. |
| Integrations | Resurface | Allow the resurface macro. A daily page can list cards from earlier days, and Plexus Commands can insert the button. |
| Integrations | Inline region crops | Show a region crop beside its button. Off leaves the button and hides the crop. |
| Sections | Auto-fit sections | Grow a section when a card is moved or resized past its edge. |
| Connections | Graph links | Show lines between cards that share a page reference or an attribute. All, attributes, or off. |
| Connections | Attribute styles | One JSON object. Each attribute name gets a palette color and a line: solid, dashed, or dotted. |
| Connections | Ask why on a new connection | After you draw a connection, open the why field. |
| Board | Enabled | Turn the diagram overlay on or off. |
| Board | Every diagram is a Plexus board | On by default. On: every `{{[[diagram]]}}` opens as a Plexus board, and a diagram with native shapes gets an Open as Plexus board button. Nothing is saved until you change the board. Off: only diagrams you enhance (Plexus Diagram: Enhance) or create with New whiteboard open in Plexus. |
| Board | Fullscreen on zoom | Open a diagram full screen when you zoom into its block with Roam's own bullet zoom. Going to a diagram from the map, Trails, the Boards panel and the other Plexus paths always opens it full screen. Esc leaves it. |
| Board | Plexus Diagrams in the left sidebar | On by default. Show the Plexus Diagrams entry under All Pages. It opens the map of every diagram; Plexus Diagram: All diagrams does too. |
| Board | Plexus Diagrams button in the top bar | On by default. Show a Plexus Diagrams button at the end of the left-hand group of Roam's top bar. It opens the map of every diagram, like the left sidebar entry; either, both or neither can be on. |
| Board | Mouse wheel | Pan or zoom. Pinch still zooms. |
| Board | Drag on empty canvas | Pan moves the board when you drag empty space. Shift-drag draws a selection box. Select draws the box on every empty drag. |
| Board | Show minimap | Show the small map of the whole board. |
| Board | Show board trail | Show the row of boards you have opened. Off leaves that row hidden. The path inside nested boards stays. |
| Board | Show tool palette | Show the tool dock. |
| Board | Toolbar layout | Split: board bar on top, tools in the dock. Classic: the 2.1 look. Dock only: hide the top bar until the pointer is near the top edge. |
| Board | Tool dock position | Left (default), bottom or top. A board can override it from its More menu. |
| Board | Dock shape | Pill or strip. |
| Board | Show tool names under icons | Label each tool in the dock. |
| Board | Button size | Comfortable or compact, for both bars. |
| Board | Show tool options in the dock | Show the active tool's colors, look or shape next to the dock. |
| Board | Hover tooltips | Show a name, shortcut and one-line description when you hover or focus a control. Off falls back to the browser's plain tooltip. |
| Board | Tooltip delay | Instant, 350 ms or 800 ms. Keyboard focus always shows the tip at once. |
| Board | Controls | Rail is the vertical stack on the right. Bar is the horizontal zoom group. |
| Board | Snap guides | Line a dragged card up with its neighbours and show the guides. |
| Board | Snap to grid | Snap a dragged card to the 24 pixel grid. Hold Alt while dragging to skip snapping. |
| Board | Default board background: pattern | Dots, lines, grid, or plain, for boards that do not set their own. Flat grey replaces it with plain. |
| Board | Default board background: tone | Color wash for boards that do not set their own. Flat grey replaces it with its grey. |
| Board | Canvas | Dots uses the default background pattern and tone. Flat grey is a plain canvas, the Heptabase grey, with no grid. A board's own Background still shows. |
| Board | Section fill | None leaves a section as it is today. Pastel washes it with its colour. |
| Board | Highlight cards | Bar keeps the colour strip. Tint fills the card with the highlight colour and hides the strip. |
| Board | Theme | Follow Roam uses the colours of the open graph. Plexus keeps the slate board. |
| Board | Map view below (zoom) | Below 0.3, 0.45, or 0.6, cards show only their title. |
| Board | Enable shortcuts | Use keyboard shortcuts on the board. |
| Board | Show version badge | Show the version on the board. |
| Board | Resurface intervals | Days, separated by commas. A daily page lists cards from those many days ago. |
| Board | Export background | What a PNG or SVG export draws under the board. Board background is the board's tone and grid as you see them at 100 % zoom. Transparent draws no canvas, only the cards, sections and arrows. |
| Board | Board links open in place | On (the default): a plain click on a link to a Plexus board (a block alias, a Roam link to the board, a link in a card) opens the board full screen over the page you are on; Back returns to that page where you left it. Off: Roam goes to the board's block as before. Shift-click and Cmd-click always keep Roam's handling. |
| Performance | Motion | Full, reduced, or none. A system reduced-motion setting shortens Full. |
| Performance | Disable on mobile | Do not open diagrams on a phone. |
| Performance | Collapse the outline | Fold an enhanced board once, so the outline does not list every card. Opening the bullet is remembered. |
| Performance | Speed log | Record open time, click-to-paint, pan frame rate, and long tasks in this tab. Nothing is sent or saved. |
| PDF parse | Parse helper address | Address of the local parse helper. The default is http://127.0.0.1:48765. Plexus calls it only when you parse, or to read words in pictures when Read text in images is on. |
| PDF parse | Default parse engine | Auto uses the built-in parser and offers Docling when the helper is ready. Built-in never calls the helper. Docling uses the helper. |
| PDF parse | Formula enrichment | Ask Docling to read formulas as LaTeX. Off leaves a formula as a crop. This is the slow part of a Docling parse. |
| PDF parse | Parse OCR | Auto lets the helper decide. On forces OCR. Off skips it. Scanned pages need OCR. |
| PDF parse | High accuracy page reader | All (default) sends every scanned page to the page model: better on photographed, handwritten and old printed pages, about ten times slower per scanned page (a 300-page scanned book can take two to three hours; reads are kept in the graph so other computers do not read it again). Doubtful sends only the scanned pages the recogniser is unsure of (handwriting, photographs, a few doubtful words). |
| PDF parse | Auto-read scanned pages | Read the text of a scanned page as soon as you open it, once the reading models are on this device. Off waits until you press Read text. |
| PDF parse | Keep reads in the graph | On. After a High accuracy, helper or cloud read finishes, Plexus uploads the read as one file (`plexus-read-<sha>-<engine>.json.gz`) and notes it under `plexus-reads` on the PDF block: two writes, one undo step for the note. Your other computers load that read instead of reading again. The built-in parse is never kept. Off uploads and notes nothing; reads already kept still load. |
| PDF parse | Send figure images to AI | On. The first time you ask AI about a figure with a model that can see images, Plexus uploads the figure's image to your graph as a file and sends its link with the question; later asks reuse it. Nothing is uploaded when the dialog opens. Encrypted graphs and models without image input get text only. |
| PDF parse | Ask AI model | Auto. Ask AI uses the first of Claude Sonnet 5.5, Claude Opus 5.5, Claude Sonnet 5, Gemini 3.8 Flash and Gemini 3.1 Pro that Live AI Assistant lists (for a figure with an image, one that can see images), then any Claude, then any Gemini, then your Live AI default. Type a model name to prefer another. A model you pick in the Ask AI window is remembered for the graph and wins. |
| PDF parse | Link answers to their sources | On. When you add an AI answer as a card and its source (the PDF card, or a card made from the same part) is on the board, Plexus draws a connection labelled source from the answer to it. Only cards on this board; one connection per source. |
| PDF parse | Safe links when inserting | Wrap [[pages]], ((blocks)), {{macros}}, #tags and Name:: so a parsed insert does not create pages. On by default. |
| PDF parse | Numbered lists when inserting | On writes ordered lists with Roam's 1. syntax. Off keeps the original number as text on a bullet. |
| PDF parse | Footnotes | Inline places each note after the paragraph that cites it. End places every note after the insert. |
| PDF parse | PDF footnotes | Extension writes each note under the page's #footnotes block and links it with an alias, the format of the Footnotes extension (it works without the extension). Plain keeps (N) in the text with the notes as lines. Off keeps the PDF's own marks. |
| Image search | Index image colours | On. While the board search panel lists Image or Figure cards, Plexus reads each picture once, in the background, to find its main colours so you can search by colour. Nothing leaves this device. |
| Image search | Read pictures other sites block | Off. When a picture's host blocks direct reading, Plexus sends the picture's address to Roam's own proxy so its colours and text can be indexed. Nothing else is sent. |
| Image search | Read text in images | Off. On lets the board and library searches find words inside pictures, read by the in-browser reading models when already on this device (Pages install, never downloaded for this) or by the local parse helper on this computer (Depot and Pages installs). Text stays in this device's picture index and never leaves the device. Reads at most a few dozen pictures per session. |
| Image search | Search pictures by what they show | Pages install only (the Depot build has no such row). Off. Downloads about 75 MB once (a model from Hugging Face and its runtime from jsDelivr), and 45 MB more the first time you search with words. It runs on this device. Pictures and searches are not sent anywhere. |
| Advanced | Commas between refs | Off (the default): `Tags:: [[a]], [[b]]` is one text value. On: each ref is its own value in lanes, Kanban, the table, arrows and chips. |
| Advanced | Attributes reached through another block | Off (the default): attributes under a block elsewhere that is just a card's `[[page]]` or `((block))` show only in Info and arrows. On: chips, lanes, Kanban and the table show them too. |
| Advanced | Shape cards | Framed (the default) shows a library shape as a picture in a card. Unframed shows only the drawing; the frame comes back while it is selected. |
| Performance | speed-flags | Hidden. Not a panel row. A JSON object, parsed by parseSpeedFlags. |
| Board | atlas-arranged | Hidden. Not a panel row. A JSON object of the hand-arranged pages of the map, keyed by graph and then by page. Plexus writes it when you drop a tile; Tidy up clears a page's entry. |

## Privacy

Plexus reads and writes your graph through Roam's extension API. Opening a board, panning, zooming and reading a followed source send nothing out of your graph. A few things on screen download your graph's own files (usually from Roam's file storage) without a click, all on by default:

- a visible PDF card, or a PDF result shown in the library, with no cover yet, to draw one (Settings, Prepare PDF covers in the background); the library does this only for a PDF in Roam's own file storage;
- the PDF behind a PDF source pin shown on screen, to draw its crop (Settings, Inline region crops);
- each Image or Figure card's picture, once, while board search lists them, to index its colours (Settings, Index image colours).

Keys you save in Engines (LlamaParse, Mistral) and the Parse helper token stay in this browser and are never written to the graph or its settings.

On an encrypted graph, Roam gives extensions the decrypted data in your browser, as it does for every Roam Depot extension. Plexus sends it nowhere except in the cases below. Ask AI about a figure sends text only on an encrypted graph. For an encrypted upload (a picture whose address ends in `.enc`), only its colours and size are kept on this device; text read from it and its thumbnail stay in memory for the session and are cleared when the extension unloads. When **Search pictures by what they show** is on, each picture's vector is stored in this browser's IndexedDB (`plexus-diagram-vectors`) and never leaves the device.

Each request below happens only in the case named, and goes only to the address named.

| Request | Goes to | When |
|---|---|---|
| Files in your graph | The file's own address, usually Roam's file storage | A PDF on the board is downloaded (by Plexus or Roam's PDF reader) when an open board shows it without a cover, to draw one (Settings, Prepare PDF covers in the background, on); a PDF in Roam's own storage for this graph that the library shows in Cards view without a cover, once, for the same reason and under the same setting (a PDF anywhere else is never fetched for a library cover); when a PDF source pin scrolls into view, to draw its crop (Settings, Inline region crops, on); when you open the library, to search the board's PDFs by name and text (no setting turns this off); and when you open it in Quick Look, flip its card, open it in the reading pane, parse it or read its tables; a file-link card when you choose Convert to cards; a picture once to index its colours while board search lists Image or Figure cards (Settings, Index image colours, on) |
| Blocked pictures | Roam's own CORS proxy (`roamAlphaAPI.constants.corsAnywhereProxyUrl`), then the picture's host | Only when you turn on Settings, Read pictures other sites block (off by default), and a picture's host blocks direct reading. Only the picture's `http`/`https` address is sent so its colours and text can be indexed; Roam uploads, local files, and `data:`/`blob:` addresses are never sent |
| Uploads to your graph | Roam's file storage, through Roam's own upload | Pasting or dropping an image; turning on or refreshing Keep a static picture; after a helper, High accuracy or cloud read (Settings, Keep reads in the graph, on); the first time you ask AI about a figure with a model that can see images (Settings, Send figure images to AI, on) |
| Local parse helper | `http://127.0.0.1:48765` on this computer, or the address in Settings | Only once you install and pair the helper: Set up and Pair in Engines, opening Parse, and parsing or reading a scan. The PDF goes to the helper on this computer |
| Document converter (Pages install only) | `svyk.github.io/plexus-diagram` (this extension's own site) | The first time you drop a Word, PowerPoint, Excel, OpenDocument, CSV or EPUB file, choose Convert to cards, or pick Alternative read. Plexus downloads the converter, checks it against a pinned hash and keeps it in this browser. Your file is not sent |
| In-browser reading (beta) (Pages install only) | `cdn.jsdelivr.net` (onnxruntime-web) and `www.modelscope.cn` (PP-OCRv5 models), plus `svyk.github.io/plexus-diagram` | Only when you press Download in Engines, or Read text on a scanned page before the models are here. About 39 MB once, hash-checked and kept in this browser. Pages are read in the browser and not sent |
| Search pictures by what they show (Pages install only) | `cdn.jsdelivr.net` (onnxruntime-web) and `huggingface.co` (MobileCLIP S0 models), plus `svyk.github.io/plexus-diagram` | Only after you turn on Settings, Search pictures by what they show (off by default). About 45 MB for the picture model (plus the WebAssembly/WebGPU runtime, about 75 MB total) once, and about 45 MB more for the text model the first time you search with words; every file is hash-checked and kept in this browser. Pictures and searches run on this device and are never sent |
| LlamaParse | Your paired helper, your relay URL, or the hosted relay `plexus-cloud-relay.svyk.workers.dev`, then LlamaParse (US or EU) | Only after you save a LlamaParse key and confirm the cost sheet for one read. The PDF and your key go to LlamaParse for that read |
| Mistral OCR | `api.mistral.ai` | Only after you save a Mistral key and confirm the cost sheet for one read. The PDF and your key go to Mistral |
| Helper install | `svyk.github.io/plexus-diagram/helper/install.sh` | Only when you run the install command yourself in Terminal. High accuracy then downloads its page models on its first read, on your Mac |

Ask AI questions, and Chat, go through the Live AI Assistant extension, not through Plexus: Chat hands the text of the chosen cards (the selected ones, or the first 60 on the board) to that extension, and Plexus sends it nowhere else. Highlight actions send nothing unless a rule is on for that board: Skeptical reading and Ask with context hand only the highlight's text, the paragraph around it, the PDF's name and your note to that extension; Find the cited paper reads the PDF's last pages in your browser and sends nothing. Card thumbnails from Roam Plexus and Compass are calls to those extensions; Settings, Roam Plexus and Compass turns them off.

## Turn it off or remove it

- **Pause it.** Turn off Plexus Diagram's switch in the Roam Depot tab, or turn off Settings, **Enabled**. Boards show as Roam diagrams until you turn it back on.
- **One board.** **Plexus Diagram: Restore native diagram** hands that block back to Roam's own diagram view for good, with nothing deleted. Enhance it again to bring the board back.
- **Remove it.** Uninstall it in the Roam Depot tab. Nothing in your graph is deleted. Each board stays a `{{[[diagram]]}}` block, and its cards, sections and connections stay child blocks with their links and backlinks. Roam shows its own empty diagram for the board block, and a board's static picture, if you kept one, stays as its first child. The layout stays in the blocks' hidden properties, so reinstalling brings each board back as it was.

## Troubleshooting

- **A `{{[[diagram]]}}` block shows Roam's diagram, not a board.** It has Roam shapes (click **Open as Plexus board**), you restored it, or Settings, **Every diagram is a Plexus board** is off. Run **Plexus Diagram: Enhance this diagram** on it. A board you restored stays Roam's own until you enhance it again.
- **A command does nothing.** Most commands act on the open board or the focused block. Open the board, or click into a block on its page, and run it again. Check that the extension is on, both the switch in the Roam Depot tab and Settings, **Enabled**.
- **A hotkey stopped working after 3.57.0.** Commands were renamed from **Plexus:** to **Plexus Diagram:**, and Roam keeps a hotkey by the command's name. Set the hotkey again on the new name.
- **A block menu row is missing.** Each row shows only on blocks it fits: Enhance on diagram blocks, Show on board on blocks that are cards, Parse PDF on blocks with a PDF, and Mark image region on image blocks.
- **Nothing opens on a phone.** Settings, **Disable on mobile** is on.
- **Add to Desk does nothing.** Roam must have made its Desk page once. Open the Desk in Roam first.
- **Ask AI does nothing.** Ask AI goes through the Live AI Assistant extension, so install that first.
- **A scanned PDF reads no text.** The Roam Depot build reads scans with the local parse helper. See [Set up PDF reading](#set-up-pdf-reading).
- **Undo did not reach a big change.** Roam's undo holds 50 changes. See [Limits](#limits).
- **Something looks wrong after an update.** Reload the graph. To see whether another extension or custom CSS is the cause, use Roam's **Temporarily disable all extensions and css** button, then turn Plexus back on by itself.
- **A board is slow.** In your report, say about how many cards the board has and what you were doing. Settings, **Speed log** records timings in this tab, and sends nothing. Run **Plexus Diagram: Commands…**, **Plexus Diagram: Copy speed report**, and paste the text into your issue. It lists the slow moments and what caused them, with no titles or block text.

## Feedback and issues

Report a bug or ask for a feature at [github.com/Svyk/plexus-diagram/issues](https://github.com/Svyk/plexus-diagram/issues). Include your Plexus version (the badge on the board opens its changelog), your browser, and the steps that show the problem.

## Development

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run check
```

Design: `docs/spec-plexus-1.0.md`, `docs/spec-plexus-1.2.md`, and `docs/spec-plexus-3.0.md`. Module contracts: `docs/api-plexus-1.0.md`, `docs/api-plexus-2.0.md`, and `docs/api-plexus-3.0.md`. Parse benchmarks: `docs/parse-bench.md`. Commit `src/` with the generated root `extension.js` / `extension.css` and `deploy/`.

### Developer build

GitHub Pages serves the latest build from `main` at `https://svyk.github.io/plexus-diagram`. To run it before it reaches Roam Depot, uninstall the Roam Depot copy, then in Roam open **Settings → Roam Depot**, turn on developer mode, and choose **Developer extensions → Load extension → URL** and paste that address. To update, remove the URL and add it again; an open tab keeps the old bundle until you do.

## License

[MIT](https://github.com/Svyk/plexus-diagram/blob/main/LICENSE)
