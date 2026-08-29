import React, { useState, useEffect, useRef } from 'react';
import { 
  X, Upload, Download, Image as ImageIcon, FileText, 
  Calendar, FileJson, AlertTriangle, FileUp, Clipboard, Check, ArrowRight
} from 'lucide-react';

export default function ImportExportModal({
  isOpen,
  onClose,
  hasConflicts,
  conflictCourseNames = [],
  courseCount = 0,
  onExportPNG,
  onExportPDFSimple,
  onExportPDFDetailed,
  onExportICS,
  onExportJSON,
  onImportFile,
  onImportJsonText
}) {
  const fileInputRef = useRef(null);
  const [showPasteArea, setShowPasteArea] = useState(false);
  const [pastedJson, setPastedJson] = useState('');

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

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportFile(e);
      onClose();
    }
  };

  const handleManualPasteImport = () => {
    if (!pastedJson.trim()) return;
    if (onImportJsonText) {
      const success = onImportJsonText(pastedJson.trim());
      if (success) {
        setPastedJson('');
        setShowPasteArea(false);
        onClose();
      }
    }
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 overflow-y-auto font-serif">
      {/* 毛玻璃半透明深色遮罩 */}
      <div 
        className="fixed inset-0 bg-[#2A2520]/70 backdrop-blur-sm transition-opacity duration-300 animate-in fade-in"
        onClick={onClose}
      />

      {/* 彈窗主體卡片 */}
      <div 
        className="relative bg-[#FAF8F5] rounded-3xl shadow-2xl border border-[#D9CFC1] p-5 sm:p-7 md:p-8 w-full max-w-xl text-[#3A352F] z-10 flex flex-col my-auto transition-all duration-300 animate-in zoom-in-95 fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 隱藏的檔案輸入框（包含完整 MIME 類型，徹底相容手機與電腦檔案選取） */}
        <input 
          type="file" 
          ref={fileInputRef} 
          onChange={handleFileChange} 
          accept=".json,.pdf,application/json,application/pdf,text/plain,text/json,application/octet-stream" 
          className="hidden" 
        />

        {/* 右上角關閉按鈕 */}
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-2 text-[#A89F91] hover:text-[#3A352F] hover:bg-black/5 rounded-full transition-colors cursor-pointer"
          title="關閉"
        >
          <X size={20} />
        </button>

        {/* 頂部標題 */}
        <div className="flex items-center gap-3 mb-5">
          <div className="p-3 bg-[#8B7B6B] text-white rounded-2xl shadow-md shrink-0 flex items-center justify-center">
            <Upload size={22} className="rotate-45" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-[#3A352F] tracking-wide">
              課表匯入與匯出
            </h2>
            <p className="text-xs text-[#7A7268] mt-0.5">
              目前課表共收錄 <strong className="text-[#8B7B6B] font-bold">{courseCount}</strong> 門課程
            </p>
          </div>
        </div>

        <div className="space-y-4">
          
          {/* 區塊 1：匯出課表 */}
          <div className="bg-white border border-[#EAE3D9] rounded-2xl p-4 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Download size={17} className="text-[#8B7B6B]" />
                <h3 className="text-xs sm:text-sm font-bold text-[#3A352F]">匯出課表檔案</h3>
              </div>
              <span className="text-[11px] text-[#A89F91]">多種格式支援</span>
            </div>

            {/* 衝堂警示 */}
            {hasConflicts ? (
              <div className="p-3 bg-[#FDEDED] border border-[#E8C4C4] rounded-xl text-xs text-[#9C5A5A] mb-3 flex items-start gap-2">
                <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold mb-0.5">課表存在衝堂，已鎖定匯出功能</div>
                  <div className="text-[11px] opacity-90">
                    衝突課程：{conflictCourseNames.join('、')}。請先移出衝突時段之課程後再進行匯出。
                  </div>
                </div>
              </div>
            ) : null}

            {/* 匯出選項按鈕群 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              
              {/* PNG 圖片 */}
              <button
                onClick={() => { if (!hasConflicts) { onExportPNG(); onClose(); } }}
                disabled={hasConflicts || courseCount === 0}
                className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-all ${
                  hasConflicts || courseCount === 0
                    ? 'bg-[#FAF8F5]/60 border-[#EAE3D9] text-[#C4BCB3] cursor-not-allowed'
                    : 'bg-[#FAF8F5] hover:bg-[#F2ECE4] border-[#EAE3D9] hover:border-[#8B7B6B] text-[#5C5346] hover:text-[#3A352F] cursor-pointer group shadow-2xs'
                }`}
              >
                <div className={`p-2 rounded-lg ${hasConflicts || courseCount === 0 ? 'bg-[#EAE3D9]/40 text-[#C4BCB3]' : 'bg-white text-[#8B7B6B] shadow-2xs group-hover:scale-105 transition-transform'}`}>
                  <ImageIcon size={18} />
                </div>
                <div>
                  <div className="text-xs font-bold">PNG 高畫質圖片</div>
                  <div className="text-[10px] text-[#A89F91]">Ultra-HD 2x 清晰圖檔</div>
                </div>
              </button>

              {/* PDF 精簡課表 */}
              <button
                onClick={() => { if (!hasConflicts) { onExportPDFSimple(); onClose(); } }}
                disabled={hasConflicts || courseCount === 0}
                className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-all ${
                  hasConflicts || courseCount === 0
                    ? 'bg-[#FAF8F5]/60 border-[#EAE3D9] text-[#C4BCB3] cursor-not-allowed'
                    : 'bg-[#FAF8F5] hover:bg-[#F2ECE4] border-[#EAE3D9] hover:border-[#8B7B6B] text-[#5C5346] hover:text-[#3A352F] cursor-pointer group shadow-2xs'
                }`}
              >
                <div className={`p-2 rounded-lg ${hasConflicts || courseCount === 0 ? 'bg-[#EAE3D9]/40 text-[#C4BCB3]' : 'bg-white text-[#8B7B6B] shadow-2xs group-hover:scale-105 transition-transform'}`}>
                  <FileText size={18} />
                </div>
                <div>
                  <div className="text-xs font-bold">PDF 精簡課表</div>
                  <div className="text-[10px] text-[#A89F91]">單頁課表（內含復原資料）</div>
                </div>
              </button>

              {/* PDF 完整課綱 */}
              <button
                onClick={() => { if (!hasConflicts) { onExportPDFDetailed(); onClose(); } }}
                disabled={hasConflicts || courseCount === 0}
                className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-all ${
                  hasConflicts || courseCount === 0
                    ? 'bg-[#FAF8F5]/60 border-[#EAE3D9] text-[#C4BCB3] cursor-not-allowed'
                    : 'bg-[#FAF8F5] hover:bg-[#F2ECE4] border-[#EAE3D9] hover:border-[#8B7B6B] text-[#5C5346] hover:text-[#3A352F] cursor-pointer group shadow-2xs'
                }`}
              >
                <div className={`p-2 rounded-lg ${hasConflicts || courseCount === 0 ? 'bg-[#EAE3D9]/40 text-[#C4BCB3]' : 'bg-white text-[#8B7B6B] shadow-2xs group-hover:scale-105 transition-transform'}`}>
                  <FileText size={18} />
                </div>
                <div>
                  <div className="text-xs font-bold">PDF 完整課綱</div>
                  <div className="text-[10px] text-[#A89F91]">包含 18 週大綱與評量</div>
                </div>
              </button>

              {/* 行事曆 (.ics) */}
              <button
                onClick={() => { if (!hasConflicts) { onExportICS(); onClose(); } }}
                disabled={hasConflicts || courseCount === 0}
                className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-all ${
                  hasConflicts || courseCount === 0
                    ? 'bg-[#FAF8F5]/60 border-[#EAE3D9] text-[#C4BCB3] cursor-not-allowed'
                    : 'bg-[#FAF8F5] hover:bg-[#F2ECE4] border-[#EAE3D9] hover:border-[#8B7B6B] text-[#5C5346] hover:text-[#3A352F] cursor-pointer group shadow-2xs'
                }`}
              >
                <div className={`p-2 rounded-lg ${hasConflicts || courseCount === 0 ? 'bg-[#EAE3D9]/40 text-[#C4BCB3]' : 'bg-white text-[#8B7B6B] shadow-2xs group-hover:scale-105 transition-transform'}`}>
                  <Calendar size={18} />
                </div>
                <div>
                  <div className="text-xs font-bold">行事曆 (.ics)</div>
                  <div className="text-[10px] text-[#A89F91]">匯入 Google / Apple 行事曆</div>
                </div>
              </button>

              {/* JSON 原始資料 */}
              <button
                onClick={() => { if (!hasConflicts) { onExportJSON(); onClose(); } }}
                disabled={hasConflicts || courseCount === 0}
                className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-all sm:col-span-2 ${
                  hasConflicts || courseCount === 0
                    ? 'bg-[#FAF8F5]/60 border-[#EAE3D9] text-[#C4BCB3] cursor-not-allowed'
                    : 'bg-[#FAF8F5] hover:bg-[#F2ECE4] border-[#EAE3D9] hover:border-[#8B7B6B] text-[#5C5346] hover:text-[#3A352F] cursor-pointer group shadow-2xs'
                }`}
              >
                <div className={`p-2 rounded-lg ${hasConflicts || courseCount === 0 ? 'bg-[#EAE3D9]/40 text-[#C4BCB3]' : 'bg-white text-[#8B7B6B] shadow-2xs group-hover:scale-105 transition-transform'}`}>
                  <FileJson size={18} />
                </div>
                <div>
                  <div className="text-xs font-bold">JSON 課表資料</div>
                  <div className="text-[10px] text-[#A89F91]">備份結構化資料，便於移轉或二次匯入</div>
                </div>
              </button>

            </div>
          </div>

          {/* 區塊 2：匯入課表 */}
          <div className="bg-white border border-[#EAE3D9] rounded-2xl p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileUp size={17} className="text-[#6B8B7B]" />
                <h3 className="text-xs sm:text-sm font-bold text-[#3A352F]">匯入現有課表</h3>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] bg-[#EAE3D9]/50 text-[#5C5346] px-2 py-0.5 rounded-full font-bold border border-[#D9CFC1]">
                  JSON / PDF
                </span>
              </div>
            </div>

            {/* 方式 1：選取檔案上傳 (支援手機 & 電腦端) */}
            <button
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-4 px-4 border-2 border-dashed border-[#D9CFC1] hover:border-[#6B8B7B] bg-[#FAF8F5] hover:bg-[#EBF3ED]/40 rounded-2xl flex flex-col items-center justify-center gap-1.5 transition-all group cursor-pointer"
            >
              <div className="p-2.5 bg-white rounded-full text-[#6B8B7B] shadow-xs group-hover:scale-110 transition-transform">
                <Upload size={20} />
              </div>
              <div className="text-xs font-bold text-[#5C5346] group-hover:text-[#3A352F]">
                點擊選取檔案進行匯入
              </div>
              <div className="text-[10px] text-[#A89F91] text-center px-2">
                支援上傳本系統產出之 <code className="bg-white px-1 py-0.5 rounded border border-[#EAE3D9] text-[#5C5346]">.json</code> 或 <code className="bg-white px-1 py-0.5 rounded border border-[#EAE3D9] text-[#5C5346]">.pdf</code> 課表檔案
              </div>
            </button>

            {/* 方式 2：手機/電腦 貼上 JSON 代碼快速匯入 */}
            <div className="pt-1">
              {!showPasteArea ? (
                <button
                  onClick={() => setShowPasteArea(true)}
                  className="w-full py-2 px-3 bg-[#FAF8F5] hover:bg-[#EAE3D9]/50 border border-[#EAE3D9] rounded-xl text-xs font-semibold text-[#7A7268] hover:text-[#3A352F] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Clipboard size={14} className="text-[#8B7B6B]" />
                  <span>或直接在手機貼上 JSON 代碼匯入</span>
                </button>
              ) : (
                <div className="bg-[#FAF8F5] p-3 rounded-2xl border border-[#D9CFC1] space-y-2 animate-in fade-in duration-200">
                  <div className="flex items-center justify-between text-xs font-bold text-[#5C5346]">
                    <span className="flex items-center gap-1.5">
                      <Clipboard size={14} className="text-[#8B7B6B]" />
                      貼上 JSON 課表代碼
                    </span>
                    <button 
                      onClick={() => setShowPasteArea(false)}
                      className="text-[11px] text-[#A89F91] hover:text-[#3A352F]"
                    >
                      收起
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    placeholder="在此貼上課表 JSON 內容..."
                    value={pastedJson}
                    onChange={(e) => setPastedJson(e.target.value)}
                    className="w-full p-2.5 bg-white border border-[#EAE3D9] rounded-xl text-xs font-mono text-[#3A352F] focus:outline-none focus:ring-2 focus:ring-[#8B7B6B]/30 resize-none placeholder-[#C4BCB3]"
                  />
                  <button
                    onClick={handleManualPasteImport}
                    disabled={!pastedJson.trim()}
                    className={`w-full py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      pastedJson.trim()
                        ? 'bg-[#6B8B7B] hover:bg-[#557760] text-white shadow-xs active:scale-[0.99]'
                        : 'bg-[#EAE3D9]/60 text-[#A89F91] cursor-not-allowed'
                    }`}
                  >
                    <Check size={14} />
                    <span>立即解析並匯入</span>
                  </button>
                </div>
              )}
            </div>

          </div>

        </div>

        {/* 底部關閉按鈕 */}
        <div className="mt-5">
          <button
            onClick={onClose}
            className="w-full py-3 px-4 bg-[#EAE3D9]/70 hover:bg-[#EAE3D9] text-[#5C5346] hover:text-[#3A352F] rounded-2xl font-bold text-xs transition-colors cursor-pointer"
          >
            關閉視窗
          </button>
        </div>

      </div>
    </div>
  );
}
