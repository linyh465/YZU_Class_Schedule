import { useEffect } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Database,
  QrCode,
  Trash2,
  WifiOff,
  X,
  Zap,
  ZapOff,
} from 'lucide-react';

function MenuAction({ icon: Icon, title, description, onClick, className = '', badge }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full rounded-2xl border border-[#EAE3D9] bg-white p-3 text-left transition-colors hover:border-[#BCA88F] hover:bg-[#F9F7F1] ${className}`}
    >
      <span className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F2ECE4] text-[#8B7B6B]">
          <Icon size={19} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-sm font-bold text-[#3A352F]">
            {title}
            {badge}
          </span>
          <span className="mt-0.5 block text-[11px] leading-relaxed text-[#7A7268]">{description}</span>
        </span>
      </span>
    </button>
  );
}

export default function MobileToolsDrawer({
  isOpen,
  onClose,
  allowConflict,
  hasConflicts,
  isOnline,
  hasCourses,
  onToggleConflict,
  onOpenQRCode,
  onOpenDataStatus,
  onOpenImportExport,
  onClear,
}) {
  useEffect(() => {
    if (!isOpen) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const openAndCloseDrawer = (action) => {
    onClose();
    action();
  };

  return (
    <div className="fixed inset-0 z-[90] lg:hidden" role="dialog" aria-modal="true" aria-label="手機版功能選單">
      <button
        type="button"
        aria-label="關閉功能選單"
        className="mobile-tools-drawer-backdrop absolute inset-0 w-full cursor-default bg-[#3A352F]/45 backdrop-blur-sm"
        onClick={onClose}
      />

      <aside className="mobile-tools-drawer-panel absolute inset-y-0 right-0 flex w-[min(21rem,calc(100vw-1rem))] flex-col border-l border-[#D9CFC1] bg-[#FAF8F5] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#EAE3D9] px-4 py-4">
          <div>
            <p className="text-[11px] font-medium text-[#8B7B6B]">元智大學模擬排課系統</p>
            <h2 className="mt-0.5 text-lg font-bold text-[#3A352F]">功能選單</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 text-[#7A7268] transition-colors hover:bg-[#EAE3D9]/60 hover:text-[#3A352F]"
            aria-label="關閉功能選單"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
          <button
            type="button"
            onClick={onToggleConflict}
            className={`w-full rounded-2xl border p-3 text-left transition-colors ${
              allowConflict
                ? 'border-[#BFA875] bg-[#EAE1C8] text-[#5C481A]'
                : 'border-[#EAE3D9] bg-white text-[#5C5346] hover:border-[#BCA88F] hover:bg-[#F9F7F1]'
            }`}
          >
            <span className="flex items-center gap-3">
              <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${allowConflict ? 'bg-white/70' : 'bg-[#F2ECE4] text-[#8B7B6B]'}`}>
                {allowConflict ? <Zap size={19} /> : <ZapOff size={19} />}
              </span>
              <span>
                <span className="block text-sm font-bold">允許衝堂</span>
                <span className="mt-0.5 block text-[11px] leading-relaxed opacity-80">
                  {allowConflict ? '已開啟：可將衝堂課程加入課表。' : '目前關閉：加選時會自動阻擋衝堂。'}
                </span>
              </span>
            </span>
          </button>

          <MenuAction
            icon={QrCode}
            title="分享課表 QR Code"
            description="產生跨裝置同步用的 QR Code 與分享連結。"
            onClick={() => openAndCloseDrawer(onOpenQRCode)}
          />

          <MenuAction
            icon={isOnline ? Database : WifiOff}
            title="資料更新"
            description={isOnline ? '查看最新課程資料與最近異動。' : '目前離線，查看已快取的課程資料更新。'}
            onClick={() => openAndCloseDrawer(onOpenDataStatus)}
          />

          <MenuAction
            icon={hasConflicts ? AlertTriangle : ArrowUpDown}
            title="匯入／匯出課表"
            description={hasConflicts ? '課表有衝堂，匯出功能目前已鎖定。' : '備份、還原或匯出 PNG、PDF、行事曆。'}
            className={hasConflicts ? 'border-[#E8C4C4] bg-[#FDF7F7]' : ''}
            badge={hasConflicts ? <span className="h-2 w-2 rounded-full bg-[#9C5A5A]" aria-label="有衝堂警示" /> : null}
            onClick={() => openAndCloseDrawer(onOpenImportExport)}
          />
        </div>

        {hasCourses && (
          <div className="border-t border-[#EAE3D9] p-4">
            <button
              type="button"
              onClick={() => openAndCloseDrawer(onClear)}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#E8C4C4] bg-[#FDF7F7] px-4 py-3 text-sm font-bold text-[#9C5A5A] transition-colors hover:bg-[#F9E9E9]"
            >
              <Trash2 size={16} />
              清空目前課表
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
