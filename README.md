# Knotis

Write and preview [Knotis](https://github.com/ttezcann/knotis) sites in VS Code with a live Markdown preview and tools for outline-style authoring.

[Install from the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=ttezcann.knotis-preview)

## Features

### Live preview

- Preview updates as you type.
- Editor and preview scroll together in both directions.
- Inside a Knotis site, the preview uses the site's Zensical configuration and renders wikilinks, content tags, admonitions, Mermaid diagrams, tables, code blocks, highlights, images, GIFs, and videos.

### Outline editing

- <kbd>Enter</kbd> continues or splits bullet and numbered items.
- <kbd>Enter</kbd> or <kbd>Backspace</kbd> on an empty marker exits or outdents the list.
- <kbd>Tab</kbd> and <kbd>Shift</kbd>+<kbd>Tab</kbd> indent or outdent items and multi-line selections.
- Tables, fenced code, Mermaid blocks, and image lines move as complete structured blocks.
- Pasted tables and fenced blocks are realigned to the surrounding list indentation.

The editor title bar also provides commands for bold, italic, highlights, `[[wikilinks]]`, front matter, and bullet or numbered lists.

### Smart paste

<kbd>Cmd</kbd>+<kbd>V</kbd> on macOS and <kbd>Ctrl</kbd>+<kbd>V</kbd> on Windows and Linux adds a few Markdown-aware behaviors:

- A selected phrase plus a copied URL becomes a Markdown link.
- A clipboard image is saved into the site and inserted as Markdown.
- Copied `.png`, `.jpg`, `.jpeg`, `.gif`, and `.mp4` files are copied or linked without changing their format.
- Media already under the site's assets folder is linked in place.
- All other clipboard content uses normal paste.

## Getting Started

1. Install the extension and open the folder containing your site's `zensical.toml`.
2. Open a Markdown file under `docs/`.
3. Run **Knotis: Open**, click the preview button in the editor title bar, or press <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd> on macOS / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd> elsewhere.

For the complete site experience, including panes, search, graphs, and slides, run `knotis serve` and open the site in your browser.

## Controls

| Control | Action |
| --- | --- |
| **Knotis: Open** | Open the preview for the active Markdown file |
| **Knotis: Open Home** | Open the site home page |
| **Knotis: Refresh** | Rebuild the current preview |
| **Knotis: Check Setup** | Show setup diagnostics in the Knotis output channel |
| **Knotis: Toggle Auto Open** | Turn automatic preview opening on or off |
| **Knotis: Bullet List** | Convert the current line or selection to bullets |
| **Knotis: Numbered List** | Convert the current line or selection to numbered items |
| **Knotis: Wikilink** | Add or remove `[[wikilink]]` markup |
| **Knotis: Paste Image** | Save clipboard media and insert its Markdown link |
| <kbd>Cmd/Ctrl</kbd>+<kbd>B</kbd> | Toggle bold |
| <kbd>Cmd/Ctrl</kbd>+<kbd>I</kbd> | Toggle italic |

## Settings

| Setting | Default | Purpose |
| --- | --- | --- |
| `knotisPreview.autoOpen` | `true` | Open previews automatically for detected Knotis site files |
| `knotisPreview.pythonPath` | Auto-detect | Select a Python executable when automatic Zensical detection fails |
| `knotisPreview.editorSettings.tabSize` | `4` | Set the tab width for Markdown-like editors; use `0` to disable |

## Documentation

Learn how to install Knotis, create a site, write content, use panes and graphs, build slides, and publish your site at [knotis documentation site](https://knotis-docs.ttezcan.com).
