# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [1.0.2] - 2026-12-24

A correctness and performance release improving fence parsing, hotkey handling,
editor decoration updates and the copy experience, and resolving community
validator findings.

### Added

- **Optional copy mode** (`Settings → Copy mode`): choose between copying only
  the code content (default, matching previous behaviour) or copying the code
  together with its opening and closing fences.
- **Clipboard fallback and feedback**: when the async clipboard API is missing
  or denied (notably on mobile), the plugin falls back to a selection-based
  copy path; both success and failure now show a localized Notice and the copy
  button briefly turns green on success.
- **Hotkey validation**: the smart-select hotkey text field validates
  CodeMirror-style bindings and displays a localized hint for invalid values
  instead of persisting an unusable key.
- **Local language usage tracking**: selecting a language from autocomplete
  records its usage count in the plugin's own data file (no network or
  telemetry) so frequently used languages rise to the top of the suggestion
  list.
- **Info string parsing**: the opening fence's info string is split into a
  language token and an optional `title="..."` / `filename="..."` value,
  paving the way for filename display while keeping the language label and
  autocomplete query accurate.

### Fixed

- **Smart-select hotkey now applies immediately** after changing the setting;
  the key binding lives in a CodeMirror `Compartment` and is reconfigured on
  every open Markdown editor without requiring an Obsidian reload. Invalid
  legacy hotkey values fall back to `Mod-a` on load.
- **Folded line-count summary now stays in sync** with edits made while a block
  is folded. The header widget carries the line count and compares it in its
  equality check, so find/replace or undo inside a folded block rebuilds the
  header instead of reusing a stale "N lines" label.
- **Fence matching follows CommonMark rules**: a closing fence must use the
  same character, be at least as long as the opening fence, and have no info
  string. Shorter fences and fences of another character no longer increment a
  bogus nesting depth, so nested code examples (for example a 3-backtick block
  inside a 4-backtick block) close at the correct line instead of swallowing
  the rest of the document.
- **Info strings no longer corrupt the language name**: `python title=app.py`
  now resolves to language `python` with title `app.py`, so the folded header
  and click-to-edit cursor placement work as expected.
- **Unclosed fences are no longer discarded**: an opening fence without a
  matching closing fence extends to the end of the document and still gets its
  header, copy button, line numbers and folding controls. The parser stops
  after the first unclosed fence, eliminating repeated scans to EOF.
- **Localization leaks removed**: the language label tooltip, copy button
  accessible label, and JSON import success/failure notices now use the same
  English / Simplified Chinese table as the rest of the settings UI.
- **Batch import accepts Chinese punctuation**: language identifiers can now
  be separated by English or Chinese commas, enumeration commas, semicolons or
  newlines.
- **Community validator compliance**: moved the clipboard helper's positioning
  into a CSS class, replaced inline style assignments with selector specificity,
  removed CSS `!important` overrides, and used Obsidian's `createSpan` /
  `createDiv` helpers throughout.

### Performance

- **Cached code-block ranges**: parsed block ranges are stored in a
  `StateField` and recomputed only when the document changes. Cursor guard,
  smart select, autocomplete trigger detection, copy handling and widget
  updates all read the cached array via binary search instead of rescanning the
  document on every transaction.
- **Incremental decorations**: the decoration field reuses its previous
  `DecorationSet` for selection-only transactions and rebuilds only the code
  blocks touched by document edits or fold toggles. Settings changes trigger a
  targeted full refresh.
- **Bounded suggestion lists**: empty queries render at most 50 rows (previously
  up to 411), and recent languages are pinned to the top while the remainder
  stays alphabetical.

## [1.0.1] - 2026-11-09

### Fixed

- Use `window.setTimeout` for popout-window compatibility.
- Remove an unnecessary type assertion in the settings migration.
- Avoid returning a Promise from a void event-listener callback.
- Bumped the release version so the community validator performs a fresh scan.

## [1.0.0] - 2026-11-09

### Added

- Language autocomplete on opening fence lines (411 built-in identifiers, fuzzy match, highlighted results).
- Custom language identifiers with badge abbreviations, batch import and JSON import/export.
- Copy button for code content.
- Optional line numbers.
- Code block folding with language label, line-count summary and optional click-to-edit.
- Smart select hotkey (`Mod-a` by default) and the "Select code in code block" command.
- English / Simplified Chinese settings UI.
- Full TypeScript source, build pipeline and release workflow reconstructed from the released plugin bundle.

### Fixed

- Settings headings now use `new Setting(...).setName(...).setHeading()` for a consistent Obsidian UI.
- All widget DOM nodes now use Obsidian's `createEl` helpers instead of raw DOM constructors.
- Release workflow publishes build-provenance attestations for `main.js`, `manifest.json` and `styles.css`.
- Removed the generic settings heading and an unreachable author link from the manifest.
