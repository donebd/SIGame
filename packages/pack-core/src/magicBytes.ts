export interface DetectedFormat {
  mimeType: string;
  extension: string;
  kind: 'image' | 'audio' | 'video' | 'html' | 'unknown';
}

const BROWSER_INCOMPATIBLE_EXTS = new Set(['avi', 'mkv', 'wma', 'wmv', '3gp', 'flv']);

export function getExtensionFromName(name: string): string {
  const clean = name.split(/[?#]/)[0];
  const idx = clean.lastIndexOf('.');
  if (idx === -1 || idx === clean.length - 1) return '';
  return clean.slice(idx + 1).toLowerCase();
}

export function getMimeFromExtension(filenameOrExt: string): string {
  const ext = filenameOrExt.includes('.')
    ? getExtensionFromName(filenameOrExt)
    : filenameOrExt.toLowerCase();
  switch (ext) {
    case 'png': return 'image/png';
    case 'jpg':
    case 'jpeg':
    case 'jpe': return 'image/jpeg';
    case 'gif': return 'image/gif';
    case 'webp': return 'image/webp';
    case 'avif': return 'image/avif';
    case 'bmp': return 'image/bmp';
    case 'svg': return 'image/svg+xml';
    case 'mp3': return 'audio/mpeg';
    case 'wav': return 'audio/wav';
    case 'ogg': return 'audio/ogg';
    case 'opus': return 'audio/ogg; codecs=opus';
    case 'm4a': return 'audio/mp4';
    case 'flac': return 'audio/flac';
    case 'aac': return 'audio/aac';
    case 'wma': return 'audio/x-ms-wma';
    case 'mp4':
    case 'm4v': return 'video/mp4';
    case 'webm': return 'video/webm';
    case 'mov': return 'video/quicktime';
    case 'avi': return 'video/x-msvideo';
    case 'mkv': return 'video/x-matroska';
    case '3gp': return 'video/3gpp';
    default: return 'application/octet-stream';
  }
}

export function isBrowserIncompatibleExtension(ext: string): boolean {
  return BROWSER_INCOMPATIBLE_EXTS.has(ext.toLowerCase().replace(/^\./, ''));
}

function startsWithBytes(data: Uint8Array, sig: number[], offset = 0): boolean {
  if (data.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (data[offset + i] !== sig[i]) return false;
  }
  return true;
}

function asciiSlice(data: Uint8Array, start: number, end: number): string {
  if (data.length < end) return '';
  let out = '';
  for (let i = start; i < end; i++) {
    out += String.fromCharCode(data[i]);
  }
  return out;
}

export function detectMagicFormat(bytes: Uint8Array): DetectedFormat | null {
  if (bytes.length === 0) return null;

  // Images
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { mimeType: 'image/png', extension: 'png', kind: 'image' };
  }
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
    return { mimeType: 'image/jpeg', extension: 'jpg', kind: 'image' };
  }
  if (startsWithBytes(bytes, [0x47, 0x49, 0x46, 0x38])) {
    return { mimeType: 'image/gif', extension: 'gif', kind: 'image' };
  }
  if (asciiSlice(bytes, 0, 4) === 'RIFF' && asciiSlice(bytes, 8, 12) === 'WEBP') {
    return { mimeType: 'image/webp', extension: 'webp', kind: 'image' };
  }
  if (startsWithBytes(bytes, [0x42, 0x4d])) {
    return { mimeType: 'image/bmp', extension: 'bmp', kind: 'image' };
  }

  // Audio
  if (asciiSlice(bytes, 0, 3) === 'ID3') {
    return { mimeType: 'audio/mpeg', extension: 'mp3', kind: 'audio' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    // Distinguish ADTS AAC vs MP3 frame sync heuristically.
    if ((bytes[1] & 0x06) === 0x00) {
      return { mimeType: 'audio/aac', extension: 'aac', kind: 'audio' };
    }
    return { mimeType: 'audio/mpeg', extension: 'mp3', kind: 'audio' };
  }
  if (asciiSlice(bytes, 0, 4) === 'RIFF' && asciiSlice(bytes, 8, 12) === 'WAVE') {
    return { mimeType: 'audio/wav', extension: 'wav', kind: 'audio' };
  }
  if (asciiSlice(bytes, 0, 4) === 'OggS') {
    return { mimeType: 'audio/ogg', extension: 'ogg', kind: 'audio' };
  }
  if (asciiSlice(bytes, 0, 4) === 'fLaC') {
    return { mimeType: 'audio/flac', extension: 'flac', kind: 'audio' };
  }

  // Video / containers
  if (asciiSlice(bytes, 0, 4) === 'RIFF' && asciiSlice(bytes, 8, 12) === 'AVI ') {
    return { mimeType: 'video/x-msvideo', extension: 'avi', kind: 'video' };
  }
  if (startsWithBytes(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    const header = asciiSlice(bytes, 0, Math.min(bytes.length, 64)).toLowerCase();
    if (header.includes('webm')) {
      return { mimeType: 'video/webm', extension: 'webm', kind: 'video' };
    }
    return { mimeType: 'video/x-matroska', extension: 'mkv', kind: 'video' };
  }
  if (asciiSlice(bytes, 4, 8) === 'ftyp') {
    const brand = asciiSlice(bytes, 8, 12).toLowerCase();
    const compat = asciiSlice(bytes, 12, Math.min(bytes.length, 32)).toLowerCase();
    if (brand === 'avif' || brand === 'avis' || ((brand === 'mif1' || brand === 'msf1') && compat.includes('avif'))) {
      return { mimeType: 'image/avif', extension: 'avif', kind: 'image' };
    }
    if (brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'hevx') {
      return { mimeType: 'image/heic', extension: 'heic', kind: 'image' };
    }
    if (brand === 'm4a ' || brand === 'm4b ') {
      return { mimeType: 'audio/mp4', extension: 'm4a', kind: 'audio' };
    }
    if (brand === 'qt  ') {
      return { mimeType: 'video/quicktime', extension: 'mov', kind: 'video' };
    }
    if (brand.startsWith('3g')) {
      return { mimeType: 'video/3gpp', extension: '3gp', kind: 'video' };
    }
    return { mimeType: 'video/mp4', extension: 'mp4', kind: 'video' };
  }

  // Text / HTML error page / SVG detection
  const prefix = asciiSlice(bytes, 0, Math.min(bytes.length, 256)).trimStart().toLowerCase();
  if (prefix.startsWith('<svg') || (prefix.startsWith('<?xml') && prefix.includes('<svg'))) {
    return { mimeType: 'image/svg+xml', extension: 'svg', kind: 'image' };
  }
  if (prefix.startsWith('<!doctype html') || prefix.startsWith('<html')) {
    return { mimeType: 'text/html', extension: 'html', kind: 'html' };
  }

  return null;
}

export function extMatchesMagic(ext: string, detected: DetectedFormat): boolean {
  const clean = ext.toLowerCase().replace(/^\./, '');
  if (!clean) return true;
  if (detected.kind === 'html') return false;
  if (clean === detected.extension) return true;
  // Common aliases
  const jpegAliases = new Set(['jpg', 'jpeg', 'jpe']);
  if (jpegAliases.has(clean) && detected.mimeType === 'image/jpeg') return true;
  const mp4AudioAliases = new Set(['m4a', 'mp4', 'm4b']);
  if (mp4AudioAliases.has(clean) && (detected.mimeType === 'audio/mp4' || detected.mimeType === 'video/mp4')) {
    return true;
  }
  if (clean === 'mov' && detected.mimeType === 'video/mp4') return true;
  if (clean === 'm4v' && detected.mimeType === 'video/mp4') return true;
  if (clean === 'opus' && detected.mimeType === 'audio/ogg') return true;
  if (clean === 'oga' && detected.mimeType === 'audio/ogg') return true;
  if (clean === 'avif' && detected.mimeType === 'image/avif') return true;
  return false;
}
