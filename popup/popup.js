// ── State ──────────────────────────────────────────────────────────────────

let currentTab = null;
let currentHostname = '';
let profiles = [];
let settings = { autoReload: true };
let toastTimer = null;

const SETTINGS_KEY = 'cookieman_settings';

// ── Init ───────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTab = tab;

    if (tab?.url) {
      try {
        const url = new URL(tab.url);
        currentHostname = url.hostname;
        document.getElementById('current-domain').textContent = currentHostname;
      } catch {
        document.getElementById('current-domain').textContent = 'unsupported page';
      }
    }

    await loadSettings();
    await loadProfiles(); // renders with currentHostname already set
    bindEvents();
  } catch (err) {
    showToast('Failed to initialize: ' + err.message, 'error');
  }
});

// ── Settings ───────────────────────────────────────────────────────────────

async function loadSettings() {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  settings = { autoReload: true, ...(stored[SETTINGS_KEY] ?? {}) };
  document.getElementById('setting-auto-reload').checked = settings.autoReload;
}

async function saveSettings() {
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
}

// ── Messaging ──────────────────────────────────────────────────────────────

async function send(msg) {
  const response = await chrome.runtime.sendMessage(msg);
  if (response?.error) throw new Error(response.error);
  return response;
}

// ── Load & render ──────────────────────────────────────────────────────────

async function loadProfiles() {
  profiles = await send({ type: 'GET_PROFILES' });
  renderProfiles();
}

// Profiles visible on the current site: site-specific ones + globals
function visibleProfiles() {
  return profiles.filter(
    (p) => p.hostname === currentHostname || p.hostname == null
  );
}

function renderProfiles() {
  const list = document.getElementById('profile-list');
  const empty = document.getElementById('empty-state');

  list.innerHTML = '';

  const visible = visibleProfiles();

  if (visible.length === 0) {
    const msg = profiles.length > 0
      ? `No profiles for ${currentHostname}. Create one below.`
      : 'No profiles yet. Create one below.';
    empty.textContent = msg;
    list.appendChild(empty);
    return;
  }

  for (const profile of visible) {
    list.appendChild(buildProfileRow(profile));
  }
}

function buildProfileRow(profile) {
  const hasDomainData = !!profile.domains[currentHostname];
  const domainData = profile.domains[currentHostname];

  const row = document.createElement('div');
  row.className = 'profile-row' + (hasDomainData ? ' has-data' : '');
  row.style.setProperty('--color', profile.color);
  row.dataset.id = profile.id;

  // Dot
  const dot = el('div', 'profile-dot');

  // Info
  const info = el('div', 'profile-info');
  const name = el('div', 'profile-name');
  name.append(
    document.createTextNode(profile.name),
    ...(profile.hostname == null ? [el('span', 'global-badge', '🌐')] : [])
  );
  const meta = el('div', 'profile-meta');

  if (hasDomainData) {
    const saved = formatTime(domainData.savedAt);
    const cookieCount = domainData.cookies?.length ?? 0;
    const lsCount = Object.keys(domainData.localStorage ?? {}).length;
    meta.textContent = `Saved ${saved} · ${cookieCount} cookie${cookieCount !== 1 ? 's' : ''}, ${lsCount} LS key${lsCount !== 1 ? 's' : ''}`;
  } else {
    meta.textContent = 'No data for this domain';
  }

  info.append(name, meta);

  // Actions
  const actions = el('div', 'profile-actions');

  // Apply button (switch to profile)
  const applyBtn = iconBtn('⟳', 'apply', 'Apply this profile (clear & restore)');
  applyBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    applyProfile(profile.id, row);
  });

  // Save button
  const saveBtn = iconBtn('↓', 'save', 'Save current session to this profile');
  saveBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    saveToProfile(profile.id);
  });

  // Rename button
  const renameBtn = iconBtn('✎', '', 'Rename profile');
  renameBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openRename(profile.id, profile.name);
  });

  // Delete button
  const deleteBtn = iconBtn('✕', 'danger', 'Delete profile');
  deleteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    deleteProfile(profile.id, profile.name);
  });

  actions.append(applyBtn, saveBtn, renameBtn, deleteBtn);
  row.append(dot, info, actions);

  // Clicking the row itself (outside action buttons) applies the profile
  row.title = 'Click to apply';
  row.addEventListener('click', () => applyProfile(profile.id, row));

  return row;
}

// ── Actions ────────────────────────────────────────────────────────────────

async function applyProfile(profileId, rowEl) {
  if (!currentTab?.id) return showToast('No active tab', 'error');

  const profile = profiles.find((p) => p.id === profileId);
  if (!profile) return;

  rowEl?.classList.add('applying');

  try {
    await send({
      type: 'APPLY_PROFILE',
      profileId,
      tabId: currentTab.id,
      url: currentTab.url,
      hostname: currentHostname,
    });

    await injectPageBanner(currentTab.id, profile.name, settings.autoReload);

    if (settings.autoReload) {
      // Small delay so the banner is visible before reload
      setTimeout(() => {
        chrome.tabs.reload(currentTab.id);
        window.close();
      }, 400);
    } else {
      rowEl?.classList.remove('applying');
      showToast(`"${profile.name}" applied`);
    }
  } catch (err) {
    rowEl?.classList.remove('applying');
    showToast('Error: ' + err.message, 'error');
  }
}

