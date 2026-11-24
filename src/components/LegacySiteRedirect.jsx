import React, { useEffect, useState } from 'react';
import IconLogo from './IconLogo';
import {
  downloadWorkspaceBackup,
  getNewSiteUrl,
  hasSavedSchedules,
  readLocalWorkspaces,
} from '../lib/workspaceBackup.js';

export default function LegacySiteRedirect() {
  const [legacy] = useState(() => {
    try {
      const state = readLocalWorkspaces(window.localStorage);
      return { state, needsBackup: hasSavedSchedules(state) };
    } catch {
      return { inaccessible: true };
    }
  });
  const [paused, setPaused] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const destination = getNewSiteUrl(window.location.hash);

  useEffect(() => {
    if (legacy.inaccessible || legacy.needsBackup || paused) return undefined;
    const timer = setTimeout(() => window.location.replace(destination), 12_000);
    return () => clearTimeout(timer);
  }, [destination, legacy, paused]);

  const backup = () => {
    try {
      downloadWorkspaceBackup(legacy.state);
    } catch {
      setDownloadError(true);
    }
  };

  return (
    <main className="min-h-screen bg-[#2A2520] px-4 py-12 grid place-items-center">
      <section role="dialog" aria-modal="true" aria-labelledby="migration-title"
        className="w-full max-w-lg rounded-3xl bg-[#FAF8F5] p-7 text-[#3A352F] shadow-xl sm:p-10">
        <IconLogo className="h-11 w-11 text-[#8B7B6B]" />
        <h1 id="migration-title" className="mb-4 mt-5 text-2xl font-bold">元智模擬排課已搬家</h1>
        <p className="mb-4">新網址是 <strong>yzu-class.piyou.me</strong>。</p>
        {legacy.needsBackup && (
          <>
            <p className="mb-4 leading-relaxed">這個瀏覽器有已儲存的課表。請先下載所有學期的備份，再到新站的「匯入 / 匯出」選取檔案。</p>
            <button type="button" onClick={backup} className="mb-4 block w-full rounded-lg bg-[#EAE3D9] px-4 py-3 font-semibold">
              下載所有學期課表
            </button>
          </>
        )}
        {(downloadError || legacy.inaccessible) && (
          <p role="alert" className="mb-4 text-[#9C5A5A]">無法讀取或下載舊站課表，請嘗試在原先排課的瀏覽器開啟舊網址。</p>
        )}
        <a href={destination} rel="noreferrer" className="block rounded-lg bg-[#736354] px-4 py-3 text-center font-semibold text-white">
          前往新站
        </a>
        {!legacy.inaccessible && !legacy.needsBackup && !paused && (
          <button type="button" onClick={() => setPaused(true)} className="mt-4 text-sm underline">
            暫停自動前往新站
          </button>
        )}
      </section>
    </main>
  );
}
