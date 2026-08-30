import React from 'react';
import IconLogo from './IconLogo';

const DAYS = ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

const TIME_SLOTS = [
  { label: "08:10", full: "08:10-09:00", num: 1 },
  { label: "09:10", full: "09:10-10:00", num: 2 },
  { label: "10:10", full: "10:10-11:00", num: 3 },
  { label: "11:10", full: "11:10-12:00", num: 4 },
  { label: "12:10", full: "12:10-13:00", num: 5 },
  { label: "13:10", full: "13:10-14:00", num: 6 },
  { label: "14:10", full: "14:10-15:00", num: 7 },
  { label: "15:10", full: "15:10-16:00", num: 8 },
  { label: "16:10", full: "16:10-17:00", num: 9 },
  { label: "17:10", full: "17:10-18:00", num: 10 },
  { label: "18:30", full: "18:30-19:20", num: 11 },
  { label: "19:30", full: "19:30-20:20", num: 12 },
  { label: "20:30", full: "20:30-21:20", num: 13 }
];

function formatTimes(times) {
  if (!times || !times.length) return '時間未定';
  const rawCodes = times.map(t => typeof t === 'object' && t !== null ? t.schd_time : t).filter(Boolean);
  if (!rawCodes.length) return '時間未定';

  const groups = {};
  rawCodes.forEach(t => {
    const code = String(t);
    const day = code.slice(0, 1);
    const period = Number(code.slice(1));
    if (!groups[day]) groups[day] = [];
    groups[day].push(period);
  });

  return Object.entries(groups)
    .map(([d, ps]) => `週${DAYS[Number(d) - 1]?.replace('星期','') || d}(${ps.sort((a,b)=>a-b).join(',')})`)
    .join(' ');
}

function getCourseRooms(course) {
  if (!course) return '地點未定';
  const rooms = new Set();

  if (course.roomsMap && typeof course.roomsMap === 'object') {
    Object.values(course.roomsMap).forEach(r => {
      if (r && r !== '地點未定') rooms.add(r);
    });
  }

  if (Array.isArray(course.times)) {
    course.times.forEach(t => {
      if (typeof t === 'object' && t !== null && t.room_id && t.room_id !== '地點未定') {
        rooms.add(t.room_id);
      }
    });
  }

  if (course.room && course.room !== '地點未定') {
    rooms.add(course.room);
  }

  return rooms.size > 0 ? Array.from(rooms).join('、') : '地點未定';
}

function getSlotRoom(course, code) {
  if (!course) return '地點未定';
  if (course.roomsMap && course.roomsMap[code] && course.roomsMap[code] !== '地點未定') {
    return course.roomsMap[code];
  }
  if (Array.isArray(course.times)) {
    const matched = course.times.find(t => {
      if (typeof t === 'object' && t !== null) {
        return parseInt(t.schd_time, 10) === code;
      }
      return parseInt(t, 10) === code;
    });
    if (matched && typeof matched === 'object' && matched.room_id) {
      return matched.room_id;
    }
  }
  return course.room || '地點未定';
}

function getCourseTypeInfo(course) {
  const rawType = course.cos_type_name || course.type || course.cos_type || '';
  const typeStr = String(rawType).trim();

  if (typeStr.includes('必修') && typeStr.includes('選修')) {
    return { label: '必選修', bg: 'bg-[#FFF8E6]', text: 'text-[#8A6D2B]', border: 'border-[#F1DFB5]' };
  }
  if (typeStr.includes('必修') || typeStr.includes('Required')) {
    return { label: '必修', bg: 'bg-[#FDEDED]', text: 'text-[#9C5A5A]', border: 'border-[#E8C4C4]' };
  }
  if (typeStr.includes('選修') || typeStr.includes('Elective')) {
    return { label: '選修', bg: 'bg-[#EBF3ED]', text: 'text-[#557760]', border: 'border-[#BDD7C4]' };
  }
  if (typeStr.includes('通識') || typeStr.includes('General')) {
    return { label: '通識', bg: 'bg-[#F2EDF7]', text: 'text-[#6D5577]', border: 'border-[#D4C3DF]' };
  }

  return { label: typeStr || '選修', bg: 'bg-[#F2ECE4]', text: 'text-[#5C5346]', border: 'border-[#EAE3D9]' };
}

