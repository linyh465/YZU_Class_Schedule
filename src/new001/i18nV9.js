// src/new001/i18nV9.js
// 第九批修改的文字：選課助手的退選列（和加選分開、但會連動：先退一堂、再加一堂）、啟用前同步 Portal 課表，以及書籤在 Portal 任何一頁都能開到課表。

export const zhV9 = {
  portalBookmarkletSteps: [
    '把下面的「YZU Portal 課表」按鈕拖到瀏覽器的書籤列（電腦版瀏覽器）。',
    '在自己的瀏覽器登入 Portal，在任何一頁點書籤：會自動打開課表頁，載入後再點一次書籤。',
    '課表頁會一次帶回下拉選單裡的每個學期。更早的學期：在 Portal 點「學習檔案 → 歷年成績」，同樣點兩次書籤。',
    '本站會開新分頁顯示找到的課，按「寫入」才會建立各學期的 Portal 課表。',
  ],
  botDropList: '退選列',
  botDropListNote: '和要加選的課衝堂、或同課號不同班的已選課程，會自動放進這裡並「連動」：只有在加選它擋住的課、而且那門課有名額時，才會退掉這門課並立刻加選，一次一門，不會先全部退選再全部加選。加選沒成功會馬上把它加回來。解除連動的課會在每一輪加選之前先退選。',
  botDropListEmpty: '退選列是空的：要加選的課和你目前的課沒有衝堂。',
  botDropLinked: (names) => `連動：加選 ${names} 時（有名額才會）先退這門`,
  botDropAlone: '沒有連動：下一輪加選之前就會退選',
  botDropUnlink: '解除連動',
  botDropUnlinkHint: '改成單獨退選：機器人下一輪加選之前就會退掉這門課，不必等名額。',
  botDropNowHint: '現在就從選課系統退掉這門課（會再確認一次）。',
  botDropAdd: '加入退選列',
  botDropsFirst: (keys) => `加選前先退選：${keys}（有名額才會退）`,
  botPreSynced: (term, count) => `已同步 ${term} 的 Portal 課表（${count} 門課），並重新比對衝堂。`,
  botPreSyncFailed: (message) => `無法同步 Portal 課表（${message}），改用目前的 Portal 課表比對衝堂。`,
  botDropsAdded: (count) => `有 ${count} 門已選的課和要加選的課衝堂，已放進退選列。請確認後再按一次「啟動」。`,
  botDropAloneConfirm: (names) => `啟動後，機器人會在下一輪加選之前退選 ${names}，不會等名額。\n這會真的從選課系統退掉，名額可能被別人選走。確定要啟動嗎？`,
  botStateExtra: { dropped: '已退選', pending: '等待加選', held: '已退選（未排程）', waiting: '等待名額' },
};

export const enV9 = {
  portalBookmarkletSteps: [
    'Drag the "YZU Portal timetable" button below to your bookmarks bar (desktop browsers).',
    'Sign in to the Portal in your own browser and click the bookmark on any Portal page. It opens the timetable page; click the bookmark again once it loads.',
    'The timetable page brings back every semester in its drop-down. For older semesters, open "Learning portfolio → Grades history" and click the bookmark twice the same way.',
    'A new tab shows the courses found; nothing is saved until you press "Save".',
  ],
  botDropList: 'Drop list',
  botDropListNote: 'Courses you already have that clash with a course you want (or are another section of it) are added here and linked. A linked course is dropped only when the course it blocks has a free seat, and the add happens right after, one at a time; nothing is dropped all at once. If the add fails, the dropped course is added back at once. Unlinked courses are dropped before each round of adds.',
  botDropListEmpty: 'The drop list is empty: none of the courses you want clash with your current courses.',
  botDropLinked: (names) => `Linked: dropped first when adding ${names} (only if it has a seat)`,
  botDropAlone: 'Not linked: dropped before the next round of adds',
  botDropUnlink: 'Unlink',
  botDropUnlinkHint: 'Drop it on its own: the bot drops it before the next round of adds, without waiting for a seat.',
  botDropNowHint: 'Drop this course in the registration system now (you will be asked to confirm).',
  botDropAdd: 'Add to drop list',
  botDropsFirst: (keys) => `Drops first: ${keys} (only when there is a seat)`,
  botPreSynced: (term, count) => `Synced the ${term} Portal timetable (${count} courses) and checked clashes again.`,
  botPreSyncFailed: (message) => `Could not sync the Portal timetable (${message}); clashes were checked against the current Portal timetable.`,
  botDropsAdded: (count) => `${count} of your courses clash with courses you want and were added to the drop list. Check it, then press Start again.`,
  botDropAloneConfirm: (names) => `After you start, the bot drops ${names} before the next round of adds, without waiting for a seat.\nThis really drops them in the registration system, and someone else may take the seat. Start now?`,
  botStateExtra: { dropped: 'Dropped', pending: 'Waiting', held: 'Dropped (not scheduled)', waiting: 'Waiting for a seat' },
};
