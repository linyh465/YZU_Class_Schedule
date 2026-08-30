const base = import.meta.env.BASE_URL || '/YZU_Class_Schedule/';
const root = base.endsWith('/') ? base : `${base}/`;

// `/new/` is retained only for old bookmarks and installed PWAs.  Replace the
// history entry so every later launch remains on the canonical home page.
window.location.replace(`${root}${window.location.search}${window.location.hash}`);
