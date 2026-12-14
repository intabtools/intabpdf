# Commit conventions

Use `area: short description`. Start with a lowercase imperative verb such as `add`, `fix` or `update`. Aim for fewer than 70 characters and omit the final full stop. Maintainers can refine the message when squash-merging into `testing`.

## Areas

| Area | Use it for |
|---|---|
| `core:` | PDF processing logic |
| `ui:` | Components, layout, styling, accessibility |
| `web:` | Browser app, routing, prerendering and metadata |
| `desktop:` | Electron side (`electron/` main process and preload, `src/platform/electron.ts`) |
| `android:` | Capacitor side (native config, plugins) |
| `build:` | Bundler, compiler config, scripts |
| `deps:` | Library updates |
| `ci:` | GitHub Actions and automation |
| `test:` | Tests |
| `docs:` | README, guides, privacy documentation |
| `logo:` | Logo, favicon and related images |
| `release:` | Version bumps and changelogs |

## Examples

```
core: add page rotation to merge
ui: fix drag-and-drop highlight in dark theme
desktop: open pdf files passed at launch
android: validate shared pdf files
android: open pdf files from the file manager
ui: add pdf viewer page
build: split pdf worker into separate chunk
build: add windows nsis and zip targets
deps: update pdf-lib
ci: run lint on pull requests
docs: explain offline guarantee
logo: update favicon
```

## Tips

- If a change touches many areas, use the primary area.
- For a breaking change, add `!` after the area: `core!: change export format`.
- Put the "fix" idea in the description, not in the area: `core: fix crash on encrypted PDFs`.
- Link issues in the body: `Closes #12`.
- If you need a new area, add it to the table above in the same PR and tell us why.

## Which area for a new tool?

| Part of the tool | Area |
|---|---|
| PDF logic and workers in `src/core/` | `core:` |
| Pages and other UI files | `ui:` |
| Tests | `test:` |

When one PR has all of these, use the main one (usually `core:`) and mention the tool name: `core: add rotate tool`.
