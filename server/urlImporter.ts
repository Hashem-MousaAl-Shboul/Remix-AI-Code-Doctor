import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import type { ParsedUploadResult } from './projectParser.ts';
import { extractFromIndividualFiles, extractFromZipBuffer } from './projectParser.ts';
import { MAX_ARCHIVE_BYTES, MAX_TOTAL_EXTRACTED_BYTES } from './security.ts';

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const zoneIdx = ip.indexOf('%');
  const normalized = (zoneIdx >= 0 ? ip.slice(0, zoneIdx) : ip).replace(/^\[|\]$/g, '').trim().toLowerCase();
  if (net.isIPv4(normalized)) {
    return isPrivateOrReservedIpv4(normalized);
  }
  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '::1' || normalized === '0:0:0:0:0:0:0:0' || normalized === '0:0:0:0:0:0:0:1') {
      return true;
    }
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice('::ffff:'.length);
      if (net.isIPv4(mapped)) return isPrivateOrReservedIpv4(mapped);
    }
    if (normalized.startsWith('::') && net.isIPv4(normalized.slice(2))) {
      return isPrivateOrReservedIpv4(normalized.slice(2));
    }
    if (
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') || // unique local fc00::/7
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb') || // link-local fe80::/10
      normalized.startsWith('ff') || // multicast ff00::/8
      normalized.startsWith('100::') || // discard-only 100::/64
      normalized.startsWith('64:ff9b:') || // NAT64 64:ff9b::/96
      normalized.startsWith('2001:db8:') || // documentation
      normalized.startsWith('2001:0:') || // Teredo
      normalized.startsWith('2002:') // 6to4
    ) {
      return true;
    }
    return false;
  }
  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  if (rawUrl.length > 2048) {
    throw new Error('Project URL is too long.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid project URL. Please enter a valid https:// or http:// link.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only https:// and http:// links are permitted.');
  }

  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new Error('Only standard HTTP (80) and HTTPS (443) ports are allowed.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials in URLs are not allowed.');
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Local or private network URLs cannot be imported.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private or loopback IP addresses are blocked for security.');
    }
    return parsed;
  }

  let resolved: { address: string }[];
  try {
    resolved = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Could not resolve host "${host}". Check the URL and try again.`);
  }

  if (!resolved || resolved.length === 0) {
    throw new Error(`No DNS records found for "${host}".`);
  }

  for (const record of resolved) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error(`Resolved address for "${host}" is private/reserved and blocked for security.`);
    }
  }

  return parsed;
}

async function readResponseWithLimit(res: Response, maxBytes: number): Promise<Buffer> {
  const contentLengthHeader = res.headers.get('content-length');
  if (contentLengthHeader) {
    const expected = Number(contentLengthHeader);
    if (!Number.isNaN(expected) && expected > maxBytes) {
      throw new Error(`Remote resource exceeds ${(maxBytes / (1024 * 1024)).toFixed(0)} MB limit.`);
    }
  }

  const reader = res.body?.getReader();
  if (!reader) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error(`Remote resource exceeds ${(maxBytes / (1024 * 1024)).toFixed(0)} MB limit.`);
    }
    return Buffer.from(ab);
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Remote resource exceeds ${(maxBytes / (1024 * 1024)).toFixed(0)} MB limit.`);
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks);
}

async function safeFetchPublic(
  initialUrl: string,
  options: { maxBytes: number; accept?: string }
): Promise<{ finalUrl: URL; status: number; contentType: string; buffer: Buffer }> {
  let currentUrl = await assertSafePublicUrl(initialUrl);

  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      headers: {
        'User-Agent': 'AI-Code-Doctor/1.0',
        Accept: options.accept ?? '*/*',
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) {
        throw new Error(`Redirect (${res.status}) missing Location header.`);
      }
      const nextTarget = new URL(loc, currentUrl).toString();
      currentUrl = await assertSafePublicUrl(nextTarget);
      continue;
    }

    if (!res.ok) {
      throw new Error(`Failed to fetch URL (HTTP ${res.status}).`);
    }

    const buffer = await readResponseWithLimit(res, options.maxBytes);
    return {
      finalUrl: currentUrl,
      status: res.status,
      contentType: (res.headers.get('content-type') || '').toLowerCase(),
      buffer,
    };
  }

  throw new Error('Too many redirects while fetching project URL.');
}

function parseGitHubUrl(parsed: URL): { owner: string; repo: string; branch?: string } | null {
  if (parsed.hostname.toLowerCase() !== 'github.com') return null;
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length < 2) return null;

  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    return null;
  }

  let branch: string | undefined;
  if (parts[2] === 'tree' && parts[3] && /^[A-Za-z0-9_./-]+$/.test(parts[3])) {
    branch = parts.slice(3).join('/');
  }
  return { owner, repo, branch };
}

