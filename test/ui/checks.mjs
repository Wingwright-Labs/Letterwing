// The screen tests: each check is [name, JavaScript run in the app's page that returns true, or what went wrong].
// Steps between them (waits, menu answers) are plain capture steps.
const $ = (sel) => `document.querySelector(${JSON.stringify(sel)})`
const $$ = (sel) => `document.querySelectorAll(${JSON.stringify(sel)})`
const until = (cond, ms = 5000) =>
  `(async () => { const t = Date.now(); while (Date.now() - t < ${ms}) { const r = (() => { ${cond} })(); if (r === true) return true; await new Promise((f) => setTimeout(f, 100)) } return (() => { ${cond} })() })()`

// Visible controls a screen reader can't name: buttons with no text or label, fields with no label
const unnamed = `const bad = [...document.querySelectorAll('button, [role=button], a[href], input, select, textarea')].filter((el) => {
  if (!el.getClientRects().length) return false
  if (el.matches('input, select, textarea')) return !(el.labels && el.labels.length) && !el.getAttribute('aria-label') && !el.title
  const n = (el.getAttribute('aria-label') || el.title || el.textContent || '').trim()
  return !/[\\p{L}\\p{N}]/u.test(n)
}).map((el) => el.outerHTML.slice(0, 80)); return bad.length === 0 || bad.slice(0, 5)`

