import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Popout } from './components/Popout'
import { applyPaneSizes } from './components/Splitter'
import './styles.css'

// The same page serves the main window and message windows (?popout=<message key>)
const popout = new URLSearchParams(location.search).get('popout')
applyPaneSizes()
// The compose Light/Dark switch used to be remembered for every mail; now it's per mail
localStorage.removeItem('letterwing.composeLook')
createRoot(document.getElementById('root')!).render(
  <ErrorBoundary what={popout ? 'this message window' : 'Letterwing'} whole>
    {popout ? <Popout messageKey={popout} /> : <App />}
  </ErrorBoundary>
)
