import { useEffect, useState } from 'react'
import type { Account, Category, Folder, Importance, MailRule, RulesResult } from '@shared/types'
import { cantRun } from '@shared/ruleMatch'
import { api } from '../api'
import { AtOnce, Card, Switch } from './settingsUi'

/** A rule to start from, e.g. "Create rule from this message" */
export interface RuleDraft {
  accountId: string
  rule: Partial<MailRule>
}

const EMPTY: MailRule = {
  id: '',
  name: '',
  enabled: true,
  from: [],
  sentTo: [],
  subjectContains: [],
  bodyOrSubjectContains: [],
  hasAttachments: false,
  moveTo: null,
  markRead: false,
  delete: false,
  stop: false,
  other: [],
  readOnly: false,
  hasError: false
}

/** Settings → Rules: the account's server rules (Microsoft 365), in order */
export function RulesSettings({ accounts, draft }: { accounts: Account[]; draft?: RuleDraft }) {
  const [accountId, setAccountId] = useState(draft?.accountId ?? accounts.find((a) => a.kind === 'microsoft')?.id ?? accounts[0]?.id ?? '')
  const [result, setResult] = useState<RulesResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [folders, setFolders] = useState<Folder[]>([])
  const [editing, setEditing] = useState<MailRule | null>(draft ? { ...EMPTY, ...draft.rule } : null)
  const [filter, setFilter] = useState('')
  /** Drag to reorder: the rule being dragged, and the rule it would go before (null: the end) */
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropBefore, setDropBefore] = useState<string | null>(null)
  /** ⋯ → Run now…: the rule whose run panel is open */
  const [runNow, setRunNow] = useState<MailRule | null>(null)
  const account = accounts.find((a) => a.id === accountId)

  const load = async () => {
    if (!accountId) return
    setError(null)
    try {
      setResult(await api.listRules(accountId))
    } catch (e) {
      setError((e as Error).message)
    }
  }
  useEffect(() => {
    setResult(null)
    void load()
    if (accountId) void api.listFolders(accountId).then(setFolders)
  }, [accountId])

  /** Run a change, then show the rules as the server now has them */
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const folderName = (id: string | null) => (id ? (folders.find((f) => f.id === id)?.name ?? 'a deleted folder') : '')

  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (r: MailRule) => words.every((w) => `${r.name} ${summary(r, folderName)}`.toLowerCase().includes(w))
  const rules = result?.state === 'ok' ? result.rules : []

  /** Put the dragged rule where it was dropped, and tell the server the new order */
  const reorder = (id: string, beforeId: string | null) => {
    if (result?.state !== 'ok' || id === beforeId) return
    const moved = rules.find((r) => r.id === id)
    if (!moved) return
    const rest = rules.filter((r) => r.id !== id)
    const at = beforeId ? rest.findIndex((r) => r.id === beforeId) : rest.length
    const next = [...rest.slice(0, at), moved, ...rest.slice(at)]
    if (next.every((r, i) => r.id === rules[i].id)) return
    setResult({ ...result, rules: next })
    void run(() => api.orderRules(accountId, next.map((r) => r.id)))
  }

  const ruleMenu = async (r: MailRule, i: number, e: React.MouseEvent) => {
    const editable = !r.readOnly && r.other.length === 0
    const pick = await api.showMenu(
      [
        { id: 'edit', label: 'Edit…', enabled: editable && !busy },
        { id: 'dup', label: 'Duplicate…', enabled: editable && !busy },
        { id: 'run', label: 'Run now…', enabled: !busy && !cantRun(r) },
        { type: 'separator' },
        { id: 'up', label: 'Move up', enabled: i > 0 && !busy },
        { id: 'down', label: 'Move down', enabled: i < rules.length - 1 && !busy },
        { type: 'separator' },
        { id: 'delete', label: 'Delete…', enabled: !r.readOnly && !busy }
      ],
      { x: e.clientX, y: e.clientY }
    )
    if (pick === 'edit') setEditing(r)
    if (pick === 'run') setRunNow(r)
    // A copy to change before it's saved: nothing reaches the server until Save
    if (pick === 'dup') setEditing({ ...r, id: '', name: `${r.name} (copy)` })
    if (pick === 'up' || pick === 'down') void run(() => api.moveRule(accountId, r.id, pick === 'up' ? -1 : 1))
    if (pick === 'delete' && (await api.confirm({ message: `Delete the rule "${r.name}"?`, detail: 'Mail it already sorted stays where it is.', ok: 'Delete' })))
      void run(() => api.deleteRule(accountId, r.id))
  }

  return (
    <>
      <div className="rules-bar">
        {accounts.length > 1 && (
          <select aria-label="Account" value={accountId} onChange={(e) => (setEditing(null), setRunNow(null), setFilter(''), setAccountId(e.target.value))}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.email}
              </option>
            ))}
          </select>
        )}
        <input className="grow" type="search" placeholder="Search rules: name, sender, folder…" aria-label="Search rules" value={filter} disabled={!rules.length || !!editing} onChange={(e) => setFilter(e.target.value)} />
        <button className="primary" disabled={busy || result?.state !== 'ok' || !!editing} onClick={() => setEditing({ ...EMPTY })}>
          + New rule
        </button>
      </div>
      {error && <div className="error">{error}</div>}
      {!accounts.length && <p className="hint">Add an account first.</p>}
      {accounts.length > 0 && !result && !error && <p className="hint">Loading rules…</p>}
      {result?.state === 'unsupported' && <p className="hint">Rules aren't available for {account?.email ?? 'this account'} yet. For now they work with Microsoft 365 accounts.</p>}
      {result?.state === 'needsApproval' && account && <NeedsApproval account={account} adminLink={result.adminLink} onAllowed={() => void load()} />}
      {result?.state === 'ok' &&
        (editing ? (
          <Card title={editing.id ? `Edit "${editing.name}"` : 'New rule'} aside={<AtOnce>Saved on the server</AtOnce>}>
            <RuleEditor
              rule={editing}
              accountId={accountId}
              folders={folders}
              busy={busy}
              onCancel={() => setEditing(null)}
              onSave={(rule) =>
                void run(async () => {
                  await api.saveRule(accountId, rule)
                  setEditing(null)
                })
              }
            />
          </Card>
        ) : (
          <>
          {runNow && (
            <Card title={`Run "${runNow.name}" now`} aside={<button className="ghost small" onClick={() => setRunNow(null)}>Close</button>}>
              <RunNow key={runNow.id} accountId={accountId} rule={runNow} folders={folders} />
            </Card>
          )}
          <Card
            title={`Rules for ${account?.email ?? ''}`}
            aside={<AtOnce>Changes here are saved on the server at once</AtOnce>}
            note="They sort new mail as it arrives, top rule first, and keep working when Letterwing is closed. Drag a rule to change the order."
          >
            {rules.length === 0 && <p className="hint set-empty">No rules yet.</p>}
            {words.length > 0 && rules.length > 0 && !rules.some(matches) && <p className="hint set-empty">No rule matches "{filter.trim()}".</p>}
            <div className="rules" onDragOver={(e) => dragging && e.preventDefault()} onDrop={() => dragging && dropBefore === null && reorder(dragging, null)}>
              {rules.map((r, i) => {
                if (!matches(r)) return null
                const s = summary({ ...r, moveTo: null }, folderName)
                return (
                  <div
                    key={r.id}
                    className={`rule ${r.enabled ? '' : 'off'} ${dragging === r.id ? 'dragging' : ''} ${dropBefore === r.id ? 'drop-before' : ''}`}
                    draggable={!busy && !words.length}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('text/plain', r.name)
                      setDragging(r.id)
                    }}
                    onDragEnd={() => (setDragging(null), setDropBefore(null))}
                    onDragOver={(e) => {
                      if (!dragging) return
                      e.preventDefault()
                      e.stopPropagation()
                      // The top half of a row: before it; the bottom half: before the next one
                      const box = e.currentTarget.getBoundingClientRect()
                      const below = e.clientY > box.top + box.height / 2
                      setDropBefore(below ? (rules[i + 1]?.id ?? null) : r.id)
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      if (dragging) reorder(dragging, dropBefore)
                      setDragging(null)
                      setDropBefore(null)
                    }}
                  >
                    <span className="rule-grip" aria-hidden title="Drag to change the order">
                      ⠿
                    </span>
                    <Switch label={`${r.name}: ${r.enabled ? 'on' : 'off'}`} checked={r.enabled} disabled={busy || r.readOnly} onChange={(on) => void run(() => api.setRuleEnabled(accountId, r.id, on))} />
                    <div className="grow rule-text">
                      <div className="rule-name">
                        {r.name}
                        {r.hasError && <span className="rule-warn"> · not working (often a deleted folder)</span>}
                      </div>
                      <div className="rule-summary" title={summary(r, folderName)}>
                        {s.replace(/ → \(see below\)$/, '')}
                      </div>
                    </div>
                    {r.moveTo && (
                      <span className="pill folder-pill" title={`Moves mail to ${folderName(r.moveTo)}${r.notify === 'alert' ? ', with a desktop alert' : r.notify === 'sound' ? ', with a sound' : ''}`}>
                        📁 {folderName(r.moveTo)}
                        {r.notify === 'alert' ? ' 🔔' : r.notify === 'sound' ? ' 🔊' : ''}
                      </span>
                    )}
                    <button className="ghost small rule-menu" title="Edit, duplicate, move or delete" aria-label={`${r.name}: more`} onClick={(e) => void ruleMenu(r, i, e)}>
                      ⋯
                    </button>
                  </div>
                )
              })}
            </div>
          </Card>
          </>
        ))}
    </>
  )
}

