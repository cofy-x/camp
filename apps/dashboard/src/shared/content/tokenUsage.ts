export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
}

export function formatTokenCount(count: number): string {
  const safe = Math.max(0, Math.floor(count));
  if (safe < 1000) return String(safe);
  if (safe < 1_000_000) {
    const k = safe / 1000;
    return `${k.toFixed(1).replace(/\.0$/, '')}k`;
  }
  const m = safe / 1_000_000;
  return `${m.toFixed(1).replace(/\.0$/, '')}M`;
}

export function formatTokenUsage(usage?: TokenUsage | null): string {
  if (!usage) return '';
  const input = Math.max(0, usage.inputTokens ?? 0);
  const output = Math.max(0, usage.outputTokens ?? 0);
  const cached = Math.max(0, usage.cacheReadTokens ?? 0);
  if (input === 0 && output === 0 && cached === 0) return '';
  const parts = [
    `${formatTokenCount(input)} in`,
    `${formatTokenCount(output)} out`,
  ];
  if (cached > 0) parts.push(`${formatTokenCount(cached)} cached`);
  return parts.join(' · ');
}
