import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { X, Copy, Check, QrCode, Smartphone, Loader2, Zap } from 'lucide-react';
import toast from 'react-hot-toast';

export default function QRCodeModal({ shareUrl, onClose, scheduleName, courseCount, totalCredits }) {
  const [qrImageUrl, setQrImageUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (shareUrl) {
      setLoading(true);
      QRCode.toDataURL(shareUrl, {
        width: 360,
        margin: 1,
        color: {
          dark: '#2A2520',
          light: '#FFFFFF'
        },
        errorCorrectionLevel: 'L'
      })
      .then(url => {
        setQrImageUrl(url);
        setLoading(false);
      })
      .catch(err => {
        console.error('QR Code generation failed:', err);
        setLoading(false);
      });
    }
  }, [shareUrl]);

  const copyToClipboard = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      toast.success('已複製課表分享連結！', {
        style: { background: '#FAF8F5', color: '#3A352F', border: '1px solid #EAE3D9' }
      });
      setTimeout(() => setCopied(false), 3000);
    } catch {
      toast.error('複製失敗，請手動複製連結');
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
      <div 
        className="absolute inset-0 bg-[#3A352F]/60 backdrop-blur-sm animate-in fade-in duration-300"
        onClick={onClose}
      />
      
      <div className="relative bg-[#FAF8F5] rounded-2xl shadow-2xl border border-[#D9CFC1] p-6 md:p-8 w-full max-w-md animate-in fade-in zoom-in-95 duration-300 text-[#3A352F] z-10 flex flex-col items-center">
        
        <button 
          onClick={onClose}
          className="absolute top-4 right-4 text-[#A89F91] hover:text-[#3A352F] transition-colors p-1.5 rounded-full hover:bg-black/5"
        >
          <X size={20} />
        </button>

        <div className="flex items-center gap-2 mb-1">
          <div className="p-2 bg-[#8B7B6B] text-white rounded-lg shadow-sm">
            <QrCode size={22} />
          </div>
          <h3 className="text-xl font-bold text-[#3A352F]">分享課表 QR Code</h3>
        </div>

        <p className="text-xs md:text-sm text-[#7A7268] text-center mb-4">
          使用其他裝置相機直接掃描，即可一秒同步課表
        </p>

        {/* 課表資訊簡卡 */}
        <div className="w-full bg-white border border-[#EAE3D9] rounded-xl p-3 mb-4 flex justify-between items-center text-xs md:text-sm">
          <div>
            <span className="text-[#A89F91] block text-[11px]">分享課表</span>
            <strong className="text-[#3A352F] font-bold">{scheduleName}</strong>
          </div>
          <div className="text-right">
            <span className="text-[#A89F91] block text-[11px]">課程與學分</span>
            <strong className="text-[#8B7B6B]">{courseCount} 門課 · {totalCredits} 學分</strong>
          </div>
        </div>

        {/* QR Code 圖片區（超大方塊、超粗線條、秒速識別） */}
        <div className="bg-white p-4 rounded-2xl shadow-inner border border-[#EAE3D9] mb-4 flex items-center justify-center min-w-[270px] min-h-[270px]">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 text-[#A89F91] py-16">
              <Loader2 className="animate-spin text-[#8B7B6B]" size={30} />
              <span className="text-xs">正在生成極簡 QR Code...</span>
            </div>
          ) : qrImageUrl ? (
            <img 
              src={qrImageUrl} 
              alt="課表分享 QR Code" 
              className="w-[250px] h-[250px] md:w-[260px] md:h-[260px] object-contain rounded-lg block" 
            />
          ) : (
            <div className="text-center text-xs text-[#9C5A5A] py-16">
              生成失敗，請使用下方複製連結按鈕
            </div>
          )}
        </div>

        {/* 提示步驟 */}
        <div className="w-full bg-[#F2ECE4]/60 border border-[#EAE3D9] rounded-xl p-3 mb-4 text-xs text-[#5C5346] flex items-start gap-2">
          <Smartphone size={18} className="text-[#8B7B6B] shrink-0 mt-0.5" />
          <span>另一台裝置掃描開啟後，會提示您選擇<strong>【合併新增為新工作表】</strong>或<strong>【覆蓋現有課表】</strong>。</span>
        </div>

        {/* 複製連結按鈕 */}
        <button 
          onClick={copyToClipboard}
          className="w-full py-2.5 px-4 bg-[#8B7B6B] hover:bg-[#736354] text-white rounded-xl font-medium text-sm flex items-center justify-center gap-2 transition-colors shadow-sm"
        >
          {copied ? <Check size={18} /> : <Copy size={18} />}
          {copied ? '連結已複製到剪貼簿！' : '複製分享連結 (URL)'}
        </button>

      </div>
    </div>
  );
}