/** Folder ids under this one, at any depth */
function descendants(folders: Folder[], id: string): string[] {
  const kids = folders.filter((f) => f.parentId === id).map((f) => f.id)
  return kids.flatMap((k) => [k, ...descendants(folders, k)])
}

/**
 * Run a rule on mail already in a folder, or in all of them. Server rules only see new mail, so Letterwing goes
 * through the folder itself and does what the rule does to each message that matches.
 */
function RunNow({ accountId, rule, folders }: { accountId: string; rule: MailRule; folders: Folder[] }) {
  const [where, setWhere] = useState(() => folders.find((f) => f.role === 'inbox')?.id ?? '*')
  const [subfolders, setSubfolders] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ text: string; error: boolean } | null>(null)
  const why = cantRun(rule)
  const all = where === '*'
  const folder = folders.find((f) => f.id === where)
  const hasKids = !!folder && folders.some((f) => f.parentId === folder.id)
  const target = rule.moveTo ? folders.find((f) => f.id === rule.moveTo)?.name : null
  const does = [rule.markRead && 'marked as read', rule.delete ? 'moved to Deleted Items' : target && `moved to ${target}`].filter(Boolean).join(' and ')

  const go = async () => {
    const place = all ? 'every folder' : `${folder?.name ?? 'this folder'}${subfolders && hasKids ? ' and its subfolders' : ''}`
    const ok = await api.confirm({
      message: `Run "${rule.name.trim() || 'this rule'}" on ${place} now?`,
      detail: `Every message there that matches will be ${does}. This can't be undone in one step.`,
      ok: 'Run now'
    })
    if (!ok) return
    setBusy(true)
    setDone(null)
    try {
      const ids = all ? null : [where, ...(subfolders ? descendants(folders, where) : [])]
      const r = await api.runRule(accountId, rule, ids)
      const n = (x: number, one: string) => `${x} ${one}${x === 1 ? '' : 's'}`
      setDone({
        text: r.matched ? `Done: ${n(r.matched, 'message')} ${does}, out of ${r.checked} checked.` : `No message matched (${n(r.checked, 'message')} checked in ${n(r.folders, 'folder')}).`,
        error: false
      })
    } catch (e) {
      setDone({ text: (e as Error).message, error: true })
    } finally {
      setBusy(false)
    }
  }

  if (why) return <p className="hint">Run now isn't available for this rule. {why}</p>
  return (
    <div className="rule-run">
      <div className="row">
        <label className="grow">
          On mail already in
          <select value={where} disabled={busy} onChange={(e) => (setWhere(e.target.value), setDone(null))}>
            <option value="*">All folders (not Drafts, Deleted Items or Junk)</option>
            {folderOptions(folders)
              .filter(({ folder: f }) => f.id !== rule.moveTo)
              .map(({ folder: f, depth }) => (
                <option key={f.id} value={f.id}>
                  {'\u00a0\u00a0'.repeat(depth)}
                  {f.name}
                </option>
              ))}
          </select>
        </label>
        <button className="primary" disabled={busy} onClick={() => void go()}>
          {busy ? 'Running…' : 'Run now'}
        </button>
      </div>
      {!all && hasKids && (
        <label className="check">
          <input type="checkbox" checked={subfolders} disabled={busy} onChange={(e) => setSubfolders(e.target.checked)} />
          Include its subfolders
        </label>
      )}
      {busy && <p className="hint">Going through the mail on the server: a big folder can take a minute.</p>}
      {done && <div className={done.error ? 'error' : 'hint rule-run-done'} role="status">{done.text}</div>}
    </div>
  )
}

