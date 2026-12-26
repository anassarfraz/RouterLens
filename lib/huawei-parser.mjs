// Safe, zero-eval parsers and helpers for Huawei EchoLife HS8145C5 ASP pages.

export const UINT32_MAX = 4294967296; // 2^32

/**
 * Decode Huawei JS hex/unicode escapes like \x2e -> '.', \x3a -> ':', \x2d -> '-'
 */
export function unescapeHuawei(str) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\');
}

/**
 * Safely parse arguments inside `new ConstructorName("a", "b", ...)` without eval().
 * Returns an array of string argument arrays, one per constructor occurrence.
 */
export function extractConstructorCalls(source, ctorName) {
  if (typeof source !== 'string' || !source) return [];
  const results = [];
  const needle = new RegExp(`new\\s+${ctorName}\\s*\\(`, 'g');
  let m;
  while ((m = needle.exec(source)) !== null) {
    let i = m.index + m[0].length;
    const args = [];
    let current = '';
    let inQuote = null;
    let escaped = false;
    let tokenStarted = false;
    let depth = 1;

    while (i < source.length && depth > 0) {
      const ch = source[i];
      if (inQuote) {
        if (escaped) {
          current += '\\' + ch;
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === inQuote) {
          inQuote = null;
        } else {
          current += ch;
        }
      } else {
        if (ch === '"' || ch === "'") {
          inQuote = ch;
          tokenStarted = true;
        } else if (ch === '(') {
          depth++;
          current += ch;
          tokenStarted = true;
        } else if (ch === ')') {
          depth--;
          if (depth === 0) {
            if (tokenStarted || current.trim().length > 0) {
              args.push(unescapeHuawei(current.trim()));
            }
            break;
          }
          current += ch;
        } else if (ch === ',' && depth === 1) {
          args.push(unescapeHuawei(current.trim()));
          current = '';
          tokenStarted = false;
        } else if (!/\s/.test(ch)) {
          current += ch;
          tokenStarted = true;
        } else if (tokenStarted) {
          current += ch;
        }
      }
      i++;
    }
    results.push(args);
    needle.lastIndex = i + 1;
  }
  return results;
}

/**
 * Extract a simple JS var string value like: var ProductName = 'HS8145C5';
 */
export function extractJsVar(source, varName) {
  if (typeof source !== 'string') return '';
  const re = new RegExp(`var\\s+${varName}\\s*=\\s*(['"])([^'"]*)\\1`);
  const m = source.match(re);
  return m ? unescapeHuawei(m[2]).trim() : '';
}

/**
 * Compute byte counter delta safely handling 32-bit unsigned rollover and modem reboots.
 */
export function computeCounterDelta(prev, curr) {
  const p = Number(prev);
  const c = Number(curr);
  if (!Number.isFinite(p) || !Number.isFinite(c) || c < 0) return 0;
  if (c >= p) {
    return c - p;
  }
  // 32-bit unsigned counter wrap around (~4 GiB)
  if (p > 3_200_000_000 && p < UINT32_MAX && c < UINT32_MAX) {
    const wrapped = (UINT32_MAX - p) + c;
    // Sanity guard against bogus jump (> 2 GiB in a single poll)
    if (wrapped >= 0 && wrapped < 2_000_000_000) {
      return wrapped;
    }
  }
  // Counter reset (modem reboot or interface bounce): accept new count only if modest
  return c < 50_000_000 ? c : 0;
}

export function normalizeMac(mac) {
  if (!mac || typeof mac !== 'string') return '';
  const hex = mac.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (hex.length !== 12) return mac.toUpperCase();
  return hex.match(/.{2}/g).join(':');
}

export function isLocallyAdministeredMac(mac) {
  const norm = normalizeMac(mac);
  if (norm.length < 2) return false;
  const firstByte = parseInt(norm.slice(0, 2), 16);
  return Number.isFinite(firstByte) && (firstByte & 0x02) !== 0;
}

