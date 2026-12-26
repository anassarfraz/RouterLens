# RouterLens Modem Adapters

Each file in this folder teaches RouterLens how to talk to a family of modems or routers in **read-only mode**.

## Included Adapters

| File | Adapter ID | Status |
| --- | --- | --- |
| `../huawei-client.mjs` | `huawei-ont` | Tested on real hardware (`HS8145C5`) |
| `openwrt-luci.mjs` | `openwrt-luci` | Built from OpenWrt `ubus` JSON-RPC spec — seeking hardware testers |
| `mikrotik-rest.mjs` | `mikrotik-rest` | Built from RouterOS v7 REST API docs — seeking hardware testers |
| `asus-wrt.mjs` | `asus-wrt` | Built from ASUSWRT `appGet.cgi` docs — seeking hardware testers |
| `universal-scanner.mjs` | `universal-arp` | Works with any router (no login required) |
| `demo-adapter.mjs` | `demo` | Synthetic sample data for UI & PR testing |
| `template-adapter.mjs` | *(starter only)* | Copy this to build a new adapter (ZTE, FiberHome, TP-Link, Tenda, Nokia, etc.) |

## Adding a New Brand (3 Steps)
1. Copy `template-adapter.mjs` to `<brand-model>.mjs`.
2. Add one entry to `ADAPTER_REGISTRY` in `index.mjs` — the Settings dropdown loads adapters automatically from `/api/adapters`!
3. Run `npm run check && npm test` and follow [../../CONTRIBUTING.md](../../CONTRIBUTING.md).
