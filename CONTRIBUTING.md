# Contributing to RouterLens

Thank you for helping make home Wi-Fi easy to understand for everyone! Whether you are a developer or a router owner who has never written a line of code, you can help RouterLens support more modems and platforms.

---

## 1. Help Without Coding

### A. Test Our Beta Router Adapters
We include Beta adapters for three popular non-Huawei router platforms that need real hardware verification:
- **`openwrt-luci`** — OpenWrt / ImmortalWrt / GL.iNet (`/ubus`)
- **`mikrotik-rest`** — MikroTik RouterOS v7+ (`/rest/*`)
- **`asus-wrt`** — ASUS / AsusWRT-Merlin (`/login.cgi` + `/appGet.cgi`)
- Additional **Huawei EchoLife** models (`HG8245H`, `HG8145V5`, `EG8145V5`, etc.)

To test: run `npm start`, pick the adapter in **Settings**, test it, and open a **Bug Report** or **New Modem Request** issue sharing your exact model, firmware version, and what worked vs. what didn't.

### B. Request Support for Another Modem (ZTE, FiberHome, TP-Link, Tenda, Nokia, D-Link)
Open a **New Modem Request** issue with:
1. Brand and exact model number (from the sticker on the back/bottom)
2. Firmware version (from your modem's status page)
3. Which stats the modem shows (devices, Wi-Fi signal, SSID bytes, WAN bytes, fiber power)
4. *Optional:* **Sanitized** screenshots or page structure from Chrome DevTools:
   - Open your modem's settings page → press **`F12`** → **Network** tab → click the **Connected Devices** or **Status** menu → right-click the request → note the URL path and field names.

> **IMPORTANT SECURITY RULE:** NEVER post your **admin password**, **Wi-Fi password**, **ISP PPPoE username**, **serial number**, **public IP address**, or full unedited cookies/HAR files!

---

## 2. Add a New Router / Modem Adapter (Developers)

Adding a new router brand takes **2 steps** — the **Settings dropdown updates automatically** from `/api/adapters`!

### Step 1: Copy the starter template
```bash
cp lib/adapters/template-adapter.mjs lib/adapters/<brand-model>.mjs
```
Implement these 3 methods (strictly **read-only**, **zero external dependencies**):
- `configure({ modemUrl, username, password })`
- `async fetchSnapshot()` → returns `{ fetchedAt, modem, optical, wan, ssids, lanPorts, devices }` (exact shape documented inside `template-adapter.mjs`)
- `async logout()` → ends the router session cleanly (no-op if stateless)

### Step 2: Register it in `lib/adapters/index.mjs`
```js
{
  id: 'zte-f660',
  label: 'ZTE ZXHN F660 / F670 — Beta',
  needsAuth: true,
  defaultUrl: 'http://192.168.1.1',
  status: 'beta',
  description: 'Read-only stats for ZTE ZXHN fiber ONTs.',
  create: () => new ZteF660Adapter(),
}
```
Also add your new file to the `"check"` script in `package.json` and update the compatibility table in `README.md`.

### Non-Negotiable Adapter Rules
1. **Strictly read-only:** never alter router config, Wi-Fi, DNS, QoS, or reboot the device.
2. **No `eval()` / `new Function()`:** parse HTML/JS/XML/JSON safely.
3. **Strip secrets:** never return passwords, Wi-Fi PSKs, PPPoE usernames, or serial numbers.
4. **Lockout protection:** check login-attempt/lockout flags when available and back off after failed logins.
5. **Zero dependencies:** Node.js built-ins only (`fetch`, `http`, `https`, `crypto`, `child_process`).
6. **Clean reuse:** reuse `normalizeBaseUrl()` from `lib/huawei-client.mjs` and `normalizeMac()`, `lookupVendor()`, `detectDeviceCategory()`, `classifySignal()`, and `computeCounterDelta()` from `lib/huawei-parser.mjs`.

### Brand-Specific Hints for Contributors
- **ZTE ZXHN (`F660` / `F670` / `F680`):** firmware varies heavily across V5/V6/V7/V8/V9 (some use `Frm_Logintoken` + SHA-256 + `getpage.lua`; others use XML AJAX). Always note which firmware version(s) you tested!
- **TP-Link Archer / Deco:** newer models encrypt login payloads using RSA/AES keys served by the router; check whether `node:crypto` can handle it cleanly with zero external packages.
- **FiberHome / Nokia / Tenda / D-Link:** inspect the Network tab while opening the Connected Devices and Status pages; start with a minimal working `devices` + `wan` snapshot first — fiber/signal fields can come in a follow-up PR.

---

## 3. Improve Linux & macOS System Stats
Look at `lib/system-stats.mjs`. Windows already uses `Get-NetAdapterStatistics` for exact 64-bit PC download/upload speed and bytes. Great first PRs:
- **Linux:** read `/proc/net/dev` every 2 seconds for the active interface.
- **macOS:** parse `netstat -ib` for the active interface.

---

## 4. Local Setup, Checks & Tests

```bash
# 1. Run with fake sample data (never touches data/)
npm run demo

# 2. Syntax-check every file
npm run check

# 3. Run unit tests (zero dependencies, uses node:test)
npm test
```

> **Windows PowerShell tip:** if `npm` shows an execution-policy error, use `npm.cmd run check` and `npm.cmd test` (or `node --test test/routerlens.test.mjs`).

## 5. Before Opening a Pull Request
- Run `npm run check` and `npm test` — both must pass (GitHub Actions CI runs them automatically on Node 20 and 22).
- Run `git status` and make sure **no** `data/`, `data-demo/`, `.env`, passwords, real MACs, real Wi-Fi names, or personal screenshots are staged.
- Keep PRs focused, clean, and HTML-escaped with `esc()` for any router-supplied text rendered in the UI.
- Note what you tested (Demo Mode, OS, exact router model & firmware version).
