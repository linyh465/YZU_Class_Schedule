import { useState, useEffect, useRef } from 'react';
import Header from './components/Header';
import Sidebar from './components/Sidebar';
import Timetable from './components/Timetable';
import { colorPalette } from './data';
import toast from 'react-hot-toast';

export default function App() {
  const [mySchedule, setMySchedule] = useState(() => {
    const saved = localStorage.getItem('yzu_mySchedule');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        return [];
      }
    }
    return [];
  });

  useEffect(() => {
    localStorage.setItem('yzu_mySchedule', JSON.stringify(mySchedule));
  }, [mySchedule]);

  const addCourse = (course) => {
    if (mySchedule.find(c => c.id === course.id)) {
      toast.error('此課程已經在您的課表中。', { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
      return;
    }

    // Check conflicts
    for (let current of mySchedule) {
      const conflict = course.times.find(t => current.times.includes(t));
      if (conflict) {
        toast.error(`加選失敗！與已選的【${current.name}】衝堂。`, { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
        return;
      }
    }

    const colorIndex = mySchedule.length % colorPalette.length;
    const courseWithColor = { ...course, colorClass: colorPalette[colorIndex] };
    
    setMySchedule([...mySchedule, courseWithColor]);
    toast.success(`已成功將【${course.name}】排入課表。`, { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
  };

  const removeCourse = (id, name) => {
    setMySchedule(mySchedule.filter(c => c.id !== id));
    toast.success(`已將【${name}】移出課表。`, { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
  };

  const clearSchedule = () => {
    if (window.confirm('確定要清空所有已排課程嗎？')) {
      setMySchedule([]);
      toast.success('課表已清空。', { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
    }
  };

  const importSchedule = (data) => {
    if (Array.isArray(data)) {
      setMySchedule(data);
      toast.success('課表匯入成功！', { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
    } else {
      toast.error('無效的課表檔案格式', { style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' } });
    }
  };

  const [showDisclaimer, setShowDisclaimer] = useState(true);
  const [mobileTab, setMobileTab] = useState('courses');
  const touchStartX = useRef(0);
  const touchEndX = useRef(0);

  const handleTouchStart = (e) => {
    if (e.touches.length !== 1) return;
    if (e.target.closest('#timetable-container')) return;
    touchStartX.current = e.touches[0].clientX;
    touchEndX.current = e.touches[0].clientX;
  };

  const handleTouchMove = (e) => {
    if (e.target.closest('#timetable-container')) return;
    touchEndX.current = e.touches[0].clientX;
  };

  const handleTouchEnd = (e) => {
    if (e.target.closest('#timetable-container')) return;
    const diff = touchStartX.current - touchEndX.current;
    if (Math.abs(diff) > 50) {
      if (diff > 0 && mobileTab === 'courses') {
        setMobileTab('timetable');
      } else if (diff < 0 && mobileTab === 'timetable') {
        setMobileTab('courses');
      }
    }
  };

  return (
    <>
      {showDisclaimer && (
        <div className="fixed inset-0 bg-[#3A352F]/60 z-[100] flex justify-center items-center backdrop-blur-sm p-4">
          <div className="bg-white p-6 md:p-8 rounded-lg shadow-xl max-w-md w-full border border-[#EAE3D9] flex flex-col gap-4">
            <h2 className="text-xl md:text-2xl font-bold text-[#9C5A5A] flex items-center gap-2">
              <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              注意事項
            </h2>
            <p className="text-[#5C5346] leading-relaxed text-base">
              此系統僅為模擬排課用途，供學生參考使用。<br/><br/>
              <strong className="text-[#3A352F]">實際開課狀況與時間，請務必以「元智大學教務處」公告之正式課程安排為準。</strong>
            </p>
            <button 
              onClick={() => setShowDisclaimer(false)}
              className="mt-2 w-full bg-[#8B7B6B] hover:bg-[#736354] text-white py-2.5 rounded font-medium transition-colors text-lg"
            >
              我了解了
            </button>
          </div>
        </div>
      )}
      <div className="bg-[#FAF8F5] text-[#3A352F] h-screen flex flex-col overflow-hidden tracking-wide">
        <Header onClear={clearSchedule} mySchedule={mySchedule} importSchedule={importSchedule} />
        
        {/* Mobile Tab Bar */}
        <div 
          className="lg:hidden flex border-b border-[#EAE3D9] bg-white shrink-0"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          <button 
            className={`flex-1 py-2.5 text-center text-sm font-bold transition-colors ${mobileTab === 'courses' ? 'text-[#8B7B6B] border-b-2 border-[#8B7B6B] bg-[#F9F7F1]' : 'text-[#A89F91]'}`} 
            onClick={() => setMobileTab('courses')}
          >
            待選課程
          </button>
          <button 
            className={`flex-1 py-2.5 text-center text-sm font-bold transition-colors ${mobileTab === 'timetable' ? 'text-[#8B7B6B] border-b-2 border-[#8B7B6B] bg-[#F9F7F1]' : 'text-[#A89F91]'}`} 
            onClick={() => setMobileTab('timetable')}
          >
            課表預覽
          </button>
        </div>

        <main 
          className="flex-1 flex flex-col lg:flex-row overflow-hidden relative"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          <div className={`${mobileTab === 'courses' ? 'flex' : 'hidden'} lg:flex h-full lg:h-auto`}>
            <Sidebar 
              mySchedule={mySchedule} 
              addCourse={addCourse} 
              removeCourse={removeCourse} 
              setMySchedule={setMySchedule}
            />
          </div>
          <div className={`${mobileTab === 'timetable' ? 'flex' : 'hidden'} lg:flex flex-1 w-full h-full lg:h-auto overflow-hidden`}>
            <Timetable 
              mySchedule={mySchedule} 
              removeCourse={removeCourse} 
              addCourse={addCourse}
            />
          </div>
        </main>
      </div>
    </>
  );
}
