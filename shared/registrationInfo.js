const curriculumFiles = 'https://www.yzu.edu.tw/admin/aa/files/Curriculum/course/';

export const REGISTRATION_115_2 = {
  term: '115-2',
  checkedAt: '2026-11-04',
  sources: {
    timetable: { title: '115-2 官方選課時間表', url: `${curriculumFiles}115-2選課時間表.pdf` },
    rules: { title: '115-2 官方選課注意事項', url: `${curriculumFiles}115-2選課注意事項.pdf` },
    lottery: { title: '115-2 官方電腦抽籤規則', url: `${curriculumFiles}115-2選課電腦抽籤網頁中.pdf` },
    priority: {
      title: '115-2 優選資格公告',
      url: 'https://www.yzu.edu.tw/admin/aa/index.php/tw/news-tw/2349-2026-10-22-10-05-01',
    },
    priorityList: {
      title: '115-2 官方優選資格名單',
      url: 'https://www.yzu.edu.tw/admin/aa/files/1152優選資格名單20261021.pdf',
    },
  },
  priority: {
    requirements: ['114-2 期末所有課程學習問卷', '115-1 期初所有課程學習問卷'],
    queryPath: '個人 Portal → 學習檔案 → 優選資格 → 學期（1152）',
    deadline: '2026-11-05',
    contact: '教務處教學服務組呂小姐・分機 2256・一館七樓 1713 室',
  },
  // R26：學期中的國定假日停課日（行事曆匯出時排除）。實際停課與補課以學校行事曆為準。
  holidays: ['2027-03-01', '2027-04-05', '2027-06-09'],
  events: [
    { id: 'priority-review', title: '優選資格疑義反映截止', startDate: '2026-11-05', audience: '對資格名單有疑義者，請於 115/11/05 前聯繫教學服務組；公告未列截止時刻。', source: 'priority' },
    { id: 'selection-1', title: '第一階段選課', startDate: '2026-11-19', endDate: '2026-11-25', startTime: '12:00', endTime: '12:00', audience: '全校學生；本階段各課程不設人數上限，超額課程另依抽籤結果處理。', source: 'timetable' },
    { id: 'lottery-1-announcement', title: '第一階段抽籤課程公告', startDate: '2026-11-26', audience: '公布優選生須抽籤的超額課程；公告未列發布時刻。', source: 'lottery' },
    { id: 'lottery-1', title: '第一階段電腦抽籤', startDate: '2026-11-27', endDate: '2026-11-30', startTime: '12:00', endTime: '12:00', audience: '僅具優先選課資格學生，且須符合該科目抽籤資格。', source: 'lottery' },
    { id: 'lottery-2-announcement', title: '第二階段抽籤課程公告', startDate: '2026-12-04', audience: '公布全校學生須抽籤之課程；公告未列發布時刻。', source: 'lottery' },
    { id: 'lottery-2', title: '第二階段電腦抽籤', startDate: '2026-12-07', endDate: '2026-12-10', startTime: '12:00', endTime: '12:00', audience: '全校學生，包含第一階段未抽中的優選生。', source: 'lottery' },
    { id: 'selection-2-senior', title: '第二階段優先選課開放', startDate: '2026-12-17', startTime: '12:00', audience: '首日僅大四、大五、延修生、研究所及研修生。', source: 'rules' },
    { id: 'selection-2-all', title: '第二階段全校選課', startDate: '2026-12-18', endDate: '2026-12-23', startTime: '12:00', endTime: '12:00', audience: '大三以下自 12/18 中午起加入；恢復課程人數上限。', source: 'timetable' },
    { id: 'reduced-load', title: '減修申請', startDate: '2027-02-01', endDate: '2027-03-02', startTime: '12:00', endTime: '12:00', audience: 'Portal 申請，經學系主任核准後，仍須自行在選課系統退選。', source: 'timetable' },
    { id: 'selection-3-senior', title: '第三階段優先選課開放', startDate: '2027-02-18', startTime: '12:00', audience: '首日僅大四、大五、延修生、研究所及研修生；同步確認選課清單。', source: 'rules' },
    { id: 'selection-3-all', title: '第三階段全校選課', startDate: '2027-02-19', endDate: '2027-03-02', startTime: '12:00', endTime: '12:00', audience: '大三以下自 2/19 中午起加入；跨系開放條件請查看各課程選課訊息。', source: 'timetable' },
    { id: 'course-problems', title: '選課問題處理申請', startDate: '2027-02-18', endDate: '2027-03-09', startTime: '12:00', endTime: '12:00', audience: '第三階段結束後，僅受理公告所列五種特殊身分或情形。', source: 'rules' },
    { id: 'classes-start', title: '開始上課', startDate: '2027-02-22', audience: '自開學第一天起全程參與課程；未完成加選不構成缺課理由。', source: 'timetable' },
    { id: 'confirmation', title: '選課清單確認截止', startDate: '2027-03-16', startTime: '16:00', audience: '個人 Portal → 教學務 → 選課系統 → 選課清單；有疑問須於截止前洽課務組。', source: 'timetable' },
    { id: 'withdrawal', title: '停修申請', startDate: '2027-04-27', endDate: '2027-05-14', startTime: '12:00', endTime: '12:00', audience: 'Portal → 學習檔案 → 停修；送出後不得更改，停修後仍須達最低修課學分。', source: 'rules' },
  ],
  rules: [
    { title: '預選、抽籤與實際選上', text: '第一階段不限人數，超額選修及通識課須自行點選電腦抽籤。未參與抽籤視同放棄；有優選資格仍須依公告科目及時段操作。', source: 'lottery' },
    { title: '必修配班與額滿名額', text: '請勿任意退選配班必修，退選後無法選回不受理補選。第二、三階段額滿課程退選的名額會延後隨機釋出。', source: 'rules' },
    { title: '學分上下限與超修', text: '大一至大三每學期 16–25 學分，大四 9–25 學分；除大一上外，包含先修課學分。符合前學期平均 80 分以上、學分學程、已申請輔系或雙主修等超修規定並經核可者，最多加 6 學分，依系統核定上限辦理。', source: 'rules' },
    { title: '減修與第三階段截止', text: '減修須先經系主任核准，再自行退課；不得減至零學分，除交換生外至少仍修一門非體育、軍訓必修及服務學習課。超修及減修均須在第三階段內調整完成。', source: 'rules' },
    { title: '衝堂、擋修與跨系', text: '不得修習衝堂課程，須符合先修及系所限制。部分學系在第三階段後兩天開放外系加選，請逐課查看官方選課訊息；模擬排入不代表具備正式加選資格。', source: 'rules' },
    { title: '第三階段後的五種問題處理資格', text: '僅限較晚報到的新生、轉學生及轉系生；第三階段時間異動造成衝堂；課程停開；違反擋修規定無法修習；或有證明的疾病因素。請向開課單位辦理並完成所需簽章。', source: 'rules' },
    { title: '體育與遠距課程', text: '體育為必修零學分，大一採隨班上課，不得參加興趣選課；同學期不得修兩門體育。遠距課程含抵免學分，合計以畢業總學分的一半為限。', source: 'rules' },
    { title: '課程異動與最後確認', text: '時間異動後若造成衝堂，須在該階段刪除其中一門。正式修課結果以 Portal 選課清單為準，請於 116/03/16 16:00 前確認。', source: 'rules' },
  ],
};

