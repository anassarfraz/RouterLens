import {
  parseLoginMeta,
  parseUserDevices,
  parseDhcpLeases,
  parseAssociatedWifiDevices,
  parseWlanBasics,
  parseWlanPacketStats,
  parseLanEthInfo,
  parseWanInfo,
  parseDeviceInfo,
  parseOpticInfo,
  lookupVendor,
  detectDeviceCategory,
  normalizeMac,
  isLocallyAdministeredMac,
} from './huawei-parser.mjs';

class CookieJar {
  constructor() {
    this.map = new Map();
  }
  setRaw(k, v) {
    this.map.set(k, v);
  }
  clear() {
    this.map.clear();
  }
  capture(res) {
    const list = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    for (const sc of list) {
      const pair = sc.split(';')[0];
      const idx = pair.indexOf('=');
      if (idx <= 0) continue;
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      if (!v || /expires=.*1970|max-age=0/i.test(sc)) {
        this.map.delete(k);
      } else {
        this.map.set(k, v);
      }
    }
  }
  header() {
    return [...this.map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

export function normalizeBaseUrl(rawUrl) {
  let u = String(rawUrl || 'http://192.168.100.1').trim();
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  const parsed = new URL(u);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Modem address must start with http:// or https://');
  }
  return parsed.origin;
}

function isLoginPage(text) {
  if (!text) return true;
  return (
    text.includes('LoginSubmit') ||
    text.includes('txt_Password') ||
    (text.includes('/login.cgi') && text.includes('GetRandCount.asp'))
  );
}

/**
 * Strictly read-only client for Huawei EchoLife HS8145C5 web UI.
 * Never modifies router configuration.
 */
export class HuaweiClient {
  constructor() {
    this.jar = new CookieJar();
    this.baseUrl = '';
    this.username = '';
    this.password = '';
    this.loggedIn = false;
    this.lockoutUntil = 0;
    this.lastAuthError = '';
    this.cachedSsids = null;
    this.lastSsidMetaFetch = 0;
  }

  configure({ modemUrl, username, password }) {
    const cleanUrl = normalizeBaseUrl(modemUrl);
    const changed =
      cleanUrl !== this.baseUrl ||
      username !== this.username ||
      password !== this.password;
    this.baseUrl = cleanUrl;
    this.username = String(username || '').trim();
    this.password = String(password || '');
    if (changed) {
      this.jar.clear();
      this.loggedIn = false;
      this.lockoutUntil = 0;
      this.lastAuthError = '';
      this.cachedSsids = null;
      this.lastSsidMetaFetch = 0;
    }
  }

  hasCredentials() {
    return Boolean(this.baseUrl && this.username && this.password);
  }

  async _fetch(path, opts = {}, timeoutMs = 10000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = {
        'Referer': `${this.baseUrl}/`,
        'User-Agent': 'Mozilla/5.0 (HomeWiFiMonitor)',
        ...(opts.headers || {}),
      };
      const ch = this.jar.header();
      if (ch) headers['Cookie'] = ch;

      const res = await fetch(`${this.baseUrl}${path}`, {
        redirect: 'manual',
        signal: controller.signal,
        ...opts,
        headers,
      });
      this.jar.capture(res);
      const text = await res.text();
      return {
        status: res.status,
        location: res.headers.get('location') || '',
        text,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async login() {
    if (!this.hasCredentials()) {
      throw new Error('Modem login is not configured yet.');
    }
    const now = Date.now();
    if (this.lockoutUntil > now) {
      const leftSec = Math.ceil((this.lockoutUntil - now) / 1000);
      throw new Error(`Modem login is paused for ${leftSec}s to prevent account lockout.`);
    }

    this.jar.clear();
    // 1. Check login page lockout state first so we never trip the 3-attempt lock
    const landing = await this._fetch('/');
    if (landing.status !== 200) {
      throw new Error(`Could not reach modem at ${this.baseUrl} (HTTP ${landing.status}).`);
    }
    const meta = parseLoginMeta(landing.text);
    if (meta.lockLeftTime > 0 && meta.loginTimes >= meta.maxLoginAttempts) {
      this.lockoutUntil = Date.now() + (meta.lockLeftTime + 2) * 1000;
      const err = new Error(`Modem locked login for ${meta.lockLeftTime} seconds due to repeated failed attempts.`);
      this.lastAuthError = err.message;
      throw err;
    }
    if (meta.failStat === '1') {
      const err = new Error('Modem reports too many login attempts or a busy session. Wait a minute and try again.');
      this.lastAuthError = err.message;
      this.lockoutUntil = Date.now() + 60_000;
      throw err;
    }

    // 2. Fetch anti-CSRF token
    const tokRes = await this._fetch('/asp/GetRandCount.asp', { method: 'POST' });
    const token = tokRes.text.replace(/^\uFEFF/, '').trim();
    if (!token || token.length < 8) {
      throw new Error('Modem did not return a login token. Verify this is a Huawei HS8145C5.');
    }

    // 3. Submit login (Huawei expects Cookie=body:Language:english:id=-1 and base64 password)
    this.jar.setRaw('Cookie', 'body:Language:english:id=-1');
    const body = new URLSearchParams({
      UserName: this.username,
      PassWord: Buffer.from(this.password, 'utf8').toString('base64'),
      Language: 'english',
      'x.X_HW_Token': token,
    }).toString();

    const loginRes = await this._fetch('/login.cgi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    // 4. Verify session actually grants access to a protected page
    const verify = await this._fetch('/html/ssmp/deviceinfo/deviceinfo.asp');
    if (
      verify.status !== 200 ||
      isLoginPage(verify.text) ||
      !verify.text.includes('stDeviceInfo')
    ) {
      const postMeta = parseLoginMeta(loginRes.text.includes('LoginTimes') ? loginRes.text : verify.text);
      let msg = 'Wrong username or password for the modem.';
      if (postMeta.lockLeftTime > 0) {
        this.lockoutUntil = Date.now() + (postMeta.lockLeftTime + 2) * 1000;
        msg = `Wrong login. Modem locked login for ${postMeta.lockLeftTime} seconds.`;
      } else {
        // Back off after any failure so polling never locks the modem
        this.lockoutUntil = Date.now() + 30_000;
        const left = Math.max(0, postMeta.maxLoginAttempts - postMeta.loginTimes);
        if (left > 0 && postMeta.loginTimes > 0) {
          msg = `Wrong username or password (${left} attempt${left === 1 ? '' : 's'} left before 60s lockout).`;
        }
      }
      this.loggedIn = false;
      this.lastAuthError = msg;
      throw new Error(msg);
    }

    this.loggedIn = true;
    this.lastAuthError = '';
    return verify.text;
  }

  async _getProtected(path) {
    const res = await this._fetch(path);
    if (
      res.status === 302 ||
      res.status === 401 ||
      res.status === 403 ||
      (res.status === 200 && isLoginPage(res.text))
    ) {
      this.loggedIn = false;
      throw new Error('SESSION_EXPIRED');
    }
    return res;
  }

  async logout() {
    if (!this.loggedIn) return;
    try {
      const tokRes = await this._fetch('/asp/GetRandCount.asp', { method: 'POST' }, 4000);
      const token = tokRes.text.replace(/^\uFEFF/, '').trim();
      if (token) {
        await this._fetch('/logout.cgi', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ 'x.X_HW_Token': token }).toString(),
        }, 4000);
      }
    } catch {
      // Best-effort logout
    } finally {
      this.loggedIn = false;
      this.jar.clear();
    }
  }

  async fetchSnapshot() {
    let deviceInfoText = null;
    if (!this.loggedIn) {
      deviceInfoText = await this.login();
    }

    try {
      return await this._collect(deviceInfoText);
    } catch (err) {
      if (err && err.message === 'SESSION_EXPIRED') {
        // One clean re-login attempt on session expiry
        deviceInfoText = await this.login();
        return await this._collect(deviceInfoText);
      }
      throw err;
    }
  }

  async _collect(prefetchedDeviceInfo) {
    const fetchedAt = Date.now();

    // Fetch sequentially to stay gentle on the HS8145C5 embedded web server
    const deviceInfoText = prefetchedDeviceInfo ?? (await this._getProtected('/html/ssmp/deviceinfo/deviceinfo.asp')).text;
    const devRes = await this._getProtected('/html/bbsp/common/GetLanUserDevInfo.asp');
    const dhcpRes = await this._getProtected('/html/bbsp/common/GetLanUserDhcpInfo.asp');
    const assocRes = await this._getProtected('/html/amp/wlaninfo/getassociateddeviceinfo.asp');
    const wlanInfoRes = await this._getProtected('/html/amp/wlaninfo/wlaninfo.asp');
    const wanRes = await this._getProtected('/html/bbsp/common/wan_list.asp');
    const ethRes = await this._getProtected('/html/amp/ethinfo/ethinfo.asp');
    const opticRes = await this._getProtected('/html/amp/opticinfo/opticinfo.asp');

    // Refresh SSID names every 2 minutes (they rarely change and WlanBasic.asp is large)
    if (!this.cachedSsids || fetchedAt - this.lastSsidMetaFetch > 120_000) {
      try {
        const wbRes = await this._getProtected('/html/amp/wlanbasic/WlanBasic.asp');
        this.cachedSsids = parseWlanBasics(wbRes.text);
        this.lastSsidMetaFetch = fetchedAt;
      } catch (e) {
        if (e.message === 'SESSION_EXPIRED') throw e;
        this.cachedSsids = this.cachedSsids || [];
      }
    }

    const modem = parseDeviceInfo(deviceInfoText);
    const optical = parseOpticInfo(opticRes.text);
    const wan = parseWanInfo(wanRes.text);
    const lanPorts = parseLanEthInfo(ethRes.text);
    const rawDevices = parseUserDevices(devRes.text);
    const dhcpLeases = parseDhcpLeases(dhcpRes.text);
    const assocList = parseAssociatedWifiDevices(assocRes.text);
    const pktMap = parseWlanPacketStats(wlanInfoRes.text);

    // Build SSID list merging metadata + packet counters
    const ssidMap = new Map();
    for (const s of this.cachedSsids || []) {
      const stats = pktMap.get(s.portId) || {
        downloadBytes: 0,
        uploadBytes: 0,
        downloadPackets: 0,
        uploadPackets: 0,
      };
      ssidMap.set(s.portId, {
        portId: s.portId,
        name: s.ssid || s.portId,
        band: s.band,
        enabled: s.enabled,
        hidden: s.hidden,
        maxClients: s.maxClients,
        downloadBytes: stats.downloadBytes || 0,
        uploadBytes: stats.uploadBytes || 0,
        downloadPackets: stats.downloadPackets || 0,
        uploadPackets: stats.uploadPackets || 0,
        onlineCount: 0,
      });
    }
    // Include any SSID present in PacketInfo even if WlanBasic didn't list it
    for (const [portId, stats] of pktMap.entries()) {
      if (!ssidMap.has(portId)) {
        ssidMap.set(portId, {
          portId,
          name: portId,
          band: stats.wlanInst >= 5 ? '5 GHz' : '2.4 GHz',
          enabled: true,
          hidden: false,
          maxClients: 0,
          downloadBytes: stats.downloadBytes || 0,
          uploadBytes: stats.uploadBytes || 0,
          downloadPackets: stats.downloadPackets || 0,
          uploadPackets: stats.uploadPackets || 0,
          onlineCount: 0,
        });
      }
    }

    // Index DHCP and Wi-Fi association records by MAC
    const dhcpByMac = new Map();
    for (const l of dhcpLeases) {
      dhcpByMac.set(normalizeMac(l.mac), l);
    }
    const assocByMac = new Map();
    for (const a of assocList) {
      assocByMac.set(normalizeMac(a.mac), a);
    }

    // Merge devices cleanly
    const byMac = new Map();
    for (const d of rawDevices) {
      const mac = normalizeMac(d.mac);
      const dhcp = dhcpByMac.get(mac);
      const assoc = assocByMac.get(mac);
      const portId = assoc?.portId || d.port || '';
      const isWifi = Boolean(assoc) || d.portType === 'WIFI' || portId.startsWith('SSID');
      const online = Boolean(assoc) || d.status === 'online';
      const hostname = assoc?.hostname || d.hostname || dhcp?.name || '';
      const ip = assoc?.ip || d.ip || dhcp?.ip || '';
      const devType = d.devType || dhcp?.devType || '';
      const vendor = lookupVendor(mac);
      const ssidInfo = isWifi && portId ? ssidMap.get(portId) : null;

      byMac.set(mac, {
        mac,
        ip,
        hostname,
        modemAlias: d.modemAlias || '',
        vendor,
        isPrivateMac: isLocallyAdministeredMac(mac),
        detectedCategory: detectDeviceCategory(hostname, devType, vendor),
        devType,
        ipType: d.ipType || dhcp?.addressSource || '',
        online,
        connectionType: isWifi ? 'wifi' : 'lan',
        portId: portId || (isWifi ? 'Wi-Fi' : 'LAN'),
        networkName: ssidInfo
          ? ssidInfo.name
          : (portId.startsWith('LAN') ? `LAN ${portId.slice(3)}` : portId || 'Unknown'),
        band: ssidInfo ? ssidInfo.band : (isWifi ? 'Wi-Fi' : 'Cable'),
        connectedSeconds: assoc?.uptimeSec || d.connectedSeconds || 0,
        leaseRemainingSec: dhcp?.leaseRemainingSec || d.leaseRemainingSec || 0,
        signalRssi: assoc ? assoc.rssi : null,
        signalBars: assoc ? assoc.signalBars : 0,
        signalLabel: assoc ? assoc.signalLabel : (isWifi ? 'Unknown' : 'Wired'),
        signalTone: assoc ? assoc.signalTone : 'neutral',
        rxLinkMbps: assoc ? assoc.rxRateMbps : null,
        txLinkMbps: assoc ? assoc.txRateMbps : null,
        wifiMode: assoc ? assoc.workingMode : '',
        antenna: assoc ? assoc.antenna : '',
      });
    }

    // Add any currently associated Wi-Fi station missing from UserDevinfo
    for (const [mac, assoc] of assocByMac.entries()) {
      if (byMac.has(mac)) continue;
      const dhcp = dhcpByMac.get(mac);
      const hostname = assoc.hostname || dhcp?.name || '';
      const devType = dhcp?.devType || '';
      const vendor = lookupVendor(mac);
      const ssidInfo = assoc.portId ? ssidMap.get(assoc.portId) : null;
      byMac.set(mac, {
        mac,
        ip: assoc.ip || dhcp?.ip || '',
        hostname,
        modemAlias: '',
        vendor,
        isPrivateMac: isLocallyAdministeredMac(mac),
        detectedCategory: detectDeviceCategory(hostname, devType, vendor),
        devType,
        ipType: dhcp?.addressSource || 'DHCP',
        online: true,
        connectionType: 'wifi',
        portId: assoc.portId || 'Wi-Fi',
        networkName: ssidInfo ? ssidInfo.name : (assoc.portId || 'Wi-Fi'),
        band: ssidInfo ? ssidInfo.band : 'Wi-Fi',
        connectedSeconds: assoc.uptimeSec || 0,
        leaseRemainingSec: dhcp?.leaseRemainingSec || 0,
        signalRssi: assoc.rssi,
        signalBars: assoc.signalBars,
        signalLabel: assoc.signalLabel,
        signalTone: assoc.signalTone,
        rxLinkMbps: assoc.rxRateMbps,
        txLinkMbps: assoc.txRateMbps,
        wifiMode: assoc.workingMode,
        antenna: assoc.antenna,
      });
    }

    // Count online devices per SSID and per LAN port
    const devices = [...byMac.values()];
    const lanCountMap = new Map();
    for (const d of devices) {
      if (!d.online) continue;
      if (d.connectionType === 'wifi' && ssidMap.has(d.portId)) {
        ssidMap.get(d.portId).onlineCount++;
      } else if (d.connectionType === 'lan') {
        lanCountMap.set(d.portId, (lanCountMap.get(d.portId) || 0) + 1);
      }
    }
    const ssids = [...ssidMap.values()].sort((a, b) => a.portId.localeCompare(b.portId, undefined, { numeric: true }));
    const enrichedLanPorts = lanPorts.map((p) => ({
      ...p,
      onlineCount: lanCountMap.get(p.portId) || 0,
    }));

    return {
      fetchedAt,
      modem,
      optical,
      wan,
      ssids,
      lanPorts: enrichedLanPorts,
      devices,
    };
  }
}
