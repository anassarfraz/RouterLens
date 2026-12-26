---
name: routerlens-add-adapter
description: >-
  Use this skill when adding support for a new modem or router brand/model
  (such as ZTE, FiberHome, TP-Link, Tenda, Nokia, or D-Link) to RouterLens,
  or when testing and updating an existing adapter in lib/adapters/.
---

# Add a New RouterLens Modem Adapter

Follow this procedure to add a strictly read-only, zero-dependency router adapter that automatically appears in the RouterLens Settings dropdown.

## Prerequisites
- Read [AGENTS.md](../../../AGENTS.md) and [CONTRIBUTING.md](../../../CONTRIBUTING.md).
- Inspect the starter contract in [template-adapter.mjs](../../../lib/adapters/template-adapter.mjs).
- Only use documented or user-verified read-only endpoints. Never guess destructive endpoints or bypass authentication.

## Steps

1. **Create the adapter file**
   - Copy `lib/adapters/template-adapter.mjs` to `lib/adapters/<brand-model>.mjs` (lowercase, hyphenated).
   - Implement the 3 required methods:
     - `configure({ modemUrl, username, password })`
     - `async fetchSnapshot()` returning `{ fetchedAt, modem, optical, wan, ssids, lanPorts, devices }`
     - `async logout()` (no-op if stateless)

2. **Enforce safety and accuracy**
   - Keep all router calls strictly read-only (no config changes or reboots).
   - Parse HTML/JS/XML/JSON without `eval()` or `new Function()`.
   - Strip/omit admin passwords, Wi-Fi PSKs, PPPoE usernames, and serial numbers from the returned snapshot.
   - Check login lockout counters when exposed by the router and back off on failed attempts.
   - Reuse `normalizeBaseUrl()` from `lib/huawei-client.mjs` and `normalizeMac()`, `lookupVendor()`, `detectDeviceCategory()`, `classifySignal()`, and `computeCounterDelta()` from `lib/huawei-parser.mjs`.
   - Set `optical.rxPowerDbm` / `txPowerDbm` to `null` and `healthTone: 'neutral'` for non-fiber routers.
   - Never fabricate per-device byte counts; leave shared counters at the SSID/WAN level so RouterLens's honest attribution stays accurate.

3. **Register the adapter**
   - Import and add one entry to `ADAPTER_REGISTRY` in [index.mjs](../../../lib/adapters/index.mjs) with `id`, `label`, `needsAuth`, `defaultUrl`, `status` (`'tested'` or `'beta'`), `description`, and `create`.
   - The Settings dropdown loads from `/api/adapters`, so **no edits** to `public/index.html` or `public/app.js` are required.

4. **Update scripts, docs, and tests**
   - Add `node --check lib/adapters/<brand-model>.mjs` to the `"check"` script in [package.json](../../../package.json).
   - Add a row in the compatibility table in [README.md](../../../README.md) (mark `🧪 Beta — tester needed` unless verified on physical hardware).
   - Add a row in [lib/adapters/README.md](../../../lib/adapters/README.md).
   - Add parser unit tests using **sanitized synthetic fixtures** in [routerlens.test.mjs](../../../test/routerlens.test.mjs).

## Verification
1. Run syntax checks: `npm run check` (or `npm.cmd run check` on Windows PowerShell).
2. Run unit tests: `npm test` (or `npm.cmd test` on Windows PowerShell).
3. Confirm the adapter contract test passes and reports the new adapter count.
4. Confirm zero personal credentials, MACs, SSIDs, serials, or real LAN IPs appear in the new adapter or test fixtures.
5. Start `node server.mjs --demo` and verify the new adapter appears in the Settings modal with the expected `defaultUrl` and `description`.
