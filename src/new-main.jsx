import React from 'react';
import ReactDOM from 'react-dom/client';
import RedirectMigrationModal from './components/RedirectMigrationModal';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <div className="min-h-screen bg-[#FAF8F5]">
      <RedirectMigrationModal />
    </div>
  </React.StrictMode>
);
