/**
 * Adaptive screen-share quality.
 *
 *   Poor internet:   500–600 kbps
 *   Normal internet: 800 kbps
 *   Good internet:   1,200–1,500 kbps
 *
 * The presenter's browser measures its connection every few seconds (from
 * WebRTC's own statistics) and caps the screen-share bitrate at the tier's
 * ceiling. WebRTC's congestion control can still go lower inside a tier (e.g.
 * 500 kbps on a poor link); the cap stops it from pushing more than the link
 * can carry, which is what causes frozen slides for everyone.
 *
 * Pure functions only, so the decision rules are easy to test.
 */

export type NetworkTier = 'poor' | 'normal' | 'good';

/** Ceiling per tier, in bits per second. */
export const SCREEN_BITRATE: Record<NetworkTier, number> = {
  poor: 600_000,
  normal: 800_000,
  good: 1_500_000,
};

export const TIER_LABEL: Record<NetworkTier, string> = {
  poor: 'Poor connection',
  normal: 'Normal connection',
  good: 'Good connection',
};

export function formatKbps(bps: number) {
  return bps >= 1_000_000 ? `${(bps / 1_000_000).toFixed(1)} Mbps` : `${Math.round(bps / 1000)} kbps`;
}

export interface NetworkSample {
  /** Estimated upload capacity (bps), from the active ICE candidate pair. */
  availableOutgoingBitrate?: number;
  /** Round-trip time in ms. */
  rttMs?: number;
  /** Share of packets lost, 0..1, as reported back by the receiver (Cloudflare). */
  lossFraction?: number;
}

/**
 * One reading → a tier. Upload capacity matters most; high loss or delay
 * marks a link poor even if the capacity estimate looks fine.
 */
export function classifyNetwork(sample: NetworkSample): NetworkTier {
  const { availableOutgoingBitrate: up, rttMs, lossFraction } = sample;
  if ((lossFraction ?? 0) > 0.05 || (rttMs ?? 0) > 400 || (up !== undefined && up < 1_000_000)) return 'poor';
  if (up !== undefined && up >= 2_000_000 && (lossFraction ?? 0) < 0.02 && (rttMs ?? 0) < 250) return 'good';
  return 'normal';
}

/**
 * Smooths tier changes so quality does not flip every few seconds:
 * drop after 2 readings in a row (react quickly to a struggling link),
 * rise after 3 (be sure the link really improved).
 */
export class TierTracker {
  private pending: NetworkTier | null = null;
  private streak = 0;

  constructor(public current: NetworkTier = 'normal') {}

  /** Feed one reading; returns the tier to use now. */
  update(reading: NetworkTier): NetworkTier {
    if (reading === this.current) {
      this.pending = null;
      this.streak = 0;
      return this.current;
    }
    if (reading === this.pending) this.streak += 1;
    else {
      this.pending = reading;
      this.streak = 1;
    }
    const order: Record<NetworkTier, number> = { poor: 0, normal: 1, good: 2 };
    const needed = order[reading] < order[this.current] ? 2 : 3;
    if (this.streak >= needed) {
      this.current = reading;
      this.pending = null;
      this.streak = 0;
    }
    return this.current;
  }
}

/** Starting tier from the browser's own hint, where available (Chrome/Android). */
export function initialTier(): NetworkTier {
  const connection = (globalThis.navigator as Navigator & { connection?: { effectiveType?: string; downlink?: number } } | undefined)
    ?.connection;
  if (!connection) return 'normal';
  if (connection.effectiveType && connection.effectiveType !== '4g') return 'poor';
  return 'normal';
}

/** Extract one NetworkSample from RTCPeerConnection.getStats() for a given sender. */
export function sampleFromStats(report: RTCStatsReport, senderSsrc?: number): NetworkSample {
  const sample: NetworkSample = {};
  let selectedPairId: string | undefined;
  report.forEach((s) => {
    if (s.type === 'transport' && s.selectedCandidatePairId) selectedPairId = s.selectedCandidatePairId;
  });
  report.forEach((s) => {
    const isSelected = selectedPairId ? s.id === selectedPairId : s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded';
    if (s.type === 'candidate-pair' && isSelected) {
      if (typeof s.availableOutgoingBitrate === 'number') sample.availableOutgoingBitrate = s.availableOutgoingBitrate;
      if (typeof s.currentRoundTripTime === 'number') sample.rttMs = s.currentRoundTripTime * 1000;
    }
    if (s.type === 'remote-inbound-rtp' && (senderSsrc === undefined || s.ssrc === senderSsrc)) {
      if (typeof s.fractionLost === 'number') sample.lossFraction = s.fractionLost;
      if (typeof s.roundTripTime === 'number') sample.rttMs = s.roundTripTime * 1000;
    }
  });
  return sample;
}