// Compact offline vendor lookup for common home-network OUI prefixes
const OUI_MAP = {
  '00:D4:9E': 'Intel',
  '28:9E:97': 'Huawei',
  'B0:E1:7E': 'Huawei',
  '64:E8:33': 'Espressif (IoT)',
  'FC:19:99': 'Xiaomi / Redmi',
  '24:11:45': 'Xiaomi / Redmi',
  '34:CE:00': 'Xiaomi',
  '64:09:80': 'Xiaomi',
  'D4:97:0B': 'Xiaomi',
  'F0:B4:29': 'Xiaomi',
  'AC:C1:EE': 'Xiaomi',
  '7C:1D:D9': 'Xiaomi',
  '9C:2E:A1': 'Xiaomi',
  '1C:77:F6': 'Samsung',
  '34:14:5F': 'Samsung',
  '50:01:BB': 'Samsung',
  '84:25:DB': 'Samsung',
  'B4:3A:28': 'Samsung',
  'C0:BD:D1': 'Samsung',
  'E4:7C:F9': 'Samsung',
  'F4:42:8F': 'Samsung',
  'D0:87:E2': 'Samsung',
  'A4:83:E7': 'Apple',
  'F0:18:98': 'Apple',
  'DC:A4:CA': 'Apple',
  '3C:22:FB': 'Apple',
  '68:DB:F5': 'Apple',
  'BC:52:B7': 'Apple',
  '70:56:81': 'Apple',
  'B8:E8:56': 'Apple',
  '98:01:A7': 'Apple',
  '88:66:A5': 'Apple',
  'D8:30:62': 'Apple',
  '94:9F:3E': 'Sonos',
  '50:C7:BF': 'TP-Link',
  'EC:08:6B': 'TP-Link',
  '18:A6:F7': 'TP-Link',
  'C0:25:E9': 'TP-Link',
  'E8:DE:27': 'TP-Link',
  'B0:BE:76': 'TP-Link',
  'AC:84:C6': 'TP-Link',
  '00:1A:2B': 'Cisco',
  'B8:27:EB': 'Raspberry Pi',
  'DC:A6:32': 'Raspberry Pi',
  'E4:5F:01': 'Raspberry Pi',
  '00:15:5D': 'Microsoft Hyper-V',
  '28:18:78': 'Microsoft',
  '50:1A:C5': 'Microsoft',
  '30:59:B7': 'Microsoft',
  '78:2B:CB': 'Dell',
  'D4:BE:D9': 'Dell',
  'F8:B1:56': 'Dell',
  '00:21:9B': 'Dell',
  '3C:D9:2B': 'HP',
  '9C:B6:54': 'HP',
  '10:1F:74': 'HP',
  'C8:D3:FF': 'HP',
  '54:EE:75': 'Lenovo',
  '98:FA:9B': 'Lenovo',
  '00:1C:BF': 'Intel',
  '00:21:6A': 'Intel',
  '8C:8D:28': 'Intel',
  'E8:40:F2': 'Pegatron',
  'F4:F5:D8': 'Google',
  '54:60:09': 'Google',
  'A4:77:33': 'Google',
  '48:D6:D5': 'Google',
  '00:0C:E7': 'MediaTek',
  '2C:3A:FD': 'AVM',
  '04:5E:A4': 'Vivo / Oppo',
  '2C:59:8A': 'Oppo',
  '94:D9:B3': 'OnePlus',
  'C0:EE:FB': 'OnePlus',
  '40:4E:36': 'HTC',
  '7C:49:EB': 'Xiaomi',
  '00:E0:4C': 'Realtek',
  '74:DA:38': 'Edimax',
  '10:FE:ED': 'TP-Link',
  'A0:F3:C1': 'TP-Link',
  '00:04:4B': 'NVIDIA',
  '18:FE:34': 'Espressif (IoT)',
  '24:0A:C4': 'Espressif (IoT)',
  '30:AE:A4': 'Espressif (IoT)',
  '84:F3:EB': 'Espressif (IoT)',
  'A4:CF:12': 'Espressif (IoT)',
  'CC:50:E3': 'Espressif (IoT)',
  'EC:FA:BC': 'Espressif (IoT)',
  'B4:E6:2D': 'Espressif (IoT)',
  '5C:CF:7F': 'Espressif (IoT)',
  '80:7D:3A': 'Espressif (IoT)',
  '24:6F:28': 'Espressif (IoT)',
  'C8:2B:96': 'Espressif (IoT)',
};

