# Security Policy

RouterLens handles local router status pages and credentials, so security and privacy are core design principles.

## Security Guarantees

- **Localhost only:** the server binds strictly to `127.0.0.1` (not `0.0.0.0`) so other devices on your network cannot access the dashboard or API.
- **Strictly read-only:** RouterLens only reads modem status pages. It never changes Wi-Fi, DNS, QoS, firewall, or admin settings, and never reboots your modem.
- **Zero telemetry & zero dependencies:** no analytics, no cloud servers, no external CDNs, and no third-party `npm` packages.
- **Credential protection:**
  - Modem passwords live only inside `data/config.json` (excluded via `.gitignore`).
  - `/api/config` never returns your saved password to the browser.
  - Sensitive router values (PPPoE username/password, Wi-Fi PSKs, device serial numbers) are stripped before reaching the UI or CSV exports.
- **Safe parsing & XSS protection:**
  - Router payloads are parsed without `eval()` or `new Function()`.
  - All router-supplied strings (hostnames, SSIDs, notes) are HTML-escaped before rendering.
- **Origin checking:** non-`GET` API requests from external browser origins are rejected.
- **Lockout protection:** the Huawei adapter checks lockout status before attempting login and backs off on failed attempts.

## Reporting a Vulnerability

If you discover a security issue in RouterLens, please **do not** open a public issue with exploit details. Instead, use GitHub's **Private Vulnerability Reporting** (under the repository's **Security** tab) or contact the maintainer privately via GitHub (`@anassarfraz`).

Please include:
- A clear description of the issue and potential impact
- Steps to reproduce (using Demo Mode or sanitized samples)
- Any suggested fix

## User Safety Tips
- **Never commit `data/`** or share your `data/config.json` file.
- If your modem still uses a factory default admin login, consider changing it in your modem settings.
