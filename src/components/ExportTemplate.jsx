import React from 'react';
import { days, timeSlots, formatTimes, getDepartmentInfo } from '../data';
import courseDetails from '../courseDetails.json';
import IconLogo from './IconLogo';

export default function ExportTemplate({ mySchedule }) {
  const currentDate = new Date().toLocaleDateString('zh-TW', { year: 'numeric', month: 'long', day: 'numeric' });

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
              <h1 className="text-3xl font-bold text-[#5C5346] m-0" style={{ display: 'inline-block', verticalAlign: 'middle' }}>元智大學 模擬排課系統</h1>
            </div>
          <p className="text-lg text-[#8B7B6B]">匯出日期：{currentDate}</p>
          <p className="text-sm text-[#9C5A5A] mt-2 font-bold">此系統僅供參考，實際課程請以元智大學教務處公告為準</p>
        </div>

        <div className="bg-white border border-[#EAE3D9] rounded-lg overflow-hidden shadow-sm">
        <table className="w-full border-collapse text-center table-fixed">
          <thead className="bg-[#F9F7F1]">
            <tr>
              <th className="border-b border-r border-[#EAE3D9] text-[#5C5346] py-4 w-[100px] font-medium text-xl">
                節次
              </th>
              {days.map(day => (
                <th key={day} className="border-b border-r border-[#EAE3D9] text-[#5C5346] py-4 font-medium text-xl">
                  {day}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {timeSlots.map(slot => (
              <tr key={slot.num}>
                <td className="border-b border-r border-[#EAE3D9] bg-[#FDFBF7] py-3 px-1 text-center">
                  <div className="text-[#3A352F] font-bold text-xl mb-1">{slot.num}</div>
                  <div className="text-base text-[#A89F91]">{slot.label}</div>
                </td>
                {days.map((day, dIdx) => {
                  const code = (dIdx + 1) * 100 + slot.num;
                  const coursesInCell = mySchedule.filter(c => c.times.includes(code));
                  
                  return (
                    <td key={code} className="border-b border-r border-[#EAE3D9] p-0 relative h-28 align-middle bg-white">
                      {coursesInCell.map(course => (
                        <div 
                          key={course.id}
                          className={`absolute inset-0 ${course.colorClass} border m-[2px] p-2 flex flex-col justify-center items-center text-base leading-normal`}
                        >
                          <div className="font-bold mb-1 text-lg w-full text-center break-words whitespace-normal" style={{ lineHeight: '1.4', paddingBottom: '2px' }}>{course.name}</div>
                          <div className="text-base opacity-90 w-full text-center break-words whitespace-normal" style={{ lineHeight: '1.4', paddingBottom: '2px' }}>{course.teacher}</div>
                        </div>
                      ))}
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
        <div className="bg-white border border-[#EAE3D9] rounded-lg p-6 shadow-sm min-h-[1000px]">
          <h2 className="text-xl font-bold mb-4 text-[#5C5346] border-l-4 border-[#8B7B6B] pl-3 flex items-center">
            <IconLogo className="mr-3 shrink-0 text-[#8B7B6B]" style={{ width: '28px', height: '28px' }} />
            <span>已選課程明細 ({mySchedule.length} 門)</span>
            <span className="ml-4">總學分 : {mySchedule.reduce((sum, c) => sum + (c.credits || 0), 0)}</span>
          </h2>
        <div className="grid grid-cols-2 gap-4">
          {mySchedule.map(course => (
            <div key={course.id} className="flex flex-col p-3 border border-[#EAE3D9] rounded bg-[#FDFBF7]">
              <div className="font-bold text-lg text-[#3A352F] mb-2">{course.name} <span className="text-sm font-normal text-[#8B7B6B] ml-2">{course.type}</span></div>
              <div className="grid grid-cols-2 gap-y-1 text-sm text-[#5C5346]">
                <div><span className="text-[#A89F91]">教師：</span>{course.teacher}</div>
                <div><span className="text-[#A89F91]">學分：</span>{course.credits}</div>
                <div className="col-span-2"><span className="text-[#A89F91]">代碼：</span>{course.baseId}{course.classCode ? ` (${course.classCode})` : ''}</div>
                <div className="col-span-2"><span className="text-[#A89F91]">時間：</span>{formatTimes(course.times)}</div>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-8">
          <div className="flex flex-col gap-1">
            {mySchedule.map(course => {
              const deptInfo = getDepartmentInfo(course);
              const originalCode = `${course.baseId}${course.classCode === 'AB' ? 'A' : (course.classCode || '')}`;
              return <div key={`list1-${course.id}`} className="text-[#5C5346]">{deptInfo.code},{originalCode}</div>;
            })}
          </div>
          <div className="flex flex-col gap-1 mt-4">
            {mySchedule.map(course => (
              <div key={`list2-${course.id}`} className="text-[#5C5346]">{course.name}</div>
            ))}
          </div>
        </div>
      </div>
      </div>

      {/* Page 3+: Course Details from Web Scraper */}
      {mySchedule.map((course, idx) => {
        const details = courseDetails[course.id];
        if (!details) return null;
        
        return (
          <div key={`details-${course.id}`} id={`export-page-details-${idx}`} className="bg-[#FAF8F5] p-12">
            <div className="bg-white border border-[#EAE3D9] rounded-lg p-6 shadow-sm min-h-[1600px] flex flex-col gap-6">
              <div className="border-b-2 border-[#8B7B6B] pb-4 flex items-start gap-3">
                <IconLogo className="shrink-0 text-[#8B7B6B]" style={{ width: '36px', height: '36px' }} />
                <div>
                  <h2 className="text-2xl font-bold text-[#5C5346] mb-1">{course.name} <span className="text-lg text-[#8B7B6B] font-normal ml-2">{course.baseId}{course.classCode ? ` (${course.classCode})` : ''}</span></h2>
                  <p className="text-md text-[#5C5346]">{details.deptClass} | 授課教師：{course.teacher}</p>
                </div>
              </div>
            
            <div className="grid grid-cols-2 gap-6 items-start">
              {/* Left Column: Schedule */}
              <div className="flex flex-col gap-2">
                <h3 className="text-lg font-bold text-[#5C5346] border-l-4 border-[#8B7B6B] pl-2">課程進度</h3>
                <table className="w-full border-collapse border border-[#EAE3D9] text-sm">
                  <thead className="bg-[#F9F7F1]">
                    <tr>
                      <th className="border border-[#EAE3D9] p-2 w-[50px]">週次</th>
                      <th className="border border-[#EAE3D9] p-2 text-left">進度內容</th>
                    </tr>
                  </thead>
                  <tbody>
                    {details.schedule && details.schedule.map((item, i) => (
                      <tr key={i} className="bg-white">
                        <td className="border border-[#EAE3D9] p-2 text-center text-[#8B7B6B]">{item.week}</td>
                        <td className="border border-[#EAE3D9] p-2 text-[#5C5346] whitespace-pre-wrap">{item.content}</td>
                      </tr>
                    ))}
                    {(!details.schedule || details.schedule.length === 0) && (
                      <tr><td colSpan="2" className="p-4 text-center text-[#A89F91]">無課程進度資料</td></tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Right Column: Grading */}
              <div className="flex flex-col gap-6">
                <div className="flex flex-col gap-2">
                  <h3 className="text-lg font-bold text-[#5C5346] border-l-4 border-[#8B7B6B] pl-2">成績計算 - 固定項目</h3>
                  <table className="w-full border-collapse border border-[#EAE3D9] text-sm">
                    <thead className="bg-[#F9F7F1]">
                      <tr>
                        <th className="border border-[#EAE3D9] p-2 text-left">項目名稱</th>
                        <th className="border border-[#EAE3D9] p-2 w-[80px]">期中權重</th>
                        <th className="border border-[#EAE3D9] p-2 w-[80px]">總成績權重</th>
                      </tr>
                    </thead>
                    <tbody>
                      {details.fixedGrading && details.fixedGrading.map((item, i) => (
                        <tr key={i} className="bg-white">
                          <td className="border border-[#EAE3D9] p-2 text-[#5C5346]">{item.item}</td>
                          <td className="border border-[#EAE3D9] p-2 text-center text-[#8B7B6B]">{item.midtermWeight || '-'}</td>
                          <td className="border border-[#EAE3D9] p-2 text-center text-[#8B7B6B]">{item.finalWeight || '-'}</td>
                        </tr>
                      ))}
                      {(!details.fixedGrading || details.fixedGrading.length === 0) && (
                        <tr><td colSpan="3" className="p-4 text-center text-[#A89F91]">無固定項目資料</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-col gap-2">
                  <h3 className="text-lg font-bold text-[#5C5346] border-l-4 border-[#8B7B6B] pl-2">成績計算 - 自訂項目</h3>
                  <table className="w-full border-collapse border border-[#EAE3D9] text-sm">
                    <thead className="bg-[#F9F7F1]">
                      <tr>
                        <th className="border border-[#EAE3D9] p-2 text-left">項目名稱</th>
                        <th className="border border-[#EAE3D9] p-2 w-[80px]">期中權重</th>
                        <th className="border border-[#EAE3D9] p-2 w-[80px]">總成績權重</th>
                      </tr>
                    </thead>
                    <tbody>
                      {details.customGrading && details.customGrading.map((item, i) => (
                        <tr key={i} className="bg-white">
                          <td className="border border-[#EAE3D9] p-2 text-[#5C5346]">{item.item}</td>
                          <td className="border border-[#EAE3D9] p-2 text-center text-[#8B7B6B]">{item.midtermWeight || '-'}</td>
                          <td className="border border-[#EAE3D9] p-2 text-center text-[#8B7B6B]">{item.finalWeight || '-'}</td>
                        </tr>
                      ))}
                      {(!details.customGrading || details.customGrading.length === 0) && (
                        <tr><td colSpan="3" className="p-4 text-center text-[#A89F91]">無自訂項目資料</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
              <div className="mt-auto text-sm text-[#A89F91] text-right border-t border-[#EAE3D9] pt-2">
                課程大綱來源：<a href={details.url} className="underline" target="_blank" rel="noreferrer">YZU Portal</a>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
