/**
 * Analyzes real modem + PC + internet ping data to color-code heavy consumers
 * and highlight what may be slowing down the internet for other devices.
 * Never fabricates per-device numbers on shared SSIDs — subtracts This PC's exact
 * Windows adapter counters mathematically when possible and clearly labels group totals.
 */

export function classifyUsageTier(sharePct, totalBps) {
  // idle if virtually zero live traffic
  if (totalBps < 2000 && sharePct < 8) {
    return { tier: 'light', label: 'Light / Idle' };
  }
  if (sharePct >= 50 || totalBps >= 500_000) {
    return { tier: 'heavy', label: 'Heavy' };
  }
  if (sharePct >= 18 || totalBps >= 100_000) {
    return { tier: 'moderate', label: 'Moderate' };
  }
  return { tier: 'light', label: 'Light' };
}

export function classifyTotalShareTier(sharePct) {
  if (sharePct >= 45) return { tier: 'heavy', label: 'Highest' };
  if (sharePct >= 18) return { tier: 'moderate', label: 'Moderate' };
  return { tier: 'light', label: 'Light' };
}

function fmtMbps(bps) {
  const bits = (Number(bps) || 0) * 8;
  if (bits < 500) return '0 Kbps';
  if (bits < 1_000_000) return `${Math.round(bits / 1000)} Kbps`;
  return `${(bits / 1_000_000).toFixed(2)} Mbps`;
}

