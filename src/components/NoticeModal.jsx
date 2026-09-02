import React, { useEffect } from 'react';
import { 
  AlertTriangle, ShieldCheck, Calendar, ExternalLink, 
  ArrowRight, CheckCircle2, BookOpen, UserCheck, X
} from 'lucide-react';
import IconLogo from './IconLogo';

export default function NoticeModal({
  isOpen,
  onClose,
  doNotShowAgain = false,
  onDoNotShowAgainChange,
}) {
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      {/* 毛玻璃半透明深色遮罩 (含淡入動畫) */}
      <div 
        className="fixed inset-0 bg-[#2A2520]/70 backdrop-blur-sm transition-opacity duration-300 animate-in fade-in"
        onClick={onClose}
      />

      {/* 彈窗主體卡片 (含放大彈出動畫) */}
      <div 
        className="relative bg-[#FAF8F5] rounded-3xl shadow-2xl border border-[#D9CFC1] p-5 sm:p-7 md:p-8 w-full max-w-lg text-[#3A352F] z-10 flex flex-col my-auto transition-all duration-300 animate-in zoom-in-95 fade-in font-serif"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="notice-modal-title"
      >
        {/* 右上角關閉按鈕 */}
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-2 text-[#A89F91] hover:text-[#3A352F] hover:bg-black/5 rounded-full transition-colors"
          title="關閉公告"
        >
          <X size={20} />
        </button>

        {/* 頂部徽章與標題區 */}
        <div className="flex items-center gap-3 mb-4">
          <div className="p-3 bg-[#8B7B6B] text-white rounded-2xl shadow-md shrink-0 flex items-center justify-center">
            <IconLogo className="w-7 h-7 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 id="notice-modal-title" className="text-lg sm:text-xl font-bold text-[#3A352F] tracking-wide">
                注意事項與系統聲明
              </h2>
              <span className="text-[11px] bg-[#EAE1C8] text-[#5C481A] px-2 py-0.5 rounded-full font-bold border border-[#BFA875]/40 shrink-0">
                115-1
              </span>
            </div>
            <p className="text-xs text-[#7A7268] mt-0.5">元智大學 模擬排課系統 · 使用前請先詳閱</p>
          </div>
        </div>

        {/* 核心聲明卡片群 (精簡、條理分明、高度易讀) */}
        <div className="space-y-2.5 mb-4">
          
          {/* 條目 1 & 2 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="bg-white border border-[#EAE3D9] rounded-2xl p-3 shadow-sm hover:border-[#8B7B6B]/40 transition-colors">
              <div className="flex items-center gap-2 font-bold text-xs text-[#3A352F] mb-1">
                <BookOpen size={15} className="text-[#8B7B6B] shrink-0" />
                <span>模擬規劃輔助</span>
              </div>
              <p className="text-[11px] text-[#7A7268] leading-relaxed">
                本工具僅供選課前排課模擬與自主規劃，<strong>無真實選課功能</strong>。
              </p>
            </div>

            <div className="bg-white border border-[#EAE3D9] rounded-2xl p-3 shadow-sm hover:border-[#8B7B6B]/40 transition-colors">
              <div className="flex items-center gap-2 font-bold text-xs text-[#3A352F] mb-1">
                <UserCheck size={15} className="text-[#6B8B7B] shrink-0" />
                <span>隱私安全保障</span>
              </div>
              <p className="text-[11px] text-[#7A7268] leading-relaxed">
                不涉及個人帳密或隱私資料，所有暫存均保留在您的瀏覽器本機。
              </p>
            </div>
          </div>

          {/* 條目 3 & 4 (官方準則與免責) */}
          <div className="bg-[#F2ECE4]/60 border border-[#EAE3D9] rounded-2xl p-3.5 text-xs text-[#5C5346] space-y-1.5">
            <div className="flex items-start gap-2">
              <ShieldCheck size={16} className="text-[#8B7B6B] shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                課程時間、地點、選課資格與修別學分，一律依照<strong>元智大學教務處規章與最新公告</strong>辦理。
              </p>
            </div>
            <div className="flex items-start gap-2 pt-1 border-t border-[#EAE3D9]/70 text-[#8C6D6D]">
              <AlertTriangle size={15} className="text-[#9C5A5A] shrink-0 mt-0.5" />
              <p className="text-[11px] leading-relaxed">
                本系統為學生自製開源工具，<strong>無法為任何選課疏失或結果負責</strong>。
              </p>
            </div>
          </div>

        </div>

        {/* 選課提醒與快捷連結區 */}
        <div className="bg-white border border-[#EAE3D9] rounded-2xl p-3.5 mb-5 shadow-sm space-y-2.5">
          <div className="text-xs font-bold text-[#3A352F] flex items-center gap-1.5">
            <span className="inline-block w-2 h-2 rounded-full bg-[#8B7B6B] animate-pulse" />
            <span>正式選課提醒與相關連結</span>
          </div>

          <p className="text-[11px] text-[#7A7268] leading-relaxed">
            請務必於學校公告之選課日程內，前往官方 Portal 系統進行選課：
          </p>

          {/* 兩個外開按鈕 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
            {/* 115-1 選課時間表 */}
            <a
              href="https://www.yzu.edu.tw/admin/aa/files/Curriculum/115-1%E9%81%B8%E8%AA%B2%E6%99%82%E9%96%93%E8%A1%A8.pdf"
              target="_blank"
              rel="noopener noreferrer"
              className="py-2.5 px-3 bg-[#FAF8F5] hover:bg-[#EAE3D9]/60 border border-[#D9CFC1] rounded-xl text-xs font-bold text-[#5C5346] hover:text-[#3A352F] flex items-center justify-center gap-1.5 transition-all shadow-xs group"
            >
              <Calendar size={14} className="text-[#8B7B6B] group-hover:scale-110 transition-transform" />
              <span>115-1 選課時間表</span>
              <ExternalLink size={12} className="text-[#A89F91]" />
            </a>

            {/* 元智 Portal 選課系統 */}
            <a
              href="https://portalx.yzu.edu.tw/"
              target="_blank"
              rel="noopener noreferrer"
              className="py-2.5 px-3 bg-[#FAF8F5] hover:bg-[#EAE3D9]/60 border border-[#D9CFC1] rounded-xl text-xs font-bold text-[#5C5346] hover:text-[#3A352F] flex items-center justify-center gap-1.5 transition-all shadow-xs group"
            >
              <span className="w-3.5 h-3.5 rounded-full bg-[#6B8B7B] text-white flex items-center justify-center text-[9px] font-bold group-hover:scale-110 transition-transform">
                P
              </span>
              <span>元智 Portal 系統</span>
              <ExternalLink size={12} className="text-[#A89F91]" />
            </a>
          </div>
        </div>

        <label className="mb-3 flex cursor-pointer items-start gap-3 rounded-2xl border border-[#D9CFC1] bg-white px-3.5 py-3 text-left transition-colors hover:border-[#8B7B6B]/60">
          <input
            type="checkbox"
            checked={doNotShowAgain}
            onChange={(event) => onDoNotShowAgainChange?.(event.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[#8B7B6B]"
          />
          <span>
            <span className="block text-xs font-bold text-[#3A352F]">下次進入時不再自動顯示</span>
            <span className="mt-0.5 block text-[11px] leading-relaxed text-[#7A7268]">
              之後仍可由上方「注意事項」按鈕重新開啟與取消設定。
            </span>
          </span>
        </label>

        {/* 底部確認關閉按鈕 */}
        <button
          onClick={onClose}
          className="w-full py-3.5 px-4 bg-[#8B7B6B] hover:bg-[#736354] text-white rounded-2xl font-bold text-sm flex items-center justify-center gap-2 transition-all shadow-md active:scale-[0.99] group cursor-pointer"
        >
          <CheckCircle2 size={18} className="text-[#EAE1C8]" />
          <span>我已瞭解並同意，開始排課</span>
          <ArrowRight size={16} className="group-hover:translate-x-1 transition-transform" />
        </button>

      </div>
    </div>
  );
}