function NeedsApproval({ account, adminLink, onAllowed }: { account: Account; adminLink: string | null; onAllowed(): void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="admin-help">
      <p>
        To manage rules, Letterwing needs one more permission from Microsoft: <b>read and write your mailbox settings</b>. Mail and calendar keep working without
        it.
      </p>
      <div className="row">
        <button
          className="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setError(null)
            try {
              await api.allowRules(account.id)
              onAllowed()
            } catch (e) {
              setError((e as Error).message)
            } finally {
              setBusy(false)
            }
          }}
        >
          {busy ? 'Waiting for the browser…' : 'Allow in the browser…'}
        </button>
        {busy && (
          <button className="ghost" onClick={() => void api.cancelSignIn()}>
            Cancel
          </button>
        )}
      </div>
      {error && <div className="error">{error}</div>}
      {adminLink && (
        <>
          <p className="hint">
            If the browser says <b>Need admin approval</b>, send this link to your IT administrator. Once they accept, come back here: it works without signing in
            again.
          </p>
          <div className="row">
            <input readOnly value={adminLink} onFocus={(e) => e.currentTarget.select()} />
            <button className="ghost" onClick={() => void api.copyText(adminLink)}>
              Copy
            </button>
          </div>
        </>
      )}
    </div>
  )
}

