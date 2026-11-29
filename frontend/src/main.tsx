import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app/bundledFonts'
import './index.css'
import App from './app/App.tsx'
import { restoreAutosave, startAutosave } from './features/persistence/projectActions'
import { indexedDbStorage } from './features/persistence/storage'

// Reopen the project autosaved in this browser before the editor appears,
// then keep that copy current.
await restoreAutosave(indexedDbStorage)
startAutosave(indexedDbStorage)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
