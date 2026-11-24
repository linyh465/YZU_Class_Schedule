const yearInput = document.querySelector('#year');
const semesterSelect = document.querySelector('#semester');
const modeSelect = document.querySelector('#delegate-mode');
const delegateText = document.querySelector('#delegate-text');
const closingPrompt = document.querySelector('#closing-prompt');
const copyDelegateButton = document.querySelector('#copy-delegate');
const toast = document.querySelector('#toast');
const navToggle = document.querySelector('#nav-toggle');
const primaryNav = document.querySelector('#primary-nav');
const searchInput = document.querySelector('#guide-search');
const checklist = document.querySelector('#release-checklist');
const checklistBar = document.querySelector('#checklist-bar');
const checklistLabel = document.querySelector('#checklist-label');
import { getCatalogDirectory } from './lib/catalogLocation.js';

const appBase = String(import.meta.env.BASE_URL || '/YZU_Class_Schedule/').replace(/\/?$/, '/');
let toastTimer;
let metadataRequest = 0;

function normalizedYear() {
  const value = String(yearInput.value || '').trim();
  return /^\d{3}$/.test(value) ? value : '115';
}

function selectedTerm() {
  return {
    year: normalizedYear(),
    semester: String(semesterSelect.value || '2'),
  };
}

function promptForMode(mode, year, semester) {
  const term = year + '-' + semester;
  if (mode === 'promote') {
    return '請為 ' + term + ' 正式資料更新做最後檢查，但先不要執行。注意現行 data:messages --promote 不會升級已審核的 test-data，而會重新連線抓取並直接寫入 public/data，因此發布內容可能不同於候選版本。請先備份目標檔、記錄目前 hash／dataVersion、確認工作樹與完整系所狀態，列出將被改寫的檔案與風險並等我第二次明確確認；獲准後才執行，立即重跑 lint、test、build，比較前後 hash 與資料統計。不要 commit、push 或部署。';
  }
  if (mode === 'official') {
    return '請把 ' + term + ' 資料更新改造成全官方來源：先盤點並標示每個欄位的來源；如果課程、教師、時間或教室仍來自 yzcourse.mhy.app，就不要宣稱全官方。請設計並實作直接從 YZU 官方開課系統擷取，或以官方資料做雙源核對的方案，保留節流、重試、staging、差異審核、資料 schema 與回滾；先在測試資料驗證，不要 activate、promote、commit、push 或部署。';
  }
  return '請在 YZU_Class_Schedule 專案以人工監督方式執行 ' + term + ' 暫行完整資料更新。先用 git status 確認 courses、allCourseDetails、metadata、changes、current_term、available_terms 與 test-data 目標檔沒有未提交修改，建立逐次備份並記錄 hash；提醒我目前沒有全管線 staging：data:courses／data:syllabi 會直接改 public/data，且部分 CLI 發生致命錯誤仍可能回傳 exit 0。每一步分開執行與檢查輸出，依序跑 data:courses（不要 --activate）、data:syllabi、data:messages（不要 --promote）；只要出現請求失敗、資料驟減、未排定異常、課綱失敗不明、舊選課訊息混入或品質檢查失敗就停止並回報。再跑 lint、test、build；不要 activate、promote、commit、push 或部署，最後以表格列出變更檔、hash、統計、限制與驗證結果，等我確認。';
}

function checklistStorageKey() {
  const term = selectedTerm();
  return 'yzu_guide_release_checklist_v2_' + term.year + '_' + term.semester;
}

function updateTermContent() {
  const term = selectedTerm();
  const prompt = promptForMode(modeSelect.value, term.year, term.semester);
  delegateText.textContent = prompt;
  closingPrompt.textContent = promptForMode('preview', term.year, term.semester);
  document.querySelectorAll('.term-label').forEach((element) => {
    element.textContent = term.year + '-' + term.semester;
  });
  document.querySelectorAll('.term-command').forEach((element) => {
    const template = element.dataset.template || '';
    element.textContent = template.replaceAll('%%YEAR%%', term.year).replaceAll('%%SEM%%', term.semester);
  });
  restoreChecklist();
  loadMetadata(term);
}

function showToast(message) {
  window.clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add('show');
  toastTimer = window.setTimeout(() => toast.classList.remove('show'), 1700);
}

async function copyText(value, button) {
  const text = String(value || '').trim();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.opacity = '0';
    document.body.appendChild(textArea);
    textArea.select();
    document.execCommand('copy');
    textArea.remove();
  }
  const original = button ? button.textContent : '';
  if (button) {
    button.textContent = '已複製';
    window.setTimeout(() => {
      button.textContent = original;
    }, 1400);
  }
  showToast('內容已複製');
}

function setMetric(id, value) {
  const element = document.querySelector(id);
  if (element) element.textContent = value ?? '—';
}

