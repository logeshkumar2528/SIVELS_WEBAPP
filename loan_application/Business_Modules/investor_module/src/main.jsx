import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './investors/styles/variables.css'
import './index.css'
import '../../../Core/src/styles/sivels-design-tokens.css'
import '../../../Core/src/styles/sivels-status-tokens.css'
import '../../../Core/src/styles/sivels-primitives.css'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
