'use strict';
/**
 * Admin authentication with zero dependencies:
 * - password hashed with Node's built-in scrypt + random salt
 * - session tokens HMAC-SHA256 signed, 24h expiry, logout denylist
 * - login lockout after 5 wrong attempts (15 minutes, per IP)
 * There is no default password anywhere: the owner sets it on first setup.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { store, DATA_DIR } = require('./store');

const SESSION_MS = 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;

function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(DATA_DIR, '.session-secret');
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    const secret = crypto.randomBytes(48).toString('hex');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(file, secret, { mode: 0o600 });
    return secret;
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, admin) {
  if (!admin || !admin.salt || !admin.hash) return false;
  const candidate = crypto.scryptSync(password, admin.salt, 64);
  const expected = Buffer.from(admin.hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

const revoked = new Set();

function issueToken() {
  const payload = Buffer.from(JSON.stringify({
    exp: Date.now() + SESSION_MS,
    nonce: crypto.randomBytes(16).toString('hex'),
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
  return payload + '.' + sig;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || revoked.has(token)) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;
  const expected = crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof data.exp === 'number' && data.exp > Date.now();
  } catch {
    return false;
  }
}

const attempts = new Map(); // ip -> { count, lockedUntil }

function lockState(ip) {
  const entry = attempts.get(ip);
  if (entry && entry.lockedUntil && entry.lockedUntil > Date.now()) {
    return Math.ceil((entry.lockedUntil - Date.now()) / 60000);
  }
  return 0;
}

function recordFailure(ip) {
  const entry = attempts.get(ip) || { count: 0, lockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= MAX_ATTEMPTS) {
    entry.lockedUntil = Date.now() + LOCK_MS;
    entry.count = 0;
  }
  attempts.set(ip, entry);
}

function clearFailures(ip) { attempts.delete(ip); }

function requireAdmin(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!verifyToken(token)) {
    return res.status(401).json({ error: 'Admin login required.' });
  }
  req.adminToken = token;
  next();
}

module.exports = {
  hashPassword,
  verifyPassword,
  issueToken,
  verifyToken,
  revokeToken: (token) => revoked.add(token),
  lockState,
  recordFailure,
  clearFailures,
  requireAdmin,
  isSetupRequired: () => !store.getAdmin(),
};
