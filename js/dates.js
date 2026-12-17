const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function pad2(value) {
  return String(value).padStart(2, '0');
}

export function toDateKey(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseDateKey(key) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key));
  if (!match) throw new Error('日期格式不正确');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    throw new Error('日期不存在');
  }
  return date;
}

export function isValidDateKey(key) {
  try {
    parseDateKey(key);
    return true;
  } catch {
    return false;
  }
}

export function addDays(key, amount) {
  const date = parseDateKey(key);
  date.setDate(date.getDate() + amount);
  return toDateKey(date);
}

/** Week starts on Monday. */
export function startOfWeek(key) {
  const date = parseDateKey(key);
  const dayOfWeek = date.getDay() === 0 ? 7 : date.getDay();
  date.setDate(date.getDate() - (dayOfWeek - 1));
  return toDateKey(date);
}

export function weekDates(weekStartKey) {
  return Array.from({ length: 7 }, (_, index) => addDays(weekStartKey, index));
}

export function weekdayLabel(key) {
  return WEEKDAY_LABELS[parseDateKey(key).getDay()];
}

export function weekdayShort(key) {
  return weekdayLabel(key).slice(1);
}

export function formatMonthDay(key) {
  const date = parseDateKey(key);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

export function formatFullDate(key) {
  const date = parseDateKey(key);
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

export function formatYearMonth(key) {
  const date = parseDateKey(key);
  return `${date.getFullYear()}年${date.getMonth() + 1}月`;
}

export function weekRangeLabel(weekStartKey) {
  const start = parseDateKey(weekStartKey);
  const end = parseDateKey(addDays(weekStartKey, 6));
  const startText = `${start.getMonth() + 1}月${start.getDate()}日`;
  const endText = `${end.getMonth() + 1}月${end.getDate()}日`;
  if (start.getFullYear() === end.getFullYear()) {
    return `${start.getFullYear()}年 ${startText} – ${endText}`;
  }
  return `${start.getFullYear()}年${startText} – ${end.getFullYear()}年${endText}`;
}

/** Whole local days from `earlierKey` to `laterKey`. */
export function diffDays(laterKey, earlierKey) {
  const later = parseDateKey(laterKey);
  const earlier = parseDateKey(earlierKey);
  const laterUtc = Date.UTC(later.getFullYear(), later.getMonth(), later.getDate());
  const earlierUtc = Date.UTC(earlier.getFullYear(), earlier.getMonth(), earlier.getDate());
  return Math.round((laterUtc - earlierUtc) / 86400000);
}

/**
 * Human label for a past session based on its week relation to the current day,
 * e.g. 「上周四」「本周二」「3周前 · 周四」.
 */
export function pastSessionLabel(targetKey, baseKey) {
  if (targetKey === baseKey) return '今天';
  const days = diffDays(baseKey, targetKey);
  if (days === 1) return `昨天 · ${weekdayLabel(targetKey)}`;
  const baseWeek = startOfWeek(baseKey);
  const targetWeek = startOfWeek(targetKey);
  const weeks = Math.round(diffDays(baseWeek, targetWeek) / 7);
  const weekday = weekdayShort(targetKey);
  if (weeks === 0) return `本周${weekday}`;
  if (weeks === 1) return `上周${weekday}`;
  if (weeks > 1) return `${weeks}周前 · ${weekdayLabel(targetKey)}`;
  return weekdayLabel(targetKey);
}

/** Relative label for review views (今天 / 昨天 / N 天前). */
export function relativeDaysLabel(targetKey, baseKey) {
  const days = diffDays(baseKey, targetKey);
  if (days === 0) return '今天';
  if (days === 1) return '昨天';
  if (days > 1) return `${days}天前`;
  return weekdayLabel(targetKey);
}