export const steps = [
  ['size', '1300x800'],
  ['check', ['the message list shows the mailbox', until(`const n = ${$$('.msg')}.length; return n > 5 || 'rows: ' + n`, 10000)]],
  ['check', ['only the rows on screen are drawn', `const n = ${$$('.msg')}.length; return n < 80 || 'drew ' + n + ' of 300 rows'`]],
  // Calendar and back: the list stays where it was (hidden, it used to measure every row as 0 high and draw old mail)
  ['js', `${$('.message-list')}.scrollTop = 3000`],
  ['wait', 400],
  ['js', `window.__lwRows = ${$('.msg')}.textContent; ${$('button[title^="Calendar"]')}.click()`],
  ['check', ['the Calendar opens', until(`return !!${$('.cal-add-link')} || 'no calendar sidebar'`)]],
  ['check', ['every control in the Calendar has a name', unnamed]],
  ['js', `${$('.cal-add-link')}.click()`],
  ['check', ['the Calendar can add a calendar from a link', until(`return !!${$('.cal-add-form input')} || 'no form'`)]],
  ['js', `${$('button[title^="Mail"]')}.click()`],
  ['check', ['back from the Calendar, the message list is where it was', until(`const l = ${$('.message-list')}; const r = ${$('.msg')}; return (l.scrollTop > 2500 && !!r && r.textContent === window.__lwRows) || 'scrollTop ' + l.scrollTop + ', first row ' + (r ? r.textContent.slice(0, 40) : 'none')`)]],
  ['js', `${$('.message-list')}.scrollTop = 0`],
  ['wait', 400],
  ['check', ['day headings', `return [...${$$('.day')}].some((d) => /today/i.test(d.textContent)) || 'no Today heading'`]],
  ['check', ['rows are announced to screen readers', `const r = ${$('.msg')}; return (r.getAttribute('role') === 'option' && /Retha/.test(r.getAttribute('aria-label'))) || r.outerHTML.slice(0, 200)`]],
  ['check', ['every control in the main window has a name', unnamed]],
  // The test account can't reach a server, so its sync error shows: ✕ must close it
  ['check', ['a sync error shows a banner with ✕', until(`return !!document.querySelector('.banner .banner-close') || 'no banner'`, 15000)]],
  ['js', `document.querySelector('.banner .banner-close').click()`],
  ['check', ['✕ closes the banner', until(`return !document.querySelector('.banner') || document.querySelector('.banner').textContent`)]],
  ['js', `${$('.msg')}.click()`],
  ['check', ['clicking a row opens it in the reader', until(`const h = ${$('.reader h1, .reader h2, .reader .subject-line')}; return (!!h && h.textContent.includes('Sure Retha')) || (h ? h.textContent : 'no heading')`)]],
  ['check', ['dark mode keeps emoji colours', until(`const f = ${$('.mail-frame')}; return (!!f && f.srcdoc.includes('lw-emoji')) || 'emoji not marked'`)]],
  ['js', `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`],
  ['check', ['arrow down moves to the next message', until(`const p = ${$('.msg.primary')}; return (!!p && /Test message 1(?!\\d)/.test(p.textContent)) || (p ? p.textContent.slice(0, 80) : 'none')`)]],
  ['check', ['the reader shows the whole conversation', until(`const n = ${$$('.reader .card')}.length; return n === 3 || n + ' messages'`)]],
  ['check', ['no second row of Reply buttons under the addresses', `return !${$('.reader .card-actions')} || 'card buttons still there'`]],
  ['js', `${$('.msg.primary')}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`],
  ['wait', 2500],
  ['window', 'popout'],
  ['check', ['a message window shows the whole conversation', until(`const n = ${$$('.reader .card')}.length; return n === 3 || n + ' messages'`)]],
  // A long mail scrolls inside the window instead of running off its bottom
  ['js', `const tall = document.createElement('div'); tall.style.height = '4000px'; ${$('.reader-scroll')}.append(tall)`],
  ['check', ['a long mail scrolls in the message window', `const s = ${$('.reader-scroll')}; s.scrollTop = 500; const r = s.getBoundingClientRect(); return (r.bottom <= innerHeight + 1 && s.scrollTop > 0) || 'bottom ' + Math.round(r.bottom) + ' of ' + innerHeight + ', scrollTop ' + s.scrollTop`]],
  ['js', 'window.close()'],
  ['window', 'main'],
  ['wait', 300],
  ['js', `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`],
  ['check', ['a signed message says who signed it', until(`const b = ${$('.smime-bar')}; return (!!b && /Signed by Anna Smit, but/.test(b.textContent) && b.classList.contains('warning')) || (b ? b.textContent : 'no signature line')`)]],
  ['js', `[...${$$('.day')}].find((d) => /today/i.test(d.textContent)).click()`],
  ['check', ['a day heading folds its messages away', until(`const d = [...${$$('.day')}].find((d) => /today/i.test(d.textContent)); return d.getAttribute('aria-expanded') === 'false' || 'still open'`)]],
  ['js', `[...${$$('.day')}].find((d) => /today/i.test(d.textContent)).click()`],
  ['js', `${$$('.msg')}[2].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 400, clientY: 300 }))`],
  ['check', ['right-click → Select all', until(`const a = ${$$('.msg.active')}.length, n = ${$$('.msg')}.length; return a === n || a + ' of ' + n`)]],
  // Folders: hide and unhide, and the favourite star
  ['js', `[...document.querySelectorAll('.account .folder')].find((f) => /Projects/.test(f.textContent)).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))`],
  ['check', ['right-click → Hide folder takes it out of the list', until(`return (![...document.querySelectorAll('.account .folder')].find((f) => /Projects/.test(f.textContent)) && /1 hidden folder/.test(document.querySelector('.hidden-folders')?.textContent)) || 'still listed'`)]],
  ['js', `document.querySelector('.hidden-folders').click()`],
  ['check', ['"1 hidden folder" shows it again, faded', until(`const f = [...document.querySelectorAll('.account .folder')].find((f) => /Projects/.test(f.textContent)); return (!!f && f.classList.contains('is-hidden')) || 'not shown'`)]],
  ['js', `[...document.querySelectorAll('.account .folder')].find((f) => /Projects/.test(f.textContent)).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))`],
  ['check', ['right-click → Unhide folder', until(`return (!document.querySelector('.hidden-folders') && !![...document.querySelectorAll('.account .folder')].find((f) => /Projects/.test(f.textContent)) && ![...document.querySelectorAll('.account .folder')].find((f) => /Projects/.test(f.textContent)).classList.contains('is-hidden')) || 'still hidden'`)]],
  ['js', `[...document.querySelectorAll('.account .folder')].find((f) => /Projects/.test(f.textContent)).querySelector('.pin').click()`],
  ['check', ['a favourite folder shows a filled star', until(`const p = [...document.querySelectorAll('.account .folder')].find((f) => /Projects/.test(f.textContent)).querySelector('.pin'); return (p.textContent === '★' && getComputedStyle(p).visibility === 'visible') || p.textContent + ' ' + getComputedStyle(p).visibility`)]],
  ['js', `[...document.querySelectorAll('.account .folder')].find((f) => /Projects/.test(f.textContent)).querySelector('.pin').click()`],
  ['js', `${$('[title*="Settings"]')}.click()`],
  ['check', ['Settings opens', until(`return !!${$('.settings-head input')} || 'no settings search'`)]],
  ['check', ['Settings is announced as a dialog', `return ${$('[role=dialog][aria-label=Settings]')} !== null || 'no dialog role'`]],
  ['check', ['every control in Settings has a name', unnamed]],
  ['js', `(() => { const i = ${$('.settings-head input')}; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'notif'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`],
  ['check', ['searching Settings finds things', until(`const n = ${$$('.settings-found button, .settings-found li')}.length; return n > 0 || 'no results'`)]],
  ['js', `(() => { const i = ${$('.settings-head input')}; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ''); i.dispatchEvent(new Event('input', { bubbles: true })) })()`],
  ['wait', 300],
  ['check', ['Settings has a sidebar of ten sections', `return document.querySelectorAll('.settings-nav > button').length === 10 || document.querySelectorAll('.settings-nav > button').length + ' sections'`]],
  ['check', ['Save is off until something changes', `return document.querySelector('.settings-foot .primary').disabled || 'Save is on'`]],
  // Every section: built from cards, and every control has a name
  ['check', ['every Settings section has named controls', `(async () => { const out = []; for (const b of [...document.querySelectorAll('.settings-nav > button')]) { b.click(); await new Promise((r) => setTimeout(r, 500)); if (!document.querySelector('.settings-content .set-card, .settings-content .rules-bar')) out.push(b.textContent + ': no cards'); const r = (() => { ${unnamed} })(); if (r !== true) out.push(b.textContent + ': ' + JSON.stringify(r)) } return out.length === 0 || out })()`]],
  // Signatures: a formatting bar with fonts and sizes
  ['js', `[...document.querySelectorAll('.settings-nav > button')].find((b) => /Accounts/.test(b.textContent)).click()`],
  ['wait', 300],
  ['js', `[...document.querySelectorAll('.account-card .account-row button')].find((b) => b.textContent === 'Edit').click()`],
  ['wait', 300],
  // No signature yet: add one (it becomes the one new mail and replies start with)
  ['js', `[...document.querySelectorAll('button')].find((b) => /Add a signature/.test(b.textContent)).click()`],
  ['check', ['a new signature is chosen for new mail and replies', until(`const n = document.querySelector('select[aria-label="Signature for new mail"]'); const r = document.querySelector('select[aria-label="Signature for replies and forwards"]'); return (!!n && n.selectedOptions[0]?.textContent === 'Signature' && r.selectedOptions[0]?.textContent === 'Signature') || (n ? n.value + '/' + r.value : 'no picker')`)]],
  ['check', ['the signature editor has fonts, sizes and bold', until(`const b = document.querySelector('.signature-format'); return (!!b && !!b.querySelector('[aria-label=Font]') && !!b.querySelector('[aria-label="Font size"]') && !!b.querySelector('[aria-label=Bold]')) || 'no format bar'`)]],
  ['js', `(() => { const e = document.querySelector('.signature-editor'); e.innerHTML = 'Kind regards'; e.focus(); const r = document.createRange(); r.selectNodeContents(e); const s = getSelection(); s.removeAllRanges(); s.addRange(r) })()`],
  ['wait', 150],
  ['js', `document.querySelector('.signature-format [aria-label=Bold]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))`],
  ['js', `(() => { const s = document.querySelector('.signature-format [aria-label="Font size"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '14'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`],
  ['check', ['Bold and a size in points apply to the signature', until(`const e = document.querySelector('.signature-editor'); return (/<b>|font-weight: bold/.test(e.innerHTML) && /font-size: 14pt/.test(e.innerHTML)) || e.innerHTML`)]],
  ['js', `[...document.querySelectorAll('.settings-nav > button')].find((b) => /Calendars/.test(b.textContent)).click()`],
  ['check', ['Calendars groups calendars under their mailbox, with square colours', until(`const g = document.querySelector('.cal-settings-group'); const q = [...document.querySelectorAll('.cal-settings-group .set-row')].find((r) => /Work calendar/.test(r.textContent))?.querySelector('.cal-square'); return (!!g && /me@example.test/.test(g.textContent) && !!q && getComputedStyle(q).borderRadius === '3px' && getComputedStyle(q).backgroundColor === 'rgb(229, 72, 77)') || (q ? getComputedStyle(q).backgroundColor : 'no calendar row')`)]],
  ['js', `(() => { const s = [...document.querySelectorAll('.set-row')].find((r) => /Colour events by/.test(r.textContent)).querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'mailbox'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`],
  ['check', ['Colour events by Mailbox turns the markers the badge colour', until(`const q = [...document.querySelectorAll('.cal-settings-group .set-row')].find((r) => /Work calendar/.test(r.textContent))?.querySelector('.cal-square'); return (!!q && getComputedStyle(q).backgroundColor === 'rgb(59, 130, 246)') || (q ? getComputedStyle(q).backgroundColor : 'none')`)]],
  ['js', `(() => { const s = [...document.querySelectorAll('.set-row')].find((r) => /Colour events by/.test(r.textContent)).querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'calendar'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`],
  ['js', `[...document.querySelectorAll('.settings-nav > button')].find((b) => /Storage/.test(b.textContent)).click()`],
  ['wait', 300],
  ['check', ['Storage and privacy has Diagnostics with Save diagnostics', until(`const c = [...document.querySelectorAll('.set-card')].find((c) => c.querySelector('h3')?.textContent === 'Diagnostics'); return (!!c && [...c.querySelectorAll('button')].some((b) => /Save diagnostics/.test(b.textContent)) && /IMAP|Microsoft|Gmail/.test(c.textContent)) || (c ? c.textContent.slice(0, 200) : 'no Diagnostics card')`)]],
  ['js', `document.querySelector('.overlay').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`],
  ['check', ['clicking outside Settings doesn\'t close it', `return !!document.querySelector('.dialog.settings') || 'closed'`]],
  ['js', `[...document.querySelectorAll('.set-row')].find((r) => /Encrypt mail/.test(r.textContent)).querySelector('input.switch').click()`],
  ['check', ['a change waits for Save', until(`return (!document.querySelector('.settings-foot .primary').disabled && /unsaved/.test(document.querySelector('.settings-foot').textContent)) || 'Save still off'`)]],
  ['js', `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`],
  ['check', ['closing with unsaved changes asks first', until(`const d = document.querySelector('[role=alertdialog]'); return (!!d && /Save changes/.test(d.textContent) && /Discard/.test(d.textContent) && /Keep editing/.test(d.textContent)) || 'no question'`)]],
  ['js', `[...document.querySelectorAll('[role=alertdialog] button')].find((b) => /Keep editing/.test(b.textContent)).click()`],
  ['check', ['Keep editing keeps the change', until(`return (!document.querySelector('[role=alertdialog]') && [...document.querySelectorAll('.set-row')].find((r) => /Encrypt mail/.test(r.textContent)).querySelector('input.switch').checked) || 'lost'`)]],
  ['js', `document.querySelector('.settings-foot .primary').click()`],
  // With a system keyring it turns on and Settings closes; without one (CI) it stays open and says why
  ['check', ['Encrypt mail turns on, or says why it can\'t', until(`const d = document.querySelector('.dialog.settings'); if (!d) return true; const err = d.querySelector('.settings-foot .error'); return (!!err && /keyring/i.test(err.textContent)) || 'message: ' + (err ? err.textContent : 'none')`)]],
  ['js', `[...document.querySelectorAll('.settings-foot button')].find((b) => /Cancel|Close/.test(b.textContent))?.click()`],
  ['wait', 400],
  ['wait', 400],
  ['wait', 1000],
  ['js', `${$$('.msg')}[1].click()`],
  ['wait', 300],
  ['js', `${$$('.msg')}[0].click()`],
  ['check', ['encrypted mail still opens', until(`const f = ${$('.mail-frame')}; return (!!f && f.srcdoc.includes('Sure Retha')) || 'body missing'`)]],
  // Delete, then Undo: the banner offers it, and the message comes back
  ['js', `window.__lwDeleted = ${$('.msg.primary')}.getAttribute('aria-label'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))`],
  ['check', ['deleting offers Undo', until(`const b = ${$('.banner')}; const gone = ![...${$$('.msg')}].some((m) => m.getAttribute('aria-label') === window.__lwDeleted); return (!!b && /Message deleted/.test(b.textContent) && !!b.querySelector('.banner-action') && gone) || (b ? b.textContent : 'no banner') + (gone ? '' : ' (row still there)')`)]],
  ['js', `${$('.banner .banner-action')}.click()`],
  ['check', ['Undo brings the message back', until(`return ([...${$$('.msg')}].some((m) => m.getAttribute('aria-label') === window.__lwDeleted) && /Undone/.test(${$('.banner')}?.textContent ?? '')) || (${$('.banner')}?.textContent ?? 'no banner')`)]],
  // Zoom (Settings → Appearance, Ctrl + / −) applies to the window at once
  ['js', `window.__lwDpr = devicePixelRatio; window.bridge.invoke('saveSettings', [{ zoom: 125 }]).then(() => 'zoomed')`],
  ['check', ['Zoom 125% makes the window bigger', until(`return Math.abs(devicePixelRatio / window.__lwDpr - 1.25) < 0.01 || 'ratio ' + devicePixelRatio / window.__lwDpr`)]],
  ['js', `window.bridge.invoke('saveSettings', [{ zoom: 100 }]).then(() => 'back')`],
  ['check', ['Zoom 100% puts it back', until(`return Math.abs(devicePixelRatio - window.__lwDpr) < 0.01 || 'ratio ' + devicePixelRatio / window.__lwDpr`)]],
  // A saved .eml from disk: its own window, marked as from a file, and its picture previews in the window
  ['js', `window.bridge.invoke('openMailFiles', [['__SAVED_EML__']]).then((r) => JSON.stringify(r))`],
  ['wait', 2500],
  ['window', 'popout'],
  ['check', ['a saved .eml opens in its own window, marked as from a file', until(`return (/Opened from the file/.test(document.querySelector('.file-notice')?.textContent ?? '') && /Site photos/.test(document.querySelector('.reader-subject')?.textContent ?? '')) || (document.querySelector('.reader')?.textContent.slice(0, 200) ?? 'no reader')`)]],
  ['check', ['a message from a file has no Delete, Move or Archive', `return ![...document.querySelectorAll('.reader-toolbar button')].some((b) => /Delete|Move|Archive/.test(b.textContent)) || 'still there'`]],
  ['js', `[...document.querySelectorAll('.chip-open')].find((b) => /site\\.png/.test(b.textContent)).click()`],
  ['check', ['clicking a picture attachment shows it in the window', until(`const i = document.querySelector('.image-viewer img'); return (!!i && i.complete && i.naturalWidth > 0) || (document.querySelector('.image-viewer')?.textContent ?? 'no viewer')`)]],
  ['check', ['every control in the picture viewer has a name', unnamed]],
  ['js', `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`],
  ['check', ['Esc closes the picture, not the window', until(`return !document.querySelector('.image-viewer') || 'still open'`)]],
  ['js', 'window.close()'],
  ['window', 'main'],
  ['wait', 300],
  ['js', `[...document.querySelectorAll('button')].find((b) => /new mail/i.test(b.textContent)).click()`],
  ['check', ['New mail opens the editor', until(`return !!${$('.editor[contenteditable="true"], .compose [contenteditable="true"]')} || 'no editor'`)]],
  ['check', ['every control in the editor has a name', unnamed]],
  ['check', ['no Sign or Encrypt without a certificate', `return ![...document.querySelectorAll('button')].some((b) => /🔏 Sign|🔒 Encrypt/.test(b.textContent)) || 'shown'`]],
  ['check', ['the editor has Templates', `return [...document.querySelectorAll('button')].some((b) => /templates/i.test(b.textContent)) || 'no Templates button'`]],
  ['js', `document.querySelector('.compose .format-bar [aria-label=Link]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))`],
  ['check', ['Link asks for the address in the editor', until(`return !!document.querySelector('.link-row input[aria-label="Link address"]') || 'no link row'`)]],
  // "attached" with nothing attached: asks first (answered Cancel), so the message stays open
  ['js', `(() => { const set = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }; set(${$('.compose input[aria-label=To]')}, 'jo@acme.test;'); set(${$('.compose input[aria-label=Subject]')}, 'The quote'); const e = ${$('.compose .editor')}; e.innerHTML = '<div>Hi Jo, the quote is attached.</div>' + (e.querySelector('.ink-signature')?.outerHTML ?? ''); e.dispatchEvent(new Event('input', { bubbles: true })) })()`],
  ['wait', 300],
  ['js', `${$('.compose button.primary[title^="Send"]')}.click()`],
  ['wait', 800],
  ['check', ['"attached" with nothing attached asks before sending', `return (!!${$('.compose .editor')} && /attached/.test(${$('.compose .editor')}.textContent)) || 'the message was sent without asking'`]],
  ['check', ['the mail editor uses normal line spacing, as Outlook does', `return getComputedStyle(document.querySelector('.compose .editor')).lineHeight === 'normal' || getComputedStyle(document.querySelector('.compose .editor')).lineHeight`]],
  // Signature ▾ in the editor: "No signature" takes it off this mail
  ['js', `[...document.querySelectorAll('.compose button')].find((b) => /Signature ▾/.test(b.textContent)).click()`],
  ['check', ['Signature ▾ → No signature takes the signature off', until(`const e = ${$('.compose .editor')}; return (!!e && !e.querySelector('.ink-signature') && /attached/.test(e.textContent)) || (e ? e.innerHTML.slice(0, 200) : 'no editor')`)]],
  // ⧉ moves the mail to a window of its own, with what was written
  ['js', `${$('.compose button[aria-label="Pop out"]')}.click()`],
  ['wait', 2500],
  ['window', 'popout'],
  ['check', ['⧉ moves the mail to a writing window of its own', until(`const s = ${$('.compose input[aria-label=Subject]')}; const e = ${$('.compose .editor')}; return (!!s && s.value === 'The quote' && /attached/.test(e.textContent) && document.title === 'The quote') || (s ? s.value + ' / ' + document.title : 'no editor')`)]],
  ['check', ['every control in the writing window has a name', unnamed]],
  ['check', ['the writing window has no ⧉ of its own', `return !${$('.compose button[aria-label="Pop out"]')} || 'still there'`]],
  ['js', `${$('.compose button[title="Close and keep the draft"]')}.click()`],
  ['wait', 1500],
  ['window', 'main'],
  ['check', ['the main window is back to the mail list', until(`return !${$('.compose')} || 'the editor is still here'`)]],
  // Pin to the top: right-click → Pin (answered from the menu), first under "Pinned"
  ['js', `window.__lwPin = ${$$('.msg')}[3].getAttribute('aria-label'); ${$$('.msg')}[3].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 400, clientY: 300 }))`],
  ['check', ['right-click → Pin to the top puts it first, under Pinned', until(`const r = ${$('.msg')}; const d = ${$('.day')}; return (r.getAttribute('aria-label') === window.__lwPin && !!r.querySelector('.mark-pinned') && /Pinned/.test(d.textContent)) || (d ? d.textContent : 'no heading') + ' / ' + r.getAttribute('aria-label')`)]],
  // Saved searches: ☆ Save by the search box, then it's in the folder list
  ['js', `(() => { const i = ${$('input.search')}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'from:retha'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`],
  ['check', ['typing a search offers ☆ Save', until(`return !!${$('.search-save')} || 'no Save'`)]],
  ['js', `${$('.search-save')}.click()`],
  ['check', ['☆ Save asks for a name, suggesting the search', until(`const i = ${$('.prompt-dialog input')}; return (!!i && i.value === 'from:retha' && !${$('.prompt-dialog .primary')}.disabled) || (i ? i.value : 'no dialog')`)]],
  ['js', `${$('.prompt-dialog .primary')}.click()`],
  ['check', ['the saved search is in the folder list, and is the one showing', until(`const s = ${$('.saved-search')}; return (!!s && /from:retha/.test(s.textContent) && s.classList.contains('active') && !${$('.search-save')}) || (s ? s.className : 'not in the list')`)]],
  ['check', ['every control in the main window still has a name', unnamed]],
  ['shot', 'last']
]
// Right-click menu answers, in order (capture runs only)
// …and the answer to "Send without an attachment?" (Cancel)
// …then Signature ▾ → No signature, and Pin to the top
export const menuPicks = ['selectAll', 'hide', 'hide', '-', 'off', 'pin']