export function lookupVendor(mac) {
  const norm = normalizeMac(mac);
  const prefix = norm.slice(0, 8);
  if (OUI_MAP[prefix]) return OUI_MAP[prefix];
  if (isLocallyAdministeredMac(norm)) return 'Randomized / Private MAC';
  return 'Unknown vendor';
}

export function detectDeviceCategory(hostname = '', devType = '', vendor = '') {
  const h = `${hostname} ${devType} ${vendor}`.toLowerCase();
  if (/espressif|esp32|esp8266|tuya|sonoff|inverter|smart\s?plug|camera|cam\b|iot|switch|bulb|thermostat/.test(h)) {
    return 'iot';
  }
  if (/samsung.*tv|smart.?tv|webos|tizen|bravia|roku|firetv|chromecast|androidtv|appletv|mi\s?box|lg\s?tv|tv\b/.test(h)) {
    return 'tv';
  }
  if (/playstation|xbox|nintendo|ps4|ps5|steam/.test(h)) {
    return 'console';
  }
  if (/msft|windows|desktop|laptop|macbook|imac|pc\b|dell|lenovo|hp\b|asus|acer|thinkpad|ubuntu|linux|intel/.test(h)) {
    return 'computer';
  }
  if (/android|iphone|ipad|oneplus|redmi|xiaomi|huawei|honor|oppo|vivo|realme|pixel|galaxy|sm-|phone|mobile|mate/.test(h)) {
    return 'phone';
  }
  if (/tablet|ipad|tab\b/.test(h)) {
    return 'tablet';
  }
  if (/printer|epson|canon|brother|hp\s?laser/.test(h)) {
    return 'printer';
  }
  return 'other';
}

export function classifySignal(rssiRaw) {
  const rssi = Number(rssiRaw);
  if (!Number.isFinite(rssi) || rssi === 0 || rssi > 0) {
    return { rssi: null, bars: 0, label: 'Wired / N/A', tone: 'neutral' };
  }
  if (rssi >= -55) return { rssi, bars: 4, label: 'Excellent', tone: 'good' };
  if (rssi >= -67) return { rssi, bars: 3, label: 'Good', tone: 'good' };
  if (rssi >= -75) return { rssi, bars: 2, label: 'Fair', tone: 'warn' };
  return { rssi, bars: 1, label: 'Weak', tone: 'bad' };
}

export function classifyOpticalRx(rxDbmRaw) {
  const rx = Number(rxDbmRaw);
  if (!Number.isFinite(rx)) return { label: 'Unknown', tone: 'neutral' };
  // Typical EPON/GPON healthy range: -8 to -25 dBm
  if (rx <= -27 || rx > -5) return { label: 'Needs Check', tone: 'bad' };
  if (rx <= -24) return { label: 'Slightly Weak', tone: 'warn' };
  return { label: 'Healthy', tone: 'good' };
}

export function parseHuaweiDurationToSeconds(str) {
  if (!str || typeof str !== 'string') return 0;
  const s = str.trim();
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  // Huawei UserDevinfo uses "H:M" or "D:H:M"
  const parts = s.split(':').map((p) => parseInt(p, 10));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 3600 + parts[1] * 60;
  if (parts.length === 3) return parts[0] * 86400 + parts[1] * 3600 + parts[2] * 60;
  return 0;
}

export function parseLoginMeta(html) {
  return {
    productName: extractJsVar(html, 'ProductName') || 'HS8145C5',
    failStat: extractJsVar(html, 'FailStat') || '0',
    loginTimes: parseInt(extractJsVar(html, 'LoginTimes') || '0', 10) || 0,
    lockTime: parseInt(extractJsVar(html, 'LockTime') || '60', 10) || 60,
    lockLeftTime: parseInt(extractJsVar(html, 'LockLeftTime') || '0', 10) || 0,
    maxLoginAttempts: parseInt(extractJsVar(html, 'errloginlockNum') || '3', 10) || 3,
  };
}

