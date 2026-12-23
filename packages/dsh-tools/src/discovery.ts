import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { BridgeClient } from './transport.js';

export const name = 'camp-file-discovery';
export const inject = ['tools'];

type Results = { text: string; truncated: boolean };
const path = {
  type: 'string',
  description:
    "Directory relative to this turn's active workspace, default '.'. For references, use the paths announced by the Runner or returned by file tools.",
} as const;
const output = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      text: { type: 'string', required: true },
      truncated: { type: 'boolean', required: true },
    },
  } as const,
  render: (_args: unknown, value: Results) => [
    {
      type: 'text' as const,
      text:
        value.text +
        (value.truncated
          ? '\nResults limited. Narrow the search path or query.'
          : ''),
    },
  ],
};

export function apply(ctx: Context) {
  const bridge = new BridgeClient();
  ctx.tools.register(
    defineTool({
      name: 'list_files',
      description:
        'List files in the Camp workspace or attached references. No host filesystem access.',
      parameters: {
        path,
        recursive: {
          type: 'boolean',
          description: 'Include nested directories, default false.',
        },
      },
      output,
      execute: ({ path = '.', recursive }, exec) =>
        bridge.json<Results>(
          '/fs',
          { operation: 'listFiles', path, recursive },
          exec.signal,
        ),
    }),
  );
  ctx.tools.register(
    defineTool({
      name: 'search_files',
      description:
        'Find literal text in Camp files. Searches bounded UTF-8 text files without running a shell.',
      parameters: {
        path,
        query: {
          type: 'string',
          required: true,
          description: 'Literal text to find, not a regular expression.',
        },
        caseSensitive: {
          type: 'boolean',
          description: 'Match case exactly, default false.',
        },
      },
      output,
      execute: ({ path = '.', query, caseSensitive }, exec) =>
        bridge.json<Results>(
          '/fs',
          { operation: 'searchFiles', path, query, caseSensitive },
          exec.signal,
        ),
    }),
  );
}
