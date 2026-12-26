# Changelog

All notable changes to **RouterLens** are documented here.

## [1.2.0] - 2026-12-26
### Added
- **Router vs. Internet Ping Diagnosis:** probes your local modem/router alongside `1.1.1.1` / `8.8.8.8` so RouterLens tells you clearly whether lag is **Wi-Fi / local** vs. **ISP / fiber line** (plus **Recent Internet Outages** log in the Activity Log tab!).
- **Live Browser Alerts (`Alerts On / Off`):** opt-in notifications & toasts for new untrusted devices joining your Wi-Fi, internet drops/recoveries, and sustained lag spikes.
- **One-Click `Trust All Online`:** mark all currently connected family/office devices as Trusted in a single click so future strangers stand out immediately.
- **Full Snapshot JSON Export** (`/api/export.json`) inside the Export menu.
- **Copy Sanitized Info** button inside *Fiber & LAN Info* (copies safe model/firmware/counts/ping with zero passwords, MACs, IPs, or serials for GitHub issues).
- **Privacy-safe Demo Mode system stats** (`Demo-PC`, synthetic adapter metrics, and no background PowerShell worker during `--demo`).
- **Demo Mode screenshots** in `docs/screenshots/` embedded directly in `README.md`.
- Unit tests for `diagnoseLatency` and `MonitorStore.trustOnlineDevices`.

## [1.1.0] - 2026-12-26
### Added
- **Multi-router adapter support (Beta — seeking hardware testers):**
  - `openwrt-luci` — OpenWrt / ImmortalWrt / GL.iNet via official `/ubus` JSON-RPC API
  - `mikrotik-rest` — MikroTik RouterOS v7+ via official `/rest/*` REST API
  - `asus-wrt` — ASUS / AsusWRT-Merlin via `/login.cgi` + `/appGet.cgi`
- **Dynamic Settings dropdown** populated directly from `/api/adapters` (adding a router adapter now requires zero UI edits).
- **Starter adapter template** (`lib/adapters/template-adapter.mjs`) and `lib/adapters/README.md`.
- **Zero-dependency unit test suite** (`npm test` using `node:test`) covering parsers, secret redaction, counter rollovers, adapter contract, Demo/Template schemas, and slowdown detection.
- **GitHub Actions CI workflow** (`.github/workflows/ci.yml`) running syntax checks and tests on Node 20 and 22.
- **Expanded Contributor Guide** (`CONTRIBUTING.md`) with non-coder DevTools capture steps and per-brand roadmap.

## [1.0.0] - 2026-12-26
### Added
- Initial public release of **RouterLens** (zero dependencies, local-only, read-only).
- Tested **Huawei EchoLife ONT (`HS8145C5`)** adapter, **Universal Scanner** (no login), and **Demo Mode** (`--demo`).
- Windows system speed/data (64-bit), CPU %, and RAM % monitoring.
- Real internet status probes (`1.1.1.1` / `8.8.8.8`), color-coded **Heavy / Moderate / Light** rankings, and slowdown detector.
- Built-in **Guide** pop-up modal (printable), device labeling/Trusted alerts, CSV exports, and light/dark mode.