export default function NewExportTemplate({
  mySchedule,
  scheduleTitle = '我的課表',
  courseDetailsMap = {},
  academicTerm = { academicYear: '115', semester: '1' },
}) {
  const currentDate = new Date().toLocaleDateString('zh-TW', { year: 'numeric', month: 'long', day: 'numeric' });
  const totalCredits = mySchedule.reduce((sum, c) => sum + Number(c.credits || c.credit || 0), 0);
  const termLabel = `${academicTerm.academicYear}-${academicTerm.semester}`;

  const getParsedTimes = (course) => {
    if (!course.times) return [];
    return course.times.map(t => {
      if (typeof t === 'object' && t !== null) return parseInt(t.schd_time, 10);
      return parseInt(t, 10);
    }).filter(code => !isNaN(code) && code > 0);
  };

  const hasSaturday = mySchedule.some(course => {
    const times = getParsedTimes(course);
    return times.some(code => Math.floor(code / 100) === 6 || String(code).startsWith('6'));
  });

  const activeDays = hasSaturday 
    ? ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六"]
    : ["星期一", "星期二", "星期三", "星期四", "星期五"];

  return (
    <div id="export-template-root" className="bg-[#FAF8F5] flex flex-col gap-8 text-[#3A352F] w-[1300px]" style={{ fontFamily: "'Noto Serif TC', serif" }}>
      
      {/* Page 1: Timetable */}
      <div id="export-page-1" className="bg-[#FAF8F5] p-12">
        <div className="flex flex-col gap-6">
          <div className="text-center border-b-2 border-[#8B7B6B] pb-4">
            <div className="mb-2" style={{ textAlign: 'center' }}>
              <div style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: '16px' }}>
                <IconLogo className="text-[#8B7B6B]" style={{ width: '40px', height: '40px' }} />
              </div>
              <h1 className="text-3xl font-bold text-[#5C5346] m-0" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
                元智大學 模擬排課系統（{termLabel}）
              </h1>
            </div>
            <div className="text-xl font-bold text-[#5C5346] mt-1">{scheduleTitle}</div>
            <p className="text-md text-[#8B7B6B] mt-1">
              匯出日期：{currentDate} · 總學分：{totalCredits} 學分 ({mySchedule.length} 門課)
            </p>
            <p className="text-xs text-[#9C5A5A] mt-1 font-bold">
              此課表僅供選課模擬參考，實際開課資訊請以元智大學教務處公告為準
            </p>
          </div>

          <div className="bg-white border border-[#EAE3D9] rounded-lg overflow-hidden shadow-sm">
            <table className="w-full border-collapse text-center table-fixed">
              <thead className="bg-[#F9F7F1]">
                <tr>
                  <th className="border-b border-r border-[#EAE3D9] text-[#5C5346] py-3.5 w-[90px] font-bold text-lg">
                    節次
                  </th>
                  {activeDays.map(day => (
                    <th key={day} className={`${hasSaturday ? 'w-1/6' : 'w-1/5'} border-b border-r last:border-r-0 border-[#EAE3D9] text-[#5C5346] py-3.5 font-bold text-lg`}>
                      {day}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {TIME_SLOTS.map(slot => (
                  <tr key={slot.num}>
                    <td className="border-b border-r border-[#EAE3D9] bg-[#FDFBF7] py-2 px-1 text-center align-middle">
                      <div className="text-[#3A352F] font-bold text-lg">{slot.num}</div>
                      <div className="text-xs font-semibold text-[#8B7B6B]">{slot.label}</div>
                    </td>
                    {activeDays.map((day, dIdx) => {
                      const code = (dIdx + 1) * 100 + slot.num;
                      const coursesInCell = mySchedule.filter(c => getParsedTimes(c).includes(code));

                      return (
                        <td key={code} className="border-b border-r last:border-r-0 border-[#EAE3D9] p-1.5 h-24 align-middle bg-white" style={{ height: '96px', verticalAlign: 'middle' }}>
                          {coursesInCell.map((course, cIdx) => {
                            const roomName = getSlotRoom(course, code);
                            return (
                              <div 
                                key={`${course.id || course.baseId}-${cIdx}`}
                                className={`w-full h-full min-h-[76px] rounded ${course.colorClass || 'bg-[#DFE7ED] border-[#93AFCD] text-[#2A435C]'} border flex flex-col justify-center items-center py-2 px-1 text-center`}
                                style={{ boxSizing: 'border-box' }}
                              >
                                <div 
                                  className="font-bold text-base w-full text-center px-1"
                                  style={{ lineHeight: 1.4, paddingBottom: '3px' }}
                                >
                                  {course.name}
                                </div>
                                <div 
                                  className="text-xs opacity-90 w-full text-center px-1"
                                  style={{ lineHeight: 1.3 }}
                                >
                                  {course.teacher || '教師未定'} · {roomName}
                                </div>
                              </div>
                            );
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
      </div>

      {/* Page 2: Course List */}
      <div id="export-page-2" className="bg-[#FAF8F5] p-12">
        <div className="bg-white border border-[#EAE3D9] rounded-lg p-8 shadow-sm min-h-[900px] flex flex-col justify-between">
          <div>
            <h2 className="text-2xl font-bold mb-6 text-[#5C5346] border-l-4 border-[#8B7B6B] pl-3 flex items-center justify-between">
              <span className="flex items-center gap-3">
                <IconLogo className="shrink-0 text-[#8B7B6B]" style={{ width: '32px', height: '32px' }} />
                <span>已選課程清單 ({mySchedule.length} 門)</span>
              </span>
              <span className="text-lg font-bold text-[#8B7B6B]">總學分：{totalCredits}</span>
            </h2>
            
            <div className="grid grid-cols-2 gap-4">
              {mySchedule.map(course => {
                const rooms = getCourseRooms(course);
                const typeInfo = getCourseTypeInfo(course);

                return (
                  <div key={course.id || course.baseId} className="flex flex-col p-4 border border-[#EAE3D9] rounded-lg bg-[#FDFBF7]">
                    <div className="font-bold text-lg text-[#3A352F] mb-2 flex justify-between items-center">
                      <span>{course.name}</span>
                      <span className={`text-xs px-2 py-0.5 rounded font-bold border ${typeInfo.className}`}>
                        {typeInfo.label}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-y-1.5 text-sm text-[#5C5346]">
                      <div><span className="text-[#A89F91]">教師：</span>{course.teacher || '教師未定'}</div>
                      <div><span className="text-[#A89F91]">學分：</span>{course.credits || course.credit || 0}</div>
                      <div><span className="text-[#A89F91]">代碼：</span>{course.baseId || course.cos_id} ({course.classCode || course.cos_class || 'A'})</div>
                      <div><span className="text-[#A89F91]">教室：</span>{rooms}</div>
                      <div className="col-span-2"><span className="text-[#A89F91]">時間：</span>{formatTimes(course.times)}</div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 選課代碼快速對照與純文字代碼區（改為上下單獨分列，滿版呈現） */}
            {mySchedule.length > 0 && (
              <div className="mt-8 pt-6 border-t-2 border-[#EAE3D9] flex flex-col gap-5">
                
                {/* 1. 選課代碼快速對照表（單獨獨立一整列） */}
                <div>
                  <div className="text-base font-bold text-[#5C5346] mb-2.5 flex items-center justify-between">
                    <span>📋 選課代碼快速對照表（部門代碼, 課程代碼）</span>
                  </div>
                  <div className="bg-[#FAF8F5] p-4 rounded-lg border border-[#EAE3D9]">
                    <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
                      {mySchedule.map(c => {
                        const deptCode = c.dept_no || c.deptNo || (c.deptName?.match(/^\d+/)?.[0]) || '311';
                        const cId = `${c.baseId || c.cos_id || ''}${c.classCode || c.cos_class || 'A'}`;
                        const dName = (c.deptName || '').replace(/^\d+\s*/, '') || '';
                        return (
                          <div key={c.id || c.baseId} className="flex justify-between items-center py-1 border-b border-[#EAE3D9]/60">
                            <span className="text-[#3A352F] font-medium">{dName ? `${dName} ` : ''}{c.name}</span>
                            <span className="font-mono font-bold text-[#8B7B6B] tracking-wider ml-2">{deptCode},{cId}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* 2. 純文字代碼清單（單獨獨立一整列，不再與對照表左右雙欄） */}
                <div>
                  <div className="text-sm font-bold text-[#5C5346] mb-2">
                    📄 純文字代碼清單（便於批次快速輸入與核對）：
                  </div>
                  <div className="bg-white p-4 rounded-lg border border-[#EAE3D9]">
                    <div className="font-mono text-sm text-[#3A352F] font-bold tracking-wider leading-relaxed whitespace-pre">
                      {mySchedule.map(c => {
                        const deptCode = c.dept_no || c.deptNo || (c.deptName?.match(/^\d+/)?.[0]) || '311';
                        const cId = `${c.baseId || c.cos_id || ''}${c.classCode || c.cos_class || 'A'}`;
                        return `${deptCode},${cId}`;
                      }).join('\n')}
                    </div>
                  </div>
                </div>

              </div>
            )}
          </div>

          <div className="mt-8 pt-4 border-t border-[#EAE3D9] text-xs text-[#A89F91] text-right">
            元智大學 {academicTerm.academicYear} 學年度第 {academicTerm.semester} 學期 · 模擬排課系統
          </div>
        </div>
      </div>

      {/* Page 3+: Course Syllabus Details (Crawled Data) */}
      {mySchedule.map((course, idx) => {
        const courseKey = `${course.baseId || course.cos_id}_${course.classCode || course.cos_class || 'A'}`;
        const details = courseDetailsMap[courseKey] || courseDetailsMap[course.id];
        if (!details) return null;

        return (
          <div key={`details-${courseKey}`} id={`export-page-details-${idx}`} className="bg-[#FAF8F5] p-12">
            <div className="bg-white border border-[#EAE3D9] rounded-lg p-8 shadow-sm min-h-[1400px] flex flex-col gap-6">
              
              <div className="border-b-2 border-[#8B7B6B] pb-4 flex items-start gap-3">
                <IconLogo className="shrink-0 text-[#8B7B6B]" style={{ width: '36px', height: '36px' }} />
                <div className="flex-1 flex justify-between items-start gap-4">
                  <div>
                    <h2 className="text-2xl font-bold text-[#5C5346] mb-1">
                      {course.name} 
                      <span className="text-lg text-[#8B7B6B] font-normal ml-2">
                        {course.baseId || course.cos_id} ({course.classCode || course.cos_class || 'A'})
                      </span>
                    </h2>
                    <p className="text-sm text-[#5C5346] mt-1">
                      {details.deptClass || course.deptName || ''} | 授課教師：{course.teacher || '教師未定'} | 學分：{course.credits || course.credit || 0}
                    </p>
                  </div>
                  <span className="text-xs bg-[#F2ECE4] text-[#5C5346] px-2.5 py-1 rounded border border-[#EAE3D9] font-medium shrink-0">
                    課程大綱詳細內容
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-8 items-start">
                
                {/* Left Column: Weekly Schedule */}
                <div className="flex flex-col gap-3">
                  <h3 className="text-lg font-bold text-[#5C5346] border-l-4 border-[#8B7B6B] pl-2.5">
                    📅 課程進度
                  </h3>
                  <table className="w-full border-collapse border border-[#EAE3D9] text-xs">
                    <thead className="bg-[#F9F7F1]">
                      <tr>
                        <th className="border border-[#EAE3D9] p-2 w-[55px] text-center text-[#5C5346]">週次</th>
                        <th className="border border-[#EAE3D9] p-2 text-left text-[#5C5346]">進度內容與主題</th>
                      </tr>
                    </thead>
                    <tbody>
                      {details.schedule && details.schedule.length > 0 ? (
                        details.schedule.map((item, i) => (
                          <tr key={i} className="bg-white">
                            <td className="border border-[#EAE3D9] p-2 text-center font-bold text-[#8B7B6B]">{item.week}</td>
                            <td className="border border-[#EAE3D9] p-2 text-[#5C5346] whitespace-pre-wrap">{item.content}</td>
                          </tr>
                        ))
                      ) : (
                        <tr><td colSpan="2" className="p-4 text-center text-[#A89F91]">無課程進度資料</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Right Column: Grading Criteria */}
                <div className="flex flex-col gap-6">
                  
                  {/* Fixed Grading */}
                  <div className="flex flex-col gap-3">
                    <h3 className="text-lg font-bold text-[#5C5346] border-l-4 border-[#8B7B6B] pl-2.5">
                      📊 成績計算 - 固定項目
                    </h3>
                    <table className="w-full border-collapse border border-[#EAE3D9] text-xs">
                      <thead className="bg-[#F9F7F1]">
                        <tr>
                          <th className="border border-[#EAE3D9] p-2 text-left text-[#5C5346]">評量項目</th>
                          <th className="border border-[#EAE3D9] p-2 w-[85px] text-center text-[#5C5346]">期中權重</th>
                          <th className="border border-[#EAE3D9] p-2 w-[85px] text-center text-[#5C5346]">總成績權重</th>
                        </tr>
                      </thead>
                      <tbody>
                        {details.fixedGrading && details.fixedGrading.length > 0 ? (
                          details.fixedGrading.map((item, i) => (
                            <tr key={i} className="bg-white">
                              <td className="border border-[#EAE3D9] p-2 text-[#5C5346]">{item.item}</td>
                              <td className="border border-[#EAE3D9] p-2 text-center font-semibold text-[#8B7B6B]">{item.midtermWeight || '-'}</td>
                              <td className="border border-[#EAE3D9] p-2 text-center font-semibold text-[#8B7B6B]">{item.finalWeight || '-'}</td>
                            </tr>
                          ))
                        ) : (
                          <tr><td colSpan="3" className="p-4 text-center text-[#A89F91]">無固定項目資料</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Custom Grading */}
                  {details.customGrading && details.customGrading.length > 0 && (
                    <div className="flex flex-col gap-3">
                      <h3 className="text-lg font-bold text-[#5C5346] border-l-4 border-[#8B7B6B] pl-2.5">
                        📝 成績計算 - 自訂項目
                      </h3>
                      <table className="w-full border-collapse border border-[#EAE3D9] text-xs">
                        <thead className="bg-[#F9F7F1]">
                          <tr>
                            <th className="border border-[#EAE3D9] p-2 text-left text-[#5C5346]">評量項目</th>
                            <th className="border border-[#EAE3D9] p-2 w-[85px] text-center text-[#5C5346]">期中權重</th>
                            <th className="border border-[#EAE3D9] p-2 w-[85px] text-center text-[#5C5346]">總成績權重</th>
                          </tr>
                        </thead>
                        <tbody>
                          {details.customGrading.map((item, i) => (
                            <tr key={i} className="bg-white">
                              <td className="border border-[#EAE3D9] p-2 text-[#5C5346]">{item.item}</td>
                              <td className="border border-[#EAE3D9] p-2 text-center font-semibold text-[#8B7B6B]">{item.midtermWeight || '-'}</td>
                              <td className="border border-[#EAE3D9] p-2 text-center font-semibold text-[#8B7B6B]">{item.finalWeight || '-'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                </div>

              </div>

              <div className="mt-auto text-xs text-[#A89F91] text-right border-t border-[#EAE3D9] pt-3 flex justify-between items-center">
                <span>元智大學 {termLabel} 模擬排課</span>
                <span>課程大綱來源：<a href={details.url} className="underline text-[#8B7B6B]" target="_blank" rel="noreferrer">YZU Portal 官方課綱</a></span>
              </div>

            </div>
          </div>
        );
      })}

    </div>
  );
}