function extractSameOriginAssetUrls(html: string, baseUrl: URL): string[] {
  const urls = new Set<string>();
  const attrRegex = /(?:src|href)=["']([^"'#]+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = attrRegex.exec(html)) !== null) {
    const raw = m[1].trim();
    if (!raw || raw.startsWith('data:') || raw.startsWith('javascript:') || raw.startsWith('mailto:')) {
      continue;
    }
    try {
      const resolved = new URL(raw, baseUrl);
      if (resolved.origin !== baseUrl.origin) continue;
      const ext = path.posix.extname(resolved.pathname).toLowerCase();
      if (
        ['.js', '.mjs', '.ts', '.tsx', '.jsx', '.css', '.json', '.webmanifest'].includes(ext) ||
        resolved.pathname.endsWith('/manifest.json')
      ) {
        urls.add(resolved.toString());
      }
    } catch {
      // ignore malformed URL references inside HTML
    }
    if (urls.size >= 14) break;
  }
  return Array.from(urls);
}

export interface ImportedUrlProject {
  projectName: string;
  sourceKind: 'github' | 'zip' | 'website';
  resolvedUrl: string;
  parsed: ParsedUploadResult;
}

export async function importProjectFromUrl(
  rawUrl: string,
  ignoredDirs: string[],
  excludeSecrets: boolean
): Promise<ImportedUrlProject> {
  const safeInitial = await assertSafePublicUrl(rawUrl);

  // 1. GitHub repository URL -> fetch repository archive
  const gh = parseGitHubUrl(safeInitial);
  if (gh) {
    const zipApiUrl = gh.branch
      ? `https://api.github.com/repos/${gh.owner}/${gh.repo}/zipball/${encodeURIComponent(gh.branch)}`
      : `https://api.github.com/repos/${gh.owner}/${gh.repo}/zipball`;

    const fetched = await safeFetchPublic(zipApiUrl, {
      maxBytes: MAX_ARCHIVE_BYTES,
      accept: 'application/vnd.github+json',
    });
    const parsed = extractFromZipBuffer(fetched.buffer, ignoredDirs, excludeSecrets);
    if (parsed.files.size === 0) {
      throw new Error('No readable source files were found inside the GitHub repository.');
    }
    return {
      projectName: `${gh.owner}-${gh.repo}`,
      sourceKind: 'github',
      resolvedUrl: safeInitial.toString(),
      parsed,
    };
  }

  // 2. Direct ZIP URL or Live Website URL
  const fetched = await safeFetchPublic(safeInitial.toString(), {
    maxBytes: MAX_ARCHIVE_BYTES,
  });

  const isZipMagic =
    fetched.buffer.length >= 4 && fetched.buffer[0] === 0x50 && fetched.buffer[1] === 0x4b;
  const isZipContent =
    fetched.contentType.includes('application/zip') ||
    fetched.contentType.includes('application/x-zip-compressed') ||
    fetched.finalUrl.pathname.toLowerCase().endsWith('.zip') ||
    isZipMagic;

  if (isZipContent) {
    const parsed = extractFromZipBuffer(fetched.buffer, ignoredDirs, excludeSecrets);
    if (parsed.files.size === 0) {
      throw new Error('No readable source files were found inside the remote ZIP archive.');
    }
    const baseName = path.posix.basename(fetched.finalUrl.pathname).replace(/\.zip$/i, '') || fetched.finalUrl.hostname;
    return {
      projectName: baseName,
      sourceKind: 'zip',
      resolvedUrl: fetched.finalUrl.toString(),
      parsed,
    };
  }

  // 3. Live Website / Web App HTML + same-origin scripts/styles/manifest
  const html = fetched.buffer.toString('utf8');
  const inputs: { originalname: string; buffer: Buffer }[] = [
    { originalname: 'index.html', buffer: Buffer.from(html, 'utf8') },
  ];

  const assetUrls = extractSameOriginAssetUrls(html, fetched.finalUrl);
  const CONCURRENCY = 5;
  let cumulativeBytes = fetched.buffer.byteLength;
  for (let i = 0; i < assetUrls.length; i += CONCURRENCY) {
    if (cumulativeBytes >= MAX_TOTAL_EXTRACTED_BYTES) break;
    const batch = assetUrls.slice(i, i + CONCURRENCY);
    const settled = await Promise.allSettled(
      batch.map(async (assetUrl) => {
        const assetRes = await safeFetchPublic(assetUrl, { maxBytes: 2 * 1024 * 1024 });
        const assetPath = new URL(assetUrl).pathname.replace(/^\/+/, '') || 'asset.txt';
        return { originalname: assetPath, buffer: assetRes.buffer };
      })
    );
    for (const item of settled) {
      if (item.status === 'fulfilled') {
        if (cumulativeBytes + item.value.buffer.byteLength > MAX_TOTAL_EXTRACTED_BYTES) {
          break;
        }
        cumulativeBytes += item.value.buffer.byteLength;
        inputs.push(item.value);
      }
    }
  }

  const parsed = extractFromIndividualFiles(inputs, ignoredDirs, excludeSecrets);
  if (parsed.files.size === 0) {
    throw new Error('Could not extract readable source files from the target URL.');
  }

  return {
    projectName: fetched.finalUrl.hostname,
    sourceKind: 'website',
    resolvedUrl: fetched.finalUrl.toString(),
    parsed,
  };
}
