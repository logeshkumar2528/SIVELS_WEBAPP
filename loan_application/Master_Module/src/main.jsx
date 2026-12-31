import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/variables.css';
import './styles/global.css';
import './styles/responsive.css';
import '../../Core/src/styles/sivels-design-tokens.css';
import '../../Core/src/styles/sivels-status-tokens.css';
import '../../Core/src/styles/sivels-primitives.css';
import './styles/masters-page.css';
import App from './App.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
