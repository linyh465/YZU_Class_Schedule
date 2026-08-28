import React from 'react';
import { Smartphone, Layers, RefreshCw, PlusCircle, X, CheckCircle } from 'lucide-react';

export default function SyncImportModal({ incomingData, onOverwrite, onMerge, onCancel }) {
  if (!incomingData) return null;

  // incomingData can be an array of sheets or a single sheet array
  const sheets = Array.isArray(incomingData) && incomingData.length > 0 && incomingData[0].courses !== undefined
    ? incomingData
    : [{ name: '分享的課表', courses: Array.isArray(incomingData) ? incomingData : [] }];

  const totalCourseCount = sheets.reduce((sum, s) => sum + (s.courses?.length || 0), 0);

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center p-4">
      <div 
        className="absolute inset-0 bg-[#3A352F]/60 backdrop-blur-sm animate-in fade-in duration-300"
        onClick={onCancel}
      />
      
      <div className="relative bg-[#FAF8F5] rounded-2xl shadow-2xl border border-[#D9CFC1] p-6 md:p-8 w-full max-w-md animate-in fade-in zoom-in-95 duration-300 text-[#3A352F] z-10 flex flex-col">
        
        <button 
          onClick={onCancel}
          className="absolute top-4 right-4 text-[#A89F91] hover:text-[#3A352F] transition-colors p-1.5 rounded-full hover:bg-black/5"
        >
          <X size={20} />
        </button>

        <div className="flex items-center gap-2.5 mb-2">
          <div className="p-2 bg-[#6B8B7B] text-white rounded-lg shadow-sm">
            <Smartphone size={22} />
          </div>
          <div>
            <h3 className="text-xl font-bold text-[#3A352F]">接收到分享的課表！</h3>
            <p className="text-xs text-[#7A7268]">來自其他裝置的同步資料</p>
          </div>
        </div>

        {/* 預覽區 */}
        <div className="bg-white border border-[#EAE3D9] rounded-xl p-4 my-4 space-y-2">
          <div className="text-xs font-bold text-[#5C5346] flex items-center gap-1">
            <Layers size={14} className="text-[#8B7B6B]" />
            包含 {sheets.length} 個課表工作表 (共 {totalCourseCount} 門課)：
          </div>
          <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
            {sheets.map((s, idx) => (
              <div key={idx} className="text-xs bg-[#FAF8F5] border border-[#EAE3D9] px-3 py-2 rounded-lg flex justify-between items-center">
                <span className="font-medium text-[#3A352F]">{s.name || `課表 ${idx + 1}`}</span>
                <span className="text-[#8B7B6B] font-semibold">
                  {s.courses?.length || 0} 門課 · {s.courses?.reduce((sum, c) => sum + Number(c.credits || c.credit || 0), 0) || 0} 學分
                </span>
              </div>
            ))}
          </div>
        </div>

        <p className="text-xs text-[#7A7268] mb-5">
          請選擇如何將這筆課表資料存入您目前的裝置：
        </p>

        {/* 動作按鈕 */}
        <div className="flex flex-col gap-2.5">
          
          {/* 合併新增 */}
          <button 
            onClick={onMerge}
            className="w-full py-3 px-4 bg-[#8B7B6B] hover:bg-[#736354] text-white rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-colors shadow-sm"
          >
            <PlusCircle size={18} />
            合併新增為新工作表（保留目前課表）
          </button>

          {/* 覆蓋現有 */}
          <button 
            onClick={onOverwrite}
            className="w-full py-3 px-4 bg-[#F9F7F1] hover:bg-[#EAE3D9] text-[#9C5A5A] border border-[#D4A3A3] rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-colors"
          >
            <RefreshCw size={18} />
            覆蓋現有所有課表（取代本機資料）
          </button>

          {/* 取消 */}
          <button 
            onClick={onCancel}
            className="w-full py-2 text-xs text-[#A89F91] hover:text-[#5C5346] font-medium transition-colors mt-1"
          >
            暫不處理，取消同步
          </button>

        </div>

      </div>
    </div>
  );
}
