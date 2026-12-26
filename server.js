'use strict';
/**
 * Inspectra server — Express + JSON-file storage, zero native dependencies.
 * Public panel at /, secret admin at /vault (no visible link anywhere).
 */
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { store } = require('./lib/store');
const auth = require('./lib/auth');
const { runAudit } = require('./lib/audit');

// Minimal .env loader (no dependency): KEY=value lines.
try {
  const envText = require('fs').readFileSync(path.join(__dirname, '.env'), 'utf8');
  for (const line of envText.split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* .env is optional */ }

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const MAX_AUDITS_KEPT = 500;

app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const cleanVisitorId = (value) =>
  typeof value === 'string' && /^[a-zA-Z0-9-]{8,80}$/.test(value) ? value : null;

function publicSettings() {
  const s = store.getSettings();
  return { name: s.name, tagline: s.tagline, announcement: s.announcement };
}

function auditSummary(audit, previous) {
  return {
    id: audit.id,
    url: audit.url,
    title: audit.title,
    overall: audit.overall,
    grade: audit.grade,
    createdAt: audit.createdAt,
    delta: previous ? audit.overall - previous.overall : null,
  };
}

function historyFor(visitorId) {
  if (!visitorId) return [];
  const mine = store.getAudits().filter((a) => a.visitorId === visitorId);
  return mine.slice(0, 20).map((audit) => {
    const previous = mine.find(
      (a) => a.id !== audit.id && a.url === audit.url && a.createdAt < audit.createdAt
    );
    return auditSummary(audit, previous);
  });
}

/* ---------------- Public API ---------------- */

app.get('/api/public-state', (req, res) => {
  const visitorId = cleanVisitorId(req.query.visitorId);
  res.json({ settings: publicSettings(), history: historyFor(visitorId) });
});

// Simple per-IP audit rate limit: 20 audits per 10 minutes.
const auditHits = new Map();
function auditRateLimit(req, res, next) {
  const now = Date.now();
  const hits = (auditHits.get(req.ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (hits.length >= 20) {
    return res.status(429).json({ error: 'Too many audits from this connection. Please wait a few minutes.' });
  }
  hits.push(now);
  auditHits.set(req.ip, hits);
  next();
}

app.post('/api/audit', auditRateLimit, async (req, res) => {
  const visitorId = cleanVisitorId(req.body && req.body.visitorId);
  if (!visitorId) return res.status(400).json({ error: 'Missing visitor id. Please refresh the page.' });
  try {
    const report = await runAudit(req.body && req.body.url, store.getSettings());
    const audits = store.getAudits();
    const previous = audits.find((a) => a.visitorId === visitorId && a.url === report.url);
    const audit = {
      id: crypto.randomUUID(),
      visitorId,
      createdAt: new Date().toISOString(),
      ...report,
    };
    audits.unshift(audit);
    store.saveAudits(audits.slice(0, MAX_AUDITS_KEPT));
    const { visitorId: _hidden, ...publicReport } = audit;
    res.json({ report: publicReport, delta: previous ? audit.overall - previous.overall : null });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Audit failed. Please try again.' });
  }
});

app.get('/api/audit/:id', (req, res) => {
  const visitorId = cleanVisitorId(req.query.visitorId);
  const audit = store.getAudits().find((a) => a.id === req.params.id);
  // A report is only visible to the visitor who created it.
  if (!audit || !visitorId || audit.visitorId !== visitorId) {
    return res.status(404).json({ error: 'Report not found.' });
  }
  const { visitorId: _hidden, ...publicReport } = audit;
  res.json({ report: publicReport });
});

app.post('/api/leads', (req, res) => {
  const { name, email, website, message } = req.body || {};
  const cleanName = String(name || '').trim().slice(0, 100);
  const cleanEmail = String(email || '').trim().slice(0, 200);
  if (!cleanName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'Please enter your name and a valid email.' });
  }
  const leads = store.getLeads();
  leads.unshift({
    id: crypto.randomUUID(),
    name: cleanName,
    email: cleanEmail,
    website: String(website || '').trim().slice(0, 300),
    message: String(message || '').trim().slice(0, 1000),
    createdAt: new Date().toISOString(),
  });
  store.saveLeads(leads.slice(0, 1000));
  res.json({ ok: true });
});

/* ---------------- Secret admin API ---------------- */

app.get('/api/admin/status', (req, res) => {
  res.json({ setupRequired: auth.isSetupRequired() });
});

app.post('/api/admin/setup', (req, res) => {
  if (!auth.isSetupRequired()) {
    return res.status(409).json({ error: 'Admin password is already set. Please log in.' });
  }
  const setupToken = process.env.ADMIN_SETUP_TOKEN;
  if (setupToken && req.body.setupToken !== setupToken) {
    return res.status(403).json({ error: 'A valid setup token is required.' });
  }
  const password = String(req.body.password || '');
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  }
  store.saveAdmin({ ...auth.hashPassword(password), createdAt: new Date().toISOString() });
  res.json({ token: auth.issueToken() });
});

