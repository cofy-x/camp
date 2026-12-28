function stripProseMarkdown(text: string): string {
  return text
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*(?:>\s*)+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '$1')
    .replace(/(?<![\w_])_([^_\n]+)_(?![\w_])/g, '$1');
}

export function stripMarkdownForGoal(content: string): string {
  return content
    .split(/(`[^`\n]+`)/g)
    .map((part, index) =>
      index % 2 === 1 ? part.slice(1, -1) : stripProseMarkdown(part),
    )
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
