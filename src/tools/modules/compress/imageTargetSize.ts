const units = { KB: 1000, MB: 1000000, KiB: 1024, MiB: 1048576, bytes: 1 };
export type ImageUnit = keyof typeof units;
export const imageUnits = Object.keys(units) as ImageUnit[];

// Decimal arithmetic before flooring avoids rounding a strict portal cap up or down.
export function imageTargetBytes(value: string, unit: ImageUnit): number | null {
  if (!/^\d{1,8}(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  if (unit === 'bytes' && fraction) return null;
  const bytes =
    Number(whole) * units[unit] +
    Math.floor((Number(fraction) * units[unit]) / 10 ** fraction.length);
  return bytes >= 1 && bytes <= 64 * 1024 * 1024 ? bytes : null;
}