export function parseUserDevices(text) {
  return extractConstructorCalls(text, 'USERDevice').map((a) => {
    const mac = normalizeMac(a[2] || '');
    const rawHost = (a[9] || '').trim();
    const port = (a[3] || '').trim();
    const portType = (a[7] || '').trim().toUpperCase();
    const devType = (a[5] || '').trim();
    const ip = (a[1] || '').trim();
    const status = (a[6] || '').trim().toLowerCase() === 'online' ? 'online' : 'offline';
    const timeStr = (a[8] || '').trim();
    const leaseSec = parseInt(a[15] || '0', 10) || 0;
    const modemAlias = (a[13] || '').trim();
    return {
      domain: a[0] || '',
      ip: ip === '--' ? '' : ip,
      mac,
      port: port === 'LAN0' || port === 'SSID0' || port === '--' ? '' : port,
      ipType: (a[4] || '').trim(),
      devType: devType === '--' ? '' : devType,
      status,
      portType: portType === 'WIFI' ? 'WIFI' : 'ETH',
      connectedTimeStr: timeStr,
      connectedSeconds: parseHuaweiDurationToSeconds(timeStr),
      hostname: rawHost === '--' ? '' : rawHost,
      ipv4Enabled: a[10] === '1',
      ipv6Enabled: a[11] === '1',
      modemAlias,
      leaseRemainingSec: leaseSec,
    };
  }).filter((d) => d.mac);
}

export function parseDhcpLeases(text) {
  return extractConstructorCalls(text, 'DHCPInfo').map((a) => ({
    name: (a[1] || '').trim(),
    ip: (a[2] || '').trim(),
    mac: normalizeMac(a[3] || ''),
    leaseRemainingSec: parseInt(a[4] || '0', 10) || 0,
    devType: (a[5] || '').trim(),
    interfaceType: (a[6] || '').trim(),
    addressSource: (a[7] || '').trim(),
  })).filter((l) => l.mac);
}

export function parseAssociatedWifiDevices(text) {
  // Prefer the ProductType=='1' block if present (it includes IP and hostname too)
  const blockMatch = text.match(/if\s*\(\s*ProductType\s*==\s*'1'\s*\)\s*\{([\s\S]*?)\}\s*else/);
  const target = blockMatch ? blockMatch[1] : text;
  return extractConstructorCalls(target, 'stAssociatedDevice')
    .filter((a) => a[1] && a[1] !== '0')
    .map((a) => {
      const domain = a[0] || '';
      const idxMatch = domain.match(/WLANConfiguration\.(\d+)/);
      const wlanInst = idxMatch ? parseInt(idxMatch[1], 10) : null;
      const rssiInfo = classifySignal(a[5]);
      return {
        domain,
        wlanInst,
        portId: wlanInst ? `SSID${wlanInst}` : '',
        mac: normalizeMac(a[1]),
        uptimeSec: parseInt(a[2] || '0', 10) || 0,
        rxRateMbps: parseInt(a[3] || '0', 10) || 0,
        txRateMbps: parseInt(a[4] || '0', 10) || 0,
        rssi: rssiInfo.rssi,
        signalBars: rssiInfo.bars,
        signalLabel: rssiInfo.label,
        signalTone: rssiInfo.tone,
        workingMode: (a[9] || '').trim(),
        antenna: (a[12] || '').trim(),
        dualBand: a[15] === '1',
        ip: (a[17] || '').trim(),
        hostname: (a[18] || '').trim(),
      };
    });
}

export function parseWlanBasics(text) {
  // Extract stWlan entries strictly (never read PSK/password fields)
  const match = text.match(/var\s+WlanArr\s*=\s*new Array\(([\s\S]*?)\);/);
  const target = match ? match[1] : text;
  return extractConstructorCalls(target, 'stWlan').map((a) => {
    const domain = a[0] || '';
    const idxMatch = domain.match(/WLANConfiguration\.(\d+)/);
    const wlanInst = idxMatch ? parseInt(idxMatch[1], 10) : null;
    const radioMatch = (a[23] || '').match(/Radio\.(\d+)/);
    const radioNum = radioMatch ? parseInt(radioMatch[1], 10) : (wlanInst && wlanInst >= 5 ? 2 : 1);
    return {
      domain,
      wlanInst,
      portId: wlanInst ? `SSID${wlanInst}` : '',
      iface: (a[1] || '').trim(),
      enabled: a[2] === '1',
      ssid: (a[3] || '').trim(),
      band: radioNum === 2 || (wlanInst && wlanInst >= 5) ? '5 GHz' : '2.4 GHz',
      hidden: a[4] === '1',
      maxClients: parseInt(a[5] || '0', 10) || 0,
      serviceEnabled: a[22] === '1',
    };
  }).filter((w) => w.wlanInst !== null);
}

