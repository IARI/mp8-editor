import type { Mp8Api } from '../shared/api'

declare global {
  interface Window {
    mp8: Mp8Api
  }
}

export {}
