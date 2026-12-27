const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const CURATED_AD_DOMAINS: readonly string[] = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'googletagmanager.com',
  'google-analytics.com',
  'amazon-adsystem.com',
  'adnxs.com',
  'rubiconproject.com',
  'pubmatic.com',
  'openx.net',
  'criteo.com',
  'smartadserver.com',
  'mgid.com',
  'revcontent.com',
  'adskeeper.com',
  'bidgear.com',
  'adsterra.com',
  'adcash.com',
  'popads.net',
  'popcash.net',
  'propellerads.com',
  'onclickads.net',
  'onclickperformance.com',
  'acscdn.com',
  'exoclick.com',
  'juicyads.com',
  'tsyndicate.com',
  'rtmark.net',
  'histats.com',
  's10.histats.com',
  'sstatic1.histats.com',
  'trafficjunky.net',
  'clickadu.com',
  'hilltopads.net',
  'hilltopads.com',
  'admaven.com',
  'galaksion.com',
  'a-ads.com',
  'outbrain.com',
  'taboola.com',
  'mc.yandex.ru',
  'mc.yandex.com',
  'bnhtml.com',
  'roudodu.com',
  'cdn4ads.com',
  'adsco.re',
  'pushame.com',
  'notix.io',
  'tagivi.com',
  'intellipopup.com',
  'adplox.com',
  'rapidadexchange.com',
  'usrpubtrck.com',
  'whos.amung.us',
  'widgets.amung.us',
  'profitablecpmrate.com',
  'highperformanceformat.com',
  'effectiveratecpm.com',
  'monetag.com',
  'alwingulla.com',
  'pubfuture.com',
  'in-page-push.com',
  'clarity.ms',
  'scripts.clarity.ms',
  'rc91gizcl1njbiw.cfd',
  'lhchjg2369ymgg.rest',
  '3omcbggo6pw6x3bn92rlehmtu88b.cfd',
  'ghzfcfwj4ggcqqv7q3lu4rquy.rest',
  'umami.vidfast.vc',
  'umami.vidcore.net',
  'mklwfufdtjbwl.online',
  'jvaxzufsyldqj.space',
  'd3mr7y154d2qg5.cloudfront.net',
  'rxqgeccsz.com',
  'gowwtsfqlwyfxn.com',
  'alchemmauls.com',
  '1414.hexa.su',
  'unfortunatelyejectinflected.com',
  'lahochat.com',
  'createlouisville.org',
  'llvpn.com',
  'luugy.com',
  'h76hvyk7zr531h9.rest',
  'cloudflareinsights.com',
  'static.cloudflareinsights.com',
];

const AD_DOMAIN_SET = new Set(CURATED_AD_DOMAINS);

const SAFE_HOST_ALLOWLIST = new Set([
  'tmdb.org',
  'api.themoviedb.org',
  'image.tmdb.org',
  'supabase.co',
  'vidsrc.sh',
  'vidsrc.me',
  'vidsrc.su',
  'vidsrc.buzz',
  'vidsrc.xyz',
  'vidsrc.cc',
  'vidsrc.to',
  'stellarconductornexus.com',
  'cloudnestra.com',
  'videm.buzz',
  'vidcore.io',
  'vidcore.net',
  'vidlink.pro',
  'vidfast.vc',
  'vidfast.pro',
  'vidfast.in',
  'vidfast.io',
  'vidfast.me',
  'vidfast.net',
  'vidfast.pm',
  'vidfast.xyz',
  'vidfast.bz',
  'vidy.st',
  'www.vidy.st',
  'vidrift.net',
  'embed.vidrift.net',
  'vidnest.pro',
  'vidnest.fun',
  'nxsha.space',
  'vidrock.net',
  'primesrc.me',
  '2embed.stream',
  'cinemaos.tech',
  'nontongo.win',
  'www.nontongo.win',
  'modiplay.xyz',
  'rozgarlelo.modiplay.xyz',
  'xpass.top',
  'play.xpass.top',
  '111movies.net',
  'rivestream.app',
  'www.rivestream.app',
  'frembed.uno',
  '2embed.cc',
  'www.2embed.cc',
  'streamsrcs.2embed.cc',
  '2embed.skin',
  'www.2embed.skin',
  '2vcdn.skin',
  'youtube.com',
  'www.youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'cdn.jsdelivr.net',
  'cdnjs.cloudflare.com',
]);

