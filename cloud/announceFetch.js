// cloud/announceFetch.js
// FEATURE-001：公告爬蟲的安全下載（防 SSRF）。管理員可以輸入公告網址，所以每一個請求都要檢查：
//  - 只允許 https、預設連接埠、沒有帳密的網址，主機必須是元智大學官方網域（*.yzu.edu.tw）且不能是 IP；
//  - 連線時才解析 DNS 並檢查每一個位址都是公開位址（擋下內網、迴路、169.254.169.254 等雲端 Metadata、
//    CGNAT、IPv6 私有位址與 IPv4 對映位址）；用同一個解析結果連線，DNS rebinding 無法在檢查後換位址；
//  - 轉址不自動跟隨：每一次轉址都重新檢查網址，最多 3 次；
//  - 逾時、回應大小上限（預設 3 MB）、只接受 HTML／純文字／PDF；
//  - 遵守 robots.txt（Disallow），每個主機每次下載之間至少間隔一段時間。
import { lookup as dnsLookup } from 'node:dns';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { OFFICIAL_SUFFIXES } from '../shared/registrationSchema.js';

export const USER_AGENT = 'YZU-Classes-AnnounceBot/1.0 (+https://yzu-class.piyou.me)';
export const FETCH_LIMITS = Object.freeze({ maxBytes: 3 * 1024 * 1024, timeoutMs: 15_000, maxRedirects: 3, hostGapMs: 3_000 });
const ALLOWED_TYPES = ['text/html', 'application/xhtml+xml', 'text/plain', 'application/pdf'];

export class FetchBlockedError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const block = (code, message) => new FetchBlockedError(code, message);

export function isOfficialHost(host) {
  const name = String(host || '').toLowerCase().replace(/\.$/, '');
  if (!name || isIP(name.replace(/^\[|\]$/g, ''))) return false;
  return OFFICIAL_SUFFIXES.some((suffix) => name === suffix || name.endsWith(`.${suffix}`));
}

/** 檢查網址：https、預設連接埠、沒有帳密、官方網域。回傳 URL 物件。 */
export function checkUrl(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch { throw block('fetch/bad-url', '網址格式錯誤。'); }
  if (url.protocol !== 'https:') throw block('fetch/bad-scheme', '只允許 https 網址。');
  if (url.username || url.password) throw block('fetch/bad-url', '網址不可包含帳號密碼。');
  if (url.port && url.port !== '443') throw block('fetch/bad-port', '只允許預設的 443 連接埠。');
  if (!isOfficialHost(url.hostname)) throw block('fetch/not-allowed', '只允許元智大學官方網域（*.yzu.edu.tw）。');
  url.hash = '';
  return url;
}

function ipv4Parts(address) {
  const parts = address.split('.').map(Number);
  return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) ? parts : null;
}

/** 公開可路由的位址才允許（私有、迴路、鏈路本地、保留、多播、Metadata 都拒絕）。 */
export function isPublicAddress(address) {
  const text = String(address || '').toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const version = isIP(text);
  if (version === 4) {
    const [a, b] = ipv4Parts(text);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false; // 本機、私有、迴路、多播與保留
    if (a === 169 && b === 254) return false; // 鏈路本地（含 169.254.169.254 雲端 Metadata）
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
    if (a === 192 && b === 0) return false; // 192.0.0.0/24、192.0.2.0/24
    if (a === 198 && (b === 18 || b === 19 || b === 51)) return false; // 基準測試、TEST-NET-2
    if (a === 203 && b === 0) return false; // TEST-NET-3
    if (a === 192 && b === 88 && Number(text.split('.')[2]) === 99) return false; // 6to4 中繼（已棄用）
    return true;
  }
  if (version === 6) {
    if (text === '::' || text === '::1') return false;
    const mapped = text.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicAddress(mapped[1]);
    if (/^::ffff:/.test(text)) return false;
    const first = parseInt(text.split(':')[0] || '0', 16);
    if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7 唯一本地
    if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10 鏈路本地
    if ((first & 0xff00) === 0xff00) return false; // 多播
    if (first === 0x2001 && parseInt(text.split(':')[1] || '0', 16) === 0x0db8) return false; // 文件用
    if (first === 0x64 || first === 0) return false; // NAT64 與其他保留
    if (first === 0x2002) return false; // 6to4（可內嵌任意 IPv4，包含內網）
    if (first === 0x2001 && parseInt(text.split(':')[1] || '0', 16) === 0) return false; // Teredo 2001::/32
    if (first === 0x100) return false; // 100::/64 丟棄用
    return true;
  }
  return false;
}

