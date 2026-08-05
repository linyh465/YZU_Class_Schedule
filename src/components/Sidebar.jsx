import { useState, useMemo } from 'react';
import { courseDatabase_115, days, getSyllabusLink, formatTimes, colorPalette, getGradeClassLabel } from '../data';
import { Search, AlertCircle, FileText, Trash2, Menu } from 'lucide-react';
import toast from 'react-hot-toast';

export default function Sidebar({ mySchedule, addCourse, removeCourse, setMySchedule }) {
  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [isOpenMobile, setIsOpenMobile] = useState(false);

  const filteredCourses = useMemo(() => {
    return courseDatabase_115.filter(course => {
      let matchFilter = true;
      if (filter === 'EEA1') matchFilter = course.baseId.startsWith('EEA1');
      else if (filter === 'EEA2_A') matchFilter = (course.baseId.startsWith('EEA2') || course.baseId === 'EEA386') && (course.classCode === 'A' || course.classCode === 'AB');
      else if (filter === 'EEA2_B') matchFilter = (course.baseId.startsWith('EEA2') || course.baseId === 'EEA386') && (course.classCode === 'B' || course.classCode === 'AB');
      else if (filter === 'EEA_ELECTIVE') matchFilter = course.type === '選修' && course.baseId.startsWith('EEA');
      else if (filter === 'GENERAL') matchFilter = course.type === '通識教育課程';
      else if (filter === 'ENGLISH') matchFilter = course.type === '共同必修';
      else if (filter === 'MILITARY') matchFilter = course.baseId.startsWith('MT');
      else if (filter === 'OTHER') matchFilter = !course.baseId.startsWith('EEA2') && !course.baseId.startsWith('EEA1') && course.baseId !== 'EEA386' && course.type !== '通識教育課程' && course.type !== '共同必修' && !course.baseId.startsWith('MT') && !(course.type === '選修' && course.baseId.startsWith('EEA'));
      
      let matchSearch = true;
      if (search) {
        const lowerSearch = search.toLowerCase();
        matchSearch = course.name.toLowerCase().includes(lowerSearch) || 
                      course.teacher.toLowerCase().includes(lowerSearch);
      }
      return matchFilter && matchSearch;
    });
  }, [filter, search]);

  const totalCredits = mySchedule.reduce((sum, c) => sum + c.credits, 0);
  const toastStyle = { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } };

  return (
    <>
      <button 
        onClick={() => setIsOpenMobile(!isOpenMobile)}
        className="lg:hidden fixed bottom-8 right-6 z-[65] bg-[#8B7B6B] text-white p-4 rounded-full shadow-xl flex items-center justify-center hover:bg-[#736354] transition-colors"
      >
        <Menu size={28} />
      </button>

      {isOpenMobile && (
        <div 
          className="fixed inset-0 bg-[#3A352F]/40 backdrop-blur-sm z-[55] lg:hidden transition-opacity" 
          onClick={() => setIsOpenMobile(false)}
        ></div>
      )}

      <aside className={`fixed inset-y-0 left-0 transform ${isOpenMobile ? 'translate-x-0' : '-translate-x-full'} lg:relative lg:translate-x-0 transition duration-300 ease-in-out w-80 lg:w-[380px] bg-[#FDFBF7] flex flex-col shrink-0 border-r border-[#EAE3D9] h-full shadow-2xl lg:shadow-none z-[60]`}>
        
        <div className="p-4 border-b border-[#EAE3D9] bg-[#F9F7F1] flex flex-col gap-3 shrink-0">
          <div className="flex justify-between items-center">
              <h2 className="font-bold text-[#3A352F] text-lg">待選課程</h2>
              <select value={filter} onChange={e => setFilter(e.target.value)} className="text-base border border-[#EAE3D9] rounded bg-white text-[#5C5346] p-1.5 focus:ring-2 focus:ring-[#8B7B6B]/30 focus:border-[#8B7B6B] focus:outline-none transition-all cursor-pointer">
                  <option value="ALL">全部課程</option>
                  <option value="EEA1">電機甲一年級</option>
                  <option value="EEA2_A">電機甲二年級 A班</option>
                  <option value="EEA2_B">電機甲二年級 B班</option>
                  <option value="EEA_ELECTIVE">電機甲選修</option>
                  <option value="GENERAL">通識教育課程</option>
                  <option value="ENGLISH">大二主題式英語</option>
                  <option value="MILITARY">全民國防軍事訓練</option>
                  <option value="OTHER">其他課程</option>
              </select>
          </div>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#A89F91]">
              <Search size={18} />
            </div>
            <input 
              type="text" 
              placeholder="搜尋課程或教師..." 
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-10 pr-3 py-2 text-base border border-[#EAE3D9] bg-white rounded focus:ring-2 focus:ring-[#8B7B6B]/30 focus:border-[#8B7B6B] focus:outline-none placeholder-[#C4BCB3] transition-all"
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
                className="w-full bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white py-2 rounded text-base transition-colors duration-300">
                  一鍵帶入 {filter.includes('EEA2') ? '二年級' : '一年級'} {filter.split('_')[1]}班 必修
              </button>
          )}
          {filter === 'EEA1' && (
              <button 
                onClick={() => {
                  const toAdd = courseDatabase_115.filter(c => c.baseId.startsWith('EEA1'));
                  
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
                className="w-full bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white py-2 rounded text-base transition-colors duration-300">
                  一鍵帶入一年級所有必修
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

              let cardClass = "p-4 border rounded bg-white transition-all duration-300 flex justify-between items-center relative ";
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
                  <div className="flex-1 pr-3">
                    <div className="font-bold text-[#3A352F] text-base flex items-center gap-2 mb-1">
                      {course.name}
                      <a href={syllabusUrl} target="_blank" rel="noreferrer" className="text-[#8B7B6B] hover:text-[#5C5346] transition-colors" title="查看課程大綱" onClick={e => e.stopPropagation()}>
                        <FileText size={16} />
                      </a>
                    </div>
                    <div className="text-sm text-[#7A7268] mt-1.5 flex gap-1.5 items-center flex-wrap">
                      {getGradeClassLabel(course) && <span className="bg-[#F2ECE4] text-[#5C5346] px-2 py-0.5 rounded font-medium border border-[#EAE3D9]">{getGradeClassLabel(course)}</span>}
                      <span className="bg-[#F9F7F1] px-2 py-0.5 rounded border border-[#EAE3D9]">{course.teacher}</span>
                      <span className="bg-[#F9F7F1] px-2 py-0.5 rounded border border-[#EAE3D9]">{course.credits}學分</span>
                    </div>
                    <div className="text-sm text-[#5C5346] font-medium mt-2 opacity-80">🕒 {formatTimes(course.times)}</div>
                    {hasConflict && !isSelected && (
                      <div className="mt-2 text-sm font-medium text-[#9C5A5A] bg-[#FDF5F5] border border-[#D4A3A3] rounded px-2 py-1 inline-flex items-center gap-1.5">
                        <AlertCircle size={14} /> 衝堂：{formatTimes(conflictTimes)}
                      </div>
                    )}
                  </div>
                  <button 
                    disabled={isSelected}
                    onClick={() => addCourse(course)}
                    className={`shrink-0 text-sm px-4 py-2 rounded transition-colors duration-300 ${isSelected ? 'bg-[#EAE3D9] text-[#A89F91] cursor-not-allowed' : hasConflict ? 'bg-[#9C5A5A] hover:bg-[#834747] text-white' : 'bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white'}`}
                  >
                    {isSelected ? '已加' : hasConflict ? '衝堂' : '加選'}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="p-4 border-t border-[#EAE3D9] bg-[#FDFBF7] shrink-0">
            <div className="flex justify-between items-end mb-3">
                <h2 className="font-bold text-[#3A352F] text-base">已排課程</h2>
                <div className="font-bold text-[#5C5346] text-sm">
                    總學分: <span className="text-lg ml-2">{totalCredits}</span>
                </div>
            </div>
            <div className="flex flex-col gap-2 max-h-[180px] overflow-y-auto no-scrollbar">
                {mySchedule.length === 0 && <div className="text-[#A89F91] text-sm py-4 text-center border border-dashed border-[#D9CFC1] rounded">尚無已選課程</div>}
                {mySchedule.map(course => {
                  const colorDot = course.colorClass.split(' ')[0];
                  return (
                    <div key={course.id} className="flex justify-between items-center bg-white p-2.5 border border-[#EAE3D9] rounded text-sm hover:border-[#D4A3A3] transition-colors group">
                      <div className="flex items-center gap-2.5 truncate">
                          <div className={`w-3.5 h-3.5 rounded-full ${colorDot} border border-[#D9CFC1] shrink-0`}></div>
                          <span className="font-medium text-[#3A352F] truncate text-base">{course.name}</span>
                      </div>
                      <button onClick={() => removeCourse(course.id, course.name)} className="text-[#A89F91] hover:text-[#9C5A5A] p-1 transition-colors">
                          <Trash2 size={18} />
                      </button>
                    </div>
                  );
                })}
            </div>
        </div>
      </aside>
    </>
  );
}
