import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeBaseUrl } from './lib/huawei-client.mjs';
import { fileURLToPath } from 'node:url';
import { listAdapters, getAdapterMeta } from './lib/adapters/index.mjs';
import { MonitorStore } from './lib/store.mjs';
import { SystemMonitor } from './lib/system-stats.mjs';
import { InternetHealthMonitor } from './lib/internet-health.mjs';
import { analyzeTraffic } from './lib/traffic-analyzer.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEMO_MODE = process.argv.includes('--demo') || process.env.DEMO_MODE === '1';
const DATA_DIR = DEMO_MODE
  ? path.join(__dirname, 'data-demo')
  : (process.env.DATA_DIR || path.join(__dirname, 'data'));
const HOST = '127.0.0.1';
const PORT = Math.max(1, Math.min(65535, parseInt(process.env.PORT || '8787', 10) || 8787));

const store = new MonitorStore(DATA_DIR);
if (DEMO_MODE) {
  store.config.modemType = 'demo';
  store.config.pollIntervalSec = Math.min(store.config.pollIntervalSec || 3, 5);
}

const adapterInstances = new Map();
function getAdapterInstance(id) {
  const meta = getAdapterMeta(id);
  if (!adapterInstances.has(meta.id)) {
    adapterInstances.set(meta.id, meta.create());
  }
  return adapterInstances.get(meta.id);
}

const sysMon = new SystemMonitor();
const healthMon = new InternetHealthMonitor();
if (!DEMO_MODE) {
  sysMon.start();
  healthMon.start();
}

function getSafeConfigWithMeta() {
  const cfg = store.getSafeConfig();
  return {
    ...cfg,
    modemType: DEMO_MODE ? 'demo' : cfg.modemType,
    configured: DEMO_MODE ? true : cfg.configured,
    demoMode: DEMO_MODE,
  };
}

function getActiveAdapter() {
  const mode = DEMO_MODE ? 'demo' : store.getSafeConfig().modemType;
  return getAdapterInstance(mode);
}

let demoTick = 0;
function buildDemoSystemSnapshot() {
  demoTick++;
  const now = Date.now();
  const baseDown = 420_000 + Math.abs(Math.sin(demoTick * 0.5)) * 680_000;
  const baseUp = 95_000 + Math.abs(Math.cos(demoTick * 0.4)) * 180_000;
  return {
    hostname: 'Demo-PC',
    platform: 'Windows',
    osRelease: '10.0',
    uptimeSec: 54_200 + demoTick * 2,
    cpuPercent: Math.round((13.4 + Math.abs(Math.sin(demoTick * 0.3)) * 6) * 10) / 10,
    cpuCores: 8,
    cpuModel: 'Demo CPU',
    memoryTotalBytes: 16 * 1024 ** 3,
    memoryUsedBytes: Math.round(7.4 * 1024 ** 3),
    memoryFreeBytes: Math.round(8.6 * 1024 ** 3),
    memoryPercent: 46.3,
    adapter: {
      name: 'Wi-Fi',
      ip: '192.168.100.40',
      mac: '02:00:00:10:00:05',
      linkSpeed: '866.7 Mbps',
      downBytesSinceBoot: 642_000_000 + demoTick * 380_000,
      upBytesSinceBoot: 118_000_000 + demoTick * 90_000,
      downBps: baseDown,
      upBps: baseUp,
      peakDownBps: 2_850_000,
      peakUpBps: 620_000,
      todayDownBytes: 412_000_000 + demoTick * 380_000,
      todayUpBytes: 84_000_000 + demoTick * 90_000,
    },
    liveSeries: Array.from({ length: 24 }, (_, i) => ({
      at: now - (23 - i) * 2000,
      downBps: 240_000 + Math.abs(Math.sin((demoTick + i) * 0.45)) * 780_000,
      upBps: 65_000 + Math.abs(Math.cos((demoTick + i) * 0.35)) * 190_000,
    })),
  };
}

