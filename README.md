# Letterwing

<img src="docs/img/icon.png" width="96" align="right" alt="">

A customisable desktop mail and calendar app for **Microsoft 365, Google and any IMAP account**. Windows, macOS
and Linux. Website: https://wingwright-labs.github.io/Letterwing/

![Letterwing](docs/img/mail.webp)

## Install

Download from the [Releases page](https://github.com/Wingwright-Labs/Letterwing/releases/latest), then **+ Add account**:
type your address and sign in with Microsoft or Google in your browser.

| Platform | File | Install |
| --- | --- | --- |
| Windows 10/11 | `Letterwing-<ver>-setup-x64.exe` (or `arm64`) | Run the installer. A `-portable-x64.exe` that needs no install is also provided. |
| macOS | `Letterwing-<ver>-mac-arm64.dmg` (Apple silicon) or `-x64.dmg` (Intel) | Open the .dmg and drag Letterwing to Applications. |
| Fedora, RHEL, openSUSE | `.rpm` | `sudo dnf install ./Letterwing-<ver>-linux-x86_64.rpm` |
| Ubuntu, Debian, Mint | `.deb` | `sudo apt install ./Letterwing-<ver>-linux-amd64.deb` |
| Arch, Manjaro | `.pacman` | `sudo pacman -U ./Letterwing-<ver>-linux-x64.pacman` |
| Any other distro | `.AppImage` / `.tar.gz` | `chmod +x Letterwing-*.AppImage && ./Letterwing-*.AppImage` |

The builds are not code-signed yet: on Windows click *More info → Run anyway* on the SmartScreen prompt, and on macOS
right-click the app and choose *Open* the first time.

**Updates:** the Windows installer and the AppImage update themselves (a *Restart to update* button appears). The
portable exe, the Linux packages and macOS show a *vX available* button that downloads the new file.

## Building from source

```sh
npm install
npm run dev          # hot reload
npm test             # cache, compose, calendar, keymap and IMAP/SMTP end-to-end tests (in-memory servers, no network)
npm run typecheck
npm run dist:linux   # or dist:win / dist:mac (each on its own OS; CI builds all three)
```

The *Sign in with Google / Microsoft* buttons need sign-in apps registered once by whoever builds Letterwing; see
[docs/SETUP.md](docs/SETUP.md). Without them, IMAP accounts still work.

## Releasing

Step by step in [docs/RELEASING.md](docs/RELEASING.md). In short: CI (`.github/workflows/build.yml`) tests and
builds every push to main; once it passes, add the version's notes to CHANGELOG.md, set the version, push a `v<version>`
tag, and publish the draft release that build makes. The sign-in IDs come from repository secrets
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_TENANT`.

## Architecture

```
renderer (React)  ──IPC──▶  main process
                             ├─ db.ts          SQLite cache + FTS5 search (node:sqlite, no native modules)
                             ├─ sync.ts        background sync, one connector per account
                             ├─ oauth.ts       browser sign-in, PKCE + loopback, token refresh
                             ├─ store.ts       settings/accounts JSON; secrets via OS keyring (safeStorage)
                             ├─ calendar.ts    calendar sync, invites, reminders
                             ├─ ical.ts        iCalendar parse/expand/write, iMIP replies
                             └─ connectors/    one class per backend: MailConnector (graph.ts, imap.ts), CalendarConnector (calendar.ts)
                                 ├─ graph.ts   Microsoft 365 via Graph (delta sync)
                                 └─ imap.ts    any IMAP server; Gmail via XOAUTH2
```

The UI only reads from the local cache, so it's fast and works offline. **Adding a backend** (EWS, JMAP, POP3...)
means implementing `MailConnector` in `src/main/connectors/` and adding a case to `connectors/index.ts`.

**Customising:** every colour and size is a CSS variable. Settings → Theme has presets, a colour picker and a raw
JSON box for any variable in `styles.css`. Reading pane right/bottom/off, three densities, per-account badge colours.

Privacy: mail HTML is sanitised (DOMPurify) and shown in a sandboxed iframe with no scripts and its own CSP.
Remote images (tracking pixels) are blocked until you click *Load images*.

**Keyboard:** the Classic scheme by default (`Ctrl+Q` read, `Ctrl+U` unread, `Insert` flag, `Ctrl+E`/`F3` search,
`F9` send/receive, `Ctrl+.`/`Ctrl+,` next/previous...). Settings → Keyboard switches to the Single-key scheme or rebinds any
action, including multi-key sequences like `G I`, with conflict warnings. Shortcuts live in `src/shared/keys.ts`: a new
action is one entry in `ACTIONS` plus a handler in `App.tsx`. `F12` opens devtools.

## Roadmap

Shipped so far (see [CHANGELOG.md](CHANGELOG.md) for the details of each release):

- [x] **Read:** Microsoft 365, Gmail and IMAP accounts, folder tree, unified inbox, offline cache, local and server
      search with operators, conversations, flags, categories (Microsoft 365), themes, list virtualisation
- [x] **Write:** compose, reply, forward (business-style quoting), signatures with formatting, templates, send later,
      undo send, offline Outbox, S/MIME, drafts saved to the server
- [x] **Triage:** move, delete and archive with Undo, changes made offline sent when the connection is back, snooze,
      follow-up, unsubscribe, block sender, junk and phishing reports, keyboard shortcuts with an editor
- [x] **Rules (Microsoft 365):** server rules with alerts, drag to reorder, and *Run now* on mail already there;
      importance, size and "except when" conditions; copy, categorise, set importance and forward; out-of-office
      replies (Microsoft 365 rules can't flag mail)
- [x] **Calendar:** Microsoft 365, CalDAV and ICS subscriptions; day, work week, week and month views; create, edit,
      drag to move and resize, invitations with Accept / Tentative / Decline, Teams meetings, reminders
- [x] **Comfort:** attachment preview (pictures and PDFs), opening saved .eml and .msg files, zoom and a reading
      text size, start with the computer, quiet hours for sounds and new-mail alerts, writing in a window of its own,
      several named signatures per account, saved searches, pinned messages and muted conversations
- [x] **Diagnostics:** a log file and *Save diagnostics…* for bug reports
- [x] **Mail history:** what you, your rules, blocked senders and muted conversations did to each message, with a
      chart by rule; *Show conversation* across folders; more colour themes
- [x] **Shared mailboxes (Microsoft 365):** shared and delegated mailboxes with Send As and Send on Behalf, and the
      company address book while addressing mail
- [x] **Settings:** sections for General, Manage and About, reset per section, export and import, beta versions

Next:

- [ ] **Easier updates:** an apt repository for Debian and Ubuntu
- [ ] **Contacts:** an address book and contact groups (Gmail and IMAP directory lookup too)
- [ ] **Code signing** for the Windows and macOS builds
- [ ] **Meeting scheduling:** free/busy when inviting, each event's own reminder with snooze, custom repeats
- [ ] Later: CONDSTORE for big IMAP folders, editing repeating CalDAV events, EWS (on-premises Exchange), JMAP

## Checking UI changes without clicking

`LETTERWING_CAPTURE` runs the app in an offscreen window on a profile of your choice, performs scripted steps and saves
screenshots, then quits:

```sh
LETTERWING_PROFILE=/tmp/letterwing-test LETTERWING_CAPTURE=/tmp/shots \
LETTERWING_STEPS='[["wait",1500],["shot","inbox"],["js","document.querySelector(\".msg\").click()"],["wait",800],["shot","reader"]]' \
npx electron .
```
