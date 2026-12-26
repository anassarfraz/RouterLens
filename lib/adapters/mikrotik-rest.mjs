import { normalizeBaseUrl } from '../huawei-client.mjs';
import {
  normalizeMac,
  lookupVendor,
  detectDeviceCategory,
  isLocallyAdministeredMac,
  classifySignal,
} from '../huawei-parser.mjs';

function parseMikroTikUptime(str = '') {
  // Format examples: "1d7h44m20s", "2w3d1h", "15m10s"
  let sec = 0;
  const w = str.match(/(\d+)w/);
  const d = str.match(/(\d+)d/);
  const h = str.match(/(\d+)h/);
  const m = str.match(/(\d+)m/);
  const s = str.match(/(\d+)s/);
  if (w) sec += parseInt(w[1], 10) * 604800;
  if (d) sec += parseInt(d[1], 10) * 86400;
  if (h) sec += parseInt(h[1], 10) * 3600;
  if (m) sec += parseInt(m[1], 10) * 60;
  if (s) sec += parseInt(s[1], 10);
  return sec;
}

function parseSignalDbm(val = '') {
  const m = String(val).match(/-?\d+/);
  return m ? parseInt(m[0], 10) : null;
}

/**
 * Strictly read-only adapter for MikroTik RouterOS v7+ using the official REST API (`/rest/...`).
 * Requires `www` (HTTP) or `www-ssl` (HTTPS) enabled on the router and a user with read/api policy.
 *
 * Status: Implemented from MikroTik RouterOS v7 REST API docs — community hardware testers welcome!
 */
export class MikroTikRestAdapter {
  constructor() {
    this.baseUrl = '';
    this.username = '';
    this.password = '';
  }

  configure({ modemUrl, username, password }) {
    this.baseUrl = normalizeBaseUrl(modemUrl || 'http://192.168.88.1');
    this.username = String(username || '').trim();
    this.password = String(password || '');
  }

  async logout() {
    // REST API is stateless Basic Auth
  }

