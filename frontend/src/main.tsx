import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app/bundledFonts'
import './index.css'
import App from './app/App.tsx'
import { startRouting } from './features/app/route'
import { configureDrafts, startAutosave } from './features/persistence/drafts'
import { indexedDbStorage, indexedDbSyncStore } from './features/persistence/storage'
import { syncingStorage } from './features/sync/syncingStorage'
import { startSync, syncNotes } from './features/sync/syncLifecycle'
import { renderThumbnail } from './services/canvas/thumbnail'
import { configureVoice } from './features/voice/voiceController'
import { loadSession } from './features/account/session'
import { httpAgentClient } from './services/agent/httpAgentClient'
import { createWebSpeechService } from './services/speech/webSpeechService'

// Drafts live in this browser's IndexedDB; the first screen (Home, or the
// design in the address) is ready before the app appears. Signed in, every
// write is also synced to the account in the background (P-4).
configureDrafts({ storage: syncingStorage(indexedDbStorage, syncNotes), thumbnail: renderThumbnail })
startAutosave()
// Voice: the browser's speech recognition and the backend agent (/api, proxied in dev).
configureVoice({ speech: createWebSpeechService(), agent: httpAgentClient })
// Before routing: a design created as the app opens (#/new) is noted for the account.
startSync({ storage: indexedDbStorage, records: indexedDbSyncStore })
await startRouting()
// Who is signed in: checked in the background, the app never waits for it.
void loadSession()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
