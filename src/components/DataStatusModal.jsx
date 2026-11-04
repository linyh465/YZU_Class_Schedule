import { AlertTriangle, Database, Minus, Pencil, Plus, RefreshCw, WifiOff, X } from 'lucide-react';

function formatDate(value) {
  if (!value) return '尚未提供';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-TW', {
    dateStyle: 'medium',
    timeStyle: 'short',
    hour12: false,
  }).format(date);
}

function formatCourseCode(course) {
  if (course?.code) return `${course.code}-${course.classCode || 'A'}`;
  return String(course?.id || '未提供').replace(/_([^_]+)$/, '-$1');
}

const changeType = {
  added: { label: '新增', icon: Plus, className: 'text-[#557760] bg-[#E7F1E9] border-[#C8DEC9]' },
  removed: { label: '停開／移除', icon: Minus, className: 'text-[#9C5A5A] bg-[#F9E9E9] border-[#E8C4C4]' },
  updated: { label: '異動', icon: Pencil, className: 'text-[#8A651C] bg-[#F8F0D8] border-[#E5D4A6]' },
};

export default function DataStatusModal({
  metadata,
  changes,
  isOnline,
  currentAppVersion,
  latestAppDeployment,
  isCheckingAppVersion,
  appVersionCheckError,
  isAppUpdateAvailable,
  onCheckAppVersion,
  onApplyAppUpdate,
  onClose,
}) {
  const statistics = metadata?.statistics || {};
  const statCards = [
    ['學期', metadata ? `${metadata.academicYear}-${metadata.semester}` : '載入中'],
    ['課程', statistics.courseCount ?? '—'],
    ['系所', statistics.departmentCount ?? '—'],
    ['課綱', statistics.syllabusCount ?? '—'],
  ];
  if (statistics.selectionMessageCount !== undefined) {
    statCards.push(['選課訊息', statistics.selectionMessageCount]);
  }
  const summary = changes?.summary || {};
  const changeRecords = Array.isArray(changes?.changes) ? changes.changes : [];
  const hasComparison = Boolean(changes?.comparedTo);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-[#3A352F]/40 backdrop-blur-sm" onClick={onClose} />
      <section className="relative z-10 w-full max-w-3xl max-h-[min(760px,calc(100vh-2rem))] overflow-y-auto rounded-2xl border border-[#D9CFC1] bg-[#FDFBF7] p-5 shadow-2xl text-[#3A352F]">
        <button onClick={onClose} className="absolute right-4 top-4 p-1 text-[#A89F91] hover:text-[#3A352F]" aria-label="關閉資料更新">
          <X size={20} />
        </button>

        <div className="mb-5 pr-8">
          <div className="flex items-center gap-2 text-[#8B7B6B]">
            <Database size={21} />
            <h2 className="text-lg font-bold">課程資料更新中心</h2>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[#7A7268]">資料僅供模擬排課，實際開課資訊請以校方公告與選課系統為準。</p>
        </div>

        {!isOnline && (
          <div className="mb-4 flex gap-2 rounded-xl border border-[#E5D4A6] bg-[#F8F0D8] p-3 text-xs text-[#72571D]">
            <WifiOff size={16} className="shrink-0" />
            <span>目前離線：可使用已快取的資料，但無法取得下一次更新。</span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          {statCards.map(([label, value]) => (
            <div key={label} className="rounded-xl border border-[#EAE3D9] bg-white p-3">
              <div className="text-[#A89F91]">{label}</div>
              <div className="mt-1 font-bold text-[#5C5346]">{value}</div>
            </div>
          ))}
        </div>

        <div className="mt-4 rounded-xl border border-[#EAE3D9] bg-white p-3 text-xs">
          <div className="flex items-center justify-between gap-4">
            <span className="text-[#7A7268]">資料產製時間</span>
            <strong className="text-right text-[#5C5346]">{formatDate(metadata?.generatedAt)}</strong>
          </div>
          <div className="mt-2 flex items-center justify-between gap-4">
            <span className="text-[#7A7268]">未排定時間課程</span>
            <strong className="text-[#8A651C]">{statistics.unscheduledCourseCount ?? '—'} 門</strong>
          </div>
          {metadata?.dataVersion && <div className="mt-2 break-all text-[10px] text-[#A89F91]">資料版本：{metadata.dataVersion}</div>}
          {statistics.syllabusContentIncompleteCount > 0 && (
            <p className="mt-3 border-t border-[#EAE3D9] pt-3 leading-relaxed text-[#8A651C]">
              已取得課綱中有 {statistics.syllabusContentIncompleteCount} 門的官方每週進度尚未填寫，請以官方後續更新為準。
            </p>
          )}
        </div>

        <div className={`mt-4 rounded-xl border p-3 text-xs ${
          isAppUpdateAvailable
            ? 'border-[#E6C687] bg-[#FDF3D7]'
            : 'border-[#EAE3D9] bg-white'
        }`}>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 font-bold text-[#5C5346]">
              <RefreshCw size={15} className={isCheckingAppVersion ? 'animate-spin text-[#8A651C]' : 'text-[#8B7B6B]'} />
              系統更新
            </div>
            <button
              type="button"
              onClick={onCheckAppVersion}
              disabled={isCheckingAppVersion || !isOnline}
              className="min-h-10 rounded-lg border border-[#BCA88F] bg-white px-4 py-2 text-sm font-bold text-[#5C5346] shadow-sm transition-all hover:bg-[#F9F7F1] hover:shadow disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isCheckingAppVersion ? '檢查中…' : '檢查更新'}
            </button>
          </div>
          <div className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
            <span className="text-[#7A7268]">目前版本</span>
            <strong className="text-right text-[#5C5346]">{currentAppVersion || '開發版'}</strong>
            <span className="text-[#7A7268]">最新版本</span>
            <strong className="text-right text-[#5C5346]">{latestAppDeployment?.version || (isCheckingAppVersion ? '檢查中…' : '尚未取得')}</strong>
            <span className="text-[#7A7268]">最新更新時間</span>
            <strong className="text-right text-[#5C5346]">{formatDate(latestAppDeployment?.publishedAt)}</strong>
          </div>
          {appVersionCheckError && (
            <p className="mt-2 text-[11px] text-[#9C5A5A]">{appVersionCheckError}</p>
          )}
          {isAppUpdateAvailable && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#E6C687] pt-3">
              <span className="font-medium text-[#72571D]">已偵測到新版本，可安全重新載入。</span>
              <button
                type="button"
                onClick={onApplyAppUpdate}
                className="rounded-md bg-[#8A651C] px-2.5 py-1.5 text-[11px] font-bold text-white transition-colors hover:bg-[#72571D]"
              >
                立即更新
              </button>
            </div>
          )}
        </div>

        <div className="mt-5">
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold">
            <AlertTriangle size={16} className="text-[#8A651C]" />
            最近一次比對{hasComparison ? `（共 ${changes?.totalChangeRecords ?? changeRecords.length} 門）` : ''}
          </h3>
          {hasComparison ? (
            <>
              <div className="mb-3 grid grid-cols-3 gap-2 text-xs">
                <div className="rounded-lg bg-[#E7F1E9] p-2 text-center text-[#557760]">新增 {summary.added || 0}</div>
                <div className="rounded-lg bg-[#F8F0D8] p-2 text-center text-[#8A651C]">異動 {summary.updated || 0}</div>
                <div className="rounded-lg bg-[#F9E9E9] p-2 text-center text-[#9C5A5A]">停開／移除 {summary.removed || 0}</div>
              </div>
              {changeRecords.length > 0 ? (
                <div className="space-y-2">
                  {changeRecords.map((change, index) => {
                    const style = changeType[change.type] || changeType.updated;
                    const Icon = style.icon;
                    const details = Array.isArray(change.details) ? change.details : [];
                    return (
                      <div key={`${change.course?.id || 'course'}-${index}`} className="flex items-start gap-2 rounded-lg border border-[#EAE3D9] bg-white p-3 text-xs">
                        <span className={`mt-0.5 rounded p-1 ${style.className}`}><Icon size={12} /></span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                            <div className="font-bold text-[#5C5346]">{change.course?.name || change.course?.id || '未命名課程'}</div>
                            <div className="font-mono text-[11px] font-bold text-[#8B7B6B]">課程代碼：{formatCourseCode(change.course)}</div>
                          </div>
                          <div className="mt-1 text-[#7A7268]">系所：{change.course?.department || '未提供'}</div>
                          {details.length > 0 ? (
                            <div className="mt-2 space-y-1.5">
                              {details.map((detail, detailIndex) => (
                                <div key={`${detail.field}-${detailIndex}`} className="rounded-md border border-[#EEE7DE] bg-[#FAF8F5] p-2">
                                  <div className="mb-1 font-bold text-[#8A651C]">異動項目：{detail.field}</div>
                                  <div className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-2 gap-y-1 leading-relaxed">
                                    <span className="text-[#9C5A5A]">原：</span>
                                    <span className="break-words text-[#7A7268] line-through decoration-[#CFAAAA]">{detail.before}</span>
                                    <span className="text-[#557760]">新：</span>
                                    <span className="break-words font-medium text-[#4E6655]">{detail.after}</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="mt-1 font-medium text-[#7A7268]">
                              異動項目：{change.type === 'added' ? '新增課程' : change.type === 'removed' ? '停開／移除課程' : change.fields?.join('、') || style.label}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : <p className="text-xs text-[#7A7268]">此次更新沒有偵測到課程異動。</p>}
            </>
          ) : (
            <p className="rounded-xl border border-dashed border-[#D9CFC1] bg-[#FAF8F5] p-3 text-xs leading-relaxed text-[#7A7268]">目前沒有前一版資料可比對。下次以爬蟲更新同學期資料後，系統會自動列出新增、移除及時間／教師／教室等異動。</p>
          )}
        </div>
      </section>
    </div>
  );
}
