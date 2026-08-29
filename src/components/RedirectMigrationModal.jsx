import React, { useState, useEffect } from 'react';
import { ArrowRight, Sparkles, Layers, Trash2, ShieldCheck, Clock, ExternalLink } from 'lucide-react';
import IconLogo from './IconLogo';

export default function RedirectMigrationModal() {
  const [sheetsData, setSheetsData] = useState([]);
  const [courseCount, setCourseCount] = useState(0);
  const [hasShareHash, setHasShareHash] = useState(false);
  const [countdown, setCountdown] = useState(10);
  const [isAutoRedirecting, setIsAutoRedirecting] = useState(true);

  const getRootUrl = () => {
    const base = import.meta.env.BASE_URL || '/YZU_Class_Schedule/';
    return base.endsWith('/') ? base : base + '/';
  };

  useEffect(() => {
    // 1. 偵測 URL Hash
    if (window.location.hash && (window.location.hash.includes('#s=') || window.location.hash.includes('#share='))) {
      setHasShareHash(true);
    }

    // 2. 偵測 LocalStorage 課表資料
    try {
      const saved = localStorage.getItem('yzu_new_schedules_sheets_v2');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setSheetsData(parsed);
          const total = parsed.reduce((sum, s) => sum + (s.courses?.length || 0), 0);
          setCourseCount(total);
          return;
        }
      }

      const oldSaved = localStorage.getItem('yzu_new_schedule');
      if (oldSaved) {
        const parsedOld = JSON.parse(oldSaved);
        if (Array.isArray(parsedOld) && parsedOld.length > 0) {
          setSheetsData([{ name: '主要課表', courses: parsedOld }]);
          setCourseCount(parsedOld.length);
          return;
        }
      }

      const classicSaved = localStorage.getItem('yzu_mySchedule');
      if (classicSaved) {
        const parsedClassic = JSON.parse(classicSaved);
        if (Array.isArray(parsedClassic) && parsedClassic.length > 0) {
          setSheetsData([{ name: '舊版電機甲課表', courses: parsedClassic }]);
          setCourseCount(parsedClassic.length);
        }
      }
    } catch (e) {
      console.error('Failed to read schedule data:', e);
    }
  }, []);

  // 阻擋鍵盤 ESC 鍵
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  // 倒數自動跳轉
  useEffect(() => {
    if (!isAutoRedirecting) return;
    if (countdown <= 0) {
      handleKeepAndRedirect();
      return;
    }
    const timer = setInterval(() => {
      setCountdown((prev) => prev - 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [countdown, isAutoRedirecting]);

  const handleKeepAndRedirect = () => {
    const root = getRootUrl();
    const hash = window.location.hash || '';
    window.location.href = root + hash;
  };

  const handleDiscardAndRedirect = () => {
    setIsAutoRedirecting(false);
    if (window.confirm('確定要清除本機所有排課暫存並前往全新主站嗎？（此動作無法復原）')) {
      try {
        localStorage.removeItem('yzu_new_schedules_sheets_v2');
        localStorage.removeItem('yzu_new_schedule');
        localStorage.removeItem('yzu_mySchedule');
      } catch (e) {
        console.error('Clear storage failed:', e);
      }
      const root = getRootUrl();
      window.location.href = root;
    }
  };

  return (
    <div className="fixed inset-0 z-[9999] bg-[#2A2520]/80 backdrop-blur-md flex items-center justify-center p-4 select-none animate-in fade-in duration-300">
      <div 
        className="relative bg-[#FAF8F5] rounded-3xl shadow-2xl border border-[#D9CFC1] p-6 md:p-10 w-full max-w-lg text-[#3A352F] flex flex-col items-center animate-in zoom-in-95 duration-300"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 頂部圖示 */}
        <div className="relative mb-3">
          <div className="p-3.5 bg-[#8B7B6B] text-white rounded-2xl shadow-md flex items-center justify-center">
            <IconLogo className="w-10 h-10 text-white" />
          </div>
          <div className="absolute -top-1 -right-1 p-1.5 bg-[#EAE1C8] text-[#5C481A] rounded-full border-2 border-[#FAF8F5] shadow-sm">
            <Sparkles size={16} />
          </div>
        </div>

        {/* 標題與說明 */}
        <h2 className="text-xl md:text-2xl font-bold text-center text-[#3A352F] mb-1.5 font-serif">
          元智大學模擬排課系統
        </h2>
        <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#EAE3D9]/70 text-[#5C481A] border border-[#D9CFC1] rounded-full text-xs font-semibold mb-4">
          <ShieldCheck size={14} className="text-[#8B7B6B]" />
          <span>網址整併升級公告</span>
        </div>

        <p className="text-xs md:text-sm text-[#7A7268] text-center mb-5 leading-relaxed">
          舊版 <code className="bg-[#EAE3D9]/60 px-1.5 py-0.5 rounded text-[#3A352F] font-mono">/new</code> 網址已正式整併至官方首頁。<br className="hidden sm:inline" />
          主站已全面升級為 <strong>115-1 全校版排課系統</strong>，所有新功能均已於首頁開放！
        </p>

        {/* 資料偵測狀態區 */}
        <div className="w-full bg-white border border-[#EAE3D9] rounded-2xl p-4 mb-6 shadow-sm space-y-2.5">
          <div className="flex items-center justify-between text-xs font-bold text-[#5C5346]">
            <span className="flex items-center gap-1.5">
              <Layers size={16} className="text-[#8B7B6B]" />
              本機資料偵測
            </span>
            <span className="text-[#8B7B6B] font-semibold">
              {sheetsData.length > 0 ? `${sheetsData.length} 個工作表 · 共 ${courseCount} 門課` : '尚無本機儲存課表'}
            </span>
          </div>

          {hasShareHash && (
            <div className="bg-[#EAE1C8]/40 border border-[#BFA875]/40 rounded-xl p-2.5 text-xs text-[#5C481A] flex items-center gap-2">
              <ExternalLink size={15} className="text-[#8B7B6B] shrink-0" />
              <span>偵測到外部共享課表連結，跳轉時將為您<strong>完整保留並同步至主站</strong>。</span>
            </div>
          )}

          {sheetsData.length > 0 && (
            <div className="max-h-24 overflow-y-auto space-y-1.5 pr-1">
              {sheetsData.map((s, idx) => (
                <div key={idx} className="text-xs bg-[#FAF8F5] border border-[#EAE3D9] px-3 py-1.5 rounded-lg flex justify-between items-center text-[#5C5346]">
                  <span className="font-medium truncate max-w-[200px]">{s.name || `課表 ${idx + 1}`}</span>
                  <span className="text-[#8B7B6B] text-[11px] font-bold shrink-0">
                    {s.courses?.length || 0} 門課程
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 動作按鈕 */}
        <div className="w-full space-y-2.5">
          {/* 按鈕 1：帶上課表前往主站 */}
          <button
            onClick={handleKeepAndRedirect}
            className="w-full py-3.5 px-4 bg-[#8B7B6B] hover:bg-[#736354] text-white rounded-2xl font-bold text-sm flex items-center justify-center gap-2 transition-all shadow-md active:scale-[0.99] group"
          >
            <span>帶上我的課表，前往主站</span>
            <ArrowRight size={18} className="group-hover:translate-x-0.5 transition-transform" />
          </button>

          {/* 按鈕 2：捨棄舊資料 */}
          {sheetsData.length > 0 && (
            <button
              onClick={handleDiscardAndRedirect}
              className="w-full py-2.5 px-4 bg-transparent hover:bg-[#EAE3D9]/40 text-[#9C5A5A] hover:text-[#7A3333] rounded-2xl font-medium text-xs flex items-center justify-center gap-1.5 transition-colors border border-transparent hover:border-[#E8C4C4]"
            >
              <Trash2 size={14} />
              <span>捨棄舊暫存，開啟乾淨新課表</span>
            </button>
          )}
        </div>

        {/* 倒數計時提示 */}
        <div className="mt-5 flex items-center gap-1.5 text-[11px] text-[#A89F91]">
          <Clock size={13} />
          <span>將在 <strong>{countdown}</strong> 秒後自動帶您前往主站...</span>
          <button 
            onClick={() => setIsAutoRedirecting(false)} 
            className="underline hover:text-[#5C5346] ml-1"
          >
            暫停倒數
          </button>
        </div>

      </div>
    </div>
  );
}
