import { useState, useMemo } from 'react';
import { courseDatabase_115, getSyllabusLink, formatTimes, colorPalette, getGradeClassLabel } from '../data';
import { Search, AlertCircle, Clock, FileText, Lightbulb } from 'lucide-react';
import toast from 'react-hot-toast';

export default function Sidebar({ mySchedule, addCourse, setMySchedule }) {
  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  const filteredCourses = useMemo(() => {
    return courseDatabase_115.filter(course => {
      let matchFilter = true;
      if (filter === 'EEA1') matchFilter = course.baseId.startsWith('EEA1');
      else if (filter === 'EEA2_A') matchFilter = (course.baseId.startsWith('EEA2') || course.baseId === 'EEA386') && (course.classCode === 'A' || course.classCode === 'AB');
      else if (filter === 'EEA2_B') matchFilter = (course.baseId.startsWith('EEA2') || course.baseId === 'EEA386') && (course.classCode === 'B' || course.classCode === 'AB');
      else if (filter === 'EEA_ELECTIVE') matchFilter = course.type === '選修' && course.baseId.startsWith('EEA');
      else if (filter === 'CLASSIC') matchFilter = course.type === '大二經典選讀課程' || course.baseId === 'FC003';
      else if (filter === 'ENGLISH') matchFilter = course.baseId.startsWith('EL');
      else if (filter === 'PE') matchFilter = course.type === '大二專項體育課程' || course.baseId.startsWith('PL');
      else if (filter === 'GENERAL') matchFilter = course.type === '通識教育課程';
      else if (filter === 'MILITARY') matchFilter = course.baseId.startsWith('MT');
      else if (filter === 'OTHER') matchFilter = !course.baseId.startsWith('EEA2') && !course.baseId.startsWith('EEA1') && course.baseId !== 'EEA386' && course.type !== '通識教育課程' && course.type !== '大二經典選讀課程' && !course.baseId.startsWith('EL') && !course.baseId.startsWith('PL') && !course.baseId.startsWith('MT') && !(course.type === '選修' && course.baseId.startsWith('EEA'));
      
      let matchSearch = true;
      if (search) {
        const lowerSearch = search.toLowerCase().trim();
        const fullCode = `${course.baseId} ${course.classCode || ''}`.toLowerCase();
        const baseIdMatch = course.baseId.toLowerCase().includes(lowerSearch);
        const fullIdMatch = course.id.toLowerCase().includes(lowerSearch);
        const fullCodeMatch = fullCode.includes(lowerSearch);
        const nameMatch = course.name.toLowerCase().includes(lowerSearch);
        const teacherMatch = course.teacher.toLowerCase().includes(lowerSearch);
        const notesMatch = course.notes ? course.notes.toLowerCase().includes(lowerSearch) : false;
        const categoryMatch = course.category ? course.category.toLowerCase().includes(lowerSearch) : false;
        
        matchSearch = baseIdMatch || fullIdMatch || fullCodeMatch || nameMatch || teacherMatch || notesMatch || categoryMatch;
      }
      return matchFilter && matchSearch;
    });
  }, [filter, search]);

  const toastStyle = { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } };

  return (
    <>
      <aside className="w-full lg:w-[320px] bg-[#FDFBF7] flex flex-col shrink-0 border-r border-[#EAE3D9] h-full shadow-2xl lg:shadow-none z-[90]">
        
        <div className="p-3 border-b border-[#EAE3D9] bg-[#F9F7F1] flex flex-col gap-2.5 shrink-0">
          <div className="flex justify-between items-center">
              <h2 className="font-bold text-[#3A352F] text-base">待選課程</h2>
              <select value={filter} onChange={e => setFilter(e.target.value)} className="text-sm border border-[#EAE3D9] rounded bg-white text-[#5C5346] p-1 focus:ring-2 focus:ring-[#8B7B6B]/30 focus:border-[#8B7B6B] focus:outline-none transition-all cursor-pointer">
                  <option value="ALL">全部課程</option>
                  <option value="EEA1">電機甲一年級</option>
                  <option value="EEA2_A">電機甲二年級 A班</option>
                  <option value="EEA2_B">電機甲二年級 B班</option>
                  <option value="EEA_ELECTIVE">電機甲全年級 選修</option>
                  <option value="CLASSIC">大二經典選讀課程</option>
                  <option value="ENGLISH">大二主題英語課程</option>
                  <option value="PE">大二專項體育課程</option>
                  <option value="GENERAL">通識教育課程</option>
                  <option value="MILITARY">全民國防軍事訓練</option>
                  <option value="OTHER">其他課程</option>
              </select>
          </div>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-[#A89F91]">
              <Search size={16} />
            </div>
            <input 
              type="text" 
              placeholder="搜尋課程或教師..." 
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-2.5 py-1.5 text-sm border border-[#EAE3D9] bg-white rounded focus:ring-2 focus:ring-[#8B7B6B]/30 focus:border-[#8B7B6B] focus:outline-none placeholder-[#C4BCB3] transition-all"
            />
          </div>
          {filter.startsWith('EEA') && filter.includes('_') && filter !== 'EEA_ELECTIVE' && (
              <button 
                onClick={() => {
                  const targetClass = filter.split('_')[1];
                  const basePrefix = filter.split('_')[0]; 
                  const toAdd = courseDatabase_115.filter(c => (c.baseId.startsWith(basePrefix) || (basePrefix === 'EEA2' && c.baseId === 'EEA386')) && (c.classCode === targetClass || c.classCode === 'AB'));
                  
                  let nextSchedule = [...mySchedule];
                  let added = 0;
                  let conflicts = 0;
                  for (let course of toAdd) {
                    if (nextSchedule.find(c => c.id === course.id)) continue;
                    let isConflict = false;
                    for (let current of nextSchedule) {
                      if (course.times.find(t => current.times.includes(t))) {
                        isConflict = true;
                        break;
                      }
                    }
                    if (isConflict) {
                        conflicts++;
                        continue;
                    }
                    const colorIndex = nextSchedule.length % colorPalette.length;
                    nextSchedule.push({ ...course, colorClass: colorPalette[colorIndex] });
                    added++;
                  }
                  
                  if (added > 0) {
                      setMySchedule(nextSchedule);
                      toast.success(`成功一鍵帶入 ${added} 門課` + (conflicts > 0 ? `，有 ${conflicts} 門課衝堂略過` : ''), toastStyle);
                  } else {
                      toast.error('沒有可加入的課程（皆已存在或衝堂）', toastStyle);
                  }
                }}
                className="w-full bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white py-1.5 rounded text-sm transition-colors duration-300">
                  一鍵帶入 {filter.includes('EEA2') ? '二年級' : '一年級'} {filter.split('_')[1]}班 必修
              </button>
          )}

        </div>
        
        <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-[#FAF8F5] no-scrollbar">
          {filteredCourses.length === 0 ? (
            <div className="text-center text-[#A89F91] py-8 text-base tracking-wide">此分類目前無課程資料</div>
          ) : (
            filteredCourses.map(course => {
              const isSelected = mySchedule.some(c => c.id === course.id);
              const syllabusUrl = getSyllabusLink(course.baseId, course.classCode);
              
              let conflictTimes = [];
              if (!isSelected) {
                  for (let current of mySchedule) {
                      const conflicts = course.times.filter(t => current.times.includes(t));
                      if (conflicts.length > 0) {
                          conflictTimes.push(...conflicts);
                      }
                  }
              }
              conflictTimes = [...new Set(conflictTimes)];
              const hasConflict = conflictTimes.length > 0;

              let cardClass = "p-3 border rounded bg-white transition-all duration-300 flex justify-between items-center relative ";
              if (isSelected) cardClass += "opacity-50 border-[#EAE3D9]";
              else if (hasConflict) cardClass += "opacity-60 border-[#D4A3A3] bg-[#FDF5F5]";
              else cardClass += "hover:border-[#8B7B6B] hover:shadow-[0_4px_12px_rgba(139,123,107,0.15)] hover:-translate-y-[2px] border-[#EAE3D9] cursor-grab active:cursor-grabbing";

              return (
                <div 
                  key={course.id} 
                  className={cardClass}
                  draggable={!isSelected && !hasConflict}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', course.id);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                >
                  <div className="flex-1 pr-2.5">
                    <div className="font-bold text-[#3A352F] text-sm flex items-center gap-1.5 mb-1">
                      {course.name}
                      <a href={syllabusUrl} target="_blank" rel="noreferrer" className="text-[#8B7B6B] hover:text-[#5C5346] transition-colors" title="查看課程大綱" onClick={e => e.stopPropagation()}>
                        <FileText size={14} />
                      </a>
                    </div>
                    <div className="text-xs text-[#7A7268] mt-1 flex gap-1.5 items-center flex-wrap">
                      {getGradeClassLabel(course) && <span className="bg-[#F2ECE4] text-[#5C5346] px-1.5 py-0.5 rounded font-medium border border-[#EAE3D9]">{getGradeClassLabel(course)}</span>}
                      {course.category && course.category !== '體育' && (
                        <span className={`px-1.5 py-0.5 rounded font-medium border ${
                          course.category === '人文' ? 'bg-[#E4E4F2] text-[#3B3B5C] border-[#D9D9EA]' : 
                          course.category === '自然' ? 'bg-[#E4F2E4] text-[#3B5C3B] border-[#D9EAD9]' : 
                          course.category === '生命' ? 'bg-[#F2E4E4] text-[#5C3B3B] border-[#EAD9D9]' : 
                          'bg-[#F2ECE4] text-[#5C4A3B] border-[#EAE3D9]'
                        }`}>{course.category}</span>
                      )}
                      <span className="bg-[#F9F7F1] px-1.5 py-0.5 rounded border border-[#EAE3D9]">{course.teacher}</span>
                      <span className="bg-[#F9F7F1] px-1.5 py-0.5 rounded border border-[#EAE3D9]">{course.credits}學分</span>
                    </div>
                    <div className="text-xs text-[#5C5346] font-medium mt-1.5 opacity-80 flex items-center gap-1">
                      <Clock size={13} className="text-[#8B7B6B] shrink-0" />
                      <span>{formatTimes(course.times) || '時段未排定 (待查/代表隊)'}</span>
                    </div>
                    {course.notes && (
                      <div className="text-[11px] text-[#8B7B6B] mt-1 line-clamp-1 opacity-90 flex items-center gap-1" title={course.notes}>
                        <Lightbulb size={12} className="shrink-0" />
                        <span className="truncate">{course.notes.replace(/^選課訊息：/, '')}</span>
                      </div>
                    )}
                    {hasConflict && !isSelected && (
                      <div className="mt-1.5 text-xs font-medium text-[#9C5A5A] bg-[#FDF5F5] border border-[#D4A3A3] rounded px-1.5 py-0.5 inline-flex items-center gap-1">
                        <AlertCircle size={12} /> 衝堂：{formatTimes(conflictTimes)}
                      </div>
                    )}
                  </div>
                  <button 
                    disabled={isSelected}
                    onClick={() => addCourse(course)}
                    className={`shrink-0 text-xs px-3 py-1.5 rounded transition-colors duration-300 ${isSelected ? 'bg-[#EAE3D9] text-[#A89F91] cursor-not-allowed' : hasConflict ? 'bg-[#9C5A5A] hover:bg-[#834747] text-white' : 'bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white'}`}
                  >
                    {isSelected ? '已加' : hasConflict ? '衝堂' : '加選'}
                  </button>
                </div>
              );
            })
          )}
        </div>

      </aside>
    </>
  );
}
