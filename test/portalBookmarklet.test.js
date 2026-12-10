// 書籤小工具在 Portal 頁面上的行為（以假的 document／location 執行書籤程式碼，不連任何網站）。
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bookmarkletSource } from '../shared/portalSchedule.js';

/** 執行書籤：host、path 是目前頁面；frames 是頁面上的框架（{ src }）。回傳導向的網址、送出的請求與顯示的訊息。 */
async function runBookmarklet({ host, path = '/', frames = [] }) {
  const said = [];
  const fetched = [];
  const location = { hostname: host, pathname: path, href: `https://${host}${path}` };
  const element = () => ({ style: {}, remove() {}, set textContent(value) { said.push(value); } });
  const document = {
    body: { appendChild() {} },
    documentElement: { appendChild() {} },
    createElement: element,
    getElementById: () => null,
    querySelectorAll: (selector) => (selector === 'iframe,frame'
      ? frames.map((frame) => ({ src: frame.src, offsetHeight: 500, get contentDocument() { throw new Error('cross-origin'); } }))
      : []),
  };
  const fetch = async (url, init) => { fetched.push({ url, credentials: init?.credentials }); return { ok: true }; };
  const setTimeout = (callback) => { callback(); return 0; };
  const window = { open: () => null };
  const body = bookmarkletSource('https://yzu-class.piyou.me').slice('javascript:'.length);
  // eslint-disable-next-line no-new-func
  new Function('document', 'location', 'fetch', 'setTimeout', 'window', body)(document, location, fetch, setTimeout, window);
  await new Promise((resolve) => setImmediate(resolve));
  const navigated = location.href === `https://${host}${path}` ? null : location.href;
  return { navigated, fetched, said };
}

describe('書籤小工具：在 Portal 任何一頁都能開到課表', () => {
  it('Portal 首頁（沒有課表框架）：記錄點選「課表」後開單一登入頁', async () => {
    const result = await runBookmarklet({ host: 'portalx.yzu.edu.tw', path: '/PortalSocialVB/FMain/PageMain.aspx' });
    assert.deepEqual(result.fetched, [{ url: '/PortalSocialVB/FMain/ClickMenuLog.aspx?type=App_&SysCode=S5', credentials: 'include' }]);
    assert.equal(result.navigated, '/PortalSocialVB/IFrameSub.aspx');
    assert.match(result.said.join(''), /再點一次書籤/);
  });

  it('Portal 首頁有不相干的框架：一樣改開課表，不會開到那個框架', async () => {
    const result = await runBookmarklet({ host: 'portalx.yzu.edu.tw', path: '/PortalSocialVB/FMain/PageMain.aspx', frames: [{ src: 'https://portalx.yzu.edu.tw/PortalSocialVB/FMain/IFrameRight.aspx' }] });
    assert.equal(result.navigated, '/PortalSocialVB/IFrameSub.aspx');
    assert.equal(result.fetched.length, 1);
  });

  it('已經打開課表或歷年成績（單一登入框架）：直接開那個框架，不改成課表', async () => {
    const result = await runBookmarklet({ host: 'portalx.yzu.edu.tw', path: '/PortalSocialVB/FMain/PageMain.aspx', frames: [{ src: 'https://portalx.yzu.edu.tw/PortalSocialVB/IFrameSub.aspx' }] });
    assert.equal(result.navigated, 'https://portalx.yzu.edu.tw/PortalSocialVB/IFrameSub.aspx');
    assert.deepEqual(result.fetched, []);
  });

  it('還沒登入 Portal：提醒先登入，不送出任何請求', async () => {
    const result = await runBookmarklet({ host: 'portalx.yzu.edu.tw', path: '/PortalSocialVB/Login.aspx' });
    assert.equal(result.navigated, null);
    assert.deepEqual(result.fetched, []);
    assert.match(result.said.join(''), /請先登入 Portal/);
  });

  it('不在 Portal：照舊提示找不到課表', async () => {
    const result = await runBookmarklet({ host: 'example.com', path: '/' });
    assert.equal(result.navigated, null);
    assert.deepEqual(result.fetched, []);
    assert.match(result.said.join(''), /找不到課表/);
  });
});