export function parseWlanPacketStats(text) {
  // Find the populated PacketInfo assignment (ignore `var PacketInfo = new Array();`)
  const m = text.match(/PacketInfo\s*=\s*new Array\(\s*(new\s+stPacketInfo[\s\S]*?)\);/);
  const target = m ? m[1] : text;
  const pktMap = new Map();
  for (const a of extractConstructorCalls(target, 'stPacketInfo')) {
    const domain = a[0] || '';
    const idxMatch = domain.match(/WLANConfiguration\.(\d+)/);
    if (!idxMatch) continue;
    const wlanInst = parseInt(idxMatch[1], 10);
    // From the router AP's perspective:
    //   totalBytesSent     => sent to Wi-Fi clients => CLIENT DOWNLOAD
    //   totalBytesReceived => received from clients => CLIENT UPLOAD
    pktMap.set(`SSID${wlanInst}`, {
      wlanInst,
      portId: `SSID${wlanInst}`,
      downloadBytes: Number(a[1]) || 0,
      downloadPackets: Number(a[2]) || 0,
      uploadBytes: Number(a[3]) || 0,
      uploadPackets: Number(a[4]) || 0,
    });
  }

  const sm = text.match(/Stats\s*=\s*new Array\(\s*(new\s+stStats[\s\S]*?)\);/);
  if (sm) {
    for (const a of extractConstructorCalls(sm[1], 'stStats')) {
      const idxMatch = (a[0] || '').match(/WLANConfiguration\.(\d+)/);
      if (!idxMatch) continue;
      const key = `SSID${idxMatch[1]}`;
      const existing = pktMap.get(key) || {
        wlanInst: parseInt(idxMatch[1], 10),
        portId: key,
        downloadBytes: 0,
        downloadPackets: 0,
        uploadBytes: 0,
        uploadPackets: 0,
      };
      existing.errorsSent = Number(a[1]) || 0;
      existing.errorsReceived = Number(a[2]) || 0;
      existing.discardPacketsSent = Number(a[3]) || 0;
      existing.discardPacketsReceived = Number(a[4]) || 0;
      pktMap.set(key, existing);
    }
  }
  return pktMap;
}

export function parseLanEthInfo(text) {
  const stats = extractConstructorCalls(text, 'LANStats');
  const ge = extractConstructorCalls(text, 'GEInfo');
  const ports = [];
  for (let i = 0; i < stats.length; i++) {
    const a = stats[i];
    const m = (a[0] || '').match(/LANPort\.(\d+)/);
    const num = m ? parseInt(m[1], 10) : i + 1;
    const g = ge[i] || [];
    // From router LAN port perspective: txBytes = sent to device (Download), rxBytes = received (Upload)
    const linkUp = g[3] === '1' || g[1] === '1' || (Number(a[2]) > 0 || Number(a[4]) > 0);
    ports.push({
      portId: `LAN${num}`,
      name: `LAN ${num}`,
      connected: g[3] === '1',
      linkDetected: linkUp,
      speedMode: g[2] || '0',
      downloadPackets: Number(a[1]) || 0,
      downloadBytes: Number(a[2]) || 0,
      uploadPackets: Number(a[3]) || 0,
      uploadBytes: Number(a[4]) || 0,
    });
  }
  return ports;
}