/** "From helpdesk@… → Move to Helpdesk, mark as read" */
function summary(r: MailRule, folderName: (id: string | null) => string): string {
  const when = [
    r.from.length && `from ${r.from.join(' or ')}`,
    r.sentTo.length && `sent to ${r.sentTo.join(' or ')}`,
    r.subjectContains.length && `subject has ${quoted(r.subjectContains)}`,
    r.bodyOrSubjectContains.length && `subject or body has ${quoted(r.bodyOrSubjectContains)}`,
    r.hasAttachments && 'has attachments',
    r.importance && `${r.importance} importance`,
    r.sizeMin && r.sizeMax ? `between ${r.sizeMin} and ${r.sizeMax} KB` : r.sizeMin ? `at least ${r.sizeMin} KB` : r.sizeMax ? `at most ${r.sizeMax} KB` : null,
    r.exceptFrom?.length && `except from ${r.exceptFrom.join(' or ')}`,
    r.exceptSubject?.length && `except subject has ${quoted(r.exceptSubject)}`,
    r.exceptBodyOrSubject?.length && `except subject or body has ${quoted(r.exceptBodyOrSubject)}`
  ].filter(Boolean)
  const alert = r.notify === 'alert' ? ' with a desktop alert' : r.notify === 'sound' ? ' with a sound' : ''
  const then = [
    r.copyTo && `copy to ${folderName(r.copyTo)}`,
    r.categories?.length && `categorise ${quoted(r.categories)}`,
    r.setImportance && `mark ${r.setImportance} importance`,
    r.forwardTo?.length && `forward to ${r.forwardTo.join(', ')}`,
    r.moveTo && `move to ${folderName(r.moveTo)}${alert}`,
    r.markRead && 'mark as read',
    r.delete && 'delete',
    r.stop && 'stop here'
  ].filter(Boolean)
  // With conditions only in `other`, it isn't "all new mail"
  const main = `${when.length ? `When ${when.join(', ')}` : r.other.length ? 'When (see below)' : 'All new mail'} → ${then.join(', ') || '(see below)'}`
  return r.other.length ? `${main}. Also: ${r.other.join('; ')}` : main
}

