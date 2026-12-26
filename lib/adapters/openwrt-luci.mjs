import { normalizeBaseUrl } from '../huawei-client.mjs';
import {
  normalizeMac,
  lookupVendor,
  detectDeviceCategory,
  isLocallyAdministeredMac,
  classifySignal,
} from '../huawei-parser.mjs';

/**
 * Strictly read-only adapter for OpenWrt / LuCI routers using the official `/ubus` JSON-RPC API.
 * Compatible with OpenWrt, ImmortalWrt, and GL.iNet (when LuCI/ubus RPC is enabled).
 *
 * Status: Implemented from OpenWrt ubus JSON-RPC specification — community hardware testers welcome!
 */
export class OpenWrtLuciAdapter {
  constructor() {
    this.baseUrl = '';
    this.username = 'root';
    this.password = '';
    this.session = null;
    this.rpcId = 1;
  }

  configure({ modemUrl, username, password }) {
    const cleanUrl = normalizeBaseUrl(modemUrl || 'http://192.168.1.1');
    const changed =
      cleanUrl !== this.baseUrl ||
      username !== this.username ||
      password !== this.password;
    this.baseUrl = cleanUrl;
    this.username = String(username || 'root').trim();
    this.password = String(password || '');
    if (changed) this.session = null;
  }

