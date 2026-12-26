import { normalizeBaseUrl } from '../huawei-client.mjs';
import {
  normalizeMac,
  lookupVendor,
  detectDeviceCategory,
  isLocallyAdministeredMac,
  classifySignal,
} from '../huawei-parser.mjs';

const ASUS_USER_AGENT = 'asusrouter-Android-DUTUtil-1.0.0.201';

/**
 * Strictly read-only adapter for ASUS routers running ASUSWRT or AsusWRT-Merlin.
 * Uses `/login.cgi` (`login_authorization` -> `asus_token`) and `/appGet.cgi` hooks.
 *
 * Status: Implemented from documented ASUSWRT API — community hardware testers welcome!
 */
export class AsusWrtAdapter {
  constructor() {
    this.baseUrl = '';
    this.username = '';
    this.password = '';
    this.token = null;
  }

  configure({ modemUrl, username, password }) {
    const cleanUrl = normalizeBaseUrl(modemUrl || 'http://192.168.50.1');
    const changed =
      cleanUrl !== this.baseUrl ||
      username !== this.username ||
      password !== this.password;
    this.baseUrl = cleanUrl;
    this.username = String(username || '').trim();
    this.password = String(password || '');
    if (changed) this.token = null;
  }

  async login() {
    if (!this.baseUrl || !this.username || !this.password) {
      throw new Error('ASUS router address, username, and password are required.');
    }
    const auth = Buffer.from(`${this.username}:${this.password}`, 'utf8').toString('base64');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${this.baseUrl}/login.cgi`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'User-Agent': ASUS_USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Referer': `${this.baseUrl}/Main_Login.asp`,
        },
        body: new URLSearchParams({ login_authorization: auth }).toString(),
      });
      const json = await res.json().catch(() => ({}));
      if (!json.asus_token) {
        throw new Error('ASUS router login failed — check username and password.');
      }
      this.token = json.asus_token;
    } finally {
      clearTimeout(timer);
    }
  }

  async _hook(hookExpr, timeoutMs = 8000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}/appGet.cgi`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'User-Agent': ASUS_USER_AGENT,
          'Cookie': `asus_token=${this.token}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ hook: hookExpr }).toString(),
      });
      if (res.status === 401 || res.status === 403) {
        this.token = null;
        throw new Error('SESSION_EXPIRED');
      }
      const data = await res.json();
      if (data?.error_status === '1' || data?.error_status === '2') {
        this.token = null;
        throw new Error('SESSION_EXPIRED');
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async logout() {
    if (!this.token) return;
    try {
      await fetch(`${this.baseUrl}/Logout.asp`, {
        headers: { 'User-Agent': ASUS_USER_AGENT, 'Cookie': `asus_token=${this.token}` },
      });
    } catch {
      // Best-effort
    } finally {
      this.token = null;
    }
  }

  async fetchSnapshot() {
    if (!this.token) await this.login();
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
    const fetchedAt = Date.now();
    const data = await this._hook(
      'get_clientlist();nvram_get(productid);nvram_get(firmver);nvram_get(wl0_ssid);nvram_get(wl1_ssid);netdev(appobj);uptime()'
    );

    const clientsObj = data?.get_clientlist || {};
    const wl0Name = data?.wl0_ssid || 'Wi-Fi 2.4 GHz';
    const wl1Name = data?.wl1_ssid || 'Wi-Fi 5 GHz';

    // Parse netdev hex byte counters when provided (INTERNET rx/tx)
    const netdev = data?.netdev || {};
    const wanRx = parseInt(String(netdev.INTERNET_rx || '0'), 16) || 0;
    const wanTx = parseInt(String(netdev.INTERNET_tx || '0'), 16) || 0;

    // Parse uptime string e.g. "Sat, 26 Dec 2026 ... (12345 secs since boot)"
    const upMatch = String(data?.uptime || '').match(/(\d+)\s+secs?/i);
    const uptimeSec = upMatch ? parseInt(upMatch[1], 10) : 0;

    const devices = [];
    let count24 = 0;
    let count5 = 0;
    let countLan = 0;

    for (const [key, c] of Object.entries(clientsObj)) {
      if (!c || typeof c !== 'object' || !/^[0-9A-Fa-f:]{17}$/.test(key)) continue;
      const mac = normalizeMac(key);
      const isOnline = String(c.isOnline || '0') === '1';
      const isWl = String(c.isWL || '0'); // 0=LAN, 1=2.4G, 2=5G, 3=5G-2
      const isWifi = isWl !== '0';
      const band = isWl === '1' ? '2.4 GHz' : (isWl === '2' || isWl === '3' ? '5 GHz' : 'Cable');
      const netName = isWl === '1' ? wl0Name : (isWifi ? wl1Name : 'Wired LAN');
      const portId = isWl === '1' ? 'SSID1' : (isWifi ? 'SSID2' : 'LAN');
      const hostname = c.nickName || c.name || '';
      const vendor = c.vendor || lookupVendor(mac);
      const rssiInfo = classifySignal(c.rssi);

      if (isOnline) {
        if (isWl === '1') count24++;
        else if (isWifi) count5++;
        else countLan++;
      }

      devices.push({
        mac,
        ip: c.ip || '',
        hostname,
        modemAlias: c.nickName || '',
        vendor,
        isPrivateMac: isLocallyAdministeredMac(mac),
        detectedCategory: detectDeviceCategory(hostname, '', vendor),
        devType: isWifi ? 'Wi-Fi' : 'LAN',
        ipType: c.ipMethod || 'DHCP',
        online: isOnline,
        connectionType: isWifi ? 'wifi' : 'lan',
        portId,
        networkName: netName,
        band,
        connectedSeconds: 0,
        leaseRemainingSec: 0,
        signalRssi: isWifi ? rssiInfo.rssi : null,
        signalBars: isWifi ? rssiInfo.bars : 0,
        signalLabel: isWifi ? rssiInfo.label : 'Wired',
        signalTone: isWifi ? rssiInfo.tone : 'neutral',
        rxLinkMbps: c.curRx ? parseInt(c.curRx, 10) || null : null,
        txLinkMbps: c.curTx ? parseInt(c.curTx, 10) || null : null,
        wifiMode: '',
        antenna: '',
      });
    }

    return {
      fetchedAt,
      mode: 'asus-wrt',
      modem: {
        model: data?.productid || 'ASUS Router',
        hardwareVersion: '',
        softwareVersion: data?.firmver ? `ASUSWRT ${data.firmver}` : 'ASUSWRT',
        vendorId: 'ASUS',
        releaseTime: '',
        uptimeSec,
        ponMode: 'WAN',
        ponStatus: 'ONLINE',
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
        connected: true,
        status: 'Connected',
        type: 'WAN',
        uptimeSec,
        dns: '',
        downloadBytes: wanRx,
        uploadBytes: wanTx,
        downloadPackets: 0,
        uploadPackets: 0,
      },
      ssids: [
        {
          portId: 'SSID1',
          name: wl0Name,
          band: '2.4 GHz',
          enabled: true,
          hidden: false,
          maxClients: 0,
          downloadBytes: 0,
          uploadBytes: 0,
          downloadPackets: 0,
          uploadPackets: 0,
          onlineCount: count24,
        },
        {
          portId: 'SSID2',
          name: wl1Name,
          band: '5 GHz',
          enabled: true,
          hidden: false,
          maxClients: 0,
          downloadBytes: 0,
          uploadBytes: 0,
          downloadPackets: 0,
          uploadPackets: 0,
          onlineCount: count5,
        },
      ],
      lanPorts: [
        {
          portId: 'LAN',
          name: 'Wired LAN',
          connected: countLan > 0,
          linkDetected: countLan > 0,
          speedMode: '',
          downloadPackets: 0,
          downloadBytes: 0,
          uploadPackets: 0,
          uploadBytes: 0,
          onlineCount: countLan,
        },
      ],
      devices,
    };
  }
}
