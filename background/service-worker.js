const PROFILES_KEY = 'cookieman_profiles';

// ── Storage helpers ────────────────────────────────────────────────────────

async function getProfiles() {
  const result = await chrome.storage.local.get(PROFILES_KEY);
  return result[PROFILES_KEY] || [];
}

async function saveProfiles(profiles) {
  await chrome.storage.local.set({ [PROFILES_KEY]: profiles });
}

// ── Cookie helpers ─────────────────────────────────────────────────────────

async function getCookiesForUrl(url) {
  return chrome.cookies.getAll({ url });
}

async function clearCookiesForUrl(url) {
  const cookies = await chrome.cookies.getAll({ url });
  await Promise.all(
    cookies.map((cookie) => {
      const scheme = cookie.secure ? 'https' : 'http';
      const host = cookie.domain.startsWith('.')
        ? cookie.domain.slice(1)
        : cookie.domain;
      return chrome.cookies.remove({
        url: `${scheme}://${host}${cookie.path}`,
        name: cookie.name,
      });
    })
  );
}

async function restoreCookies(cookies) {
  for (const cookie of cookies) {
    try {
      const scheme = cookie.secure ? 'https' : 'http';
      const host = cookie.domain.startsWith('.')
        ? cookie.domain.slice(1)
        : cookie.domain;
      const details = {
        url: `${scheme}://${host}${cookie.path}`,
        name: cookie.name,
        value: cookie.value,
        path: cookie.path,
        secure: cookie.secure,
        httpOnly: cookie.httpOnly,
        sameSite: cookie.sameSite,
      };
      // Host-only cookies (no leading dot) must NOT have `domain` set —
      // passing it explicitly would make Chrome create a domain cookie instead,
      // which the server can't delete via its normal Set-Cookie logout response.
      if (cookie.domain.startsWith('.')) details.domain = cookie.domain;
      if (cookie.expirationDate) details.expirationDate = cookie.expirationDate;
      await chrome.cookies.set(details);
    } catch (e) {
      console.warn('[CookieMan] Failed to restore cookie:', cookie.name, e.message);
    }
  }
}

// ── localStorage / sessionStorage helpers ─────────────────────────────────

async function readStorage(tabId) {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const local = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        local[k] = localStorage.getItem(k);
      }
      const session = {};
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        session[k] = sessionStorage.getItem(k);
      }
      return { local, session };
    },
  });
  return result?.result ?? { local: {}, session: {} };
}

async function writeStorage(tabId, { local = {}, session = {} }) {
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (localData, sessionData) => {
      localStorage.clear();
      for (const [k, v] of Object.entries(localData)) localStorage.setItem(k, v);
      sessionStorage.clear();
      for (const [k, v] of Object.entries(sessionData)) sessionStorage.setItem(k, v);
    },
    args: [local, session],
  });
}

async function clearStorage(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      localStorage.clear();
      sessionStorage.clear();
    },
  });
}

// ── Color palette ──────────────────────────────────────────────────────────

const COLORS = [
  '#4285f4', '#ea4335', '#34a853', '#fbbc04',
  '#ff6d00', '#9c27b0', '#00bcd4', '#607d8b',
];

function pickColor(index) {
  return COLORS[index % COLORS.length];
}

// ── Message handler ────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  dispatch(msg)
    .then(sendResponse)
    .catch((err) => sendResponse({ error: err.message }));
  return true; // keep channel open for async response
});

async function dispatch(msg) {
  switch (msg.type) {
    // ── Read ──────────────────────────────────────────────────────────────
    case 'GET_PROFILES':
      return getProfiles();

    case 'GET_SESSION': {
      const { tabId, url } = msg;
      const [cookies, storage] = await Promise.all([
        getCookiesForUrl(url),
        readStorage(tabId),
      ]);
      return { cookies, localStorage: storage.local, sessionStorage: storage.session };
    }

    // ── Create ────────────────────────────────────────────────────────────
    case 'CREATE_PROFILE': {
      const profiles = await getProfiles();
      const profile = {
        id: crypto.randomUUID(),
        name: msg.name,
        color: pickColor(profiles.length),
        // null = global (visible on all sites), string = site-specific
        hostname: msg.hostname ?? null,
        domains: {},
        createdAt: Date.now(),
      };
      profiles.push(profile);
      await saveProfiles(profiles);
      return profile;
    }

    // ── Save session into a profile ───────────────────────────────────────
    case 'SAVE_TO_PROFILE': {
      const { profileId, tabId, url, hostname } = msg;
      const profiles = await getProfiles();
      const profile = profiles.find((p) => p.id === profileId);
      if (!profile) throw new Error('Profile not found');

      const [cookies, storage] = await Promise.all([
        getCookiesForUrl(url),
        readStorage(tabId),
      ]);

      profile.domains[hostname] = {
        cookies,
        localStorage: storage.local,
        sessionStorage: storage.session,
        savedAt: Date.now(),
      };

      await saveProfiles(profiles);
      return profile;
    }

    // ── Apply profile → clear current state, apply saved state ───────────
    case 'APPLY_PROFILE': {
      const { profileId, tabId, url, hostname } = msg;
      const profiles = await getProfiles();
      const profile = profiles.find((p) => p.id === profileId);
      if (!profile) throw new Error('Profile not found');

      const data = profile.domains[hostname] ?? {
        cookies: [],
        localStorage: {},
        sessionStorage: {},
      };

      await clearCookiesForUrl(url);
      await clearStorage(tabId);

      if (data.cookies.length) await restoreCookies(data.cookies);
      await writeStorage(tabId, {
        local: data.localStorage,
        session: data.sessionStorage,
      });

      return { success: true };
    }

    // ── Delete profile ────────────────────────────────────────────────────
    case 'DELETE_PROFILE': {
      const profiles = await getProfiles();
      await saveProfiles(profiles.filter((p) => p.id !== msg.profileId));
      return { success: true };
    }

    // ── Rename profile ────────────────────────────────────────────────────
    case 'RENAME_PROFILE': {
      const profiles = await getProfiles();
      const profile = profiles.find((p) => p.id === msg.profileId);
      if (!profile) throw new Error('Profile not found');
      profile.name = msg.name;
      await saveProfiles(profiles);
      return profile;
    }

    // ── Change profile color ──────────────────────────────────────────────
    case 'SET_COLOR': {
      const profiles = await getProfiles();
      const profile = profiles.find((p) => p.id === msg.profileId);
      if (!profile) throw new Error('Profile not found');
      profile.color = msg.color;
      await saveProfiles(profiles);
      return profile;
    }

    // ── Clear domain data from a profile ─────────────────────────────────
    case 'CLEAR_PROFILE_DOMAIN': {
      const { profileId, hostname } = msg;
      const profiles = await getProfiles();
      const profile = profiles.find((p) => p.id === profileId);
      if (!profile) throw new Error('Profile not found');
      delete profile.domains[hostname];
      await saveProfiles(profiles);
      return profile;
    }

    default:
      throw new Error(`Unknown message type: ${msg.type}`);
  }
}
