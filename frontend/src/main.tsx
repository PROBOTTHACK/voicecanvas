import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app/bundledFonts'
import './index.css'
import App from './app/App.tsx'
import { startRouting } from './features/app/route'
import { configureDrafts, startAutosave } from './features/persistence/drafts'
import { imageStorage } from './features/persistence/imageStorage'
import { indexedDbImageStore, indexedDbStorage, indexedDbSyncStore } from './features/persistence/storage'
import { syncingStorage } from './features/sync/syncingStorage'
import { accountImages, startSync, syncNotes } from './features/sync/syncLifecycle'
import { renderThumbnail } from './services/canvas/thumbnail'
import { configureVoice } from './features/voice/voiceController'
import { loadSession } from './features/account/session'
import { takeSignInOutcome } from './features/account/googleSignIn'
import { useProjectMessage } from './features/persistence/projectActions'
import { httpAgentClient } from './services/agent/httpAgentClient'
import { createWebSpeechService } from './services/speech/webSpeechService'
import { createBrowserSpeechOutput } from './services/speech/speechOutput'

// Drafts live in this browser's IndexedDB; the first screen (Home, or the
// design in the address) is ready before the app appears. Signed in, every
// write is also synced to the account in the background (P-4). Images are
// stored once each by hash; a design refers to them (P-5): the image layer
// packs on save and unpacks on load, fetching from the account what this
// browser lacks.
const drafts = imageStorage(indexedDbStorage, indexedDbImageStore, accountImages)
configureDrafts({ storage: syncingStorage(drafts, syncNotes), thumbnail: renderThumbnail })
startAutosave()
// Voice: the browser's speech recognition and the backend agent (/api, proxied in dev);
// replies are spoken with the browser's speech synthesis (the speaker toggle remembers off).
configureVoice({ speech: createWebSpeechService(), agent: httpAgentClient, output: createBrowserSpeechOutput(), preferences: localStorage })
// Before routing: a design created as the app opens (#/new) is noted for the account.
startSync({ storage: indexedDbStorage, records: indexedDbSyncStore, images: indexedDbImageStore })
await startRouting()
// Back from Google without signing in: say why, once (features/account/googleSignIn.ts).
const signInOutcome = takeSignInOutcome(window.location, window.history)
if (signInOutcome) useProjectMessage.setState({ message: signInOutcome })
// Who is signed in: checked in the background, the app never waits for it.
void loadSession()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