export function analyzeTraffic(view, system, health) {
  if (!view) return null;

  const pcMac = (system?.adapter?.mac || '').toUpperCase();
  const pcDownBps = Number(system?.adapter?.downBps) || 0;
  const pcUpBps = Number(system?.adapter?.upBps) || 0;
  const pcDownBoot = Number(system?.adapter?.downBytesSinceBoot) || 0;
  const pcUpBoot = Number(system?.adapter?.upBytesSinceBoot) || 0;
  const pcDev = view.devices.find((d) => d.isThisPc || (pcMac && d.mac.toUpperCase() === pcMac)) || null;

  const wanDownBps = Number(view.summary?.wanDownBps) || 0;
  const wanUpBps = Number(view.summary?.wanUpBps) || 0;
  const wanTotalBps = Math.max(1, wanDownBps + wanUpBps);

  // Build live ranking entries (100% honest: sole devices + This PC + remainder of shared SSIDs)
  const liveEntries = [];
  const totalEntries = [];
  const networkTiers = {};

  const sumSsidTotalBytes = Math.max(
    1,
    (view.ssids || []).reduce((a, s) => a + (s.downloadBytes || 0) + (s.uploadBytes || 0), 0)
  );

  for (const s of view.ssids || []) {
    const netDownBps = Number(s.downBps) || 0;
    const netUpBps = Number(s.upBps) || 0;
    const netTotalBps = netDownBps + netUpBps;
    const netTotalBytes = (s.downloadBytes || 0) + (s.uploadBytes || 0);
    const liveShare = Math.min(100, Math.round((netTotalBps / wanTotalBps) * 100));
    const totalShare = Math.min(100, Math.round((netTotalBytes / sumSsidTotalBytes) * 100));
    const netLiveTier = classifyUsageTier(liveShare, netTotalBps);
    const netTotalTier = classifyTotalShareTier(totalShare);

    networkTiers[s.portId] = {
      liveTier: netLiveTier.tier,
      liveLabel: netLiveTier.label,
      liveShare,
      totalTier: netTotalTier.tier,
      totalShare,
    };

    const onThisSsid = view.devices.filter((d) => d.online && d.portId === s.portId);
    if (onThisSsid.length === 0 && netTotalBytes === 0 && netTotalBps < 500) continue;

    const pcOnThis = onThisSsid.some((d) => d.isThisPc);
    if (onThisSsid.length === 1) {
      const only = onThisSsid[0];
      liveEntries.push({
        id: only.mac,
        label: only.displayName,
        sublabel: `${s.name} · ${only.isThisPc ? 'This PC (Exact)' : 'Sole device (Exact)'}`,
        downBps: only.isThisPc ? pcDownBps : netDownBps,
        upBps: only.isThisPc ? pcUpBps : netUpBps,
        isGroup: false,
      });
      totalEntries.push({
        id: only.mac,
        label: only.displayName,
        sublabel: `${s.name} · ${only.isThisPc ? 'This PC (Exact)' : 'Sole device (Exact)'}`,
        downBytes: only.isThisPc ? pcDownBoot : (s.downloadBytes || 0),
        upBytes: only.isThisPc ? pcUpBoot : (s.uploadBytes || 0),
        isGroup: false,
      });
    } else if (pcOnThis) {
      // Subtract This PC's exact Windows speed from the SSID total!
      liveEntries.push({
        id: pcDev?.mac || 'THIS_PC',
        label: `${pcDev?.displayName || system.hostname} (This PC)`,
        sublabel: `${s.name} · Exact from Windows adapter`,
        downBps: pcDownBps,
        upBps: pcUpBps,
        isGroup: false,
      });
      totalEntries.push({
        id: pcDev?.mac || 'THIS_PC',
        label: `${pcDev?.displayName || system.hostname} (This PC)`,
        sublabel: `${s.name} · Exact since PC boot`,
        downBytes: pcDownBoot,
        upBytes: pcUpBoot,
        isGroup: false,
      });

      const others = onThisSsid.filter((d) => !d.isThisPc);
      if (others.length > 0) {
        const remDown = Math.max(0, netDownBps - pcDownBps);
        const remUp = Math.max(0, netUpBps - pcUpBps);
        const namesPreview = others.slice(0, 3).map((x) => x.displayName).join(', ') + (others.length > 3 ? ` +${others.length - 3}` : '');
        liveEntries.push({
          id: `GROUP:${s.portId}`,
          label: `Other ${others.length} device${others.length === 1 ? '' : 's'} on ${s.name}`,
          sublabel: namesPreview,
          downBps: remDown,
          upBps: remUp,
          isGroup: true,
        });
        totalEntries.push({
          id: `GROUP:${s.portId}`,
          label: `${s.name} (whole Wi-Fi group)`,
          sublabel: `${onThisSsid.length} devices incl. ${namesPreview}`,
          downBytes: s.downloadBytes || 0,
          upBytes: s.uploadBytes || 0,
          isGroup: true,
        });
      }
    } else if (onThisSsid.length > 1) {
      const namesPreview = onThisSsid.slice(0, 3).map((x) => x.displayName).join(', ') + (onThisSsid.length > 3 ? ` +${onThisSsid.length - 3}` : '');
      liveEntries.push({
        id: `GROUP:${s.portId}`,
        label: `${onThisSsid.length} devices on ${s.name}`,
        sublabel: namesPreview,
        downBps: netDownBps,
        upBps: netUpBps,
        isGroup: true,
      });
      totalEntries.push({
        id: `GROUP:${s.portId}`,
        label: `${s.name} (${onThisSsid.length} devices)`,
        sublabel: namesPreview,
        downBytes: s.downloadBytes || 0,
        upBytes: s.uploadBytes || 0,
        isGroup: true,
      });
    }
  }

  // Add LAN cable entries if active
  for (const p of view.lanPorts || []) {
    const pDown = Number(p.downBps) || 0;
    const pUp = Number(p.upBps) || 0;
    const pBytes = (p.downloadBytes || 0) + (p.uploadBytes || 0);
    if (p.onlineCount === 0 && pBytes === 0 && pDown + pUp < 500) continue;
    const share = Math.min(100, Math.round(((pDown + pUp) / wanTotalBps) * 100));
    const t = classifyUsageTier(share, pDown + pUp);
    networkTiers[p.portId] = { liveTier: t.tier, liveLabel: t.label, liveShare: share, totalTier: 'light', totalShare: 0 };
    liveEntries.push({
      id: p.portId,
      label: `${p.name} (Cable)`,
      sublabel: `${p.onlineCount} device${p.onlineCount === 1 ? '' : 's'}`,
      downBps: pDown,
      upBps: pUp,
      isGroup: p.onlineCount > 1,
    });
  }

  // Normalize live ranking shares & tiers
  const liveSum = Math.max(1, liveEntries.reduce((a, e) => a + e.downBps + e.upBps, 0));
  const liveRanking = liveEntries
    .map((e) => {
      const totalBps = e.downBps + e.upBps;
      const sharePct = Math.round((totalBps / liveSum) * 100);
      const { tier, label } = classifyUsageTier(sharePct, totalBps);
      return { ...e, totalBps, sharePct, tier, tierLabel: label };
    })
    .sort((a, b) => b.totalBps - a.totalBps);

  const totalSum = Math.max(1, totalEntries.reduce((a, e) => a + e.downBytes + e.upBytes, 0));
  const totalRanking = totalEntries
    .map((e) => {
      const totalBytes = e.downBytes + e.upBytes;
      const sharePct = Math.round((totalBytes / totalSum) * 100);
      const { tier, label } = classifyTotalShareTier(sharePct);
      return { ...e, totalBytes, sharePct, tier, tierLabel: label };
    })
    .sort((a, b) => b.totalBytes - a.totalBytes);

  // Per-device color-coding map (attached to devices by MAC)
  const deviceTiers = {};
  for (const d of view.devices || []) {
    if (!d.online) {
      deviceTiers[d.mac] = { tier: 'offline', label: 'Offline', sharePct: 0, note: '' };
      continue;
    }
    if (d.isThisPc && (pcDownBoot + pcUpBoot) > 0) {
      const share = Math.min(100, Math.round(((pcDownBps + pcUpBps) / liveSum) * 100));
      const { tier, label } = classifyUsageTier(share, pcDownBps + pcUpBps);
      deviceTiers[d.mac] = { tier, label, sharePct: share, note: 'Exact (This PC)' };
    } else if (d.isSoleDevice) {
      const dBps = (d.liveDownBps || 0) + (d.liveUpBps || 0);
      const share = Math.min(100, Math.round((dBps / liveSum) * 100));
      const { tier, label } = classifyUsageTier(share, dBps);
      deviceTiers[d.mac] = { tier, label, sharePct: share, note: 'Exact (Sole device)' };
    } else {
      const nt = networkTiers[d.portId];
      deviceTiers[d.mac] = {
        tier: nt?.liveTier === 'heavy' ? 'shared-heavy' : (nt?.liveTier === 'moderate' ? 'shared-moderate' : 'shared-light'),
        label: nt?.liveTier === 'heavy' ? `In heavy group (${d.networkName})` : (nt?.liveTier === 'moderate' ? `In active group (${d.networkName})` : `Shared (${d.networkName})`),
        sharePct: nt?.liveShare || 0,
        note: `Group share on ${d.networkName}`,
      };
    }
  }

  // Build plain-English Slowdown & Hog Findings
  const findings = [];
  const topLive = liveRanking[0];

  if (health && !health.online) {
    findings.push({
      severity: 'bad',
      title: 'Internet connection is down right now',
      detail: 'Your Wi-Fi is still on, but external internet probes are failing.',
      tip: 'Check the fiber cable, modem PON light, or contact your ISP.',
    });
  } else if (health && (health.lossPercent >= 5 || (health.pingMs !== null && health.pingMs >= 100))) {
    const culprit = topLive && topLive.totalBps > 25_000
      ? ` Likely cause: ${topLive.label} using ${fmtMbps(topLive.downBps)} down / ${fmtMbps(topLive.upBps)} up.`
      : '';
    findings.push({
      severity: health.lossPercent >= 15 || (health.pingMs ?? 0) >= 180 ? 'bad' : 'warn',
      title: `Internet is feeling slow (${health.pingMs ?? '—'} ms ping, ${health.lossPercent}% loss)`,
      detail: `High latency or dropped packets can make videos buffer and pages lag.${culprit}`,
      tip: topLive && topLive.totalBps > 25_000 ? 'Try pausing downloads/uploads on that device or Wi-Fi network.' : 'Could also be ISP congestion — check again in a minute.',
    });
  }

  if (topLive && topLive.totalBps >= 250_000 && topLive.sharePct >= 55) {
    findings.push({
      severity: topLive.totalBps >= 600_000 ? 'warn' : 'info',
      title: `${topLive.label} ${topLive.isGroup ? 'are' : 'is'} using ${topLive.sharePct}% of your live internet`,
      detail: `Currently pulling ${fmtMbps(topLive.downBps)} down and ${fmtMbps(topLive.upBps)} up.`,
      tip: topLive.isGroup
        ? 'Connect heavy phones/PCs to a separate Wi-Fi SSID (such as your 5 GHz network) so you can see exactly which one it is.'
        : 'Pause large downloads/streams here if other devices feel slow.',
    });
  }

  // Upload saturation check (major cause of lag on home connections!)
  if (wanUpBps >= 120_000 && wanUpBps >= wanDownBps * 0.5) {
    const upLeader = [...liveRanking].sort((a, b) => b.upBps - a.upBps)[0];
    findings.push({
      severity: 'warn',
      title: `High upload activity (${fmtMbps(wanUpBps)})`,
      detail: `Heavy uploads (backups, video calls, Google Photos, torrents) can slow down downloads and browsing for everyone.${upLeader ? ` Biggest uploader: ${upLeader.label} (${fmtMbps(upLeader.upBps)}).` : ''}`,
      tip: 'Check if any phone or PC is uploading photos, cloud backup, or video.',
    });
  }

  // Weak 2.4 GHz Wi-Fi drag check
  const weakClients = (view.devices || []).filter(
    (d) => d.online && d.connectionType === 'wifi' && d.signalRssi !== null && d.signalRssi <= -75
  );
  if (weakClients.length > 0) {
    const names = weakClients.map((d) => `${d.displayName} (${d.signalRssi} dBm)`).join(', ');
    findings.push({
      severity: 'warn',
      title: `${weakClients.length} device${weakClients.length === 1 ? ' has' : 's have'} weak Wi-Fi signal`,
      detail: `${names}. Weak 2.4 GHz devices transmit slowly and take extra airtime, which can slow Wi-Fi for nearby devices.`,
      tip: 'Move the device closer or switch capable phones/laptops to your 5 GHz Wi-Fi network.',
    });
  }

  if (findings.length === 0) {
    findings.push({
      severity: 'good',
      title: 'Everything looks smooth right now',
      detail: health?.pingMs != null
        ? `Internet ping is ${health.pingMs} ms (${health.lossPercent}% loss) and no single device is overloading your connection.`
        : 'No single device or Wi-Fi network is slowing down your internet right now.',
      tip: 'Leave this tab open to catch spikes as they happen.',
    });
  }

  const verdictTone = findings.some((f) => f.severity === 'bad')
    ? 'bad'
    : (findings.some((f) => f.severity === 'warn') ? 'warn' : 'good');

  return {
    verdictTone,
    networkTiers,
    deviceTiers,
    liveRanking,
    totalRanking,
    findings,
    hasLiveSplit: liveSum > 1500,
  };
}