const quoted = (v: string[]) => v.map((x) => `"${x}"`).join(' or ')
/** Lists are typed comma (or semicolon) separated */
const split = (s: string) =>
  s
    .split(/[,;]/)
    .map((x) => x.trim())
    .filter(Boolean)

function RuleEditor({ rule, accountId, folders, busy, onSave, onCancel }: { rule: MailRule; accountId: string; folders: Folder[]; busy: boolean; onSave(r: MailRule): void; onCancel(): void }) {
  const [name, setName] = useState(rule.name)
  const [from, setFrom] = useState(rule.from.join(', '))
  const [sentTo, setSentTo] = useState(rule.sentTo.join(', '))
  const [subject, setSubject] = useState(rule.subjectContains.join(', '))
  const [any, setAny] = useState(rule.bodyOrSubjectContains.join(', '))
  const [hasAttachments, setHasAttachments] = useState(rule.hasAttachments)
  const [move, setMove] = useState(!!rule.moveTo)
  const [moveTo, setMoveTo] = useState(rule.moveTo ?? '')
  const [notify, setNotify] = useState<'' | 'alert' | 'sound'>(rule.notify ?? '')
  const [markRead, setMarkRead] = useState(rule.markRead)
  const [del, setDel] = useState(rule.delete)
  const [stop, setStop] = useState(rule.stop)
  const [importance, setImportance] = useState<Importance | ''>(rule.importance ?? '')
  const [sizeMin, setSizeMin] = useState(rule.sizeMin ? String(rule.sizeMin) : '')
  const [sizeMax, setSizeMax] = useState(rule.sizeMax ? String(rule.sizeMax) : '')
  const [exceptFrom, setExceptFrom] = useState((rule.exceptFrom ?? []).join(', '))
  const [exceptSubject, setExceptSubject] = useState((rule.exceptSubject ?? []).join(', '))
  const [exceptAny, setExceptAny] = useState((rule.exceptBodyOrSubject ?? []).join(', '))
  const [copy, setCopy] = useState(!!rule.copyTo)
  const [copyTo, setCopyTo] = useState(rule.copyTo ?? '')
  const [cats, setCats] = useState<string[]>(rule.categories ?? [])
  const [markAs, setMarkAs] = useState<Importance | ''>(rule.setImportance ?? '')
  const [forward, setForward] = useState((rule.forwardTo ?? []).join(', '))
  /** The mailbox's Outlook categories, to pick from */
  const [known, setKnown] = useState<Category[] | null>(null)
  useEffect(() => {
    let live = true
    api.listCategories(accountId).then(
      (c) => live && setKnown(c),
      () => live && setKnown([])
    )
    return () => {
      live = false
    }
  }, [accountId])

  const kb = (v: string) => (/^\d+$/.test(v.trim()) && Number(v) > 0 ? Number(v) : null)
  const badForward = split(forward).filter((a) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a))
  const noAction = !(move && moveTo) && !markRead && !del && !(copy && copyTo) && !cats.length && !markAs && !split(forward).length
  const noCondition =
    !split(from).length && !split(sentTo).length && !split(subject).length && !split(any).length && !hasAttachments && !importance && !kb(sizeMin) && !kb(sizeMax)
  const problem =
    move && !moveTo
      ? 'Choose the folder to move to.'
      : copy && !copyTo
        ? 'Choose the folder to copy to.'
        : (sizeMin.trim() && !kb(sizeMin)) || (sizeMax.trim() && !kb(sizeMax))
          ? 'Sizes are whole numbers of KB.'
          : kb(sizeMin) && kb(sizeMax) && kb(sizeMin)! > kb(sizeMax)!
            ? 'The smallest size is bigger than the biggest.'
            : badForward.length
              ? `Forward to needs whole email addresses: ${badForward.join(', ')}`
              : noAction
                ? 'Choose at least one thing to do.'
                : null
  /** The rule as the boxes have it now */
  const built = (): MailRule => ({
    ...rule,
    name: name.trim() || autoName(split(from), split(subject)),
    from: split(from),
    sentTo: split(sentTo),
    subjectContains: split(subject),
    bodyOrSubjectContains: split(any),
    hasAttachments,
    importance: importance || null,
    sizeMin: kb(sizeMin),
    sizeMax: kb(sizeMax),
    exceptFrom: split(exceptFrom),
    exceptSubject: split(exceptSubject),
    exceptBodyOrSubject: split(exceptAny),
    copyTo: copy ? copyTo : null,
    categories: cats,
    setImportance: markAs || null,
    forwardTo: split(forward),
    moveTo: move ? moveTo : null,
    notify: move && notify ? notify : undefined,
    markRead,
    delete: del,
    stop
  })

  return (
    <div className="rule-editor">
      <label>
        Name
        <input value={name} placeholder="e.g. Helpdesk notes" onChange={(e) => setName(e.target.value)} autoFocus={!rule.name} />
      </label>
      <h3>When a new message matches all of these</h3>
      <p className="hint">Separate several with commas: any one of them matches. Leave a box empty to ignore it.</p>
      <label>
        From
        <input value={from} placeholder="helpdesk@example.com, or part of an address like @example.com" onChange={(e) => setFrom(e.target.value)} />
      </label>
      <label>
        Sent to
        <input value={sentTo} placeholder="an address, or part of one" onChange={(e) => setSentTo(e.target.value)} />
      </label>
      <label>
        Subject contains
        <input value={subject} onChange={(e) => setSubject(e.target.value)} />
      </label>
      <label>
        Subject or body contains
        <input value={any} onChange={(e) => setAny(e.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={hasAttachments} onChange={(e) => setHasAttachments(e.target.checked)} />
        Has attachments
      </label>
      <div className="row rule-pair">
        <label>
          Importance
          <select value={importance} onChange={(e) => setImportance(e.target.value as Importance | '')}>
            <option value="">Any</option>
            <option value="high">High</option>
            <option value="normal">Normal</option>
            <option value="low">Low</option>
          </select>
        </label>
        <label>
          At least (KB)
          <input inputMode="numeric" value={sizeMin} placeholder="any size" onChange={(e) => setSizeMin(e.target.value)} />
        </label>
        <label>
          At most (KB)
          <input inputMode="numeric" value={sizeMax} placeholder="any size" onChange={(e) => setSizeMax(e.target.value)} />
        </label>
      </div>
      {noCondition && <p className="hint">With nothing filled in, the rule acts on all new mail.</p>}
      <h3>Except when any of these match</h3>
      <label>
        From
        <input value={exceptFrom} placeholder="e.g. boss@example.com" onChange={(e) => setExceptFrom(e.target.value)} />
      </label>
      <label>
        Subject contains
        <input value={exceptSubject} onChange={(e) => setExceptSubject(e.target.value)} />
      </label>
      <label>
        Subject or body contains
        <input value={exceptAny} onChange={(e) => setExceptAny(e.target.value)} />
      </label>
      <h3>Do this</h3>
      <div className="row rule-move">
        <label className="check">
          <input type="checkbox" checked={move} onChange={(e) => setMove(e.target.checked)} />
          Move to
        </label>
        <select value={moveTo} disabled={!move} onChange={(e) => setMoveTo(e.target.value)}>
          <option value="">Choose a folder…</option>
          {folderOptions(folders).map(({ folder, depth }) => (
            <option key={folder.id} value={folder.id}>
              {'  '.repeat(depth)}
              {folder.name}
            </option>
          ))}
        </select>
      </div>
      {move && (
        <label className="rule-notify">
          When it moves a message
          <select value={notify} onChange={(e) => setNotify(e.target.value as typeof notify)}>
            <option value="">Move it without notifying</option>
            <option value="alert">Show a desktop alert</option>
            <option value="sound">Play a sound</option>
          </select>
          {notify && <small className="hint">Letterwing does this while it's running: the alert or sound comes from this computer, not from Microsoft 365.</small>}
        </label>
      )}
      <div className="row rule-move">
        <label className="check">
          <input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} />
          Copy to
        </label>
        <select aria-label="Copy to folder" value={copyTo} disabled={!copy} onChange={(e) => setCopyTo(e.target.value)}>
          <option value="">Choose a folder…</option>
          {folderOptions(folders).map(({ folder, depth }) => (
            <option key={folder.id} value={folder.id}>
              {'  '.repeat(depth)}
              {folder.name}
            </option>
          ))}
        </select>
      </div>
      <div className="rule-cats" role="group" aria-label="Add categories">
        <span>Add categories</span>
        {known === null ? (
          <small className="hint">Loading…</small>
        ) : known.length === 0 && !cats.length ? (
          <small className="hint">This mailbox has no categories yet (make them in Outlook).</small>
        ) : (
          [...known.map((c) => c.name), ...cats.filter((c) => !known.some((k) => k.name === c))].map((name) => {
            const on = cats.includes(name)
            const colour = known.find((k) => k.name === name)?.color
            return (
              <button
                key={name}
                type="button"
                className={`chip rule-cat ${on ? 'on' : ''}`}
                aria-pressed={on}
                style={colour ? { ['--cat' as string]: colour } : undefined}
                onClick={() => setCats((c) => (on ? c.filter((x) => x !== name) : [...c, name]))}
              >
                {on ? '✓ ' : ''}
                {name}
              </button>
            )
          })
        )}
      </div>
      <label className="rule-inline">
        Set importance
        <select value={markAs} onChange={(e) => setMarkAs(e.target.value as Importance | '')}>
          <option value="">Leave it as it is</option>
          <option value="high">High</option>
          <option value="normal">Normal</option>
          <option value="low">Low</option>
        </select>
      </label>
      <label>
        Forward to
        <input value={forward} placeholder="whole addresses, e.g. assistant@example.com" onChange={(e) => setForward(e.target.value)} />
      </label>
      {split(forward).length > 0 && <p className="hint">Your organisation may block forwarding mail outside it; Microsoft 365 then doesn't send these.</p>}
      <label className="check">
        <input type="checkbox" checked={markRead} onChange={(e) => setMarkRead(e.target.checked)} />
        Mark as read
      </label>
      <label className="check">
        <input type="checkbox" checked={del} onChange={(e) => setDel(e.target.checked)} />
        Delete (to Deleted Items)
      </label>
      <label className="check">
        <input type="checkbox" checked={stop} onChange={(e) => setStop(e.target.checked)} />
        Stop: don't run the rules below on this message
      </label>
      {problem && <div className="error">{problem}</div>}
      <div className="actions">
        <button className="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={busy || !!problem}
          onClick={() => onSave(built())}
        >
          {busy ? 'Saving…' : rule.id ? 'Save rule' : 'Create rule'}
        </button>
      </div>
      {!problem && (
        <>
          <h3>Run it now on mail already in a folder</h3>
          <p className="hint">Rules on the server only sort new mail. This runs the rule as it is above, saved or not.</p>
          <RunNow accountId={accountId} rule={built()} folders={folders} />
        </>
      )}
    </div>
  )
}

function autoName(from: string[], subject: string[]): string {
  if (from.length) return `From ${from[0]}`
  if (subject.length) return `Subject "${subject[0]}"`
  return 'New rule'
}

/** Folders in tree order, each with how deep it sits */
function folderOptions(folders: Folder[]): { folder: Folder; depth: number }[] {
  const out: { folder: Folder; depth: number }[] = []
  const ids = new Set(folders.map((f) => f.id))
  const walk = (parent: string | null, depth: number) => {
    for (const f of folders.filter((x) => (x.parentId && ids.has(x.parentId) ? x.parentId : null) === parent).sort((a, b) => a.name.localeCompare(b.name))) {
      out.push({ folder: f, depth })
      walk(f.id, depth + 1)
    }
  }
  walk(null, 0)
  return out
}
