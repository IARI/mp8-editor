import { nextTick } from 'vue'
import { useSession } from './stores/session'
import { useTransfer } from './stores/transfer'
import { useUi } from './stores/ui'

/** Ctrl+S, or Ctrl+Shift+S with `direct`: stores the pending setups without asking first. */
export async function requestWrite(direct: boolean): Promise<void> {
  const ui = useUi()
  const session = useSession()
  const transfer = useTransfer()
  if (ui.dialog) return
  // A text field takes over its value when it is left.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  await nextTick()
  if (session.writing || transfer.send) return transfer.tell('Another transfer is running', false)
  if (!session.pending.length) return transfer.tell('Nothing to write: the MP8 has it all')
  ui.writeDirectly = direct
  ui.dialog = 'write'
}
