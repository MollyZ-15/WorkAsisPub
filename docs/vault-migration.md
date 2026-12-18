# Explicit Vault Migration

Stop WorkAsis, Obsidian sync, backup jobs, and any other vault writers before applying. This is an offline one-time operation, never called by the application runtime. Deploy the matching new-layout readers/writers before restarting the app.

Run from the project root with Node.js 20.9+ and installed dependencies:

```sh
npm run migrate:vault
npm run migrate:vault -- --apply
```

The default is a read-only vault preview (also `--dry-run`). Unknown flags fail. The CLI loads Next.js `.env*` files in development mode unless `NODE_ENV=production`, then uses the actual app resolver: app.db `app_settings.vaultPath`, then `VAULT_PATH`, then `./vault`. `APP_DB_PATH` overrides the default app.db next to `DATABASE_PATH`. The shared settings resolver may initialize the settings database; the dry run never writes the vault. Use the same environment as the app and check the printed absolute vault path before applying.

- `Daily/YYYY-MM-DD.md` moves to `Daily/YYYY/MM/YYYY-MM-DD.md`.
- Nonempty legacy review marker contents in `Personal/Plans/id.md` become plain Markdown in `Personal/Reviews/YYYY/MM/id.md`; annual IDs use `Personal/Reviews/YYYY/YYYY.md`. Weekly IDs are `YYYY-MM-Wn`, matching the app. Inner bytes are preserved without adding frontmatter or wrappers. Only the markers and their enclosed contents are removed; headings and all surrounding plan text remain. Empty blocks remain untouched.
- `Personal/Attachments/YYYY-MM/name` moves to `Personal/Attachments/Habits/YYYY/MM/name`.
- Markdown vault-relative references to moved files are updated, including wiki links, Markdown links, encoded spaces, anchors, and extensionless daily targets. Document-relative Markdown links/images and reference definitions, and path-based relative wiki links, are rebased against each document's original location. Extracted reviews use the original plan path, not the new review path, as their source. Both moving documents and links pointing to moving targets are handled; titles, aliases, query strings, and fragments are retained. Plan links never become review links. External URLs and bare wiki names (vault lookup) remain unchanged. Bare Markdown filenames are document-relative; existing vault-root paths retain their vault-relative convention.

Relative link edits preserve surrounding Markdown rather than serializing the document. Code spans and fenced code are not interpreted as relative links. Preflight rejects affected Markdown destinations whose raw syntax cannot be safely patched (such as escaped/entity-encoded destinations). Extracting a review also rejects reference definitions used across the marker boundary, and fragment-only/query-only review links whose intended destination cannot be inferred safely. Move the relevant definition and all its uses together, or replace ambiguous links with explicit file targets before retrying. No backup or mutation occurs on these failures.

Preflight rejects existing destinations (even identical ones), file-as-directory conflicts, malformed review blocks, unknown review IDs, invalid UTF-8 Markdown, symlinks anywhere in the vault or its ancestor path, and special files. Nothing is overwritten to resolve a conflict. A second successful run is a no-op, with no extra backup.

Before mutation, the entire vault, including hidden files and empty directories, is copied to a private external sibling directory named `<vault>.backup-<random>/vault`. `manifest.json` records the original absolute path, every file's SHA-256 and size, directories, moves, writes, and completion status. Copies are hash-verified and the source snapshot is checked again before mutation. Keep this backup secure: it contains all vault data. This is a content backup, not an ownership/ACL preservation tool. The CLI requires exclusive offline access; it cannot prevent an unrelated process from changing files after preflight.

## Restore After Failure

A write failure or process interruption can leave a partial migration. Do not rerun against that state. The backup remains unchanged, and its manifest remains `backed-up` unless all writes and deletions completed. No automatic rollback risks overwriting newly introduced external data.

1. Stop every vault writer. Locate the sibling backup printed by the CLI (or the newest sibling containing a complete manifest if the process was killed).
2. Verify the backup `vault/` files against the byte counts and SHA-256 hashes in `manifest.json`. Do not restore a backup without a complete manifest or with mismatching files.
3. Rename the current vault to a different, unused sibling path, retaining it for diagnosis. Do not copy the backup over the partial vault: that would leave newly created files behind.
4. Copy the entire backup `vault/` directory to the original vault path recorded in the manifest, including hidden files and empty directories. For example, on macOS/Linux, use `cp -R "/absolute/backup/vault" "/absolute/original-vault"` only after the original path has been renamed and is absent.
5. Verify the restored file list and hashes against the manifest. Keep both the backup and failed vault until recovery is confirmed. Resolve the original failure before trying another dry run and explicit apply.