// FEATURE-001：管理員在 /admin「選課公告」審核發布的版本（registrationPublished/{學期}）優先於程式內建的資料。
// 網站與 Cloud Run 讀到已發布的版本後呼叫 setPublishedRegistration；沒有發布版本的學期沿用內建資料。
const BUILTIN = { [REGISTRATION_115_2.term]: REGISTRATION_115_2 };
const published = new Map();
const listeners = new Set();

/** 設定（或以 null 清除）某學期已發布的版本；data 必須已經過 shared/registrationSchema.js 的 normalizeRegistration 驗證。 */
export function setPublishedRegistration(termKey, data, meta = {}) {
  if (data) published.set(termKey, { ...data, publishedVersion: meta.version ?? null, publishedAt: meta.publishedAt ?? null });
  else published.delete(termKey);
  for (const listener of listeners) listener(termKey);
}

/** 已發布版本改變時通知（網站用來重新繪製畫面）。回傳取消訂閱的函式。 */
export function onRegistrationChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function builtinRegistration(termKey) {
  return BUILTIN[termKey] || null;
}

export function getRegistrationInfo(term) {
  const key = `${term?.academicYear}-${term?.semester}`;
  return published.get(key) || BUILTIN[key] || null;
}

export function formatRegistrationDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  return `${year - 1911}/${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`;
}

export function registrationEventStatus(event, now = new Date()) {
  const currentDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(now);
  const endDate = event.endDate || event.startDate;
  const endTime = event.endTime || (!event.endDate && event.startTime);
  if (endTime && now >= new Date(`${endDate}T${endTime}:00+08:00`)) return 'ended';
  if (!endTime && currentDate > endDate) return 'ended';
  const start = new Date(`${event.startDate}T${event.startTime || '00:00'}:00+08:00`);
  return now < start ? 'upcoming' : 'active';
}