/** 給 https.request 用的 lookup：解析後每個位址都必須是公開位址，並用檢查過的位址連線。 */
export function safeLookup(resolve = dnsLookup) {
  return (hostname, options, callback) => {
    resolve(hostname, { ...(typeof options === 'object' ? options : {}), all: true }, (error, addresses) => {
      if (error) return callback(error);
      const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: isIP(addresses) }];
      if (!list.length || list.some((item) => !isPublicAddress(item.address))) {
        return callback(block('fetch/blocked-address', `拒絕連線到非公開位址（${hostname}）。`));
      }
      if (options?.all) return callback(null, list);
      return callback(null, list[0].address, list[0].family);
    });
  };
}

function decode(buffer, contentType) {
  const charset = /charset=([\w-]+)/i.exec(contentType || '')?.[1]?.toLowerCase();
  const sniff = !charset ? /<meta[^>]+charset=["']?([\w-]+)/i.exec(buffer.subarray(0, 2048).toString('latin1'))?.[1]?.toLowerCase() : null;
  const label = charset || sniff || 'utf-8';
  try { return new TextDecoder(label === 'big5-hkscs' ? 'big5' : label).decode(buffer); } catch { return new TextDecoder('utf-8').decode(buffer); }
}

/** 單一請求（不跟隨轉址）。 */
function requestOnce(url, { lookup, request, timeoutMs, maxBytes, method = 'GET' }) {
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method,
      lookup,
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,application/pdf,text/plain;q=0.8', 'Accept-Encoding': 'identity' },
      timeout: timeoutMs,
    }, (res) => {
      const status = res.statusCode || 0;
      const contentType = String(res.headers['content-type'] || '').toLowerCase();
      if (status >= 300 && status < 400) {
        res.resume();
        return resolve({ status, location: res.headers.location || '', contentType, body: Buffer.alloc(0) });
      }
      const length = Number(res.headers['content-length'] || 0);
      if (length > maxBytes) {
        res.destroy();
        return reject(block('fetch/too-large', `檔案太大（${Math.round(length / 1024)} KB）。`));
      }
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBytes) {
          res.destroy();
          reject(block('fetch/too-large', `檔案超過 ${Math.round(maxBytes / 1024)} KB 上限。`));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({ status, contentType, body: Buffer.concat(chunks) }));
      res.on('error', reject);
      return undefined;
    });
    // 整體逾時（含慢速傳輸），不只是閒置逾時。
    const timer = setTimeout(() => req.destroy(block('fetch/timeout', '連線逾時。')), timeoutMs);
    req.on('timeout', () => req.destroy(block('fetch/timeout', '連線逾時。')));
    req.on('error', (error) => { clearTimeout(timer); reject(error); });
    req.on('close', () => clearTimeout(timer));
    req.end();
  });
}

/**
 * 安全下載：回傳 { url（最後的網址）, status, contentType, kind: 'html'|'text'|'pdf', body: Buffer, text }。
 * 失敗時丟出 FetchBlockedError（code 以 fetch/ 開頭）或連線錯誤。
 */
