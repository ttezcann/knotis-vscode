# Knotis for VS Code

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ttezcann/knotis-docs/main/docs/assets/attachments/0-logo/knotis-lockup-dark.png">
    <img src="https://raw.githubusercontent.com/ttezcann/knotis-docs/main/docs/assets/attachments/0-logo/knotis-lockup.png" alt="Knotis logo" width="260">
  </picture>
</p>
<p align="center">
  <strong>Write and preview Knotis sites in VS Code</strong>
</p>
<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=ttezcann.knotis-preview"><img
    src="https://img.shields.io/badge/VS%20Code%20Marketplace-Install-007ACC"
    alt="Install from the Visual Studio Marketplace"
  /></a>
  <a href="https://knotis-docs.ttezcan.com/"><img
    src="https://img.shields.io/badge/Documentation-Read-brightgreen"
    alt="Knotis documentation"
  /></a>
  <a href="https://github.com/ttezcann/knotis"><img
    src="https://img.shields.io/badge/Knotis-GitHub-181717"
    alt="Knotis on GitHub"
  /></a>
  <a href="https://github.com/ttezcann/knotis-vscode/blob/HEAD/LICENSE"><img
    src="https://img.shields.io/badge/License-MIT-blue.svg"
    alt="MIT License"
  /></a>
</p>

A live Markdown preview and outline-style editing tools for [Knotis](https://github.com/ttezcann/knotis) sites. The preview renders pages with your site's own Zensical configuration, so wikilinks, content tags, admonitions, Mermaid diagrams and media look the way they will on the published site.

## Features

### Live preview

- Preview updates as you type.
- Editor and preview scroll together in both directions.
- Inside a Knotis site, the preview uses the site's Zensical configuration and renders wikilinks, content tags, admonitions, Mermaid diagrams, tables, code blocks, highlights, images, GIFs, and videos.
- Front matter supplies the page title and tags and is kept out of the page body, as on the published site.

### Outline editing

- <kbd>Enter</kbd> continues or splits bullet and numbered items.
- <kbd>Enter</kbd> or <kbd>Backspace</kbd> on an empty marker exits or outdents the list.
- <kbd>Tab</kbd> and <kbd>Shift</kbd>+<kbd>Tab</kbd> indent or outdent items and multi-line selections.
- Tables, fenced code, Mermaid blocks, and image lines move as complete structured blocks.
- Pasted tables and fenced blocks are realigned to the surrounding list indentation.
- Syntax highlighting covers code and Mermaid blocks nested under bullets.

### Formatting

- Bold, italic, highlight, and `[[wikilink]]` commands toggle their markup on the selection.
- **Knotis: Heading 1** to **Heading 6** set the heading level of the current line or selection; running the same level again removes it. A top-level bullet turns into a heading without its marker.
- The editor title bar provides buttons for bold, italic, highlights, wikilinks, front matter, and bullet or numbered lists.

### Smart paste

<kbd>Cmd</kbd>+<kbd>V</kbd> on macOS and <kbd>Ctrl</kbd>+<kbd>V</kbd> on Windows and Linux adds a few Markdown-aware behaviors:

- A selected phrase plus a copied URL becomes a Markdown link.
- A clipboard image is saved into the site and inserted as Markdown.
- Copied `.png`, `.jpg`, `.jpeg`, `.gif`, and `.mp4` files are copied or linked without changing their format.
- Media already under the site's assets folder is linked in place.
- All other clipboard content uses normal paste.

## Requirements

- **VS Code** 1.74 or later.
- **Knotis**, for previews that match your published site. On macOS, `brew install ttezcann/tap/knotis` is detected automatically. With a pip installation, set `knotisPreview.pythonPath` to the Python of the environment where Knotis is installed. See [Install Knotis](https://knotis-docs.ttezcan.com/getting-started/install-knotis/).

Without Knotis, the extension still previews Markdown with its bundled renderer, but Zensical-specific syntax may look different from the built site. **Knotis: Check Setup** shows which renderer and Python the preview is using.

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
| **Knotis: Heading 1** – **Heading 6** | Set or remove the heading level of the current line or selection |
| **Knotis: Bullet List** | Convert the current line or selection to bullets |
| **Knotis: Numbered List** | Convert the current line or selection to numbered items |
| **Knotis: Wikilink** | Add or remove `[[wikilink]]` markup |
| **Knotis: Insert Front Matter** | Insert a `title`, `icon`, and `tags` block at the top of the page |
| **Knotis: Paste Image** | Save clipboard media and insert its Markdown link |
| <kbd>Cmd/Ctrl</kbd>+<kbd>B</kbd> | Toggle bold |
| <kbd>Cmd/Ctrl</kbd>+<kbd>I</kbd> | Toggle italic |
| <kbd>Cmd/Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> | Toggle highlight |

The heading and list commands have no default shortcut, because <kbd>Option</kbd>/<kbd>Alt</kbd>+digit types characters on many keyboard layouts. To add one, open **Preferences: Open Keyboard Shortcuts**, search for `knotis-preview.heading`, and assign the keys you prefer.

The commands work in Markdown, R Markdown, and Quarto files.

## Settings

| Setting | Default | Purpose |
| --- | --- | --- |
| `knotisPreview.autoOpen` | `true` | Open previews automatically for detected Knotis site files |
| `knotisPreview.pythonPath` | Auto-detect | Python executable with Knotis and Zensical installed; leave empty to detect the Homebrew Knotis install or a pipx Zensical environment |
| `knotisPreview.editorSettings.tabSize` | `4` | Set the tab width for Markdown-like editors; use `0` to disable |

## Documentation

Learn how to install Knotis, create a site, write content, use panes and graphs, build slides, and publish your site at the [Knotis documentation site](https://knotis-docs.ttezcan.com).

## Feedback

Report bugs and request features in [GitHub issues](https://github.com/ttezcann/knotis-vscode/issues).