function buildApiBundle() {
  const system = DEMO_MODE ? buildDemoSystemSnapshot() : sysMon.getSnapshot();
  const health = DEMO_MODE
    ? {
        online: true,
        statusLabel: 'Great (Demo)',
        tone: 'good',
        pingMs: 22,
        gatewayMs: 2,
        avgPingMs: 24,
        jitterMs: 3,
        dnsMs: 11,
        lossPercent: 0,
        diagnosis: { code: 'healthy', label: 'Wi-Fi and internet path both look healthy', tone: 'good' },
        outages: [],
        lastCheckAt: Date.now(),
        lastOutageAt: null,
        checks: Array.from({ length: 24 }, (_, i) => ({
          at: Date.now() - (23 - i) * 5000,
          ok: true,
          ms: i === 15 ? 96 : 19 + (i % 7) * 3,
          tone: i === 15 ? 'warn' : 'good',
        })),
      }
    : healthMon.getSnapshot();
  const state = enrichWithSystem(latestView, system);
  const analysis = analyzeTraffic(state, system, health);
  return { system, health, state, analysis, adapters: listAdapters() };
}

function enrichWithSystem(view, sysSnap) {
  if (!view || !sysSnap) return view;
  const pcMac = (sysSnap.adapter?.mac || '').toUpperCase();
  const devices = view.devices.map((d) => {
    const isThisPc = Boolean(pcMac && d.mac && d.mac.toUpperCase() === pcMac);
    if (!isThisPc) return { ...d, isThisPc: false };
    return {
      ...d,
      isThisPc: true,
      pcLiveDownBps: sysSnap.adapter.downBps,
      pcLiveUpBps: sysSnap.adapter.upBps,
      pcSinceBootDownBytes: sysSnap.adapter.downBytesSinceBoot,
      pcSinceBootUpBytes: sysSnap.adapter.upBytesSinceBoot,
      pcTodayDownBytes: sysSnap.adapter.todayDownBytes,
      pcTodayUpBytes: sysSnap.adapter.todayUpBytes,
    };
  });
  return { ...view, devices };
}

let latestSnapshot = null;
let latestView = null;
let lastError = '';
let lastErrorAt = 0;
let polling = false;
let pollTimer = null;

function applyCreds() {
  const creds = store.getEffectiveCredentials();
  if (creds.modemUrl) {
    healthMon.setGatewayUrl(creds.modemUrl);
  }
  const mode = DEMO_MODE ? 'demo' : creds.modemType;
  const meta = getAdapterMeta(mode);
  const adapter = getAdapterInstance(meta.id);
  if (!meta.needsAuth) {
    adapter.configure(creds);
    return true;
  }
  if (creds.modemUrl && creds.username && creds.password) {
    adapter.configure(creds);
    return true;
  }
  return false;
}

function scheduleNextPoll() {
  if (pollTimer) clearTimeout(pollTimer);
  const safe = getSafeConfigWithMeta();
  if (!safe.configured) return;
  const intervalMs = Math.max(3, safe.pollIntervalSec) * 1000;
  pollTimer = setTimeout(() => {
    runPoll().finally(scheduleNextPoll);
  }, intervalMs);
}

