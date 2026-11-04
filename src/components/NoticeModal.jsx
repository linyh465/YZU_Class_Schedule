import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Calendar, ExternalLink, BookOpen, UserCheck, X, ArrowRight } from 'lucide-react';
import IconLogo from './IconLogo';
import { formatRegistrationDate, getRegistrationInfo, registrationEventStatus } from '../lib/registrationInfo';

const TABS = [
  { id: 'schedule', label: '選課時程', icon: Calendar },
  { id: 'priority', label: '優選資格', icon: UserCheck },
  { id: 'rules', label: '規則與公告', icon: BookOpen },
];

function SourceLink({ source, children }) {
  return (
    <a href={source.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-[#D9CFC1] bg-white px-3 py-2 text-xs font-bold text-[#6E5F4E] transition-colors hover:bg-[#F2ECE4]">
      {children || source.title}<ExternalLink size={12} className="shrink-0" />
    </a>
  );
}

function ScheduleSection({ info }) {
  const events = [...info.events].sort((a, b) => `${a.startDate}${a.startTime || ''}`.localeCompare(`${b.startDate}${b.startTime || ''}`));
  return (
    <section aria-label="選課時程" className="space-y-3">
      <p className="text-xs leading-relaxed text-[#7A7268]">時間皆為臺灣時間（Asia/Taipei）。各階段選課與兩階段抽籤是不同作業，請分別完成。</p>
      <SourceLink source={info.sources.timetable} />
      <ol className="space-y-2">
        {events.map((event) => {
          const status = registrationEventStatus(event);
          return (
            <li key={event.id} className={`rounded-xl border p-3 sm:p-4 ${status === 'ended' ? 'border-[#EAE3D9] bg-[#F6F3EF]' : status === 'active' ? 'border-[#95A895] bg-[#EEF4EE]' : 'border-[#EAE3D9] bg-white'}`}>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold">{event.title}</h3>
                <span className={`rounded-full px-2 py-0.5 text-[10px] ${status === 'active' ? 'bg-[#DDE3DD] text-[#2F3D2F]' : 'bg-[#F2ECE4] text-[#7A7268]'}`}>
                  {{ ended: '已過', active: '進行中', upcoming: '未開始' }[status]}
                </span>
              </div>
              <p className="mt-1.5 text-xs font-bold text-[#6E5F4E]">
                <time dateTime={event.startDate}>{formatRegistrationDate(event.startDate)}{event.startTime ? ` ${event.startTime}` : ''}</time>
                {event.endDate && <> ～ <time dateTime={event.endDate}>{formatRegistrationDate(event.endDate)}{event.endTime ? ` ${event.endTime}` : ''}</time></>}
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-[#7A7268]">{event.audience}</p>
              <a href={info.sources[event.source].url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-[11px] text-[#8B7B6B] underline underline-offset-2">官方來源<ExternalLink size={10} /></a>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function PrioritySection({ info }) {
  return (
    <section aria-label="優選資格" className="space-y-4">
      <div className="rounded-2xl border border-[#BFA875]/60 bg-[#F8F0DA] p-4">
        <h3 className="text-sm font-bold">115-2 優選資格如何取得？</h3>
        <p className="mt-2 text-xs leading-relaxed text-[#5C5346]">以下兩期的<strong>所有課程</strong>學習問卷，皆須完成填答：</p>
        <ul className="mt-2 list-inside list-disc space-y-1 text-sm font-bold">
          {info.priority.requirements.map((requirement) => <li key={requirement}>{requirement}</li>)}
        </ul>
        <p className="mt-3 text-xs leading-relaxed text-[#7A7268]">資格以學校名單及個人 Portal 為準；本工具不判定或記錄個人優選資格。</p>
      </div>
      <div className="rounded-2xl border border-[#EAE3D9] bg-white p-4">
        <h3 className="text-sm font-bold">查詢與疑義處理</h3>
        <p className="mt-2 text-xs leading-6">{info.priority.queryPath}</p>
        <p className="mt-2 text-xs leading-relaxed">如有疑義，請於 <strong>{formatRegistrationDate(info.priority.deadline)} 前</strong>聯繫，逾期不受理。</p>
        <p className="mt-2 text-xs leading-relaxed text-[#7A7268]">{info.priority.contact}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <SourceLink source={info.sources.priority} />
          <SourceLink source={info.sources.priorityList} />
        </div>
      </div>
      <div className="rounded-2xl border border-[#EAE3D9] bg-white p-4">
        <h3 className="text-sm font-bold">優選資格用於哪個抽籤階段？</h3>
        <p className="mt-2 text-xs leading-relaxed text-[#7A7268]">第一階段抽籤為 115/11/27 12:00 ～ 115/11/30 12:00，僅具優先資格且符合科目資格者參加。第一階段未抽中者仍可參加全校第二階段抽籤（115/12/07 12:00 ～ 115/12/10 12:00）。</p>
        <p className="mt-2 text-xs leading-relaxed text-[#9C5A5A]">請自行進入 Portal「預選電腦抽籤」點選；未參與視同放棄。優選資格與大四、研究所首日優先選課的開放條件，請分別依公告確認。</p>
        <div className="mt-3"><SourceLink source={info.sources.lottery} /></div>
      </div>
    </section>
  );
}

function RulesSection({ info }) {
  return (
    <section aria-label="規則與公告" className="space-y-3">
      <div className="flex flex-wrap gap-2"><SourceLink source={info.sources.rules} /><SourceLink source={info.sources.lottery} /></div>
      {info.rules.map((rule) => (
        <article key={rule.title} className="rounded-xl border border-[#EAE3D9] bg-white p-4">
          <h3 className="text-sm font-bold">{rule.title}</h3>
          <p className="mt-2 text-xs leading-relaxed text-[#7A7268]">{rule.text}</p>
        </article>
      ))}
      <p className="text-xs leading-relaxed text-[#7A7268]">上述為閱讀摘要；個別課程、特殊身分及例外條件，請詳閱官方原文與開課單位最新公告。</p>
    </section>
  );
}

export default function NoticeModal({ isOpen, onClose, term, doNotShowAgain = false, onDoNotShowAgainChange }) {
  const [section, setSection] = useState('schedule');
  const dialogRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const info = getRegistrationInfo(term);
  const termLabel = `${term?.academicYear || '115'}-${term?.semester || '2'}`;

  useEffect(() => {
    if (!isOpen) return undefined;
    const previouslyFocused = document.activeElement;
    dialogRef.current?.querySelector('button')?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') closeRef.current();
      if (event.key !== 'Tab') return;
      const controls = [...(dialogRef.current?.querySelectorAll('button, a[href], input') || [])].filter((control) => !control.disabled && control.offsetParent !== null);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => { window.removeEventListener('keydown', handleKeyDown); previouslyFocused?.focus?.(); };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-5">
      <div className="absolute inset-0 bg-[#2A2520]/70 backdrop-blur-sm" onClick={onClose} />
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="notice-modal-title" className="relative flex max-h-[94dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-[#D9CFC1] bg-[#FAF8F5] font-serif text-[#3A352F] shadow-2xl">
        <div className="shrink-0 border-b border-[#EAE3D9] p-4 sm:px-6 sm:pt-5">
          <div className="flex items-center gap-3">
            <span className="rounded-2xl bg-[#8B7B6B] p-2.5 text-white"><IconLogo className="h-6 w-6" /></span>
            <div className="min-w-0 flex-1">
              <h2 id="notice-modal-title" className="text-base font-bold sm:text-xl">選課資訊與注意事項 <span className="whitespace-nowrap text-sm text-[#8B7B6B]">{termLabel}</span></h2>
              <p className="mt-1 text-[11px] text-[#7A7268]">{info ? `官方資料核對：${formatRegistrationDate(info.checkedAt)}` : '歷史學期・請依該學期官方公告確認'}</p>
            </div>
            <button type="button" onClick={onClose} aria-label="關閉公告" className="rounded-full p-2 text-[#7A7268] hover:bg-[#EAE3D9]"><X size={20} /></button>
          </div>
          {info && <nav aria-label="選課資訊分類" className="mt-4 flex gap-1 rounded-xl bg-[#EDE7DE] p-1">
            {TABS.map(({ id, label, icon: Icon }) => <button type="button" key={id} onClick={() => setSection(id)} aria-pressed={section === id} className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-bold transition-colors sm:text-sm ${section === id ? 'bg-white text-[#5C5346] shadow-sm' : 'text-[#7A7268] hover:bg-white/50'}`}><Icon size={15} className="shrink-0" />{label}</button>)}
          </nav>}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {info ? <>
            {section === 'schedule' && <ScheduleSection info={info} />}
            {section === 'priority' && <PrioritySection info={info} />}
            {section === 'rules' && <RulesSection info={info} />}
          </> : <div className="rounded-2xl border border-[#EAE3D9] bg-white p-4">
            <h3 className="text-sm font-bold">正在檢視 {termLabel} 歷史課程</h3>
            <p className="mt-2 text-xs leading-relaxed text-[#7A7268]">請依該學期公告查詢時程與資格。如需本次 115-2 的時程、優選資格及規則，請先在網頁上方切換至 115-2。</p>
            <div className="mt-3"><SourceLink source={{ title: '教務處選課時間表', url: 'https://www.yzu.edu.tw/admin/aa/index.php/tw/2016-01-14-06-58-46/2016-03-08-03-41-34/2016-03-08-03-50-32' }} /></div>
          </div>}

          <div className="mt-4 flex items-start gap-2 rounded-xl bg-[#F2ECE4] p-3 text-[11px] leading-relaxed text-[#7A7268]">
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[#9C5A5A]" />
            <p>本工具僅供模擬規劃，<strong>無真實選課功能</strong>。課表儲存在本機瀏覽器，不收集 Portal 帳密。課程、資格與修課結果以元智最新公告及 Portal 選課清單為準；本系統不承擔選課結果責任。</p>
          </div>
          <a href="https://portalx.yzu.edu.tw/" target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-[#8B7B6B]">開啟元智 Portal<ExternalLink size={12} /></a>
        </div>

        <div className="shrink-0 space-y-3 border-t border-[#EAE3D9] bg-[#FAF8F5] p-4 sm:px-6">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-[#7A7268]"><input type="checkbox" checked={doNotShowAgain} onChange={(event) => onDoNotShowAgainChange?.(event.target.checked)} className="h-4 w-4 accent-[#8B7B6B]" />下次進入時不再自動顯示（仍可從上方「選課資訊」開啟）</label>
          <button type="button" onClick={onClose} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#8B7B6B] px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-[#736354]">我已瞭解，開始排課<ArrowRight size={16} /></button>
        </div>
      </div>
    </div>
  );
}
