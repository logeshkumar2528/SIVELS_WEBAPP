import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import '../../../Core/src/styles/sivels-design-tokens.css';
import '../../../Core/src/styles/sivels-status-tokens.css';
import '../../../Core/src/styles/sivels-primitives.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
