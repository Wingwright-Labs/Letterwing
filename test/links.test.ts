import assert from 'node:assert/strict'
import { desktopFileCandidates, execArgs, execTakesLinks, parseDesktopEntry, teamsAppLink } from '../src/main/links'

const join = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%22Tid%22%3a%22x%22%7d'
assert.equal(teamsAppLink(join), 'msteams:/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%22Tid%22%3a%22x%22%7d')
assert.equal(teamsAppLink('https://teams.microsoft.com/meet/123456?p=abc'), 'msteams:/meet/123456?p=abc', 'the newer short meeting links')
assert.equal(teamsAppLink('https://teams.live.com/meet/9876'), 'msteams:/meet/9876')
assert.equal(teamsAppLink('https://teams.microsoft.com/l/chat/0/0'), null, 'only meeting links')
assert.equal(teamsAppLink('https://evil.example/l/meetup-join/x'), null)
assert.equal(teamsAppLink('http://teams.microsoft.com/l/meetup-join/x'), null)
assert.equal(teamsAppLink('not a url'), null)

// Linux: Teams gets the link only when its launcher is given it (%u / %U); a custom launcher without one makes KDE fail
assert.equal(execTakesLinks('[Desktop Entry]\nName=Teams for Linux\nExec=/opt/teams-for-linux/teams-for-linux %U\n'), true)
assert.equal(execTakesLinks('[Desktop Entry]\nExec=sh -c \'teams-for-linux "$@"\' sh %u\n'), true)
assert.equal(execTakesLinks('[Desktop Entry]\nName=Teams - Personal\nExec=sh -c \'teams-for-linux --user-data-dir="$HOME/.teams-data/personal"\'\n'), false)
assert.equal(execTakesLinks('[Desktop Entry]\nExec=teams\n[Desktop Action New]\nExec=teams %u\n'), false, 'only the main entry counts')
assert.equal(execTakesLinks('Name=no entry at all'), false)
assert.deepEqual(desktopFileCandidates('teams-personal.desktop', { XDG_DATA_HOME: '/h/.local/share', XDG_DATA_DIRS: '/usr/share' }, '/h'), [
  '/h/.local/share/applications/teams-personal.desktop',
  '/h/.local/share/applications/teams/personal.desktop',
  '/usr/share/applications/teams-personal.desktop',
  '/usr/share/applications/teams/personal.desktop'
])
assert.equal(desktopFileCandidates('a.desktop', {}, '/h')[0], '/h/.local/share/applications/a.desktop', 'default data dirs')

// Starting a chosen Teams launcher: the link replaces %u, shell-style quoting is undone, other field codes go
const link = 'msteams:/l/meetup-join/19%3ameeting_abc/0?context=x'
assert.deepEqual(execArgs('/opt/teams-for-linux/teams-for-linux %U', link), ['/opt/teams-for-linux/teams-for-linux', link])
assert.deepEqual(execArgs(`sh -c 'teams-for-linux --app.title "Teams - Work" --user-data-dir="$HOME/.teams-data/work" "$@"' sh %u`, link), [
  'sh', '-c', 'teams-for-linux --app.title "Teams - Work" --user-data-dir="$HOME/.teams-data/work" "$@"', 'sh', link
])
assert.deepEqual(execArgs('"/opt/My Teams/teams" --open=%u %i %c 100%%', link), ['/opt/My Teams/teams', `--open=${link}`, '100%'])
const entry = parseDesktopEntry('[Desktop Entry]\nName=Teams for Linux\nName[de]=Teams\nExec=teams-for-linux %U\nMimeType=x-scheme-handler/msteams;x-scheme-handler/web+msteams;\n')
assert.deepEqual(entry, { name: 'Teams for Linux', exec: 'teams-for-linux %U', mimeTypes: ['x-scheme-handler/msteams', 'x-scheme-handler/web+msteams'], hidden: false })
console.log('links tests passed')
