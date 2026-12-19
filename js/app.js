import {
  addDays,
  formatMonthDay,
  formatYearMonth,
  isValidDateKey,
  pastSessionLabel,
  startOfWeek,
  toDateKey,
  weekDates,
  weekdayLabel,
  weekdayShort,
  weekRangeLabel,
} from './dates.js';
import {
  MUSCLE_COLORS,
  PERIODS,
  activeMuscles,
  addExercise,
  addMuscle,
  addPreset,
  addSet,
  addSlotMuscles,
  addTarget,
  createDefaultState,
  dayComparisons,
  deleteMuscle,
  exerciseNameKey,
  exerciseStats,
  findPreviousSession,
  getMuscle,
  getPreset,
  getSlot,
  getWorkout,
  hasWorkoutRecord,
  isMuscleUsed,
  makeBackup,
  matchingPreviousSets,
  muscleUsage,
  nextMuscleColor,
  parseBackup,
  presetsForMuscle,
  recentExercises,
  removeExercise,
  removePreset,
  removeSet,
  removeTarget,
  restoreMuscle,
  sessionStats,
  setDefaultRest,
  setUnit,
  toggleSlot,
  updateExercise,
  updateMuscle,
  updatePreset,
  updateSet,
  weekMuscleCounts,
} from './model.js';
import { loadState, saveState } from './store.js';
import { icons } from './icons.js';

const APP_VERSION = '1.1.0';
const todayKey = () => toDateKey(new Date());
const numberFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const volumeFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });

const loadedState = loadState();
let state = loadedState.state || createDefaultState();
let startupMessage = loadedState.error;
const initialToday = todayKey();

const ui = {
  tab: 'log',
  dateKey: initialToday,
  weekStart: startOfWeek(initialToday),
  sheet: null,
  sheetFresh: false,
  addDraft: { muscleGroupId: '', name: '', unilateral: false },
  muscleDraft: { id: null, name: '', color: MUSCLE_COLORS[0] },
  presetDraft: { id: null, name: '', muscleGroupId: '', unilateral: false },
  newMuscleName: '',
  newMuscleColor: nextMuscleColor(state),
  newPresetName: '',
  newPresetMuscleId: '',
  newPresetUnilateral: false,
  timer: null,
};

if (!loadedState.state) {
  try {
    saveState(state);
  } catch {
    if (!startupMessage) startupMessage = '无法保存数据，请检查浏览器是否允许本地存储';
  }
}

let toastTimeout = null;
let timerInterval = null;
let timerCloseTimeout = null;
let audioContext = null;

/* --------------------------------------------------------------- utilities */

const escapeMap = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => escapeMap[character]);
}

function hexToRgba(hex, alpha) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return `rgba(168, 179, 166, ${alpha})`;
  const value = Number.parseInt(hex.slice(1), 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function muscleName(id) {
  return getMuscle(state, id)?.name || '未知肌群';
}

function formatNumber(value) {
  return value === null || value === undefined ? '' : numberFormat.format(value);
}

function formatVolume(value) {
  return volumeFormat.format(value);
}

function formatClock(totalSeconds) {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

function formatExerciseStats(stats) {
  const parts = [`${stats.setCount} 组`];
  if (stats.totalVolume > 0) {
    parts.push(`${formatVolume(stats.totalVolume)} ${state.settings.unit}`);
  }
  return parts.join(' · ');
}

function formatSetsCompact(sets) {
  const shown = sets.slice(0, 4).map((set) => {
    if (set.weight === null && set.reps === null) return '—';
    const weight = set.weight === null ? '自重' : formatNumber(set.weight);
    const reps = set.reps === null ? '—' : formatNumber(set.reps);
    return `${weight}×${reps}`;
  });
  let text = shown.join(' · ');
  if (sets.length > 4) text += ` · +${sets.length - 4}组`;
  return text;
}

function backupNote() {
  if (!state.settings.lastBackupAt) {
    return '还没有导出过备份。建议每次训练后或换设备前备份。';
  }
  const date = new Date(state.settings.lastBackupAt);
  if (Number.isNaN(date.getTime())) return '已经导出过备份。';
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  return `上次导出：${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${hour}:${minute}`;
}

/* --------------------------------------------------------------- feedback */

function showToast(message, tone = 'info') {
  const element = document.getElementById('toast');
  if (!element) return;
  element.textContent = message;
  element.dataset.tone = tone;
  element.classList.add('show');
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => {
    element.classList.remove('show');
  }, 2800);
}

function persist() {
  try {
    saveState(state);
    return true;
  } catch {
    showToast('保存失败：浏览器存储空间不足或不可用', 'error');
    return false;
  }
}

function mutate(fn, { render = true, derived = false, toast = null, scrollTop = false } = {}) {
  try {
    const result = fn();
    persist();
    if (render) renderApp({ scrollTop });
    else if (derived) refreshDerived();
    if (toast) showToast(toast);
    return result;
  } catch (error) {
    showToast(error?.message || '操作失败', 'error');
    return undefined;
  }
}

/* ----------------------------------------------------------- audio / timer */

function ensureAudio() {
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!audioContext) audioContext = new AudioCtor();
    if (audioContext.state === 'suspended') audioContext.resume();
  } catch {
    // Audio is best-effort.
  }
}

function beep() {
  if (!audioContext) return;
  try {
    const start = audioContext.currentTime;
    for (let index = 0; index < 2; index += 1) {
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = index === 0 ? 880 : 1046;
      const offset = index * 0.24;
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.22, start + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.2);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(start + offset);
      oscillator.stop(start + offset + 0.22);
    }
  } catch {
    // Ignore audio errors.
  }
}

function startTimerLoop() {
  window.clearInterval(timerInterval);
  timerInterval = window.setInterval(tickTimer, 250);
  tickTimer();
}

function stopTimerLoop() {
  window.clearInterval(timerInterval);
  timerInterval = null;
}

function updateTimerDom() {
  const timer = ui.timer;
  if (!timer) return;
  const timeElement = document.querySelector('#timer-dock .timer-time');
  if (timeElement) timeElement.textContent = formatClock(timer.remaining);
  const bar = document.querySelector('#timer-dock .timer-progress span');
  if (bar) {
    const percent = timer.total > 0 ? (timer.remaining / timer.total) * 100 : 0;
    bar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  }
}

function tickTimer() {
  const timer = ui.timer;
  if (!timer || timer.done) return;
  if (timer.running) {
    timer.remaining = Math.max(0, Math.ceil((timer.endAt - Date.now()) / 1000));
    if (timer.remaining <= 0) {
      timer.remaining = 0;
      timer.running = false;
      timer.done = true;
      stopTimerLoop();
      renderTimerDock();
      beep();
      if (typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate([200, 100, 200]);
        } catch {
          // Ignore unsupported vibration.
        }
      }
      showToast('休息结束，可以开始下一组了');
      window.clearTimeout(timerCloseTimeout);
      timerCloseTimeout = window.setTimeout(() => {
        if (ui.timer === timer) {
          ui.timer = null;
          renderTimerDock();
        }
      }, 6500);
      return;
    }
  }
  updateTimerDom();
}

function renderTimerDock() {
  const dock = document.getElementById('timer-dock');
  if (!dock) return;
  const timer = ui.timer;
  if (!timer) {
    dock.innerHTML = '';
    return;
  }
  const status = timer.done ? '休息结束' : timer.running ? '组间休息' : '已暂停';
  const percent = timer.total > 0 ? (timer.remaining / timer.total) * 100 : 0;
  dock.innerHTML = `<div class="timer-dock ${timer.done ? 'is-done' : ''}" role="status" aria-live="polite">
    <div class="timer-main">
      <span class="timer-label">${status} · ${esc(timer.label)}</span>
      <strong class="timer-time">${formatClock(timer.remaining)}</strong>
    </div>
    <div class="timer-actions">
      ${
        timer.done
          ? `<button type="button" class="timer-btn timer-primary" data-action="timer-stop">知道了</button>`
          : `<button type="button" class="timer-btn" data-action="timer-add" data-seconds="15">+15s</button>
             <button type="button" class="timer-btn" data-action="timer-toggle">${timer.running ? '暂停' : '继续'}</button>
             <button type="button" class="timer-btn timer-quiet" data-action="timer-stop">结束</button>`
      }
    </div>
    <div class="timer-progress"><span style="width:${Math.max(0, Math.min(100, percent))}%"></span></div>
  </div>`;
}

function startRestTimer(exerciseId, setId) {
  const workout = getWorkout(state, ui.dateKey);
  const exercise = workout?.exercises?.find((item) => item.id === exerciseId);
  const set = exercise?.sets?.find((item) => item.id === setId);
  if (!exercise || !set) {
    showToast('找不到这一组记录', 'error');
    return;
  }
  const seconds = set.restSec ?? state.settings.defaultRestSec;
  if (!seconds || seconds <= 0) {
    showToast('请先填写这一组的休息秒数', 'error');
    return;
  }
  const index = exercise.sets.findIndex((item) => item.id === setId);
  window.clearTimeout(timerCloseTimeout);
  stopTimerLoop();
  ensureAudio();
  ui.timer = {
    label: `${exercise.name || '训练'} · 第 ${index + 1} 组后`,
    total: seconds,
    remaining: seconds,
    running: true,
    done: false,
    endAt: Date.now() + seconds * 1000,
  };
  renderTimerDock();
  startTimerLoop();
}

function toggleTimer() {
  const timer = ui.timer;
  if (!timer || timer.done) return;
  if (timer.running) {
    timer.remaining = Math.max(0, Math.ceil((timer.endAt - Date.now()) / 1000));
    timer.running = false;
    stopTimerLoop();
  } else {
    timer.endAt = Date.now() + timer.remaining * 1000;
    timer.running = true;
    startTimerLoop();
  }
  renderTimerDock();
}

