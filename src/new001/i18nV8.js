// src/new001/i18nV8.js
// 第八批修改的文字：資安修正 S1～S8（帳密保存須同意、刪除須管理員核准、建立次數限制、App Check、登入撤銷）。

export const zhV8 = {
  // S1：選課機器人帳密的保存與刪除
  botConsent: '我同意伺服器加密保存我的學校帳密，只用來替我登入選課系統；選課期結束後，經管理員核准即刪除，我也可以隨時自行刪除。',
  botConsentRequired: '請先勾選同意保存帳密。',
  botRetention: (date) => `預定刪除時間：${date}（經管理員核准後刪除）`,
  botRetentionApproved: (date) => `預定刪除時間：${date}（管理員已核准，到時自動刪除）`,
  botRetentionDone: '這一期的帳密已依核准刪除。',
  botCredentialsSet: (hint) => `已設定 ${hint}。帳密以伺服器金鑰加密保存，只用來登入選課系統；選課期結束後經管理員核准即刪除，也可以隨時自行刪除。`,
  botCredentialsNote: '帳密以伺服器金鑰（AES-256-GCM，金鑰由 Cloud KMS 保護）加密後保存在雲端，只有選課機器人解得開；驗證碼由伺服器自動辨識。',
  privacyPoints: [
    '未登入時，課表只存在這台裝置。',
    '登入後，課表加密後存在 Google 雲端伺服器，只有你本人可讀寫。',
    '選課助手的帳密須經你同意才會加密保存，只用來登入學校系統；選課期結束後經管理員核准即刪除，你也可以隨時自行刪除。',
    '不放廣告、不使用追蹤分析；可隨時刪除雲端資料。',
  ],
  errors: {
    'quota/exceeded': '建立太多分享連結或邀請了，請一小時後再試。',
    'bot/consent-required': '請先勾選同意保存帳密。',
    'bot/retention-closed': '這一期的選課期已結束，暫時不接受新的帳密。',
    'seats/revoked': '登入已失效（帳號可能已登出或停用），請重新登入。',
    'seats/app-check': '無法驗證這個網頁的來源，請重新整理後再試。',
    'retention/stale': '刪除時間已變更，請重新整理後再核准。',
    'retention/confirm': '份數不符，請重新整理後再確認。',
  },
};

export const enV8 = {
  botConsent: 'I agree that the server stores my school credentials encrypted, used only to sign in to the registration system for me. They are deleted after the registration period once the admin approves, and I can delete them at any time.',
  botConsentRequired: 'Please agree to storing your credentials first.',
  botRetention: (date) => `Scheduled deletion: ${date} (after admin approval)`,
  botRetentionApproved: (date) => `Scheduled deletion: ${date} (approved by the admin; deleted automatically)`,
  botRetentionDone: 'Credentials for this period have been deleted as approved.',
  botCredentialsSet: (hint) => `Saved for ${hint}. Encrypted with the server key and used only to sign in to the registration system. Deleted after the registration period once the admin approves; you can delete them at any time.`,
  botCredentialsNote: 'Your credentials are encrypted with the server key (AES-256-GCM, protected by Cloud KMS) and stored in the cloud; only the course bot can decrypt them. The server reads the captcha automatically.',
  privacyPoints: [
    'Before you sign in, your schedule stays on this device only.',
    'After you sign in, it is stored encrypted on Google Cloud servers, readable and writable by you alone.',
    'Assistant credentials are stored (encrypted) only with your consent and used only to sign in to school systems. They are deleted after the registration period once the admin approves, and you can delete them at any time.',
    'No ads, no tracking analytics. You can delete your cloud data at any time.',
  ],
  errors: {
    'quota/exceeded': 'Too many share links or invites. Please try again in an hour.',
    'bot/consent-required': 'Please agree to storing your credentials first.',
    'bot/retention-closed': 'The registration period has ended; new credentials are not accepted right now.',
    'seats/revoked': 'Your sign-in is no longer valid (signed out or disabled). Please sign in again.',
    'seats/app-check': 'Could not verify this page. Please reload and try again.',
    'retention/stale': 'The deletion time changed. Reload and approve again.',
    'retention/confirm': 'The count does not match. Reload and confirm again.',
  },
};
