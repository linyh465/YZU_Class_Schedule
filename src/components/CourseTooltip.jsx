import { getSyllabusLink, formatTimes, getGradeClassLabel } from '../data';
import { ExternalLink, Trash2, X } from 'lucide-react';

export default function CourseTooltip({ data, onMouseEnter, onMouseLeave, removeCourse }) {
  const { course, rect } = data;
  
  const isMobile = window.innerWidth < 768;

  let top, left;
  if (!isMobile) {
    top = rect.top - 10;
    left = rect.right + 15;
    
    if (left + 280 > window.innerWidth) {
      left = rect.left - 295;
    }
    if (top + 160 > window.innerHeight) {
      top = window.innerHeight - 170;
    }
  }

  const gradeClassLabel = getGradeClassLabel(course);

  if (isMobile) {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
        <div 
          className="absolute inset-0 bg-[#3A352F]/40 backdrop-blur-sm animate-in fade-in duration-500"
          onClick={onMouseLeave}
        />
        <div 
          onMouseEnter={onMouseEnter}
          className="relative bg-[#FDFBF7] rounded-xl shadow-2xl border border-[#D9CFC1] p-6 w-full max-w-sm animate-in fade-in zoom-in duration-500 ease-out text-[#3A352F] z-10"
        >
          <button 
            onClick={onMouseLeave}
            className="absolute top-4 right-4 text-[#A89F91] hover:text-[#5C5346] transition-colors"
          >
            <X size={20} />
          </button>
          
          <div className="font-bold text-xl mb-3 pb-3 pr-6 border-b border-[#EAE3D9]">{course.name}</div>
          <div className="text-[#5C5346] text-base mb-6 flex flex-col gap-3">
              <div className="flex gap-2"><span className="text-[#A89F91]">教師</span> <span>{course.teacher}</span></div>
              <div className="flex gap-2"><span className="text-[#A89F91]">時間</span> <span>{formatTimes(course.times)}</span></div>
              <div className="flex gap-2"><span className="text-[#A89F91]">學分</span> <span>{course.credits} / {course.type}</span></div>
              {gradeClassLabel && <div className="flex gap-2"><span className="text-[#A89F91]">班別</span> <span>{gradeClassLabel}</span></div>}
          </div>
          <div className="flex gap-3">
              <a href={getSyllabusLink(course.baseId, course.classCode)} target="_blank" rel="noreferrer" className="flex-1 flex justify-center items-center gap-1.5 bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white py-2.5 rounded font-medium text-base transition-colors duration-300">
                <ExternalLink size={18}/> 課綱
              </a>
              <button onClick={() => {
                removeCourse(course.id, course.name);
                onMouseLeave();
              }} className="flex-1 flex justify-center items-center gap-1.5 bg-transparent border border-[#9C5A5A] text-[#9C5A5A] hover:bg-[#9C5A5A] hover:text-white py-2.5 rounded font-medium text-base transition-colors duration-300">
                <Trash2 size={18}/> 刪除
              </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div 
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="fixed z-[100] bg-[#FDFBF7] rounded shadow-xl border border-[#D9CFC1] p-5 w-72 animate-in fade-in zoom-in duration-300 text-[#3A352F]"
      style={{ top, left }}
    >
      <div className="font-bold text-lg mb-2 pb-2 border-b border-[#EAE3D9]">{course.name}</div>
      <div className="text-[#5C5346] text-sm mb-4 flex flex-col gap-2">
          <div className="flex gap-2"><span className="text-[#A89F91]">教師</span> <span>{course.teacher}</span></div>
          <div className="flex gap-2"><span className="text-[#A89F91]">時間</span> <span>{formatTimes(course.times)}</span></div>
          <div className="flex gap-2"><span className="text-[#A89F91]">學分</span> <span>{course.credits} / {course.type}</span></div>
          {gradeClassLabel && <div className="flex gap-2"><span className="text-[#A89F91]">班別</span> <span>{gradeClassLabel}</span></div>}
      </div>
      <div className="flex gap-3 mt-1">
          <a href={getSyllabusLink(course.baseId, course.classCode)} target="_blank" rel="noreferrer" className="flex-1 flex justify-center items-center gap-1.5 bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white py-2 rounded font-medium text-sm transition-colors duration-300">
            <ExternalLink size={16}/> 課綱
          </a>
          <button onClick={() => {
            removeCourse(course.id, course.name);
            onMouseLeave();
          }} className="flex-1 flex justify-center items-center gap-1.5 bg-transparent border border-[#9C5A5A] text-[#9C5A5A] hover:bg-[#9C5A5A] hover:text-white py-2 rounded font-medium text-sm transition-colors duration-300">
            <Trash2 size={16}/> 刪除
          </button>
      </div>
    </div>
  );
}
