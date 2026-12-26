/**
 * Starter template for adding a new modem/router adapter to RouterLens.
 *
 * Steps:
 *   1. Copy this file to `lib/adapters/<brand-model>.mjs` (for example: `zte-f660.mjs`).
 *   2. Implement `configure()`, `fetchSnapshot()`, and `logout()` — READ-ONLY only!
 *   3. Register your adapter inside `ADAPTER_REGISTRY` in `lib/adapters/index.mjs`.
 *   4. Run `npm run check && npm test`.
 *   5. Test locally on your real modem and open a Pull Request!
 *
 * Safety rules:
 *   - NEVER change router settings, Wi-Fi config, DNS, QoS, or reboot the device.
 *   - NEVER use `eval()` or `new Function()` on router responses.
 *   - NEVER include passwords, Wi-Fi PSKs, PPPoE usernames, or serial numbers in the snapshot.
 *   - NEVER add external npm dependencies — use Node.js built-ins only.
 */
import { normalizeBaseUrl } from '../huawei-client.mjs';
import { normalizeMac, lookupVendor, detectDeviceCategory, classifySignal } from '../huawei-parser.mjs';

export class TemplateRouterAdapter {
  constructor() {
    this.baseUrl = '';
    this.username = '';
    this.password = '';
  }

  configure({ modemUrl, username, password }) {
    this.baseUrl = normalizeBaseUrl(modemUrl || 'http://192.168.1.1');
    this.username = String(username || '').trim();
    this.password = String(password || '');
  }

  async logout() {
    // End router session cleanly if your router uses cookies/tokens.
  }

  async fetchSnapshot() {
    // Replace the placeholder data below with real read-only API calls.
    const rssi = classifySignal(-60);
    const mac = normalizeMac('02:00:00:00:00:01');
    const vendor = lookupVendor(mac);

    return {
      fetchedAt: Date.now(),
      modem: {
        model: 'Example Router Model',
        hardwareVersion: '',
        softwareVersion: '',
        vendorId: 'ExampleBrand',
        releaseTime: '',
        uptimeSec: 0,
        ponMode: 'WAN', // 'EPON' | 'GPON' | 'WAN' | 'LAN'
        ponStatus: 'ONLINE',
      },
      optical: {
        txPowerDbm: null, // Set null if not a fiber modem
        rxPowerDbm: null,
        voltageMv: 0,
        temperatureC: 0,
        biasMa: 0,
        losStatus: false,
        healthLabel: 'N/A',
        healthTone: 'neutral', // 'good' | 'warn' | 'bad' | 'neutral'
      },
      wan: {
        connected: true,
        status: 'Connected',
        type: 'PPPoE',
        uptimeSec: 0,
        dns: '',
        downloadBytes: 0,
        uploadBytes: 0,
        downloadPackets: 0,
        uploadPackets: 0,
      },
      ssids: [
        {
          portId: 'SSID1',
          name: 'MyWiFi',
          band: '2.4 GHz',
          enabled: true,
          hidden: false,
          maxClients: 0,
          downloadBytes: 0,
          uploadBytes: 0,
          downloadPackets: 0,
          uploadPackets: 0,
          onlineCount: 0,
        },
      ],
      lanPorts: [],
      devices: [
        {
          mac,
          ip: '192.168.1.10',
          hostname: 'Example-Device',
          modemAlias: '',
          vendor,
          isPrivateMac: true,
          detectedCategory: detectDeviceCategory('Example-Device', '', vendor),
          devType: 'Wi-Fi',
          ipType: 'DHCP',
          online: true,
          connectionType: 'wifi', // 'wifi' | 'lan'
          portId: 'SSID1',
          networkName: 'MyWiFi',
          band: '2.4 GHz',
          connectedSeconds: 0,
          leaseRemainingSec: 0,
          signalRssi: rssi.rssi,
          signalBars: rssi.bars,
          signalLabel: rssi.label,
          signalTone: rssi.tone,
          rxLinkMbps: null,
          txLinkMbps: null,
          wifiMode: '',
          antenna: '',
        },
      ],
    };
  }
}
