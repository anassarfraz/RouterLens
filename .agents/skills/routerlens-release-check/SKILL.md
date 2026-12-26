---
name: routerlens-release-check
description: >-
  Use this skill when preparing RouterLens for a commit, pull request, GitHub
  push, or version release to verify syntax, unit tests, Demo Mode, .gitignore
  safety, and that no private modem data or secrets are leaked.
---

# RouterLens Pre-Push & Release Verification

Run every check below before committing, opening a PR, or pushing RouterLens to GitHub.

## Steps

1. **Syntax check**
   - Run `npm run check` (Windows PowerShell: `npm.cmd run check`).
   - Confirm exit code `0` across all server, adapter, test, and UI files.

2. **Unit tests**
   - Run `npm test` (Windows PowerShell: `npm.cmd test`).
   - Confirm 0 failures.

3. **Privacy & secret scan**
   - Search all tracked/unignored files (excluding `data/`, `data-demo/`, and `.git/`) for:
     - Passwords, default admin logins, Wi-Fi PSKs, PPPoE usernames
     - Device serial numbers, real MAC addresses, personal Wi-Fi names, personal LAN IPs (e.g., non-example addresses)
   - Verify `git check-ignore -v data data/config.json data/history.json data-demo` confirms `.gitignore` excludes them.
   - Verify `git status` lists no `data/`, `data-demo/`, `.env`, or personal screenshots.

4. **Demo Mode smoke check**
   - Start `node server.mjs --demo` on a temporary port (e.g., `PORT=8790`).
   - Request `/api/health`, `/api/adapters`, and `/api/state`.
   - Confirm `demoMode: true`, expected adapter list, and valid JSON state.
   - Stop the process cleanly and delete `data-demo/`.

5. **Release hygiene (when bumping version)**
   - Ensure `package.json` `"version"` matches the top entry in [CHANGELOG.md](../../../CHANGELOG.md).
   - Ensure [README.md](../../../README.md) compatibility statuses stay honest (`Tested` only for hardware-verified adapters, `Beta` for spec-only adapters).

## Expected Result
Report a concise summary of each passed check and flag any privacy hit or failing test before committing or pushing.
