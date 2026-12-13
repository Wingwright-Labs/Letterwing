import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Popout } from './components/Popout'
import { ComposeWindow } from './components/ComposeWindow'
import { applyPaneSizes } from './components/Splitter'
import './styles.css'

// The same page serves the main window, message windows (?popout=<message key>) and writing windows (?compose=<id>)
const popout = new URLSearchParams(location.search).get('popout')
const compose = new URLSearchParams(location.search).get('compose')
applyPaneSizes()
// The compose Light/Dark switch used to be remembered for every mail; now it's per mail
localStorage.removeItem('letterwing.composeLook')
createRoot(document.getElementById('root')!).render(
  <ErrorBoundary what={popout ? 'this message window' : compose ? 'this writing window' : 'Letterwing'} whole>
    {popout ? <Popout messageKey={popout} /> : compose ? <ComposeWindow id={compose} /> : <App />}
  </ErrorBoundary>
)
