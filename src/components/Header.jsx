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
      } catch (err) {
        toast.error('讀取檔案失敗。格式可能不正確。', { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
      }
    };
    
    reader.readAsText(file);
    e.target.value = null;
  };

  return (
    <header className="bg-[#FAF8F5] text-[#3A352F] p-4 border-b border-[#EAE3D9] flex justify-between items-center shrink-0 relative z-[70]">
      <h1 className="text-lg md:text-2xl font-bold flex items-center gap-2 md:gap-3">
        <IconLogo className="h-7 w-7 md:h-8 md:w-8 text-[#8B7B6B] shrink-0" />
        <span className="leading-tight md:leading-normal">
          元智大學<br className="block md:hidden" />
          <span className="hidden md:inline"> </span>
          模擬排課系統
        </span>
      </h1>
      
      <div className="flex gap-3">
        
        {/* Course Schedule Link */}
        <a 
          href="https://www.yzu.edu.tw/admin/aa/files/Curriculum/115-1%E9%81%B8%E8%AA%B2%E6%99%82%E9%96%93%E8%A1%A8.pdf"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white p-2 md:px-4 md:py-2 rounded text-base transition-colors duration-300"
        >
          <Calendar size={18} /> <span className="hidden md:inline">選課時間表</span>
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
            className="flex items-center gap-2 bg-transparent border border-[#6B8B7B] text-[#6B8B7B] hover:bg-[#6B8B7B] hover:text-white p-2 md:px-4 md:py-2 rounded text-base transition-colors duration-300"
          >
            <Upload size={18} /> <span className="hidden md:inline">匯入課表</span>
          </button>
        </div>

        {/* Export Dropdown */}
        <div className="relative">
          <button 
            onClick={() => setShowExportMenu(!showExportMenu)} 
            className="flex items-center gap-2 bg-transparent border border-[#8B7B6B] text-[#8B7B6B] hover:bg-[#8B7B6B] hover:text-white p-2 md:px-4 md:py-2 rounded text-base transition-colors duration-300"
          >
            <Download size={18} /> <span className="hidden md:inline">匯出</span> <ChevronDown size={16} />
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
                <button onClick={exportJSON} className="flex items-center gap-3 px-4 py-3 text-sm text-[#5C5346] hover:bg-[#F9F7F1] w-full text-left transition-colors border-t border-[#EAE3D9]">
                  <FileJson size={16} className="text-[#8B7B6B]" /> 匯出為 JSON 資料
                </button>
              </div>
            </div>
          )}
        </div>

        <button onClick={onClear} className="flex items-center gap-2 bg-transparent border border-[#9C5A5A] text-[#9C5A5A] hover:bg-[#9C5A5A] hover:text-white p-2 md:px-4 md:py-2 rounded text-base transition-colors duration-300">
          <Trash2 size={18} /> <span className="hidden md:inline">清空</span>
        </button>
      </div>
    </header>
  );
}
