# Templates and Diary Notes

Vault files are the source of truth for templates. Built-in text seeds missing files only; reads never upgrade existing content, including previously seeded prompts. Empty and whitespace-only files are not missing files.

- Diary template: `Templates/日记模板.md`. Use level-three or deeper headings and no `workasis` markers. Invalid content, including a blank file, reports a validation error without overwriting the file.
- Review templates: `Templates/周复盘模板.md`, `Templates/月复盘模板.md`, `Templates/年复盘模板.md`. Blank direct-file edits remain blank. The template editor still rejects blank saves.
- AI prompts: `workasis/prompts/<name>.md`. Existing content is read fresh. Built-in prompts remain an availability fallback if vault access fails, but are not written over existing files.

## Review Placeholders

`{{id}}` renders the review period, `{{data}}` inserts statistics, `{{ai:instruction}}` generates a section, and `{{manual:hint}}` leaves a writing hint.

Inside AI instructions, `{{goal_categories}}` resolves to the distinct current category names of the goals in the gathered review data, joined with `、`; no categories resolves to `未分类`. Renaming a goal category affects the next generated review without editing the template. Existing confirmed reviews and drafts are not automatically regenerated. Empty categories without goals are not included.

The new seeds ask the AI to associate finance data with the relevant goals' current categories and keep public/personal funding pools separate. There is no stable finance-category binding, so no category name is guessed or hardcoded. Existing custom templates containing literal category names remain untouched; use the placeholder to make them dynamic.

## Diary Markers

The app reads, appends and replaces life notes between these exact markers, independently of the visible heading:

```markdown
## Any Title You Like

<!-- workasis:notes:start -->
### A Highlight
Your notes here.
<!-- workasis:notes:end -->
```

Keep each marker on its own line, with a newline after the start marker. Text outside the pair is user-owned and is not shown in the app's life-note editor or included in life-note review excerpts. Replacing notes preserves surrounding prose, headings, frontmatter, media and plans. Stale editor snapshots return HTTP 409 without overwriting newer notes.

New daily files receive the skeleton automatically. Existing files with missing/broken markers are not repaired by guessing a heading: replacement returns HTTP 409 and preserves the file. Restore the marker pair around the intended notes to resume editing. No historical title-based migration is performed.

## U12 Boundary

U13 deliberately retains the daily `workasis:plans` pair, Markdown plan helpers, and review plan collection. Their coordinated removal belongs to U12 (#52), not this independent template/marker implementation.
