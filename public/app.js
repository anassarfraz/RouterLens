(() => {
  'use strict';

  const state = {
    config: null,
    adapters: [],
    system: null,
    health: null,
    analysis: null,
    data: null,
    error: '',
    polling: false,
    filter: 'online', // 'online' | 'untrusted' | 'all' | 'ssid:SSID1' etc.
    rankMode: 'live', // 'live' | 'total'
    search: '',
    sort: 'network',
    activeTab: 'hourly',
    autoOpenedSetup: false,
    uiTimer: null,
    alertsEnabled: localStorage.getItem('rl_alerts') === '1',
    prevOnline: null,
    prevUntrustedMacs: null,
    lastLagAlertAt: 0,
  };

  // Safe HTML escaping for all router-supplied text
  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${Math.round(n)} B`;
    if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
    if (n < 1024 ** 4) return `${(n / 1024 ** 3).toFixed(2)} GB`;
    return `${(n / 1024 ** 4).toFixed(2)} TB`;
  }

  function formatRateMbps(bytesPerSec) {
    const bps = (Number(bytesPerSec) || 0) * 8;
    if (bps <= 500) return '0 Kbps';
    if (bps < 1_000_000) return `${(bps / 1000).toFixed(0)} Kbps`;
    return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  }

  function formatRateKBs(bytesPerSec) {
    const kbs = (Number(bytesPerSec) || 0) / 1024;
    if (kbs < 0.1) return '0 KB/s';
    if (kbs < 1024) return `${kbs.toFixed(kbs < 10 ? 1 : 0)} KB/s`;
    return `${(kbs / 1024).toFixed(2)} MB/s`;
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    if (s < 60) return `${s}s`;
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  }

  function formatTimeAgo(ts) {
    if (!ts) return 'never';
    const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (sec < 5) return 'just now';
    if (sec < 60) return `${sec}s ago`;
    if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
    return `${Math.floor(sec / 3600)}h ago`;
  }

  function formatClock(ts) {
    if (!ts) return '—';
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function formatDateTime(ts) {
    if (!ts) return '—';
    return new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function renderAlertsButton() {
    const btn = document.getElementById('alertsBtn');
    const txt = document.getElementById('alertsBtnText');
    if (!btn || !txt) return;
    btn.classList.toggle('btn-alerts-on', state.alertsEnabled);
    txt.textContent = state.alertsEnabled ? 'Alerts On' : 'Alerts Off';
  }

  function sendAlert(title, body) {
    if (!state.alertsEnabled) return;
    showToast(`${title}: ${body}`);
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(title, { body });
      } catch {
        // Ignore notification errors in restricted contexts
      }
    }
  }

  function checkLiveAlerts(d, health) {
    if (!d) return;
    const now = Date.now();
    // 1. Internet drop / recovery
    if (health && state.prevOnline !== null) {
      if (state.prevOnline && !health.online) {
        sendAlert('RouterLens — Internet Down', health.diagnosis?.label || 'External probes failed.');
      } else if (!state.prevOnline && health.online) {
        sendAlert('RouterLens — Internet Back', `Connection restored (${health.pingMs ?? '—'} ms ping).`);
      }
    }
    if (health) state.prevOnline = Boolean(health.online);

    // 2. New untrusted device connected
    const curUntrusted = new Set(d.devices.filter((x) => x.online && !x.trusted).map((x) => x.mac));
    if (state.prevUntrustedMacs !== null) {
      for (const mac of curUntrusted) {
        if (!state.prevUntrustedMacs.has(mac)) {
          const dev = d.devices.find((x) => x.mac === mac);
          if (dev) {
            sendAlert('New Device Joined Wi-Fi', `${dev.displayName} connected to ${dev.networkName}`);
          }
        }
      }
    }
    state.prevUntrustedMacs = curUntrusted;

    // 3. Sustained high lag alert (at most once every 3 minutes)
    if (
      health?.online &&
      ((health.pingMs ?? 0) >= 220 || (health.lossPercent ?? 0) >= 15) &&
      now - state.lastLagAlertAt > 180_000
    ) {
      state.lastLagAlertAt = now;
      sendAlert('High Internet Lag', `Ping ${health.pingMs} ms · ${health.lossPercent}% loss`);
    }
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => { el.hidden = true; }, 2200);
  }

  function deviceIconSvg(category) {
    switch (category) {
      case 'phone':
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>';
      case 'computer':
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>';
      case 'tablet':
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>';
      case 'tv':
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="7" y1="21" x2="17" y2="21"/></svg>';
      case 'iot':
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg>';
      case 'console':
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="12" x2="10" y2="12"/><line x1="8" y1="10" x2="8" y2="14"/><circle cx="15" cy="13" r="1"/><circle cx="17" cy="11" r="1"/><rect x="2" y="6" width="20" height="12" rx="5"/></svg>';
      case 'printer':
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>';
      default:
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v4l2 2"/></svg>';
    }
  }

  // Theme handling
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('hw_theme', theme);
    const icon = document.getElementById('themeIcon');
    if (theme === 'dark') {
      icon.innerHTML = '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>';
    } else {
      icon.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z"/>';
    }
  }

  function renderStatus() {
    const pill = document.getElementById('statusPill');
    const txt = document.getElementById('statusText');
    pill.className = 'status-pill';
    if (!state.config?.configured) {
      txt.textContent = 'Setup needed';
      return;
    }
    if (state.polling) {
      pill.classList.add('busy');
      txt.textContent = 'Checking modem…';
      return;
    }
    if (state.error) {
      pill.classList.add('error');
      txt.textContent = 'Connection issue';
      return;
    }
    if (state.data) {
      pill.classList.add('live');
      txt.textContent = `Live · ${formatTimeAgo(state.data.fetchedAt)}`;
      return;
    }
    txt.textContent = 'Connecting…';
  }

  function renderAlertBanner() {
    const banner = document.getElementById('alertBanner');
    if (state.error) {
      banner.className = 'alert-banner bad';
      banner.innerHTML = `<span><strong>Modem issue:</strong> ${esc(state.error)}</span><button class="btn btn-secondary" type="button" id="bannerFixBtn">Open Settings</button>`;
      banner.hidden = false;
      document.getElementById('bannerFixBtn')?.addEventListener('click', openSettingsModal);
      return;
    }
    const untrusted = state.data?.summary?.untrustedOnlineCount || 0;
    if (untrusted > 0) {
      banner.className = 'alert-banner warn';
      banner.innerHTML = `<span><strong>${untrusted} device${untrusted === 1 ? '' : 's'} not yet marked as Trusted</strong> ${untrusted === 1 ? 'is' : 'are'} currently using your Wi-Fi. Review and label your own devices to spot strangers quickly.</span><button class="btn btn-secondary" type="button" id="bannerReviewBtn">Show them</button>`;
      banner.hidden = false;
      document.getElementById('bannerReviewBtn')?.addEventListener('click', () => {
        state.filter = 'untrusted';
        renderFilterBar();
        renderDevices();
        document.querySelector('.devices-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return;
    }
    banner.hidden = true;
  }

  function renderLiveSummary(d, sys) {
    const card = document.getElementById('liveSummaryCard');
    if (!d) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    const s = d.summary;
    const devWord = s.onlineCount === 1 ? 'device is' : 'devices are';
    document.getElementById('summaryMainText').innerHTML =
      `Right now <strong>${s.onlineCount} ${devWord} connected</strong> (${s.wifiOnlineCount} Wi-Fi · ${s.lanOnlineCount} Cable) using ` +
      `<strong>${esc(formatRateMbps(s.wanDownBps))} download</strong> (${esc(formatRateKBs(s.wanDownBps))}) and ` +
      `<strong>${esc(formatRateMbps(s.wanUpBps))} upload</strong> (${esc(formatRateKBs(s.wanUpBps))}).`;

    const parts = [];
    if (s.busiestNetwork) {
      parts.push(`Busiest Wi-Fi: <strong>${esc(s.busiestNetwork.name)}</strong> (${s.busiestNetwork.onlineCount} online · ↓ ${esc(formatRateMbps(s.busiestNetwork.downBps))})`);
    }
    parts.push(`Peak today: <strong>↓ ${esc(formatRateMbps(s.todayPeakDownBps || 0))}</strong>`);
    parts.push(`Today tracked: <strong>${esc(formatBytes((s.todayDownBytes || 0) + (s.todayUpBytes || 0)))}</strong>`);
    if (sys?.adapter) {
      parts.push(`This PC (${esc(sys.hostname)}): <strong>↓ ${esc(formatRateMbps(sys.adapter.downBps))}</strong> · CPU <strong>${sys.cpuPercent}%</strong> · RAM <strong>${sys.memoryPercent}%</strong>`);
    }
    document.getElementById('summarySubText').innerHTML = parts.join(' &nbsp;·&nbsp; ');
  }

  function renderSystemPanel(sys, d) {
    if (!sys) return;
    const ad = sys.adapter || {};
    const linkPart = ad.linkSpeed ? ` · Link ${ad.linkSpeed}` : '';
    const ipPart = ad.ip ? ` · ${ad.ip}` : '';
    document.getElementById('systemMeta').textContent =
      `${sys.hostname} (${sys.platform}) · Adapter: ${ad.name || 'Not detected'}${linkPart}${ipPart} · PC Uptime ${formatDuration(sys.uptimeSec)}`;

    document.getElementById('sysDownMbps').textContent = formatRateMbps(ad.downBps);
    document.getElementById('sysDownSub').textContent =
      `${formatRateKBs(ad.downBps)} · Peak: ${formatRateMbps(ad.peakDownBps)}`;

    document.getElementById('sysUpMbps').textContent = formatRateMbps(ad.upBps);
    document.getElementById('sysUpSub').textContent =
      `${formatRateKBs(ad.upBps)} · Peak: ${formatRateMbps(ad.peakUpBps)}`;

    const pcBootTotal = (ad.downBytesSinceBoot || 0) + (ad.upBytesSinceBoot || 0);
    const pcTodayTotal = (ad.todayDownBytes || 0) + (ad.todayUpBytes || 0);
    document.getElementById('sysTotalData').textContent = pcBootTotal > 0 ? formatBytes(pcBootTotal) : 'Measuring…';
    document.getElementById('sysTotalSub').textContent = pcBootTotal > 0
      ? `↓ ${formatBytes(ad.downBytesSinceBoot)} · ↑ ${formatBytes(ad.upBytesSinceBoot)} · Tracked: ${formatBytes(pcTodayTotal)}`
      : 'Waiting for first Windows adapter reading…';

    document.getElementById('sysCpuVal').textContent = `${sys.cpuPercent}%`;
    document.getElementById('sysCpuCores').textContent = `${sys.cpuCores} cores`;
    document.getElementById('sysCpuBar').style.width = `${Math.min(100, sys.cpuPercent)}%`;

    document.getElementById('sysRamVal').textContent = `${sys.memoryPercent}%`;
    document.getElementById('sysRamDetail').textContent =
      `${(sys.memoryUsedBytes / (1024 ** 3)).toFixed(1)} / ${(sys.memoryTotalBytes / (1024 ** 3)).toFixed(1)} GB`;
    document.getElementById('sysRamBar').style.width = `${Math.min(100, sys.memoryPercent)}%`;

    const sharePill = document.getElementById('sysSharePill');
    const homeSpeed = (d?.summary?.wanDownBps || 0) + (d?.summary?.wanUpBps || 0);
    const pcSpeed = (ad.downBps || 0) + (ad.upBps || 0);
    if (d && homeSpeed > 1500 && pcSpeed >= 0) {
      const share = Math.min(100, Math.round((pcSpeed / homeSpeed) * 100));
      sharePill.textContent = `This PC: ~${share}% of home speed`;
      sharePill.hidden = false;
    } else {
      sharePill.hidden = true;
    }

    // Mini sparkline for this PC's live speed
    const sparkBox = document.getElementById('sysSpeedChart');
    const pts = sys.liveSeries || [];
    if (pts.length < 2) {
      sparkBox.innerHTML = '<span class="usage-sub">Collecting live speed curve…</span>';
      return;
    }
    const W = 600;
    const H = 44;
    const maxBps = Math.max(20_000, ...pts.map((p) => Math.max(p.downBps, p.upBps))) * 1.15;
    const x = (i) => (i / Math.max(1, pts.length - 1)) * W;
    const y = (v) => H - 3 - (v / maxBps) * (H - 6);
    const downPoly = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.downBps).toFixed(1)}`).join(' ');
    const upPoly = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.upBps).toFixed(1)}`).join(' ');
    const downArea = `M 0,${H} L ${pts.map((p, i) => `${x(i).toFixed(1)},${y(p.downBps).toFixed(1)}`).join(' L ')} L ${W},${H} Z`;
    sparkBox.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <path d="${downArea}" fill="var(--down-soft)"/>
        <polyline fill="none" stroke="var(--down)" stroke-width="2" points="${downPoly}"/>
        <polyline fill="none" stroke="var(--up)" stroke-width="1.6" points="${upPoly}"/>
      </svg>`;
  }

  function renderKpis(d) {
    const s = d.summary;
    document.getElementById('modemSubtitle').textContent =
      d.modem.softwareVersion
        ? `${d.modem.model} · ${d.modem.softwareVersion} · ${d.modem.ponStatus}`
        : `${d.modem.model} · ${d.modem.ponStatus}`;

    document.getElementById('kpiOnline').textContent = String(s.onlineCount);
    const uBadge = document.getElementById('kpiUntrustedBadge');
    const trustBtn = document.getElementById('trustAllBtn');
    if (s.untrustedOnlineCount > 0) {
      uBadge.textContent = `${s.untrustedOnlineCount} new / unlabeled`;
      uBadge.hidden = false;
      if (trustBtn) trustBtn.hidden = false;
    } else {
      uBadge.hidden = true;
      if (trustBtn) trustBtn.hidden = true;
    }
    document.getElementById('kpiOnlineSub').textContent =
      `${s.wifiOnlineCount} Wi-Fi · ${s.lanOnlineCount} Cable · Peak today: ${s.todayPeakOnline || s.onlineCount} · ${s.offlineKnownCount} offline`;

    const netCounts = (d.ssids || [])
      .filter((n) => n.onlineCount > 0)
      .map((n) => `${n.name}: ${n.onlineCount}`)
      .join(' · ');
    document.getElementById('kpiOnlineByNet').textContent = netCounts || 'No active Wi-Fi clients';

    document.getElementById('kpiDownSpeed').textContent = formatRateMbps(s.wanDownBps);
    document.getElementById('kpiDownKbs').textContent = `(${formatRateKBs(s.wanDownBps)})`;
    document.getElementById('kpiUpSpeed').textContent = formatRateMbps(s.wanUpBps);
    document.getElementById('kpiUpKbs').textContent = `(${formatRateKBs(s.wanUpBps)})`;
    document.getElementById('kpiSpeedSub').textContent =
      `Avg: ↓ ${formatRateMbps(s.avgDownBps || 0)} · Peak today: ↓ ${formatRateMbps(s.todayPeakDownBps || 0)} / ↑ ${formatRateMbps(s.todayPeakUpBps || 0)}`;

    const bootTotal = (d.wan.downloadBytes || 0) + (d.wan.uploadBytes || 0);
    const todayTotal = (s.todayDownBytes || 0) + (s.todayUpBytes || 0);
    document.getElementById('kpiTotalSinceBoot').textContent = formatBytes(bootTotal);
    document.getElementById('kpiUsageSub').textContent =
      `Today tracked: ${formatBytes(todayTotal)} · ↓ ${formatBytes(d.wan.downloadBytes)} / ↑ ${formatBytes(d.wan.uploadBytes)}`;

    document.getElementById('kpiHealth').textContent = state.health?.statusLabel || (d.wan.connected ? 'Connected' : d.wan.status);
    const fBadge = document.getElementById('kpiFiberBadge');
    const hTone = state.health?.tone || d.optical.healthTone;
    fBadge.textContent = state.health?.pingMs != null ? `${state.health.pingMs} ms ping` : d.optical.healthLabel;
    fBadge.className = `health-pill ${hTone === 'neutral' ? '' : hTone}`;

    const dotsBox = document.getElementById('probeDots');
    const checks = state.health?.checks || [];
    dotsBox.innerHTML = checks.map((c) => {
      const tip = c.ok ? `${formatClock(c.at)} — ${c.ms} ms` : `${formatClock(c.at)} — Failed / Timeout`;
      return `<span class="probe-dot ${esc(c.tone)}" title="${esc(tip)}"></span>`;
    }).join('');

    const hParts = [];
    if (state.health?.gatewayMs != null) {
      hParts.push(`Router ${state.health.gatewayMs} ms`);
    }
    if (state.health?.pingMs != null) {
      hParts.push(`Avg ${state.health.avgPingMs} ms · Loss ${state.health.lossPercent}%`);
      if (state.health.dnsMs != null) hParts.push(`DNS ${state.health.dnsMs} ms`);
    }
    if (d.optical?.rxPowerDbm != null) {
      hParts.push(`Fiber ${d.optical.rxPowerDbm} dBm`);
    }
    document.getElementById('kpiHealthSub').textContent = hParts.join(' · ') || d.modem.ponStatus;

    const diagEl = document.getElementById('kpiDiagnosis');
    if (diagEl && state.health?.diagnosis?.label) {
      diagEl.textContent = state.health.diagnosis.label;
      diagEl.className = `kpi-sub kpi-diagnosis ${state.health.diagnosis.tone || ''}`;
    }

    document.getElementById('monitoringSince').textContent =
      `Monitoring started: ${formatDateTime(d.monitoringStartedAt)}`;
  }

  function renderHogCard(analysis) {
    const card = document.getElementById('hogCard');
    if (!analysis) {
      card.hidden = true;
      return;
    }
    card.hidden = false;

    const pill = document.getElementById('verdictPill');
    pill.className = `verdict-pill ${analysis.verdictTone || 'good'}`;
    pill.textContent = analysis.verdictTone === 'bad'
      ? 'Slowdown detected'
      : (analysis.verdictTone === 'warn' ? 'Heads up' : 'Smooth');

    const findingsBox = document.getElementById('findingsList');
    findingsBox.innerHTML = (analysis.findings || []).map((f) => `
      <div class="finding-card ${esc(f.severity)}">
        <div class="finding-title">${esc(f.title)}</div>
        <div class="finding-detail">${esc(f.detail)}</div>
        ${f.tip ? `<div class="finding-tip">Tip: ${esc(f.tip)}</div>` : ''}
      </div>`).join('');

    const rankBox = document.getElementById('usageRankingList');
    const isLive = state.rankMode === 'live';
    const items = (isLive ? analysis.liveRanking : analysis.totalRanking) || [];
    if (items.length === 0) {
      rankBox.innerHTML = '<div class="usage-sub">Collecting live consumer shares…</div>';
      return;
    }

    rankBox.innerHTML = items.map((item) => {
      const rightText = isLive
        ? `${formatRateMbps(item.downBps)} ↓ · ${formatRateMbps(item.upBps)} ↑ (${item.sharePct}%)`
        : `${formatBytes(item.totalBytes)} (${item.sharePct}%)`;
      return `
        <div class="rank-row ${esc(item.tier)}">
          <div class="rank-head">
            <div>
              <span class="rank-title">${esc(item.label)}</span>
              <span class="tier-pill ${esc(item.tier)}">${esc(item.tierLabel)}</span>
              <div class="rank-sub">${esc(item.sublabel)}</div>
            </div>
            <div class="rank-right">${esc(rightText)}</div>
          </div>
          <div class="rank-bar-track">
            <div class="rank-bar-fill ${esc(item.tier)}" style="width:${Math.max(item.sharePct, item.sharePct > 0 ? 3 : 0)}%"></div>
          </div>
        </div>`;
    }).join('');
  }

  function renderDeviceInsights(d) {
    const strip = document.getElementById('deviceInsights');
    const s = d.summary;
    const tiles = [];
    if (s.busiestNetwork) {
      tiles.push(`<div class="insight-tile"><strong>Busiest Wi-Fi:</strong> ${esc(s.busiestNetwork.name)} (${s.busiestNetwork.onlineCount} online · ↓ ${esc(formatRateMbps(s.busiestNetwork.downBps))} live)</div>`);
    }
    if (s.weakestDevice) {
      tiles.push(`<div class="insight-tile"><strong>Weakest Signal:</strong> ${esc(s.weakestDevice.name)} (${s.weakestDevice.rssi} dBm · ${esc(s.weakestDevice.label)})</div>`);
    }
    if (s.longestDevice) {
      tiles.push(`<div class="insight-tile"><strong>Connected Longest:</strong> ${esc(s.longestDevice.name)} (${esc(formatDuration(s.longestDevice.connectedSeconds))} on ${esc(s.longestDevice.networkName)})</div>`);
    }
    strip.innerHTML = tiles.join('');
  }

  function renderLiveSpeedChart(series) {
    const box = document.getElementById('liveSpeedChart');
    if (!series || series.length < 2) {
      box.innerHTML = '<div class="chart-empty">Collecting the first live speed points… check back in a few seconds.</div>';
      return;
    }

    const W = 680;
    const H = 215;
    const pad = { top: 18, right: 16, bottom: 26, left: 56 };
    const iw = W - pad.left - pad.right;
    const ih = H - pad.top - pad.bottom;

    const maxMbps = Math.max(
      0.5,
      ...series.map((p) => Math.max(p.downBps, p.upBps) * 8 / 1_000_000)
    ) * 1.15;

    const x = (i) => pad.left + (i / Math.max(1, series.length - 1)) * iw;
    const y = (bps) => pad.top + ih - ((bps * 8 / 1_000_000) / maxMbps) * ih;

    const downPts = series.map((p, i) => `${x(i).toFixed(1)},${y(p.downBps).toFixed(1)}`).join(' ');
    const upPts = series.map((p, i) => `${x(i).toFixed(1)},${y(p.upBps).toFixed(1)}`).join(' ');

    const downArea = `M ${pad.left},${pad.top + ih} L ${series.map((p, i) => `${x(i).toFixed(1)},${y(p.downBps).toFixed(1)}`).join(' L ')} L ${x(series.length - 1).toFixed(1)},${pad.top + ih} Z`;
    const upArea = `M ${pad.left},${pad.top + ih} L ${series.map((p, i) => `${x(i).toFixed(1)},${y(p.upBps).toFixed(1)}`).join(' L ')} L ${x(series.length - 1).toFixed(1)},${pad.top + ih} Z`;

    let grid = '';
    for (let g = 0; g <= 3; g++) {
      const val = (maxMbps * g) / 3;
      const gy = pad.top + ih - (g / 3) * ih;
      const label = val >= 1 ? `${val.toFixed(1)}M` : `${Math.round(val * 1000)}K`;
      grid += `<line x1="${pad.left}" y1="${gy.toFixed(1)}" x2="${W - pad.right}" y2="${gy.toFixed(1)}" stroke="var(--border-subtle)" stroke-width="1"/>`;
      grid += `<text x="${pad.left - 8}" y="${(gy + 4).toFixed(1)}" text-anchor="end" fill="var(--text-soft)" font-size="11">${label}</text>`;
    }

    const spanMs = series[series.length - 1].at - series[0].at;
    const fmtTick = (ts) => {
      const full = formatClock(ts);
      return spanMs < 180_000 ? full : full.slice(0, 5);
    };
    const firstTime = fmtTick(series[0].at);
    const midTime = fmtTick(series[Math.floor(series.length / 2)].at);
    const lastTime = fmtTick(series[series.length - 1].at);

    box.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Live internet download and upload speed chart">
        ${grid}
        <path d="${downArea}" fill="var(--down-soft)"/>
        <path d="${upArea}" fill="var(--up-soft)"/>
        <polyline fill="none" stroke="var(--down)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" points="${downPts}"/>
        <polyline fill="none" stroke="var(--up)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${upPts}"/>
        <text x="${pad.left}" y="${H - 6}" text-anchor="start" fill="var(--text-soft)" font-size="11">${firstTime}</text>
        <text x="${pad.left + iw / 2}" y="${H - 6}" text-anchor="middle" fill="var(--text-soft)" font-size="11">${midTime}</text>
        <text x="${W - pad.right}" y="${H - 6}" text-anchor="end" fill="var(--text-soft)" font-size="11">${lastTime}</text>
      </svg>`;
  }

  function renderNetworkBreakdown(d) {
    const container = document.getElementById('networkBreakdown');
    const items = d.ssids.map((s) => ({
      id: s.portId,
      name: s.name,
      band: s.band,
      enabled: s.enabled,
      onlineCount: s.onlineCount,
      downBytes: s.downloadBytes,
      upBytes: s.uploadBytes,
      downBps: s.downBps,
      upBps: s.upBps,
      todayBytes: (s.todayDownBytes || 0) + (s.todayUpBytes || 0),
    }));

    // Add wired LAN summary if any cable traffic or devices exist
    const lanOnline = d.lanPorts.reduce((a, p) => a + (p.onlineCount || 0), 0);
    const lanDown = d.lanPorts.reduce((a, p) => a + (p.downloadBytes || 0), 0);
    const lanUp = d.lanPorts.reduce((a, p) => a + (p.uploadBytes || 0), 0);
    const lanDownBps = d.lanPorts.reduce((a, p) => a + (p.downBps || 0), 0);
    const lanUpBps = d.lanPorts.reduce((a, p) => a + (p.upBps || 0), 0);
    if (lanOnline > 0 || lanDown + lanUp > 0) {
      items.push({
        id: 'LAN',
        name: 'Wired LAN Ports',
        band: 'Cable',
        enabled: true,
        onlineCount: lanOnline,
        downBytes: lanDown,
        upBytes: lanUp,
        downBps: lanDownBps,
        upBps: lanUpBps,
        todayBytes: d.lanPorts.reduce((a, p) => a + (p.todayDownBytes || 0) + (p.todayUpBytes || 0), 0),
      });
    }

    const maxTotal = Math.max(1, ...items.map((x) => x.downBytes + x.upBytes));
    const sumTotal = items.reduce((a, x) => a + x.downBytes + x.upBytes, 0) || 1;

    container.innerHTML = items.map((n) => {
      const total = n.downBytes + n.upBytes;
      const pctOfMax = (total / maxTotal) * 100;
      const downW = total > 0 ? (n.downBytes / maxTotal) * 100 : 0;
      const upW = total > 0 ? (n.upBytes / maxTotal) * 100 : 0;
      const sharePct = Math.round((total / sumTotal) * 100);
      const nt = state.analysis?.networkTiers?.[n.id];
      const tierCls = nt ? `tier-${nt.liveTier}` : '';
      const tierBadge = nt ? `<span class="tier-pill ${esc(nt.liveTier)}">${esc(nt.liveLabel)}</span>` : '';
      return `
        <div class="net-row ${tierCls}">
          <div class="net-top">
            <div class="net-name-group">
              <span class="net-name">${esc(n.name)}</span>
              <span class="net-band">${esc(n.band)}</span>
              ${tierBadge}
              ${!n.enabled ? '<span class="tag tag-offline">Off</span>' : ''}
            </div>
            <span class="net-devices-pill ${n.onlineCount === 0 ? 'zero' : ''}">${n.onlineCount} online</span>
          </div>
          <div class="net-bar-track" title="${sharePct}% of total Wi-Fi/LAN traffic">
            <div class="net-bar-down" style="width:${downW.toFixed(1)}%"></div>
            <div class="net-bar-up" style="width:${upW.toFixed(1)}%"></div>
          </div>
          <div class="net-meta">
            <span><strong>${formatBytes(total)}</strong> (${sharePct}%) · ↓ ${formatBytes(n.downBytes)} · ↑ ${formatBytes(n.upBytes)}</span>
            <span>Live: <strong>↓ ${formatRateMbps(n.downBps)}</strong> (${formatRateKBs(n.downBps)}) · ↑ ${formatRateMbps(n.upBps)}</span>
          </div>
        </div>`;
    }).join('');
  }

  function renderFilterBar() {
    const bar = document.getElementById('filterBar');
    if (!state.data) return;
    const s = state.data.summary;
    const chips = [
      { id: 'online', label: `Online (${s.onlineCount})` },
      { id: 'untrusted', label: `Not Trusted (${s.untrustedOnlineCount})` },
    ];
    for (const net of state.data.ssids) {
      if (net.onlineCount > 0 || state.filter === `ssid:${net.portId}`) {
        chips.push({ id: `ssid:${net.portId}`, label: `${net.name} (${net.onlineCount})` });
      }
    }
    chips.push({ id: 'all', label: `All Remembered (${s.totalKnownCount})` });

    bar.innerHTML = chips.map((c) => `
      <button type="button" class="chip ${state.filter === c.id ? 'active' : ''}" data-filter="${esc(c.id)}">${esc(c.label)}</button>
    `).join('');

    bar.querySelectorAll('.chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filter = btn.dataset.filter;
        renderFilterBar();
        renderDevices();
      });
    });
  }

  function filteredDevices() {
    const list = state.data?.devices || [];
    const q = state.search.trim().toLowerCase();

    const filtered = list.filter((d) => {
      if (state.filter === 'online' && !d.online) return false;
      if (state.filter === 'untrusted' && (!d.online || d.trusted)) return false;
      if (state.filter.startsWith('ssid:')) {
        const pid = state.filter.slice(5);
        if (!d.online || d.portId !== pid) return false;
      }
      if (q) {
        const hay = `${d.displayName} ${d.hostname} ${d.vendor} ${d.ip} ${d.mac} ${d.networkName} ${d.note}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      if (state.sort === 'name') return a.displayName.localeCompare(b.displayName);
      if (state.sort === 'signal') return (b.signalRssi ?? -999) - (a.signalRssi ?? -999);
      if (state.sort === 'time') return (b.connectedSeconds || 0) - (a.connectedSeconds || 0);
      if (state.sort === 'data') {
        const aScore = a.isSoleDevice ? (a.soleSsidDownBytes + a.soleSsidUpBytes) : (a.trackedDownBytes + a.trackedUpBytes);
        const bScore = b.isSoleDevice ? (b.soleSsidDownBytes + b.soleSsidUpBytes) : (b.trackedDownBytes + b.trackedUpBytes);
        return bScore - aScore;
      }
      if (a.networkName !== b.networkName) return a.networkName.localeCompare(b.networkName);
      return a.displayName.localeCompare(b.displayName);
    });

    return filtered;
  }

  function renderDevices() {
    const tbody = document.getElementById('devicesBody');
    const empty = document.getElementById('devicesEmpty');
    const list = filteredDevices();

    if (list.length === 0) {
      tbody.innerHTML = '';
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    tbody.innerHTML = list.map((d) => {
      const subParts = [];
      if (d.customName && d.hostname) subParts.push(d.hostname);
      subParts.push(d.vendor);
      if (d.note) subParts.push(`“${d.note}”`);

      let tags = '';
      if (d.isThisPc) tags += '<span class="tag tag-pc">THIS PC</span>';
      if (!d.online) tags += '<span class="tag tag-offline">Offline</span>';
      else if (d.trusted) tags += '<span class="tag tag-trusted">Trusted</span>';
      else if (!d.isThisPc) tags += '<span class="tag tag-new">New</span>';

      let usageHtml = '';
      if (d.isThisPc && (d.pcSinceBootDownBytes || 0) + (d.pcSinceBootUpBytes || 0) > 0) {
        const pcTotal = (d.pcSinceBootDownBytes || 0) + (d.pcSinceBootUpBytes || 0);
        usageHtml = `
          <span class="usage-exact" title="Measured directly from your Windows network adapter (64-bit exact counters).">Exact · This PC</span>
          <div class="usage-main">${formatBytes(pcTotal)} <span class="usage-sub">(↓ ${formatRateMbps(d.pcLiveDownBps)} / ↑ ${formatRateMbps(d.pcLiveUpBps)})</span></div>
          <div class="usage-sub">↓ ${formatBytes(d.pcSinceBootDownBytes)} · ↑ ${formatBytes(d.pcSinceBootUpBytes)} · ${formatRateKBs(d.pcLiveDownBps)} down</div>`;
      } else if (d.isSoleDevice) {
        const exactTotal = (d.soleSsidDownBytes || 0) + (d.soleSsidUpBytes || 0);
        const trackedTotal = (d.trackedDownBytes || 0) + (d.trackedUpBytes || 0);
        usageHtml = `
          <span class="usage-exact" title="Only device connected to ${esc(d.networkName)}, so this Wi-Fi's exact counter belongs to it.">Exact · Sole device</span>
          <div class="usage-main">${formatBytes(exactTotal)}</div>
          <div class="usage-sub">↓ ${formatBytes(d.soleSsidDownBytes)} · ↑ ${formatBytes(d.soleSsidUpBytes)}${trackedTotal > 0 ? ` · Live ↓ ${formatRateMbps(d.liveDownBps)}` : ''}</div>`;
      } else if (d.online) {
        const trackedTotal = (d.trackedDownBytes || 0) + (d.trackedUpBytes || 0);
        usageHtml = `
          <span class="usage-shared" title="This modem firmware counts total bytes per Wi-Fi name (SSID), not per individual device sharing the same Wi-Fi.">Shared (${d.sharedCountOnPort} on ${esc(d.networkName)})</span>
          <div class="usage-sub">${trackedTotal > 0 ? `Tracked while alone: ${formatBytes(trackedTotal)}` : 'See Wi-Fi card above for group total'}</div>`;
      } else {
        const trackedTotal = (d.trackedDownBytes || 0) + (d.trackedUpBytes || 0);
        usageHtml = `<div class="usage-sub">${trackedTotal > 0 ? `Tracked: ${formatBytes(trackedTotal)}` : '—'}</div>`;
      }

      let sigHtml = '<span class="usage-sub">—</span>';
      if (d.online && d.connectionType === 'wifi' && d.signalRssi !== null) {
        let bars = '';
        for (let b = 1; b <= 4; b++) {
          bars += `<i class="${b <= d.signalBars ? 'on' : ''}"></i>`;
        }
        sigHtml = `
          <div class="signal-wrap">
            <span class="signal-bars ${d.signalTone}" title="${d.signalRssi} dBm">${bars}</span>
            <div>
              <div><strong>${esc(d.signalLabel)}</strong> <span class="usage-sub">${d.signalRssi} dBm</span></div>
              <div class="usage-sub">${d.rxLinkMbps || 0}/${d.txLinkMbps || 0} Mbps · ${esc(d.wifiMode || 'Wi-Fi')}</div>
            </div>
          </div>`;
      } else if (d.online && d.connectionType === 'lan') {
        sigHtml = '<span class="tag tag-trusted">Cable (Direct)</span>';
      }

      const dt = state.analysis?.deviceTiers?.[d.mac];
      const rowTierCls = d.online && dt ? `tier-${dt.tier}` : '';
      const colorBadge = d.online && dt && (dt.tier === 'heavy' || dt.tier === 'moderate' || dt.tier === 'light')
        ? ` <span class="tier-pill ${esc(dt.tier)}">${esc(dt.label)}</span>`
        : '';
      const shareBar = d.online && dt && (dt.tier === 'heavy' || dt.tier === 'moderate' || dt.tier === 'light')
        ? `<div class="mini-share-track" title="${dt.sharePct}% of live speed"><div class="mini-share-fill ${esc(dt.tier)}" style="width:${Math.max(dt.sharePct, dt.sharePct > 0 ? 4 : 0)}%"></div></div>`
        : '';

      return `
        <tr class="${d.online ? rowTierCls : 'is-offline'}">
          <td>
            <div class="dev-cell">
              <div class="dev-icon ${d.online ? 'online' : ''}">${deviceIconSvg(d.category)}</div>
              <div>
                <div class="dev-name-line">
                  <span class="dev-name">${esc(d.displayName)}</span>
                  ${tags}
                </div>
                <div class="dev-sub">${esc(subParts.join(' · '))}</div>
              </div>
            </div>
          </td>
          <td>
            <div class="net-pill">${esc(d.networkName)} <span class="usage-sub">${esc(d.band)}</span></div>
          </td>
          <td>${usageHtml}${colorBadge}${shareBar}</td>
          <td>${sigHtml}</td>
          <td>
            <div>${d.online ? formatDuration(d.connectedSeconds) : 'Offline'}</div>
            <div class="usage-sub">${d.onlineSecondsToday > 0 ? `Today: ${formatDuration(d.onlineSecondsToday)}` : (d.lastSeen ? `Seen ${formatTimeAgo(d.lastSeen)}` : '')}</div>
          </td>
          <td>
            <button type="button" class="mono-btn copy-btn" data-copy="${esc(d.ip)}" title="Click to copy IP">${esc(d.ip || '—')}</button>
            <span class="mono-sub">${esc(d.mac)}</span>
          </td>
          <td class="col-actions">
            <button type="button" class="btn-mini edit-dev-btn" data-mac="${esc(d.mac)}" title="Rename or mark as Trusted">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
            </button>
          </td>
        </tr>`;
    }).join('');

    tbody.querySelectorAll('.copy-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.copy;
        if (val && navigator.clipboard) {
          navigator.clipboard.writeText(val).then(() => showToast(`Copied ${val}`));
        }
      });
    });

    tbody.querySelectorAll('.edit-dev-btn').forEach((btn) => {
      btn.addEventListener('click', () => openDeviceModal(btn.dataset.mac));
    });
  }

  function renderBarChart(containerId, items, labelKey) {
    const box = document.getElementById(containerId);
    const hasData = items.some((x) => (x.downBytes + x.upBytes) > 0);
    if (!hasData) {
      box.innerHTML = '<div class="chart-empty">No traffic logged in this period yet — keep this app open while you browse.</div>';
      return;
    }

    const W = 900;
    const H = 225;
    const pad = { top: 18, right: 16, bottom: 32, left: 60 };
    const iw = W - pad.left - pad.right;
    const ih = H - pad.top - pad.bottom;

    const maxBytes = Math.max(1024 * 1024, ...items.map((x) => x.downBytes + x.upBytes)) * 1.15;
    const slotW = iw / items.length;
    const barW = Math.max(6, Math.min(28, slotW * 0.62));

    let grid = '';
    for (let g = 0; g <= 3; g++) {
      const val = (maxBytes * g) / 3;
      const gy = pad.top + ih - (g / 3) * ih;
      grid += `<line x1="${pad.left}" y1="${gy.toFixed(1)}" x2="${W - pad.right}" y2="${gy.toFixed(1)}" stroke="var(--border-subtle)" stroke-width="1"/>`;
      grid += `<text x="${pad.left - 8}" y="${(gy + 4).toFixed(1)}" text-anchor="end" fill="var(--text-soft)" font-size="11">${formatBytes(val)}</text>`;
    }

    const bars = items.map((item, i) => {
      const cx = pad.left + i * slotW + slotW / 2;
      const bx = cx - barW / 2;
      const downH = (item.downBytes / maxBytes) * ih;
      const upH = (item.upBytes / maxBytes) * ih;
      const downY = pad.top + ih - downH;
      const upY = downY - upH;
      const showLabel = items.length <= 14 || i % 3 === 0 || i === items.length - 1;
      const rawLbl = item[labelKey];
      const lbl = labelKey === 'date' ? rawLbl.slice(5) : rawLbl;
      const tip = `${rawLbl} — Down: ${formatBytes(item.downBytes)}, Up: ${formatBytes(item.upBytes)}`;
      return `
        <g>
          <title>${esc(tip)}</title>
          <rect x="${bx.toFixed(1)}" y="${downY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, downH).toFixed(1)}" fill="var(--down)" rx="2"/>
          <rect x="${bx.toFixed(1)}" y="${upY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, upH).toFixed(1)}" fill="var(--up)" rx="2"/>
          ${showLabel ? `<text x="${cx.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="var(--text-soft)" font-size="11">${esc(lbl)}</text>` : ''}
        </g>`;
    }).join('');

    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${grid}${bars}</svg>`;
  }

  function renderReports(d) {
    renderBarChart('hourlyChart', d.hourly || [], 'label');
    renderBarChart('dailyChart', d.daily || [], 'date');

    const dailyBody = document.getElementById('dailyTableBody');
    const dailyRows = [...(d.daily || [])].reverse().filter((r) => r.totalBytes > 0 || r.peakOnline > 0);
    if (dailyRows.length === 0) {
      dailyBody.innerHTML = '<tr><td colspan="6" class="table-empty">No daily totals recorded yet.</td></tr>';
    } else {
      dailyBody.innerHTML = dailyRows.map((r) => {
        const nets = Object.values(r.byNetwork || {})
          .map((n) => `${n.name}: ${formatBytes((n.down || 0) + (n.up || 0))}`)
          .join(' · ') || '—';
        return `
          <tr>
            <td><strong>${esc(r.date)}</strong></td>
            <td>${formatBytes(r.downBytes)}</td>
            <td>${formatBytes(r.upBytes)}</td>
            <td><strong>${formatBytes(r.totalBytes)}</strong></td>
            <td>${r.peakOnline}</td>
            <td class="usage-sub">${esc(nets)}</td>
          </tr>`;
      }).join('');
    }

    const outagesBox = document.getElementById('outagesBox');
    const outagesList = document.getElementById('outagesList');
    const outages = state.health?.outages || [];
    if (outagesBox && outagesList) {
      if (outages.length === 0) {
        outagesBox.hidden = true;
      } else {
        outagesBox.hidden = false;
        outagesList.innerHTML = outages.map((o) => `
          <li class="event-item">
            <div class="event-left">
              <span class="event-dot new_connected"></span>
              <span>${o.ongoing ? '<strong>Ongoing outage</strong>' : `Outage lasted <strong>${formatDuration(o.durationSec)}</strong>`}</span>
            </div>
            <span class="event-time">${formatDateTime(o.startedAt)}${o.endedAt ? ` → ${formatClock(o.endedAt)}` : ''}</span>
          </li>`).join('');
      }
    }

    const evList = document.getElementById('eventsList');
    const events = d.events || [];
    if (events.length === 0) {
      evList.innerHTML = '<li class="table-empty">No events recorded yet.</li>';
    } else {
      evList.innerHTML = events.map((ev) => `
        <li class="event-item">
          <div class="event-left">
            <span class="event-dot ${esc(ev.type)}"></span>
            <span>${esc(ev.message)}</span>
          </div>
          <span class="event-time">${formatDateTime(ev.at)}</span>
        </li>`).join('');
    }

    const tiles = [
      { label: 'Modem / Router Model', value: d.modem.model },
      { label: 'Firmware Version', value: d.modem.softwareVersion || '—' },
      { label: 'Hardware Version', value: d.modem.hardwareVersion || '—' },
      { label: 'Modem Uptime', value: formatDuration(d.modem.uptimeSec) },
      { label: 'Fiber Link', value: `${d.modem.ponMode} · ${d.modem.ponStatus}` },
      { label: 'Fiber Receive Power', value: `${d.optical.rxPowerDbm ?? '—'} dBm (${d.optical.healthLabel})` },
      { label: 'Fiber Transmit Power', value: `${d.optical.txPowerDbm ?? '—'} dBm` },
      { label: 'Modem Temperature', value: `${d.optical.temperatureC || '—'} °C` },
    ];
    document.getElementById('modemDetailsGrid').innerHTML = tiles.map((t) => `
      <div class="detail-tile">
        <div class="detail-label">${esc(t.label)}</div>
        <div class="detail-value">${esc(t.value)}</div>
      </div>`).join('');

    document.getElementById('lanPortsGrid').innerHTML = (d.lanPorts || []).map((p) => `
      <div class="lan-card">
        <div class="lan-head">
          <strong>${esc(p.name)}</strong>
          <span class="lan-state ${p.connected ? 'up' : ''}">${p.connected ? 'Plugged In' : 'Empty'}</span>
        </div>
        <div class="usage-sub">↓ ${formatBytes(p.downloadBytes)} · ↑ ${formatBytes(p.uploadBytes)}</div>
        <div class="usage-sub">${p.onlineCount} device${p.onlineCount === 1 ? '' : 's'} online</div>
      </div>`).join('');
  }

  function renderAll() {
    renderStatus();
    renderAlertsButton();
    renderAlertBanner();
    renderSystemPanel(state.system, state.data);
    renderLiveSummary(state.data, state.system);
    checkLiveAlerts(state.data, state.health);

    const empty = document.getElementById('setupEmptyState');
    const dash = document.getElementById('dashboard');

    if (!state.config?.configured) {
      empty.hidden = false;
      dash.hidden = true;
      if (!state.autoOpenedSetup) {
        state.autoOpenedSetup = true;
        openSettingsModal();
      }
      return;
    }

    if (!state.data) {
      empty.hidden = true;
      dash.hidden = true;
      return;
    }

    empty.hidden = true;
    dash.hidden = false;
    renderKpis(state.data);
    renderHogCard(state.analysis);
    renderLiveSpeedChart(state.data.liveSeries);
    renderNetworkBreakdown(state.data);
    renderDeviceInsights(state.data);
    renderFilterBar();
    renderDevices();
    renderReports(state.data);
  }

  function populateAdapterOptions() {
    const sel = document.getElementById('cfgMode');
    if (!state.adapters || state.adapters.length === 0) return;
    const prev = sel.value;
    sel.innerHTML = state.adapters
      .map((a) => `<option value="${esc(a.id)}">${esc(a.label)}</option>`)
      .join('');
    if (state.adapters.some((a) => a.id === prev)) {
      sel.value = prev;
    }
  }

  function syncSettingsModeFields() {
    const mode = document.getElementById('cfgMode').value;
    const meta = state.adapters.find((a) => a.id === mode);
    const hideAuth = meta ? !meta.needsAuth : (mode === 'universal-arp' || mode === 'demo');
    document.getElementById('cfgUrlGroup').hidden = mode === 'demo';
    document.getElementById('cfgUserGroup').hidden = hideAuth;
    document.getElementById('cfgPassGroup').hidden = hideAuth;
    const urlInput = document.getElementById('cfgUrl');
    if (meta?.defaultUrl) {
      urlInput.placeholder = meta.defaultUrl;
    }
    const hint = document.getElementById('cfgModeHint');
    if (meta?.description) {
      hint.textContent = meta.description;
    }
  }

  // Modals
  function openSettingsModal() {
    const cfg = state.config || {};
    populateAdapterOptions();
    const sel = document.getElementById('cfgMode');
    const valid = state.adapters.some((a) => a.id === cfg.modemType);
    sel.value = valid ? cfg.modemType : (state.adapters[0]?.id || 'huawei-ont');
    document.getElementById('cfgUrl').value = cfg.modemUrl || 'http://192.168.100.1';
    document.getElementById('cfgUser').value = cfg.username || '';
    document.getElementById('cfgPass').value = '';
    document.getElementById('cfgPass').placeholder = cfg.hasPassword ? 'Saved securely — leave blank to keep' : 'Enter modem password';
    document.getElementById('cfgPassHint').textContent = cfg.hasPassword
      ? 'Password is saved locally on this PC. Leave blank to keep it.'
      : 'Saved locally inside data/config.json on this PC only. Never sent back to the browser.';
    document.getElementById('cfgInterval').value = String(cfg.pollIntervalSec || 10);
    syncSettingsModeFields();
    const fb = document.getElementById('settingsFeedback');
    fb.hidden = true;
    document.getElementById('settingsModal').hidden = false;
  }

  function openGuideModal() {
    document.getElementById('guideModal').hidden = false;
  }

  function closeGuideModal() {
    document.getElementById('guideModal').hidden = true;
  }

  function closeSettingsModal() {
    document.getElementById('settingsModal').hidden = true;
  }

  function openDeviceModal(mac) {
    const dev = state.data?.devices?.find((d) => d.mac === mac);
    if (!dev) return;
    document.getElementById('devMacInput').value = dev.mac;
    document.getElementById('devNameInput').value = dev.customName || '';
    document.getElementById('devCategoryInput').value = dev.category || 'other';
    document.getElementById('devTrustedInput').checked = Boolean(dev.trusted);
    document.getElementById('devNoteInput').value = dev.note || '';
    document.getElementById('devMetaBox').innerHTML = `
      <strong>Detected name:</strong> ${esc(dev.hostname || 'None')} &nbsp;·&nbsp;
      <strong>Vendor:</strong> ${esc(dev.vendor)}<br/>
      <strong>IP:</strong> <code>${esc(dev.ip || '—')}</code> &nbsp;·&nbsp;
      <strong>MAC:</strong> <code>${esc(dev.mac)}</code>
    `;
    document.getElementById('deviceModal').hidden = false;
    document.getElementById('devNameInput').focus();
  }

  function closeDeviceModal() {
    document.getElementById('deviceModal').hidden = true;
  }

  // API Calls
  async function fetchState() {
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      const json = await res.json();
      state.config = json.config;
      if (Array.isArray(json.adapters)) state.adapters = json.adapters;
      state.polling = json.polling;
      state.error = json.error || '';
      if (json.system) state.system = json.system;
      if (json.health) state.health = json.health;
      if (json.analysis) state.analysis = json.analysis;
      if (json.state) state.data = json.state;
      renderAll();
    } catch {
      state.error = 'Local dashboard server is unreachable.';
      renderStatus();
      renderAlertBanner();
    }
  }

  async function manualRefresh() {
    const btn = document.getElementById('refreshBtn');
    btn.disabled = true;
    state.polling = true;
    renderStatus();
    try {
      const res = await fetch('/api/refresh', { method: 'POST' });
      const json = await res.json();
      state.config = json.config || state.config;
      state.error = json.ok ? '' : (json.error || 'Refresh failed');
      if (Array.isArray(json.adapters)) state.adapters = json.adapters;
      if (json.system) state.system = json.system;
      if (json.health) state.health = json.health;
      if (json.analysis) state.analysis = json.analysis;
      if (json.state) state.data = json.state;
      if (json.ok) showToast('Updated from modem');
    } catch {
      state.error = 'Could not contact local server.';
    } finally {
      state.polling = false;
      btn.disabled = false;
      renderAll();
    }
  }

  // Bind UI Events
  function bindEvents() {
    document.getElementById('themeBtn').addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme') || 'light';
      applyTheme(cur === 'dark' ? 'light' : 'dark');
    });

    document.getElementById('alertsBtn').addEventListener('click', async () => {
      if (!state.alertsEnabled) {
        state.alertsEnabled = true;
        localStorage.setItem('rl_alerts', '1');
        if ('Notification' in window && Notification.permission === 'default') {
          try { await Notification.requestPermission(); } catch { /* ignore */ }
        }
        showToast('Live alerts enabled');
      } else {
        state.alertsEnabled = false;
        localStorage.setItem('rl_alerts', '0');
        showToast('Live alerts muted');
      }
      renderAlertsButton();
    });

    document.getElementById('trustAllBtn').addEventListener('click', async () => {
      const n = state.data?.summary?.untrustedOnlineCount || 0;
      if (n === 0) return;
      if (!confirm(`Mark all ${n} currently online device${n === 1 ? '' : 's'} as Trusted?\n\nAny future unknown device that connects will then stand out with a "New" badge.`)) {
        return;
      }
      const res = await fetch('/api/devices/trust-all', { method: 'POST' });
      const json = await res.json();
      if (json.ok) {
        if (json.state) state.data = json.state;
        if (json.analysis) state.analysis = json.analysis;
        showToast(`Marked ${json.markedCount} device${json.markedCount === 1 ? '' : 's'} as Trusted`);
        renderAll();
      }
    });

    document.getElementById('copyDiagBtn').addEventListener('click', () => {
      const d = state.data;
      const lines = [
        'RouterLens Sanitized Diagnostics',
        `Mode: ${state.config?.modemType || 'unknown'}`,
        `Model: ${d?.modem?.model || 'unknown'}`,
        `Firmware: ${d?.modem?.softwareVersion || 'unknown'}`,
        `Online devices: ${d?.summary?.onlineCount ?? '—'} (Wi-Fi: ${d?.summary?.wifiOnlineCount ?? '—'}, Cable: ${d?.summary?.lanOnlineCount ?? '—'})`,
        `SSIDs found: ${d?.ssids?.length ?? '—'}`,
        `LAN ports found: ${d?.lanPorts?.length ?? '—'}`,
        `Optical RX: ${d?.optical?.rxPowerDbm != null ? `${d.optical.rxPowerDbm} dBm (${d.optical.healthLabel})` : 'N/A'}`,
        `Ping: ${state.health?.pingMs ?? '—'} ms | Gateway: ${state.health?.gatewayMs ?? '—'} ms | Loss: ${state.health?.lossPercent ?? '—'}%`,
      ];
      const text = lines.join('\n');
      if (navigator.clipboard) {
        navigator.clipboard.writeText(text).then(() => showToast('Sanitized info copied — safe for GitHub'));
      }
    });

    document.getElementById('guideBtn').addEventListener('click', openGuideModal);
    document.getElementById('closeGuideBtn').addEventListener('click', closeGuideModal);
    document.getElementById('gotItGuideBtn').addEventListener('click', closeGuideModal);
    document.getElementById('printGuideBtn').addEventListener('click', () => window.print());
    document.getElementById('refreshBtn').addEventListener('click', manualRefresh);
    document.getElementById('settingsBtn').addEventListener('click', openSettingsModal);
    document.getElementById('openSetupBtn').addEventListener('click', openSettingsModal);
    document.getElementById('closeSettingsBtn').addEventListener('click', closeSettingsModal);
    document.getElementById('cancelSettingsBtn').addEventListener('click', closeSettingsModal);
    document.getElementById('closeDeviceModalBtn').addEventListener('click', closeDeviceModal);
    document.getElementById('cancelDeviceModalBtn').addEventListener('click', closeDeviceModal);

    // Export dropdown
    const exportBtn = document.getElementById('exportBtn');
    const exportMenu = document.getElementById('exportMenu');
    exportBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      exportMenu.hidden = !exportMenu.hidden;
    });
    document.addEventListener('click', () => { exportMenu.hidden = true; });

    // Search & sort
    document.getElementById('deviceSearch').addEventListener('input', (e) => {
      state.search = e.target.value;
      renderDevices();
    });
    document.getElementById('deviceSort').addEventListener('change', (e) => {
      state.sort = e.target.value;
      renderDevices();
    });

    // Ranking mode toggle
    document.getElementById('rankLiveBtn').addEventListener('click', () => {
      state.rankMode = 'live';
      document.getElementById('rankLiveBtn').classList.add('active');
      document.getElementById('rankTotalBtn').classList.remove('active');
      renderHogCard(state.analysis);
    });
    document.getElementById('rankTotalBtn').addEventListener('click', () => {
      state.rankMode = 'total';
      document.getElementById('rankTotalBtn').classList.add('active');
      document.getElementById('rankLiveBtn').classList.remove('active');
      renderHogCard(state.analysis);
    });
    document.getElementById('cfgMode').addEventListener('change', syncSettingsModeFields);

    // Report tabs
    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const id = tab.dataset.tab;
        state.activeTab = id;
        document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${id}`));
      });
    });

    // Settings submit
    document.getElementById('settingsForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = document.getElementById('saveSettingsBtn');
      const fb = document.getElementById('settingsFeedback');
      saveBtn.disabled = true;
      saveBtn.textContent = 'Connecting…';
      fb.hidden = true;

      try {
        const res = await fetch('/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            modemType: document.getElementById('cfgMode').value,
            modemUrl: document.getElementById('cfgUrl').value.trim(),
            username: document.getElementById('cfgUser').value.trim(),
            password: document.getElementById('cfgPass').value,
            pollIntervalSec: parseInt(document.getElementById('cfgInterval').value, 10),
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          fb.className = 'form-feedback error';
          fb.textContent = json.error || 'Could not connect to the modem.';
          fb.hidden = false;
        } else {
          state.config = json.config;
          if (Array.isArray(json.adapters)) state.adapters = json.adapters;
          state.system = json.system || state.system;
          state.health = json.health || state.health;
          state.analysis = json.analysis || state.analysis;
          state.data = json.state;
          state.error = '';
          fb.className = 'form-feedback success';
          fb.textContent = 'Connected successfully!';
          fb.hidden = false;
          renderAll();
          setTimeout(closeSettingsModal, 700);
        }
      } catch {
        fb.className = 'form-feedback error';
        fb.textContent = 'Local server error while saving settings.';
        fb.hidden = false;
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Test & Connect';
      }
    });

    // Disconnect / forget login
    document.getElementById('disconnectBtn').addEventListener('click', async () => {
      await fetch('/api/disconnect', { method: 'POST' });
      state.data = null;
      state.error = '';
      closeSettingsModal();
      showToast('Saved login cleared');
      await fetchState();
    });

    // Device alias submit
    document.getElementById('deviceForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const mac = document.getElementById('devMacInput').value;
      const res = await fetch(`/api/device/${encodeURIComponent(mac)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: document.getElementById('devNameInput').value,
          category: document.getElementById('devCategoryInput').value,
          trusted: document.getElementById('devTrustedInput').checked,
          note: document.getElementById('devNoteInput').value,
        }),
      });
      const json = await res.json();
      if (json.ok) {
        if (json.state) state.data = json.state;
        closeDeviceModal();
        showToast('Device label saved');
        renderAll();
      }
    });

    // Close modals on Escape or backdrop click
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeSettingsModal();
        closeDeviceModal();
        closeGuideModal();
      }
    });
    ['settingsModal', 'deviceModal', 'guideModal'].forEach((id) => {
      document.getElementById(id).addEventListener('click', (e) => {
        if (e.target.id === id) {
          closeSettingsModal();
          closeDeviceModal();
          closeGuideModal();
        }
      });
    });
  }

  // Init
  const savedTheme = localStorage.getItem('hw_theme') ||
    (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  applyTheme(savedTheme);
  bindEvents();
  fetchState();
  state.uiTimer = setInterval(fetchState, 2000);
})();