app.post('/api/admin/login', (req, res) => {
  const lockedMinutes = auth.lockState(req.ip);
  if (lockedMinutes) {
    return res.status(429).json({ error: 'Too many wrong attempts. Try again in ' + lockedMinutes + ' minute(s).' });
  }
  const admin = store.getAdmin();
  if (!admin) return res.status(409).json({ error: 'Admin password is not set yet.' });
  if (!auth.verifyPassword(String(req.body.password || ''), admin)) {
    auth.recordFailure(req.ip);
    return res.status(401).json({ error: 'Wrong password.' });
  }
  auth.clearFailures(req.ip);
  res.json({ token: auth.issueToken() });
});

app.post('/api/admin/logout', auth.requireAdmin, (req, res) => {
  auth.revokeToken(req.adminToken);
  res.json({ ok: true });
});

app.get('/api/admin/data', auth.requireAdmin, (req, res) => {
  const audits = store.getAudits();
  const leads = store.getLeads();
  res.json({
    stats: { totalAudits: audits.length, totalLeads: leads.length },
    settings: store.getSettings(),
    audits: audits.map((a) => auditSummary(a, null)),
    leads,
  });
});

app.put('/api/admin/settings', auth.requireAdmin, (req, res) => {
  const current = store.getSettings();
  const body = req.body || {};
  const next = {
    name: String(body.name || current.name).trim().slice(0, 60) || current.name,
    tagline: String(body.tagline ?? current.tagline).trim().slice(0, 140),
    announcement: {
      enabled: Boolean(body.announcement && body.announcement.enabled),
      text: String((body.announcement && body.announcement.text) || '').trim().slice(0, 240),
    },
    weights: { ...current.weights },
    categories: { ...current.categories },
  };
  for (const key of ['speed', 'mobile', 'seo', 'design']) {
    if (body.weights && Number.isFinite(Number(body.weights[key]))) {
      next.weights[key] = Math.max(0, Math.min(100, Number(body.weights[key])));
    }
    if (body.categories && typeof body.categories[key] === 'boolean') {
      next.categories[key] = body.categories[key];
    }
  }
  if (!Object.values(next.categories).some(Boolean)) {
    return res.status(400).json({ error: 'At least one category must stay enabled.' });
  }
  store.saveSettings(next);
  res.json({ settings: next });
});

app.delete('/api/admin/audits/:id', auth.requireAdmin, (req, res) => {
  store.saveAudits(store.getAudits().filter((a) => a.id !== req.params.id));
  res.json({ ok: true });
});

app.delete('/api/admin/leads/:id', auth.requireAdmin, (req, res) => {
  store.saveLeads(store.getLeads().filter((l) => l.id !== req.params.id));
  res.json({ ok: true });
});

app.post('/api/admin/change-password', auth.requireAdmin, (req, res) => {
  const admin = store.getAdmin();
  if (!auth.verifyPassword(String(req.body.currentPassword || ''), admin)) {
    return res.status(401).json({ error: 'Current password is wrong.' });
  }
  const next = String(req.body.newPassword || '');
  if (next.length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  store.saveAdmin({ ...auth.hashPassword(next), createdAt: admin.createdAt });
  auth.revokeToken(req.adminToken);
  res.json({ token: auth.issueToken() });
});

/* ---------------- Pages ---------------- */

// Secret admin route. Nothing on the public page links here.
app.get('/vault', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found.' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log('Inspectra is running at http://localhost:' + PORT);
  console.log('Secret admin: http://localhost:' + PORT + '/vault');
});
