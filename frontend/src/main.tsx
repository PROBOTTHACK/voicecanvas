import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app/bundledFonts'
import './index.css'
import App from './app/App.tsx'
import { startRouting } from './features/app/route'
import { configureDrafts, startAutosave } from './features/persistence/drafts'
import { indexedDbStorage } from './features/persistence/storage'
import { renderThumbnail } from './services/canvas/thumbnail'

// Drafts live in this browser's IndexedDB; the first screen (Home, or the
// design in the address) is ready before the app appears.
configureDrafts({ storage: indexedDbStorage, thumbnail: renderThumbnail })
startAutosave()
await startRouting()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