async function loadMetadata(term) {
  const requestId = ++metadataRequest;
  const state = document.querySelector('#snapshot-state');
  state.textContent = '正在讀取 ' + term.year + '-' + term.semester + ' metadata…';
  try {
    const catalog = await getCatalogDirectory();
    const response = await fetch(`${appBase}${catalog}/course_metadata_${term.year}_${term.semester}.json`, { cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const metadata = await response.json();
    if (requestId !== metadataRequest) return;
    const statistics = metadata.statistics || {};
    setMetric('#metric-courses', Number(statistics.courseCount || 0).toLocaleString('zh-TW'));
    setMetric('#metric-departments', Number(statistics.departmentCount || 0).toLocaleString('zh-TW'));
    setMetric('#metric-syllabi', Number(statistics.syllabusCount || 0).toLocaleString('zh-TW'));
    setMetric('#metric-messages', Number(statistics.selectionMessageCount || 0).toLocaleString('zh-TW'));
    setMetric('#metric-unscheduled', Number(statistics.unscheduledCourseCount || 0).toLocaleString('zh-TW'));
    setMetric('#metric-version', metadata.dataVersion || '未提供');
    const generated = metadata.generatedAt ? new Date(metadata.generatedAt) : null;
    setMetric('#metric-generated', generated && !Number.isNaN(generated.getTime()) ? '產製：' + generated.toLocaleString('zh-TW', { hour12: false }) : '');
    state.textContent = term.year + '-' + term.semester + ' 已載入';
  } catch {
    if (requestId !== metadataRequest) return;
    ['#metric-courses', '#metric-departments', '#metric-syllabi', '#metric-messages', '#metric-unscheduled'].forEach((id) => setMetric(id, '—'));
    setMetric('#metric-version', '此學期尚無 metadata');
    setMetric('#metric-generated', '');
    state.textContent = term.year + '-' + term.semester + ' 尚未建立資料';
  }
}

function restoreChecklist() {
  let values = [];
  try {
    values = JSON.parse(localStorage.getItem(checklistStorageKey()) || '[]');
  } catch {
    values = [];
  }
  checklist.querySelectorAll('input[type="checkbox"]').forEach((input) => {
    input.checked = values.includes(input.value);
  });
  updateChecklist(false);
}

function updateChecklist(save = true) {
  const inputs = Array.from(checklist.querySelectorAll('input[type="checkbox"]'));
  const checked = inputs.filter((input) => input.checked);
  checklistLabel.textContent = checked.length + ' / ' + inputs.length + ' 完成';
  checklistBar.style.width = (checked.length / inputs.length * 100) + '%';
  if (save) {
    try {
      localStorage.setItem(checklistStorageKey(), JSON.stringify(checked.map((input) => input.value)));
    } catch {
      showToast('瀏覽器無法儲存勾選狀態');
    }
  }
}

function filterGuide() {
  const query = String(searchInput.value || '').trim().toLocaleLowerCase('zh-Hant');
  document.querySelectorAll('[data-search]').forEach((section) => {
    const matches = !query || section.textContent.toLocaleLowerCase('zh-Hant').includes(query);
    section.classList.toggle('search-hidden', !matches);
    if (query && matches) {
      section.querySelectorAll('details').forEach((details) => {
        details.open = true;
      });
    }
  });
}

function updateReadingProgress() {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  const progress = max > 0 ? Math.min(100, window.scrollY / max * 100) : 0;
  document.querySelector('#reading-progress-bar').style.width = progress + '%';
}

function updateActiveNavigation() {
  const sections = Array.from(document.querySelectorAll('.doc-section[id]:not(.search-hidden)'));
  const active = sections.filter((section) => section.getBoundingClientRect().top <= 130).at(-1);
  document.querySelectorAll('.primary-nav a, .toc nav a').forEach((link) => {
    link.classList.toggle('active', Boolean(active && link.getAttribute('href') === '#' + active.id));
  });
}

yearInput.addEventListener('input', updateTermContent);
semesterSelect.addEventListener('change', updateTermContent);
modeSelect.addEventListener('change', updateTermContent);
copyDelegateButton.addEventListener('click', () => copyText(delegateText.textContent, copyDelegateButton));

document.querySelectorAll('[data-copy-target]').forEach((button) => {
  button.addEventListener('click', () => {
    const target = document.getElementById(button.dataset.copyTarget);
    copyText(target ? target.textContent : '', button);
  });
});

navToggle.addEventListener('click', () => {
  const open = !primaryNav.classList.contains('open');
  primaryNav.classList.toggle('open', open);
  navToggle.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('nav-open', open);
});

primaryNav.addEventListener('click', (event) => {
  if (!event.target.closest('a')) return;
  primaryNav.classList.remove('open');
  navToggle.setAttribute('aria-expanded', 'false');
  document.body.classList.remove('nav-open');
});

searchInput.addEventListener('input', filterGuide);
checklist.addEventListener('change', () => updateChecklist());
document.querySelector('#reset-checklist').addEventListener('click', () => {
  checklist.querySelectorAll('input[type="checkbox"]').forEach((input) => {
    input.checked = false;
  });
  updateChecklist();
});
document.querySelector('#print-guide').addEventListener('click', () => window.print());
window.addEventListener('scroll', () => {
  updateReadingProgress();
  updateActiveNavigation();
}, { passive: true });

updateTermContent();
updateReadingProgress();
updateActiveNavigation();
