---
description: Repository rules and safety constraints for contributing to RouterLens.
---

# RouterLens — Agent & Contributor Rules

RouterLens is a **zero-dependency, local-only, read-only** web dashboard for home modems and routers (`127.0.0.1:8787`, Node.js ESM `"type": "module"`).

## Non-Negotiable Rules
1. **Zero external dependencies:** Never add `npm` packages or external CDN fonts/scripts. Use Node.js built-ins and vanilla HTML/CSS/JS only.
2. **Strictly read-only on modems/routers:** Never modify Wi-Fi, DNS, QoS, firewall, or admin settings, and never trigger router reboots.
3. **Localhost only:** Keep `server.mjs` bound to `127.0.0.1`. Do not re-add public exposure, telemetry, cloud sync, or mobile/PWA/LAN bindings unless explicitly requested.
4. **Never commit secrets or private data:** Never stage or embed `data/`, `data-demo/`, `.env`, router passwords, Wi-Fi PSKs, PPPoE usernames, serial numbers, personal MACs, real Wi-Fi SSIDs, or personal LAN IPs.
5. **Safe parsing & XSS protection:** Never use `eval()` or `new Function()` on router payloads. Always escape router-supplied strings with `esc()` before inserting into HTML in `public/app.js`.
6. **Lockout protection:** When writing stateful router login adapters, check login-attempt/lockout status before submitting credentials and back off after failed attempts.
7. **Reuse shared helpers:** Use `normalizeBaseUrl()` from `lib/huawei-client.mjs` and `normalizeMac()`, `lookupVendor()`, `detectDeviceCategory()`, `classifySignal()`, and `computeCounterDelta()` from `lib/huawei-parser.mjs`.

## Key Layout
- `server.mjs` — HTTP server, REST API, background polling orchestration
- `lib/adapters/index.mjs` — Central adapter registry (UI Settings dropdown loads from `/api/adapters`)
- `lib/adapters/template-adapter.mjs` — Starter contract for new router brands
- `lib/store.mjs` — Local atomic JSON storage (`data/config.json`, `aliases.json`, `history.json`)
- `lib/internet-health.mjs` — Router vs. external TCP ping, DNS timing, outage history
- `lib/system-stats.mjs` — OS CPU/RAM and Windows 64-bit network adapter speed
- `lib/traffic-analyzer.mjs` — Heavy/Moderate/Light coloring & slowdown detection
- `public/` — Single-page dashboard (`index.html`, `styles.css`, `app.js`)
- `test/routerlens.test.mjs` — Zero-dependency `node:test` test suite

## Required Verification Before Finishing Any Change
- Run `npm run check` (or `npm.cmd run check` in Windows PowerShell).
- Run `npm test` (or `npm.cmd test` in Windows PowerShell) — all tests must pass.
- Check `git status` and confirm `data/` and `data-demo/` are never tracked.
- For UI changes, verify cleanly in Demo Mode (`node server.mjs --demo`).

## Workspace Skills
- `.agents/skills/routerlens-add-adapter/SKILL.md` — Procedure for adding a new read-only modem/router adapter.
- `.agents/skills/routerlens-release-check/SKILL.md` — Procedure for pre-push privacy, test, and Demo Mode verification.
