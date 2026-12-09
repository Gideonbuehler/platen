/**
 * Whether the phone is in a state the person has allowed uploads in.
 *
 * Kept free of native modules so it can be unit-tested; backup.ts reads the
 * real battery and network state and passes it in.
 */

export interface UploadRules {
  wifiOnly: boolean;
  chargingOnly: boolean;
}

export interface DeviceState {
  /** NetInfo's connection type: 'wifi', 'cellular', 'ethernet', 'vpn', 'none', ... */
  networkType: string;
  /** NetInfo's `isConnectionExpensive`: true on metered links. Null if unknown. */
  metered: boolean | null;
  /** Plugged in, whether still charging or already full. */
  charging: boolean;
}

/** Why uploading waits, as a short code for the backup log and as words for the screen. */
export type BlockCode = 'not-plugged-in' | 'no-network' | 'not-wifi';

export interface UploadBlock {
  code: BlockCode;
  message: string;
}

/** Returns why uploading should wait, or null when it may go ahead. */
export function uploadBlock(rules: UploadRules, device: DeviceState): UploadBlock | null {
  if (rules.chargingOnly && !device.charging) {
    return { code: 'not-plugged-in', message: 'Waiting for the phone to be plugged in.' };
  }

  if (rules.wifiOnly && !isUnmetered(device)) {
    return device.networkType === 'none'
      ? { code: 'no-network', message: 'Waiting for a network connection.' }
      : { code: 'not-wifi', message: 'Waiting for Wi-Fi.' };
  }

  return null;
}

/** The same, as the words alone. */
export function uploadBlockedReason(rules: UploadRules, device: DeviceState): string | null {
  return uploadBlock(rules, device)?.message ?? null;
}

function isUnmetered(device: DeviceState): boolean {
  if (device.networkType === 'wifi' || device.networkType === 'ethernet') return true;
  if (device.networkType === 'cellular' || device.networkType === 'none') return false;
  // A VPN (Tailscale, WireGuard — a common way to reach a home server) hides
  // the link underneath it. The OS still knows whether that link is metered.
  return device.metered === false;
}