async function runPoll() {
  if (polling) return { ok: false, error: 'Already refreshing...' };
  if (!applyCreds()) {
    return { ok: false, error: 'Modem login not configured yet.' };
  }
  polling = true;
  try {
    const adapter = getActiveAdapter();
    const snap = await adapter.fetchSnapshot();
    latestSnapshot = snap;
    latestView = store.ingestSnapshot(snap);
    lastError = '';
    lastErrorAt = 0;
    return { ok: true, state: latestView };
  } catch (err) {
    lastError = err?.message || 'Unable to read modem data.';
    lastErrorAt = Date.now();
    return { ok: false, error: lastError };
  } finally {
    polling = false;
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function isSameLocalOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && u.port === String(PORT);
  } catch {
    return false;
  }
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 65_536) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      raw += chunk.toString('utf8');
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function csvCell(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function formatMB(bytes) {
  return ((Number(bytes) || 0) / (1024 * 1024)).toFixed(2);
}

function handleExportCsv(res, type) {
  const view = latestView;
  if (!view) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('No data collected yet.');
    return;
  }

  let rows = [];
  let filename = 'wifi-report.csv';
  if (type === 'daily') {
    filename = 'wifi-daily-report.csv';
    rows.push(['Date', 'Download (MB)', 'Upload (MB)', 'Total (MB)', 'Peak Devices Online', 'By Network (MB)']);
    for (const d of view.daily) {
      const nets = Object.values(d.byNetwork || {})
        .map((n) => `${n.name}: ${formatMB((n.down || 0) + (n.up || 0))} MB`)
        .join(' | ');
      rows.push([
        d.date,
        formatMB(d.downBytes),
        formatMB(d.upBytes),
        formatMB(d.totalBytes),
        d.peakOnline,
        nets,
      ]);
    }
  } else {
    filename = 'wifi-devices-report.csv';
    rows.push([
      'Display Name',
      'Hostname',
      'Status',
      'Trusted',
      'Category',
      'Network',
      'Band',
      'IP Address',
      'MAC Address',
      'Vendor',
      'Signal (dBm)',
      'Signal Label',
      'Wi-Fi Link (Mbps RX/TX)',
      'Connected Time (min)',
      'Online Today (min)',
      'Attribution Mode',
      'Tracked Download (MB)',
      'Tracked Upload (MB)',
      'Sole SSID Download Since Boot (MB)',
      'Sole SSID Upload Since Boot (MB)',
      'Note',
    ]);
    for (const d of view.devices) {
      rows.push([
        d.displayName,
        d.hostname,
        d.online ? 'Online' : 'Offline',
        d.trusted ? 'Yes' : 'No',
        d.category,
        d.networkName,
        d.band,
        d.ip,
        d.mac,
        d.vendor,
        d.signalRssi ?? '',
        d.signalLabel,
        d.rxLinkMbps != null ? `${d.rxLinkMbps}/${d.txLinkMbps}` : '',
        Math.round((d.connectedSeconds || 0) / 60),
        Math.round((d.onlineSecondsToday || 0) / 60),
        d.isSoleDevice ? 'Exact (sole device on SSID/port)' : (d.online ? `Shared (${d.sharedCountOnPort} on ${d.networkName})` : 'Offline'),
        formatMB(d.trackedDownBytes),
        formatMB(d.trackedUpBytes),
        d.isSoleDevice ? formatMB(d.soleSsidDownBytes) : '',
        d.isSoleDevice ? formatMB(d.soleSsidUpBytes) : '',
        d.note,
      ]);
    }
  }

  const csv = rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(csv);
}

