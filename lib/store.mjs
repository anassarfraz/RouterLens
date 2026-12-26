import fs from 'node:fs';
import path from 'node:path';
import { computeCounterDelta, normalizeMac } from './huawei-parser.mjs';
import { ADAPTER_REGISTRY } from './adapters/index.mjs';

const VALID_ADAPTER_IDS = new Set(ADAPTER_REGISTRY.map((a) => a.id));

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function localDayKey(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function localHourKey(ts = Date.now()) {
  const d = new Date(ts);
  const h = String(d.getHours()).padStart(2, '0');
  return `${localDayKey(ts)}T${h}:00`;
}

export class MonitorStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.configFile = path.join(dataDir, 'config.json');
    this.aliasesFile = path.join(dataDir, 'aliases.json');
    this.historyFile = path.join(dataDir, 'history.json');

    this.config = readJson(this.configFile, {
      modemType: 'huawei-ont',
      modemUrl: 'http://192.168.100.1',
      username: '',
      password: '',
      pollIntervalSec: 10,
    });

    this.aliases = readJson(this.aliasesFile, {});

    this.history = readJson(this.historyFile, {
      startedAt: Date.now(),
      totalTrackedDownBytes: 0,
      totalTrackedUpBytes: 0,
      lastCounters: null, // { at, wanDown, wanUp, ssids: {portId: {down, up}}, lans: {portId: {down, up}}, soleOnlineByPort: {portId: mac} }
      daily: {},          // { 'YYYY-MM-DD': { down, up, peakOnline, byNetwork: { id: { name, down, up } } } }
      hourly: {},         // { 'YYYY-MM-DDTHH:00': { down, up, peakOnline, byNetwork: {} } }
      deviceStats: {},    // { MAC: { firstSeen, lastSeen, onlineSecondsTotal, onlineSecondsToday, todayKey, attributedDown, attributedUp, todayDown, todayUp, lastNetwork } }
      events: [],         // [{ at, type, mac, name, network, message }]
    });

    this.liveSeries = []; // Rolling in-memory speed points (last 90 polls)
    this.lastRates = {
      wanDownBps: 0,
      wanUpBps: 0,
      ssidRates: {},
      lanRates: {},
    };
    this.lastOnlineMacs = null;
    this.lastSaveAt = 0;
  }

  getSafeConfig() {
    const envOverride = Boolean(process.env.MODEM_USER && process.env.MODEM_PASS);
    const modemType = VALID_ADAPTER_IDS.has(this.config.modemType) ? this.config.modemType : 'huawei-ont';
    const meta = ADAPTER_REGISTRY.find((a) => a.id === modemType) || ADAPTER_REGISTRY[0];
    const hasCreds = Boolean(
      (process.env.MODEM_USER || this.config.username) &&
      (process.env.MODEM_PASS || this.config.password)
    );
    return {
      modemType,
      modemUrl: process.env.MODEM_URL || this.config.modemUrl || 'http://192.168.100.1',
      username: process.env.MODEM_USER || this.config.username || '',
      hasPassword: Boolean(process.env.MODEM_PASS || this.config.password),
      configured: meta.needsAuth ? hasCreds : true,
      pollIntervalSec: Math.max(3, Math.min(300, Number(this.config.pollIntervalSec) || 10)),
      usingEnv: envOverride,
    };
  }

  getEffectiveCredentials() {
    return {
      modemType: VALID_ADAPTER_IDS.has(this.config.modemType) ? this.config.modemType : 'huawei-ont',
      modemUrl: process.env.MODEM_URL || this.config.modemUrl || 'http://192.168.100.1',
      username: process.env.MODEM_USER || this.config.username || '',
      password: process.env.MODEM_PASS || this.config.password || '',
    };
  }

  saveConfig({ modemType, modemUrl, username, password, pollIntervalSec }) {
    if (modemType && VALID_ADAPTER_IDS.has(modemType)) {
      this.config.modemType = modemType;
    }
    if (modemUrl !== undefined) this.config.modemUrl = String(modemUrl).trim();
    if (username !== undefined) this.config.username = String(username).trim();
    if (typeof password === 'string' && password.length > 0) {
      this.config.password = password;
    }
    if (pollIntervalSec !== undefined) {
      this.config.pollIntervalSec = Math.max(3, Math.min(300, parseInt(pollIntervalSec, 10) || 10));
    }
    writeJsonAtomic(this.configFile, this.config);
  }

  clearCredentials() {
    this.config.modemType = 'huawei-ont';
    this.config.username = '';
    this.config.password = '';
    writeJsonAtomic(this.configFile, this.config);
  }

  updateDeviceAlias(rawMac, patch) {
    const mac = normalizeMac(rawMac);
    if (!mac) throw new Error('Invalid MAC address');
    const prev = this.aliases[mac] || {};
    const next = {
      name: typeof patch.name === 'string' ? patch.name.trim().slice(0, 60) : (prev.name || ''),
      category: typeof patch.category === 'string' ? patch.category.trim().slice(0, 24) : (prev.category || ''),
      trusted: typeof patch.trusted === 'boolean' ? patch.trusted : Boolean(prev.trusted),
      note: typeof patch.note === 'string' ? patch.note.trim().slice(0, 140) : (prev.note || ''),
      updatedAt: Date.now(),
    };
    this.aliases[mac] = next;
    writeJsonAtomic(this.aliasesFile, this.aliases);
    return next;
  }

  trustOnlineDevices(onlineDevices = []) {
    let count = 0;
    const now = Date.now();
    for (const d of onlineDevices) {
      const mac = normalizeMac(d.mac);
      if (!mac) continue;
      const prev = this.aliases[mac] || {};
      if (!prev.trusted) count++;
      this.aliases[mac] = {
        name: prev.name || '',
        category: prev.category || d.detectedCategory || '',
        trusted: true,
        note: prev.note || '',
        updatedAt: now,
      };
    }
    writeJsonAtomic(this.aliasesFile, this.aliases);
    return count;
  }

  _pushEvent(type, dev, displayName, message) {
    this.history.events.unshift({
      at: Date.now(),
      type,
      mac: dev?.mac || '',
      name: displayName || '',
      network: dev?.networkName || '',
      message,
    });
    if (this.history.events.length > 150) {
      this.history.events.length = 150;
    }
  }

  _ensureBucket(map, key) {
    if (!map[key]) {
      map[key] = { down: 0, up: 0, peakOnline: 0, byNetwork: {} };
    }
    return map[key];
  }

  _pruneHistory() {
    // Keep last 90 days of daily buckets and last 72 hours of hourly buckets
    const dailyKeys = Object.keys(this.history.daily).sort();
    while (dailyKeys.length > 90) {
      delete this.history.daily[dailyKeys.shift()];
    }
    const hourlyKeys = Object.keys(this.history.hourly).sort();
    while (hourlyKeys.length > 72) {
      delete this.history.hourly[hourlyKeys.shift()];
    }
  }

  ingestSnapshot(snap) {
    const now = snap.fetchedAt;
    const dayKey = localDayKey(now);
    const hourKey = localHourKey(now);

    const onlineDevices = snap.devices.filter((d) => d.online);
    const onlineCount = onlineDevices.length;

    const dayBucket = this._ensureBucket(this.history.daily, dayKey);
    const hourBucket = this._ensureBucket(this.history.hourly, hourKey);
    if (onlineCount > dayBucket.peakOnline) dayBucket.peakOnline = onlineCount;
    if (onlineCount > hourBucket.peakOnline) hourBucket.peakOnline = onlineCount;
    if (dayBucket.peakDownBps === undefined) dayBucket.peakDownBps = 0;
    if (dayBucket.peakUpBps === undefined) dayBucket.peakUpBps = 0;

    // Identify sole online device per port (for 100% honest exact attribution!)
    const devicesByPort = new Map();
    for (const d of onlineDevices) {
      if (!devicesByPort.has(d.portId)) devicesByPort.set(d.portId, []);
      devicesByPort.get(d.portId).push(d);
    }
    const soleOnlineByPort = {};
    for (const [portId, list] of devicesByPort.entries()) {
      if (list.length === 1) {
        soleOnlineByPort[portId] = list[0].mac;
      }
    }

    // Track byte deltas if we have a previous snapshot
    const prev = this.history.lastCounters;
    let dtSec = 0;
    let wanDownDelta = 0;
    let wanUpDelta = 0;
    const ssidRates = {};
    const lanRates = {};

    if (prev && now > prev.at && now - prev.at <= 10 * 60_000) {
      dtSec = Math.max(1, (now - prev.at) / 1000);
      wanDownDelta = computeCounterDelta(prev.wanDown, snap.wan.downloadBytes);
      wanUpDelta = computeCounterDelta(prev.wanUp, snap.wan.uploadBytes);

      // Update global + bucket totals
      this.history.totalTrackedDownBytes += wanDownDelta;
      this.history.totalTrackedUpBytes += wanUpDelta;
      dayBucket.down += wanDownDelta;
      dayBucket.up += wanUpDelta;
      hourBucket.down += wanDownDelta;
      hourBucket.up += wanUpDelta;

      // Per-SSID deltas + sole-device exact attribution
      for (const s of snap.ssids) {
        const ps = prev.ssids?.[s.portId];
        if (!ps) continue;
        const dDown = computeCounterDelta(ps.down, s.downloadBytes);
        const dUp = computeCounterDelta(ps.up, s.uploadBytes);
        ssidRates[s.portId] = { downBps: dDown / dtSec, upBps: dUp / dtSec };

        if (!dayBucket.byNetwork[s.portId]) dayBucket.byNetwork[s.portId] = { name: s.name, down: 0, up: 0 };
        dayBucket.byNetwork[s.portId].name = s.name;
        dayBucket.byNetwork[s.portId].down += dDown;
        dayBucket.byNetwork[s.portId].up += dUp;

        if (!hourBucket.byNetwork[s.portId]) hourBucket.byNetwork[s.portId] = { name: s.name, down: 0, up: 0 };
        hourBucket.byNetwork[s.portId].name = s.name;
        hourBucket.byNetwork[s.portId].down += dDown;
        hourBucket.byNetwork[s.portId].up += dUp;

        const prevSole = prev.soleOnlineByPort?.[s.portId];
        const currSole = soleOnlineByPort[s.portId];
        if (prevSole && currSole && prevSole === currSole) {
          this._addAttributedBytes(currSole, dDown, dUp, dayKey);
        }
      }

      // Per-LAN port deltas + sole-device exact attribution
      for (const p of snap.lanPorts) {
        const pp = prev.lans?.[p.portId];
        if (!pp) continue;
        const dDown = computeCounterDelta(pp.down, p.downloadBytes);
        const dUp = computeCounterDelta(pp.up, p.uploadBytes);
        lanRates[p.portId] = { downBps: dDown / dtSec, upBps: dUp / dtSec };

        if (dDown > 0 || dUp > 0) {
          if (!dayBucket.byNetwork[p.portId]) dayBucket.byNetwork[p.portId] = { name: p.name, down: 0, up: 0 };
          dayBucket.byNetwork[p.portId].down += dDown;
          dayBucket.byNetwork[p.portId].up += dUp;
          if (!hourBucket.byNetwork[p.portId]) hourBucket.byNetwork[p.portId] = { name: p.name, down: 0, up: 0 };
          hourBucket.byNetwork[p.portId].down += dDown;
          hourBucket.byNetwork[p.portId].up += dUp;
        }

        const prevSole = prev.soleOnlineByPort?.[p.portId];
        const currSole = soleOnlineByPort[p.portId];
        if (prevSole && currSole && prevSole === currSole) {
          this._addAttributedBytes(currSole, dDown, dUp, dayKey);
        }
      }

      const curDownBps = wanDownDelta / dtSec;
      const curUpBps = wanUpDelta / dtSec;
      if (curDownBps > dayBucket.peakDownBps) dayBucket.peakDownBps = curDownBps;
      if (curUpBps > dayBucket.peakUpBps) dayBucket.peakUpBps = curUpBps;

      this.lastRates = {
        wanDownBps: curDownBps,
        wanUpBps: curUpBps,
        ssidRates,
        lanRates,
      };
      this.liveSeries.push({
        at: now,
        downBps: this.lastRates.wanDownBps,
        upBps: this.lastRates.wanUpBps,
        onlineCount,
      });
      if (this.liveSeries.length > 90) this.liveSeries.shift();
    } else if (!prev) {
      // Push baseline point
      this.liveSeries.push({ at: now, downBps: 0, upBps: 0, onlineCount });
    }

    // Track per-device seen times & connection events
    const currentOnlineSet = new Set();
    for (const d of snap.devices) {
      if (!this.history.deviceStats[d.mac]) {
        this.history.deviceStats[d.mac] = {
          firstSeen: d.online ? now : null,
          lastSeen: d.online ? now : null,
          onlineSecondsTotal: 0,
          onlineSecondsToday: 0,
          todayKey: dayKey,
          attributedDown: 0,
          attributedUp: 0,
          todayDown: 0,
          todayUp: 0,
          lastNetwork: d.networkName,
        };
      }
      const st = this.history.deviceStats[d.mac];
      if (st.todayKey !== dayKey) {
        st.todayKey = dayKey;
        st.onlineSecondsToday = 0;
        st.todayDown = 0;
        st.todayUp = 0;
      }
      if (d.online) {
        currentOnlineSet.add(d.mac);
        if (!st.firstSeen) st.firstSeen = now;
        st.lastSeen = now;
        st.lastNetwork = d.networkName;
        if (dtSec > 0 && dtSec <= 300) {
          st.onlineSecondsTotal += Math.round(dtSec);
          st.onlineSecondsToday += Math.round(dtSec);
        }
      }
    }

    // Emit friendly connect / disconnect events after baseline poll
    if (this.lastOnlineMacs !== null) {
      for (const d of onlineDevices) {
        if (!this.lastOnlineMacs.has(d.mac)) {
          const alias = this.aliases[d.mac];
          const display = alias?.name || d.hostname || d.vendor || d.mac;
          const isNew = !alias?.trusted;
          this._pushEvent(
            isNew ? 'new_connected' : 'connected',
            d,
            display,
            `${display} connected to ${d.networkName}${isNew ? ' (unlabeled / not yet trusted)' : ''}`
          );
        }
      }
      for (const mac of this.lastOnlineMacs) {
        if (!currentOnlineSet.has(mac)) {
          const dev = snap.devices.find((x) => x.mac === mac);
          const alias = this.aliases[mac];
          const display = alias?.name || dev?.hostname || dev?.vendor || mac;
          this._pushEvent('disconnected', dev || { mac, networkName: this.history.deviceStats[mac]?.lastNetwork || '' }, display, `${display} disconnected`);
        }
      }
    } else if (onlineDevices.length > 0) {
      this._pushEvent('info', null, 'Monitor', `Monitoring started — ${onlineDevices.length} device${onlineDevices.length === 1 ? '' : 's'} online right now`);
    }
    this.lastOnlineMacs = currentOnlineSet;

    // Save counter snapshot for next delta
    const ssidsSnap = {};
    for (const s of snap.ssids) {
      ssidsSnap[s.portId] = { down: s.downloadBytes, up: s.uploadBytes };
    }
    const lansSnap = {};
    for (const p of snap.lanPorts) {
      lansSnap[p.portId] = { down: p.downloadBytes, up: p.uploadBytes };
    }
    this.history.lastCounters = {
      at: now,
      wanDown: snap.wan.downloadBytes,
      wanUp: snap.wan.uploadBytes,
      ssids: ssidsSnap,
      lans: lansSnap,
      soleOnlineByPort,
    };

    this._pruneHistory();
    // Persist to disk at most every 15s (or immediately on first save)
    if (now - this.lastSaveAt >= 15_000) {
      this.flush();
    }

    return this.buildViewModel(snap);
  }

  _addAttributedBytes(mac, downBytes, upBytes, dayKey) {
    if (!this.history.deviceStats[mac]) {
      this.history.deviceStats[mac] = {
        firstSeen: Date.now(),
        lastSeen: Date.now(),
        onlineSecondsTotal: 0,
        onlineSecondsToday: 0,
        todayKey: dayKey,
        attributedDown: 0,
        attributedUp: 0,
        todayDown: 0,
        todayUp: 0,
        lastNetwork: '',
      };
    }
    const st = this.history.deviceStats[mac];
    if (st.todayKey !== dayKey) {
      st.todayKey = dayKey;
      st.onlineSecondsToday = 0;
      st.todayDown = 0;
      st.todayUp = 0;
    }
    st.attributedDown += downBytes;
    st.attributedUp += upBytes;
    st.todayDown += downBytes;
    st.todayUp += upBytes;
  }

  flush() {
    this.lastSaveAt = Date.now();
    writeJsonAtomic(this.historyFile, this.history);
  }

  buildViewModel(snap) {
    if (!snap) return null;
    const dayKey = localDayKey(snap.fetchedAt);
    const today = this.history.daily[dayKey] || { down: 0, up: 0, peakOnline: 0, byNetwork: {} };

    // Count online per port for sole-device badge
    const onlinePerPort = new Map();
    for (const d of snap.devices) {
      if (d.online) onlinePerPort.set(d.portId, (onlinePerPort.get(d.portId) || 0) + 1);
    }
    const ssidByPort = new Map(snap.ssids.map((s) => [s.portId, s]));
    const lanByPort = new Map(snap.lanPorts.map((p) => [p.portId, p]));

    const devices = snap.devices.map((d) => {
      const alias = this.aliases[d.mac] || {};
      const st = this.history.deviceStats[d.mac] || {};
      const countOnPort = d.online ? (onlinePerPort.get(d.portId) || 0) : 0;
      const isSoleDevice = d.online && countOnPort === 1;
      const portStats = d.connectionType === 'wifi'
        ? ssidByPort.get(d.portId)
        : lanByPort.get(d.portId);
      const portRates = d.connectionType === 'wifi'
        ? (this.lastRates.ssidRates[d.portId] || { downBps: 0, upBps: 0 })
        : (this.lastRates.lanRates[d.portId] || { downBps: 0, upBps: 0 });

      const displayName = alias.name || d.hostname || d.modemAlias || (d.vendor !== 'Unknown vendor' ? d.vendor : `Device ${d.mac.slice(-5)}`);
      const category = alias.category || d.detectedCategory || 'other';

      return {
        ...d,
        displayName,
        customName: alias.name || '',
        note: alias.note || '',
        category,
        trusted: Boolean(alias.trusted),
        isSoleDevice,
        sharedCountOnPort: countOnPort,
        liveDownBps: isSoleDevice ? portRates.downBps : null,
        liveUpBps: isSoleDevice ? portRates.upBps : null,
        soleSsidDownBytes: isSoleDevice && portStats ? portStats.downloadBytes : null,
        soleSsidUpBytes: isSoleDevice && portStats ? portStats.uploadBytes : null,
        trackedDownBytes: st.attributedDown || 0,
        trackedUpBytes: st.attributedUp || 0,
        trackedTodayDownBytes: st.todayKey === dayKey ? (st.todayDown || 0) : 0,
        trackedTodayUpBytes: st.todayKey === dayKey ? (st.todayUp || 0) : 0,
        onlineSecondsToday: st.todayKey === dayKey ? (st.onlineSecondsToday || 0) : 0,
        onlineSecondsTotal: st.onlineSecondsTotal || 0,
        firstSeen: st.firstSeen || null,
        lastSeen: st.lastSeen || null,
      };
    });

    // Sort: online first, then by network name, then by display name
    devices.sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      if (a.online && a.networkName !== b.networkName) return a.networkName.localeCompare(b.networkName);
      return a.displayName.localeCompare(b.displayName);
    });

    const ssids = snap.ssids.map((s) => {
      const r = this.lastRates.ssidRates[s.portId] || { downBps: 0, upBps: 0 };
      const todayNet = today.byNetwork?.[s.portId] || { down: 0, up: 0 };
      return {
        ...s,
        downBps: r.downBps,
        upBps: r.upBps,
        todayDownBytes: todayNet.down,
        todayUpBytes: todayNet.up,
      };
    });

    const lanPorts = snap.lanPorts.map((p) => {
      const r = this.lastRates.lanRates[p.portId] || { downBps: 0, upBps: 0 };
      const todayNet = today.byNetwork?.[p.portId] || { down: 0, up: 0 };
      return {
        ...p,
        downBps: r.downBps,
        upBps: r.upBps,
        todayDownBytes: todayNet.down,
        todayUpBytes: todayNet.up,
      };
    });

    // Hourly series (last 24 hours)
    const hourly = [];
    for (let i = 23; i >= 0; i--) {
      const t = snap.fetchedAt - i * 3600_000;
      const key = localHourKey(t);
      const b = this.history.hourly[key] || { down: 0, up: 0, peakOnline: 0 };
      const d = new Date(t);
      hourly.push({
        key,
        label: `${String(d.getHours()).padStart(2, '0')}:00`,
        downBytes: b.down,
        upBytes: b.up,
        peakOnline: b.peakOnline,
      });
    }

    // Daily series (last 14 days present or generated)
    const daily = [];
    for (let i = 13; i >= 0; i--) {
      const t = snap.fetchedAt - i * 86400_000;
      const key = localDayKey(t);
      const b = this.history.daily[key] || { down: 0, up: 0, peakOnline: 0, byNetwork: {} };
      daily.push({
        date: key,
        downBytes: b.down,
        upBytes: b.up,
        totalBytes: b.down + b.up,
        peakOnline: b.peakOnline,
        byNetwork: b.byNetwork || {},
      });
    }

    const onlineDevices = devices.filter((d) => d.online);
    const untrustedOnlineCount = onlineDevices.filter((d) => !d.trusted).length;
    const wifiOnlineCount = onlineDevices.filter((d) => d.connectionType === 'wifi').length;
    const lanOnlineCount = onlineDevices.filter((d) => d.connectionType === 'lan').length;

    const activeSamples = this.liveSeries.filter((p, idx) => idx > 0 || this.liveSeries.length === 1);
    const avgDownBps = activeSamples.length
      ? activeSamples.reduce((a, p) => a + p.downBps, 0) / activeSamples.length
      : 0;
    const avgUpBps = activeSamples.length
      ? activeSamples.reduce((a, p) => a + p.upBps, 0) / activeSamples.length
      : 0;
    const sessionPeakDownBps = activeSamples.length
      ? Math.max(...activeSamples.map((p) => p.downBps))
      : 0;
    const sessionPeakUpBps = activeSamples.length
      ? Math.max(...activeSamples.map((p) => p.upBps))
      : 0;

    // Identify busiest Wi-Fi network & weakest Wi-Fi signal
    const busiestSsid = [...ssids].sort((a, b) => (b.downBps + b.upBps) - (a.downBps + a.upBps) || ((b.downloadBytes + b.uploadBytes) - (a.downloadBytes + a.uploadBytes)))[0] || null;
    const wifiWithSignal = onlineDevices.filter((d) => d.connectionType === 'wifi' && d.signalRssi !== null);
    const weakestDevice = wifiWithSignal.sort((a, b) => a.signalRssi - b.signalRssi)[0] || null;
    const longestDevice = [...onlineDevices].sort((a, b) => (b.connectedSeconds || 0) - (a.connectedSeconds || 0))[0] || null;

    return {
      fetchedAt: snap.fetchedAt,
      monitoringStartedAt: this.history.startedAt,
      summary: {
        onlineCount: onlineDevices.length,
        wifiOnlineCount,
        lanOnlineCount,
        offlineKnownCount: devices.length - onlineDevices.length,
        totalKnownCount: devices.length,
        untrustedOnlineCount,
        wanDownBps: this.lastRates.wanDownBps,
        wanUpBps: this.lastRates.wanUpBps,
        avgDownBps,
        avgUpBps,
        sessionPeakDownBps,
        sessionPeakUpBps,
        todayPeakDownBps: Math.max(today.peakDownBps || 0, sessionPeakDownBps),
        todayPeakUpBps: Math.max(today.peakUpBps || 0, sessionPeakUpBps),
        todayDownBytes: today.down,
        todayUpBytes: today.up,
        todayPeakOnline: today.peakOnline,
        totalTrackedDownBytes: this.history.totalTrackedDownBytes,
        totalTrackedUpBytes: this.history.totalTrackedUpBytes,
        busiestNetwork: busiestSsid ? {
          name: busiestSsid.name,
          band: busiestSsid.band,
          onlineCount: busiestSsid.onlineCount,
          downBps: busiestSsid.downBps,
          upBps: busiestSsid.upBps,
          totalBytes: busiestSsid.downloadBytes + busiestSsid.uploadBytes,
        } : null,
        weakestDevice: weakestDevice ? {
          name: weakestDevice.displayName,
          rssi: weakestDevice.signalRssi,
          label: weakestDevice.signalLabel,
          networkName: weakestDevice.networkName,
        } : null,
        longestDevice: longestDevice ? {
          name: longestDevice.displayName,
          connectedSeconds: longestDevice.connectedSeconds,
          networkName: longestDevice.networkName,
        } : null,
      },
      modem: snap.modem,
      optical: snap.optical,
      wan: snap.wan,
      ssids,
      lanPorts,
      devices,
      liveSeries: this.liveSeries,
      hourly,
      daily,
      events: this.history.events.slice(0, 60),
    };
  }
}