function addTimerSeconds(seconds) {
  const timer = ui.timer;
  if (!timer || timer.done) return;
  timer.total += seconds;
  if (timer.running) timer.endAt += seconds * 1000;
  else timer.remaining += seconds;
  if (timer.running) tickTimer();
  else updateTimerDom();
}

function stopTimer() {
  stopTimerLoop();
  window.clearTimeout(timerCloseTimeout);
  ui.timer = null;
  renderTimerDock();
}

/* ------------------------------------------------------------- navigation */

function openSheet(sheet) {
  ui.sheet = sheet;
  ui.sheetFresh = true;
  renderApp();
}

function closeSheet() {
  if (!ui.sheet) return;
  ui.sheet = null;
  ui.sheetFresh = false;
  renderApp();
}

function switchTab(tab) {
  if (!['log', 'week', 'muscles', 'presets', 'settings'].includes(tab) || tab === ui.tab) return;
  ui.tab = tab;
  if (tab === 'week') ui.weekStart = startOfWeek(ui.dateKey);
  renderApp({ scrollTop: true });
}

function selectDate(dateKey) {
  if (!isValidDateKey(dateKey)) return;
  ui.dateKey = dateKey;
  renderApp({ scrollTop: true });
}

function openDay(dateKey) {
  if (!isValidDateKey(dateKey)) return;
  ui.dateKey = dateKey;
  ui.tab = 'log';
  ui.sheet = null;
  renderApp({ scrollTop: true });
}

/* --------------------------------------------------------------- rendering */

function renderTopbar() {
  return `<header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <span class="brand-mark">${icons.dumbbell}</span>
        <span class="brand-text"><strong>练迹</strong><small>TRAIN LOG</small></span>
      </div>
      <span class="local-badge">${icons.lock}<span>仅本机</span></span>
    </div>
  </header>`;
}

function renderBottomNav() {
  const tabs = [
    { id: 'log', label: '记录', icon: 'dumbbell' },
    { id: 'week', label: '周表', icon: 'week' },
    { id: 'muscles', label: '肌群', icon: 'layers' },
    { id: 'presets', label: '预设', icon: 'bookmark' },
    { id: 'settings', label: '设置', icon: 'settings' },
  ];
  return `<nav class="bottom-nav" aria-label="主导航">
    ${tabs
      .map(
        (tab) => `<button type="button" class="nav-item ${ui.tab === tab.id ? 'active' : ''}" data-action="switch-tab" data-tab="${tab.id}" aria-current="${ui.tab === tab.id ? 'page' : 'false'}">
          ${icons[tab.icon]}<span>${tab.label}</span>
        </button>`
      )
      .join('')}
  </nav>`;
}

function renderApp({ scrollTop = false } = {}) {
  const app = document.getElementById('app');
  if (!app) return;
  const sheetScroll = ui.sheet
    ? document.querySelector('.sheet-body')?.scrollTop || 0
    : 0;
  app.innerHTML = `<div class="app-shell">
    ${renderTopbar()}
    <main class="main">${renderTab()}</main>
    ${renderBottomNav()}
  </div>${ui.sheet ? renderSheet() : ''}`;
  if (ui.sheet && sheetScroll > 0) {
    const body = app.querySelector('.sheet-body');
    if (body) body.scrollTop = sheetScroll;
  }
  ui.sheetFresh = false;
  document.body.classList.toggle('sheet-open', Boolean(ui.sheet));
  renderTimerDock();
  if (scrollTop) window.scrollTo(0, 0);
}

function renderTab() {
  if (ui.tab === 'week') return renderWeek();
  if (ui.tab === 'muscles') return renderMuscles();
  if (ui.tab === 'presets') return renderPresets();
  if (ui.tab === 'settings') return renderSettings();
  return renderLog();
}

function renderLog() {
  const dateKey = ui.dateKey;
  const workout = getWorkout(state, dateKey);
  const exercises = workout?.exercises || [];
  return `<section class="page day-page">
    ${renderDayHeader(dateKey)}
    ${renderWeekStrip(dateKey)}
    ${renderTargetCard(dateKey)}
    <div id="compare-section">${renderCompareInner(dateKey)}</div>
    <div id="exercise-section">${renderExercises(dateKey)}</div>
    ${
      exercises.length > 0
        ? `<button type="button" class="btn btn-dashed add-exercise-btn" data-action="open-add-exercise">${icons.plus}<span>添加动作</span></button>`
        : ''
    }
  </section>`;
}

function renderDayHeader(dateKey) {
  const isToday = dateKey === todayKey();
  return `<header class="day-head">
    <div class="day-title">
      <p class="eyebrow">${formatYearMonth(dateKey)}</p>
      <h1>${weekdayLabel(dateKey)}<small>${formatMonthDay(dateKey)}</small></h1>
    </div>
    <div class="day-controls">
      <button type="button" class="pill-btn" data-action="go-today" ${isToday ? 'disabled' : ''}>今天</button>
      <button type="button" class="round-btn" data-action="shift-week" data-delta="-1" aria-label="上一周">${icons.chevronLeft}</button>
      <label class="round-btn picker" aria-label="选择日期">
        ${icons.calendar}
        <input type="date" data-role="date-picker" value="${dateKey}" aria-label="选择日期">
      </label>
      <button type="button" class="round-btn" data-action="shift-week" data-delta="1" aria-label="下一周">${icons.chevronRight}</button>
    </div>
  </header>`;
}

function renderWeekStrip(dateKey) {
  const days = weekDates(startOfWeek(dateKey));
  return `<div class="week-strip" role="group" aria-label="本周日期">
    ${days
      .map((day) => {
        const selected = day === dateKey;
        const isToday = day === todayKey();
        const hasMark =
          hasWorkoutRecord(state, day) || Boolean(state.timeGrid[day]);
        return `<button type="button" class="week-day ${selected ? 'selected' : ''} ${isToday ? 'today' : ''}" data-action="select-date" data-date="${day}" aria-label="${weekdayLabel(day)} ${formatMonthDay(day)}" aria-pressed="${selected}">
          <span>${weekdayShort(day)}</span>
          <strong>${Number(day.slice(8))}</strong>
          <i class="day-mark ${hasMark ? 'has' : ''}"></i>
        </button>`;
      })
      .join('')}
  </div>`;
}

function renderMuscleChip(id, extraClass = '') {
  const muscle = getMuscle(state, id);
  if (!muscle) return '';
  return `<span class="mg-chip ${extraClass} ${muscle.archived ? 'is-archived' : ''}" style="--mg:${muscle.color}; background:${hexToRgba(muscle.color, 0.15)}; color:${muscle.color}">
    <span class="mg-dot"></span>${esc(muscle.name)}${muscle.archived ? '<em>停用</em>' : ''}
  </span>`;
}

function renderTargetCard(dateKey) {
  const workout = getWorkout(state, dateKey);
  const targets = workout?.targetMuscleIds || [];
  return `<section class="card target-card">
    <div class="section-head compact">
      <div><p class="eyebrow">TARGET</p><h2>今日目标肌群</h2></div>
      <button type="button" class="text-btn" data-action="open-targets">${targets.length ? `${icons.edit}<span>编辑</span>` : '选择'}</button>
    </div>
    <div class="mg-chips">
      ${
        targets.length > 0
          ? targets.map((id) => renderMuscleChip(id)).join('')
          : '<span class="placeholder">还没有选择今天要练的肌群</span>'
      }
    </div>
  </section>`;
}

function renderCompareInner(dateKey) {
  const comparisons = dayComparisons(state, dateKey);
  if (comparisons.length === 0) return '';
  const cards = comparisons
    .map(({ muscleId, previous }) => {
      const muscle = getMuscle(state, muscleId);
      const color = muscle?.color || '#A8B3A6';
      const name = esc(muscle?.name || '未知肌群');
      if (!previous) {
        return `<div class="prev-card is-empty" style="--mg:${color}">
          <span class="prev-card-head"><span class="mg-dot"></span><span>${name}</span></span>
          <strong>暂无上次记录</strong>
          <span class="prev-card-meta">完成这次后会出现在这里</span>
        </div>`;
      }
      const stats = sessionStats(previous.exercises);
      return `<button type="button" class="prev-card" data-action="open-prev" data-muscle="${esc(muscleId)}" style="--mg:${color}">
        <span class="prev-card-head">
          <span class="mg-dot"></span><span>${name}</span>
          <span class="prev-card-tag">${esc(pastSessionLabel(previous.dateKey, dateKey))}</span>
        </span>
        <strong>${esc(formatMonthDay(previous.dateKey))}</strong>
        <span class="prev-card-meta">${stats.exerciseCount} 个动作 · ${stats.setCount} 组${stats.totalVolume > 0 ? ` · ${formatVolume(stats.totalVolume)} ${state.settings.unit}` : ''}</span>
        <span class="prev-card-link">查看全部 ${icons.chevronRight}</span>
      </button>`;
    })
    .join('');
  return `<section class="compare-section">
    <div class="section-head compact">
      <div><p class="eyebrow">LAST SESSION</p><h2>上次同肌群</h2></div>
      <span class="hint">自动对比最近一次</span>
    </div>
    <div class="compare-scroll">${cards}</div>
  </section>`;
}