function isPrivateOrReservedIpv4(ip: string): boolean {
  const m = ip.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIp(rawIp: string): boolean {
  if (!rawIp) return true;
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) return isPrivateOrReservedIpv4(ip);
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice('::ffff:'.length);
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(mapped)) return isPrivateOrReservedIpv4(mapped);
  }
  return (
    ip === '::' ||
    ip === '::1' ||
    ip === '0:0:0:0:0:0:0:1' ||
    ip.startsWith('fc') ||
    ip.startsWith('fd') ||
    ip.startsWith('fe80') ||
    ip.startsWith('ff')
  );
}

function validateProxyTargetUrl(rawUrl: string): { valid: boolean; normalizedUrl: string; reason?: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || trimmed.length > 2048) {
    return { valid: false, normalizedUrl: '', reason: 'invalid-length' };
  }
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol !== 'http:' && protocol !== 'https:') {
      return { valid: false, normalizedUrl: '', reason: 'disallowed-protocol' };
    }
    if (parsed.username || parsed.password) {
      return { valid: false, normalizedUrl: '', reason: 'credentials-disallowed' };
    }
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.arpa')
    ) {
      return { valid: false, normalizedUrl: '', reason: 'internal-hostname' };
    }
    if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host) || host.includes(':') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
      if (isPrivateOrReservedIp(host)) {
        return { valid: false, normalizedUrl: '', reason: 'private-ip' };
      }
    }
    return { valid: true, normalizedUrl: parsed.toString() };
  } catch {
    return { valid: false, normalizedUrl: '', reason: 'malformed-url' };
  }
}

function isAdDomain(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!h || SAFE_HOST_ALLOWLIST.has(h)) return false;
  if (AD_DOMAIN_SET.has(h)) return true;
  const parts = h.split('.');
  for (let i = 1; i < parts.length - 1; i += 1) {
    const suffix = parts.slice(i).join('.');
    if (AD_DOMAIN_SET.has(suffix) && !SAFE_HOST_ALLOWLIST.has(suffix)) return true;
  }
  return /\.(u08|olfm|uqa9)$/.test(h);
}

function isAdRequestUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('vbscript:') || lower.startsWith('data:text/html')) {
    return true;
  }
  try {
    const parsed = new URL(lower.startsWith('//') ? `https:${trimmed}` : trimmed);
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (isAdDomain(host)) return true;
    const pq = `${parsed.pathname}${parsed.search}`.toLowerCase();
    return (
      pq.includes('/popunder') ||
      pq.includes('/pop.js') ||
      pq.includes('/suv5.js') ||
      pq.includes('/aclib.js') ||
      pq.includes('/adserver') ||
      pq.includes('disable-devtool') ||
      pq.includes('/vast.js') ||
      pq.includes('/vast.xml') ||
      pq.includes('/vmap.xml') ||
      pq.includes('popundersperip')
    );
  } catch {
    return false;
  }
}

