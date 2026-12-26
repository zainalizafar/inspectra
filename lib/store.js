'use strict';
/**
 * Tiny JSON-file store. Runtime files live in data/ and are gitignored,
 * so audits, leads, settings and the admin password hash never get committed.
 */
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');

const DEFAULT_SETTINGS = {
  name: 'Inspectra',
  tagline: 'The verdict on your website, in seconds.',
  announcement: { enabled: false, text: '' },
  weights: { speed: 25, mobile: 25, seo: 25, design: 25 },
  categories: { speed: true, mobile: true, seo: true, design: true },
};

function fileFor(name) {
  return path.join(DATA_DIR, name + '.json');
}

function read(name, fallback) {
  try {
    const raw = fs.readFileSync(fileFor(name), 'utf8');
    return JSON.parse(raw);
  } catch {
    return structuredClone(fallback);
  }
}

function write(name, value) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = fileFor(name) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, fileFor(name));
}

const store = {
  getSettings() {
    const saved = read('settings', {});
    return {
      ...structuredClone(DEFAULT_SETTINGS),
      ...saved,
      announcement: { ...DEFAULT_SETTINGS.announcement, ...(saved.announcement || {}) },
      weights: { ...DEFAULT_SETTINGS.weights, ...(saved.weights || {}) },
      categories: { ...DEFAULT_SETTINGS.categories, ...(saved.categories || {}) },
    };
  },
  saveSettings(settings) { write('settings', settings); },

  getAudits() { return read('audits', []); },
  saveAudits(audits) { write('audits', audits); },

  getLeads() { return read('leads', []); },
  saveLeads(leads) { write('leads', leads); },

  getAdmin() { return read('admin', null); },
  saveAdmin(admin) { write('admin', admin); },
};

module.exports = { store, DEFAULT_SETTINGS, DATA_DIR };