  async _ubus(sessionId, object, method, params = {}, timeoutMs = 8000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}/ubus`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: this.rpcId++,
          method: 'call',
          params: [sessionId, object, method, params],
        }),
      });
      if (!res.ok) {
        throw new Error(`OpenWrt ubus returned HTTP ${res.status}. Verify LuCI/uhttpd is enabled.`);
      }
      const json = await res.json();
      if (json.error) {
        throw new Error(`OpenWrt ubus error: ${json.error.message || json.error.code}`);
      }
      const result = json.result;
      if (!Array.isArray(result)) {
        throw new Error('Unexpected OpenWrt ubus response format.');
      }
      if (result[0] === 6) {
        throw new Error('SESSION_EXPIRED');
      }
      if (result[0] !== 0) {
        return null;
      }
      return result[1] ?? null;
    } finally {
      clearTimeout(timer);
    }
  }

  async login() {
    if (!this.baseUrl || !this.username || !this.password) {
      throw new Error('OpenWrt URL, username, and password are required.');
    }
    const data = await this._ubus('00000000000000000000000000000000', 'session', 'login', {
      username: this.username,
      password: this.password,
    });
    if (!data?.ubus_rpc_session) {
      throw new Error('OpenWrt login failed — check username/password and rpcd permissions.');
    }
    this.session = data.ubus_rpc_session;
  }

  async logout() {
    if (!this.session) return;
    try {
      await this._ubus(this.session, 'session', 'destroy', {}, 3000);
    } catch {
      // Best-effort logout
    } finally {
      this.session = null;
    }
  }

  async fetchSnapshot() {
    if (!this.session) await this.login();
    try {
      return await this._collect();
    } catch (err) {
      if (err?.message === 'SESSION_EXPIRED') {
        await this.login();
        return await this._collect();
      }
      throw err;
    }
  }

  async _collect() {
    const s = this.session;
    const fetchedAt = Date.now();

    const [board, sysInfo, netIfaces, netDevs, dhcpData, hostHints, iwDevs] = await Promise.all([
      this._ubus(s, 'system', 'board').catch(() => null),
      this._ubus(s, 'system', 'info').catch(() => null),
      this._ubus(s, 'network.interface', 'dump').catch(() => null),
      this._ubus(s, 'network.device', 'status').catch(() => null),
      this._ubus(s, 'luci-rpc', 'getDHCPLeases').catch(() => null),
      this._ubus(s, 'luci-rpc', 'getHostHints').catch(() => null),
      this._ubus(s, 'iwinfo', 'devices').catch(() => null),
    ]);

    // Identify WAN interface and counters
    const ifaces = netIfaces?.interface || [];
    const wanIf = ifaces.find((i) => i.interface === 'wan' || i.interface === 'wan6') || ifaces.find((i) => i.route?.some((r) => r.target === '0.0.0.0'));
    const wanDevName = wanIf?.l3_device || wanIf?.device || 'wan';
    const wanDevStats = netDevs?.[wanDevName]?.statistics || {};
    const dnsList = Array.isArray(wanIf?.['dns-server']) ? wanIf['dns-server'].join(', ') : '';

    // Collect wireless interfaces, SSIDs, and associated stations
    const wirelessNames = Array.isArray(iwDevs?.devices) ? iwDevs.devices : [];
    const ssids = [];
    const assocByMac = new Map();

    for (let i = 0; i < wirelessNames.length; i++) {
      const devName = wirelessNames[i];
      const [info, assoc] = await Promise.all([
        this._ubus(s, 'iwinfo', 'info', { device: devName }).catch(() => null),
        this._ubus(s, 'iwinfo', 'assoclist', { device: devName }).catch(() => null),
      ]);
      const st = netDevs?.[devName]?.statistics || {};
      const freq = Number(info?.frequency) || 0;
      const band = freq >= 4900 ? '5 GHz' : '2.4 GHz';
      const ssidName = info?.ssid || devName;
      const clients = Array.isArray(assoc?.results) ? assoc.results : [];

      for (const c of clients) {
        const mac = normalizeMac(c.mac || '');
        if (!mac) continue;
        const rssiInfo = classifySignal(c.signal);
        assocByMac.set(mac, {
          mac,
          portId: devName,
          networkName: ssidName,
          band,
          rssi: rssiInfo.rssi,
          signalBars: rssiInfo.bars,
          signalLabel: rssiInfo.label,
          signalTone: rssiInfo.tone,
          rxLinkMbps: c.rx?.rate ? Math.round(Number(c.rx.rate) / 1000) : null,
          txLinkMbps: c.tx?.rate ? Math.round(Number(c.tx.rate) / 1000) : null,
          connectedSeconds: Number(c.connected_time) || 0,
        });
      }

      // From router AP perspective: tx_bytes = client download, rx_bytes = client upload
      ssids.push({
        portId: devName,
        name: ssidName,
        band,
        enabled: true,
        hidden: false,
        maxClients: 0,
        downloadBytes: Number(st.tx_bytes) || 0,
        uploadBytes: Number(st.rx_bytes) || 0,
        downloadPackets: Number(st.tx_packets) || 0,
        uploadPackets: Number(st.rx_packets) || 0,
        onlineCount: clients.length,
      });
    }

    // Build devices from DHCP leases, host hints, and Wi-Fi associated clients
    const leaseByMac = new Map();
    for (const l of dhcpData?.dhcp_leases || []) {
      const mac = normalizeMac(l.macaddr || '');
      if (mac) leaseByMac.set(mac, l);
    }

    const allMacs = new Set([...assocByMac.keys(), ...leaseByMac.keys()]);
    if (hostHints && typeof hostHints === 'object') {
      for (const rawMac of Object.keys(hostHints)) {
        const mac = normalizeMac(rawMac);
        if (mac) allMacs.add(mac);
      }
    }

    const devices = [];
    for (const mac of allMacs) {
      const assoc = assocByMac.get(mac);
      const lease = leaseByMac.get(mac);
      const hint = hostHints?.[mac.toLowerCase()] || hostHints?.[mac] || null;
      const ip = lease?.ipaddr || hint?.ipaddrs?.[0] || '';
      const hostname = lease?.hostname || hint?.name || '';
      const vendor = lookupVendor(mac);
      const online = Boolean(assoc) || Boolean(lease);
      const isWifi = Boolean(assoc);

      devices.push({
        mac,
        ip,
        hostname,
        modemAlias: '',
        vendor,
        isPrivateMac: isLocallyAdministeredMac(mac),
        detectedCategory: detectDeviceCategory(hostname, '', vendor),
        devType: isWifi ? 'Wi-Fi' : 'LAN',
        ipType: lease ? 'DHCP' : 'ARP',
        online,
        connectionType: isWifi ? 'wifi' : 'lan',
        portId: assoc ? assoc.portId : 'LAN',
        networkName: assoc ? assoc.networkName : 'Wired LAN',
        band: assoc ? assoc.band : 'Cable',
        connectedSeconds: assoc?.connectedSeconds || 0,
        leaseRemainingSec: Number(lease?.expires) || 0,
        signalRssi: assoc ? assoc.rssi : null,
        signalBars: assoc ? assoc.signalBars : 0,
        signalLabel: assoc ? assoc.signalLabel : (isWifi ? 'Unknown' : 'Wired'),
        signalTone: assoc ? assoc.signalTone : 'neutral',
        rxLinkMbps: assoc ? assoc.rxLinkMbps : null,
        txLinkMbps: assoc ? assoc.txLinkMbps : null,
        wifiMode: '',
        antenna: '',
      });
    }

    return {
      fetchedAt,
      mode: 'openwrt-luci',
      modem: {
        model: board?.model || board?.hostname || 'OpenWrt Router',
        hardwareVersion: board?.system || '',
        softwareVersion: board?.release?.description || 'OpenWrt',
        vendorId: 'OpenWrt',
        releaseTime: '',
        uptimeSec: Number(sysInfo?.uptime) || 0,
        ponMode: 'WAN',
        ponStatus: wanIf?.up ? 'ONLINE' : 'OFFLINE',
      },
      optical: {
        txPowerDbm: null,
        rxPowerDbm: null,
        voltageMv: 0,
        temperatureC: 0,
        biasMa: 0,
        losStatus: false,
        healthLabel: 'N/A (Non-fiber)',
        healthTone: 'neutral',
      },
      wan: {
        connected: Boolean(wanIf?.up),
        status: wanIf?.up ? 'Connected' : 'Disconnected',
        type: String(wanIf?.proto || 'WAN').toUpperCase(),
        uptimeSec: Number(wanIf?.uptime) || 0,
        dns: dnsList,
        downloadBytes: Number(wanDevStats.rx_bytes) || 0,
        uploadBytes: Number(wanDevStats.tx_bytes) || 0,
        downloadPackets: Number(wanDevStats.rx_packets) || 0,
        uploadPackets: Number(wanDevStats.tx_packets) || 0,
      },
      ssids,
      lanPorts: [],
      devices,
    };
  }
}
