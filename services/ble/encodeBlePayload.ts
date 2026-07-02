export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function splitUtf8Bytes(text: string, maxBytes: number): string[] {
  const encoder = new TextEncoder();
  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > 0) {
    if (encoder.encode(remaining).length <= maxBytes) {
      chunks.push(remaining);
      break;
    }

    let low = 1;
    let high = remaining.length;
    let fit = 1;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const candidate = remaining.slice(0, mid);
      if (encoder.encode(candidate).length <= maxBytes) {
        fit = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    chunks.push(remaining.slice(0, fit));
    remaining = remaining.slice(fit);
  }

  return chunks;
}
