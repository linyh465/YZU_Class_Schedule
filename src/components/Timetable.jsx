import { useState, useRef } from 'react';
import { days, timeSlots, courseDatabase_115, getGradeClassLabel } from '../data';
import CourseTooltip from './CourseTooltip';

export default function Timetable({ mySchedule, removeCourse, addCourse }) {
  const [hoveredCourseId, setHoveredCourseId] = useState(null);
  const [tooltipData, setTooltipData] = useState(null);
  const hoverTimeoutRef = useRef(null);

  const handleDragOver = (e) => {
    e.preventDefault(); 
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    const courseId = e.dataTransfer.getData('text/plain');
    if (courseId) {
      const course = courseDatabase_115.find(c => c.id === courseId);
      if (course) addCourse(course);
    }
  };

  const handleMouseEnter = (course, event) => {
    if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
    setHoveredCourseId(course.id);
    const rect = event.currentTarget.getBoundingClientRect();
    setTooltipData({ course, rect });
  };

  const handleMouseLeave = () => {
    hoverTimeoutRef.current = setTimeout(() => {
      setHoveredCourseId(null);
      setTooltipData(null);
    }, 250);
  };

  const handleTooltipMouseEnter = () => {
    if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
  };

  return (
    <section className="flex-1 bg-[#FAF8F5] p-2 md:p-4 overflow-hidden flex flex-col relative w-full">
      <div 
        className="bg-white shadow-sm border border-[#EAE3D9] flex-1 flex flex-col overflow-hidden relative w-full rounded"
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        <div className="flex-1 overflow-auto relative no-scrollbar" id="timetable-container">
            <table className="w-full border-collapse text-center min-w-[800px] table-fixed h-full">
                <thead className="sticky top-0 z-50 shadow-sm">
                    <tr>
                        <th className="border-b border-r border-[#EAE3D9] bg-[#F9F7F1] text-[#5C5346] py-1.5 md:py-3 w-[50px] md:w-[75px] sticky left-0 z-50 font-medium text-xs md:text-sm">
                            節次
                        </th>
                        {days.map(day => (
                          <th key={day} className="border-b border-r border-[#EAE3D9] bg-[#FDFBF7] text-[#5C5346] py-2 font-medium text-sm">
                            {day}
                          </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {timeSlots.map(slot => (
                      <tr key={slot.num} className="hover:bg-[#FDFBF7]/50 transition-colors group">
                        <td className="border-b border-r border-[#EAE3D9] bg-[#FDFBF7]/90 backdrop-blur py-1 md:py-1.5 px-1 text-center sticky left-0 z-30">
                          <div className="text-[#3A352F] font-semibold text-xs md:text-sm mb-0.5 md:mb-1">{slot.num}</div>
                          <div className="text-[8px] md:text-[10px] text-[#A89F91] tracking-tighter md:tracking-wide">{slot.label}</div>
                        </td>
                        {days.map((day, dIdx) => {
                          const code = (dIdx + 1) * 100 + slot.num;
                          const coursesInCell = mySchedule.filter(c => c.times.includes(code));
                          
                          return (
                            <td key={code} className="border-b border-r border-[#EAE3D9] p-0 relative h-14 md:h-20 align-middle bg-white transition-colors">
                              <div className="text-[#EAE3D9] text-xs md:text-sm absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 select-none pointer-events-none">
                                {code}
                              </div>
                              {coursesInCell.map(course => {
                                const isHovered = hoveredCourseId === course.id;
                                const isDimmed = hoveredCourseId !== null && !isHovered;
                                
                                return (
                                  <div 
                                    key={course.id}
                                    onMouseEnter={(e) => {
                                      if (window.innerWidth >= 768) handleMouseEnter(course, e);
                                    }}
                                    onClick={(e) => {
                                      if (window.innerWidth < 768) handleMouseEnter(course, e);
                                    }}
                                    onMouseLeave={(e) => {
                                      if (window.innerWidth >= 768) handleMouseLeave(e);
                                    }}
                                    className={`absolute inset-0 ${course.colorClass} border m-[2px] p-1 flex flex-col justify-center items-center text-sm leading-tight transition-all duration-300 cursor-pointer ${isHovered ? 'scale-[1.03] shadow-lg z-20 ring-1 ring-[#8B7B6B]/20' : isDimmed ? 'opacity-40 z-0' : 'hover:scale-[1.02] hover:shadow-md z-10'}`}
                                  >
                                    <span className="font-semibold mb-0 md:mb-0.5 truncate w-full text-center text-[10px] md:text-[13px]">{course.name}</span>
                                    {getGradeClassLabel(course) && (
                                        <span className="opacity-90 truncate w-full text-center text-[8px] md:text-[10px] mb-0 md:mb-0.5">{getGradeClassLabel(course)}</span>
                                    )}
                                    <span className="opacity-80 truncate w-full text-center text-[8px] md:text-[11px]">{course.teacher}</span>
                                  </div>
                                )
                              })}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                </tbody>
            </table>
        </div>

        {/* Unscheduled Courses (e.g. 代表隊/未排定時段課程) */}
        {mySchedule.some(c => !c.times || c.times.length === 0) && (
          <div className="border-t border-[#EAE3D9] bg-[#FDFBF7] p-2 md:p-3 flex items-center gap-2 flex-wrap shrink-0">
            <span className="text-xs font-bold text-[#7A7268] flex items-center gap-1">
              📌 未排定時段課程：
            </span>
            <div className="flex gap-2 flex-wrap items-center">
              {mySchedule.filter(c => !c.times || c.times.length === 0).map(course => (
                <div 
                  key={course.id}
                  onMouseEnter={(e) => {
                    if (window.innerWidth >= 768) handleMouseEnter(course, e);
                  }}
                  onClick={(e) => {
                    if (window.innerWidth < 768) handleMouseEnter(course, e);
                  }}
                  onMouseLeave={(e) => {
                    if (window.innerWidth >= 768) handleMouseLeave(e);
                  }}
                  className={`px-2.5 py-1 rounded border text-xs flex items-center gap-2 ${course.colorClass} shadow-sm cursor-pointer transition-all hover:scale-[1.02]`}
                >
                  <span className="font-semibold">{course.name} ({getGradeClassLabel(course) || course.teacher})</span>
                  <button 
                    onClick={(e) => {
                      e.stopPropagation();
                      removeCourse(course.id, course.name);
                    }} 
                    className="hover:text-red-600 transition-colors ml-1 font-bold text-sm leading-none"
                    title="移出課表"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      
      {tooltipData && (
        <CourseTooltip 
          data={tooltipData} 
          onMouseEnter={handleTooltipMouseEnter} 
          onMouseLeave={handleMouseLeave}
          removeCourse={removeCourse}
        />
      )}
    </section>
  );
}
