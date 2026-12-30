<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import FirmwareNews from './FirmwareNews.vue'
import Modal from './Modal.vue'
import { useMidiStatus } from '../queries'
import { useFirmware } from '../stores/firmware'
import { useSession } from '../stores/session'
import { useUi } from '../stores/ui'
import type { FirmwareId, FirmwareInfo } from '@shared/api'

const firmware = useFirmware()
const midi = useMidiStatus()
const session = useSession()
const ui = useUi()

const picked = ref<FirmwareId>('editor')
const prepared = ref(false)
const waiting = ref(false)
/** Send without waiting for the MP8's answers. Only offered after it didn't answer. */
const unchecked = ref(false)
type Work = 'look' | 'download' | 'choose' | 'flash' | 'restore'
const working = ref<Work | null>(null)
const keepSettings = ref(true)
const restoring = ref('')
const error = ref('')

const shown = computed(() => firmware.job?.display)

const api = window.mp8.firmware
const phase = computed(() => firmware.job?.phase)
const firmwares = computed(() => firmware.status.firmwares)
const choice = computed(() => firmwares.value.find((f) => f.id === picked.value))
const ready = computed(
  () => !!choice.value && (!choice.value.needsOriginal || firmware.status.hasOriginal)
)
const mp8 = computed(() => firmware.status.mp8)
const isInstalled = (f: FirmwareInfo): boolean =>
  !!mp8.value?.version && f.display?.lines[1].trim() === mp8.value.version
const automatic = computed(() => !!mp8.value?.automatic)
const settings = computed(() => firmware.status.settings)
const after = computed(() => firmware.job?.after)
const time = (t: number): string =>
  new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
const mp8Text = computed(() => {
  if (working.value === 'look') return 'Asking the MP8…'
  if (!midi.value.connected) return 'The MP8 is not connected.'
  if (mp8.value?.mode === 'updater') return 'The MP8 is in update mode and ready.'
  if (mp8.value?.mode !== 'running')
    return "The MP8 doesn't answer, so it runs Kawai's or an older firmware."
  const version = mp8.value.version ?? 'an unknown version'
  return automatic.value
    ? `The MP8 runs ${version}. The update runs by itself.`
    : `The MP8 runs ${version}. It needs your help to go into update mode.`
})
const canFlash = computed(
  () =>
    ready.value &&
    (automatic.value || ((!!settings.value.length || prepared.value) && waiting.value)) &&
    !!midi.value.output &&
    (!!midi.value.input || unchecked.value) &&
    !session.writing &&
    !working.value
)

async function run(what: Work, job: () => Promise<unknown>) {
  error.value = ''
  working.value = what
  try {
    await job()
  } catch (e) {
    // Electron puts "Error invoking remote method '…': Error: " in front.
    error.value = (e as Error).message.replace(/^.*?Error: /, '')
  } finally {
    working.value = null
  }
}
function flash(): Promise<void> {
  return run('flash', () =>
    api.flash(picked.value, { unchecked: unchecked.value, keepSettings: keepSettings.value })
  )
}
function look(): Promise<void> {
  return run('look', () => api.identify())
}
function restore(): Promise<void> {
  return run('restore', async () => {
    await api.restoreSettings(restoring.value)
    restoring.value = ''
  })
}
onMounted(() => {
  if (!phase.value && midi.value.connected && !session.writing) void look()
})
function choose(): Promise<void> {
  return run('choose', async () => {
    // Kawai's file is also what the editor's own firmware is built from.
    const forBuild = choice.value?.needsOriginal && !ready.value
    const id = await api.choose()
    if (id && !(id === 'kawai' && forBuild)) picked.value = id
  })
}
/** Back to the start, e.g. to try again. The MP8 has to be put into update mode again. */
function restart(blind = false): void {
  unchecked.value = blind
  waiting.value = false
  const last = firmware.job?.firmware
  if (firmwares.value.some((f) => f.id === last)) picked.value = last!
  void api.dismiss().then(() => (blind ? undefined : look()))
}
function finish(): void {
  void api.dismiss()
  ui.dialog = null
}
</script>

