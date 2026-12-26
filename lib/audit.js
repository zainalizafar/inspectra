'use strict';
/**
 * Website fetching + audit scoring.
 *
 * Safety: only http/https, DNS is resolved first and every address is
 * checked against private/reserved ranges (SSRF protection), the connection
 * is made to the validated IP (no DNS-rebinding window), redirects are
 * re-validated hop by hop, and responses are capped by time and size.
 *
 * Honesty note: the Speed score is measured from server response time,
 * page weight and asset counts. It is NOT a Google Lighthouse score.
 */
const http = require('http');
const https = require('https');
const dns = require('dns').promises;
const net = require('net');

const TIMEOUT_MS = 10000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fe8') || lower.startsWith('fe9') ||
        lower.startsWith('fea') || lower.startsWith('feb')) return true; // link-local
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local
    const mapped = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return false;
  }
  return true; // unknown format: refuse
}

async function resolvePublic(hostname) {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('That address is not a public website.');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('That address is not a public website.');
    return host;
  }
  let records;
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('Could not find that website. Check the address and try again.');
  }
  if (!records.length) throw new Error('Could not find that website. Check the address and try again.');
  for (const record of records) {
    if (isPrivateIp(record.address)) throw new Error('That address is not a public website.');
  }
  return records[0].address;
}

