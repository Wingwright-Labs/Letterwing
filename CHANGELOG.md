# Changelog

## 0.1.58

**Fixed**
- **Pasting text no longer leaves big gaps.** Text from Word, Outlook or a web page often has empty paragraphs and paragraph spacing between its lines; together with Letterwing's own blank line that made two or three empty lines. Now there's one blank line between paragraphs, never more.
- **Reply in a message window is written there.** Reply, Reply all, Forward and Resend in a message opened in its own window (double-click) now write the mail in that window instead of the main one.
- **A long mail scrolls in a writing window.** Pasting a lot of text into a mail in its own window ran off the bottom of the window; the editor now scrolls.

## 0.1.57

**Changed**
- **Mail history** is back in Settings: Settings → *Mail history*, after Rules. The History tab next to Mail and Calendar is gone. *History of this message…* (right-click a message) works as before.

## 0.1.56

**New**
- **Shared and delegated mailboxes (Microsoft 365):** Settings → Accounts → *Open a shared mailbox* on a Microsoft 365 account.
  - The mailbox gets its own place in the folder list, with its own folders, sync, notifications and signatures.
  - **Sending:** mail goes out either as the mailbox itself (*Send as*, with the copy in the mailbox's Sent Items) or from you *on its behalf* (with the copy in your own Sent Items). You can change this later under the mailbox in Accounts.
  - **Permissions:** Letterwing asks Microsoft for the shared-mailbox permissions the first time, in your browser. Your Microsoft 365 admin still has to give you access to the mailbox, and Send As or Send on Behalf to send from it.
  - **Not included:** a shared mailbox's calendar, rules and automatic replies aren't opened here.
- **Company address book:** when you type in To, Cc or Bcc, people in your organisation's Microsoft 365 directory now show below the people you've written to, marked *Company*.
  - The first time, Letterwing offers to ask Microsoft for permission to read the directory.
  - You can turn it off in Settings → Writing.
- **Flight log, received mail:** the Flight log now counts mail received as well as mail sent: the total, this month, the busiest day and the last 30 days.
  - It shows all mail, or one mailbox at a time.
  - Each message is counted once, even when it moves to another folder or syncs again. Junk and Deleted are left out.
  - The counts stay on this computer and start from this version.
- **Beta versions:** Settings → About → *Get beta versions* offers new versions before they reach everyone.
- **New settings:**
  - **Writing:** turn off the *Send without an attachment?* question.
  - **General:** how long the Undo bar stays after a delete, move or archive (4 to 30 seconds).
  - **Reading:** what time *Tomorrow morning* and *This afternoon* mean in Snooze, Follow up and Send later.
- **Settings → Manage:** templates, saved searches, hidden folders and muted conversations, in one place, to rename, remove, show again or unmute.
- **Reset and export:**
  - Each section of Settings has *Reset this section to defaults*. Lists you made, such as blocked senders, and mail encryption are never reset.
  - Settings → General → *Export settings* saves every setting, and each mailbox's name, badge, colour and signatures, to a file. Passwords and sign-in tokens are never in it.
  - *Import settings* reads that file back on another computer, matching mailboxes by address. Nothing changes until you click Save.

**Changed**
- **Settings is rearranged:**
  - A new **General** section has *When I close the window*, *Start with the computer*, *Mail links* and *Undo*.
  - A new **About** section has the version, Updates and Diagnostics.
  - **Little surprises** and the Flight log have their own section. One switch covers them all, and the separate switches are folded under it.
  - Settings opens on General.
- **Mail history** is now its own view: the 🕘 History tab next to Mail and Calendar.
- **Accounts:** signatures, the S/MIME certificate and the Teams setting now show under each account. *Edit* is only for the name, badge and colour.

## 0.1.55

**New**
- Little surprises: small animations and notes hidden around Letterwing. Turn them all off, or any one, in Settings → Appearance → Little surprises. None of them changes or sends mail, they stay still if your system is set to reduce motion, and they're light: drawn with a little SVG and CSS (no pictures, sounds or libraries), only when they're due, with nothing running in the background.
  - In the empty reading pane:
    - Click the logo five times: it loops the loop. Click once more and it flies off and back.
    - It leans towards your pointer.
    - Late at night (midnight to 04:00) it glides slower, under a moon.
    - In December it wears a Santa hat and it snows; on 1 April the wing flaps the wrong way.
    - Fireworks for New Year's Eve (from 20:00) and New Year's Day, a pink wing on 14 February, and braai tongs on Heritage Day (24 September).
    - A candle on the envelope for a week each year, from the day you installed Letterwing.
    - Coffee before 09:00 on a Monday; sunglasses from 16:00 on a Friday.
  - As you work:
    - Empty your Inbox and the envelope flies across, with "All clear" (once a day).
    - Search for "paper plane". A search that finds nothing gets the envelope's binoculars.
    - Type /about as a subject for a note only you see.
    - Hold Shift while you click Send: a wing flutter plays instead of the sent sound, and feathers drift off the button ("Wing flutter" is also a new sound in Settings → Sounds).
    - Send a mail that says thank you or thanks: a heart floats off Send.
    - Delete a mail: it scrunches into a ball and drops into Deleted Items. Empty Deleted Items: the bin lid flaps shut with a puff.
    - Snooze a mail: an envelope in a nightcap waves from the note.
  - Your numbers (counted on this computer only, from this version on):
    - Your 100th, 500th, 1,000th, 2,500th and 5,000th mail sent with Letterwing each get a note and a show of their own.
    - Flight log, in Settings → Appearance and /about: mails sent, this month, your busiest day, your longest run of working days with mail sent, and the last 30 days.
    - On 31 December, a note with your year on the wing.

**Fixed**
- Text pasted into a mail from a dark page (a dark-mode web app or chat window) kept that page's dark background and light text. It looked fine in the dark editor, but recipients saw a dark grey block. Pasted text now keeps its bold, italics, lists, links and code font, but not the colours, background, fonts and sizes of the page it came from, and its paragraphs get a blank line between them so Outlook doesn't run them together.

## 0.1.54

**New**
- Emoji while writing: typed smileys become emoji as you type the space or punctuation after them, as in Outlook. :-) and :) become 🙂, ;-) 😉, :D 😃, :P 😛, :( 🙁, :'( 😢, <3 ❤️, (y) 👍 and more. Ctrl+Z turns one back into the text you typed, and quoted mail, signatures and links are left alone. Turn it off in Settings → Writing.
- 😊 in the formatting bar opens an emoji picker: search by name ("thumbs", "coffee", "party"), or pick from groups, with your recently used emoji first. Emoji are sent as ordinary text, so every mail app shows them.

## 0.1.53

**New**
- Settings → Storage and privacy → **Save mail in**: choose the folder that Save as EML, MSG and PDF start in, and Open a saved message too. It's your Downloads folder unless you choose another (it was Documents before), and if the chosen folder is gone, for example a removed USB drive, Downloads is used. You can still pick another folder each time you save, and with **The last folder I saved to** the next save starts wherever you saved last (falling back to your chosen folder if that one is gone).

## 0.1.52

**Fixed**
- Reading in a dark theme: a signature (or any box in a mail) with a white background showed as a black box, for example in mail you sent with an Outlook signature. It now sits on the theme's own background, as it already did while writing.

## 0.1.51

**New**
- With no message open, the reading pane shows the Letterwing logo gliding: the envelope floats, its wing flaps and a soft shadow follows. It's drawn in your theme's colours, and stays still if your system is set to reduce motion.

## 0.1.50

**Changed**
- A tidier toolbar when writing: *✍ Signature ▾* only shows when the mailbox you're sending from has more than one signature, and *📋 Templates ▾* only once you've saved a template. *Reports ▾* is now *Options ▾*: the delivery and read reports, and *Save this mail as a template…* (so your first template can be saved from there).

## 0.1.49

**New**
- **@mentions**, as in Outlook: type **@** and the start of a name in your message, and pick the person from the list (↑ ↓ and Enter, or click). Their name goes into the text as *@Name*, linked to their address, and they're added to *To* if they aren't on the mail yet. Just **@** lists the people already on the mail. *Backspace* right after a mention takes it out whole, and *Esc* closes the list. Mentions are written the way Outlook writes them, so people on Microsoft 365 should see that they were mentioned.

## 0.1.48

**Fixed**
- Button text is readable in every theme: in the standard dark theme and in Verdigris, buttons such as *Reply* and *Save* had white text on a light accent. Letterwing now picks dark or white text, whichever reads better on the accent, also for themes and colours you saved earlier. Light Verdigris uses a slightly darker green.
- The ▶ buttons next to sounds and the *Block* button next to the address box are as tall as the box beside them.
- Replying to mail from Outlook: the quoted mail had a blank line under every line. It now keeps its own spacing, in the editor and in what you send.
- In the dark editor, a signature (or quoted mail) with a white background showed as a black box. It now sits on the editor's own background. Recipients still get it as you made it.
- A new-mail alert came up again for a message you had just replied to, when it was still unread: Microsoft 365 sends the answered message back changed, and Letterwing took it for new mail. Only mail that wasn't there before is announced now.

## 0.1.47

**New**
- **Mail history**: Settings → *Mail history* shows what happened to your mail and what did it:
  - a chart of the last 7 or 30 days, with how much each rule handled next to you, blocked senders and muted conversations;
  - a list you can filter (Rules, You, Automatic), search by subject or sender, and click to open the mail.

  Right-click a message → *More* → *History of this message…* (also in the reader's ⋯ menu) answers "how did this get here, and why is it read?". Microsoft 365 rules run on Microsoft's servers, so when mail turns up in a folder by itself, Letterwing works out which rule it most likely was and says *probably*. History starts with this version and is kept on this computer only, for 90 days unless you choose 30 days or a year. It never goes into the log or the diagnostics file.
- **Show conversation**: right-click a message → *Show conversation* lists every mail in it, from the Inbox, Sent, Archive and any other folder, oldest first, each with its folder's name. ✕ or *Esc* goes back.
- **Six new colour themes**: Midnight, Forest and Plum for dark mode, and Paper, Sand and Mist for light mode, in Settings → Appearance → *Colours*. Each preset button now shows its colours.
- **Drafts shows how many drafts there are**, in grey so it doesn't look like unread mail.

**Changed**
- **A shorter right-click menu**: Reply, Show conversation, read or unread (whichever applies), Flag, Move, Archive and Delete stay at the top. Pin, mute, follow-up, snooze and categories are under *Organise*; junk, phishing and blocking under *Junk and blocking*; printing, saving, copying and Resend under *More*.
- **Attachments are easier to see**: they have a bar of their own above the mail, with bigger tiles, how many there are and their size, and *Save all…* for two or more. The message header shows 📎 and how many, and clicking it goes to them. A folded message in a conversation shows 📎 too.
- **Favourites stay put**: All inboxes, the Outbox and Favourites stay at the top of the folder list, and only the folders under them scroll.
- **Folder colours go on the icon**: right-click → *Colour* now fills the folder's icon and leaves its name in the normal text colour. Folders have drawn icons instead of emoji, so the colour can fill them.

## 0.1.46

**New**
- **Write in a window of its own**: ⧉ in the editor moves the mail you're writing to its own window, so you can read other mail beside it. Settings → Writing → *Write mail in its own window* does this for every new mail, reply and forward. Closing the window keeps the draft, and after *Send* the main window says so and offers *Undo* as usual.
- **Several signatures per account**: Settings → Accounts → (edit an account) → *Signatures* holds as many named signatures as you like, for example a full one and a short one. Choose which one new mail starts with and which one replies and forwards start with. While writing, *✍ Signature ▾* switches to another one or takes it off. Your existing signatures carry over as they are.
- **Saved searches**: type a search (with or without *Filters ▾*) and click *☆ Save*: it goes into the folder list under *Saved searches*, and one click runs it again over all your mail. Right-click one to rename it, change it to the search in the box, move it up or down, or delete it.
- **Pin a message**: right-click → *Pin to the top* keeps a message at the top of its folder, under *Pinned*, with a 📌. In conversation view the whole conversation stays on top. A pin stays with the message when you move it. Pins are kept on this computer.
- **Mute a conversation**: right-click → *Mute conversation* for a thread that won't stop. New replies in it arrive already read, with no pop-up and no sound, and show a 🔕. Unmute it the same way.
- **Richer rules (Microsoft 365)**: rules can now also:
  - match on importance (high, normal or low) and on size (at least and at most, in KB);
  - leave mail alone *except when* it's from someone, or its subject, or its subject or body, has certain words;
  - copy mail to a folder, add categories, set the importance and forward mail to whole addresses.

  *Run now* does all of these to mail that's already there, except forwarding: it never forwards old mail. Rules made in Outlook with these parts can now be edited here instead of being read-only. Microsoft 365 rules can't flag mail, so there's no *Flag* in rules.

## 0.1.45

**New**
- **Preview attachments without another app**: click a picture and it opens over the window, fitted to it. Click it for full size, use ← and → for the message's other pictures, and *Esc* to close. A PDF opens in its own Letterwing window with a page list, zoom, rotate and print. Other files open in their app as before, and right-click → *Open with another app* still does that for pictures and PDFs too. Programs and scripts still never open with one click.
- **Open saved emails (.eml) and Outlook messages (.msg)**: double-click one in your file manager (choose Letterwing in *Open with*), run `letterwing message.eml`, drop it on the window, or press *Ctrl+Shift+O*. Each opens in its own window, marked as opened from a file, where you can read it, see its attachments, print it, reply and forward. Mail attached to mail (an .eml or .msg attachment) opens the same way. A file isn't in any mailbox, so there's no Delete, Move or Flag, and Letterwing says it can't check who really sent it.
- **Zoom**: *Ctrl +* and *Ctrl −* make everything bigger or smaller in every Letterwing window, and *Ctrl 0* goes back to 100%. It's kept between runs, and Settings → Appearance → *Zoom* sets it too.
- **Text size when reading**: Settings → Reading makes the emails you read bigger or smaller (80% to 200%), pictures included, without changing the rest of the window.
- **Start with the computer**: Settings → Notifications → *Start with the computer*: not at all, with the window open, or quietly in the tray. On Linux it uses ~/.config/autostart, which KDE, GNOME, Xfce and most desktops follow. Under Hyprland or Sway, add `letterwing --hidden` to your own startup instead.
- **Quiet hours silence new-mail alerts too**: during quiet hours (Settings → Sounds) there are no new-mail pop-ups as well as no sounds. Reminders, follow-ups and snoozed mail still show, silently.

**Fixes**
- A message saved as an Outlook file (.msg) keeps its high or low importance. Before, it was always saved as normal.

## 0.1.44

**New**
- **Undo for delete, move and archive**: after deleting, moving, archiving or reporting junk or phishing, the bar at the top says what happened and has *Undo* for a few seconds. *Ctrl+Z* (or *Z* with single-key shortcuts) does the same. The server is only told once that time is up, so Undo puts the messages back without the server ever seeing the change. Deleting from Deleted Items is still for good straight away, after asking.
- **Changes made without a connection wait instead of bouncing back**: a delete, move, archive, mark as read or flag done while offline stays done here and reaches the server when the connection is back, even after a restart. Before, it was put back with an error. If the server refuses a change (not a connection problem), it's put back and the bar says why.
- **"Send without an attachment?"**: when what you wrote says something is attached (attached, attachment, enclosed, aangeheg…) and nothing is, Letterwing asks before sending. The quoted mail and your signature aren't checked, so a disclaimer doesn't set it off.
- **Diagnostics**: Settings → Storage and privacy → *Diagnostics* shows the version, how each account is syncing and its last error, and what's waiting to reach the server. *Save diagnostics…* saves that and Letterwing's log as one text file to send with a bug report. The log keeps no message text or subjects, no passwords or sign-in tokens, and addresses are shortened.

## 0.1.43

**New**
- **Run a rule now**: rules on the server only sort new mail, so ⋯ → *Run now…* (and the bottom of the rule editor) runs a rule on mail that's already there: pick a folder, with or without its subfolders, or *All folders* (not Drafts, Deleted Items or Junk). Letterwing goes through the mail and moves, marks as read or deletes what matches, and says how many it did. It asks first. In the editor it runs the rule as you've set it, saved or not. Rules with parts made in Outlook that Letterwing can't check, or with no conditions at all, can't be run this way.
- **Formatting for signatures**: the signature editors have a formatting bar: font, size in points, bold, italic, underline, strikethrough, text colour, highlight, alignment, lists, indent, links and clear formatting. New mails get the same bar.

**Fixes**
- A message opened in its own window (double-click, or right-click → open in a new window) scrolls again: a long mail or conversation was cut off after the first screen.
- Signatures and mail look the way Outlook shows them: lines were spaced wider than Outlook spaces them (1.45 to 1.5 times the font size instead of its normal spacing), and a picture in a table, like a signature logo, was squeezed narrower without getting shorter.
- *Link* in the mail editor asks for the address in a row under the toolbar. It did nothing before.

## 0.1.42

**New**
- **Settings, redesigned**: sections in a sidebar (Appearance, Reading, Writing, Notifications, Storage and privacy, Sounds, Keyboard, Accounts, Rules, Calendars), one setting per row in titled cards, switches for on/off, and *What this changes* for the longer explanations. The search, sidebar and buttons stay put while a section scrolls, and the version and update status are at the bottom of the sidebar.
- **Save and Cancel in Settings**: changes wait for *Save*, and a click outside no longer closes Settings. Closing with unsaved changes asks first. Colours, density and fonts preview as you change them. What can't wait (rules, blocking a sender, signing in again, removing an account, sound files) says *Applies at once*.
- **Rules**: one row per rule with its folder as a pill and a single ⋯ menu (Edit, Duplicate, Move up/down, Delete). Drag rules to change their order.
- **Calendars settings**: calendars grouped under their mailbox, square colour markers that follow *Colour events by*, and the default reminder time beside *Reminders*.
- **Move a folder into another folder**: drop it on the middle of a folder (or on a mailbox heading for the top level). The top and bottom edges still reorder.
- **Hide folders**: right-click → *Hide folder* (Sync Issues, say). *N hidden folders* under the mailbox shows them again, and right-click → *Unhide folder* brings one back.

**Changes**
- Favourite folders show a filled ★ in the folder list.
- The Reply / Reply all / Forward / Original colours buttons under a message's addresses are gone: the toolbar has them.

## 0.1.41

**New**
- **Rule alerts**: a rule that moves mail can now *show a desktop alert* or *play a sound* when it does, like Outlook's *Set notification* (Settings → Rules → edit a rule → *When it moves a message*). Letterwing does this while it's running.
- **Add a calendar from a link**: *+ Add calendar from a link* in the calendar sidebar takes a calendar someone shared or published as a link (.ics or webcal://).

**Fixes**
- Switching from the Calendar back to Mail no longer leaves the message list showing old mail (or nothing) until Letterwing is restarted. The list is where you left it.
- Mail from Outlook no longer has a gap under every line: it's spaced as Outlook shows it.

## 0.1.40

**New**
- **Choose which Teams opens your meetings**: Settings → Accounts → Edit → *Open Teams meetings with*. Pick the Teams app, the browser, or on Linux one particular Teams launcher (handy with a separate Teams profile per organisation). *Join* in the calendar uses the event's account.
- **Colour events by mailbox**: Settings → Calendars → *Colour events by* → *Mailbox* shows each account's events in its badge colour, so you can tell accounts apart at a glance. *Calendar* (the default) works as before.

**Fixes**
- Linux: joining a Teams meeting no longer fails with "Unknown protocol 'msteams'" when the Teams launcher can't be given the link. The meeting opens in the browser instead. (To open it in the app, its launcher needs `%u` in its Exec line.)

## 0.1.39

**New**
- **Save messages as files**: right-click a message → *Save as EML…* (the message exactly as received) or *Save as MSG (Outlook)…* (opens in Outlook, with its attachments). Select several messages to save them all into a folder. Encrypted mail can only be saved as EML, so it stays encrypted.

## 0.1.38

**Fixes**
- Removing an account no longer ends with "Couldn't remove the account: Account not found" (the account was removed; showing its folder afterwards failed).
- Messages at the top of the window have a ✕ to close them. A closed sync error stays hidden until it changes, and errors from removed accounts no longer show.

## 0.1.37

**Fixes**
- Removing an account no longer freezes Letterwing. Deleting its mail from this computer used to take a very long time for big mailboxes; it now takes a moment. If a removal was cut short (for example by quitting), Letterwing finishes it at the next start.
- Syncs that delete mail are faster too.

## 0.1.36

**Sending**
- **Undo send**: a few seconds to take a message back after pressing Send (Settings → General; 5 seconds unless you change it).
- **Send later**: the ▾ next to Send schedules a message (in an hour, this afternoon, tomorrow morning, Monday, or a time you pick). Scheduled mail waits in the Outbox; *Send now* sends it straight away.
- **Templates**: 📋 Templates in the editor inserts saved text; *Save this mail as a template* makes one. *Quick reply* in a message's Actions menu answers with one.
- **Signed and encrypted mail (S/MIME)**: add your certificate in Settings → Accounts → Edit, then use 🔏 Sign and 🔒 Encrypt when writing. Signed mail you receive says who signed it and whether to trust it; encrypted mail opens with your certificate.

**Reading and organising**
- **Unsubscribe** from mailing lists with one click, from a bar above their messages.
- **Snooze**: right-click a message to have it come back later (it waits in a Snoozed folder and returns unread, with a notification).
- **Follow up**: right-click to flag a message and get a reminder at a set time.
- **Outlook categories** show on messages in their colours (Microsoft 365). Right-click → *Categorise* to set them.
- **Out of office**: set automatic replies for Microsoft 365 accounts in Settings → Accounts.
- **Read offline**: full messages from the last month download in the background (Settings → General).
- **Big folders scroll smoothly**: the message list only draws what's on screen.
- **Emoji keep their colours** in dark mode.

**Privacy and accessibility**
- **Encrypt mail on this computer** (Settings → General, off by default): message text is stored encrypted with a key in your system keyring.
- Better with screen readers: messages, dialogs, the editor's fields and notices are all announced properly, and folded messages in a conversation open with the keyboard.

**Behind the scenes**
- Automatic tests now start Letterwing itself and click through it on Windows and Linux before each release.

## 0.1.35

**Reading and writing**
- **Reply, Reply all and Forward** are first in the toolbar and bigger under each message.
- **Signatures in dark mode** look like Outlook's: names and labels no longer disappear (dark on dark), logos stay see-through, and there are no spelling underlines in signatures.
- The compose **☾ Dark / ☀ Light** switch is for that mail only: new mails follow the app's theme.
- **Teams meeting links** open in the Teams app when it's installed (otherwise the browser).
- Dragging mail shows a small see-through label, so you can see the folders under it.

**Notifications**
- **Hide notifications by themselves**: when the desktop does, after 5 seconds to 2 minutes, or never (they stay until you close them). For every notification. Settings → General.
- **Choose which calendars give reminders**: Settings → Calendars.

**Settings and rules**
- **Search in Settings**: type what you're looking for and pick it.
- **Rules**: *+ New rule* is at the top, with a search over your rules.
- **What's new**: after an update Letterwing shows what changed, with *Got it* or *Show me later*.
- Folder right-click menu: **Minimise all folders** / **Expand all folders**.
- The volume slider's line now matches how far the knob goes.

**Fixes**
- Adding a Gmail account: if a permission box on Google's page was left unticked, or the browser signed in to a different Google account, Letterwing now says so instead of "Command failed".
- If part of the window fails to draw, it shows a message with *Try again* instead of a blank window.

## 0.1.34

**Keep mail on this computer**
- New in Settings → General: keep only the newest mail in each folder, or **the last 1, 3 or 6 months, the last year, or all mail, in every folder of every account**. Older mail downloads in the background, a few hundred messages at a time.
- The default is **the last 3 months**. Mail older than the period you choose is removed from this computer only: it stays on the server, and scrolling down or searching still finds it. Flagged mail and drafts are always kept.
- Settings shows how many messages are stored, how far back they go and how much space they take.

**Folder pane**
- **Outlook's order**: Inbox first, then your own folders, then Drafts, Sent Items, Archive, Junk and Deleted Items at the bottom.
- **Drag folders into your own order** (folders at the same level), and drag Favourites too. Right-click a mailbox → *Put folders back in the usual order* to undo.
- Favourites show which mailbox they're from: **"ISS - Inbox"**.

**Reading**
- **Mark as read after** 5 s, 10 s, 30 s, 1, 2 or 5 minutes open, as well as as soon as it opens, when you move off it, or only by hand (Settings → General).
- **Clicking a conversation shows**: only its newest message, the whole conversation with the newest open, or every message open (Settings → General).

**Other**
- **+ Add account** in Settings → Accounts. Adding an account no longer leaves Continue greyed out: it says what's missing.
- Letterwing remembers its **window size, position and maximised state**.
- Fixed: calendars weren't refreshing with each mail sync.

## 0.1.33

Windows and Linux only: no Mac version this time (0.1.27 remains the latest for macOS).

**Search**
- **Search now looks on the server too**, so it finds older mail that was never downloaded to this computer (Microsoft 365, Gmail and other mail servers). Mail already on this computer shows straight away; older mail found on the server follows a moment later.
- **Filters ▾** next to the search box: from, to or cc, subject, words, has attachments, unread, flagged, a date range, mailbox and folder.
- Or type them: `from:` `to:` `subject:` `has:attachment` `is:unread` `is:flagged` `after:2026-01-31` `before:` `in:Sent` `mailbox:`.
- Choose **All mail** or **This folder** next to the search box.

**Message list**
- **Replied and forwarded arrows** (↩ ↪) next to the date, including replies and forwards sent from Outlook or your phone. Replying or forwarding in Letterwing marks the original on the server too, so Outlook shows it as well.
- **Collapse Today, Yesterday, This week** and the other date groups: click the heading (right-click to collapse or expand them all). A collapsed group shows how many messages and unread are inside.
- **Drag to resize** the folder pane and the message list (double-click the edge to go back to the default). Sizes are remembered.

**Rules from the right-click menu** (Microsoft 365)
- Right-click a message → **Rules**: *Always move mail from … to* a folder, *Always mark … as read*, *Always delete …*. Made on the server straight away, and applied to the messages you selected.
- Or start a rule pre-filled from the sender, their whole domain, the subject or the recipient, and finish it in the rule editor. Also in the reader's **Actions ▾** menu, and on a folder: *New rule to move mail into this folder*.

**Writing**
- **☾ Dark / ☀ Light** button in the compose bar: the writing area only, on a dark or light background. Recipients get the mail as written.
- **Two signatures**: one for new mails and one for replies and forwards (or none, or the same). Settings → Accounts → Edit.

**Window and notifications**
- **What the close button does**: keep running in the tray, minimise, quit, or ask each time (Settings → General).
- **Unread count on Letterwing's icon** in the taskbar or dock (Settings → General, on by default).
- **Pin folders to Favourites** straight from the folder pane: point at a folder and click ☆.
- Colour Mail icon, matching Calendar's.

After updating, each folder reloads its newest mail once, so existing messages get their replied and forwarded arrows.

## 0.1.31

**Sounds** (new **Settings → Sounds** tab)
- Choose a sound for **new mail**, **calendar reminders** and **mail sent**: 12 built-in Letterwing tones (Chime, Droplet, Wingbeat, Soft bell, Pop, Marimba, Retro, Ripple, Knock, Sparkle, Swoosh, Gentle alarm), your desktop's system sound, no sound, or **your own sound file** (.wav, .mp3, .ogg, .flac, .m4a and more). Press ▶ to hear any of them.
- **Each mailbox can have its own sounds**, so you can tell by ear which one got mail.
- **Particular senders**: give an address (boss@company.com) or a whole domain (@client.co.za) its own new-mail sound, whichever mailbox it arrives in.
- **Volume**, **quiet hours** (notifications still show, silently) and an option to only hear sounds while Letterwing is in the background.

**Accounts**
- Settings → Accounts → **Edit** now changes an account's **name**, **badge** (up to 4 letters) and **colour**, as well as your name and signature.
- **Sign in again** button for each Microsoft 365 and Google account, so you can renew a sign-in at any time, not only when the red bar asks.
- Microsoft 365: the permission for **mail rules** is now part of the normal sign-in, so one approval (yours, or your administrator's for the whole organisation) covers mail, calendar and rules. No separate approval from the Rules tab. Accounts already signed in get it the next time they click **Sign in again**.

**Folder pane**
- **Collapse and expand** folders with subfolders, each account, and Favourites, with the ▸/▾ arrows. Right-click an account for *Collapse all folders* / *Expand all folders*, or a folder for *Collapse subfolders* / *Expand all subfolders*. ← and → work too.
- A collapsed folder shows how many unread messages are inside it (+3). What you collapse is remembered.
- Folders kept inside Inbox (or another special folder) on the server now show under it, as they do in other mail apps, instead of at the top level.

## 0.1.27

- When the calendar finds that an account needs you to sign in again, the bar now shows the **Sign in again** button too, and says "*Account*: needs you to sign in again" like mail does. Mail and calendar share one sign-in, so signing in once fixes both.

## 0.1.26

**Microsoft sign-in has moved to Letterwing's own app**
- Letterwing now signs in to Microsoft 365 through its own app registration (Wingwright Labs), which any organisation can use. Before, it only worked for one organisation.
- After updating, each Microsoft 365 account asks you to **sign in again** once: click **Sign in again** in the red bar. Your mail, folders and settings stay as they are.
- An organisation that hasn't approved the new app yet: an administrator signs in once and ticks *Consent on behalf of your organization*, or uses the approval link Letterwing shows. After approving, the browser shows a page that says whether it worked, instead of "can't connect".
- When a saved sign-in stops working (expired, revoked or changed), Letterwing now says so with a **Sign in again** button, instead of a token error. It checks you sign in to the same mailbox.
- Fixed: the admin approval link stopped working because Microsoft no longer accepts the way it was built.

**Reading**
- **Double-click a message** (or press Enter, or right-click → *Open in new window*) to open it in its own window. Replying, forwarding and resending from there open in the main window.
- **Light / Dark** button on the reader toolbar: show the email body on a light background as it was sent, or in dark colours, whatever your theme.
- **Actions ▾** on the reader toolbar: *Resend this message*, *Open in new window*, *Copy sender address*, *Copy subject*.
- **Resend**: sends a message again as a new one, with the same recipients, subject, text and attachments, ready to change first. Also in the right-click menu.

**Writing**
- **❗ Important** marks a mail as high importance.
- **Reports ▾**: ask for a **delivery report** and/or a **read report**. Recipients' mail programs decide whether to send read reports.
- **Fonts** (Settings → General): choose the app's font, and the font and size new mails are written in (recipients see it too). Any installed font.

**Security**
- Electron updated to 44.12.2, with its security fixes (certificate checks, Node and Chromium fixes). Mail and sanitising libraries updated too.
- Attachments that are programs or scripts (.exe, .js, .lnk, .hta, .sh, .desktop and others) are no longer opened with one click: Letterwing explains why and offers to save them instead. On Windows, saved and opened attachments are marked as downloaded, so SmartScreen and Office's Protected View apply.
- Replying to or forwarding a message no longer loads its remote pictures or backgrounds (which would tell the sender you opened it). Reopened drafts and signatures are cleaned the same way. Recipients still get the pictures.
- Downloaded updates (.deb, .rpm, .pacman, .tar.gz, portable .exe) are checked against the release's checksums before they're opened.
- Security "None" for mail servers now only works for a server on this computer, so passwords are never sent unencrypted over a network. CalDAV addresses must use https, and calendar subscriptions are always fetched over https.
- The Microsoft 365 sign-in is only ever sent to Microsoft Graph.
- Installed copies ignore developer options, and the app's internal connection only accepts its own window; Letterwing's own data files can't be attached to a mail.
- The privacy policy now mentions that the spelling checker downloads its dictionary (on Linux and Windows) the first time.

## 0.1.24

- The Linux packages (.deb, .rpm, Arch) now carry Letterwing's app details, so package installers and software centres show its name, author (Wingwright Labs) and licence (MIT) instead of "Letterwing-0", "Unknown author" and "Unknown".

## 0.1.23

- The tabs at the top of Settings (General, Theme, Keyboard, Accounts, Rules, Calendars) were squeezed into a thin line when the window wasn't tall enough, so you couldn't switch tabs. They always show now.

## 0.1.22

- Pressing Enter while writing a mail starts a new line straight below, instead of leaving a blank line in between. Press Enter twice for a gap between paragraphs. Recipients see the same spacing you do.

## 0.1.21

- A brief drop in your connection (mobile data, switching Wi-Fi) no longer shows an error: Letterwing quietly tries again a couple of times first. Sending and moving mail aren't repeated, so nothing gets sent twice.
- When Microsoft 365 really can't be reached, the message says why in plain words, for example "Couldn't reach Microsoft 365 (the connection timed out). Check your internet connection", instead of "fetch failed".

## 0.1.20

- When Letterwing can't unlock your saved sign-in (the system keyring isn't running or isn't unlocked yet), it now says so and tells you your account is fine. Before, it said "not signed in, remove and re-add the account", which would have thrown away a sign-in that was still good.
- Inbox, Sent, Drafts, Deleted and Junk on Microsoft 365 no longer turn into ordinary folders when Microsoft is busy. If they had, they're recognised again after the update.
- Marking mail read, unread, flagged or unflagged now goes back if the server doesn't accept it. Before, a change that didn't reach the server could leave an unread count that no message in the list matched.

## 0.1.19

- Letterwing now lives at [github.com/Wingwright-Labs/Letterwing](https://github.com/Wingwright-Labs/Letterwing) and its website at [wingwright-labs.github.io/Letterwing](https://wingwright-labs.github.io/Letterwing/). Update checks use the new address.

## 0.1.18

- Mail rules for Microsoft 365: **Settings → Rules** shows the rules on your mail server, in the order they run. Switch them on or off, change the order, edit, delete, or make new ones: from, sent to, subject or body words, attachments → move to a folder, mark as read, delete, stop. They run on the server, so they work when Letterwing is closed and on your other devices.
- Right-click a message → *Create rule from this…* fills in the sender, and the folder it's in.
- Rules made elsewhere with options Letterwing can't edit (forwarding, categories, exceptions and so on) are described in plain words and kept intact: you can still switch them on or off, reorder or delete them.
- Rules need one more Microsoft permission, asked for only when you open Rules, so mail and calendar keep working where it isn't approved. The admin approval link now includes it.

## 0.1.17

- While writing a message you can click another email to read it. Your draft is saved and steps aside, and *Back to draft* at the top takes you straight back to it, as you left it.

## 0.1.16

- Printing a conversation or saving it as PDF also puts the newest message first, matching the screen.

## 0.1.15

- Conversations show the newest message at the top, so the latest reply is the first thing you see.

## 0.1.14

- Folders other than Inbox, Sent and Drafts (such as ones your mail rules file into) now get their new mail. Before, they showed the new unread count but not the messages. They now update when their count changes and every time you open them.

## 0.1.13

- Signatures follow dark mode in the editor: text in the theme's colours, logos and pictures kept as they are.
- Signatures can include pictures: *Add picture…* in Settings → Accounts → Name & signature, or paste or drag one in. A whole signature made as a picture works too.

## 0.1.12

- The message editor follows dark mode too: your text, your signature and the quoted original all in dark colours, with pictures such as logos kept as they are. Recipients still get normal black on white.

## 0.1.11

**Emails follow your theme**
- In dark mode, emails are no longer bright white: plain emails use your theme's colours, and designed emails (newsletters, receipts) are turned dark with their pictures kept in their real colours.
- *Original colours* on any message shows it exactly as sent; Settings → General → *Email colours* can make that the default.

## 0.1.10

**Phishing warnings**
- A red banner on messages that fail your mail server's sender check (they may not really be from who they say), and an amber one for weaker signs, such as a sender name pretending to be another address.

**Block senders**
- Right-click a message → *Block* the sender, or everyone at their domain: their mail goes straight to Junk. Manage the list in Settings → General.
- On Microsoft 365, blocking an address also adds it to Microsoft's own blocked list, so it works on every device.

**Junk and phishing reports**
- *Report phishing* in the message menu.
- On Microsoft 365, *Not junk* uses Microsoft's own action (back to the Inbox, sender unblocked), and *Move to Junk* / *Report phishing* report to Microsoft's filter where available.
- Marking something *Not junk* also lifts a block on its sender.

## 0.1.9

**Printing**
- Print a message or a whole conversation (Ctrl+P, the Print button, or right-click), or save it as a PDF.
- Each message prints with its From / Sent / To / Cc / Subject header; web images only where you loaded them.

**Calendar**
- Drag events to move them to another time or day, or drag the bottom edge to change how long they are (month view too). Escape cancels.
- Repeating events ask whether to change just this event or the whole series when moving, editing or deleting.
- Repeating events on Google and other CalDAV calendars can now be edited, and single occurrences deleted.

**Outbox**
- Mail sent without a connection waits in the Outbox (in the sidebar) and sends itself when you're back online.
- Send now, edit or delete anything waiting there.

**Letterwing as your mail app**
- Settings → General → *Make Letterwing my default mail app*: clicking an email address anywhere opens a new message, filled in.

**Easier sign-in at other organisations**
- Cancel a sign-in that's waiting for the browser.
- If a Microsoft 365 organisation hasn't approved Letterwing yet, Letterwing gives you the exact link to send your IT admin.

## 0.1.8

Not published separately; everything is in 0.1.9.

## 0.1.7

- Messages stay unread while you read them and are marked read when you move off them. Settings → General → *Mark messages as read* offers: when I move off them, as soon as I open them, after 5 seconds, or only when I mark them (Ctrl+Q).
- Marking a message read or unread by hand is always respected.
- Fixed: some new Microsoft 365 messages showed as "(unknown sender)" / "(no subject)" with the wrong time. Affected messages are repaired automatically.

## 0.1.6

- Microsoft 365: new mail shows up within about 10 seconds while Letterwing is on screen (it used to check once a minute), every 30 seconds in the tray, and straight away when you bring the window back or wake the computer.
- The checks are quiet: no spinning sync icon every few seconds.
- Gmail and IMAP accounts, which already get mail instantly, react a little faster.

## 0.1.5

**Fits any window size**
- Adapts to whatever size you give it, for tiling window managers and split screens.
- Narrower windows tuck the folder list into a ☰ drawer; very narrow windows show the message list and the open message one at a time, with a Back button (or Esc).
- The calendar shows Day or Month in narrow windows, and event details float over the grid.
- Settings → General → Layout can force a layout. The window can be as small as 360×400.

**Favourite and colour-coded folders**
- Right-click a folder → *Add to favourites*: favourites from all accounts appear together at the top of the sidebar, and can be reordered.
- Right-click a folder → *Colour*, with 8 colours or any custom colour. Folders keep both when renamed.

**Calendar by account or side by side**
- Show all calendars together, one account at a time, or each account side by side.
- The calendar list is grouped by account, with one tick to show or hide a whole account; right-click a calendar to show only that one or give it your own colour.

**Light and dark mode**
- Switch with the sun/moon button at the top right, or choose Light, Dark or Match system in Settings. Custom theme colours are kept per mode.
- Sync, the light/dark switch and Settings are icons at the far right of the top bar.

## 0.1.4

Not published separately; everything is in 0.1.5.

## 0.1.3

- Microsoft 365 sign-in: work and school accounts, mail and calendar.
- Right-click menus for messages, folders, accounts, All inboxes, calendar events, attachments, and text and links.
- Folder management: mark all as read (on the server), empty Trash/Junk, new, rename and delete folders.
- Permanently deleting from Trash now asks first.

## 0.1.2

- Gmail: sending works.
- Each account's email address shows in the sidebar, so several accounts from the same provider can be told apart.

## 0.1.0 – 0.1.1

Not published (test builds).
