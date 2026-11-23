// src/new001/i18nV4.js
// 第二批新功能（配色、Google 日曆、評價、回饋、快捷鍵、使用統計）的中英文字（由 i18n.js 合併）。
const plural = (n, one, many) => (Number(n) === 1 ? one : many);

export const zhV4 = {
  colorsItem: '課表配色',
  colorsKicker: '配色',
  colorsSub: '為必修、選修、通識各選一個顏色；只存在這台裝置，匯出的圖片與 PDF 也會套用。',
  colorsCustom: '自訂顏色',
  colorsSample: '範例',
  colorsReset: '恢復預設',

  googleCalendar: '加到 Google 日曆',
  gcalSub: (n, term) => `會在你的 Google 主要日曆建立 ${n} 個每週重複的活動（${term}，18 週，排除國定假日）。`,
  gcalSteps: [
    '按下後會跳出 Google 視窗，請允許本站管理你的日曆活動（只用來建立與刪除本站的課程活動）。',
    '再匯出一次時，會先刪掉之前本站為這個學期建立的活動，不會重複。',
    '每堂課提前 10 分鐘提醒；實際停課與補課以學校公告為準。',
  ],
  gcalGo: '寫入 Google 日曆',
  gcalDone: (added, removed) => `已寫入 ${added} 個活動${removed ? `（先移除舊的 ${removed} 個）` : ''}。`,
  gcalCancelled: '已取消。',

  ratingTitle: '課程評價',
  ratingSignIn: '登入後可以看到同學的評價並評分。',
  ratingNone: '還沒有人評價。',
  ratingSummary: (avg, n) => `★ ${avg}（${n} 人）`,
  ratingYours: '你的評分',
  ratingStar: (n) => `${n} 顆星`,
  ratingTags: { interesting: '有趣', practical: '實用', gradingFair: '給分公道', loadLight: '作業少', loadHeavy: '作業多', attendance: '常點名' },
  ratingNote: '匿名統計（只顯示平均與標籤數），每人每門課一筆，可隨時修改；不收文字留言。',

  feedbackItem: '回報問題・建議',
  feedbackKicker: '回饋',
  feedbackSub: '發現錯誤、課程資料不對，或想要新功能，都可以告訴我們。',
  feedbackKind: '類型',
  feedbackKinds: { bug: '問題', idea: '建議', data: '資料有誤', other: '其他' },
  feedbackPlaceholder: '請描述發生了什麼、在哪個畫面，或你希望的功能……',
  feedbackPrivacy: '會一併送出你的 email（方便回覆）與目前的頁面，只有管理員看得到。',
  feedbackSend: '送出',
  feedbackSent: '已送出，謝謝你的回饋！',
  feedbackSignIn: '請先用 Google 登入再回報（避免垃圾訊息）。',

  statsItem: '使用統計',
  statsKicker: '公開統計',
  statsSub: '本站的匿名總數，不含任何個人資料；每 10 分鐘更新。',
  statsLabels: {
    users: '登入過的帳號', active7d: '7 天內使用', cloudSchedules: '雲端同步的課表', watchers: '追蹤餘額的人',
    watchedCourses: '追蹤中的課', bots: '執行中的選課機器人', seatCourses: '有選課人數的課',
  },
  statsAt: (when) => `統計時間：${when}`,
  statsFailed: '暫時無法取得統計。',

  shortcutsItem: '鍵盤快捷鍵',
  shortcutsKicker: '快捷鍵',
  shortcutSearch: '找課',
  shortcutNewSheet: '新增工作表',
  shortcutImport: '匯入課表',
  shortcutImage: '存成圖片',
  shortcutPdf: '匯出 PDF',
  shortcutShare: '分享連結',
  shortcutHelp: '顯示快捷鍵',
  shortcutClose: '關閉對話框',

  errors: {
    'calendar/forbidden': 'Google 日曆拒絕存取。請確認已允許日曆權限，或稍後再試。',
    'calendar/error': 'Google 日曆暫時無法寫入，請稍後再試。',
    'calendar/no-token': '沒有取得 Google 日曆權限。',
    'auth/popup-blocked': '瀏覽器擋住了 Google 視窗，請允許彈出式視窗後再試。',
  },
};

