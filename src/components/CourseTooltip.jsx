import { getSyllabusLink, formatTimes, getGradeClassLabel } from '../data';
import { ExternalLink, Trash2 } from 'lucide-react';

export default function CourseTooltip({ data, onMouseEnter, onMouseLeave, removeCourse }) {
  const { course, rect } = data;
  
  let top = rect.top - 10;
  let left = rect.right + 15;
  
  if (left + 280 > window.innerWidth) {
    left = rect.left - 295;
  }
  if (top + 160 > window.innerHeight) {
    top = window.innerHeight - 170;
  }

  const gradeClassLabel = getGradeClassLabel(course);

  return (
    <div 
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="fixed z-50 bg-[#FDFBF7] rounded shadow-xl border border-[#D9CFC1] p-5 w-72 animate-in fade-in zoom-in duration-300 text-[#3A352F]"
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