export function parseWanInfo(text) {
  // Parse strictly non-secret fields (never extract PPPoE Username/Password!)
  const pppList = extractConstructorCalls(text, 'WanPPP');
  const ipList = extractConstructorCalls(text, 'WanIP');
  const pppStats = extractConstructorCalls(text, 'WaninfoStats');

  let activeWan = null;
  for (const a of pppList) {
    const candidate = {
      type: 'PPPoE',
      domain: a[0] || '',
      name: a[6] || 'Internet',
      status: a[3] || a[10] || 'Unknown',
      mode: a[11] || '',
      serviceList: a[25] || '',
      uptimeSec: parseInt(a[38] || '0', 10) || 0,
      dns: (a[16] || '').trim(),
      ipv4Enabled: a[30] === '1',
      ipv6Enabled: a[31] === '1',
      hasIp: Boolean(a[12] && a[12] !== '0.0.0.0'),
    };
    if (!activeWan || (/INTERNET/i.test(candidate.serviceList) && candidate.status === 'Connected')) {
      activeWan = candidate;
    }
  }
  if (!activeWan && ipList.length > 0) {
    const a = ipList[0];
    activeWan = {
      type: 'IP/DHCP',
      domain: a[0] || '',
      name: a[6] || 'Internet',
      status: a[3] || a[10] || 'Unknown',
      mode: a[11] || '',
      serviceList: '',
      uptimeSec: 0,
      dns: '',
      ipv4Enabled: true,
      ipv6Enabled: false,
      hasIp: true,
    };
  }

  let downloadBytes = 0;
  let uploadBytes = 0;
  let downloadPackets = 0;
  let uploadPackets = 0;
  for (const s of pppStats) {
    // WaninfoStats(domain, BytesSent, BytesReceived, PacketsSent, PacketsReceived, ...)
    // On WAN interface: BytesReceived = Download, BytesSent = Upload
    const up = Number(s[1]) || 0;
    const down = Number(s[2]) || 0;
    if (up + down >= uploadBytes + downloadBytes) {
      uploadBytes = up;
      downloadBytes = down;
      uploadPackets = Number(s[3]) || 0;
      downloadPackets = Number(s[4]) || 0;
    }
  }

  return {
    connected: activeWan ? /connected/i.test(activeWan.status) : false,
    status: activeWan ? activeWan.status : 'Disconnected',
    type: activeWan ? activeWan.type : 'Unknown',
    uptimeSec: activeWan ? activeWan.uptimeSec : 0,
    dns: activeWan ? activeWan.dns : '',
    downloadBytes,
    uploadBytes,
    downloadPackets,
    uploadPackets,
  };
}

export function parseDeviceInfo(text) {
  const devs = extractConstructorCalls(text, 'stDeviceInfo');
  const d = devs[0] || [];
  const ontEpon = extractConstructorCalls(text, 'ONTInfo');
  const o = ontEpon[0] || [];
  const uptimeStr = extractJsVar(text, 'dev_uptime');
  const ponMode = extractJsVar(text, 'ontPonMode') || 'PON';
  // Deliberately omit SerialNumber & ManufactureInfo from UI payload
  return {
    model: (d[4] || 'HS8145C5').trim(),
    hardwareVersion: (d[2] || '').trim(),
    softwareVersion: (d[3] || '').trim(),
    vendorId: (d[5] || 'HWTC').trim(),
    releaseTime: (d[6] || '').trim(),
    uptimeSec: parseInt(uptimeStr || '0', 10) || 0,
    ponMode: ponMode.toUpperCase(),
    ponStatus: (o[2] || 'UNKNOWN').trim().toUpperCase(),
  };
}

export function parseOpticInfo(text) {
  const items = extractConstructorCalls(text, 'stOpticInfo');
  const o = items[0] || [];
  const txPowerDbm = parseFloat((o[1] || '').trim());
  const rxPowerDbm = parseFloat((o[2] || '').trim());
  const voltageMv = parseInt((o[3] || '0').trim(), 10) || 0;
  const temperatureC = parseInt((o[4] || '0').trim(), 10) || 0;
  const biasMa = parseInt((o[5] || '0').trim(), 10) || 0;
  const losStatus = (o[14] || '0').trim() === '1';
  const rxHealth = classifyOpticalRx(rxPowerDbm);

  return {
    txPowerDbm: Number.isFinite(txPowerDbm) ? txPowerDbm : null,
    rxPowerDbm: Number.isFinite(rxPowerDbm) ? rxPowerDbm : null,
    voltageMv,
    temperatureC,
    biasMa,
    losStatus,
    healthLabel: losStatus ? 'Signal Lost' : rxHealth.label,
    healthTone: losStatus ? 'bad' : rxHealth.tone,
  };
}
