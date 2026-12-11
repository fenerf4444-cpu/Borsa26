import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ModuleErrorBoundary} from './components/ModuleErrorBoundary';
import {installGlobalErrorHandlers} from './utils/errorLog';
import './index.css';

installGlobalErrorHandlers();

createRoot(document.getElementById('root')!).render(
  <ModuleErrorBoundary name="NEXUS QE" fullPage>
    <App />
  </ModuleErrorBoundary>
);