function renderExercises(dateKey) {
  const workout = getWorkout(state, dateKey);
  const exercises = workout?.exercises || [];
  if (exercises.length === 0) {
    const targets = workout?.targetMuscleIds || [];
    if (targets.length === 0) {
      return `<div class="empty-card card">
        <span class="empty-orb">${icons.dumbbell}</span>
        <h3>今天练什么？</h3>
        <p>先选一个或多个目标肌群。</p>
        <button type="button" class="btn" data-action="open-targets">选择目标肌群</button>
      </div>`;
    }
    return `<div class="empty-card card">
      <span class="empty-orb">${icons.plus}</span>
      <h3>还没有训练动作</h3>
      <p>添加动作后，逐组记录重量、次数和组间休息。</p>
      <button type="button" class="btn" data-action="open-add-exercise">${icons.plus} 添加动作</button>
    </div>`;
  }
  return `<div class="exercise-list">
    ${exercises.map((exercise) => renderExerciseCard(dateKey, exercise)).join('')}
  </div>`;
}

function renderExerciseCard(dateKey, exercise) {
  const workout = getWorkout(state, dateKey);
  const targets = workout?.targetMuscleIds || [];
  const optionIds = [...targets];
  if (!optionIds.includes(exercise.muscleGroupId)) {
    optionIds.push(exercise.muscleGroupId);
  }
  const options = optionIds
    .map((id) => {
      const muscle = getMuscle(state, id);
      return `<option value="${esc(id)}" ${id === exercise.muscleGroupId ? 'selected' : ''}>${esc(muscle?.name || '未知肌群')}${muscle?.archived ? '（停用）' : ''}</option>`;
    })
    .join('');
  const previous = findPreviousSession(state, dateKey, exercise.muscleGroupId);
  const matched = previous ? matchingPreviousSets(previous, exercise.name) : null;
  const stats = exerciseStats(exercise);
  const sets = exercise.sets || [];
  const unilateral = Boolean(exercise.unilateral);
  const collapsed = Boolean(exercise.collapsed);
  return `<article class="card exercise-card ${collapsed ? 'is-collapsed' : ''}" data-exercise-id="${esc(exercise.id)}">
    <div class="exercise-head">
      <input class="exercise-name" data-field="exercise-name" value="${esc(exercise.name)}" placeholder="动作名称" maxlength="40" autocomplete="off" enterkeyhint="done" aria-label="动作名称">
      <button type="button" class="icon-btn ghost collapse-btn" data-action="toggle-collapsed" data-exercise-id="${esc(exercise.id)}" aria-label="${collapsed ? '展开这个动作' : '折叠这个动作'}" aria-expanded="${!collapsed}">${collapsed ? icons.chevronRight : icons.chevronDown}</button>
      <button type="button" class="icon-btn ghost danger-hover" data-action="remove-exercise" data-exercise-id="${esc(exercise.id)}" aria-label="删除这个动作">${icons.trash}</button>
    </div>
    <div class="exercise-sub">
      <div class="exercise-tags">
        <label class="mg-select-wrap">
          <span class="sr-only">所属肌群</span>
          <select class="mg-select" data-field="exercise-muscle" data-exercise-id="${esc(exercise.id)}">${options}</select>
        </label>
        <label class="mg-select-wrap">
          <span class="sr-only">动作类型</span>
          <select class="mg-select side-select ${unilateral ? 'is-unilateral' : ''}" data-field="exercise-side" data-exercise-id="${esc(exercise.id)}" aria-label="动作类型">
            <option value="0" ${unilateral ? '' : 'selected'}>双侧</option>
            <option value="1" ${unilateral ? 'selected' : ''}>单侧</option>
          </select>
        </label>
      </div>
      <span class="exercise-stats" data-role="exercise-stats">${formatExerciseStats(stats)}</span>
    </div>
    ${
      collapsed
        ? ''
        : `<button type="button" class="prev-inline" data-action="${previous ? 'open-prev' : 'noop'}" data-muscle="${esc(exercise.muscleGroupId)}" data-role="prev-inline" ${previous ? '' : 'disabled'}>
            ${icons.history}
            <span class="prev-inline-label">${previous ? `上次 ${esc(formatMonthDay(previous.dateKey))}` : '暂无上次记录'}</span>
            <span class="prev-inline-text">${
              previous
                ? matched
                  ? esc(formatSetsCompact(matched))
                  : '上次没练这个动作'
                : '同肌群训练会自动对比'
            }</span>
          </button>
          <div class="sets">
            <div class="set-row set-head">
              <span>组</span>
              <span>重量 <i>${state.settings.unit}</i></span>
              <span>次数</span>
              <span>组间休息 <i>秒</i></span>
              <span></span>
            </div>
            ${sets.map((set, index) => renderSetRow(exercise, set, index, sets.length)).join('')}
          </div>
          <button type="button" class="add-set-btn" data-action="add-set" data-exercise-id="${esc(exercise.id)}">
            ${icons.plus}<span>添加一组</span>
          </button>`
    }
  </article>`;
}

function renderSetRow(exercise, set, index, totalSets) {
  const isLast = index === totalSets - 1;
  const disabled = totalSets <= 1 ? 'disabled' : '';
  return `<div class="set-row" data-set-id="${esc(set.id)}">
    <span class="set-index">${index + 1}</span>
    <input class="set-input" type="number" inputmode="decimal" step="any" min="0" value="${set.weight ?? ''}" placeholder="—" data-field="weight" data-exercise-id="${esc(exercise.id)}" data-set-id="${esc(set.id)}" aria-label="第 ${index + 1} 组重量" autocomplete="off">
    <input class="set-input" type="number" inputmode="numeric" step="1" min="0" value="${set.reps ?? ''}" placeholder="—" data-field="reps" data-exercise-id="${esc(exercise.id)}" data-set-id="${esc(set.id)}" aria-label="第 ${index + 1} 组次数" autocomplete="off">
    ${
      isLast
        ? '<span class="rest-placeholder" title="最后一组没有下一组">—</span>'
        : `<div class="rest-wrap">
            <input class="set-input" type="number" inputmode="numeric" step="10" min="0" value="${set.restSec ?? ''}" placeholder="—" data-field="rest" data-exercise-id="${esc(exercise.id)}" data-set-id="${esc(set.id)}" aria-label="第 ${index + 1} 组后休息秒数" autocomplete="off">
            <button type="button" class="rest-timer-btn" data-action="start-rest" data-exercise-id="${esc(exercise.id)}" data-set-id="${esc(set.id)}" aria-label="开始第 ${index + 1} 组后的休息计时">${icons.play}</button>
          </div>`
    }
    <button type="button" class="icon-btn set-remove" data-action="remove-set" data-exercise-id="${esc(exercise.id)}" data-set-id="${esc(set.id)}" aria-label="删除第 ${index + 1} 组" ${disabled}>${icons.x}</button>
  </div>`;
}

function renderWeek() {
  const weekStart = ui.weekStart;
  const days = weekDates(weekStart);
  const isThisWeek = weekStart === startOfWeek(todayKey());
  const counts = weekMuscleCounts(state, weekStart);
  return `<section class="page week-page">
    <div class="page-head">
      <div>
        <p class="eyebrow">WEEKLY RHYTHM</p>
        <h1>每周训练时间</h1>
      </div>
      <button type="button" class="pill-btn" data-action="week-today" ${isThisWeek ? 'disabled' : ''}>本周</button>
    </div>
    <div class="week-nav card">
      <button type="button" class="icon-btn" data-action="week-shift" data-delta="-1" aria-label="上一周">${icons.chevronLeft}</button>
      <div class="week-range">
        <strong>${esc(weekRangeLabel(weekStart))}</strong>
        <span>按星期记录 · 早中晚</span>
      </div>
      <button type="button" class="icon-btn" data-action="week-shift" data-delta="1" aria-label="下一周">${icons.chevronRight}</button>
    </div>
    <div class="week-board">${days.map((day) => renderWeekDay(day)).join('')}</div>
    ${renderWeekSummary(counts, weekStart)}
  </section>`;
}

function renderWeekDay(dateKey) {
  const isToday = dateKey === todayKey();
  const slots = state.timeGrid[dateKey] || {};
  return `<article class="day-column ${isToday ? 'is-today' : ''}">
    <button type="button" class="day-column-head" data-action="open-day" data-date="${dateKey}" aria-label="打开 ${weekdayLabel(dateKey)} ${formatMonthDay(dateKey)} 的训练记录">
      <span class="dow">${weekdayLabel(dateKey)}</span>
      <strong>${Number(dateKey.slice(8))}</strong>
      ${isToday ? '<span class="today-dot">今天</span>' : ''}
    </button>
    <div class="day-slots">
      ${PERIODS.map((period) => {
        const ids = slots[period.id] || [];
        return `<button type="button" class="slot ${ids.length ? 'has' : ''}" data-action="open-slot" data-date="${dateKey}" data-period="${period.id}" aria-label="${weekdayLabel(dateKey)} ${formatMonthDay(dateKey)} ${period.label}">
          <span class="slot-label">${period.label}</span>
          <span class="slot-content">${
            ids.length
              ? ids.map((id) => renderSlotChip(id)).join('')
              : `<span class="slot-add">${icons.plus}</span>`
          }</span>
        </button>`;
      }).join('')}
    </div>
  </article>`;
}

function renderSlotChip(id) {
  const muscle = getMuscle(state, id);
  if (!muscle) return '';
  return `<span class="slot-chip ${muscle.archived ? 'is-archived' : ''}" style="--mg:${muscle.color}; background:${hexToRgba(muscle.color, 0.15)}; color:${muscle.color}">
    <span class="mg-dot"></span>${esc(muscle.name)}
  </span>`;
}

