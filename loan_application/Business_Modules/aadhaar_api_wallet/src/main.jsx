import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import '../../../Core/src/styles/sivels-design-tokens.css';
import '../../../Core/src/styles/sivels-status-tokens.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode><App /></React.StrictMode>
);
