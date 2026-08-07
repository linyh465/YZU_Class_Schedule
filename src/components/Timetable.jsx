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
    <section className="flex-1 bg-[#FAF8F5] p-3 md:p-6 overflow-hidden flex flex-col relative w-full">
      <div 
        className="bg-white shadow-sm border border-[#EAE3D9] flex-1 flex flex-col overflow-hidden relative w-full rounded"
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        <div className="flex-1 overflow-auto relative no-scrollbar" id="timetable-container">
            <table className="w-full border-collapse text-center min-w-[800px] table-fixed h-full">
                <thead className="sticky top-0 z-50 shadow-sm">
                    <tr>
                        <th className="border-b border-r border-[#EAE3D9] bg-[#F9F7F1] text-[#5C5346] py-2 md:py-4 w-[60px] md:w-[85px] sticky left-0 z-50 font-medium text-sm md:text-base">
                            節次
                        </th>
                        {days.map(day => (
                          <th key={day} className="border-b border-r border-[#EAE3D9] bg-[#FDFBF7] text-[#5C5346] py-3 w-[13%] font-medium text-base">
                            {day}
                          </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {timeSlots.map(slot => (
                      <tr key={slot.num} className="hover:bg-[#FDFBF7]/50 transition-colors group">
                        <td className="border-b border-r border-[#EAE3D9] bg-[#FDFBF7]/90 backdrop-blur py-1 md:py-2 px-1 text-center sticky left-0 z-30">
                          <div className="text-[#3A352F] font-semibold text-sm md:text-base mb-0.5 md:mb-1">{slot.num}</div>
                          <div className="text-[9px] md:text-xs text-[#A89F91] tracking-tighter md:tracking-wide">{slot.label}</div>
                        </td>
                        {days.map((day, dIdx) => {
                          const code = (dIdx + 1) * 100 + slot.num;
                          const coursesInCell = mySchedule.filter(c => c.times.includes(code));
                          
                          return (
                            <td key={code} className="border-b border-r border-[#EAE3D9] p-0 relative h-16 md:h-24 align-middle bg-white transition-colors">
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
                                    <span className="font-semibold mb-0.5 md:mb-1 truncate w-full text-center text-xs md:text-[15px]">{course.name}</span>
                                    {getGradeClassLabel(course) && (
                                        <span className="opacity-90 truncate w-full text-center text-[9px] md:text-xs mb-0.5">{getGradeClassLabel(course)}</span>
                                    )}
                                    <span className="opacity-80 truncate w-full text-center text-[9px] md:text-sm">{course.teacher}</span>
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
