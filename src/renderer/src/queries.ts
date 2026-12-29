import { useMutation, useQuery, useQueryCache } from '@pinia/colada'
import { ref } from 'vue'
import type { MidiStatus } from '@shared/api'

/** Electron puts "Error invoking remote method '…': Error: " in front of errors from main. */
export const errorText = (e: unknown): string =>
  (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export const keys = {
  library: ['library'] as const,
  libraryDir: ['library', 'dir'] as const
}

export function useLibraryList() {
  return useQuery({ key: keys.library, query: () => window.mp8.library.list() })
}

export function useLibraryDir() {
  return useQuery({
    key: keys.libraryDir,
    query: () => window.mp8.library.dir(),
    staleTime: Infinity
  })
}

export function useSaveDump() {
  const cache = useQueryCache()
  return useMutation({
    mutation: ({ name, bytes }: { name: string; bytes: Uint8Array }) =>
      window.mp8.library.save(name, bytes),
    onSettled: () => cache.invalidateQueries({ key: keys.library })
  })
}

/** Port status is pushed from the main process, so it is plain reactive state, not a query. */
const status = ref<MidiStatus>({
  inputs: [],
  outputs: [],
  input: null,
  output: null,
  connected: false,
  error: null
})
let statusBound = false

export function useMidiStatus() {
  if (!statusBound) {
    statusBound = true
    window.mp8.midi.status().then((s) => (status.value = s))
    window.mp8.midi.onStatus((s) => (status.value = s))
  }
  return status
}