function renderWeekSummary(counts, weekStart) {
  const total = counts.reduce((sum, item) => sum + item.count, 0);
  if (counts.length === 0) {
    return `<section class="card week-summary">
      <div class="section-head compact">
        <div><p class="eyebrow">WEEK TOTAL</p><h2>本周肌群打卡</h2></div>
        <span class="hint">还没有记录</span>
      </div>
      <p class="empty-note">点上面的「早 / 中 / 晚」格子，标记当天练了哪些肌群。</p>
    </section>`;
  }
  return `<section class="card week-summary">
    <div class="section-head compact">
      <div><p class="eyebrow">WEEK TOTAL</p><h2>本周肌群打卡</h2></div>
      <span class="hint">共 ${total} 次</span>
    </div>
    <div class="summary-list">
      ${counts
        .map(({ muscleId, count }) => {
          const muscle = getMuscle(state, muscleId);
          if (!muscle) return '';
          return `<div class="summary-row" style="--mg:${muscle.color}">
            <span class="summary-name"><span class="mg-dot"></span>${esc(muscle.name)}${muscle.archived ? '<em>停用</em>' : ''}</span>
            <span class="summary-count"><strong>${count}</strong> 次</span>
          </div>`;
        })
        .join('')}
    </div>
    <p class="small-note">${esc(weekRangeLabel(weekStart))}</p>
  </section>`;
}

function renderMuscles() {
  const active = state.muscleGroups.filter((muscle) => !muscle.archived);
  const archived = state.muscleGroups.filter((muscle) => muscle.archived);
  return `<section class="page muscles-page">
    <div class="page-head">
      <div>
        <p class="eyebrow">MUSCLE GROUPS</p>
        <h1>肌群</h1>
        <p class="page-sub">自定义训练分类，记录更贴合你的习惯。</p>
      </div>
    </div>
    <section class="card add-muscle-card">
      <form data-form="add-muscle" autocomplete="off">
        <div class="section-head compact"><h2>新建肌群</h2></div>
        <div class="inline-form">
          <input class="text-input" type="text" data-field="new-muscle-name" value="${esc(ui.newMuscleName)}" placeholder="例如：前臂、髋外展" maxlength="12" aria-label="新肌群名称" enterkeyhint="done">
          <button type="submit" class="btn small">${icons.plus}<span>添加</span></button>
        </div>
        ${renderSwatches(ui.newMuscleColor, 'new')}
        <p class="small-note">新肌群会立即出现在目标肌群和每周打卡中。</p>
      </form>
    </section>
    <div class="section-head list-head">
      <h2>我的肌群</h2><span class="hint">${active.length} 个</span>
    </div>
    <div class="muscle-list">
      ${
        active.length > 0
          ? active
              .map((muscle) => {
                const usage = muscleUsage(state, muscle.id);
                const presetCount = (state.presets || []).filter(
                  (preset) => preset.muscleGroupId === muscle.id
                ).length;
                return `<div class="card muscle-row">
                  <span class="mg-avatar" style="background:${hexToRgba(muscle.color, 0.15)}; color:${muscle.color}">${esc(muscle.name.slice(0, 1))}</span>
                  <div class="muscle-info">
                    <strong>${esc(muscle.name)}</strong>
                    <span>${usage.sessions} 次训练${usage.lastDate ? ` · 最近 ${esc(formatMonthDay(usage.lastDate))}` : ''}${presetCount > 0 ? ` · ${presetCount} 个预设` : ''}</span>
                  </div>
                  <button type="button" class="icon-btn" data-action="edit-muscle" data-muscle="${esc(muscle.id)}" aria-label="编辑 ${esc(muscle.name)}">${icons.edit}</button>
                </div>`;
              })
              .join('')
          : '<div class="card empty-note">还没有肌群，先在上面创建一个。</div>'
      }
    </div>
    ${
      archived.length > 0
        ? `<div class="section-head list-head">
            <h2>已停用</h2><span class="hint">历史记录仍保留</span>
          </div>
          <div class="muscle-list archived-list">
            ${archived
              .map(
                (muscle) => `<div class="card muscle-row is-archived">
                  <span class="mg-avatar" style="background:${hexToRgba(muscle.color, 0.1)}; color:${muscle.color}">${esc(muscle.name.slice(0, 1))}</span>
                  <div class="muscle-info"><strong>${esc(muscle.name)}</strong><span>已停用</span></div>
                  <button type="button" class="text-btn" data-action="restore-muscle" data-muscle="${esc(muscle.id)}">${icons.refresh}<span>恢复</span></button>
                </div>`
              )
              .join('')}
          </div>`
        : ''
    }
  </section>`;
}

function renderSwatches(selectedColor, context) {
  const action = context === 'new' ? 'pick-new-color' : 'pick-edit-color';
  return `<div class="swatches" role="group" aria-label="选择颜色">
    ${MUSCLE_COLORS.map((color) => {
      const selected = color.toUpperCase() === String(selectedColor).toUpperCase();
      return `<button type="button" class="swatch ${selected ? 'selected' : ''}" style="--swatch:${color}" data-action="${action}" data-color="${color}" aria-label="选择颜色 ${color}" aria-pressed="${selected}"></button>`;
    }).join('')}
  </div>`;
}

function renderMuscleOptions(groups, selectedId) {
  return groups
    .map(
      (muscle) => `<option value="${esc(muscle.id)}" ${muscle.id === selectedId ? 'selected' : ''}>${esc(muscle.name)}${muscle.archived ? '（停用）' : ''}</option>`
    )
    .join('');
}

function renderSideOptions(unilateral) {
  return `<option value="0" ${unilateral ? '' : 'selected'}>双侧</option>
    <option value="1" ${unilateral ? 'selected' : ''}>单侧</option>`;
}

function renderPresets() {
  const active = activeMuscles(state);
  if (!ui.newPresetMuscleId || !active.some((muscle) => muscle.id === ui.newPresetMuscleId)) {
    ui.newPresetMuscleId = active[0]?.id || '';
  }
  const presets = state.presets || [];
  const addForm =
    active.length > 0
      ? `<section class="card add-preset-card">
          <form data-form="add-preset" autocomplete="off">
            <div class="section-head compact"><h2>新建预设</h2></div>
            <div class="field-row">
              <div class="field">
                <label for="new-preset-muscle">肌群</label>
                <div class="select-wrap"><select id="new-preset-muscle" data-field="new-preset-muscle">${renderMuscleOptions(active, ui.newPresetMuscleId)}</select></div>
              </div>
              <div class="field">
                <label for="new-preset-side">类型</label>
                <div class="select-wrap"><select id="new-preset-side" data-field="new-preset-side">${renderSideOptions(ui.newPresetUnilateral)}</select></div>
              </div>
            </div>
            <div class="field">
              <label for="new-preset-name">动作名称</label>
              <input id="new-preset-name" class="text-input" type="text" data-field="new-preset-name" value="${esc(ui.newPresetName)}" placeholder="例如：杠铃卧推" maxlength="40" autocomplete="off" enterkeyhint="done">
            </div>
            <button type="submit" class="btn btn-block">${icons.plus}<span>添加预设</span></button>
            <p class="small-note form-note">预设会保存所属肌群和单侧 / 双侧设置，添加动作时一键带入。</p>
          </form>
        </section>`
      : `<section class="card empty-note">还没有可用的肌群，先到「肌群」页新建或恢复一个。</section>`;
  const rows = presets.length
    ? `<div class="preset-list">
        ${presets
          .map((preset) => {
            const muscle = getMuscle(state, preset.muscleGroupId);
            const color = muscle?.color || '#A8B3A6';
            const muscleLabel = `${muscle?.name || '未知肌群'}${muscle?.archived ? '（停用）' : ''}`;
            return `<div class="card muscle-row preset-row">
              <span class="mg-avatar" style="background:${hexToRgba(color, 0.15)}; color:${color}">${esc((muscle?.name || '?').slice(0, 1))}</span>
              <div class="muscle-info">
                <strong>${esc(preset.name)}</strong>
                <span>${esc(muscleLabel)} · ${preset.unilateral ? '单侧' : '双侧'}</span>
              </div>
              <div class="preset-actions">
                <button type="button" class="icon-btn" data-action="edit-preset" data-preset="${esc(preset.id)}" aria-label="编辑预设 ${esc(preset.name)}">${icons.edit}</button>
                <button type="button" class="icon-btn danger-hover" data-action="delete-preset" data-preset="${esc(preset.id)}" aria-label="删除预设 ${esc(preset.name)}">${icons.trash}</button>
              </div>
            </div>`;
          })
          .join('')}
      </div>`
    : `<div class="card empty-note">还没有动作预设。在上面填一个常用动作，之后添加动作时可以直接点选。</div>`;
  return `<section class="page presets-page">
    <div class="page-head">
      <div>
        <p class="eyebrow">EXERCISE PRESETS</p>
        <h1>动作预设</h1>
        <p class="page-sub">把常练的动作存成预设，添加动作时按肌群一键带入。</p>
      </div>
    </div>
    ${addForm}
    <div class="section-head list-head">
      <h2>我的预设</h2><span class="hint">${presets.length} 个</span>
    </div>
    ${rows}
    <p class="small-note presets-footnote">添加动作时，会按当前选中的肌群展示「我的预设」和「练过的动作」；点击其中一项就能直接加入当天。</p>
  </section>`;
}

