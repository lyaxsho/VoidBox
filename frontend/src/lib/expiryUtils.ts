export interface ExpiryPreset {
  label: string;
  value: 'none' | '15m' | '1h' | '1d' | '7d' | '30d' | 'custom';
  ms: number | null;
}

export const EXPIRY_PRESETS: ExpiryPreset[] = [
  { label: '15m', value: '15m', ms: 15 * 60 * 1000 },
  { label: '1h', value: '1h', ms: 60 * 60 * 1000 },
  { label: '1d', value: '1d', ms: 24 * 60 * 60 * 1000 },
  { label: '7d', value: '7d', ms: 7 * 24 * 60 * 60 * 1000 },
  { label: '30d', value: '30d', ms: 30 * 24 * 60 * 60 * 1000 },
  { label: 'Custom', value: 'custom', ms: null }
];

/** The same choices in full words. A file is "deleted" at a time; "expires" is said of links only. */
export const EXPIRY_WORDS: Record<ExpiryPreset['value'], string> = { none: 'Never', '15m': '15 minutes', '1h': '1 hour', '1d': '1 day', '7d': '7 days', '30d': '30 days', custom: 'On a date' };

/** A date as a datetime-local field wants it (local time, to the minute). */
export function toDateTimeField(date: string | Date): string {
  const d = new Date(date);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

export const getMinDateTimeString = () => toDateTimeField(new Date());

export function computeExpiryAt(
  selectedPreset: 'none' | '15m' | '1h' | '1d' | '7d' | '30d' | 'custom',
  customExpiryDate: string
): string | undefined {
  if (selectedPreset === 'custom' && customExpiryDate) {
    return new Date(customExpiryDate).toISOString();
  } else if (selectedPreset !== 'none' && selectedPreset !== 'custom') {
    const presetObj = EXPIRY_PRESETS.find((p) => p.value === selectedPreset);
    if (presetObj && presetObj.ms) {
      return new Date(Date.now() + presetObj.ms).toISOString();
    }
  }
  return undefined;
}