function serveStatic(res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const safePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!safePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(safePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(safePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
    const pathname = url.pathname;

    if (pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && !isSameLocalOrigin(req)) {
        return sendJson(res, 403, { ok: false, error: 'Blocked cross-origin request.' });
      }

      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, configured: getSafeConfigWithMeta().configured, demoMode: DEMO_MODE, polling });
      }

      if (req.method === 'GET' && pathname === '/api/adapters') {
        return sendJson(res, 200, { ok: true, adapters: listAdapters() });
      }

      if (req.method === 'GET' && pathname === '/api/config') {
        return sendJson(res, 200, { ok: true, config: getSafeConfigWithMeta(), adapters: listAdapters() });
      }

      if (req.method === 'POST' && pathname === '/api/config') {
        const body = await parseJsonBody(req);
        const currentSafe = store.getSafeConfig();
        const meta = getAdapterMeta(body.modemType || currentSafe.modemType);
        let modemUrl = currentSafe.modemUrl;
        if (body.modemUrl !== undefined && String(body.modemUrl).trim()) {
          modemUrl = normalizeBaseUrl(body.modemUrl);
        }
        const pollIntervalSec = body.pollIntervalSec !== undefined
          ? Math.max(3, Math.min(300, parseInt(body.pollIntervalSec, 10) || 10))
          : currentSafe.pollIntervalSec;

        if (!meta.needsAuth) {
          if (adapterInstances.has('huawei-ont')) {
            await adapterInstances.get('huawei-ont').logout();
          }
          store.saveConfig({ modemType: meta.id, modemUrl, pollIntervalSec });
          getAdapterInstance(meta.id).configure({ modemUrl });
          const pollRes = await runPoll();
          scheduleNextPoll();
          return sendJson(res, pollRes.ok ? 200 : 400, {
            ok: pollRes.ok,
            error: pollRes.ok ? '' : pollRes.error,
            config: getSafeConfigWithMeta(),
            ...buildApiBundle(),
          });
        }

        const username = body.username !== undefined ? String(body.username).trim() : currentSafe.username;
        const password = typeof body.password === 'string' && body.password.length > 0
          ? body.password
          : store.getEffectiveCredentials().password;

        if (!username || !password) {
          return sendJson(res, 400, { ok: false, error: 'Please enter both username and password.' });
        }

        store.saveConfig({
          modemType: meta.id,
          modemUrl,
          username,
          password: body.password || undefined,
          pollIntervalSec,
        });
        getAdapterInstance(meta.id).configure({ modemUrl, username, password });

        const pollRes = await runPoll();
        scheduleNextPoll();
        if (!pollRes.ok) {
          return sendJson(res, 400, { ok: false, error: pollRes.error, config: getSafeConfigWithMeta() });
        }
        return sendJson(res, 200, { ok: true, config: getSafeConfigWithMeta(), ...buildApiBundle() });
      }

      if (req.method === 'POST' && pathname === '/api/disconnect') {
        if (pollTimer) clearTimeout(pollTimer);
        if (adapterInstances.has('huawei-ont')) {
          await adapterInstances.get('huawei-ont').logout();
        }
        store.clearCredentials();
        latestSnapshot = null;
        latestView = null;
        lastError = '';
        lastErrorAt = 0;
        return sendJson(res, 200, { ok: true, config: getSafeConfigWithMeta() });
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        return sendJson(res, 200, {
          ok: true,
          config: getSafeConfigWithMeta(),
          polling,
          error: lastError,
          errorAt: lastErrorAt,
          ...buildApiBundle(),
        });
      }

      if (req.method === 'POST' && pathname === '/api/refresh') {
        const result = await runPoll();
        scheduleNextPoll();
        return sendJson(res, result.ok ? 200 : 502, {
          ...result,
          config: getSafeConfigWithMeta(),
          error: result.ok ? '' : result.error,
          ...buildApiBundle(),
        });
      }

      const devMatch = pathname.match(/^\/api\/device\/([^/]+)$/);
      if (req.method === 'POST' && devMatch) {
        const mac = decodeURIComponent(devMatch[1]);
        const body = await parseJsonBody(req);
        const updated = store.updateDeviceAlias(mac, body);
        if (latestSnapshot) {
          latestView = store.buildViewModel(latestSnapshot);
        }
        return sendJson(res, 200, { ok: true, alias: updated, ...buildApiBundle() });
      }

      if (req.method === 'POST' && pathname === '/api/devices/trust-all') {
        const online = latestSnapshot ? latestSnapshot.devices.filter((d) => d.online) : [];
        const markedCount = store.trustOnlineDevices(online);
        if (latestSnapshot) {
          latestView = store.buildViewModel(latestSnapshot);
        }
        return sendJson(res, 200, { ok: true, markedCount, ...buildApiBundle() });
      }

      if (req.method === 'GET' && pathname === '/api/export.json') {
        const bundle = buildApiBundle();
        const payload = JSON.stringify({
          exportedAt: new Date().toISOString(),
          modemMode: getSafeConfigWithMeta().modemType,
          health: bundle.health,
          analysis: bundle.analysis,
          state: bundle.state,
        }, null, 2);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="routerlens-snapshot.json"',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(payload);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/export.csv') {
        return handleExportCsv(res, url.searchParams.get('type') || 'devices');
      }

      return sendJson(res, 404, { ok: false, error: 'Endpoint not found.' });
    }

    serveStatic(res, pathname);
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err?.message || 'Internal server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n  RouterLens — Local Home Network & Modem Dashboard${DEMO_MODE ? ' [DEMO MODE]' : ''}`);
  console.log(`  Open: http://${HOST}:${PORT}\n`);
  if (applyCreds()) {
    runPoll().finally(scheduleNextPoll);
  } else {
    console.log('  First-time setup required — open the link above to connect to your modem.\n');
  }
});

async function shutdown() {
  if (pollTimer) clearTimeout(pollTimer);
  sysMon.stop();
  healthMon.stop();
  try {
    if (!DEMO_MODE) store.flush();
  } catch {
    // ignore
  }
  for (const adapter of adapterInstances.values()) {
    try { await adapter.logout(); } catch { /* ignore */ }
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