function renderSettings() {
  const standalone = window.navigator.standalone === true;
  return `<section class="page settings-page">
    <div class="page-head">
      <div>
        <p class="eyebrow">SETTINGS</p>
        <h1>设置</h1>
      </div>
    </div>
    <section class="card setting-card">
      <div class="setting-row">
        <div class="setting-copy"><strong>重量单位</strong><span>只改变显示单位，不换算已记录的数字。</span></div>
        <div class="segmented" role="group" aria-label="重量单位">
          <button type="button" class="${state.settings.unit === 'kg' ? 'active' : ''}" data-action="set-unit" data-unit="kg">kg</button>
          <button type="button" class="${state.settings.unit === 'lb' ? 'active' : ''}" data-action="set-unit" data-unit="lb">lb</button>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-copy"><strong>默认组间休息</strong><span>新增一组时自动填入的秒数。</span></div>
        <label class="unit-input">
          <input type="number" inputmode="numeric" min="0" max="900" step="10" value="${state.settings.defaultRestSec}" data-field="default-rest" aria-label="默认组间休息秒数">
          <span>秒</span>
        </label>
      </div>
    </section>
    <section class="card data-card">
      <div class="section-head compact">
        <div><p class="eyebrow">BACKUP</p><h2>数据与备份</h2></div>
        <span class="mini-badge">${icons.lock}仅本机</span>
      </div>
      <p class="hint">数据只保存在这台设备的浏览器里，不会上传。换手机、清除网站数据前，请先导出备份。</p>
      <div class="btn-stack">
        <button type="button" class="btn" data-action="export-backup">${icons.download}<span>导出备份</span></button>
        <label class="btn btn-ghost file-btn">${icons.upload}<span>导入备份</span><input type="file" accept=".json,application/json" data-role="import-file"></label>
        <button type="button" class="btn danger-ghost" data-action="clear-data">清空本机数据</button>
      </div>
      <p class="small-note" data-role="last-backup">${esc(backupNote())}</p>
    </section>
    <section class="card install-card">
      <div class="install-head">
        <span class="install-icon">${icons.share}</span>
        <div><p class="eyebrow">INSTALL</p><h2>装到主屏幕</h2></div>
      </div>
      ${
        standalone
          ? `<p class="ok-note">${icons.check}<span>已从主屏幕运行，可以离线记录。</span></p>`
          : `<ol class="steps">
              <li><b>1</b><span>用 Safari 打开本页面</span></li>
              <li><b>2</b><span>点底部「分享」按钮</span></li>
              <li><b>3</b><span>选择「添加到主屏幕」</span></li>
            </ol>`
      }
      <p class="small-note">添加到主屏幕后像 App 一样全屏打开；首次加载需要联网，之后可离线使用。</p>
    </section>
    <p class="version-note">练迹 v${APP_VERSION} · 本地存储，离线可用</p>
  </section>`;
}

/* ---------------------------------------------------------------- sheets */

function sheetShell({ eyebrow = '', title, subtitle = '', body, footer = '' }) {
  return `<div class="sheet-backdrop ${ui.sheetFresh ? 'sheet-enter' : ''}" data-action="close-sheet"></div>
  <section class="sheet ${ui.sheetFresh ? 'sheet-enter' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="sheet-grip"></div>
    <header class="sheet-head">
      <div>
        ${eyebrow ? `<p class="eyebrow">${esc(eyebrow)}</p>` : ''}
        <h2>${title}</h2>
        ${subtitle ? `<p class="sheet-sub">${subtitle}</p>` : ''}
      </div>
      <button type="button" class="icon-btn" data-action="close-sheet" aria-label="关闭">${icons.x}</button>
    </header>
    <div class="sheet-body">${body}</div>
    ${footer ? `<footer class="sheet-foot">${footer}</footer>` : ''}
  </section>`;
}

function renderSheet() {
  if (!ui.sheet) return '';
  if (ui.sheet.type === 'targets') return renderTargetsSheet();
  if (ui.sheet.type === 'add-exercise') return renderAddExerciseSheet();
  if (ui.sheet.type === 'prev') return renderPrevSheet();
  if (ui.sheet.type === 'slot') return renderSlotSheet();
  if (ui.sheet.type === 'muscle') return renderMuscleSheet();
  if (ui.sheet.type === 'preset') return renderPresetSheet();
  return '';
}

function renderCheckList(groups, selected, action) {
  return `<div class="check-list">
    ${groups
      .map(
        (muscle) => `<button type="button" class="check-row ${selected.has(muscle.id) ? 'selected' : ''}" data-action="${action}" data-muscle="${esc(muscle.id)}" aria-pressed="${selected.has(muscle.id)}">
          <span class="mg-dot" style="background:${muscle.color}"></span>
          <span class="check-label">${esc(muscle.name)}${muscle.archived ? '<em>已停用</em>' : ''}</span>
          <span class="check-mark">${selected.has(muscle.id) ? icons.check : ''}</span>
        </button>`
      )
      .join('')}
  </div>`;
}

function renderTargetsSheet() {
  const workout = getWorkout(state, ui.dateKey);
  const selected = new Set(workout?.targetMuscleIds || []);
  const groups = state.muscleGroups.filter(
    (muscle) => !muscle.archived || selected.has(muscle.id)
  );
  const body = groups.length
    ? `<p class="sheet-note">选择今天要训练的肌群。已有动作的肌群不能直接取消。</p>
       ${renderCheckList(groups, selected, 'toggle-target')}`
    : `<div class="empty-inline"><p>还没有可用的肌群。</p><button type="button" class="btn small" data-action="go-muscles">去添加肌群</button></div>`;
  return sheetShell({
    eyebrow: 'TARGET',
    title: '今日目标肌群',
    subtitle: `${weekdayLabel(ui.dateKey)} · ${formatMonthDay(ui.dateKey)}`,
    body,
    footer: `<button type="button" class="btn btn-block" data-action="close-sheet">完成</button>`,
  });
}

function renderAddExerciseSheet() {
  const workout = getWorkout(state, ui.dateKey);
  const targets = workout?.targetMuscleIds || [];
  if (targets.length === 0) return '';
  if (!targets.includes(ui.addDraft.muscleGroupId)) {
    ui.addDraft.muscleGroupId = targets[0];
  }
  const groupId = ui.addDraft.muscleGroupId;
  const targetGroups = targets.map((id) => getMuscle(state, id)).filter(Boolean);
  const currentNameKeys = new Set(
    (workout.exercises || [])
      .filter((exercise) => exercise.muscleGroupId === groupId)
      .map((exercise) => exerciseNameKey(exercise.name))
  );
  const allPresets = presetsForMuscle(state, groupId);
  const presetKeys = new Set(allPresets.map((preset) => exerciseNameKey(preset.name)));
  const presets = allPresets.filter(
    (preset) => !currentNameKeys.has(exerciseNameKey(preset.name))
  );
  const allHistory = recentExercises(state, groupId, {
    beforeDateKey: ui.dateKey,
    limit: 50,
  });
  const history = allHistory.filter((item) => {
    const key = exerciseNameKey(item.name);
    return !currentNameKeys.has(key) && !presetKeys.has(key);
  });
  const presetRows = presets
    .map(
      (preset) => `<button type="button" class="quick-row" data-action="add-quick-exercise" data-name="${esc(preset.name)}" data-unilateral="${preset.unilateral ? '1' : '0'}">
        <span class="quick-mark">${icons.bookmark}</span>
        <span class="quick-main"><strong>${esc(preset.name)}</strong><small>${preset.unilateral ? '单侧' : '双侧'} · 预设</small></span>
        <span class="quick-plus">${icons.plus}</span>
      </button>`
    )
    .join('');
  const historyRows = history
    .map(
      (item) => `<button type="button" class="quick-row" data-action="add-quick-exercise" data-name="${esc(item.name)}" data-unilateral="${item.unilateral ? '1' : '0'}">
        <span class="quick-mark is-history">${icons.history}</span>
        <span class="quick-main"><strong>${esc(item.name)}</strong><small>${item.unilateral ? '单侧' : '双侧'} · ${esc(formatMonthDay(item.dateKey))} · ${item.sessions} 次</small></span>
        <span class="quick-plus">${icons.plus}</span>
      </button>`
    )
    .join('');
  const presetEmpty =
    allPresets.length === 0
      ? '这个肌群还没有预设，可以在「预设」页添加。'
      : '预设里的动作都已经在今天的记录里了。';
  const historyEmpty =
    allHistory.length === 0
      ? '这个肌群还没有练过的动作。'
      : '练过的动作都已经在预设或今天的记录里了。';
  const body = `<div class="field-row">
      <div class="field">
        <label for="add-exercise-group">肌群</label>
        <div class="select-wrap"><select id="add-exercise-group" data-field="add-group">${renderMuscleOptions(targetGroups, groupId)}</select></div>
      </div>
      <div class="field">
        <label for="add-exercise-side">类型</label>
        <div class="select-wrap"><select id="add-exercise-side" data-field="add-side">${renderSideOptions(ui.addDraft.unilateral)}</select></div>
      </div>
    </div>
    <div class="field">
      <label for="add-exercise-name">动作名称</label>
      <input id="add-exercise-name" class="text-input" type="text" data-field="add-name" value="${esc(ui.addDraft.name)}" placeholder="例如：杠铃卧推" maxlength="40" autocomplete="off" enterkeyhint="done">
    </div>
    <div class="quick-section">
      <div class="quick-head"><span class="eyebrow">MY PRESETS</span><span class="hint">点击直接添加</span></div>
      ${presetRows ? `<div class="quick-list">${presetRows}</div>` : `<p class="quick-empty">${presetEmpty}</p>`}
    </div>
    <div class="quick-section">
      <div class="quick-head"><span class="eyebrow">HISTORY</span><span class="hint">练过的动作</span></div>
      ${historyRows ? `<div class="quick-list">${historyRows}</div>` : `<p class="quick-empty">${historyEmpty}</p>`}
    </div>`;
  return sheetShell({
    eyebrow: 'EXERCISE',
    title: '添加训练动作',
    subtitle: `${weekdayLabel(ui.dateKey)} · ${formatMonthDay(ui.dateKey)}`,
    body,
    footer: `<button type="button" class="btn btn-block" data-action="confirm-add-exercise">添加到今天</button>`,
  });
}

