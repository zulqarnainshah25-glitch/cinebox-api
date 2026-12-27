import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  DEFAULT_CURATED_AD_DOMAIN_SET,
  isAdRequestUrl,
  isPrivateOrReservedIp,
  parseHostsTextIntoSet,
  rewriteEmbedHtmlWithAdBlocker,
  validateProxyTargetUrl,
} from '../src/utils/adblockEngine';

let activeBlocklistSet: Set<string> = new Set(DEFAULT_CURATED_AD_DOMAIN_SET);

try {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const assetPath = path.resolve(process.cwd(), 'android/app/src/main/assets/adblock_domains.txt');
  if (fs.existsSync(assetPath)) {
    const text = fs.readFileSync(assetPath, 'utf8');
    activeBlocklistSet = parseHostsTextIntoSet(text, DEFAULT_CURATED_AD_DOMAIN_SET);
  }
} catch {}

export default async function (req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, X-Requested-With');
    res.status(204).end();
    return;
  }

  const url = new URL(req.url || '', `https://${req.headers.host}`);
  const pathname = url.pathname.toLowerCase();

  if (pathname === '/api/health') {
    return res.json({ ok: true, version: '1.0.14', blocklistSize: activeBlocklistSet.size });
  }

  const rawTarget = url.searchParams.get('url') || '';
  const validation = validateProxyTargetUrl(rawTarget);
  if (!validation.valid) {
    return res.status(400).json({ error: 'Invalid or disallowed target URL', reason: validation.reason });
  }

  if (isAdRequestUrl(validation.normalizedUrl, activeBlocklistSet)) {
    res.setHeader('X-Cinebox-Adblock', 'blocked');
    return res.status(204).end();
  }

  try {
    const upstream = await fetch(validation.normalizedUrl, {
      method: req.method,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
      },
      body: req.method === 'POST' ? req.body : undefined,
    });

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('X-Cinebox-Adblock', 'filtered');

    if (contentType.toLowerCase().includes('text/html')) {
      const html = await upstream.text();
      const { html: cleanHtml } = rewriteEmbedHtmlWithAdBlocker(html, validation.normalizedUrl, '/api/adblock-proxy', activeBlocklistSet);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(upstream.status).send(cleanHtml);
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', contentType);
    return res.status(upstream.status).send(buf);
  } catch (err: any) {
    return res.status(502).json({ error: 'Proxy fetch failed' });
  }
}
