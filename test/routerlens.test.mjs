import test from 'node:test';
import assert from 'node:assert/strict';

import {
  unescapeHuawei,
  extractConstructorCalls,
  computeCounterDelta,
  normalizeMac,
  classifySignal,
  classifyOpticalRx,
  parseUserDevices,
  parseWlanPacketStats,
  parseWanInfo,
  parseDeviceInfo,
  parseOpticInfo,
  UINT32_MAX,
} from '../lib/huawei-parser.mjs';
import { ADAPTER_REGISTRY, listAdapters } from '../lib/adapters/index.mjs';
import { DemoAdapter } from '../lib/adapters/demo-adapter.mjs';
import { TemplateRouterAdapter } from '../lib/adapters/template-adapter.mjs';
import { analyzeTraffic } from '../lib/traffic-analyzer.mjs';
import { diagnoseLatency } from '../lib/internet-health.mjs';
import { MonitorStore } from '../lib/store.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('unescapeHuawei decodes hex escapes', () => {
  assert.equal(unescapeHuawei('192\\x2e168\\x2e100\\x2e1'), '192.168.100.1');
  assert.equal(unescapeHuawei('aa\\x3abb\\x3acc\\x3add\\x3aee\\x3aff'), 'aa:bb:cc:dd:ee:ff');
  assert.equal(unescapeHuawei('My\\x2dPhone'), 'My-Phone');
});

test('extractConstructorCalls parses quoted args safely without eval', () => {
  const sample = `new FakeDev("a\\x2db", "123", "hello, world")`;
  const calls = extractConstructorCalls(sample, 'FakeDev');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['a-b', '123', 'hello, world']);
});

test('computeCounterDelta handles normal growth, 32-bit wrap, and reboot reset', () => {
  assert.equal(computeCounterDelta(1000, 2500), 1500);
  // 32-bit rollover across 4 GiB boundary
  assert.equal(computeCounterDelta(UINT32_MAX - 1000, 2000), 3000);
  // Reboot reset to small counter
  assert.equal(computeCounterDelta(500_000_000, 42_000), 42_000);
});

test('normalizeMac and signal classifiers return expected values', () => {
  assert.equal(normalizeMac('aa-bb-cc-dd-ee-ff'), 'AA:BB:CC:DD:EE:FF');
  assert.equal(classifySignal(-50).label, 'Excellent');
  assert.equal(classifySignal(-62).label, 'Good');
  assert.equal(classifySignal(-72).label, 'Fair');
  assert.equal(classifySignal(-80).label, 'Weak');
  assert.equal(classifyOpticalRx(-17.5).label, 'Healthy');
  assert.equal(classifyOpticalRx(-28.0).label, 'Needs Check');
});

test('Huawei parsers redact secrets (PPPoE credentials & serial number)', () => {
  const wanSample = `
    var PPPWanList = new Array(new WanPPP("dom","AlwaysOn","28\\x3a9E\\x3a97\\x3a00\\x3a00\\x3a01","Connected","ERROR_NONE","","1_INTERNET","1","","","Connected","IP_Routed","10.0.0.2","10.0.0.1","1","0","1.1.1.1","SECRET_USER","SECRET_PASS","AlwaysOn","0","0","0","0","0","INTERNET","","0","0","1","1","0","-1","Specified","0","1492","AC","Detect","3600","0","","0","0","","",""),null);
    var WanEthPPStats = new Array(new WaninfoStats("dom","5000","25000","10","50","0","0","0","0","0","0"),null);
  `;
  const wan = parseWanInfo(wanSample);
  assert.equal(wan.connected, true);
  assert.equal(wan.downloadBytes, 25000);
  assert.equal(wan.uploadBytes, 5000);
  assert.equal(JSON.stringify(wan).includes('SECRET_USER'), false);
  assert.equal(JSON.stringify(wan).includes('SECRET_PASS'), false);

  const devSample = `
    var dev_uptime = '1234';
    var ontPonMode = 'epon';
    var ontEPONInfos = new Array(new ONTInfo("dom","0","ONLINE"),null);
    var deviceInfos = new Array(new stDeviceInfo("dom","SECRET_SERIAL","HW1","V5R019","HS8145C5","HWTC","2025-01-01","00:11:22:33:44:55","Desc","MFG_SECRET",""),null);
  `;
  const dev = parseDeviceInfo(devSample);
  assert.equal(dev.model, 'HS8145C5');
  assert.equal(dev.uptimeSec, 1234);
  assert.equal(JSON.stringify(dev).includes('SECRET_SERIAL'), false);
  assert.equal(JSON.stringify(dev).includes('MFG_SECRET'), false);

  const optSample = `new stOpticInfo("dom","2.1","-16.8","3340","43","8","--","--","VENDOR","VENDOR_SN","123","1310","1490","20","0")`;
  const opt = parseOpticInfo(optSample);
  assert.equal(opt.rxPowerDbm, -16.8);
  assert.equal(opt.healthLabel, 'Healthy');
  assert.equal(JSON.stringify(opt).includes('VENDOR_SN'), false);
});

