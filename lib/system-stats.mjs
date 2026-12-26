import os from 'node:os';
import { spawn } from 'node:child_process';
import { normalizeMac } from './huawei-parser.mjs';

function detectPrimaryInterface() {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    // Skip virtual switches / WSL / Hyper-V / Bluetooth unless nothing else exists
    const isVirtual = /vethernet|wsl|hyper-v|vmware|virtualbox|loopback|teredo|bluetooth|tun|tap/i.test(name);
    for (const info of list) {
      if (info.internal || info.family !== 'IPv4') continue;
      if (!info.mac || info.mac === '00:00:00:00:00:00') continue;
      const isPrivateLan = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(info.address);
      const isWifi = /wi-?fi|wlan|wireless/i.test(name);
      candidates.push({
        name,
        ip: info.address,
        mac: normalizeMac(info.mac),
        score: (isVirtual ? -100 : 0) + (isPrivateLan ? 50 : 0) + (isWifi ? 10 : 0),
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] || null;
}

function readCpuTimes() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

function localDayKey(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Lightweight zero-dependency Windows/system monitor.
 * Tracks CPU %, RAM usage, active network adapter link speed, and exact 64-bit bytes/speed for this PC.
 */
export class SystemMonitor {
  constructor() {
    this.primary = detectPrimaryInterface();
    this.prevCpu = readCpuTimes();
    this.cpuPercent = 0;

    this.adapter = {
      name: this.primary?.name || '',
      ip: this.primary?.ip || '',
      mac: this.primary?.mac || '',
      linkSpeed: '',
      downBytesSinceBoot: 0,
      upBytesSinceBoot: 0,
      downBps: 0,
      upBps: 0,
      peakDownBps: 0,
      peakUpBps: 0,
      todayDownBytes: 0,
      todayUpBytes: 0,
      todayKey: localDayKey(),
    };

    this.lastNetAt = 0;
    this.lastDownRaw = null;
    this.lastUpRaw = null;
    this.liveSeries = []; // Rolling 60 points (~2 minutes at 2s)
    this.psProc = null;
    this.cpuTimer = null;
    this.stopped = false;
  }

  start() {
    if (this.stopped) return;
    // Update CPU usage every 2s
    this.cpuTimer = setInterval(() => this._sampleCpu(), 2000);
    this.cpuTimer.unref?.();

    // Start lightweight persistent PowerShell adapter stats loop on Windows
    if (process.platform === 'win32' && this.primary?.name) {
      this._startWindowsAdapterLoop(this.primary.name);
    }
  }

  _sampleCpu() {
    const cur = readCpuTimes();
    const dTotal = cur.total - this.prevCpu.total;
    const dIdle = cur.idle - this.prevCpu.idle;
    this.prevCpu = cur;
    if (dTotal > 0) {
      const busy = Math.max(0, Math.min(100, ((dTotal - dIdle) / dTotal) * 100));
      this.cpuPercent = Math.round(busy * 10) / 10;
    }
  }

  _startWindowsAdapterLoop(adapterName) {
    // Pass adapter name safely (single-quote escaped for PowerShell)
    const safeName = adapterName.replace(/'/g, "''");
    const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$n = '${safeName}'
while ($true) {
  $st = Get-NetAdapterStatistics -Name $n
  $ad = Get-NetAdapter -Name $n
  if ($st) {
    [Console]::Out.WriteLine(("{0}|{1}|{2}|{3}" -f $st.ReceivedBytes, $st.SentBytes, $ad.LinkSpeed, $ad.Status))
    [Console]::Out.Flush()
  }
  Start-Sleep -Seconds 2
}
`;
    try {
      this.psProc = spawn('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy', 'Bypass',
        '-Command', psScript,
      ], {
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });

      let buf = '';
      this.psProc.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line) this._ingestAdapterLine(line);
        }
      });

      this.psProc.on('exit', () => {
        this.psProc = null;
        if (!this.stopped) {
          setTimeout(() => {
            if (!this.stopped) {
              this.primary = detectPrimaryInterface();
              if (this.primary?.name) this._startWindowsAdapterLoop(this.primary.name);
            }
          }, 5000).unref?.();
        }
      });
    } catch {
      this.psProc = null;
    }
  }

  _ingestAdapterLine(line) {
    const parts = line.split('|');
    if (parts.length < 2) return;
    const rx = Number(parts[0]);
    const tx = Number(parts[1]);
    if (!Number.isFinite(rx) || !Number.isFinite(tx)) return;

    const now = Date.now();
    const dayKey = localDayKey(now);
    if (this.adapter.todayKey !== dayKey) {
      this.adapter.todayKey = dayKey;
      this.adapter.todayDownBytes = 0;
      this.adapter.todayUpBytes = 0;
      this.adapter.peakDownBps = 0;
      this.adapter.peakUpBps = 0;
    }

    this.adapter.linkSpeed = (parts[2] || '').trim();
    this.adapter.downBytesSinceBoot = rx;
    this.adapter.upBytesSinceBoot = tx;

    if (this.lastDownRaw !== null && this.lastUpRaw !== null && this.lastNetAt > 0 && now > this.lastNetAt) {
      const dt = Math.max(0.5, (now - this.lastNetAt) / 1000);
      const dDown = rx >= this.lastDownRaw ? rx - this.lastDownRaw : 0;
      const dUp = tx >= this.lastUpRaw ? tx - this.lastUpRaw : 0;
      const downBps = dDown / dt;
      const upBps = dUp / dt;

      this.adapter.downBps = downBps;
      this.adapter.upBps = upBps;
      this.adapter.todayDownBytes += dDown;
      this.adapter.todayUpBytes += dUp;
      if (downBps > this.adapter.peakDownBps) this.adapter.peakDownBps = downBps;
      if (upBps > this.adapter.peakUpBps) this.adapter.peakUpBps = upBps;

      this.liveSeries.push({ at: now, downBps, upBps });
      if (this.liveSeries.length > 60) this.liveSeries.shift();
    }

    this.lastDownRaw = rx;
    this.lastUpRaw = tx;
    this.lastNetAt = now;
  }

  getSnapshot() {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = Math.max(0, totalMem - freeMem);
    const cpus = os.cpus();

    return {
      hostname: os.hostname(),
      platform: process.platform === 'win32' ? 'Windows' : os.platform(),
      osRelease: os.release(),
      uptimeSec: Math.floor(os.uptime()),
      cpuPercent: this.cpuPercent,
      cpuCores: cpus.length,
      cpuModel: (cpus[0]?.model || '').trim(),
      memoryTotalBytes: totalMem,
      memoryUsedBytes: usedMem,
      memoryFreeBytes: freeMem,
      memoryPercent: totalMem > 0 ? Math.round((usedMem / totalMem) * 1000) / 10 : 0,
      adapter: { ...this.adapter },
      liveSeries: this.liveSeries,
    };
  }

  stop() {
    this.stopped = true;
    if (this.cpuTimer) {
      clearInterval(this.cpuTimer);
      this.cpuTimer = null;
    }
    if (this.psProc) {
      try { this.psProc.kill(); } catch { /* ignore */ }
      this.psProc = null;
    }
  }
}