export async function safeFetch(raw, { lookup = safeLookup(), request = httpsRequest, maxBytes = FETCH_LIMITS.maxBytes, timeoutMs = FETCH_LIMITS.timeoutMs, maxRedirects = FETCH_LIMITS.maxRedirects } = {}) {
  let url = checkUrl(raw);
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const response = await requestOnce(url, { lookup, request, timeoutMs, maxBytes });
    if (response.status >= 300 && response.status < 400) {
      if (!response.location) throw block('fetch/bad-redirect', '轉址沒有目的地。');
      // 每次轉址都重新檢查（不可轉到其他網域、http 或內網）。
      url = checkUrl(new URL(response.location, url).toString());
      continue;
    }
    if (response.status < 200 || response.status >= 300) throw block('fetch/http', `伺服器回應 ${response.status}。`);
    const type = response.contentType.split(';')[0].trim();
    if (!ALLOWED_TYPES.includes(type)) throw block('fetch/bad-type', `不支援的檔案類型（${type || '未知'}）。`);
    const kind = type === 'application/pdf' ? 'pdf' : type === 'text/plain' ? 'text' : 'html';
    if (kind === 'pdf' && response.body.subarray(0, 5).toString('latin1') !== '%PDF-') throw block('fetch/bad-type', '檔案內容不是 PDF。');
    return { url: url.toString(), status: response.status, contentType: type, kind, body: response.body, text: kind === 'pdf' ? '' : decode(response.body, response.contentType) };
  }
  throw block('fetch/too-many-redirects', `轉址超過 ${maxRedirects} 次。`);
}

/** robots.txt：只看 User-agent: * 與本爬蟲名稱的 Disallow／Allow（最長符合優先）。 */
export function robotsAllows(robots, path, agent = 'YZU-Classes-AnnounceBot') {
  const groups = [];
  let current = null;
  for (const line of String(robots || '').split(/\r?\n/)) {
    const [rawKey, ...rest] = line.replace(/#.*/, '').split(':');
    const key = rawKey.trim().toLowerCase();
    const value = rest.join(':').trim();
    if (!key) continue;
    if (key === 'user-agent') {
      if (!current || current.rules.length) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
    } else if ((key === 'disallow' || key === 'allow') && current) {
      current.rules.push({ allow: key === 'allow', path: value });
    }
  }
  const mine = groups.filter((group) => group.agents.some((name) => name !== '*' && agent.toLowerCase().includes(name)));
  const rules = (mine.length ? mine : groups.filter((group) => group.agents.includes('*'))).flatMap((group) => group.rules).filter((rule) => rule.path);
  let best = null;
  for (const rule of rules) {
    if (path.startsWith(rule.path) && (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow))) best = rule;
  }
  return !best || best.allow;
}

/**
 * 建立有節流與 robots.txt 檢查的下載器（每次爬蟲執行建立一個）。
 * fetchImpl 預設為 safeFetch；maxRequests 為這次執行最多的請求數（避免無限爬取）；deadline 之後不再送出請求。
 */
export function createCrawler({ fetchImpl = safeFetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), hostGapMs = FETCH_LIMITS.hostGapMs, maxRequests = 10, deadline = Infinity, now = () => Date.now() } = {}) {
  const lastByHost = new Map();
  const robotsByHost = new Map();
  let used = 0;
  const throttle = async (host) => {
    const wait = (lastByHost.get(host) || 0) + hostGapMs - now();
    if (wait > 0) await sleep(wait);
    lastByHost.set(host, now());
  };
  async function robots(url) {
    if (!robotsByHost.has(url.host)) {
      let text = '';
      try {
        await throttle(url.host);
        used += 1;
        const result = await fetchImpl(`https://${url.host}/robots.txt`);
        text = result.kind === 'text' || result.kind === 'html' ? result.text : '';
      } catch { text = ''; }
      robotsByHost.set(url.host, text);
    }
    return robotsByHost.get(url.host);
  }
  return {
    get used() { return used; },
    async fetch(raw) {
      const url = checkUrl(raw);
      if (now() + hostGapMs > deadline) throw block('fetch/deadline', '這一輪排程的時間用完了，下次再繼續。');
      if (used >= maxRequests) throw block('fetch/limit', `這次執行已達 ${maxRequests} 個請求的上限。`);
      if (!robotsAllows(await robots(url), url.pathname + url.search)) throw block('fetch/robots', 'robots.txt 不允許抓取這個網址。');
      if (used >= maxRequests) throw block('fetch/limit', `這次執行已達 ${maxRequests} 個請求的上限。`);
      await throttle(url.host);
      used += 1;
      return fetchImpl(url.toString());
    },
  };
}