function buildMinimalHeadAdblockScript(targetUrl: string): string {
  let targetOrigin = '';
  let targetPath = '/';
  try {
    const u = new URL(targetUrl);
    targetOrigin = u.origin;
    targetPath = `${u.pathname}${u.search}${u.hash}` || '/';
  } catch {
    targetOrigin = '';
  }

  return `<script data-cinebox-adblock="1">
(function(){
  if (window.__cineboxProxyShieldInstalled) return;
  window.__cineboxProxyShieldInstalled = true;
  var TARGET_ORIGIN = ${JSON.stringify(targetOrigin)};
  var TARGET_PATH = ${JSON.stringify(targetPath)};
  var AD_DOMAINS = ${JSON.stringify(CURATED_AD_DOMAINS)};
  var AD_SET = new Set(AD_DOMAINS);

  if (TARGET_ORIGIN && location.pathname.indexOf('/api/adblock-proxy') === 0) {
    try { window.history.replaceState(window.history.state, '', TARGET_PATH); } catch (e) {}
  }

  function reportBlocked(url, kind) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'CINEBOX_AD_BLOCKED', url: String(url || ''), kind: String(kind || 'popup') }, '*');
      }
    } catch (e) {}
  }

  function isAdHost(h) {
    if (!h) return false;
    var host = h.toLowerCase().replace(/\\.$/, '');
    if (AD_SET.has(host)) return true;
    var parts = host.split('.');
    for (var i = 1; i < parts.length - 1; i++) {
      if (AD_SET.has(parts.slice(i).join('.'))) return true;
    }
    return /\\.(u08|olfm|uqa9)$/.test(host);
  }

  function isAdUrl(raw) {
    if (!raw || typeof raw !== 'string') return false;
    var l = raw.trim().toLowerCase();
    if (!l) return false;
    if (l.indexOf('javascript:') === 0 || l.indexOf('vbscript:') === 0 || l.indexOf('data:text/html') === 0) return true;
    try {
      var u = new URL(raw, TARGET_ORIGIN || location.href);
      if (isAdHost(u.hostname)) return true;
      var pq = (u.pathname + u.search).toLowerCase();
      return pq.indexOf('disable-devtool') !== -1 || pq.indexOf('/popunder') !== -1 || pq.indexOf('/pop.js') !== -1 || pq.indexOf('/vast.') !== -1 || pq.indexOf('/vmap.xml') !== -1;
    } catch (e) {}
    return false;
  }

  function isAllowedHost(raw) {
    try {
      var u = new URL(raw, TARGET_ORIGIN || location.href);
      var h = u.hostname.toLowerCase();
      if (h === location.hostname.toLowerCase()) return true;
      if (TARGET_ORIGIN && u.origin === TARGET_ORIGIN) return true;
      return (
        h.indexOf('vidsrc') !== -1 || h.indexOf('vidlink') !== -1 || h.indexOf('vidfast') !== -1 ||
        h.indexOf('cloudnestra') !== -1 || h.indexOf('stellarconductornexus') !== -1 ||
        h.indexOf('2embed') !== -1 || h.indexOf('youtube') !== -1 || h.indexOf('youtu.be') !== -1 ||
        h.indexOf('nxsha') !== -1 || h.indexOf('r2.cloudflarestorage.com') !== -1 ||
        h.indexOf('googleusercontent.com') !== -1 || h.indexOf('workers.dev') !== -1
      );
    } catch (e) {}
    return false;
  }

  var blockedOpen = function(u) { reportBlocked(u || 'about:blank', 'popup'); return null; };
  try { Object.defineProperty(window, 'open', { value: blockedOpen, writable: false, configurable: false }); }
  catch (e) { try { window.open = blockedOpen; } catch (e2) {} }

  try {
    if (window.Location && Location.prototype) {
      var origAssign = Location.prototype.assign;
      var origReplace = Location.prototype.replace;
      if (typeof origAssign === 'function') {
        Location.prototype.assign = function(url) {
          if (isAdUrl(String(url || ''))) { reportBlocked(url, 'redirect'); return; }
          return origAssign.apply(this, arguments);
        };
      }
      if (typeof origReplace === 'function') {
        Location.prototype.replace = function(url) {
          if (isAdUrl(String(url || ''))) { reportBlocked(url, 'redirect'); return; }
          return origReplace.apply(this, arguments);
        };
      }
    }
  } catch (e) {}

  document.addEventListener('click', function(ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest('a') : null;
    if (!a) return;
    var href = a.getAttribute('href') || a.href || '';
    var target = (a.getAttribute('target') || '').toLowerCase();
    if (isAdUrl(href) || (target === '_blank' && !isAllowedHost(href))) {
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      reportBlocked(href || 'anchor-popup', 'popup');
    }
  }, true);

  function hideScamOverlay(node) {
    if (!node || node.nodeType !== 1) return;
    var tag = (node.tagName || '').toUpperCase();
    if (tag === 'BODY' || tag === 'HTML' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'VIDEO' || tag === 'IFRAME' || tag === 'BUTTON') return;
    try {
      if (node.querySelector && node.querySelector('video, canvas, iframe')) return;
      var txt = (node.textContent || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\\s+/g, ' ').trim();
      if (!txt || txt.length > 3000 || /select\\s+a\\s+server|select\\s+server/i.test(txt)) return;
      if (
        (txt.indexOf("confirm you're not a robot") !== -1 || txt.indexOf('confirm you are not a robot') !== -1) &&
        (txt.indexOf('enter the verification code') !== -1 || txt.indexOf('verification code') !== -1)
      ) {
        reportBlocked('overlay://fake-verification', 'dom-node');
        node.style.setProperty('display', 'none', 'important');
        node.style.setProperty('pointer-events', 'none', 'important');
        node.style.setProperty('visibility', 'hidden', 'important');
      }
    } catch (e) {}
  }

  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(function(muts) {
      for (var i = 0; i < muts.length; i++) {
        var added = muts[i].addedNodes || [];
        for (var j = 0; j < added.length; j++) hideScamOverlay(added[j]);
      }
    }).observe(document.documentElement || document, { childList: true, subtree: true });
  }
})();
</script>`;
}

