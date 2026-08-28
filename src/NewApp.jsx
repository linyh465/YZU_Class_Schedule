import { useState, useEffect, useMemo } from 'react';
import { Search, FileText, AlertCircle, Trash2, Printer, Calendar } from 'lucide-react';
import toast, { Toaster } from 'react-hot-toast';

const STORAGE_KEY = 'yzu_new_schedule';
const DAYS = ['一', '二', '三', '四', '五', '六'];
const PERIODS = Array.from({ length: 14 }, (_, i) => i + 1);
const PERIOD_TIMES = {
  1: '08:10', 2: '09:00', 3: '10:10', 4: '11:00',
  5: '12:10', 6: '13:10', 7: '14:10', 8: '15:10',
  9: '16:10', 10: '17:10', 11: '18:30', 12: '19:20',
  13: '20:10', 14: '21:00'
};

const COLORS = [
  'bg-blue-100 border-blue-300 text-blue-900',
  'bg-amber-100 border-amber-300 text-amber-900',
  'bg-emerald-100 border-emerald-300 text-emerald-900',
  'bg-purple-100 border-purple-300 text-purple-900',
  'bg-rose-100 border-rose-300 text-rose-900',
  'bg-teal-100 border-teal-300 text-teal-900',
  'bg-orange-100 border-orange-300 text-orange-900',
  'bg-indigo-100 border-indigo-300 text-indigo-900',
];

const TYPE_WORDS = [
  [/general\s+education/gi, '通識'],
  [/physical\s+education/gi, '體育'],
  [/service\s+learning/gi, '服務學習'],
  [/military\s+(training|education)/gi, '軍訓'],
  [/required\s+(course|subject)s?/gi, '必修'],
  [/elective\s+(course|subject)s?/gi, '選修'],
  [/\bcompulsory\b/gi, '必修'],
  [/\brequired\b/gi, '必修'],
  [/\belective\b/gi, '選修'],
  [/\bcourses?\b/gi, ''],
];

function typeLabel(value) {
  const text = String(value ?? '').trim();
  if (!text) return '課程';
  return TYPE_WORDS.reduce((r, [p, zh]) => r.replace(p, zh), text).replace(/\s+/g, ' ').trim() || '課程';
}

function getCourseName(course) {
  const cname = String(course.cos_cname || course.cos_name || course.cos_id);
  return cname.replace(/^[^,]+,[^,]+,[^ ]+\s*/, '').trim() || course.cos_id;
}

function getSyllabusLink(cosId, cosClass) {
  const c = cosClass === 'AB' ? 'A' : cosClass;
  return `https://portalfun.yzu.edu.tw/cosSelect/Cos_Plan.aspx?y=115&s=1&id=${cosId}&c=${c}`;
}

function formatTimeSlots(times) {
  if (!times || !times.length) return '時間未定';
  const validTimes = times.filter(t => t.schd_time !== '時間未定');
  if (!validTimes.length) return '時間未定';
  const groups = {};
  validTimes.forEach(t => {
    const code = String(t.schd_time);
    const day = code.slice(0, 1);
    const period = Number(code.slice(1));
    if (!groups[day]) groups[day] = [];
    groups[day].push(period);
  });
  return Object.entries(groups)
    .map(([d, ps]) => `週${DAYS[Number(d) - 1]}(${ps.sort((a,b) => a-b).join(',')})`)
    .join(' ');
}

function slotKey(time) {
  const code = String(time.schd_time || '');
  return `${code.slice(0, 1)}-${Number(code.slice(1))}`;
}

const toastStyle = { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } };

