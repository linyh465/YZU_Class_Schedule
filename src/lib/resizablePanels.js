export const DEFAULT_COURSE_PANE_WIDTH = 380;
export const MIN_COURSE_PANE_WIDTH = 280;
export const MIN_TIMETABLE_PANE_WIDTH = 360;
export const PANE_DIVIDER_WIDTH = 12;
export const DESKTOP_LAYOUT_BREAKPOINT = 1024;

export function clampCoursePaneWidth(width, containerWidth) {
  const requestedWidth = Number(width);
  const availableWidth = Number(containerWidth);
  const normalizedWidth = Number.isFinite(requestedWidth)
    ? requestedWidth
    : DEFAULT_COURSE_PANE_WIDTH;

  if (!Number.isFinite(availableWidth) || availableWidth <= 0) {
    return Math.max(MIN_COURSE_PANE_WIDTH, normalizedWidth);
  }

  const maximumWidth = Math.max(
    MIN_COURSE_PANE_WIDTH,
    availableWidth - MIN_TIMETABLE_PANE_WIDTH - PANE_DIVIDER_WIDTH,
  );

  return Math.min(
    maximumWidth,
    Math.max(MIN_COURSE_PANE_WIDTH, normalizedWidth),
  );
}