function rewriteProxiedHtml(html: string, targetUrl: string): string {
  let targetOrigin = '';
  let baseHref = targetUrl;
  try {
    const parsed = new URL(targetUrl);
    targetOrigin = parsed.origin;
    baseHref = new URL('.', parsed).toString();
  } catch {
    baseHref = targetUrl;
  }

  const resolveAgainstTarget = (raw: string): string => {
    const t = raw.trim();
    if (!t) return '';
    if (t.startsWith('//')) return `https:${t}`;
    if (t.startsWith('/') && targetOrigin) return `${targetOrigin}${t}`;
    try {
      return new URL(t, targetUrl).toString();
    } catch {
      return t;
    }
  };

  let out = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (full, attrs: string, body: string) => {
    const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (srcMatch) {
      const rawSrc = srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? '';
      const absSrc = resolveAgainstTarget(rawSrc);
      if (/disable-devtool/i.test(absSrc) || isAdRequestUrl(absSrc)) {
        return '<!-- cinebox-adblock: stripped script -->';
      }
      return full;
    }
    if (body && /DisableDevtool|disable-devtool|acscdn\.com|popads\.net|tagivi\.com|intellipopup\.com/i.test(body)) {
      return '<!-- cinebox-adblock: neutralized inline script -->';
    }
    return full;
  });

  const scriptlet = buildMinimalHeadAdblockScript(targetUrl);
  const hasBase = /<base\b/i.test(out);
  const headInjection = hasBase
    ? `${scriptlet}\n`
    : `<base href="${baseHref.replace(/"/g, '&quot;')}">\n${scriptlet}\n`;

  if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/<head([^>]*)>/i, `<head$1>\n${headInjection}`);
  } else if (/<html[^>]*>/i.test(out)) {
    out = out.replace(/<html([^>]*)>/i, `<html$1><head>${headInjection}</head>`);
  } else {
    out = `${headInjection}${out}`;
  }

  return out;
}

export default async function handler(req: any, res: any): Promise<void> {
  try {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, X-Requested-With');
    res.removeHeader?.('X-Frame-Options');
    res.removeHeader?.('Content-Security-Policy');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    const hostHeader = req.headers?.host || 'localhost';
    const url = new URL(req.url || '', `https://${hostHeader}`);
    const pathname = url.pathname.toLowerCase();

    if (pathname === '/api/health' || url.searchParams.get('health') === '1') {
      res.status(200).json({ ok: true, version: '1.0.19', blocklistSize: AD_DOMAIN_SET.size });
      return;
    }

    const rawTarget = url.searchParams.get('url') || '';
    const validation = validateProxyTargetUrl(rawTarget);
    if (!validation.valid) {
      res.status(400).json({ error: 'Invalid or disallowed target URL', reason: validation.reason });
      return;
    }

    if (isAdRequestUrl(validation.normalizedUrl)) {
      res.setHeader('X-Cinebox-Adblock', 'blocked');
      res.status(204).end();
      return;
    }

    const refParam = url.searchParams.get('ref') || '';
    const fetchHeaders: Record<string, string> = { 'User-Agent': CHROME_UA };
    if (refParam && /^https?:\/\//i.test(refParam)) {
      fetchHeaders.Referer = refParam;
    }

    const upstream = await fetch(validation.normalizedUrl, {
      method: req.method || 'GET',
      headers: fetchHeaders,
      body: req.method === 'POST' ? req.body : undefined,
      signal: AbortSignal.timeout(10000),
    });

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    res.setHeader('X-Cinebox-Adblock', 'filtered');

    if (contentType.toLowerCase().includes('text/html')) {
      const html = await upstream.text();
      const cleanHtml = rewriteProxiedHtml(html, validation.normalizedUrl);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.status(upstream.status).send(cleanHtml);
      return;
    }

    const buf = new Uint8Array(await upstream.arrayBuffer());
    res.setHeader('Content-Type', contentType);
    res.status(upstream.status).send(typeof Buffer !== 'undefined' ? Buffer.from(buf) : buf);
  } catch (err: any) {
    try {
      res.status(502).json({ error: 'Proxy fetch failed', detail: err?.message || 'Unknown error' });
    } catch {
      // ignore response write failure
    }
  }
}
