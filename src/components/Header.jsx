import { useState, useRef } from 'react';
import { Download, Trash2, Upload, FileJson, Image, FileText, ChevronDown, Calendar } from 'lucide-react';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import toast from 'react-hot-toast';
import { createRoot } from 'react-dom/client';
import ExportTemplate from './ExportTemplate';
import IconLogo from './IconLogo';

export default function Header({ onClear, mySchedule, importSchedule }) {
  const [showExportMenu, setShowExportMenu] = useState(false);
  const fileInputRef = useRef(null);

  const captureElement = async (selector, rootElement) => {
    const element = rootElement.querySelector(selector);
    if (!element) return null;
    return await html2canvas(element, { scale: 2, useCORS: true });
  };

  const captureAll = async () => {
    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.top = '-9999px';
    container.style.left = '-9999px';
    document.body.appendChild(container);

    const root = createRoot(container);
    root.render(<ExportTemplate mySchedule={mySchedule} />);

    await document.fonts.ready;
    await new Promise(resolve => setTimeout(resolve, 800)); 

    const rootCanvas = await captureElement('#export-template-root', container);
    const page1Canvas = await captureElement('#export-page-1', container);
    const page2Canvas = await captureElement('#export-page-2', container);
    
    const detailPagesCanvases = [];
    for (let i = 0; i < mySchedule.length; i++) {
      const pageCanvas = await captureElement(`#export-page-details-${i}`, container);
      if (pageCanvas) {
        detailPagesCanvases.push(pageCanvas);
      }
    }

    root.unmount();
    document.body.removeChild(container);
    
    return { rootCanvas, page1Canvas, page2Canvas, detailPagesCanvases };
  };

  const exportPNG = async () => {
    setShowExportMenu(false);
    const fileName = window.prompt("請輸入檔案名稱", "yzu-schedule");
    if (!fileName) return;

    const toastId = toast.loading('正在匯出圖片...', { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
    try {
      const { page1Canvas } = await captureAll();
      const link = document.createElement('a');
      link.download = `${fileName}.png`;
      link.href = page1Canvas.toDataURL('image/png');
      link.click();
      toast.success('圖片匯出成功！', { id: toastId, style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
    } catch (error) {
      console.error(error);
      toast.error('匯出失敗', { id: toastId, style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
    }
  };

  const exportPDF = async () => {
    setShowExportMenu(false);
    const fileName = window.prompt("請輸入檔案名稱", "yzu-schedule");
    if (!fileName) return;

    const toastId = toast.loading('正在產生 PDF...', { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
    try {
      const { page1Canvas, page2Canvas, detailPagesCanvases } = await captureAll();
      
      const pdf = new jsPDF('p', 'mm', 'a4');
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();
      
      // Page 1
      const p1Img = page1Canvas.toDataURL('image/jpeg', 0.95);
      const p1Height = (page1Canvas.height * pdfWidth) / page1Canvas.width;
      pdf.addImage(p1Img, 'JPEG', 0, 0, pdfWidth, p1Height);
      
      // Page 2 (and onwards if very long)
      if (page2Canvas) {
        const p2Img = page2Canvas.toDataURL('image/jpeg', 0.95);
        const p2ImgHeight = (page2Canvas.height * pdfWidth) / page2Canvas.width;
        
        let heightLeft = p2ImgHeight;
        let yOffset = 0;
        
        pdf.addPage();
        pdf.addImage(p2Img, 'JPEG', 0, yOffset, pdfWidth, p2ImgHeight);
        heightLeft -= pdfHeight;
        
        while (heightLeft > 0) {
          yOffset -= pdfHeight;
          pdf.addPage();
          pdf.addImage(p2Img, 'JPEG', 0, yOffset, pdfWidth, p2ImgHeight);
          heightLeft -= pdfHeight;
        }
      }
      
      // Course Details Pages
      if (detailPagesCanvases && detailPagesCanvases.length > 0) {
        for (const dCanvas of detailPagesCanvases) {
          const dImg = dCanvas.toDataURL('image/jpeg', 0.95);
          const dImgHeight = (dCanvas.height * pdfWidth) / dCanvas.width;
          
          let heightLeft = dImgHeight;
          let yOffset = 0;
          
          pdf.addPage();
          pdf.addImage(dImg, 'JPEG', 0, yOffset, pdfWidth, dImgHeight);
          heightLeft -= pdfHeight;
          
          while (heightLeft > 0) {
            yOffset -= pdfHeight;
            pdf.addPage();
            pdf.addImage(dImg, 'JPEG', 0, yOffset, pdfWidth, dImgHeight);
            heightLeft -= pdfHeight;
          }
        }
      }
      
      let pdfBlob = pdf.output('blob');
      
      const jsonString = JSON.stringify(mySchedule);
      const marker = "\n###YZU_SCHEDULE_DATA###\n";
      const endMarker = "\n###YZU_SCHEDULE_DATA_END###\n";
      
      const blobWithData = new Blob([pdfBlob, marker, jsonString, endMarker], { type: 'application/pdf' });
      
      const url = URL.createObjectURL(blobWithData);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${fileName}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
      
      toast.success('PDF 匯出成功！', { id: toastId, style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
    } catch (error) {
      console.error(error);
      toast.error('匯出失敗', { id: toastId, style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
    }
  };

  const exportICS = () => {
    setShowExportMenu(false);
    if (mySchedule.length === 0) {
      toast.error('目前課表無任何課程可匯出。', { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
      return;
    }
    const fileName = window.prompt("請輸入檔案名稱", "yzu-schedule");
    if (!fileName) return;

    const timeMap = {
      1: { start: '081000', end: '090000' },
      2: { start: '091000', end: '100000' },
      3: { start: '101000', end: '110000' },
      4: { start: '111000', end: '120000' },
      5: { start: '121000', end: '130000' },
      6: { start: '131000', end: '140000' },
      7: { start: '141000', end: '150000' },
      8: { start: '151000', end: '160000' },
      9: { start: '161000', end: '170000' },
      10: { start: '171000', end: '180000' },
      11: { start: '183000', end: '192000' },
      12: { start: '193000', end: '202000' },
      13: { start: '203000', end: '212000' }
    };

    // Calculate next occurrence date for days Mon(1) to Fri(5)
    const today = new Date();
    const currentDay = today.getDay(); // 0 is Sunday, 1 is Monday...

    let icsContent = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//YZU Class Schedule//ZH-TW',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:元智大學課表'
    ];

    mySchedule.forEach(course => {
      if (!course.times || course.times.length === 0) return;

      // Group contiguous periods on the same day
      const daySlots = {};
      course.times.forEach(t => {
        const d = Math.floor(t / 100);
        const s = t % 100;
        if (!daySlots[d]) daySlots[d] = [];
        daySlots[d].push(s);
      });

      Object.entries(daySlots).forEach(([dStr, slots]) => {
        const d = parseInt(dStr, 10);
        slots.sort((a, b) => a - b);
        
        const firstSlot = slots[0];
        const lastSlot = slots[slots.length - 1];
        if (!timeMap[firstSlot] || !timeMap[lastSlot]) return;

        // Calculate start date for this weekday
        let dayDiff = d - currentDay;
        if (dayDiff < 0) dayDiff += 7;
        const eventDate = new Date(today);
        eventDate.setDate(today.getDate() + dayDiff);
        
        const y = eventDate.getFullYear();
        const m = String(eventDate.getMonth() + 1).padStart(2, '0');
        const dt = String(eventDate.getDate()).padStart(2, '0');
        const dateStr = `${y}${m}${dt}`;

        const dtStart = `${dateStr}T${timeMap[firstSlot].start}`;
        const dtEnd = `${dateStr}T${timeMap[lastSlot].end}`;
        const uid = `${course.id}-${d}-${firstSlot}@yzu.edu.tw`;

        icsContent.push(
          'BEGIN:VEVENT',
          `UID:${uid}`,
          `DTSTAMP:${dateStr}T000000Z`,
          `DTSTART;TZID=Asia/Taipei:${dtStart}`,
          `DTEND;TZID=Asia/Taipei:${dtEnd}`,
          'RRULE:FREQ=WEEKLY;COUNT=18',
          `SUMMARY:${course.name}`,
          `DESCRIPTION:授課教師: ${course.teacher}\\n課號: ${course.baseId} (${course.classCode})\\n學分: ${course.credits}`,
          'STATUS:CONFIRMED',
          'END:VEVENT'
        );
      });
    });

    icsContent.push('END:VCALENDAR');
    const blob = new Blob([icsContent.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${fileName}.ics`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success('行事曆 (.ics) 匯出成功！', { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
  };

  const exportJSON = () => {
    setShowExportMenu(false);
    const fileName = window.prompt("請輸入檔案名稱", "yzu-schedule");
    if (!fileName) return;

    const jsonString = JSON.stringify(mySchedule, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${fileName}.json`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success('資料匯出成功！', { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
  };

  const handleImport = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        let content = event.target.result;
        
        if (file.name.endsWith('.pdf')) {
            const startMarker = "###YZU_SCHEDULE_DATA###";
            const endMarker = "###YZU_SCHEDULE_DATA_END###";
            const startIndex = content.lastIndexOf(startMarker);
            const endIndex = content.lastIndexOf(endMarker);
            
            if (startIndex !== -1 && endIndex !== -1 && startIndex < endIndex) {
                const jsonStr = content.substring(startIndex + startMarker.length, endIndex).trim();
                const data = JSON.parse(jsonStr);
                importSchedule(data);
            } else {
                toast.error('此 PDF 檔案不包含可識別的課表資料。', { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
            }
        } else {
            const data = JSON.parse(content);
            importSchedule(data);
        }
      } catch {
        toast.error('讀取檔案失敗。格式可能不正確。', { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
      }
    };
    
    reader.readAsText(file);
    e.target.value = null;
  };

  const totalCredits = mySchedule.reduce((sum, c) => sum + c.credits, 0);

  return (
    <header className="bg-[#FAF8F5] text-[#3A352F] p-3 md:p-4 border-b border-[#EAE3D9] flex justify-between items-center shrink-0 relative z-[70] gap-2">
      <div className="flex items-center gap-2 md:gap-4">
        <h1 className="text-base md:text-xl font-bold flex items-center gap-1.5 md:gap-2">
          <IconLogo className="h-6 w-6 md:h-7 md:w-7 text-[#8B7B6B] shrink-0" />
          <span className="leading-tight md:leading-normal whitespace-nowrap">
            元智大學<br className="block md:hidden" />
            <span className="hidden md:inline"> </span>
            排課系統
          </span>
        </h1>
        <div className="bg-[#EAE3D9]/50 px-2 py-1 md:px-3 md:py-1.5 rounded text-xs md:text-sm font-bold text-[#5C5346] border border-[#D9CFC1] whitespace-nowrap flex flex-col md:flex-row items-center md:gap-1">
          <span className="text-[10px] md:text-xs font-normal text-[#7A7268]">已選</span>
          <span>{totalCredits} 學分</span>
        </div>
      </div>
      
      <div className="flex gap-1.5 md:gap-2 items-center flex-wrap justify-end">
        
        {/* Course Schedule Link */}
        <a 
          href="https://www.yzu.edu.tw/admin/aa/files/Curriculum/115-1%E9%81%B8%E8%AA%B2%E6%99%82%E9%96%93%E8%A1%A8.pdf"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1.5 bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white p-1.5 md:px-3 md:py-1.5 rounded text-xs md:text-sm transition-colors duration-300"
          title="選課時間表"
        >
          <Calendar size={16} /> <span className="hidden md:inline">時間表</span>
        </a>

        {/* Import Button */}
        <div>
          <input 
            type="file" 
            ref={fileInputRef} 
            onChange={handleImport} 
            accept=".json,.pdf" 
            className="hidden" 
          />
          <button 
            onClick={() => fileInputRef.current.click()} 
            className="flex items-center gap-1.5 bg-transparent border border-[#6B8B7B] text-[#6B8B7B] hover:bg-[#6B8B7B] hover:text-white p-1.5 md:px-3 md:py-1.5 rounded text-xs md:text-sm transition-colors duration-300"
            title="匯入課表"
          >
            <Upload size={16} /> <span className="hidden lg:inline">匯入</span>
          </button>
        </div>

        {/* Export Dropdown */}
        <div className="relative">
          <button 
            onClick={() => setShowExportMenu(!showExportMenu)} 
            className="flex items-center gap-1.5 bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white p-1.5 md:px-3 md:py-1.5 rounded text-xs md:text-sm transition-colors duration-300"
            title="匯出課表"
          >
            <Download size={16} /> <span className="hidden lg:inline">匯出</span> <ChevronDown size={14} className="hidden md:block" />
          </button>
          
          {showExportMenu && (
            <div className="absolute right-0 mt-2 w-48 bg-white rounded-md shadow-lg border border-[#EAE3D9] z-[70]">
              <div className="py-1">
                <button onClick={exportPNG} className="flex items-center gap-3 px-4 py-3 text-sm text-[#5C5346] hover:bg-[#F9F7F1] w-full text-left transition-colors">
                  <Image size={16} className="text-[#8B7B6B]" /> 匯出為 PNG 圖片
                </button>
                <button onClick={exportPDF} className="flex items-center gap-3 px-4 py-3 text-sm text-[#5C5346] hover:bg-[#F9F7F1] w-full text-left transition-colors border-t border-[#EAE3D9]">
                  <FileText size={16} className="text-[#8B7B6B]" /> 匯出為 PDF 文件
                </button>
                <button onClick={exportICS} className="flex items-center gap-3 px-4 py-3 text-sm text-[#5C5346] hover:bg-[#F9F7F1] w-full text-left transition-colors border-t border-[#EAE3D9]">
                  <Calendar size={16} className="text-[#8B7B6B]" /> 匯出至行事曆 (.ics)
                </button>
                <button onClick={exportJSON} className="flex items-center gap-3 px-4 py-3 text-sm text-[#5C5346] hover:bg-[#F9F7F1] w-full text-left transition-colors border-t border-[#EAE3D9]">
                  <FileJson size={16} className="text-[#8B7B6B]" /> 匯出為 JSON 資料
                </button>
              </div>
            </div>
          )}
        </div>

        <button onClick={onClear} className="flex items-center gap-1.5 bg-transparent border border-[#9C5A5A] text-[#9C5A5A] hover:bg-[#9C5A5A] hover:text-white p-1.5 md:px-3 md:py-1.5 rounded text-xs md:text-sm transition-colors duration-300" title="清空課表">
          <Trash2 size={16} /> <span className="hidden md:inline">清空</span>
        </button>
      </div>
    </header>
  );
}
