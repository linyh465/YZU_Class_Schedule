// cloud/mailer.js
// Email 通知：以 SMTP 寄出（SMTP_URL 由 Secret Manager 提供，例如 smtps://帳號:密碼@smtp.example.com:465）。
// 寄件人固定為 yzu_class@piyou.me；沒有設定 SMTP_URL 時停用，不影響其他通知。
import nodemailer from 'nodemailer';

export const DEFAULT_FROM = 'YZU Classes <yzu_class@piyou.me>';
const SITE_URL = 'https://yzu-class.piyou.me/';

/** 純文字信件內容：固定加上網站連結與「如何關閉通知」。 */
export function composeMail({ subject, text }) {
  const body = [
    String(text || '').trim(),
    '',
    '—',
    `YZU Classes 元智排課　${SITE_URL}`,
    '不想收到這類通知？到「我的 → 通知設定」關閉。',
  ].join('\n');
  return { subject: `［YZU Classes］${String(subject || '').trim()}`.slice(0, 160), text: body };
}

export function isEmailAddress(value) {
  return typeof value === 'string' && value.length <= 254 && /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(value);
}

export function createMailer({ url = process.env.SMTP_URL || '', from = process.env.MAIL_FROM || DEFAULT_FROM, transport = null } = {}) {
  const transporter = transport || (url ? nodemailer.createTransport(url) : null);
  return {
    enabled: Boolean(transporter),
    from,
    /** 回傳 true 表示寄出；失敗不丟錯（通知不能影響主要流程）。 */
    async send({ to, subject, text }) {
      if (!transporter || !isEmailAddress(to)) return false;
      const mail = composeMail({ subject, text });
      try {
        await transporter.sendMail({ from, to, subject: mail.subject, text: mail.text });
        return true;
      } catch {
        return false;
      }
    },
  };
}