export const enV4 = {
  colorsItem: 'Timetable colours',
  colorsKicker: 'Colours',
  colorsSub: 'Pick a colour for required, elective and general courses. Saved on this device and used in exported images and PDFs too.',
  colorsCustom: 'Custom colour',
  colorsSample: 'Sample',
  colorsReset: 'Reset',

  googleCalendar: 'Add to Google Calendar',
  gcalSub: (n, term) => `Creates ${n} weekly ${plural(n, 'event', 'events')} in your primary Google Calendar (${term}, 18 weeks, holidays skipped).`,
  gcalSteps: [
    'A Google window asks you to let this site manage calendar events (used only to add and remove these course events).',
    'Exporting again first removes the events this site created for the semester, so nothing is duplicated.',
    'Each class reminds you 10 minutes ahead. Cancelled and make-up classes follow university notices.',
  ],
  gcalGo: 'Add to Google Calendar',
  gcalDone: (added, removed) => `Added ${added} ${plural(added, 'event', 'events')}${removed ? ` (replaced ${removed})` : ''}.`,
  gcalCancelled: 'Cancelled.',

  ratingTitle: 'Course rating',
  ratingSignIn: 'Sign in to see classmates’ ratings and rate this course.',
  ratingNone: 'No ratings yet.',
  ratingSummary: (avg, n) => `★ ${avg} (${n})`,
  ratingYours: 'Your rating',
  ratingStar: (n) => `${n} ${plural(n, 'star', 'stars')}`,
  ratingTags: { interesting: 'Interesting', practical: 'Practical', gradingFair: 'Fair grading', loadLight: 'Light workload', loadHeavy: 'Heavy workload', attendance: 'Takes attendance' },
  ratingNote: 'Anonymous totals only (average and tag counts). One rating per person per course; change it any time. No written comments.',

  feedbackItem: 'Report a problem · suggest',
  feedbackKicker: 'Feedback',
  feedbackSub: 'Found a bug, wrong course data, or want a feature? Tell us.',
  feedbackKind: 'Type',
  feedbackKinds: { bug: 'Problem', idea: 'Idea', data: 'Wrong data', other: 'Other' },
  feedbackPlaceholder: 'What happened, on which screen, or what would you like…',
  feedbackPrivacy: 'Your email (so we can reply) and the current page are sent with it. Only the admin can read it.',
  feedbackSend: 'Send',
  feedbackSent: 'Sent. Thank you!',
  feedbackSignIn: 'Please sign in with Google first (to avoid spam).',

  statsItem: 'Usage statistics',
  statsKicker: 'Public stats',
  statsSub: 'Anonymous totals for this site, no personal data. Updated every 10 minutes.',
  statsLabels: {
    users: 'Accounts signed in', active7d: 'Active in 7 days', cloudSchedules: 'Schedules synced', watchers: 'People watching seats',
    watchedCourses: 'Courses watched', bots: 'Course bots running', seatCourses: 'Courses with seat counts',
  },
  statsAt: (when) => `As of ${when}`,
  statsFailed: 'Statistics are unavailable right now.',

  shortcutsItem: 'Keyboard shortcuts',
  shortcutsKicker: 'Shortcuts',
  shortcutSearch: 'Search courses',
  shortcutNewSheet: 'New worksheet',
  shortcutImport: 'Import schedule',
  shortcutImage: 'Save as image',
  shortcutPdf: 'Export PDF',
  shortcutShare: 'Share link',
  shortcutHelp: 'Show shortcuts',
  shortcutClose: 'Close dialog',

  errors: {
    'calendar/forbidden': 'Google Calendar refused access. Make sure you allowed calendar access, or try again later.',
    'calendar/error': 'Google Calendar couldn’t be updated. Please try again later.',
    'calendar/no-token': 'Google Calendar access wasn’t granted.',
    'auth/popup-blocked': 'The browser blocked the Google window. Allow pop-ups and try again.',
  },
};
