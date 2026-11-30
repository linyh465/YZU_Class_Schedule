// test/visual/announceHarness.jsx：/admin「選課公告」的畫面測試（只在 vite dev 使用，攔截 /api/seats/admin/announce）。
import React from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/new001/new001.css';
import '../../src/components/AdminApp.css';
import { AnnouncePanel } from '../../src/components/AdminAnnounce.jsx';
import dashboard from './announceDashboard.json';

const calls = [];
window.__announceCalls = calls;
const realFetch = window.fetch.bind(window);
window.fetch = async (url, init = {}) => {
  if (!String(url).startsWith('/api/seats/admin/announce')) return realFetch(url, init);
  calls.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : null });
  return new Response(JSON.stringify(dashboard), { status: 200, headers: { 'content-type': 'application/json' } });
};
const user = { uid: 'harness', email: 'admin@example.com', getIdToken: async () => 'token' };
createRoot(document.getElementById('root')).render(
  <div className="n1 admin-wrap" data-theme="day" style={{ padding: 16 }}><AnnouncePanel user={user} /></div>,
);