test('parseUserDevices and parseWlanPacketStats map fields accurately', () => {
  const userSample = `var UserDevinfo = new Array(new USERDevice("dom","192\\x2e168\\x2e1\\x2e50","aa\\x3abb\\x3acc\\x3add\\x3aee\\x3aff","SSID1","DHCP","android","Online","WIFI","2\\x3a30","MyPhone","1","0","0","","0","3600"),null);`;
  const devs = parseUserDevices(userSample);
  assert.equal(devs.length, 1);
  assert.equal(devs[0].mac, 'AA:BB:CC:DD:EE:FF');
  assert.equal(devs[0].ip, '192.168.1.50');
  assert.equal(devs[0].status, 'online');
  assert.equal(devs[0].connectedSeconds, 9000);

  const pktSample = `PacketInfo = new Array(new stPacketInfo("InternetGatewayDevice\\x2eLANDevice\\x2e1\\x2eWLANConfiguration\\x2e1","100000","100","25000","40"),null);`;
  const map = parseWlanPacketStats(pktSample);
  assert.equal(map.get('SSID1').downloadBytes, 100000);
  assert.equal(map.get('SSID1').uploadBytes, 25000);
});

test('All registered adapters satisfy the RouterLens adapter contract', () => {
  const list = listAdapters();
  assert.ok(list.length >= 6, 'Expected at least 6 registered adapters');
  for (const entry of ADAPTER_REGISTRY) {
    assert.ok(entry.id && entry.label && entry.description);
    const instance = entry.create();
    assert.equal(typeof instance.configure, 'function');
    assert.equal(typeof instance.fetchSnapshot, 'function');
    assert.equal(typeof instance.logout, 'function');
  }
});

test('DemoAdapter and TemplateRouterAdapter return valid snapshot schema', async () => {
  for (const adapter of [new DemoAdapter(), new TemplateRouterAdapter()]) {
    adapter.configure({});
    const snap = await adapter.fetchSnapshot();
    assert.equal(typeof snap.fetchedAt, 'number');
    assert.equal(typeof snap.modem.model, 'string');
    assert.equal(typeof snap.wan.downloadBytes, 'number');
    assert.ok(Array.isArray(snap.ssids));
    assert.ok(Array.isArray(snap.lanPorts));
    assert.ok(Array.isArray(snap.devices));
    assert.ok(snap.devices.length > 0);
  }
});

test('analyzeTraffic subtracts This PC from shared Wi-Fi and flags weak signals + high ping', () => {
  const view = {
    summary: { wanDownBps: 1_000_000, wanUpBps: 600_000 },
    ssids: [
      { portId: 'SSID1', name: 'HomeWiFi', band: '2.4 GHz', downloadBytes: 10_000_000, uploadBytes: 2_000_000, downBps: 900_000, upBps: 550_000 },
    ],
    lanPorts: [],
    devices: [
      { mac: '02:00:00:00:00:01', displayName: 'MyPC', online: true, isThisPc: true, isSoleDevice: false, portId: 'SSID1', networkName: 'HomeWiFi', connectionType: 'wifi', signalRssi: -60 },
      { mac: '02:00:00:00:00:02', displayName: 'FarPhone', online: true, isThisPc: false, isSoleDevice: false, portId: 'SSID1', networkName: 'HomeWiFi', connectionType: 'wifi', signalRssi: -79 },
    ],
  };
  const system = {
    hostname: 'MyPC',
    adapter: { mac: '02:00:00:00:00:01', downBps: 100_000, upBps: 50_000, downBytesSinceBoot: 500_000, upBytesSinceBoot: 100_000 },
  };
  const health = { online: true, pingMs: 195, lossPercent: 10 };

  const result = analyzeTraffic(view, system, health);
  assert.equal(result.verdictTone, 'bad');
  const groupRow = result.liveRanking.find((r) => r.isGroup);
  assert.ok(groupRow, 'Expected remainder group row');
  assert.equal(groupRow.downBps, 800_000);
  assert.equal(groupRow.upBps, 500_000);
  assert.ok(result.findings.some((f) => /weak Wi-Fi/i.test(f.title)));
  assert.ok(result.findings.some((f) => /High upload/i.test(f.title)));
  assert.ok(result.findings.some((f) => /slow/i.test(f.title)));
});

test('diagnoseLatency separates Wi-Fi lag from ISP lag and outage', () => {
  assert.equal(diagnoseLatency(null, null, false).code, 'router_unreachable');
  assert.equal(diagnoseLatency(2, null, false).code, 'isp_outage');
  assert.equal(diagnoseLatency(120, 140, true).code, 'wifi_lag');
  assert.equal(diagnoseLatency(3, 250, true).code, 'isp_lag');
  assert.equal(diagnoseLatency(2, 18, true).code, 'healthy');
});

test('MonitorStore.trustOnlineDevices marks online devices trusted and preserves labels', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-test-'));
  try {
    const store = new MonitorStore(tmpDir);
    store.updateDeviceAlias('AA:BB:CC:DD:EE:01', { name: 'Living Room TV', category: 'tv', trusted: false, note: 'Main' });
    const count = store.trustOnlineDevices([
      { mac: 'aa:bb:cc:dd:ee:01', detectedCategory: 'tv' },
      { mac: 'aa:bb:cc:dd:ee:02', detectedCategory: 'phone' },
    ]);
    assert.equal(count, 2);
    assert.equal(store.aliases['AA:BB:CC:DD:EE:01'].name, 'Living Room TV');
    assert.equal(store.aliases['AA:BB:CC:DD:EE:01'].trusted, true);
    assert.equal(store.aliases['AA:BB:CC:DD:EE:02'].trusted, true);
    // Running again marks 0 newly trusted
    assert.equal(store.trustOnlineDevices([{ mac: 'AA:BB:CC:DD:EE:01', detectedCategory: 'tv' }]), 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
