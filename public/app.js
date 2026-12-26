'use strict';
/* Inspectra frontend — public panel + secret admin (logo x5, Ctrl/Cmd+Shift+A, or /vault). */

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

/* Anonymous per-browser visitor id: history is private to this browser. */
function visitorId() {
  let id = localStorage.getItem('inspectraVisitorId');
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID()
      : 'v-' + Date.now() + '-' + Math.random().toString(36).slice(2));
    localStorage.setItem('inspectraVisitorId', id);
  }
  return id;
}

let currentReport = null;
let adminToken = sessionStorage.getItem('inspectraAdminToken') || '';
let setupRequired = false;

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}
const adminHeaders = () => ({ Authorization: 'Bearer ' + adminToken });

/* ---------------- Public panel ---------------- */

async function loadPublicState() {
  const data = await api('/api/public-state?visitorId=' + encodeURIComponent(visitorId()));
  $('brandName').textContent = data.settings.name;
  document.title = data.settings.name + ' — Your Website Audit';
  $('heroTitle').textContent = data.settings.tagline;
  const banner = $('announcement');
  if (data.settings.announcement.enabled && data.settings.announcement.text) {
    banner.textContent = data.settings.announcement.text;
    banner.hidden = false;
  } else {
    banner.hidden = true;
  }
  renderHistory(data.history);
}

function renderHistory(history) {
  const list = $('historyList');
  $('historyEmpty').hidden = history.length > 0;
  list.innerHTML = history.map((item) => `
    <button type="button" class="history-item" data-id="${esc(item.id)}">
      <span class="history-score">${esc(item.overall)}</span>
      <span class="history-meta">
        <strong>${esc(item.title)}</strong>
        <small>${esc(item.url)} · Grade ${esc(item.grade)} · ${new Date(item.createdAt).toLocaleString()}
        ${item.delta === null ? '' : ' · ' + (item.delta >= 0 ? '+' : '') + item.delta + ' vs your previous audit'}</small>
      </span>
    </button>`).join('');
  list.querySelectorAll('.history-item').forEach((el) => {
    el.addEventListener('click', async () => {
      try {
        const data = await api('/api/audit/' + el.dataset.id + '?visitorId=' + encodeURIComponent(visitorId()));
        showReport(data.report, null);
        $('reportSection').scrollIntoView({ behavior: 'smooth' });
      } catch (err) { showError(err.message); }
    });
  });
}

function showError(message) {
  const box = $('auditError');
  box.textContent = message;
  box.hidden = !message;
}

function showReport(report, delta) {
  currentReport = report;
  $('reportSection').hidden = false;
  $('overallScore').textContent = report.overall;
  $('overallGrade').textContent = 'Grade ' + report.grade;
  const ring = $('ringValue');
  ring.style.strokeDashoffset = String(326.7 * (1 - report.overall / 100));
  ring.style.stroke = report.overall >= 75 ? 'var(--teal)' : report.overall >= 55 ? 'var(--gold)' : 'var(--fail)';
  $('reportTitle').textContent = report.title;
  $('reportUrl').textContent = report.url;
  const deltaEl = $('reportDelta');
  if (delta === null || delta === undefined) {
    deltaEl.hidden = true;
  } else {
    deltaEl.hidden = false;
    deltaEl.className = 'delta ' + (delta >= 0 ? 'up' : 'down');
    deltaEl.textContent = (delta >= 0 ? '▲ +' : '▼ ') + delta + ' compared with your previous audit of this site';
  }
  $('verdict').textContent = report.verdict;
  $('verdictDetail').textContent = report.verdictDetail;
  $('measuredNote').textContent =
    'Measured: first byte ' + report.measured.responseMs + ' ms · page ' + report.measured.pageKb +
    ' KB · ' + report.measured.note;

  $('categoryBars').innerHTML = Object.values(report.categories).map((cat) => `
    <div class="category-bar ${cat.enabled ? '' : 'disabled'}">
      <div class="bar-top"><span>${esc(cat.label)}${cat.enabled ? '' : ' (off)'}</span><span>${cat.score}/100</span></div>
      <div class="bar-track"><div class="bar-fill ${cat.score < 55 ? 'bad' : cat.score < 75 ? 'low' : ''}" style="width:${cat.score}%"></div></div>
    </div>`).join('');

  $('fixList').innerHTML = report.fixes.length
    ? report.fixes.map((fix) => `<li><strong>${esc(fix.label)}</strong><span class="fix-cat">${esc(fix.category)}</span><br>${esc(fix.fix)}</li>`).join('')
    : '<li>Nothing urgent — every check passed. Keep it that way.</li>';

  const groups = {};
  for (const c of report.checks) {
    const label = report.categories[c.category] ? report.categories[c.category].label : c.category;
    (groups[label] = groups[label] || []).push(c);
  }
  const icons = { pass: '✓', warn: '!', fail: '✕' };
  $('checkGroups').innerHTML = Object.entries(groups).map(([label, list]) => `
    <div class="check-group"><h4>${esc(label)}</h4>
    ${list.map((c) => `
      <div class="check-row-item">
        <span class="status-dot ${c.status}">${icons[c.status]}</span>
        <div class="check-body">
          <strong>${esc(c.label)}</strong>
          <span class="detail">${esc(c.detail)}</span>
          ${c.status !== 'pass' ? `<div class="fix">${esc(c.fix)}</div>` : ''}
        </div>
      </div>`).join('')}
    </div>`).join('');

  $('leadMessage').textContent = '';
}