function renderPrevSheet() {
  const { muscleId, dateKey } = ui.sheet;
  const previous = findPreviousSession(state, dateKey, muscleId);
  const muscle = getMuscle(state, muscleId);
  const title = '上次同肌群训练';
  if (!previous) {
    return sheetShell({
      eyebrow: 'HISTORY',
      title,
      subtitle: esc(muscle?.name || ''),
      body: '<p class="empty-note">还没有上一次训练记录。</p>',
      footer: '<button type="button" class="btn btn-block" data-action="close-sheet">知道了</button>',
    });
  }
  const stats = sessionStats(previous.exercises);
  const body = `<div class="prev-summary">
      <div class="prev-summary-date">
        <span class="prev-rel">${esc(pastSessionLabel(previous.dateKey, dateKey))}</span>
        <strong>${esc(formatMonthDay(previous.dateKey))} ${weekdayLabel(previous.dateKey)}</strong>
      </div>
      <div class="prev-summary-stats">${stats.exerciseCount} 个动作 · ${stats.setCount} 组${stats.totalVolume > 0 ? ` · ${formatVolume(stats.totalVolume)} ${state.settings.unit}` : ''}</div>
    </div>
    ${previous.exercises
      .map((exercise) => {
        const exerciseStat = exerciseStats(exercise);
        return `<div class="prev-exercise">
          <div class="prev-exercise-head">
            <strong>${esc(exercise.name || '未命名动作')}${exercise.unilateral ? '<em class="type-badge">单侧</em>' : ''}</strong>
            <span>${formatExerciseStats(exerciseStat)}</span>
          </div>
          <div class="prev-sets">
            ${(exercise.sets || [])
              .map(
                (set, index) => `<span class="prev-set"><i>${index + 1}</i><span>${set.weight === null ? '自重' : `${formatNumber(set.weight)}${state.settings.unit}`} × ${set.reps === null ? '—' : formatNumber(set.reps)}</span></span>`
              )
              .join('')}
          </div>
        </div>`;
      })
      .join('')}`;
  return sheetShell({
    eyebrow: 'HISTORY',
    title,
    subtitle: `${esc(muscle?.name || '')} · 最近一次`,
    body,
    footer: `<button type="button" class="btn btn-block" data-action="close-sheet">知道了</button>`,
  });
}

function renderSlotSheet() {
  const { dateKey, period } = ui.sheet;
  const periodLabel = PERIODS.find((item) => item.id === period)?.label || '';
  const periodTitles = { morning: '早间打卡', noon: '午间打卡', evening: '晚间打卡' };
  const selected = new Set(getSlot(state, dateKey, period));
  const groups = state.muscleGroups.filter(
    (muscle) => !muscle.archived || selected.has(muscle.id)
  );
  const workout = getWorkout(state, dateKey);
  const dayTargets = (workout?.targetMuscleIds || []).filter((id) => {
    const muscle = getMuscle(state, id);
    return muscle && !muscle.archived;
  });
  const body = groups.length
    ? `<p class="sheet-note">标记这个时段实际练了哪些肌群。可以多选。</p>
       ${renderCheckList(groups, selected, 'toggle-slot')}`
    : `<div class="empty-inline"><p>还没有可用的肌群。</p><button type="button" class="btn small" data-action="go-muscles">去添加肌群</button></div>`;
  const footer = `<div class="sheet-actions">
    ${dayTargets.length > 0 ? `<button type="button" class="btn btn-ghost" data-action="slot-use-targets">${icons.spark}<span>带入当天目标</span></button>` : ''}
    <button type="button" class="btn" data-action="close-sheet">完成</button>
  </div>`;
  return sheetShell({
    eyebrow: 'TIME LOG',
    title: periodTitles[period] || `${periodLabel}时段打卡`,
    subtitle: `${weekdayLabel(dateKey)} · ${formatMonthDay(dateKey)}`,
    body,
    footer,
  });
}

function renderMuscleSheet() {
  const draft = ui.muscleDraft;
  const muscle = draft.id ? getMuscle(state, draft.id) : null;
  const used = muscle ? isMuscleUsed(state, muscle.id) : false;
  const body = `<div class="field">
      <label for="edit-muscle-name">肌群名称</label>
      <input id="edit-muscle-name" class="text-input" type="text" data-field="muscle-name" value="${esc(draft.name)}" maxlength="12" autocomplete="off" enterkeyhint="done">
    </div>
    ${renderSwatches(draft.color, 'edit')}
    <p class="sheet-note">${used ? '这个肌群已有训练记录或预设。删除时会改为停用，历史记录继续保留。' : '这个肌群还没有训练记录，可以放心删除。'}</p>`;
  return sheetShell({
    eyebrow: 'MUSCLE',
    title: '编辑肌群',
    body,
    footer: `<div class="sheet-actions-column">
      <button type="button" class="btn btn-block" data-action="save-muscle">保存</button>
      ${muscle ? `<button type="button" class="btn btn-block danger-ghost" data-action="delete-muscle">${used ? '停用并保留历史' : '删除肌群'}</button>` : ''}
    </div>`,
  });
}

function renderPresetSheet() {
  const draft = ui.presetDraft;
  const preset = draft.id ? getPreset(state, draft.id) : null;
  if (!preset) return '';
  const groups = state.muscleGroups.filter(
    (muscle) => !muscle.archived || muscle.id === preset.muscleGroupId
  );
  const body = `<div class="field">
      <label for="edit-preset-name">动作名称</label>
      <input id="edit-preset-name" class="text-input" type="text" data-field="preset-draft-name" value="${esc(draft.name)}" maxlength="40" autocomplete="off" enterkeyhint="done">
    </div>
    <div class="field-row">
      <div class="field">
        <label for="edit-preset-muscle">肌群</label>
        <div class="select-wrap"><select id="edit-preset-muscle" data-field="preset-draft-muscle">${renderMuscleOptions(groups, draft.muscleGroupId)}</select></div>
      </div>
      <div class="field">
        <label for="edit-preset-side">类型</label>
        <div class="select-wrap"><select id="edit-preset-side" data-field="preset-draft-side">${renderSideOptions(draft.unilateral)}</select></div>
      </div>
    </div>
    <p class="sheet-note">修改只影响以后添加的动作，已经记录在当天的动作不会跟着改变。</p>`;
  return sheetShell({
    eyebrow: 'PRESET',
    title: '编辑预设',
    body,
    footer: `<div class="sheet-actions-column">
      <button type="button" class="btn btn-block" data-action="save-preset">保存</button>
      <button type="button" class="btn btn-block danger-ghost" data-action="delete-preset" data-preset="${esc(preset.id)}">删除预设</button>
    </div>`,
  });
}

/* ------------------------------------------------------- targeted refresh */

function refreshDerived() {
  if (ui.tab !== 'log') return;
  const workout = getWorkout(state, ui.dateKey);
  if (!workout) return;
  for (const card of document.querySelectorAll('#app .exercise-card')) {
    const exerciseId = card.dataset.exerciseId;
    const exercise = workout.exercises.find((item) => item.id === exerciseId);
    if (!exercise) continue;
    const statsElement = card.querySelector('[data-role="exercise-stats"]');
    if (statsElement) {
      statsElement.textContent = formatExerciseStats(exerciseStats(exercise));
    }
    const prevButton = card.querySelector('[data-role="prev-inline"]');
    if (prevButton) {
      const previous = findPreviousSession(state, ui.dateKey, exercise.muscleGroupId);
      const matched = previous ? matchingPreviousSets(previous, exercise.name) : null;
      prevButton.dataset.action = previous ? 'open-prev' : 'noop';
      prevButton.dataset.muscle = exercise.muscleGroupId;
      prevButton.disabled = !previous;
      prevButton.innerHTML = `${icons.history}
        <span class="prev-inline-label">${previous ? `上次 ${esc(formatMonthDay(previous.dateKey))}` : '暂无上次记录'}</span>
        <span class="prev-inline-text">${
          previous
            ? matched
              ? esc(formatSetsCompact(matched))
              : '上次没练这个动作'
            : '同肌群训练会自动对比'
        }</span>`;
    }
  }
}

/* --------------------------------------------------------------- actions */

function openTargetEditor() {
  openSheet({ type: 'targets' });
}

function toggleTarget(muscleId) {
  mutate(() => {
    const workout = getWorkout(state, ui.dateKey);
    if (workout?.targetMuscleIds?.includes(muscleId)) {
      removeTarget(state, ui.dateKey, muscleId);
    } else {
      addTarget(state, ui.dateKey, muscleId);
    }
  });
}

function openAddExercise() {
  const workout = getWorkout(state, ui.dateKey);
  const targets = workout?.targetMuscleIds || [];
  if (targets.length === 0) {
    showToast('先选择今天要练的肌群');
    openTargetEditor();
    return;
  }
  if (!targets.includes(ui.addDraft.muscleGroupId)) {
    ui.addDraft.muscleGroupId = targets[0];
  }
  ui.addDraft.name = '';
  ui.addDraft.unilateral = false;
  openSheet({ type: 'add-exercise' });
}

