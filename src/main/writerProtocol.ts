export type WriterRequest =
  | { type: 'open'; name: string }
  | { type: 'close' }
  | { type: 'send'; id: number; bytes: Uint8Array }

export type WriterReply =
  | { type: 'opened'; name: string }
  | { type: 'closed' }
  | { type: 'sent'; id: number; ms: number }
  | { type: 'error'; id?: number; message: string }