// Inject a brief banner into the page to confirm the switch
async function injectPageBanner(tabId, profileName, withReload) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (name, reload) => {
        document.getElementById('__cookieman_banner__')?.remove();

        const banner = document.createElement('div');
        banner.id = '__cookieman_banner__';
        banner.style.cssText = [
          'position:fixed', 'top:0', 'left:0', 'right:0',
          'z-index:2147483647',
          'background:#1a73e8', 'color:#fff',
          'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
          'font-size:13px', 'font-weight:500',
          'padding:9px 16px', 'text-align:center',
          'box-shadow:0 2px 8px rgba(0,0,0,0.25)',
          'transition:opacity 0.35s ease',
          'opacity:1',
        ].join(';');

        const reloadHint = reload ? ' · reloading…' : '';
        banner.textContent = `🍪 Profile "${name}" applied${reloadHint}`;
        document.body.appendChild(banner);

        const fadeDelay = reload ? 300 : 1800;
        setTimeout(() => { banner.style.opacity = '0'; }, fadeDelay);
        setTimeout(() => banner.remove(), fadeDelay + 350);
      },
      args: [profileName, withReload],
    });
  } catch {
    // Ignore — may fail on chrome:// or other restricted pages
  }
}

async function saveToProfile(profileId) {
  if (!currentTab?.id) return showToast('No active tab', 'error');

  try {
    await send({
      type: 'SAVE_TO_PROFILE',
      profileId,
      tabId: currentTab.id,
      url: currentTab.url,
      hostname: currentHostname,
    });

    showToast('Session saved to profile');
    await loadProfiles();
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

async function createProfile(name, saveSession = false) {
  if (!name.trim()) return showToast('Enter a profile name');

  const isGlobal = document.getElementById('profile-is-global').checked;
  const hostname = isGlobal ? null : currentHostname;

  try {
    const profile = await send({ type: 'CREATE_PROFILE', name: name.trim(), hostname });

    if (saveSession && currentTab?.id) {
      await send({
        type: 'SAVE_TO_PROFILE',
        profileId: profile.id,
        tabId: currentTab.id,
        url: currentTab.url,
        hostname: currentHostname,
      });
      showToast('Profile created with current session');
    } else {
      showToast('Empty profile created');
    }

    document.getElementById('new-profile-name').value = '';
    await loadProfiles();
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

async function deleteProfile(profileId, name) {
  if (!confirm(`Delete profile "${name}"?`)) return;

  try {
    await send({ type: 'DELETE_PROFILE', profileId });
    showToast('Profile deleted');
    await loadProfiles();
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

// ── Rename overlay ─────────────────────────────────────────────────────────

let renamingId = null;

function openRename(profileId, currentName) {
  renamingId = profileId;
  const input = document.getElementById('rename-input');
  input.value = currentName;
  document.getElementById('rename-overlay').classList.remove('hidden');
  input.focus();
  input.select();
}

function closeRename() {
  renamingId = null;
  document.getElementById('rename-overlay').classList.add('hidden');
}

async function confirmRename() {
  const name = document.getElementById('rename-input').value.trim();
  if (!name) return showToast('Name cannot be empty');

  try {
    await send({ type: 'RENAME_PROFILE', profileId: renamingId, name });
    closeRename();
    await loadProfiles();
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

// ── Event bindings ─────────────────────────────────────────────────────────

function bindEvents() {
  document.getElementById('btn-create-empty').addEventListener('click', () => {
    const name = document.getElementById('new-profile-name').value;
    createProfile(name, false);
  });

  document.getElementById('btn-save-new').addEventListener('click', () => {
    const name = document.getElementById('new-profile-name').value;
    createProfile(name, true);
  });

  document.getElementById('new-profile-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const name = e.target.value;
      createProfile(name, false);
    }
  });

  document.getElementById('rename-confirm').addEventListener('click', confirmRename);
  document.getElementById('rename-cancel').addEventListener('click', closeRename);

  document.getElementById('rename-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') confirmRename();
    if (e.key === 'Escape') closeRename();
  });

  document.getElementById('rename-overlay').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeRename();
  });

  document.getElementById('setting-auto-reload').addEventListener('change', (e) => {
    settings.autoReload = e.target.checked;
    saveSettings();
  });
}

// ── UI helpers ─────────────────────────────────────────────────────────────

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function iconBtn(icon, modifier, title) {
  const btn = document.createElement('button');
  btn.className = 'icon-btn' + (modifier ? ` ${modifier}` : '');
  btn.textContent = icon;
  btn.title = title;
  return btn;
}

function showToast(msg, type = '') {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.className = 'toast' + (type ? ` ${type}` : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 2500);
}

function formatTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const now = new Date();
  const diffMs = now - d;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  return d.toLocaleDateString();
}
