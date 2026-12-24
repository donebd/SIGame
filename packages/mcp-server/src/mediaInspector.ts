import { execFile } from 'node:child_process';
import { writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { parseBuffer } from 'music-metadata';
import { detectMagicFormat, type PackAsset } from '@sigame/pack-core';

const execFileAsync = promisify(execFile);

export interface MediaInspectionResult {
  hash: string;
  originalName: string;
  extension: string;
  mimeType: string;
  detectedMime?: string;
  sizeBytes: number;
  durationSec?: number;
  width?: number;
  height?: number;
  tags?: {
    title?: string;
    artist?: string;
    album?: string;
    year?: number;
  };
  codec?: string;
  source: 'music-metadata' | 'header' | 'ffprobe' | 'none';
}

function readImageDimensions(bytes: Uint8Array): { width?: number; height?: number } {
  if (bytes.length < 24) return {};
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // PNG: IHDR width/height at offset 16/20
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }
  // GIF: logical screen width/height LE at offset 6/8
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }
  // JPEG: walk SOF markers
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) break;
      const marker = bytes[i + 1];
      if (marker === 0xd8 || marker === 0xd9) {
        i += 2;
        continue;
      }
      const len = view.getUint16(i + 2, false);
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
        return { height: view.getUint16(i + 5, false), width: view.getUint16(i + 7, false) };
      }
      i += 2 + len;
    }
  }
  return {};
}

async function tryOptionalFfprobe(bytes: Uint8Array, ext: string): Promise<{ durationSec?: number; width?: number; height?: number; codec?: string } | null> {
  const tempPath = join(tmpdir(), `sigame_probe_${process.pid}_${Date.now()}.${ext || 'bin'}`);
  try {
    await writeFile(tempPath, bytes);
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', tempPath],
      { timeout: 5000 }
    );
    const data = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_name?: string; width?: number; height?: number }>;
    };
    const duration = data.format?.duration ? Number(data.format.duration) : undefined;
    const firstStream = data.streams?.[0];
    return {
      durationSec: duration && Number.isFinite(duration) ? Math.round(duration * 10) / 10 : undefined,
      width: firstStream?.width,
      height: firstStream?.height,
      codec: firstStream?.codec_name,
    };
  } catch {
    return null;
  } finally {
    await unlink(tempPath).catch(() => {});
  }
}

/**
 * Inspect embedded media purely in Node.js (magic bytes, image headers, music-metadata for ID3/audio duration).
 * ffprobe is NEVER required; if already installed in PATH it is used strictly as an optional video bonus.
 */
export async function inspectAsset(asset: PackAsset, opts: { allowFfprobe?: boolean } = {}): Promise<MediaInspectionResult> {
  const detected = detectMagicFormat(asset.bytes);
  const result: MediaInspectionResult = {
    hash: asset.hash,
    originalName: asset.originalName,
    extension: asset.extension,
    mimeType: asset.mimeType,
    detectedMime: detected?.mimeType,
    sizeBytes: asset.sizeBytes,
    durationSec: asset.durationSec,
    source: 'none',
  };

  if (detected?.kind === 'image' || asset.mimeType.startsWith('image/')) {
    const dims = readImageDimensions(asset.bytes);
    result.width = dims.width;
    result.height = dims.height;
    result.source = 'header';
    return result;
  }

  try {
    const meta = await parseBuffer(asset.bytes, {
      mimeType: detected?.mimeType || asset.mimeType,
      size: asset.sizeBytes,
    });
    if (meta.format.duration && Number.isFinite(meta.format.duration)) {
      result.durationSec = Math.round(meta.format.duration * 10) / 10;
    }
    if (meta.format.codec) {
      result.codec = meta.format.codec;
    }
    const { title, artist, album, year } = meta.common;
    if (title || artist || album || year) {
      result.tags = { title, artist, album, year };
    }
    result.source = 'music-metadata';
  } catch {
    // Fallback below if format isn't supported by music-metadata
  }

  if (result.durationSec === undefined && opts.allowFfprobe && (detected?.kind === 'video' || asset.mimeType.startsWith('video/'))) {
    const probed = await tryOptionalFfprobe(asset.bytes, asset.extension);
    if (probed) {
      result.durationSec = probed.durationSec ?? result.durationSec;
      result.width = probed.width ?? result.width;
      result.height = probed.height ?? result.height;
      result.codec = probed.codec ?? result.codec;
      result.source = 'ffprobe';
    }
  }

  return result;
}
