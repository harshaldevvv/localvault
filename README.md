<p align="center">
  <img src="assets/logo.svg" width="96" height="96" alt="LocalVault logo">
</p>

<h1 align="center">LocalVault</h1>

<p align="center">
  <b>A private, offline password manager for Windows with browser autofill.</b><br>
  Your passwords never leave your PC. No account, no cloud, no telemetry.<br>
  <a href="https://harshal.dev/localvault">harshal.dev/localvault</a>
</p>

<p align="center">
  <a href="https://github.com/harshaldevvv/localvault/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/harshaldevvv/localvault?label=download&color=4f46e5"></a>
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078d4">
  <img alt="Browsers" src="https://img.shields.io/badge/browsers-Brave%20%7C%20Chrome%20%7C%20Edge-7c3aed">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-22c55e"></a>
</p>

---

## Why LocalVault

Most password managers keep your vault on someone else's server. LocalVault keeps it on your own disk, encrypted with your master password **and** a secret that is locked to your Windows account. A copy of the vault file is useless on its own.

## Features

- **Autofill** on login forms, including multi-step logins (email first, password next) and iframes.
- **Save prompts** when you sign in or sign up, with "Update" when a password changes and "Never for this site".
- **Vault app** that opens like a desktop app from the Start Menu: folders, favorites, drag and drop, search, sorting.
- **Entry types**: website logins, email accounts, Wi-Fi, cards, apps and secure notes.
- **Password generator** with a strength meter, also offered right inside sign-up forms.
- **Smart site matching**: a login saved for `gmail.com` is offered on `accounts.google.com`, `outlook.com` on `login.live.com`, and so on for about 50 common services.
- **Import** from Chrome, Bitwarden, KeePassXC and LastPass CSV exports.
- **Auto-lock** after 30 minutes of inactivity or when your PC locks. Copied passwords are cleared from the clipboard after 30 seconds.
- **Keyboard shortcut** `Ctrl+Shift+L` fills the login for the current site.
- **Automatic backups**: the last 50 versions of the encrypted vault are kept.

## Download and install

| Option | Best for | Needs |
|---|---|---|
| [**LocalVault-Setup.exe**](https://github.com/harshaldevvv/localvault/releases/latest/download/LocalVault-Setup.exe) | Most people | Nothing |
| [**Source zip**](https://github.com/harshaldevvv/localvault/releases/latest) (`LocalVault-x.y.z-source.zip`) | People who want to read every line they run | [Node.js](https://nodejs.org) 22+ |
| `git clone` | Developers | Node.js 22+ |

### 1. Run the installer

**Setup.exe:** download it and double-click it. Windows SmartScreen may warn because the file is not code-signed yet: click **More info → Run anyway**.

**Source zip:** unzip it and double-click `install.cmd`.

**Git:**
```powershell
git clone https://github.com/harshaldevvv/localvault.git
cd localvault
node install.js
```

The installer copies the app to `%LOCALAPPDATA%\LocalVault\app`, registers the disk helper for Brave, Chrome, Edge, Vivaldi and Chromium, adds **LocalVault** to the Start Menu and Desktop, and opens the extension folder.

### 2. Add the extension to your browser (one time)

1. Open `brave://extensions`, `chrome://extensions` or `edge://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose `%LOCALAPPDATA%\LocalVault\app\extension`.
4. Run the installer once more so the Start Menu shortcut opens the right browser profile.

Click the LocalVault icon in the toolbar, create your master password, and **write down the recovery key** it shows you.

> **Why not the Chrome Web Store?** The extension talks to a small helper on your PC that stores the encrypted vault. Each install gets its own random extension ID, and the helper only answers that ID. A store listing would give every user the same ID, so for now LocalVault is installed directly. A store version is planned.

### Installer options

| Flag | What it does |
|---|---|
| `--browser=brave\|chrome\|edge` | Use this browser for the Start Menu shortcut |
| `--profile="Profile 2"` | Use this browser profile for the shortcut |
| `--uninstall` | Remove the app, shortcuts and helper registration (your vault is kept) |

## Security design

| Piece | How |
|---|---|
| Vault key | `HKDF-SHA256( PBKDF2-SHA256(master password, salt, 1,000,000 rounds) ‖ device secret )` |
| Encryption | AES-256-GCM with a fresh 12-byte IV on every save |
| Device secret | 32 random bytes, protected by Windows DPAPI (your user account only) |
| Recovery key | The device secret written as 52 letters, for moving to a new PC or reinstalling Windows |
| Where it runs | All crypto runs inside the extension (WebCrypto). The helper only ever sees ciphertext. |
| Autofill safety | The site is always taken from the browser, never from the page. Fill happens only on your click or shortcut, and only in a frame on the matching site. The page cannot see the fill menu (closed shadow DOM). |
| Writes | Atomic (temp file, fsync, rename), with revision checks so two windows cannot overwrite each other |

Your data lives in `%APPDATA%\LocalVault`:

```
vault.json     encrypted vault
device.key     DPAPI-protected device secret
backups\       last 50 encrypted versions
```

To move to another PC, copy `vault.json` and unlock with your master password plus your recovery key.

See [SECURITY.md](SECURITY.md) for the threat model and how to report a problem.

## Build from source

```powershell
node build/build.mjs
```

Creates `dist/LocalVault-Setup.exe` (a Node.js single executable application holding the installer, the helper and the extension) and the source zip.

## Project layout

```
extension/   browser extension: background (crypto, state), content script (autofill), popup, vault app
host/        native messaging helper: reads and writes the encrypted file, DPAPI device secret
install.js   installer (also bundled inside Setup.exe)
build/       release build script
```

## Roadmap

- Chrome Web Store and Edge Add-ons listings
- Firefox support
- TOTP (2FA codes)
- Encrypted export

## License

[MIT](LICENSE)
