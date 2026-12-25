# Obsidian Deck Builder

Build and organize TCG-style decks inside Obsidian using `.deck` files.

## Features

- **Custom `.deck` files (like Canvas)**: Create decks from the ribbon icon, command palette (`Create new deck`), or right-clicking any folder in the File Explorer (`New deck`).
- **Flexible Horizontal & Vertical Lanes**: Organize cards across resizable, collapsible horizontal rows and vertical columns. Both horizontal and vertical lanes support editable titles and drag-and-drop reordering.
- **TCG Card Layout**: Each card includes a title, numeric value badge, artwork image, space-parsed type line (supertype, card types, subtype), and description box.
- **Clipboard Paste & Drag-and-Drop Images**: Paste images directly from your clipboard (`Ctrl+V` / button) or drag-and-drop images onto the card editor or onto cards/lanes. Images are saved directly into the same folder as the `.deck` file.
- **Compact View**: Switch between full TCG cards and compact strips (with hover preview of the full card).
- **View Menu**: Switch between **My layout** and **Card type** grouping (by primary type or all matching types).
- **Types & Canvas Color Circles Menu**: Automatically compiles all space-separated types from the current deck (excluding `-` separators, e.g. `Protagonist Character - Human Witch` -> `Protagonist`, `Character`, `Human`, `Witch`). Assign colors with Obsidian Canvas's color circle palette; each card takes the color of its first colored type.

## Installation

### Via BRAT (Beta Testing)
1. Install the **BRAT** community plugin in Obsidian.
2. Open BRAT settings -> **Add Beta plugin** and enter `ManuelGorostiaga/obsidian-deck-builder`.
3. Enable **Deck Builder** in **Settings -> Community plugins**.

### Manual Installation
Download `main.js`, `manifest.json`, and `styles.css` from the latest GitHub Release into `<your-vault>/.obsidian/plugins/deck-builder/`, then enable **Deck Builder** in **Settings -> Community plugins**.

## Development

```bash
npm install
npm run build
npm test
```
