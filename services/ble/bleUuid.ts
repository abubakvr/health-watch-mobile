export function normalizeBleUuid(uuid: string): string {
  const upper = uuid.trim().toUpperCase();

  if (/^[0-9A-F]{4}$/.test(upper)) {
    return `0000${upper}-0000-1000-8000-00805F9B34FB`;
  }

  if (/^0000[0-9A-F]{4}$/.test(upper)) {
    return `${upper}-0000-1000-8000-00805F9B34FB`;
  }

  return upper;
}

export function bleUuidsMatch(left: string, right: string): boolean {
  return normalizeBleUuid(left) === normalizeBleUuid(right);
}
