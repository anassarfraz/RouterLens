import net from 'node:net';
import dns from 'node:dns/promises';

function tcpProbe(host, port, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const start = performance.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      const ms = Math.round(performance.now() - start);
      socket.destroy();
      resolve({ ok, ms: ok ? ms : null });
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, host);
  });
}

async function dnsProbe(hostname = 'one.one.one.one', timeoutMs = 2000) {
  const start = performance.now();
  try {
    await Promise.race([
      dns.lookup(hostname),
      new Promise((_, reject) => setTimeout(() => reject(new Error('DNS_TIMEOUT')), timeoutMs)),
    ]);
    return { ok: true, ms: Math.round(performance.now() - start) };
  } catch {
    return { ok: false, ms: null };
  }
}

export function diagnoseLatency(gatewayMs, internetMs, online) {
  if (!online) {
    if (gatewayMs === null) {
      return {
        code: 'router_unreachable',
        label: 'Modem unreachable (check Wi-Fi/cable)',
        tone: 'bad',
      };
    }
    return {
      code: 'isp_outage',
      label: 'Modem reachable, internet down (ISP/fiber issue)',
      tone: 'bad',
    };
  }
  if (gatewayMs !== null && gatewayMs >= 80) {
    return {
      code: 'wifi_lag',
      label: `High Wi-Fi/local latency (${gatewayMs} ms to modem)`,
      tone: 'warn',
    };
  }
  if (internetMs !== null && internetMs >= 140 && (gatewayMs === null || gatewayMs <= 30)) {
    return {
      code: 'isp_lag',
      label: `Local Wi-Fi fast (${gatewayMs ?? '—'} ms) — lag is outside / ISP`,
      tone: 'warn',
    };
  }
  return {
    code: 'healthy',
    label: 'Wi-Fi and internet path both look healthy',
    tone: 'good',
  };
}

/**
 * Lightweight live internet health monitor:
 * - External TCP RTT (1.1.1.1 / fallback 8.8.8.8)
 * - Local gateway/router TCP RTT (separates Wi-Fi lag from ISP lag!)
 * - DNS timing, jitter, packet loss %, and outage history log
 */
export class InternetHealthMonitor {
  constructor() {
    this.timer = null;
    this.running = false;
    this.history = []; // Last 24 probes: { at, ok, ms, gatewayMs, tone }
    this.outages = []; // Last 25 outages: { startedAt, endedAt, durationSec, ongoing }
    this.activeOutage = null;
    this.dnsMs = null;
    this.gatewayHost = '';
    this.gatewayPort = 80;
    this.lastGatewayMs = null;
    this.lastOutageAt = null;
    this.lastCheckAt = 0;
  }

  setGatewayUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      this.gatewayHost = u.hostname;
      this.gatewayPort = u.port ? parseInt(u.port, 10) : (u.protocol === 'https:' ? 443 : 80);
    } catch {
      this.gatewayHost = '';
    }
  }

  start() {
    if (this.timer) return;
    this.probeOnce();
    this.timer = setInterval(() => this.probeOnce(), 5000);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async probeOnce() {
    if (this.running) return;
    this.running = true;
    try {
      const [extPrimary, gwRes] = await Promise.all([
        tcpProbe('1.1.1.1', 443, 2500),
        this.gatewayHost ? tcpProbe(this.gatewayHost, this.gatewayPort, 1500) : Promise.resolve({ ok: false, ms: null }),
      ]);

      let res = extPrimary;
      if (!res.ok) {
        res = await tcpProbe('8.8.8.8', 443, 2500);
      }

      this.lastGatewayMs = this.gatewayHost ? (gwRes.ok ? gwRes.ms : null) : null;

      if (this.history.length % 3 === 0 || !res.ok) {
        const d = await dnsProbe('cloudflare.com', 2000);
        this.dnsMs = d.ok ? d.ms : null;
      }

      const now = Date.now();
      this.lastCheckAt = now;
      let tone = 'bad';
      if (res.ok) {
        if (res.ms <= 60) tone = 'good';
        else if (res.ms <= 140) tone = 'warn';
        else tone = 'bad';

        if (this.activeOutage) {
          this.activeOutage.endedAt = now;
          this.activeOutage.durationSec = Math.max(1, Math.round((now - this.activeOutage.startedAt) / 1000));
          this.activeOutage.ongoing = false;
          this.activeOutage = null;
        }
      } else {
        this.lastOutageAt = now;
        if (!this.activeOutage) {
          this.activeOutage = { startedAt: now, endedAt: null, durationSec: 0, ongoing: true };
          this.outages.unshift(this.activeOutage);
          if (this.outages.length > 25) this.outages.length = 25;
        } else {
          this.activeOutage.durationSec = Math.max(1, Math.round((now - this.activeOutage.startedAt) / 1000));
        }
      }

      this.history.push({ at: now, ok: res.ok, ms: res.ms, gatewayMs: this.lastGatewayMs, tone });
      if (this.history.length > 24) this.history.shift();
    } finally {
      this.running = false;
    }
  }

  getSnapshot() {
    const recent = this.history;
    if (recent.length === 0) {
      return {
        online: true,
        statusLabel: 'Checking…',
        tone: 'neutral',
        pingMs: null,
        gatewayMs: null,
        avgPingMs: null,
        jitterMs: null,
        dnsMs: null,
        lossPercent: 0,
        diagnosis: { code: 'checking', label: 'Checking modem & internet latency…', tone: 'neutral' },
        outages: [],
        lastCheckAt: 0,
        lastOutageAt: null,
        checks: [],
      };
    }

    const latest = recent[recent.length - 1];
    const okSamples = recent.filter((x) => x.ok && typeof x.ms === 'number');
    const lossPercent = Math.round(((recent.length - okSamples.length) / recent.length) * 100);
    const avgPingMs = okSamples.length
      ? Math.round(okSamples.reduce((a, x) => a + x.ms, 0) / okSamples.length)
      : null;

    let jitterMs = null;
    if (okSamples.length >= 2) {
      let diffs = 0;
      for (let i = 1; i < okSamples.length; i++) {
        diffs += Math.abs(okSamples[i].ms - okSamples[i - 1].ms);
      }
      jitterMs = Math.round(diffs / (okSamples.length - 1));
    }

    let statusLabel = 'Great';
    let tone = 'good';
    if (!latest.ok) {
      statusLabel = 'No Internet';
      tone = 'bad';
    } else if (lossPercent >= 15 || (latest.ms !== null && latest.ms >= 180)) {
      statusLabel = 'Very Slow / Laggy';
      tone = 'bad';
    } else if (lossPercent >= 5 || (latest.ms !== null && latest.ms >= 90) || (jitterMs !== null && jitterMs >= 40)) {
      statusLabel = 'Slightly Slow';
      tone = 'warn';
    } else if (latest.ms !== null && latest.ms <= 45) {
      statusLabel = 'Great';
      tone = 'good';
    } else {
      statusLabel = 'Good';
      tone = 'good';
    }

    const diagnosis = diagnoseLatency(latest.gatewayMs ?? this.lastGatewayMs, latest.ms, latest.ok);

    return {
      online: latest.ok,
      statusLabel,
      tone,
      pingMs: latest.ms,
      gatewayMs: latest.gatewayMs ?? this.lastGatewayMs,
      avgPingMs,
      jitterMs,
      dnsMs: this.dnsMs,
      lossPercent,
      diagnosis,
      outages: this.outages.map((o) => ({ ...o })),
      lastCheckAt: this.lastCheckAt,
      lastOutageAt: this.lastOutageAt,
      checks: recent,
    };
  }
}
