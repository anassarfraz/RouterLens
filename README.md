<div align="center">

# RouterLens

**A simple, zero-dependency, local-only dashboard that turns confusing modem settings into one plain-English page.**

See who is connected to your Wi-Fi, live download/upload speeds, which device is slowing everyone down, real internet ping health, and your own PC's speed, CPU, and RAM — **all on `127.0.0.1` with zero cloud and zero `npm install`.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A518-339933.svg)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#why-routerlens)
[![Mode](https://img.shields.io/badge/modem%20access-read--only-success.svg)](./SECURITY.md)
[![Tests](https://img.shields.io/badge/tests-node%3Atest-blue.svg)](./test/routerlens.test.mjs)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-orange.svg)](./CONTRIBUTING.md)

</div>

---

## Screenshots

*All screenshots below are captured in **Demo Mode** (`node server.mjs --demo`) using 100% synthetic sample data.*

### Overview (Light & Dark Mode)
![RouterLens Overview — Light Mode](./docs/screenshots/overview-light.png)

<details>
<summary>View Dark Mode, Slowdown Detector, Devices Table & Built-in Guide</summary>

#### Dark Mode
![RouterLens Overview — Dark Mode](./docs/screenshots/overview-dark.png)

#### Who Is Using Most Internet & Slowing Others? + Live Charts
![RouterLens Slowdown Detector and Live Speed Charts](./docs/screenshots/slowdown-and-charts.png)

#### Connected Devices Table (Color-Coded & Honest Attribution)
![RouterLens Connected Devices Table](./docs/screenshots/devices-table.png)

#### Built-In Printable Guide Modal
![RouterLens Guide Modal](./docs/screenshots/guide-modal.png)

</details>

---

## Why RouterLens?

Most ISP fiber modems have confusing admin panels that hide basic answers:
- *How many devices are using my Wi-Fi right now?*
- *Which device is consuming the most internet and making everything lag?*
- *Is the slowdown my ISP's fault, high upload traffic, or a weak Wi-Fi device?*
- *How much speed and data is **this PC** using?*

**RouterLens** answers all of that on **one calm, beginner-friendly page**, including a built-in **Guide** pop-up button that explains every number, color, and signal in plain English.

---

## Features

- **Plain-English Live Summary Banner** — one sentence telling you connected devices, live speed (`Mbps` and `KB/s`), busiest Wi-Fi, peak today, and your PC's stats.
- **Who Is Using Most Internet & Slowing Others?** — color-coded **Heavy** (red), **Moderate** (amber), and **Light** (green) rankings, lag detection, high-upload congestion warnings, and weak 2.4 GHz Wi-Fi drag alerts.
- **This Computer (System Speed & Usage)** — exact 64-bit live download/upload speed, total data used since boot, `%` share of home speed, CPU %, and RAM % (Windows; Linux/macOS PRs welcome!).
- **Real Internet Status + Wi-Fi vs. ISP Diagnosis** — probes both your **local router/modem** and external servers (`1.1.1.1` / `8.8.8.8`) to tell you immediately whether lag is **local Wi-Fi** or **your ISP/fiber line**, plus packet loss `%`, jitter, DNS speed, 24 live dots, and an **Outage History** log.
- **Opt-In Live Alerts** — click **Alerts** in the header for browser notifications & toasts when a new untrusted device joins, internet drops/recovers, or lag spikes.
- **One-Click `Trust All Online` & Exports** — baseline your known home devices in one click, export **Devices CSV**, **Daily CSV**, or **Full JSON Snapshot**, and use **Copy Sanitized Info** when filing GitHub modem/bug reports.
- **Smart Device Attribution (100% Honest, Zero Fake Numbers):**
  - **`Exact · This PC`** — measured directly from your OS network adapter.
  - **`Exact · Sole device`** — when only one device is on a Wi-Fi SSID or LAN port.
  - **`Shared`** — clearly labeled when stock modem firmware doesn't split bytes per client; on shared SSIDs containing This PC, RouterLens subtracts This PC's exact speed to show what the *other devices combined* are pulling.
- **Device Labels & Alerts** — rename devices (e.g. *"Living Room TV"*), pick icons, mark **Trusted**, and spot unknown `New` devices instantly.
- **Reports & Exports** — rolling live speed chart, hourly bars, 14-day daily report, connect/disconnect activity log, fiber optical health (`dBm`, temperature), LAN1–LAN4 status, and **CSV exports**.
- **Built-in Guide Modal** — click **Guide** in the top header for a printable plain-English reference of every metric and color.
- **Light & Dark Mode** — zero external fonts or CDNs; works 100% offline.
- **Pluggable Modem Adapters + Demo Mode** — test everything immediately with fake sample data (`--demo`) or switch to **Universal Scanner** for any router brand.

---

## Quick Start

### Requirements
- **Node.js 18 or newer** ([nodejs.org](https://nodejs.org/))
- No `npm install` needed! Zero external packages.

### Option 1: Try Demo Mode (No Modem Needed)
- **Windows:** double-click **`start-demo.bat`**
- **Any OS:**
  ```bash
  git clone https://github.com/anassarfraz/RouterLens.git
  cd RouterLens
  node server.mjs --demo
  ```
  Then open **http://127.0.0.1:8787**.

### Option 2: Connect to Your Real Modem
- **Windows:** double-click **`start.bat`**
- **Any OS:**
  ```bash
  node server.mjs
  ```
- Open **http://127.0.0.1:8787**, choose your **Modem / router mode** in **Settings**, enter your modem's local address and login (for supported full-stats adapters), and click **Test & Connect**.

Your login is saved privately inside `data/config.json` on your own PC only (ignored by `.gitignore`).

---

## Modem & Router Compatibility

**Contributors wanted!** Add your router brand or help test models below — see **[CONTRIBUTING.md](./CONTRIBUTING.md)**.

| Brand / Model | Mode ID | Status | What's Supported |
| --- | --- | :---: | --- |
| **Huawei EchoLife HS8145C5** (`V5R019C20S245`) | `huawei-ont` | ✅ Tested | Full stats: Wi-Fi SSIDs, bytes, signal, link rate, WAN, LAN1–4, fiber power, uptime |
| **Other Huawei EchoLife V5 / HG8245H / HG8145V5 / EG8145V5** | `huawei-ont` | 🧪 Likely compatible | Please open a report if you test one! |
| **OpenWrt / ImmortalWrt / GL.iNet** (`/ubus` JSON-RPC) | `openwrt-luci` | 🧪 Beta — tester needed | Wi-Fi SSIDs, bytes, signal, link rate, DHCP leases, WAN bytes, uptime |
| **MikroTik RouterOS v7+** (`/rest/*` REST API) | `mikrotik-rest` | 🧪 Beta — tester needed | Interfaces, LAN/Wi-Fi bytes, DHCP leases, wireless signal/rates, uptime |
| **ASUS / AsusWRT-Merlin** (`/appGet.cgi`) | `asus-wrt` | 🧪 Beta — tester needed | Connected clients, Wi-Fi signal/rates, WAN totals, uptime |
| **Any Router / Modem (No Login)** | `universal-arp` | ✅ Works | Connected LAN devices (ARP), This PC exact speed/CPU/RAM, real internet ping |
| **Demo Mode (Sample Data)** | `demo` | ✅ Built-in | Simulated traffic, devices, and alerts for UI/contributor testing |
| **ZTE** (`F660` / `F670` / `F680`) | — | 🙋 Seeking contributor | Copy `lib/adapters/template-adapter.mjs` (see `CONTRIBUTING.md`) |
| **FiberHome** (`HG6243C` / `AN5506`) | — | 🙋 Seeking contributor | Open an issue or PR |
| **TP-Link** (`Archer` / `Deco` / `TL-WR`) | — | 🙋 Seeking contributor | Open an issue or PR |
| **Nokia / Tenda / D-Link** | — | 🙋 Seeking contributor | Open an issue or PR |

### Platform Support for "This Computer (System)"
- ✅ **Windows 10/11** — CPU, RAM, and 64-bit live network adapter speed/bytes (`Get-NetAdapterStatistics`).
- 🙋 **Linux** — CPU & RAM work today; PR welcome for `/proc/net/dev` adapter counters.
- 🙋 **macOS** — CPU & RAM work today; PR welcome for `netstat -ib` adapter counters.

---

## How It Works

```mermaid
flowchart LR
    Browser["Browser UI\n(127.0.0.1:8787)"] <-->|"JSON every 2s"| Server["server.mjs\n(Node.js, 0 deps)"]
    Server --> Adapter["Active Modem Adapter\n(lib/adapters/)"]
    Server --> Sys["System Monitor\n(CPU, RAM, PC Adapter)"]
    Server --> Probe["Internet Health Probe\n(1.1.1.1 / 8.8.8.8)"]
    Server --> Store["Local JSON Storage\n(data/ — gitignored)"]
```

- **Modem adapters** are strictly **read-only** and check login lockout counters before authenticating.
- **No `eval()`**, **no telemetry**, **no cloud**, and binds strictly to **`127.0.0.1`**.
- **Clean shutdown** (`Ctrl + C`) saves history and logs out of the modem automatically.

Read more in **[SECURITY.md](./SECURITY.md)**.

---

## Project Structure

```text
RouterLens/
├── server.mjs                    # Local HTTP server & REST API (127.0.0.1:8787)
├── start.bat                     # Windows one-click launcher
├── start-demo.bat                # Windows one-click Demo Mode launcher
├── lib/
│   ├── adapters/
│   │   ├── index.mjs             # Central adapter registry (UI dropdown loads from here!)
│   │   ├── openwrt-luci.mjs      # OpenWrt / LuCI / GL.iNet ubus JSON-RPC adapter (Beta)
│   │   ├── mikrotik-rest.mjs     # MikroTik RouterOS v7+ REST API adapter (Beta)
│   │   ├── asus-wrt.mjs          # ASUS / AsusWRT-Merlin appGet adapter (Beta)
│   │   ├── universal-scanner.mjs # Password-free ARP scanner for any router
│   │   ├── demo-adapter.mjs      # Synthetic sample data adapter
│   │   ├── template-adapter.mjs  # Copy-paste starter template for new brands
│   │   └── README.md             # Adapter directory quick guide
├── test/
│   └── routerlens.test.mjs       # Zero-dependency node:test unit tests
├── .agents/skills/               # AI coding agent skills (add-adapter, release-check)
├── AGENTS.md                     # Repository rules for contributors & AI coding tools
├── .github/workflows/ci.yml      # GitHub Actions CI (Node 20 & 22)
│   ├── huawei-client.mjs         # Read-only Huawei EchoLife ONT HTTP client
│   ├── huawei-parser.mjs         # Zero-eval parser, OUI vendor lookup, 32-bit wrap math
│   ├── internet-health.mjs       # Live TCP ping, jitter, loss %, DNS timing
│   ├── system-stats.mjs          # OS CPU, RAM, and Windows 64-bit adapter speed
│   ├── traffic-analyzer.mjs      # Heavy/Moderate/Light coloring & slowdown detector
│   └── store.mjs                 # Atomic local JSON persistence (hourly/daily/aliases)
└── public/
    ├── index.html                # Single-page UI + Guide, Settings & Device modals
    ├── styles.css                # Responsive Light/Dark CSS + print styles for Guide
    └── app.js                    # Zero-dependency UI & inline SVG charts
```

---

## Roadmap & Good First Issues

- [ ] Add **ZTE**, **FiberHome**, **TP-Link**, **Tenda**, **ASUS**, and **Nokia ONT** adapters
- [ ] Add **Linux** (`/proc/net/dev`) and **macOS** (`netstat -ib`) adapter speed readers
- [ ] Add **optional desktop notifications** when an unknown device connects or internet drops
- [ ] Add **SQLite** optional storage backend for multi-year history
- [ ] Add **Docker** optional deployment profile (still local LAN only)
- [ ] Add unit tests for `lib/huawei-parser.mjs` using sanitized fixture files

---

## Contributing

Contributions of all sizes are welcome — **even if you don't code!**
- **Non-coders:** open a **[New Modem Request](https://github.com/anassarfraz/RouterLens/issues/new?template=new-modem-request.yml)** issue with your modem brand, model, firmware version, and *sanitized* screenshots (**never** post passwords, serial numbers, public IPs, or Wi-Fi keys).
- **Developers:** read **[CONTRIBUTING.md](./CONTRIBUTING.md)** for the 3-method adapter contract, `template-adapter.mjs`, full schema, and tests (`npm run check && npm test`).

---

## Security & Privacy

RouterLens is read-only and local-first. See **[SECURITY.md](./SECURITY.md)** before reporting any security concern.

## License

Released under the **[MIT License](./LICENSE)** — Copyright © 2026 [Anas Sarfraz](https://github.com/anassarfraz).