function confirmAddExercise() {
  const name = ui.addDraft.name.trim();
  if (!name) {
    showToast('请输入动作名称', 'error');
    return;
  }
  try {
    addExercise(state, ui.dateKey, {
      name,
      muscleGroupId: ui.addDraft.muscleGroupId,
      unilateral: ui.addDraft.unilateral,
    });
  } catch (error) {
    showToast(error?.message || '添加失败', 'error');
    return;
  }
  persist();
  ui.addDraft.name = '';
  ui.addDraft.unilateral = false;
  ui.sheet = null;
  ui.sheetFresh = false;
  renderApp();
  showToast('已添加动作');
}

function addQuickExercise(name, unilateral) {
  try {
    addExercise(state, ui.dateKey, {
      name,
      muscleGroupId: ui.addDraft.muscleGroupId,
      unilateral,
    });
  } catch (error) {
    showToast(error?.message || '添加失败', 'error');
    return;
  }
  persist();
  ui.addDraft.name = '';
  ui.sheet = null;
  ui.sheetFresh = false;
  renderApp();
  showToast('已添加动作');
}

function toggleExerciseCollapsed(exerciseId) {
  mutate(() => {
    const workout = getWorkout(state, ui.dateKey);
    const exercise = workout?.exercises?.find((item) => item.id === exerciseId);
    if (!exercise) throw new Error('动作不存在');
    updateExercise(state, ui.dateKey, exerciseId, {
      collapsed: !exercise.collapsed,
    });
  });
}

function openPresetEditor(presetId) {
  const preset = getPreset(state, presetId);
  if (!preset) return;
  ui.presetDraft = {
    id: preset.id,
    name: preset.name,
    muscleGroupId: preset.muscleGroupId,
    unilateral: Boolean(preset.unilateral),
  };
  openSheet({ type: 'preset' });
}

function savePresetDraft() {
  const draft = ui.presetDraft;
  if (!draft.id) return;
  try {
    updatePreset(state, draft.id, {
      name: draft.name,
      muscleGroupId: draft.muscleGroupId,
      unilateral: draft.unilateral,
    });
  } catch (error) {
    showToast(error?.message || '保存失败', 'error');
    return;
  }
  persist();
  ui.sheet = null;
  ui.sheetFresh = false;
  renderApp();
  showToast('已保存预设');
}

function deletePresetAction(presetId) {
  const id = presetId || ui.presetDraft.id;
  if (!id) return;
  const preset = getPreset(state, id);
  if (!preset) return;
  if (!window.confirm(`删除预设「${preset.name}」？`)) return;
  removePreset(state, id);
  persist();
  ui.sheet = null;
  ui.sheetFresh = false;
  renderApp();
  showToast('已删除预设');
}

function addPresetFromForm() {
  try {
    addPreset(state, {
      name: ui.newPresetName,
      muscleGroupId: ui.newPresetMuscleId,
      unilateral: ui.newPresetUnilateral,
    });
  } catch (error) {
    showToast(error?.message || '添加失败', 'error');
    return;
  }
  persist();
  ui.newPresetName = '';
  renderApp();
  showToast('已添加预设');
}

function removeExerciseAction(exerciseId) {
  const workout = getWorkout(state, ui.dateKey);
  const exercise = workout?.exercises?.find((item) => item.id === exerciseId);
  if (!exercise) return;
  const hasData = (exercise.sets || []).some(
    (set) => set.weight !== null || set.reps !== null
  );
  const label = exercise.name || '这个动作';
  if (hasData && !window.confirm(`删除「${label}」和它的全部组记录？`)) return;
  mutate(() => removeExercise(state, ui.dateKey, exerciseId), {
    toast: '已删除动作',
  });
}

function removeSetAction(exerciseId, setId) {
  const workout = getWorkout(state, ui.dateKey);
  const exercise = workout?.exercises?.find((item) => item.id === exerciseId);
  const set = exercise?.sets?.find((item) => item.id === setId);
  if (!set) return;
  if (
    (set.weight !== null || set.reps !== null) &&
    !window.confirm('删除这一组的重量和次数记录？')
  ) {
    return;
  }
  mutate(() => removeSet(state, ui.dateKey, exerciseId, setId));
}

function openPrev(muscleId) {
  const previous = findPreviousSession(state, ui.dateKey, muscleId);
  if (!previous) {
    showToast('还没有上一次同肌群记录');
    return;
  }
  openSheet({ type: 'prev', muscleId, dateKey: ui.dateKey });
}

function openSlotSheet(dateKey, period) {
  if (!isValidDateKey(dateKey)) return;
  openSheet({ type: 'slot', dateKey, period });
}

function toggleSlotAction(muscleId) {
  const { dateKey, period } = ui.sheet || {};
  if (!dateKey || !period) return;
  mutate(() => toggleSlot(state, dateKey, period, muscleId));
}

function useDayTargetsForSlot() {
  const { dateKey, period } = ui.sheet || {};
  if (!dateKey || !period) return;
  const workout = getWorkout(state, dateKey);
  const targetIds = workout?.targetMuscleIds || [];
  if (targetIds.length === 0) {
    showToast('当天还没有目标肌群');
    return;
  }
  const added = mutate(() => addSlotMuscles(state, dateKey, period, targetIds));
  if (added === undefined) return;
  showToast(added > 0 ? '已带入当天的目标肌群' : '当天目标肌群已经都在这里了');
}

function openMuscleEditor(muscleId) {
  const muscle = getMuscle(state, muscleId);
  if (!muscle) return;
  ui.muscleDraft = {
    id: muscle.id,
    name: muscle.name,
    color: muscle.color,
  };
  openSheet({ type: 'muscle' });
}

function saveMuscleDraft() {
  const draft = ui.muscleDraft;
  if (!draft.id) return;
  try {
    updateMuscle(state, draft.id, { name: draft.name, color: draft.color });
  } catch (error) {
    showToast(error?.message || '保存失败', 'error');
    return;
  }
  persist();
  ui.sheet = null;
  ui.sheetFresh = false;
  renderApp();
  showToast('已保存肌群');
}

function deleteMuscleAction() {
  const muscle = ui.muscleDraft.id ? getMuscle(state, ui.muscleDraft.id) : null;
  if (!muscle) return;
  const used = isMuscleUsed(state, muscle.id);
  const message = used
    ? `「${muscle.name}」已有训练记录或预设，将停用它并从选择列表中隐藏，历史记录会保留。继续吗？`
    : `删除肌群「${muscle.name}」？`;
  if (!window.confirm(message)) return;
  try {
    const result = deleteMuscle(state, muscle.id);
    persist();
    ui.sheet = null;
    ui.sheetFresh = false;
    renderApp();
    showToast(result === 'archived' ? '已停用，历史记录保留' : '已删除肌群');
  } catch (error) {
    showToast(error?.message || '删除失败', 'error');
  }
}

function addMuscleFromForm() {
  try {
    addMuscle(state, ui.newMuscleName, ui.newMuscleColor);
  } catch (error) {
    showToast(error?.message || '添加失败', 'error');
    return;
  }
  persist();
  ui.newMuscleName = '';
  ui.newMuscleColor = nextMuscleColor(state);
  renderApp();
  showToast('已添加肌群');
}

function resetUiAfterDataChange() {
  ui.sheet = null;
  ui.sheetFresh = false;
  ui.addDraft = { muscleGroupId: '', name: '', unilateral: false };
  ui.muscleDraft = { id: null, name: '', color: MUSCLE_COLORS[0] };
  ui.presetDraft = { id: null, name: '', muscleGroupId: '', unilateral: false };
  ui.newMuscleName = '';
  ui.newMuscleColor = nextMuscleColor(state);
  ui.newPresetName = '';
  ui.newPresetMuscleId = '';
  ui.newPresetUnilateral = false;
  // after an import or reset the previous selection may no longer exist
  ui.weekStart = startOfWeek(ui.dateKey);
  stopTimer();
}

function clearAllData() {
  if (
    !window.confirm(
      '确定清空所有本地训练数据吗？这会删除所有肌群、动作、周打卡和设置，且无法恢复。'
    )
  ) {
    return;
  }
  state = createDefaultState();
  resetUiAfterDataChange();
  persist();
  renderApp({ scrollTop: true });
  showToast('已清空本机数据');
}

function downloadBlob(text, filename) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function markBackup() {
  state.settings.lastBackupAt = new Date().toISOString();
  persist();
  const note = document.querySelector('[data-role="last-backup"]');
  if (note) note.textContent = backupNote();
}

function exportBackup() {
  const payload = JSON.stringify(makeBackup(state), null, 2);
  const filename = `lianji-backup-${todayKey()}.json`;
  const shareFile = () => {
    try {
      const file = new File([payload], filename, { type: 'application/json' });
      if (
        /iPhone|iPad|iPod/.test(navigator.userAgent) &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] })
      ) {
        return navigator
          .share({ files: [file], title: '练迹备份' })
          .then(() => {
            markBackup();
            showToast('备份已导出');
            return true;
          })
          .catch((error) => {
            if (error?.name === 'AbortError') return true;
            downloadBlob(payload, filename);
            markBackup();
            showToast('备份已导出');
            return true;
          });
      }
    } catch {
      // Fall through to a regular download.
    }
    downloadBlob(payload, filename);
    markBackup();
    showToast('备份已导出');
    return true;
  };
  shareFile();
}

async function handleImportFile(file) {
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) {
    showToast('备份文件太大，请确认选择了正确的文件', 'error');
    return;
  }
  let nextState;
  try {
    const text = await file.text();
    nextState = parseBackup(text);
  } catch (error) {
    showToast(error?.message || '导入失败', 'error');
    return;
  }
  if (
    !window.confirm(
      '导入会替换这台设备上现有的全部训练数据，确定继续吗？建议先导出当前备份。'
    )
  ) {
    return;
  }
  state = nextState;
  resetUiAfterDataChange();
  persist();
  renderApp({ scrollTop: true });
  showToast('已导入备份');
}