function reportAsText(report) {
  const lines = [
    'Inspectra — Your Website Audit',
    report.title,
    report.url,
    'Overall: ' + report.overall + '/100 (Grade ' + report.grade + ')',
    ...Object.values(report.categories).map((c) => c.label + ': ' + c.score + '/100'),
    '',
    report.verdict,
    report.verdictDetail,
    '',
    'Priority fixes:',
    ...report.fixes.map((f, i) => (i + 1) + '. [' + f.category + '] ' + f.label + ' — ' + f.fix),
    '',
    report.measured.note,
    '© 2026 Inspectra. All rights reserved. Built by Zain Ali Zafar.',
  ];
  return lines.join('\n');
}

$('auditForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('auditButton');
  showError('');
  button.disabled = true;
  button.textContent = 'Auditing…';
  try {
    const data = await api('/api/audit', {
      method: 'POST',
      body: JSON.stringify({ url: $('urlInput').value, visitorId: visitorId() }),
    });
    showReport(data.report, data.delta);
    await loadPublicState();
    $('reportSection').scrollIntoView({ behavior: 'smooth' });
  } catch (err) {
    showError(err.message);
  } finally {
    button.disabled = false;
    button.textContent = 'Audit my website';
  }
});

$('copyReport').addEventListener('click', async () => {
  if (!currentReport) return;
  await navigator.clipboard.writeText(reportAsText(currentReport));
  $('copyReport').textContent = 'Copied!';
  setTimeout(() => { $('copyReport').textContent = 'Copy report'; }, 1800);
});

$('downloadReport').addEventListener('click', () => {
  if (!currentReport) return;
  const blob = new Blob([reportAsText(currentReport)], { type: 'text/plain' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'inspectra-report.txt';
  link.click();
  URL.revokeObjectURL(link.href);
});

$('leadForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('/api/leads', {
      method: 'POST',
      body: JSON.stringify({
        name: $('leadName').value,
        email: $('leadEmail').value,
        website: currentReport ? currentReport.url : '',
        message: currentReport ? 'Requested fixes. Score: ' + currentReport.overall + '/100' : '',
      }),
    });
    $('leadMessage').textContent = 'Thank you — your request has been saved. Zain will reply by email.';
    event.target.reset();
  } catch (err) {
    $('leadMessage').textContent = err.message;
  }
});

/* ---------------- Secret admin ---------------- */

function showAdmin() {
  $('publicView').hidden = true;
  $('adminView').hidden = false;
  history.replaceState(null, '', '/vault');
  initGate();
}
function showPublic() {
  $('adminView').hidden = true;
  $('publicView').hidden = false;
  history.replaceState(null, '', '/');
  loadPublicState().catch(() => {});
}

let logoTaps = [];
$('logo').addEventListener('click', () => {
  const now = Date.now();
  logoTaps = logoTaps.filter((t) => now - t < 2500);
  logoTaps.push(now);
  if (logoTaps.length >= 5) { logoTaps = []; showAdmin(); }
});
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'a') {
    event.preventDefault();
    showAdmin();
  }
});
$('gateBack').addEventListener('click', showPublic);
$('adminBack').addEventListener('click', showPublic);

async function initGate() {
  $('adminPanel').hidden = true;
  $('adminGate').hidden = false;
  $('gateError').hidden = true;
  if (adminToken) {
    try { await loadAdminData(); return; } catch { adminToken = ''; sessionStorage.removeItem('inspectraAdminToken'); }
  }
  const status = await api('/api/admin/status');
  setupRequired = status.setupRequired;
  $('gateTitle').textContent = setupRequired ? 'Set your admin password' : 'Admin login';
  $('gateText').textContent = setupRequired
    ? 'First time here: choose the password only you will use for the admin panel. There is no default password.'
    : 'Enter your admin password to continue.';
  $('gatePasswordConfirm').hidden = !setupRequired;
  $('gateSetupToken').hidden = !setupRequired;
  $('gateButton').textContent = setupRequired ? 'Set password & open admin' : 'Open admin panel';
}

