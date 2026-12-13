import React from 'react';
import { createRoot } from 'react-dom/client';
// Fonts are served by this site itself (no Google Fonts request, nothing leaves the visitor's browser).
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/vazirmatn/400.css';
import '@fontsource/vazirmatn/500.css';
import '@fontsource/vazirmatn/600.css';
import '@fontsource/vazirmatn/700.css';
import App from './App';
import './index.css';

// Tells App.tsx not to inject the Google Fonts stylesheet.
document.documentElement.setAttribute('data-fonts', 'local');

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
