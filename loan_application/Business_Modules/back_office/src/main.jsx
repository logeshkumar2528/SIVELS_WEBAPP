import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import '../../../Core/src/styles/sivels-design-tokens.css'
import '../../../Core/src/styles/sivels-status-tokens.css'
import '../../../Core/src/styles/sivels-primitives.css'
import App from './App.jsx'
import DateLocalization from '../../../Core/src/components/AppDatePicker/DateLocalization.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <DateLocalization>
      <App />
    </DateLocalization>
  </StrictMode>,
)
