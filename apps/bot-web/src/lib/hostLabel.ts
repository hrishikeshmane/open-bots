/** "my-laptop.tail1234.ts.net" → "my-laptop"; IPs and short names stay. */
export function shortHostLabel(label: string): string {
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(label) || !label.includes(".")) return label;
  return label.split(".")[0] || label;
}
