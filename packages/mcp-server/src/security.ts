import * as dns from 'node:dns/promises';
import * as fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';

export interface SafeWriteOptions {
  overwrite?: boolean;
  createBackup?: boolean;
}

export class SandboxFs {
  private readonly roots: string[];

  constructor(allowedRoots: string[]) {
    const resolved = allowedRoots.map(r => path.resolve(r));
    this.roots = resolved.length > 0 ? resolved : [path.resolve(process.cwd())];
  }

  getAllowedRoots(): string[] {
    return [...this.roots];
  }

  private async normalizeWithRealpath(targetPath: string): Promise<string> {
    const abs = path.resolve(targetPath);
    if (existsSync(abs)) {
      return fs.realpath(abs);
    }
    // Walk upward to the nearest existing ancestor to catch symlinks above a new file
    const tail: string[] = [];
    let current = abs;
    while (!existsSync(current)) {
      const parent = path.dirname(current);
      if (parent === current) break;
      tail.unshift(path.basename(current));
      current = parent;
    }
    const realAncestor = existsSync(current) ? await fs.realpath(current) : current;
    return path.join(realAncestor, ...tail);
  }

  private isInside(candidate: string, root: string): boolean {
    const cmpCand = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
    const cmpRoot = process.platform === 'win32' ? root.toLowerCase() : root;
    return cmpCand === cmpRoot || cmpCand.startsWith(cmpRoot.endsWith(path.sep) ? cmpRoot : cmpRoot + path.sep);
  }

  async resolveAllowedPath(inputPath: string): Promise<string> {
    if (!inputPath || !inputPath.trim()) {
      throw new Error('Path must be non-empty.');
    }
    const baseCandidate = path.isAbsolute(inputPath)
      ? path.resolve(inputPath)
      : path.resolve(this.roots[0], inputPath);

    const realCandidate = await this.normalizeWithRealpath(baseCandidate);
    const realRoots = await Promise.all(
      this.roots.map(r => (existsSync(r) ? fs.realpath(r) : Promise.resolve(r)))
    );

    const allowed = realRoots.some(root => this.isInside(realCandidate, root));
    if (!allowed) {
      throw new Error(
        `Access denied: "${inputPath}" is outside allowed roots (${this.roots.join(', ')}).`
      );
    }
    return realCandidate;
  }

  async readFile(inputPath: string): Promise<{ absPath: string; bytes: Uint8Array }> {
    const absPath = await this.resolveAllowedPath(inputPath);
    const buf = await fs.readFile(absPath);
    return { absPath, bytes: new Uint8Array(buf) };
  }

  async readFolderRecursive(inputDir: string): Promise<{ absDir: string; entries: Map<string, Uint8Array> }> {
    const absDir = await this.resolveAllowedPath(inputDir);
    const stat = await fs.stat(absDir);
    if (!stat.isDirectory()) {
      throw new Error(`Expected directory path: "${inputDir}"`);
    }
    const entries = new Map<string, Uint8Array>();

    const walk = async (dir: string): Promise<void> => {
      const items = await fs.readdir(dir, { withFileTypes: true });
      for (const item of items) {
        const full = path.join(dir, item.name);
        // Re-check symlinks against sandbox
        if (item.isSymbolicLink()) {
          await this.resolveAllowedPath(full);
        }
        if (item.isDirectory()) {
          await walk(full);
        } else if (item.isFile()) {
          const rel = path.relative(absDir, full).replace(/\\/g, '/');
          entries.set(rel, new Uint8Array(await fs.readFile(full)));
        }
      }
    };

    await walk(absDir);
    return { absDir, entries };
  }

