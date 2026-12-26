import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import {
  normalizeMac,
  lookupVendor,
  detectDeviceCategory,
  isLocallyAdministeredMac,
} from '../huawei-parser.mjs';

const execFileAsync = promisify(execFile);

function getLocalLanInfo() {
  const ifaces = os.networkInterfaces();
  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    if (/vethernet|wsl|hyper-v|vmware|virtualbox|loopback/i.test(name)) continue;
    for (const info of list) {
      if (!info.internal && info.family === 'IPv4' && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(info.address)) {
        return { name, ip: info.address, mac: normalizeMac(info.mac), prefix: info.address.split('.').slice(0, 3).join('.') };
      }
    }
  }
  return null;
}

/**
 * Universal fallback adapter that works with ANY modem or router (no password required).
 * Reads the local PC's ARP neighbor table to show discovered devices on the LAN.
 * Honestly notes that modem-only stats (per-SSID bytes, fiber signal, WAN counters) are unavailable.
 */
export class UniversalArpScanner {
  constructor() {
    this.gatewayUrl = '';
  }

  configure({ modemUrl }) {
    this.gatewayUrl = modemUrl || '';
  }

  async logout() {
    // No modem session in universal mode
  }

  async fetchSnapshot() {
    const fetchedAt = Date.now();
    const lan = getLocalLanInfo();
    const prefix = lan?.prefix || '192.168.1';

    let stdout = '';
    try {
      const res = await execFileAsync('arp', ['-a'], { timeout: 5000, windowsHide: true });
      stdout = res.stdout || '';
    } catch {
      stdout = '';
    }

    const devices = [];
    const seen = new Set();

    // Always include This PC
    if (lan) {
      seen.add(lan.mac);
      devices.push({
        mac: lan.mac,
        ip: lan.ip,
        hostname: os.hostname(),
        modemAlias: '',
        vendor: lookupVendor(lan.mac),
        isPrivateMac: isLocallyAdministeredMac(lan.mac),
        detectedCategory: 'computer',
        devType: 'This PC',
        ipType: 'LAN',
        online: true,
        connectionType: /wi-?fi|wlan/i.test(lan.name) ? 'wifi' : 'lan',
        portId: 'LAN_AUTO',
        networkName: lan.name,
        band: 'Universal',
        connectedSeconds: Math.floor(os.uptime()),
        leaseRemainingSec: 0,
        signalRssi: null,
        signalBars: 0,
        signalLabel: 'This PC',
        signalTone: 'good',
        rxLinkMbps: null,
        txLinkMbps: null,
        wifiMode: '',
        antenna: '',
      });
    }

    for (const line of stdout.split(/\r?\n/)) {
      const m = line.match(/^\s*(\d+\.\d+\.\d+\.\d+)\s+([0-9a-fA-F]{2}[:-][0-9a-fA-F]{2}[:-][0-9a-fA-F]{2}[:-][0-9a-fA-F]{2}[:-][0-9a-fA-F]{2}[:-][0-9a-fA-F]{2})\s+(\w+)/);
      if (!m) continue;
      const [, ip, rawMac, type] = m;
      if (!ip.startsWith(`${prefix}.`)) continue;
      if (ip.endsWith('.255') || ip.startsWith('224.') || ip.startsWith('239.')) continue;
      const mac = normalizeMac(rawMac);
      if (mac === 'FF:FF:FF:FF:FF:FF' || seen.has(mac)) continue;
      seen.add(mac);

      const vendor = lookupVendor(mac);
      const isRouter = ip.endsWith('.1') || ip.endsWith('.254');
      devices.push({
        mac,
        ip,
        hostname: isRouter ? 'Router / Gateway' : '',
        modemAlias: '',
        vendor,
        isPrivateMac: isLocallyAdministeredMac(mac),
        detectedCategory: isRouter ? 'other' : detectDeviceCategory('', '', vendor),
        devType: type,
        ipType: type,
        online: true,
        connectionType: 'wifi',
        portId: 'LAN_AUTO',
        networkName: 'Local Network',
        band: 'Any Router',
        connectedSeconds: 0,
        leaseRemainingSec: 0,
        signalRssi: null,
        signalBars: 0,
        signalLabel: 'N/A',
        signalTone: 'neutral',
        rxLinkMbps: null,
        txLinkMbps: null,
        wifiMode: '',
        antenna: '',
      });
    }

    return {
      fetchedAt,
      mode: 'universal-arp',
      modem: {
        model: 'Universal Scanner',
        hardwareVersion: 'Any Router',
        softwareVersion: 'ARP Mode (No Login)',
        vendorId: 'Generic',
        releaseTime: '',
        uptimeSec: 0,
        ponMode: 'LAN',
        ponStatus: 'ONLINE',
      },
      optical: {
        txPowerDbm: null,
        rxPowerDbm: null,
        voltageMv: 0,
        temperatureC: 0,
        biasMa: 0,
        losStatus: false,
        healthLabel: 'N/A (Universal)',
        healthTone: 'neutral',
      },
      wan: {
        connected: true,
        status: 'Connected (Universal)',
        type: 'Any Router',
        uptimeSec: 0,
        dns: '',
        downloadBytes: 0,
        uploadBytes: 0,
        downloadPackets: 0,
        uploadPackets: 0,
      },
      ssids: [
        {
          portId: 'LAN_AUTO',
          name: 'Local Network (Universal)',
          band: 'No modem login',
          enabled: true,
          hidden: false,
          maxClients: 0,
          downloadBytes: 0,
          uploadBytes: 0,
          downloadPackets: 0,
          uploadPackets: 0,
          onlineCount: devices.length,
        },
      ],
      lanPorts: [],
      devices,
    };
  }
}
