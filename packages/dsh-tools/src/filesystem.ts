import { Buffer } from 'node:buffer';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import {
  FileSystem,
  FsError,
  type FsDirEntry,
  type FsEditOutcome,
  type FsEditRequest,
  type FsInfo,
  type FsPathInfo,
  type FsTarget,
  type FsVersion,
  type FsWriteIntent,
  type FsWriteOutcome,
} from '@deepseek-ai/dsh-fs';
import { BridgeClient } from './transport.js';

/** The Go service owns identity, containment, versions and atomic mutations. */
export default class CampFileSystem extends FileSystem {
  private readonly bridge = new BridgeClient();
  private readonly targets = new Map<string, string>();

  constructor(ctx: Context) {
    super(ctx);
  }

  private remember(target: FsTarget) {
    if (
      !target ||
      typeof target.targetKey !== 'string' ||
      typeof target.displayPath !== 'string' ||
      !posix.isAbsolute(target.displayPath) ||
      posix.normalize(target.displayPath) !== target.displayPath
    ) {
      throw new Error('Camp file bridge returned an invalid target.');
    }
    this.targets.set(target.targetKey, target.displayPath);
    return target;
  }

  processPath(target: FsTarget) {
    const path = this.targets.get(target.targetKey);
    if (path === undefined || path !== target.displayPath)
      throw new FsError('Unknown Camp file target.', 'FS_SANDBOX_DENIED');
    return path;
  }

  fileUrl(target: FsTarget) {
    return pathToFileURL(this.processPath(target)).href;
  }

  contains(parent: FsTarget, child: FsTarget) {
    const relative = posix.relative(
      this.processPath(parent),
      this.processPath(child),
    );
    return (
      relative === '' ||
      (relative !== '..' &&
        !relative.startsWith('../') &&
        !posix.isAbsolute(relative))
    );
  }

  async resolve(
    path: string,
    opts: { cwd?: string; signal?: AbortSignal } = {},
  ) {
    return this.remember(
      await this.bridge.json<FsTarget>(
        '/fs',
        { operation: 'resolve', path, cwd: opts.cwd },
        opts.signal,
      ),
    );
  }

  private operation<T>(
    operation: string,
    target: FsTarget,
    extra?: object,
    signal?: AbortSignal,
  ) {
    this.processPath(target);
    return this.bridge.json<T>('/fs', { operation, target, ...extra }, signal);
  }

  async stat(target: FsTarget, signal?: AbortSignal) {
    return (
      (await this.operation<FsInfo | null>('stat', target, {}, signal)) ??
      undefined
    );
  }
  async lstat(path: string, opts: { cwd?: string } = {}, signal?: AbortSignal) {
    return (
      (await this.bridge.json<FsPathInfo | null>(
        '/fs',
        { operation: 'lstat', path, cwd: opts.cwd },
        signal,
      )) ?? undefined
    );
  }
  readText(target: FsTarget, signal?: AbortSignal) {
    return this.operation<string>('readText', target, {}, signal);
  }
  async streamText(target: FsTarget, signal?: AbortSignal) {
    const text = await this.readText(target, signal);
    return (async function* () {
      signal?.throwIfAborted();
      yield text;
    })();
  }
  async readBytes(
    target: FsTarget,
    signal: AbortSignal | undefined,
    maxBytes: number,
  ) {
    return Buffer.from(
      await this.operation<string>('readBytes', target, { maxBytes }, signal),
      'base64',
    );
  }
  async readByteRange(
    target: FsTarget,
    range: { offset: number; length: number },
    signal?: AbortSignal,
  ) {
    return Buffer.from(
      await this.operation<string>('readByteRange', target, range, signal),
      'base64',
    );
  }
  async listDir(target: FsTarget, signal?: AbortSignal) {
    const entries = await this.operation<FsDirEntry[]>(
      'listDir',
      target,
      {},
      signal,
    );
    return entries.map((entry) => ({
      ...entry,
      target: this.remember(entry.target),
    }));
  }
  writeText(
    target: FsTarget,
    content: string,
    expected?: FsWriteIntent,
    signal?: AbortSignal,
  ) {
    return this.operation<FsWriteOutcome>(
      'writeText',
      target,
      { content, expected },
      signal,
    );
  }
  editText(
    target: FsTarget,
    edit: FsEditRequest,
    expected?: { version: FsVersion },
    signal?: AbortSignal,
  ) {
    return this.operation<FsEditOutcome>(
      'editText',
      target,
      { edit, expected },
      signal,
    );
  }

  // DSH's patch tool is disabled. Refuse its backend methods even if another
  // plugin attempts to invoke them directly.
  async patchText(): Promise<never> {
    throw new FsError('Patching is unavailable.', 'FS_PERMISSION_DENIED');
  }
  async deleteFile(): Promise<never> {
    throw new FsError('Deletion is unavailable.', 'FS_PERMISSION_DENIED');
  }
  async moveFile(): Promise<never> {
    throw new FsError('Moving files is unavailable.', 'FS_PERMISSION_DENIED');
  }
}