  async writeFileAtomic(
    inputPath: string,
    bytes: Uint8Array,
    options: SafeWriteOptions = {}
  ): Promise<{ absPath: string; backupPath?: string }> {
    const absPath = await this.resolveAllowedPath(inputPath);
    const overwrite = options.overwrite ?? false;
    const createBackup = options.createBackup ?? true;
    let backupPath: string | undefined;

    if (existsSync(absPath)) {
      if (!overwrite) {
        throw new Error(
          `File already exists: "${absPath}". Choose a new outputPath or pass overwrite: true.`
        );
      }
      if (createBackup) {
        backupPath = `${absPath}.bak`;
        await fs.copyFile(absPath, backupPath);
      }
    }

    await fs.mkdir(path.dirname(absPath), { recursive: true });
    const tmpPath = `${absPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, bytes);
    await fs.rename(tmpPath, absPath);
    return { absPath, backupPath };
  }

  async writeFolderEntries(
    inputDir: string,
    entries: Map<string, Uint8Array>,
    options: SafeWriteOptions = {}
  ): Promise<{ absDir: string; filesWritten: number }> {
    const absDir = await this.resolveAllowedPath(inputDir);
    const overwrite = options.overwrite ?? false;
    if (existsSync(absDir)) {
      const existing = await fs.readdir(absDir);
      if (existing.length > 0 && !overwrite) {
        throw new Error(
          `Output folder is not empty: "${absDir}". Choose a new folder or pass overwrite: true.`
        );
      }
    }

    await fs.mkdir(absDir, { recursive: true });
    let count = 0;
    for (const [relPath, data] of entries.entries()) {
      const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
      if (cleanRel.split('/').includes('..')) {
        throw new Error(`Unsafe archive path rejected (Zip Slip guard): "${relPath}"`);
      }
      const dest = path.resolve(absDir, cleanRel);
      if (!this.isInside(dest, absDir)) {
        throw new Error(`Unsafe archive path escaped output directory: "${relPath}"`);
      }
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, data);
      count += 1;
    }
    return { absDir, filesWritten: count };
  }
}

function isPrivateIpV4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => Number.isNaN(n))) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpV6(ip: string): boolean {
  const norm = ip.toLowerCase();
  if (norm === '::' || norm === '::1') return true;
  if (norm.startsWith('fc') || norm.startsWith('fd')) return true; // unique local
  if (norm.startsWith('fe80:')) return true; // link-local
  const mapped = norm.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIpV4(mapped[1]);
  return false;
}

export function isBlockedIp(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) return isPrivateIpV4(ip);
  if (kind === 6) return isPrivateIpV6(ip);
  return true;
}

export async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Blocked URL protocol "${parsed.protocol}". Only http/https are allowed.`);
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw new Error(`Blocked local hostname: "${hostname}"`);
  }
  if (net.isIP(hostname) !== 0) {
    if (isBlockedIp(hostname)) {
      throw new Error(`Blocked private/loopback IP: "${hostname}"`);
    }
    return parsed;
  }

  const records = await dns.lookup(hostname, { all: true });
  if (records.length === 0) {
    throw new Error(`DNS lookup returned no addresses for "${hostname}"`);
  }
  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      throw new Error(`Blocked URL "${hostname}" resolving to private/loopback address ${rec.address}`);
    }
  }
  return parsed;
}

export async function fetchSafeExternal(
  rawUrl: string,
  options: { method?: 'GET' | 'HEAD'; timeoutMs?: number; maxBytes?: number; maxRedirects?: number } = {}
): Promise<{ status: number; contentType: string; bytes?: Uint8Array; finalUrl: string }> {
  const method = options.method ?? 'GET';
  const timeoutMs = options.timeoutMs ?? 8000;
  const maxBytes = options.maxBytes ?? 25 * 1024 * 1024;
  const maxRedirects = options.maxRedirects ?? 4;

  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const safeUrl = await assertSafeExternalUrl(currentUrl);
    const res = await fetch(safeUrl.toString(), {
      method,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': 'sigame-mcp/0.1 (local quiz pack tool)',
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        return { status: res.status, contentType: res.headers.get('content-type') || '', finalUrl: currentUrl };
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }

    const contentType = res.headers.get('content-type') || '';
    if (method === 'HEAD' || !res.body) {
      return { status: res.status, contentType, finalUrl: currentUrl };
    }

    const contentLength = Number(res.headers.get('content-length') || '0');
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new Error(`Remote file exceeds max allowed size (${contentLength} > ${maxBytes} bytes).`);
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Remote download exceeded max allowed size (${maxBytes} bytes).`);
      }
      chunks.push(value);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { status: res.status, contentType, bytes: merged, finalUrl: currentUrl };
  }
  throw new Error(`Too many redirects fetching "${rawUrl}"`);
}