export default function NewApp() {
  const [allCourses, setAllCourses] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [selectedDept, setSelectedDept] = useState('ALL');
  const [selectedGrade, setSelectedGrade] = useState('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [mobileTab, setMobileTab] = useState('courses');
  const [mySchedule, setMySchedule] = useState(() => {
    try { const s = localStorage.getItem(STORAGE_KEY); return s ? JSON.parse(s) : []; }
    catch { return []; }
  });

  useEffect(() => { localStorage.setItem(STORAGE_KEY, JSON.stringify(mySchedule)); }, [mySchedule]);

  useEffect(() => {
    const base = import.meta.env.BASE_URL || '/YZU_Class_Schedule/new/';
    fetch(`${base}data/courses_115_1.json`)
      .then(r => r.json())
      .then(data => {
        setAllCourses(data);
        const deptMap = new Map();
        data.forEach(c => { if (c.dept_name_s && !deptMap.has(c.dept_no)) deptMap.set(c.dept_no, c.dept_name_s); });
        setDepartments(Array.from(deptMap.entries()).map(([no, name]) => ({ dept_no: no, dept_name_s: name })).sort((a, b) => a.dept_no.localeCompare(b.dept_no)));
        setLoading(false);
      })
      .catch(err => { console.error('Failed to load:', err); setLoading(false); });
  }, []);

  const filteredCourses = useMemo(() => allCourses.filter(c => {
    if (selectedDept !== 'ALL' && c.dept_no !== selectedDept) return false;
    if (selectedGrade !== 'ALL' && c.degree !== selectedGrade) return false;
    if (search) {
      const q = search.toLowerCase();
      if (!getCourseName(c).toLowerCase().includes(q) && !(c.teacher_name||'').toLowerCase().includes(q) && !(c.cos_id||'').toLowerCase().includes(q)) return false;
    }
    return true;
  }), [allCourses, selectedDept, selectedGrade, search]);

  const courseKey = (c) => `${c.cos_id}-${c.cos_class}`;

  const selectedSlots = useMemo(() => {
    const map = new Map();
    mySchedule.forEach(c => (c.times || []).forEach(t => {
      if (t.schd_time === '時間未定') return;
      const key = slotKey(t);
      map.set(key, [...(map.get(key) || []), c]);
    }));
    return map;
  }, [mySchedule]);

  const getConflicts = (course) => (course.times || []).flatMap(t => {
    if (t.schd_time === '時間未定') return [];
    return (selectedSlots.get(slotKey(t)) || []).filter(ex => courseKey(ex) !== courseKey(course)).map(ex => ({ time: t, course: ex }));
  });

  const addCourse = (course) => {
    if (mySchedule.find(c => courseKey(c) === courseKey(course))) { toast.error('此課程已在課表中', toastStyle); return; }
    const conflicts = getConflicts(course);
    if (conflicts.length) { toast.error(`與【${getCourseName(conflicts[0].course)}】衝堂`, toastStyle); return; }
    setMySchedule(prev => [...prev, { ...course, _color: COLORS[prev.length % COLORS.length] }]);
    toast.success(`已加入【${getCourseName(course)}】`, toastStyle);
  };

  const removeCourse = (key) => setMySchedule(prev => prev.filter(c => courseKey(c) !== key));

  const clearSchedule = () => { if (window.confirm('確定清空課表？')) { setMySchedule([]); toast.success('課表已清空', toastStyle); } };

  const totalCredits = mySchedule.reduce((s, c) => s + Number(c.credit || 0), 0);
  const hasSaturday = [...selectedSlots.keys()].some(k => k.startsWith('6-'));
  const displayDays = hasSaturday ? DAYS : DAYS.slice(0, 5);

  return (
    <>
      <Toaster position="top-center" toastOptions={{ duration: 2000 }} />
      <div className="bg-[#FAF8F5] text-[#3A352F] h-screen flex flex-col overflow-hidden tracking-wide">
        <header className="bg-white border-b border-[#EAE3D9] px-4 py-2.5 flex items-center justify-between shrink-0 shadow-sm">
          <div className="flex items-center gap-2">
            <Calendar className="text-[#8B7B6B]" size={20} />
            <h1 className="font-bold text-lg text-[#3A352F]">元智全校課表</h1>
            <span className="text-xs bg-[#F2ECE4] text-[#5C5346] px-2 py-0.5 rounded border border-[#EAE3D9]">115-1</span>
          </div>
          <div className="flex items-center gap-2 text-sm text-[#7A7268]">
            <span>{mySchedule.length}門・{totalCredits}學分</span>
          </div>
        </header>

        <div className="lg:hidden flex border-b border-[#EAE3D9] bg-white shrink-0">
          <button className={`flex-1 py-2.5 text-center text-sm font-bold transition-colors ${mobileTab === 'courses' ? 'text-[#8B7B6B] border-b-2 border-[#8B7B6B] bg-[#F9F7F1]' : 'text-[#A89F91]'}`} onClick={() => setMobileTab('courses')}>課程查詢</button>
          <button className={`flex-1 py-2.5 text-center text-sm font-bold transition-colors ${mobileTab === 'timetable' ? 'text-[#8B7B6B] border-b-2 border-[#8B7B6B] bg-[#F9F7F1]' : 'text-[#A89F91]'}`} onClick={() => setMobileTab('timetable')}>我的課表</button>
        </div>

        <main className="flex-1 flex flex-col lg:flex-row overflow-hidden">
          <div className={`${mobileTab === 'courses' ? 'flex' : 'hidden'} lg:flex w-full lg:w-[360px] flex-col shrink-0 border-r border-[#EAE3D9] h-full bg-[#FDFBF7]`}>
            <div className="p-3 border-b border-[#EAE3D9] bg-[#F9F7F1] flex flex-col gap-2 shrink-0">
              <div className="grid grid-cols-2 gap-2">
                <select value={selectedDept} onChange={e => setSelectedDept(e.target.value)} className="text-sm border border-[#EAE3D9] rounded bg-white text-[#5C5346] p-1.5 focus:ring-2 focus:ring-[#8B7B6B]/30 focus:border-[#8B7B6B] focus:outline-none">
                  <option value="ALL">全部單位</option>
                  {departments.map(d => <option key={d.dept_no} value={d.dept_no}>{d.dept_name_s}</option>)}
                </select>
                <select value={selectedGrade} onChange={e => setSelectedGrade(e.target.value)} className="text-sm border border-[#EAE3D9] rounded bg-white text-[#5C5346] p-1.5 focus:ring-2 focus:ring-[#8B7B6B]/30 focus:border-[#8B7B6B] focus:outline-none">
                  <option value="ALL">全部年級</option>
                  <option value="1">一年級</option>
                  <option value="2">二年級</option>
                  <option value="3">三年級</option>
                  <option value="4">四年級</option>
                </select>
              </div>
              <div className="relative">
                <Search size={16} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#A89F91]" />
                <input type="text" placeholder="搜尋課名、課號或教師..." value={search} onChange={e => setSearch(e.target.value)} className="w-full pl-8 pr-2.5 py-1.5 text-sm border border-[#EAE3D9] bg-white rounded focus:ring-2 focus:ring-[#8B7B6B]/30 focus:border-[#8B7B6B] focus:outline-none placeholder-[#C4BCB3]" />
              </div>
              <div className="text-xs text-[#A89F91]">共 {filteredCourses.length} 門課程</div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {loading ? <div className="text-center text-[#A89F91] py-12">載入課程資料中...</div> :
               filteredCourses.length === 0 ? <div className="text-center text-[#A89F91] py-12">此條件下無課程資料</div> :
               filteredCourses.map(course => {
                const key = courseKey(course);
                const isSelected = mySchedule.some(c => courseKey(c) === key);
                const conflicts = isSelected ? [] : getConflicts(course);
                const hasConflict = conflicts.length > 0;
                return (
                  <div key={key} className={`p-2.5 border rounded bg-white transition-all duration-200 ${isSelected ? 'opacity-50 border-[#EAE3D9]' : hasConflict ? 'opacity-60 border-[#D4A3A3] bg-[#FDF5F5]' : 'hover:border-[#8B7B6B] hover:shadow-sm border-[#EAE3D9]'}`}>
                    <div className="flex justify-between items-start gap-2">
                      <div className="flex-1 min-w-0">
                        <div className="font-bold text-sm text-[#3A352F] flex items-center gap-1.5 mb-1">
                          <span className="truncate">{getCourseName(course)}</span>
                          <a href={getSyllabusLink(course.cos_id, course.cos_class)} target="_blank" rel="noreferrer" className="text-[#8B7B6B] hover:text-[#5C5346] shrink-0" title="查看課綱" onClick={e => e.stopPropagation()}><FileText size={13} /></a>
                        </div>
                        <div className="flex flex-wrap gap-1 text-xs mb-1">
                          <span className="bg-[#F9F7F1] px-1.5 py-0.5 rounded border border-[#EAE3D9] text-[#5C5346]">{course.cos_id}-{course.cos_class}</span>
                          <span className="bg-[#F9F7F1] px-1.5 py-0.5 rounded border border-[#EAE3D9] text-[#5C5346]">{typeLabel(course.cos_type_name)}</span>
                          <span className="bg-[#F9F7F1] px-1.5 py-0.5 rounded border border-[#EAE3D9] text-[#5C5346]">{course.credit || 0}學分</span>
                        </div>
                        <div className="text-xs text-[#7A7268]">👤 {course.teacher_name || '教師未定'}</div>
                        <div className="text-xs text-[#5C5346] mt-0.5">🕒 {formatTimeSlots(course.times)}</div>
                        {course.times?.length > 0 && course.times[0].room_id !== '地點未定' && (
                          <div className="text-xs text-[#7A7268] mt-0.5">📍 {[...new Set(course.times.map(t => t.room_id).filter(r => r && r !== '地點未定'))].join('、') || '地點未定'}</div>
                        )}
                        {hasConflict && <div className="mt-1 text-xs font-medium text-[#9C5A5A] bg-[#FDF5F5] border border-[#D4A3A3] rounded px-1.5 py-0.5 inline-flex items-center gap-1"><AlertCircle size={11} /> 衝堂</div>}
                      </div>
                      <button disabled={isSelected} onClick={() => addCourse(course)} className={`shrink-0 text-xs px-3 py-1.5 rounded transition-colors ${isSelected ? 'bg-[#EAE3D9] text-[#A89F91] cursor-not-allowed' : hasConflict ? 'bg-[#9C5A5A] hover:bg-[#834747] text-white' : 'bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white'}`}>
                        {isSelected ? '已加' : hasConflict ? '衝堂' : '加選'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className={`${mobileTab === 'timetable' ? 'flex' : 'hidden'} lg:flex flex-1 flex-col overflow-hidden`}>
            <div className="p-3 border-b border-[#EAE3D9] bg-white flex items-center justify-between shrink-0">
              <div><h2 className="font-bold text-base">我的課表</h2><span className="text-xs text-[#7A7268]">{mySchedule.length}門・{totalCredits}學分</span></div>
              <div className="flex gap-2">
                <button onClick={() => window.print()} className="text-xs px-3 py-1.5 border border-[#EAE3D9] rounded hover:bg-[#F9F7F1] flex items-center gap-1 text-[#5C5346]"><Printer size={13} /> 列印</button>
                {mySchedule.length > 0 && <button onClick={clearSchedule} className="text-xs px-3 py-1.5 border border-[#D4A3A3] rounded hover:bg-[#FDF5F5] flex items-center gap-1 text-[#9C5A5A]"><Trash2 size={13} /> 清空</button>}
              </div>
            </div>

            <div className="flex-1 overflow-auto p-3">
              <div className="min-w-[600px]">
                <table className="w-full border-collapse text-xs">
                  <thead><tr>
                    <th className="w-14 p-1.5 border border-[#EAE3D9] bg-[#F9F7F1] text-[#5C5346] font-medium">節次</th>
                    {displayDays.map((d, i) => <th key={i} className="p-1.5 border border-[#EAE3D9] bg-[#F9F7F1] text-[#5C5346] font-medium">週{d}</th>)}
                  </tr></thead>
                  <tbody>{PERIODS.map(period => (
                    <tr key={period}>
                      <td className="p-1 border border-[#EAE3D9] bg-[#FDFBF7] text-center text-[#7A7268]"><div className="font-bold">{period}</div><div className="text-[10px] text-[#A89F91]">{PERIOD_TIMES[period]}</div></td>
                      {displayDays.map((_, dayIdx) => {
                        const day = dayIdx + 1, key = `${day}-${period}`, courses = selectedSlots.get(key) || [];
                        return <td key={dayIdx} className={`border border-[#EAE3D9] p-0.5 align-top ${courses.length > 1 ? 'bg-red-50' : ''}`}>
                          {courses.map(c => <button key={courseKey(c)} onClick={() => removeCourse(courseKey(c))} className={`w-full p-1 rounded text-left ${c._color || 'bg-blue-100 border-blue-300 text-blue-900'} border mb-0.5 hover:opacity-80`} title="點擊移除">
                            <div className="font-bold text-[10px] leading-tight truncate">{getCourseName(c)}</div>
                            <div className="text-[9px] opacity-75 truncate">{c.times?.find(t => slotKey(t) === key)?.room_id || ''}</div>
                          </button>)}
                        </td>;
                      })}
                    </tr>
                  ))}</tbody>
                </table>
              </div>

              {mySchedule.filter(c => !c.times?.length || c.times.every(t => t.schd_time === '時間未定')).length > 0 && (
                <div className="mt-3 p-2.5 bg-[#F9F7F1] border border-[#EAE3D9] rounded">
                  <div className="text-xs font-medium text-[#5C5346] mb-1.5">📌 未排定時段課程：</div>
                  <div className="flex flex-wrap gap-1.5">
                    {mySchedule.filter(c => !c.times?.length || c.times.every(t => t.schd_time === '時間未定')).map(c => (
                      <button key={courseKey(c)} onClick={() => removeCourse(courseKey(c))} className={`px-2 py-1 rounded text-xs ${c._color || 'bg-blue-100 text-blue-900'} border hover:opacity-80`}>{getCourseName(c)} ×</button>
                    ))}
                  </div>
                </div>
              )}

              {mySchedule.length === 0 && <div className="text-center py-16 text-[#A89F91]"><Calendar size={48} className="mx-auto mb-3 opacity-40" /><h3 className="text-lg font-medium mb-1">課表還是空的</h3><p className="text-sm">從左側挑一門課開始安排</p></div>}
            </div>
          </div>
        </main>

        <footer className="bg-white border-t border-[#EAE3D9] px-4 py-1.5 text-center text-xs text-[#A89F91] shrink-0">
          資料來源：元智大學課程 API｜115 學年度第 1 學期｜僅供排課規劃
        </footer>
      </div>
    </>
  );
}
