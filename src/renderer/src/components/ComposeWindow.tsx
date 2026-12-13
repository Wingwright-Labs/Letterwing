import { useEffect, useMemo, useRef, useState } from 'react'
import type { Account, Outgoing, Settings } from '@shared/types'
import { effectiveKeymap } from '@shared/keys'
import { api } from '../api'
import { useKeymap } from '../keymap'
import { useWindowLook } from '../windowLook'
import { Compose, type ComposeHandle } from './Compose'

/**
 * A mail being written in a window of its own (Settings → Writing, or ⧉ in the editor). Sending tells the main
 * window, which says "Sent" and offers Undo; closing the window keeps the draft, saving it first if needed.
 */
export function ComposeWindow({ id }: { id: string }) {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [initial, setInitial] = useState<Outgoing | null | undefined>(undefined)
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  const compose = useRef<ComposeHandle>(null)
  /** Set once the window may close without saving: sent, discarded, or saved */
  const closing = useRef(false)

  useEffect(() => {
    void api.getSettings().then(setSettings)
    void api.listAccounts().then(setAccounts)
    void api.composeSeed(id).then(setInitial)
  }, [id])
  useWindowLook(settings)

  const close = () => {
    closing.current = true
    window.close()
  }

  // The window's own close button: save what changed first, then close
  useEffect(() => {
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (closing.current || !compose.current?.dirty()) return
      e.preventDefault()
      e.returnValue = ''
      void compose.current.flush().finally(close)
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [])

  const keymap = useMemo(() => (settings ? effectiveKeymap(settings.keymapPreset, settings.keybindings) : null), [settings])
  useKeymap(
    keymap ?? effectiveKeymap('classic', {}),
    {
      send: () => compose.current?.send(),
      saveDraft: () => compose.current?.saveDraft(),
      closeCompose: () => void compose.current?.flush().then(close)
    },
    !!keymap
  )

  if (initial === null) return <div className="reader empty">This mail is no longer here. If you were writing it, it's in Drafts.</div>
  if (!settings || !accounts || !initial) return <div className="reader empty">Loading…</div>
  return (
    <div className="popout compose-window">
      {notice && (
        <div className={`banner ${notice.error ? '' : 'info'}`} role={notice.error ? 'alert' : 'status'} onClick={() => setNotice(null)}>
          {notice.text}
        </div>
      )}
      <Compose
        ref={compose}
        ownWindow
        initial={initial}
        accounts={accounts}
        onClose={close}
        onSent={(result, later) => {
          void api.composeSent(result, later).finally(close)
        }}
        onStatus={(text, error = false) => setNotice({ text, error })}
      />
    </div>
  )
}