/* ---------------------------------------------------------------- events */

function handleClick(event) {
  const element = event.target.closest('[data-action]');
  if (!element) return;
  const action = element.dataset.action;
  if (!action || action === 'noop') return;

  switch (action) {
    case 'switch-tab':
      switchTab(element.dataset.tab);
      break;
    case 'select-date':
      selectDate(element.dataset.date);
      break;
    case 'shift-week':
      ui.dateKey = addDays(ui.dateKey, Number(element.dataset.delta) * 7);
      renderApp({ scrollTop: true });
      break;
    case 'go-today':
      ui.dateKey = todayKey();
      renderApp({ scrollTop: true });
      break;
    case 'open-targets':
      openTargetEditor();
      break;
    case 'close-sheet':
      closeSheet();
      break;
    case 'toggle-target':
      toggleTarget(element.dataset.muscle);
      break;
    case 'open-add-exercise':
      openAddExercise();
      break;
    case 'confirm-add-exercise':
      confirmAddExercise();
      break;
    case 'add-quick-exercise':
      addQuickExercise(
        element.dataset.name || '',
        element.dataset.unilateral === '1'
      );
      break;
    case 'toggle-collapsed':
      toggleExerciseCollapsed(element.dataset.exerciseId);
      break;
    case 'edit-preset':
      openPresetEditor(element.dataset.preset);
      break;
    case 'save-preset':
      savePresetDraft();
      break;
    case 'delete-preset':
      deletePresetAction(element.dataset.preset);
      break;
    case 'add-set':
      mutate(() => addSet(state, ui.dateKey, element.dataset.exerciseId));
      break;
    case 'remove-set':
      removeSetAction(element.dataset.exerciseId, element.dataset.setId);
      break;
    case 'remove-exercise':
      removeExerciseAction(element.dataset.exerciseId);
      break;
    case 'start-rest':
      startRestTimer(element.dataset.exerciseId, element.dataset.setId);
      break;
    case 'open-prev':
      openPrev(element.dataset.muscle);
      break;
    case 'open-slot':
      openSlotSheet(element.dataset.date, element.dataset.period);
      break;
    case 'toggle-slot':
      toggleSlotAction(element.dataset.muscle);
      break;
    case 'slot-use-targets':
      useDayTargetsForSlot();
      break;
    case 'open-day':
      openDay(element.dataset.date);
      break;
    case 'week-shift':
      ui.weekStart = addDays(ui.weekStart, Number(element.dataset.delta) * 7);
      renderApp();
      break;
    case 'week-today':
      ui.weekStart = startOfWeek(todayKey());
      renderApp();
      break;
    case 'edit-muscle':
      openMuscleEditor(element.dataset.muscle);
      break;
    case 'save-muscle':
      saveMuscleDraft();
      break;
    case 'delete-muscle':
      deleteMuscleAction();
      break;
    case 'restore-muscle':
      mutate(() => restoreMuscle(state, element.dataset.muscle), {
        toast: '已恢复肌群',
      });
      break;
    case 'pick-new-color': {
      ui.newMuscleColor = element.dataset.color;
      updateSwatchSelection(element.closest('.swatches'), ui.newMuscleColor);
      break;
    }
    case 'pick-edit-color': {
      ui.muscleDraft.color = element.dataset.color;
      updateSwatchSelection(element.closest('.swatches'), ui.muscleDraft.color);
      break;
    }
    case 'set-unit':
      mutate(() => setUnit(state, element.dataset.unit));
      break;
    case 'export-backup':
      exportBackup();
      break;
    case 'clear-data':
      clearAllData();
      break;
    case 'go-muscles':
      ui.sheet = null;
      ui.sheetFresh = false;
      ui.tab = 'muscles';
      renderApp({ scrollTop: true });
      break;
    case 'timer-toggle':
      toggleTimer();
      break;
    case 'timer-add':
      addTimerSeconds(Number(element.dataset.seconds) || 15);
      break;
    case 'timer-stop':
      stopTimer();
      break;
    default:
      break;
  }
}

function updateSwatchSelection(container, color) {
  if (!container) return;
  for (const swatch of container.querySelectorAll('.swatch')) {
    const selected =
      swatch.dataset.color.toUpperCase() === String(color).toUpperCase();
    swatch.classList.toggle('selected', selected);
    swatch.setAttribute('aria-pressed', String(selected));
  }
}

function handleInput(event) {
  const target = event.target;
  const field = target.dataset.field;
  if (!field) return;

  if (field === 'weight' || field === 'reps' || field === 'rest') {
    const exerciseId = target.dataset.exerciseId;
    const setId = target.dataset.setId;
    if (!exerciseId || !setId) return;
    const patch = {};
    patch[field === 'rest' ? 'restSec' : field] = target.value;
    mutate(
      () => updateSet(state, ui.dateKey, exerciseId, setId, patch),
      { render: false, derived: true }
    );
    return;
  }

  if (field === 'exercise-name') {
    const exerciseId = target.closest('[data-exercise-id]')?.dataset.exerciseId;
    if (!exerciseId) return;
    mutate(
      () => updateExercise(state, ui.dateKey, exerciseId, { name: target.value }),
      { render: false, derived: true }
    );
    return;
  }

  if (field === 'add-name') {
    ui.addDraft.name = target.value;
    return;
  }
  if (field === 'new-muscle-name') {
    ui.newMuscleName = target.value;
    return;
  }
  if (field === 'muscle-name') {
    ui.muscleDraft.name = target.value;
    return;
  }
  if (field === 'new-preset-name') {
    ui.newPresetName = target.value;
    return;
  }
  if (field === 'preset-draft-name') {
    ui.presetDraft.name = target.value;
    return;
  }
  if (field === 'default-rest') {
    if (target.value === '') return;
    const value = Number.parseFloat(target.value);
    if (!Number.isFinite(value)) return;
    const seconds = Math.max(0, Math.min(900, Math.round(value)));
    if (seconds === state.settings.defaultRestSec) return;
    try {
      setDefaultRest(state, seconds);
      persist();
    } catch (error) {
      showToast(error?.message || '设置失败', 'error');
    }
  }
}

function handleChange(event) {
  const target = event.target;

  if (target.matches('[data-role="date-picker"]')) {
    if (isValidDateKey(target.value)) {
      ui.dateKey = target.value;
      renderApp({ scrollTop: true });
    }
    return;
  }

  if (target.matches('[data-role="import-file"]')) {
    const file = target.files?.[0] || null;
    target.value = '';
    if (file) handleImportFile(file);
    return;
  }

  const field = target.dataset.field;
  if (field === 'exercise-muscle') {
    const exerciseId = target.dataset.exerciseId;
    if (!exerciseId) return;
    mutate(() =>
      updateExercise(state, ui.dateKey, exerciseId, {
        muscleGroupId: target.value,
      })
    );
    return;
  }

  if (field === 'exercise-side') {
    const exerciseId = target.dataset.exerciseId;
    if (!exerciseId) return;
    mutate(() =>
      updateExercise(state, ui.dateKey, exerciseId, {
        unilateral: target.value === '1',
      })
    );
    return;
  }

  if (field === 'add-group') {
    ui.addDraft.muscleGroupId = target.value;
    renderApp();
    return;
  }

  if (field === 'add-side') {
    ui.addDraft.unilateral = target.value === '1';
    return;
  }

  if (field === 'new-preset-muscle') {
    ui.newPresetMuscleId = target.value;
    return;
  }
  if (field === 'new-preset-side') {
    ui.newPresetUnilateral = target.value === '1';
    return;
  }
  if (field === 'preset-draft-muscle') {
    ui.presetDraft.muscleGroupId = target.value;
    return;
  }
  if (field === 'preset-draft-side') {
    ui.presetDraft.unilateral = target.value === '1';
    return;
  }

  if (field === 'default-rest') {
    target.value = state.settings.defaultRestSec;
  }
}

function handleSubmit(event) {
  const form = event.target;
  if (form.matches('[data-form="add-muscle"]')) {
    event.preventDefault();
    addMuscleFromForm();
    return;
  }
  if (form.matches('[data-form="add-preset"]')) {
    event.preventDefault();
    addPresetFromForm();
  }
}

function handleKeydown(event) {
  if (event.key === 'Escape' && ui.sheet) {
    closeSheet();
    return;
  }
  if (
    event.key === 'Enter' &&
    (event.target.id === 'add-exercise-name' ||
      event.target.id === 'edit-muscle-name' ||
      event.target.id === 'edit-preset-name')
  ) {
    event.preventDefault();
    if (event.target.id === 'add-exercise-name') confirmAddExercise();
    else if (event.target.id === 'edit-muscle-name') saveMuscleDraft();
    else savePresetDraft();
  }
}

function handleVisibilityChange() {
  if (!document.hidden) tickTimer();
}

/* ------------------------------------------------------------- bootstrap */

document.addEventListener('click', handleClick);
document.addEventListener('input', handleInput);
document.addEventListener('change', handleChange);
document.addEventListener('submit', handleSubmit);
document.addEventListener('keydown', handleKeydown);
document.addEventListener('visibilitychange', handleVisibilityChange);

renderApp();

if (startupMessage) {
  window.setTimeout(() => showToast(startupMessage, 'error'), 400);
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Service workers need HTTPS/localhost; the app still works without one.
    });
  });
}

// Ask the browser to keep this app's local data around. This is best-effort and
// never prompts in Safari; the manual backup remains the reliable safety net.
if (navigator.storage && typeof navigator.storage.persist === 'function') {
  navigator.storage.persist().catch(() => {});
}
