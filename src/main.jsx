import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@flaticon/flaticon-uicons/css/regular/rounded.css'
import '@flaticon/flaticon-uicons/css/solid/rounded.css'
import './index.css'
import App from './App.tsx'
import { isChunkLoadError, triggerSafeChunkReload } from './utils/chunkReloadGuard.ts'

// Global handler ketika chunk JS/CSS gagal dimuat pasca deploy baru di Vercel
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  triggerSafeChunkReload()
})

window.addEventListener('unhandledrejection', (event) => {
  if (isChunkLoadError(event.reason)) {
    event.preventDefault()
    triggerSafeChunkReload()
  }
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
