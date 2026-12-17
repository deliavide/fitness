import { normalizeState, STORAGE_KEY } from './model.js';

const CORRUPT_KEY_PREFIX = 'lianji.corrupt.';

/**
 * Read and normalize the saved state.
 * Returns { state, error }. `state` is null when no usable data exists.
 */
export function loadState() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return { state: null, error: '无法访问浏览器本地存储' };
  }
  if (!raw) return { state: null, error: null };
  try {
    return { state: normalizeState(JSON.parse(raw)), error: null };
  } catch (error) {
    // Keep a copy of unreadable data instead of silently discarding it.
    try {
      localStorage.setItem(`${CORRUPT_KEY_PREFIX}${Date.now()}`, raw);
    } catch {
      // Ignore secondary storage failures.
    }
    return {
      state: null,
      error: '本地数据无法读取，已保留损坏副本并新建记录',
    };
  }
}

export function saveState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}
