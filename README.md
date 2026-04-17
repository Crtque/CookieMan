# 🍪 CookieMan

A Chrome extension for managing **cookie & localStorage profiles** — switch between saved browser sessions in a few clicks.

Designed for developers who test web apps under multiple accounts (admin, regular user, guest, etc.) and need to swap auth state instantly without opening different browsers or incognito windows.

---

## Features

- **Profiles** — create named profiles, each storing cookies, `localStorage`, and `sessionStorage` for any domain
- **One-click switch** — click a profile row (or the apply button) to clear the current session and restore the saved one
- **Save current session** — capture the live browser state into a new or existing profile at any time
- **Per-domain storage** — one profile can hold sessions for multiple domains independently
- **Auto-reload toggle** — optionally reload the page automatically after switching profiles
- **In-page confirmation banner** — a brief overlay on the page confirms which profile was applied
- **Rename / delete profiles** — manage profiles without leaving the popup
- All data is stored locally via `chrome.storage.local` — nothing leaves your machine

---

## Installation

### From source

1. Clone or download this repository
2. Generate the icon PNGs (one-time setup):
   - Open `tools/generate-icons.html` in Chrome
   - Click **Generate & Download Icons**
   - Move the 4 downloaded files into an `icons/` folder at the project root
3. Open `chrome://extensions/`
4. Enable **Developer mode** (toggle in the top-right corner)
5. Click **Load unpacked** and select the project folder

The extension icon will appear in your toolbar.

---

## Usage

| Action | How |
|--------|-----|
| Apply a profile | Click the profile row **or** the ↻ button — page reloads automatically (configurable) |
| Save current session to a profile | Click the **↓** button on the profile row |
| Create an empty profile | Type a name → click **New** |
| Create a profile from the current session | Type a name → click **Save as new** |
| Rename a profile | Click **✎** |
| Delete a profile | Click **✕** |
| Toggle auto-reload | Use the **Reload page after apply** switch in the footer |

> **Tip:** profiles are domain-scoped. Open the popup on `localhost:3000` to manage sessions for that origin specifically.

---

## How it works

- **Cookies** are read and written via the [`chrome.cookies`](https://developer.chrome.com/docs/extensions/reference/api/cookies) API
- **localStorage / sessionStorage** are read and written by injecting a script into the active tab via [`chrome.scripting.executeScript`](https://developer.chrome.com/docs/extensions/reference/api/scripting)
- Switching a profile: clear all cookies for the current URL + clear storage → restore saved cookies + restore saved storage → reload
- All profile data lives in `chrome.storage.local` and persists across browser restarts

---

## Project structure

```
CookieMan/
├── manifest.json               # Extension manifest (MV3)
├── background/
│   └── service-worker.js       # Cookie & storage logic, message handler
├── popup/
│   ├── popup.html              # Extension popup UI
│   ├── popup.css               # Styles
│   └── popup.js                # Popup logic & state
├── icons/                      # PNG icons (generate via tools/)
│   ├── icon16.png
│   ├── icon32.png
│   ├── icon48.png
│   └── icon128.png
└── tools/
    └── generate-icons.html     # One-time icon generator (open in Chrome)
```

---

## Permissions used

| Permission | Why |
|-----------|-----|
| `cookies` | Read, write, and delete cookies for any domain |
| `storage` | Persist profiles in `chrome.storage.local` |
| `scripting` | Inject scripts to read/write `localStorage` and show the confirmation banner |
| `tabs` | Get the active tab URL and reload the tab after a profile switch |
| `activeTab` | Access the currently focused tab |
| `<all_urls>` | Manage cookies and storage across all domains |

---

## License

GNU General Public License v3.0 — see [LICENSE](LICENSE).

You are free to use, modify, and distribute this software. Any derivative work must also be released under the GPL v3.