function fetchOnce(url, ip) {
  return new Promise((resolve, reject) => {
    const isHttps = url.protocol === 'https:';
    const lib = isHttps ? https : http;
    const started = Date.now();
    let firstByteMs = null;
    let settled = false;
    let deadline;
    const done = (fn, value) => { if (!settled) { settled = true; clearTimeout(deadline); fn(value); } };
    const req = lib.request({
      host: ip,
      port: url.port || (isHttps ? 443 : 80),
      path: url.pathname + url.search,
      method: 'GET',
      servername: isHttps ? url.hostname : undefined,
      headers: {
        Host: url.host,
        'User-Agent': 'Inspectra/1.0 (+website audit)',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Encoding': 'identity',
      },
      timeout: TIMEOUT_MS,
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        if (firstByteMs === null) firstByteMs = Date.now() - started;
        size += chunk.length;
        if (size > MAX_BYTES) {
          req.destroy();
          done(reject, new Error('That page is too large to audit.'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => done(resolve, {
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
        bytes: size,
        firstByteMs: firstByteMs === null ? Date.now() - started : firstByteMs,
        totalMs: Date.now() - started,
      }));
    });
    req.on('timeout', () => { req.destroy(); done(reject, new Error('That website took too long to respond.')); });
    req.on('error', () => done(reject, new Error('Could not load that website. It may be down or blocking automated checks.')));
    // Hard deadline covering DNS-validated connect + TLS + download.
    deadline = setTimeout(() => {
      req.destroy();
      done(reject, new Error('That website took too long to respond.'));
    }, TIMEOUT_MS);
    req.end();
  });
}

async function safeFetch(rawUrl) {
  let url = normalizeUrl(rawUrl);
  let redirects = 0;
  const started = Date.now();
  while (true) {
    const ip = await resolvePublic(url.hostname);
    const result = await fetchOnce(url, ip);
    if ([301, 302, 303, 307, 308].includes(result.status) && result.headers.location) {
      redirects += 1;
      if (redirects > MAX_REDIRECTS) throw new Error('That website redirects too many times.');
      url = new URL(result.headers.location, url);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('That website redirected somewhere unsupported.');
      continue;
    }
    return { ...result, finalUrl: url.toString(), redirects, wallMs: Date.now() - started };
  }
}

function normalizeUrl(raw) {
  let input = String(raw || '').trim();
  if (!input) throw new Error('Please enter a website address.');
  if (!/^https?:\/\//i.test(input)) input = 'https://' + input;
  let url;
  try { url = new URL(input); } catch { throw new Error('That does not look like a valid website address.'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http and https websites can be audited.');
  if (!url.hostname.includes('.') && !net.isIP(url.hostname)) {
    throw new Error('That does not look like a valid website address.');
  }
  return url;
}

/* ---------------- HTML parsing helpers ---------------- */

const count = (html, re) => (html.match(re) || []).length;
function attr(html, re) { const m = html.match(re); return m ? m[1].trim() : ''; }

const decodeEntities = (s) => s
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ');

function parsePage(html, finalUrl) {
  const title = decodeEntities(attr(html, /<title[^>]*>([^<]*)<\/title>/i));
  const metaDesc = attr(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)
    || attr(html, /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const images = html.match(/<img\b[^>]*>/gi) || [];
  const imagesWithAlt = images.filter((tag) => /alt\s*=\s*["'][^"']+["']/i.test(tag)).length;
  const links = html.match(/<a\b[^>]*href\s*=\s*["']([^"']+)["']/gi) || [];
  const hrefs = links.map((tag) => (tag.match(/href\s*=\s*["']([^"']+)["']/i) || [])[1] || '');
  const host = new URL(finalUrl).hostname;
  const internalLinks = hrefs.filter((h) => h.startsWith('/') || h.startsWith('#') || h.includes(host)).length;
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return {
    title,
    metaDesc,
    h1: count(html, /<h1\b/gi),
    h2: count(html, /<h2\b/gi),
    viewport: /<meta[^>]+name=["']viewport["']/i.test(html),
    lang: attr(html, /<html[^>]+lang=["']([^"']+)["']/i),
    charset: /<meta[^>]+charset/i.test(html),
    favicon: /rel=["'][^"']*icon[^"']*["']/i.test(html),
    canonical: /rel=["']canonical["']/i.test(html),
    ogTags: count(html, /property=["']og:/gi),
    themeColor: /name=["']theme-color["']/i.test(html),
    images: images.length,
    imagesWithAlt,
    scripts: count(html, /<script\b[^>]*src=/gi),
    stylesheets: count(html, /<link\b[^>]*rel=["']stylesheet["']/gi),
    internalLinks,
    externalLinks: hrefs.length - internalLinks,
    semantic: ['header', 'nav', 'main', 'footer'].filter((t) => new RegExp('<' + t + '\\b', 'i').test(html)).length,
    hasFooter: /<footer\b/i.test(html),
    contact: /(mailto:|tel:|contact|whatsapp)/i.test(html),
    social: /(facebook\.com|instagram\.com|twitter\.com|x\.com|linkedin\.com|youtube\.com)/i.test(html),
    mediaQueries: count(html, /@media/gi),
    fixedWidths: count(html, /width\s*:\s*(?:[5-9]\d\d|\d{4,})px/gi),
    responsiveImages: /img[^{]*\{[^}]*max-width\s*:\s*100%/i.test(html) || /srcset=/i.test(html),
    wordCount: text ? text.split(' ').length : 0,
    elements: count(html, /<[a-z][^>]*>/gi),
  };
}

/* ---------------- Scoring ---------------- */

function check(category, label, status, detail, fix, max) {
  const points = status === 'pass' ? max : status === 'warn' ? Math.round(max / 2) : 0;
  return { category, label, status, detail, fix, points, max };
}

function buildChecks(page, fetched) {
  const checks = [];
  const kb = Math.round(fetched.bytes / 1024);
  const assets = page.scripts + page.stylesheets + page.images;
  const https = fetched.finalUrl.startsWith('https://');
  const headers = fetched.headers;

  // Speed — measured response, weight and assets (not Lighthouse).
  checks.push(check('speed', 'Server response time',
    fetched.firstByteMs < 800 ? 'pass' : fetched.firstByteMs < 2000 ? 'warn' : 'fail',
    'First byte in ' + fetched.firstByteMs + ' ms, full page in ' + fetched.totalMs + ' ms.',
    'Use faster hosting, enable caching, or put the site behind a CDN.', 30));
  checks.push(check('speed', 'Page weight',
    kb < 500 ? 'pass' : kb < 1500 ? 'warn' : 'fail',
    'HTML document is about ' + kb + ' KB.',
    'Trim unused code, compress images and minify CSS/JS.', 25));
  checks.push(check('speed', 'Asset count',
    assets < 30 ? 'pass' : assets < 60 ? 'warn' : 'fail',
    assets + ' assets referenced (' + page.scripts + ' scripts, ' + page.stylesheets + ' stylesheets, ' + page.images + ' images).',
    'Bundle files, lazy-load images and remove plugins you do not use.', 20));
  checks.push(check('speed', 'Compression',
    headers['content-encoding'] ? 'pass' : 'warn',
    headers['content-encoding'] ? 'Served with ' + headers['content-encoding'] + ' compression.' : 'No compression header detected.',
    'Enable gzip or Brotli compression on the server.', 15));
  checks.push(check('speed', 'Browser caching',
    headers['cache-control'] || headers.expires ? 'pass' : 'warn',
    headers['cache-control'] ? 'Cache-Control: ' + headers['cache-control'] : 'No cache headers detected.',
    'Set Cache-Control headers so returning visitors load the site faster.', 10));

  // Mobile
  checks.push(check('mobile', 'Mobile viewport',
    page.viewport ? 'pass' : 'fail',
    page.viewport ? 'Viewport meta tag found.' : 'No viewport meta tag — phones will zoom out and text will be tiny.',
    'Add <meta name="viewport" content="width=device-width, initial-scale=1">.', 35));
  checks.push(check('mobile', 'Responsive layout hints',
    page.mediaQueries > 0 ? 'pass' : 'warn',
    page.mediaQueries > 0 ? page.mediaQueries + ' media queries found in the page.' : 'No media queries found in the page HTML (they may live in external CSS).',
    'Use CSS media queries so the layout adapts to phone screens.', 25));
  checks.push(check('mobile', 'Fixed-width elements',
    page.fixedWidths === 0 ? 'pass' : page.fixedWidths < 4 ? 'warn' : 'fail',
    page.fixedWidths + ' large fixed pixel widths found in inline styles.',
    'Replace large fixed widths with max-width and percentages to avoid sideways scrolling.', 20));
  checks.push(check('mobile', 'Responsive images',
    page.images === 0 || page.responsiveImages ? 'pass' : 'warn',
    page.images === 0 ? 'No images on the page.' : page.responsiveImages ? 'Images scale with the screen.' : 'Images may overflow small screens.',
    'Add max-width: 100% for images or use srcset for different screen sizes.', 20));

  // SEO
  checks.push(check('seo', 'Page title',
    page.title && page.title.length >= 10 && page.title.length <= 65 ? 'pass' : page.title ? 'warn' : 'fail',
    page.title ? '"' + page.title + '" (' + page.title.length + ' characters).' : 'No <title> found.',
    'Write a clear title of 10–65 characters with your main keyword.', 20));
  checks.push(check('seo', 'Meta description',
    page.metaDesc && page.metaDesc.length >= 50 ? 'pass' : page.metaDesc ? 'warn' : 'fail',
    page.metaDesc ? page.metaDesc.length + ' characters.' : 'No meta description — Google will guess your search snippet.',
    'Add a 50–160 character meta description that sells the click.', 20));
  checks.push(check('seo', 'Main heading (H1)',
    page.h1 === 1 ? 'pass' : page.h1 > 1 ? 'warn' : 'fail',
    page.h1 + ' H1 heading(s) found.',
    'Use exactly one H1 that states what the page is about.', 15));
  checks.push(check('seo', 'Heading structure',
    page.h2 > 0 ? 'pass' : 'warn',
    page.h2 + ' H2 subheading(s) found.',
    'Break content into sections with H2 subheadings.', 10));
  checks.push(check('seo', 'Image alt text',
    page.images === 0 || page.imagesWithAlt === page.images ? 'pass'
      : page.imagesWithAlt >= page.images / 2 ? 'warn' : 'fail',
    page.imagesWithAlt + ' of ' + page.images + ' images have alt text.',
    'Describe every meaningful image in its alt attribute.', 15));
  checks.push(check('seo', 'Canonical & social tags',
    page.canonical && page.ogTags >= 2 ? 'pass' : page.canonical || page.ogTags ? 'warn' : 'fail',
    (page.canonical ? 'Canonical set. ' : 'No canonical link. ') + page.ogTags + ' Open Graph tag(s).',
    'Add a canonical link and og:title / og:description / og:image for clean sharing.', 10));
  checks.push(check('seo', 'Internal links & language',
    page.internalLinks >= 3 && page.lang ? 'pass' : page.internalLinks || page.lang ? 'warn' : 'fail',
    page.internalLinks + ' internal link(s), language ' + (page.lang || 'not declared') + '.',
    'Link to your own important pages and declare <html lang="en">.', 10));

  // Design & Trust
  checks.push(check('design', 'HTTPS secure connection',
    https ? 'pass' : 'fail',
    https ? 'Served over HTTPS.' : 'Served over plain HTTP — browsers mark it "Not secure".',
    'Install an SSL certificate (free via Let\'s Encrypt) and redirect HTTP to HTTPS.', 25));
  checks.push(check('design', 'Favicon & branding',
    page.favicon ? 'pass' : 'warn',
    page.favicon ? 'Favicon found.' : 'No favicon — the browser tab shows a blank icon.',
    'Add a favicon so your brand shows in tabs and bookmarks.', 10));
  checks.push(check('design', 'Semantic structure',
    page.semantic >= 3 ? 'pass' : page.semantic >= 1 ? 'warn' : 'fail',
    page.semantic + ' of header/nav/main/footer landmarks found.',
    'Use semantic HTML landmarks for accessibility and cleaner code.', 15));
  checks.push(check('design', 'Contact & social proof',
    page.contact && page.social ? 'pass' : page.contact || page.social ? 'warn' : 'fail',
    (page.contact ? 'Contact route found. ' : 'No obvious contact route. ') + (page.social ? 'Social links found.' : 'No social links found.'),
    'Show a clear contact option and link your social profiles to build trust.', 20));
  const securityHeaders = ['x-content-type-options', 'x-frame-options', 'referrer-policy']
    .filter((h) => headers[h]).length;
  checks.push(check('design', 'Security headers',
    securityHeaders >= 2 ? 'pass' : securityHeaders === 1 ? 'warn' : 'fail',
    securityHeaders + ' of 3 common security headers present.',
    'Add X-Content-Type-Options, X-Frame-Options and Referrer-Policy headers.', 15));
  checks.push(check('design', 'Content depth',
    page.wordCount >= 300 ? 'pass' : page.wordCount >= 100 ? 'warn' : 'fail',
    'About ' + page.wordCount + ' words of visible text.',
    'Add helpful, original content — thin pages rarely convince visitors or Google.', 15));

  return checks;
}

const CATEGORY_LABELS = { speed: 'Speed', mobile: 'Mobile', seo: 'SEO', design: 'Design & Trust' };

function gradeFor(score) {
  return score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'F';
}

async function runAudit(rawUrl, settings) {
  const fetched = await safeFetch(rawUrl);
  if (fetched.status >= 400) {
    throw new Error('That website returned an error (HTTP ' + fetched.status + ').');
  }
  const page = parsePage(fetched.body, fetched.finalUrl);
  const allChecks = buildChecks(page, fetched);

  const categories = {};
  let weighted = 0;
  let weightTotal = 0;
  for (const key of Object.keys(CATEGORY_LABELS)) {
    const list = allChecks.filter((c) => c.category === key);
    const earned = list.reduce((s, c) => s + c.points, 0);
    const max = list.reduce((s, c) => s + c.max, 0);
    const score = max ? Math.round((earned / max) * 100) : 0;
    categories[key] = { label: CATEGORY_LABELS[key], score, enabled: settings.categories[key] !== false };
    if (categories[key].enabled) {
      const weight = Number(settings.weights[key]) || 0;
      weighted += score * weight;
      weightTotal += weight;
    }
  }
  const overall = weightTotal ? Math.round(weighted / weightTotal) : 0;

  const fixes = allChecks
    .filter((c) => c.status !== 'pass')
    .sort((a, b) => (b.max - b.points) - (a.max - a.points))
    .slice(0, 6)
    .map((c) => ({ label: c.label, category: CATEGORY_LABELS[c.category], status: c.status, fix: c.fix }));

  const enabledScores = Object.entries(categories).filter(([, v]) => v.enabled);
  const weakest = enabledScores.slice().sort((a, b) => a[1].score - b[1].score)[0];
  const strongest = enabledScores.slice().sort((a, b) => b[1].score - a[1].score)[0];
  const verdict =
    overall >= 90 ? 'Excellent — this website is in great shape. A few small polish items remain.'
    : overall >= 75 ? 'Solid website with clear room to grow. Fixing the items below will lift it further.'
    : overall >= 55 ? 'This website works, but it is losing visitors and search visibility. The fixes below matter.'
    : 'This website needs serious work — visitors and Google are both being turned away. Start with the priority fixes.';

  return {
    url: fetched.finalUrl,
    title: page.title || fetched.finalUrl,
    overall,
    grade: gradeFor(overall),
    categories,
    verdict,
    verdictDetail: strongest && weakest
      ? 'Strongest area: ' + strongest[1].label + ' (' + strongest[1].score + '/100). Weakest area: ' +
        weakest[1].label + ' (' + weakest[1].score + '/100).'
      : '',
    fixes,
    checks: allChecks,
    measured: {
      responseMs: fetched.firstByteMs,
      totalMs: fetched.totalMs,
      pageKb: Math.round(fetched.bytes / 1024),
      redirects: fetched.redirects,
      note: 'Speed is measured from server response time, page weight and asset counts — not Google Lighthouse.',
    },
  };
}

module.exports = { runAudit, normalizeUrl, _internals: { parsePage, buildChecks, isPrivateIp } };