  async _get(path, timeoutMs = 8000) {
    if (!this.baseUrl || !this.username || !this.password) {
      throw new Error('MikroTik address, username, and password are required.');
    }
    const auth = Buffer.from(`${this.username}:${this.password}`, 'utf8').toString('base64');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          Authorization: `Basic ${auth}`,
          Accept: 'application/json',
        },
      });
      if (res.status === 401) {
        throw new Error('MikroTik authentication failed — check username, password, and api/read policy.');
      }
      if (!res.ok) {
        throw new Error(`MikroTik REST API returned HTTP ${res.status} on ${path}.`);
      }
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchSnapshot() {
    const fetchedAt = Date.now();
    const [resource, interfaces, leases, legacyWifiReg, newWifiReg] = await Promise.all([
      this._get('/rest/system/resource'),
      this._get('/rest/interface').catch(() => []),
      this._get('/rest/ip/dhcp-server/lease').catch(() => []),
      this._get('/rest/interface/wireless/registration-table').catch(() => []),
      this._get('/rest/interface/wifi/registration-table').catch(() => []),
    ]);

    const ifList = Array.isArray(interfaces) ? interfaces : [];
    const wanIf =
      ifList.find((i) => /pppoe/i.test(i.type || '') && i.running === 'true') ||
      ifList.find((i) => /^ether1$|^wan/i.test(i.name || '')) ||
      ifList.find((i) => i.running === 'true');

    const wifiRegs = [
      ...(Array.isArray(legacyWifiReg) ? legacyWifiReg : []),
      ...(Array.isArray(newWifiReg) ? newWifiReg : []),
    ];
    const regByMac = new Map();
    for (const r of wifiRegs) {
      const mac = normalizeMac(r['mac-address'] || '');
      if (!mac) continue;
      const rssiInfo = classifySignal(parseSignalDbm(r['signal-strength'] || r.signal || ''));
      regByMac.set(mac, {
        iface: r.interface || 'Wi-Fi',
        rssi: rssiInfo.rssi,
        signalBars: rssiInfo.bars,
        signalLabel: rssiInfo.label,
        signalTone: rssiInfo.tone,
        uptimeSec: parseMikroTikUptime(r.uptime || ''),
        rxMbps: parseSignalDbm(r['rx-rate'] || ''),
        txMbps: parseSignalDbm(r['tx-rate'] || ''),
      });
    }

    const ssids = ifList
      .filter((i) => /wlan|wifi/i.test(i.type || '') || /wlan|wifi/i.test(i.name || ''))
      .map((i) => ({
        portId: i.name,
        name: i.name,
        band: /5|ax5|ac/i.test(i.name || '') ? '5 GHz' : '2.4 GHz',
        enabled: i.disabled !== 'true',
        hidden: false,
        maxClients: 0,
        downloadBytes: Number(i['tx-byte']) || 0,
        uploadBytes: Number(i['rx-byte']) || 0,
        downloadPackets: Number(i['tx-packet']) || 0,
        uploadPackets: Number(i['rx-packet']) || 0,
        onlineCount: [...regByMac.values()].filter((r) => r.iface === i.name).length,
      }));

    const lanPorts = ifList
      .filter((i) => /^ether/i.test(i.name || ''))
      .map((i, idx) => ({
        portId: i.name,
        name: i.name || `LAN ${idx + 1}`,
        connected: i.running === 'true',
        linkDetected: i.running === 'true',
        speedMode: '',
        downloadPackets: Number(i['tx-packet']) || 0,
        downloadBytes: Number(i['tx-byte']) || 0,
        uploadPackets: Number(i['rx-packet']) || 0,
        uploadBytes: Number(i['rx-byte']) || 0,
        onlineCount: 0,
      }));

    const devices = [];
    const seen = new Set();
    for (const l of Array.isArray(leases) ? leases : []) {
      const mac = normalizeMac(l['mac-address'] || '');
      if (!mac || seen.has(mac)) continue;
      seen.add(mac);
      const reg = regByMac.get(mac);
      const hostname = l['host-name'] || l.comment || '';
      const vendor = lookupVendor(mac);
      const online = l.status === 'bound' || Boolean(reg);
      devices.push({
        mac,
        ip: l.address || '',
        hostname,
        modemAlias: l.comment || '',
        vendor,
        isPrivateMac: isLocallyAdministeredMac(mac),
        detectedCategory: detectDeviceCategory(hostname, '', vendor),
        devType: reg ? 'Wi-Fi' : 'DHCP',
        ipType: l.dynamic === 'true' ? 'DHCP' : 'Static',
        online,
        connectionType: reg ? 'wifi' : 'lan',
        portId: reg ? reg.iface : (l.server || 'LAN'),
        networkName: reg ? reg.iface : 'Wired / DHCP',
        band: reg ? (/5/i.test(reg.iface) ? '5 GHz' : '2.4 GHz') : 'Cable',
        connectedSeconds: reg?.uptimeSec || 0,
        leaseRemainingSec: 0,
        signalRssi: reg ? reg.rssi : null,
        signalBars: reg ? reg.signalBars : 0,
        signalLabel: reg ? reg.signalLabel : 'Wired',
        signalTone: reg ? reg.signalTone : 'neutral',
        rxLinkMbps: reg ? reg.rxMbps : null,
        txLinkMbps: reg ? reg.txMbps : null,
        wifiMode: '',
        antenna: '',
      });
    }

    return {
      fetchedAt,
      mode: 'mikrotik-rest',
      modem: {
        model: resource?.['board-name'] || 'MikroTik Router',
        hardwareVersion: resource?.['architecture-name'] || '',
        softwareVersion: resource?.version ? `RouterOS ${resource.version}` : 'RouterOS v7',
        vendorId: 'MikroTik',
        releaseTime: '',
        uptimeSec: parseMikroTikUptime(resource?.uptime || ''),
        ponMode: 'WAN',
        ponStatus: wanIf?.running === 'true' ? 'ONLINE' : 'OFFLINE',
      },
      optical: {
        txPowerDbm: null,
        rxPowerDbm: null,
        voltageMv: 0,
        temperatureC: 0,
        biasMa: 0,
        losStatus: false,
        healthLabel: 'N/A (RouterOS)',
        healthTone: 'neutral',
      },
      wan: {
        connected: wanIf?.running === 'true',
        status: wanIf?.running === 'true' ? 'Connected' : 'Disconnected',
        type: String(wanIf?.type || 'WAN').toUpperCase(),
        uptimeSec: parseMikroTikUptime(resource?.uptime || ''),
        dns: '',
        downloadBytes: Number(wanIf?.['rx-byte']) || 0,
        uploadBytes: Number(wanIf?.['tx-byte']) || 0,
        downloadPackets: Number(wanIf?.['rx-packet']) || 0,
        uploadPackets: Number(wanIf?.['tx-packet']) || 0,
      },
      ssids,
      lanPorts,
      devices,
    };
  }
}
