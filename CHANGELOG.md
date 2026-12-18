# Changelog

All notable changes to the Knotis VS Code extension are listed here.

## 1.0.2

### Added

- **Knotis: Heading 1** to **Heading 6** commands set or remove the heading level of the current line or selection. They have no default shortcut; assign one in Keyboard Shortcuts.

### Changed

- The preview detects a Homebrew Knotis installation (`brew install ttezcann/tap/knotis`) automatically, so it renders with Zensical without setting `knotisPreview.pythonPath`.
- The missing-Zensical message now points to the Homebrew installation and the `knotisPreview.pythonPath` setting.

### Fixed

- Front matter no longer appears as text at the top of the preview when the page is rendered with Zensical.
- Headings and lists after a Mermaid or other code block nested under a bullet keep their syntax colors when no grammar for that language is installed.
- Bold, italic and other inline styling are highlighted on lines that start with a `[[wikilink]]`.
- After you scroll the preview, editing the page no longer makes the preview jump back to where the editor last moved it.
- The preview no longer runs ahead of the editor in long lists where an item's text also appears earlier on the page, or on the last line before a subheading.
- When you scroll the preview, the editor now keeps up instead of stopping several lines short (VS Code leaves room for sticky-scroll headers when it reveals a line).

## 1.0.1

- Added Marketplace keywords and an install link to the README.

## 1.0.0

- Initial release.
