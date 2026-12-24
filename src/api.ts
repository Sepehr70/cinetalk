import type { AppInfo, LibraryEntry, PersonaApi } from './shared/types.ts'

export type { AppInfo, LibraryEntry, PersonaApi }

declare global {
  interface Window {
    persona: PersonaApi
  }
}

export const api: PersonaApi = window.persona
