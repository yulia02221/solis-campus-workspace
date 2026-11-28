import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router'
import App from './App'
import { WorkspaceProvider } from './store/WorkspaceProvider'
import './styles/tokens.css'
import './styles/global.css'
import './styles/shell.css'
import './styles/ui.css'
import './styles/solis.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <WorkspaceProvider><App /></WorkspaceProvider>
    </HashRouter>
  </StrictMode>,
)
