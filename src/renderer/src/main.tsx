import '@fontsource-variable/onest/index.css'
import '@fontsource-variable/unbounded/index.css'
import '@fontsource-variable/oswald/index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { initSmoothScroll } from './lib/smoothScroll'
import './styles.css'
import './nebula.css'
import './island.css'
import './aura.css'
import './liquid.css'
import './vinyl.css'
import './bloom.css'
import './studio.css'
import './stage-player.css'
import './extras.css'

initSmoothScroll()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
