const DEPARTMENT_SHORT_NAMES = Object.freeze({
  300: '工學院',
  302: '機械系',
  303: '化材系',
  304: '資工系',
  305: '工管系',
  309: '工程英專',
  310: '電通英專',
  311: '電機系甲組',
  312: '電機系乙組',
  313: '電機系丙組',
  322: '機械碩',
  323: '化材碩',
  325: '工管碩',
  326: '電機碩',
  329: '生技碩',
  331: '電機碩甲組',
  332: '電機碩乙組',
  333: '電機碩丙組',
  340: '智電碩',
  505: '管理學院學士班',
  530: '經營管理碩',
  531: '財會碩',
  532: '管理碩專',
  554: '管理博',
  600: '人社院',
  601: '應外系',
  602: '中語系',
  603: '藝設系',
  604: '社政系',
  608: '人社英專',
  621: '應外碩',
  622: '中語碩',
  623: '藝設碩',
  624: '社政碩',
  656: '文產博',
  700: '資訊學院',
  701: '資管系',
  702: '資傳系',
  705: '資訊英專',
  721: '資管碩',
  722: '資傳碩',
  724: '資工碩',
  725: '生醫碩',
  751: '資管博',
  800: '電通學院',
  901: '通識',
  903: '軍訓室',
  904: '體育室',
  905: '校際',
  906: '國際語言文化中心',
  909: '探索跨域',
  910: 'AI聯盟',
  A00: '醫護學院',
  A11: '護理系',
  A21: '醫研所',
});

export function formatDepartmentName(departmentCode, fallbackName = '') {
  const code = String(departmentCode || '').trim();
  const fallback = String(fallbackName || '').trim();
  const shortName = DEPARTMENT_SHORT_NAMES[code];
  if (shortName) return `${code} ${shortName}`;
  if (!code) return fallback;

  const fallbackWithoutCode = fallback.replace(new RegExp(`^${code}\\s*`, 'i'), '').trim();
  return fallbackWithoutCode ? `${code} ${fallbackWithoutCode}` : code;
}

export function hasKnownDepartmentCode(departmentCode) {
  return Boolean(DEPARTMENT_SHORT_NAMES[String(departmentCode || '').trim()]);
}