<template>
  <Modal title="MP8 firmware" @close="ui.dialog = null">
    <template v-if="phase === 'sending'">
      <p>
        <b>{{ firmware.job?.label }}</b>
      </p>
      <div class="firmware-bar">
        <div :style="{ width: firmware.progress.fraction * 100 + '%' }" />
      </div>
      <p class="muted">
        Message {{ firmware.job?.sent }} of {{ firmware.job?.total || '…' }}
        <template v-if="firmware.job?.checked"> · confirmed by the MP8</template>
        <template v-if="firmware.job?.resent"> · {{ firmware.job.resent }} sent again</template>
        <template v-if="firmware.progress.left"> · {{ firmware.progress.left }} left</template>
      </p>
      <div class="callout warn">
        <b>Keep the MP8, the USB cable and this PC on.</b> The MP8 shows ERASE first, then “Data
        Packet” with a counter. The transfer goes on even if you close the editor.
        <template v-if="firmware.job?.automatic">Afterwards the MP8 restarts by itself.</template>
      </div>
    </template>

    <template v-else-if="phase === 'done' && after?.state === 'running'">
      <div v-if="after.asExpected === false" class="callout warn">
        The MP8 is back, but runs <b>{{ after.version ?? 'an unknown version' }}</b> instead of
        <b>{{ shown?.lines[1].trim() ?? 'the one that was sent' }}</b>.
      </div>
      <p v-else>
        <b class="ok-text">Finished.</b> The MP8 is back and runs <b>{{ after.version }}</b>.
      </p>
      <p v-if="after.settingsKept">Your system settings are in place.</p>
      <p v-else-if="after.settingsKept === false" class="callout warn">
        The system settings are not the ones that were sent. Check the SYSTEM menu.
      </p>
      <p v-else>The system settings are now Kawai's defaults. Check the SYSTEM menu.</p>
    </template>

    <template v-else-if="phase === 'done' && firmware.job?.automatic && after?.state !== 'silent'">
      <p>
        <b class="ok-text">The MP8 confirmed every packet.</b> It is restarting now; this takes a
        few seconds…
      </p>
    </template>

    <template v-else-if="phase === 'done'">
      <p>
        <b class="ok-text">{{
          firmware.job?.checked ? 'The MP8 confirmed every packet:' : 'Everything was sent:'
        }}</b>
        {{ firmware.job?.label }}. Now, on the MP8:
      </p>
      <ol>
        <li>Wait until the display shows <b>End of File</b>.</li>
        <li>Switch the MP8 off.</li>
        <li v-if="shown">
          Hold <b>STORE</b> while switching it on. The display must show:
          <pre class="lcd">{{ shown.lines.join('\n') }}</pre>
          <span v-if="shown.otherVersion" class="muted small">
            An MP8 with different hardware shows <b>{{ shown.otherVersion }}</b> instead.
          </span>
          <span v-if="shown.sameAsKawai && firmware.job?.firmware !== 'kawai'" class="muted small">
            Kawai's original shows the same version, so this can't tell the two apart.
          </span>
        </li>
        <li v-else>
          Hold <b>STORE</b> while switching it on. It shows the firmware version, but the editor
          couldn't read from this file which one that should be.
        </li>
        <li>
          Coming from a version before 2.09? Kawai requires a <b>RESET ALL</b> (SYSTEM menu). It
          erases your setups, so write them back from this editor afterwards.
        </li>
      </ol>
      <p class="muted">
        Something else on the display? Put the MP8 into update mode again and repeat the transfer.
      </p>
    </template>

    <template v-else-if="phase === 'error'">
      <div class="callout warn">
        <b>The transfer failed:</b> {{ firmware.job?.error }}.
        <template v-if="firmware.job?.sent || !firmware.job?.unanswered">
          The MP8 may not start normally now. Repeat the transfer in update mode.
        </template>
      </div>
      <p>
        If the MP8 shows “wait command”, just start again. Otherwise switch it off, hold buttons
        <b>6, 7 and 8 of the upper row</b> while switching it on, and start again.
      </p>
      <p v-if="firmware.job?.unanswered" class="muted">
        If the display did show “wait command” and this happens again, the answers may be getting
        lost on their way.
        <button class="link" @click="restart(true)">Send without checking them…</button>
      </p>
    </template>

    <template v-else>
      <p>
        {{ mp8Text }}
        <button v-if="midi.connected" class="link" :disabled="!!working" @click="look">
          Ask again
        </button>
      </p>
      <h3>1. Choose the firmware</h3>
      <div
        v-for="f in firmwares"
        :key="f.id"
        class="firmware-choice"
        :class="{ picked: f.id === picked }"
      >
        <label>
          <input v-model="picked" type="radio" name="firmware" :value="f.id" />
          <span>
            <b>{{ f.title }}</b>
            <span class="muted small">{{ f.about }}</span>
          </span>
          <span
            v-if="f.display"
            class="badge"
            title="The version the MP8 shows when switched on with STORE held"
          >
            {{ isInstalled(f) ? 'Installed · ' : '' }}{{ f.display.lines[1].trim() }}
          </span>
        </label>
        <FirmwareNews
          v-if="f.changes.length"
          :changes="f.changes"
          :version="mp8?.version ?? null"
        />
      </div>
      <button class="option firmware-file" :disabled="!!working" @click="choose">
        <b>
          {{ firmwares.some((f) => f.id === 'file') ? 'Use another file…' : 'Use my own file…' }}
        </b>
        <span class="muted small">Custom firmware for the MP8, as a .mid or .zip file.</span>
      </button>
      <p v-if="picked !== 'kawai'" class="muted small firmware-note">
        Unofficial: not made or supported by Kawai, at your own risk.
        <template v-if="picked === 'file'">
          The editor checks that the file is built like Kawai's update and leaves the flash routines
          alone, but not what the firmware does. Only use files from people you trust.
        </template>
      </p>
    </template>

    <template v-if="!phase && !ready">
      <h3>2. Get Kawai's update file</h3>
      <p>
        Both firmwares are made from Kawai's official 2.15 update. It belongs to Kawai, so this
        editor doesn't include it. The editor checks that the file is genuine.
      </p>
      <div class="receive-options">
        <button class="option" :disabled="!!working" @click="run('download', api.download)">
          <b>{{ working === 'download' ? 'Downloading…' : 'Download from Kawai' }}</b>
          <span class="muted small">2.9 MB from kawai.co.jp. Only needed once.</span>
        </button>
        <button class="option" :disabled="!!working" @click="choose">
          <b>I already have it…</b>
          <span class="muted small">MP8_V215.zip or the MP8_PG215.mid inside it.</span>
        </button>
      </div>
    </template>

    <template v-else-if="!phase && automatic">
      <h3>2. Start</h3>
      <p>
        The editor saves the system settings, takes the MP8 into update mode, sends the firmware
        with your settings and restarts the MP8. Your setups stay as they are; changes that you
        haven't stored on the MP8 are lost.
      </p>
      <p v-if="picked === 'kawai'" class="muted small">
        Kawai's firmware can't go into update mode by itself, so the next update needs the buttons
        again.
      </p>
    </template>

    <template v-else-if="!phase">
      <h3>2. Save what would be lost</h3>
      <label v-if="settings.length" class="check-row">
        <input v-model="keepSettings" type="checkbox" />
        <span>
          Put the system settings back that the MP8 had on <b>{{ time(settings[0].time) }}</b>.
        </span>
      </label>
      <label v-else class="check-row">
        <input v-model="prepared" type="checkbox" />
        <span>
          I have written down the SYSTEM settings, and this editor has a current Dump All Setup.
        </span>
      </label>

      <h3>3. Put the MP8 into update mode</h3>
      <p>
        Switch it off. Hold buttons <b>6, 7 and 8 of the upper row</b> while switching it on. (The
        lower row is for the MIDI IN socket.)
      </p>
      <label class="check-row">
        <input v-model="waiting" type="checkbox" />
        <span>The display shows <b>Flash_Programing / wait command</b>.</span>
      </label>
      <p v-if="unchecked" class="callout warn">
        This time the editor won't check the MP8's answers. Watch the display.
      </p>
      <p v-if="!midi.output || (!midi.input && !unchecked)" class="error">
        The MP8 is not connected.
      </p>
    </template>
    <details v-if="!phase && automatic && settings.length" class="firmware-note">
      <summary>Saved system settings</summary>
      <p class="muted small">
        Saved whenever this window or an update looks at the MP8. Putting them back restarts the
        MP8.
      </p>
      <select v-model="restoring">
        <option value="">Choose…</option>
        <option v-for="(s, i) in settings" :key="s.file" :value="s.file">
          {{ time(s.time) }}{{ i ? '' : ' (now on the MP8)' }}
        </option>
      </select>
      <button class="btn" :disabled="!restoring || !!working" @click="restore">
        {{ working === 'restore' ? 'Putting them back…' : 'Put back' }}
      </button>
    </details>
    <p v-if="error" class="error">{{ error }}</p>

    <template #footer>
      <template v-if="phase === 'done'">
        <button class="btn" @click="restart()">Send again…</button>
        <button class="btn primary" @click="finish">Finished</button>
      </template>
      <button v-else-if="phase === 'error'" class="btn primary" @click="restart()">
        Try again…
      </button>
      <template v-else>
        <button class="btn" @click="ui.dialog = null">Close</button>
        <button v-if="!phase && ready" class="btn primary" :disabled="!canFlash" @click="flash">
          {{ working === 'flash' ? 'Starting…' : 'Send firmware (7 min)' }}
        </button>
      </template>
    </template>
  </Modal>
</template>
