import './lib/zodLocale';
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import { captureAttribution } from './lib/attribution';

// Lot H2 : les UTM de l'URL d'arrivée, avant que la navigation ne les fasse disparaître.
captureAttribution();
createRoot(document.getElementById("root")!).render(<App />);
