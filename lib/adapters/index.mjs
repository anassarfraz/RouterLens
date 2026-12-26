import { HuaweiClient } from '../huawei-client.mjs';
import { OpenWrtLuciAdapter } from './openwrt-luci.mjs';
import { MikroTikRestAdapter } from './mikrotik-rest.mjs';
import { AsusWrtAdapter } from './asus-wrt.mjs';
import { UniversalArpScanner } from './universal-scanner.mjs';
import { DemoAdapter } from './demo-adapter.mjs';

/**
 * Central RouterLens modem & router adapter registry.
 *
 * Adding a new brand is 2 simple steps (the UI Settings dropdown updates automatically!):
 *   1. Copy `template-adapter.mjs` to `<brand-model>.mjs` and implement
 *      `configure()`, `async fetchSnapshot()`, and `async logout()`.
 *   2. Add one entry to `ADAPTER_REGISTRY` below.
 */
export const ADAPTER_REGISTRY = [
  {
    id: 'huawei-ont',
    label: 'Huawei EchoLife ONT (HS8145C5 / HG8245H / V5) — Tested',
    needsAuth: true,
    defaultUrl: 'http://192.168.100.1',
    status: 'tested',
    description: 'Full read-only stats: Wi-Fi networks, live speeds, signal strength, WAN/LAN counters, fiber optical power, and connected devices.',
    create: () => new HuaweiClient(),
  },
  {
    id: 'openwrt-luci',
    label: 'OpenWrt / LuCI / GL.iNet (ubus JSON-RPC) — Beta',
    needsAuth: true,
    defaultUrl: 'http://192.168.1.1',
    status: 'beta',
    description: 'Uses OpenWrt’s official /ubus JSON-RPC API for Wi-Fi SSIDs, client signal/rates, DHCP leases, and WAN bytes. Hardware testers welcome!',
    create: () => new OpenWrtLuciAdapter(),
  },
  {
    id: 'mikrotik-rest',
    label: 'MikroTik RouterOS v7+ (REST API) — Beta',
    needsAuth: true,
    defaultUrl: 'http://192.168.88.1',
    status: 'beta',
    description: 'Uses RouterOS v7 REST API (/rest/*) with HTTP Basic Auth. Enable www or www-ssl and use a user with read/api policy. Hardware testers welcome!',
    create: () => new MikroTikRestAdapter(),
  },
  {
    id: 'asus-wrt',
    label: 'ASUS / AsusWRT-Merlin (appGet API) — Beta',
    needsAuth: true,
    defaultUrl: 'http://192.168.50.1',
    status: 'beta',
    description: 'Uses ASUSWRT /login.cgi + /appGet.cgi for connected clients, Wi-Fi signal/rates, WAN totals, and uptime. Hardware testers welcome!',
    create: () => new AsusWrtAdapter(),
  },
  {
    id: 'universal-arp',
    label: 'Universal Scanner (Any modem/router — no login needed)',
    needsAuth: false,
    defaultUrl: 'http://192.168.1.1',
    status: 'tested',
    description: 'Works with any router brand (ZTE, FiberHome, TP-Link, Tenda, Nokia, D-Link, etc.) without a password. Shows LAN devices, This PC speed, and internet ping.',
    create: () => new UniversalArpScanner(),
  },
  {
    id: 'demo',
    label: 'Demo Mode (Simulated sample data — no modem needed)',
    needsAuth: false,
    defaultUrl: '',
    status: 'demo',
    description: 'Preview every chart, badge, alert, and report with realistic fake data. Great for contributors and testing UI changes.',
    create: () => new DemoAdapter(),
  },
];

export function getAdapterMeta(id) {
  return ADAPTER_REGISTRY.find((a) => a.id === id) || ADAPTER_REGISTRY[0];
}

export function listAdapters() {
  return ADAPTER_REGISTRY.map(({ id, label, needsAuth, defaultUrl, status, description }) => ({
    id,
    label,
    needsAuth,
    defaultUrl,
    status,
    description,
  }));
}