$('gateForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = $('gatePassword').value;
  $('gateError').hidden = true;
  try {
    let data;
    if (setupRequired) {
      if (password !== $('gatePasswordConfirm').value) throw new Error('Passwords do not match.');
      data = await api('/api/admin/setup', {
        method: 'POST',
        body: JSON.stringify({ password, setupToken: $('gateSetupToken').value || undefined }),
      });
    } else {
      data = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password }) });
    }
    adminToken = data.token;
    sessionStorage.setItem('inspectraAdminToken', adminToken);
    event.target.reset();
    await loadAdminData();
  } catch (err) {
    $('gateError').textContent = err.message;
    $('gateError').hidden = false;
  }
});

const CATEGORY_KEYS = [['speed', 'Speed'], ['mobile', 'Mobile'], ['seo', 'SEO'], ['design', 'Design & Trust']];

async function loadAdminData() {
  const data = await api('/api/admin/data', { headers: adminHeaders() });
  $('adminGate').hidden = true;
  $('adminPanel').hidden = false;
  $('statAudits').textContent = data.stats.totalAudits;
  $('statLeads').textContent = data.stats.totalLeads;

  const s = data.settings;
  $('setName').value = s.name;
  $('setTagline').value = s.tagline;
  $('setAnnouncementOn').checked = s.announcement.enabled;
  $('setAnnouncementText').value = s.announcement.text;
  $('weightRows').innerHTML = CATEGORY_KEYS.map(([key, label]) => `
    <div class="weight-row">
      <span class="w-label">${label}</span>
      <label>Weight <input type="number" min="0" max="100" id="weight-${key}" value="${esc(s.weights[key])}"></label>
      <label class="check-row"><input type="checkbox" id="cat-${key}" ${s.categories[key] ? 'checked' : ''}> Enabled</label>
    </div>`).join('');

  $('adminAudits').innerHTML = data.audits.length ? data.audits.map((a) => `
    <div class="admin-row">
      <div class="grow"><strong>${esc(a.title)}</strong>
      <small>${esc(a.url)} · ${a.overall}/100 (Grade ${esc(a.grade)}) · ${new Date(a.createdAt).toLocaleString()}</small></div>
      <button type="button" class="delete-btn" data-delete-audit="${esc(a.id)}">Delete</button>
    </div>`).join('') : '<p class="muted">No audits yet.</p>';

  $('adminLeads').innerHTML = data.leads.length ? data.leads.map((l) => `
    <div class="admin-row">
      <div class="grow"><strong>${esc(l.name)} — ${esc(l.email)}</strong>
      <small>${esc(l.website)} · ${esc(l.message)} · ${new Date(l.createdAt).toLocaleString()}</small></div>
      <button type="button" class="delete-btn" data-delete-lead="${esc(l.id)}">Delete</button>
    </div>`).join('') : '<p class="muted">No leads yet.</p>';

  document.querySelectorAll('[data-delete-audit]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      await api('/api/admin/audits/' + btn.dataset.deleteAudit, { method: 'DELETE', headers: adminHeaders() });
      loadAdminData();
    }));
  document.querySelectorAll('[data-delete-lead]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      await api('/api/admin/leads/' + btn.dataset.deleteLead, { method: 'DELETE', headers: adminHeaders() });
      loadAdminData();
    }));
}

$('settingsForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const weights = {};
  const categories = {};
  for (const [key] of CATEGORY_KEYS) {
    weights[key] = Number($('weight-' + key).value);
    categories[key] = $('cat-' + key).checked;
  }
  try {
    await api('/api/admin/settings', {
      method: 'PUT',
      headers: adminHeaders(),
      body: JSON.stringify({
        name: $('setName').value,
        tagline: $('setTagline').value,
        announcement: { enabled: $('setAnnouncementOn').checked, text: $('setAnnouncementText').value },
        weights,
        categories,
      }),
    });
    $('settingsMessage').textContent = 'Saved — the public panel now shows these changes.';
    loadPublicState().catch(() => {});
  } catch (err) {
    $('settingsMessage').textContent = err.message;
  }
});

$('passwordForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const data = await api('/api/admin/change-password', {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({
        currentPassword: $('currentPassword').value,
        newPassword: $('newPassword').value,
      }),
    });
    adminToken = data.token;
    sessionStorage.setItem('inspectraAdminToken', adminToken);
    event.target.reset();
    $('passwordMessage').textContent = 'Password changed.';
  } catch (err) {
    $('passwordMessage').textContent = err.message;
  }
});

$('adminLogout').addEventListener('click', async () => {
  try { await api('/api/admin/logout', { method: 'POST', headers: adminHeaders() }); } catch { /* already out */ }
  adminToken = '';
  sessionStorage.removeItem('inspectraAdminToken');
  showPublic();
});

/* ---------------- Boot ---------------- */
if (location.pathname === '/vault') {
  showAdmin();
} else {
  loadPublicState().catch((err) => showError(err.message));
}
