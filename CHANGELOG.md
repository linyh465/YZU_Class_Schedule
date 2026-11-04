# Changelog

## 2026-11-04 — 115-2 catalog and registration information

- Added the official 115-2 course catalog and same-term syllabi; made 115-2 the default while preserving historical workspaces and 115-1 legacy migration.
- Added semester-specific registration dates, priority eligibility, lottery instructions, and rule summaries with official sources.
- Enabled the official crawler to bootstrap a newly released term and reuse its syllabus downloads for credit and syllabus extraction.
- Exposed missing official weekly syllabus content in the data status view and detailed export.

## 1.1.0 — 2026-08-30

- Added separate, locally persisted workspaces for 114-1, 114-2, and 115-1; existing schedules migrate only to 115-1.
- Added the 114-1 (1,533 courses) and 114-2 (1,540 courses) course catalogs with independent metadata.
- Added an in-app term selector and protected QR, JSON, and PDF imports from crossing semester boundaries.
- Made PNG, PDF, ICS, and rendered export labels use the active academic term.
- Updated the PWA to cache every supported course catalog for offline term switching.

## 1.0.0 — 2026-08-30

- Added versioned JSON backups with legacy import support and structural validation.
- Added course metadata and change-report files, plus a data status and change centre in the app.
- Added semester-aware, retrying course and syllabus crawlers with data-safety thresholds.
- Deferred the large syllabus dataset until a detailed PDF export is requested.
- Added an installable offline-capable PWA service worker.
- Added Node-based data and backup tests; deployment now runs lint, tests, then build.
