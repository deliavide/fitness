import { isValidDateKey, weekDates } from './dates.js';

export const SCHEMA_VERSION = 2;
export const STORAGE_KEY = 'lianji.state.v1';

export const PERIODS = [
  { id: 'morning', label: '早' },
  { id: 'noon', label: '中' },
  { id: 'evening', label: '晚' },
];
export const PERIOD_IDS = PERIODS.map((period) => period.id);

export const MUSCLE_COLORS = [
  '#FF7A59',
  '#57B8FF',
  '#F6C453',
  '#C38BFF',
  '#7BD88F',
  '#FF8FB8',
  '#FFA94D',
  '#4FD1C5',
  '#A8B3A6',
];

const DEFAULT_MUSCLES = [
  { name: '胸', color: '#FF7A59' },
  { name: '背', color: '#57B8FF' },
  { name: '肩', color: '#F6C453' },
  { name: '手臂', color: '#C38BFF' },
  { name: '腿', color: '#7BD88F' },
  { name: '臀', color: '#FF8FB8' },
  { name: '核心', color: '#FFA94D' },
  { name: '有氧', color: '#4FD1C5' },
];

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
let idSequence = 0;

export function makeId(prefix = 'id') {
  idSequence += 1;
  const randomPart =
    globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}_${idSequence}`;
  return `${prefix}_${randomPart}`;
}

function fail(message) {
  throw new Error(message);
}

function normalizeName(name) {
  return String(name ?? '')
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizedKey(name) {
  return normalizeName(name).toLowerCase();
}

function cleanColor(color, fallback) {
  return typeof color === 'string' && COLOR_PATTERN.test(color)
    ? color.toUpperCase()
    : fallback;
}

function toNullableNumber(value, { integer = false, max = Infinity } = {}) {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
  if (!Number.isFinite(number) || number < 0 || number > max) return null;
  return integer ? Math.round(number) : Math.round(number * 100) / 100;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function createDefaultState() {
  return {
    version: SCHEMA_VERSION,
    muscleGroups: DEFAULT_MUSCLES.map((muscle) => ({
      id: makeId('mg'),
      name: muscle.name,
      color: muscle.color,
      archived: false,
    })),
    presets: [],
    workouts: {},
    timeGrid: {},
    settings: {
      unit: 'kg',
      defaultRestSec: 90,
      lastBackupAt: null,
    },
  };
}

/* ---------------------------------------------------------- muscle groups */

export function getMuscle(state, id) {
  return state.muscleGroups.find((muscle) => muscle.id === id) || null;
}

export function activeMuscles(state) {
  return state.muscleGroups.filter((muscle) => !muscle.archived);
}

export function nextMuscleColor(state) {
  const used = new Set(activeMuscles(state).map((muscle) => String(muscle.color).toUpperCase()));
  return (
    MUSCLE_COLORS.find((color) => !used.has(color.toUpperCase())) ||
    MUSCLE_COLORS[activeMuscles(state).length % MUSCLE_COLORS.length]
  );
}

export function addMuscle(state, name, color) {
  const cleanedName = normalizeName(name);
  if (!cleanedName) fail('请输入肌群名称');
  if (cleanedName.length > 12) fail('肌群名称最多 12 个字');
  const duplicate = state.muscleGroups.some(
    (muscle) =>
      !muscle.archived && muscle.name.toLowerCase() === cleanedName.toLowerCase()
  );
  if (duplicate) fail('已有同名肌群');
  const muscle = {
    id: makeId('mg'),
    name: cleanedName,
    color: cleanColor(color, nextMuscleColor(state)),
    archived: false,
  };
  state.muscleGroups.push(muscle);
  return muscle;
}

export function updateMuscle(state, id, patch = {}) {
  const muscle = getMuscle(state, id);
  if (!muscle) fail('肌群不存在');
  if (patch.name !== undefined) {
    const cleanedName = normalizeName(patch.name);
    if (!cleanedName) fail('肌群名称不能为空');
    if (cleanedName.length > 12) fail('肌群名称最多 12 个字');
    const duplicate = state.muscleGroups.some(
      (other) =>
        other.id !== id &&
        !other.archived &&
        other.name.toLowerCase() === cleanedName.toLowerCase()
    );
    if (duplicate) fail('已有同名肌群');
    muscle.name = cleanedName;
  }
  if (patch.color !== undefined) {
    muscle.color = cleanColor(patch.color, muscle.color);
  }
  return muscle;
}

export function isMuscleUsed(state, id) {
  for (const workout of Object.values(state.workouts)) {
    if ((workout.targetMuscleIds || []).includes(id)) return true;
    if ((workout.exercises || []).some((exercise) => exercise.muscleGroupId === id)) {
      return true;
    }
  }
  for (const slots of Object.values(state.timeGrid)) {
    for (const period of PERIOD_IDS) {
      if ((slots[period] || []).includes(id)) return true;
    }
  }
  if ((state.presets || []).some((preset) => preset.muscleGroupId === id)) {
    return true;
  }
  return false;
}

/** Remove an unused group; archive a group that still has history. */
export function deleteMuscle(state, id) {
  const muscle = getMuscle(state, id);
  if (!muscle) return null;
  if (isMuscleUsed(state, id)) {
    muscle.archived = true;
    return 'archived';
  }
  state.muscleGroups = state.muscleGroups.filter((item) => item.id !== id);
  return 'removed';
}

export function restoreMuscle(state, id) {
  const muscle = getMuscle(state, id);
  if (!muscle) fail('肌群不存在');
  const duplicate = state.muscleGroups.some(
    (other) =>
      other.id !== id &&
      !other.archived &&
      other.name.toLowerCase() === muscle.name.toLowerCase()
  );
  if (duplicate) fail('已有一个同名肌群，先把那个改个名字再恢复');
  muscle.archived = false;
  return muscle;
}

export function muscleUsage(state, id) {
  let sessions = 0;
  let lastDate = null;
  for (const [dateKey, workout] of Object.entries(state.workouts)) {
    if ((workout.exercises || []).some((exercise) => exercise.muscleGroupId === id)) {
      sessions += 1;
      if (!lastDate || dateKey > lastDate) lastDate = dateKey;
    }
  }
  return { sessions, lastDate };
}

/* ------------------------------------------------------------ exercise presets */

export function getPreset(state, id) {
  return (state.presets || []).find((preset) => preset.id === id) || null;
}

export function presetsForMuscle(state, muscleGroupId) {
  return (state.presets || []).filter(
    (preset) => preset.muscleGroupId === muscleGroupId
  );
}

export function addPreset(state, { name, muscleGroupId, unilateral = false }) {
  const cleanedName = normalizeName(name);
  if (!cleanedName) fail('请输入预设的动作名称');
  if (cleanedName.length > 40) fail('动作名称最多 40 个字');
  const muscle = getMuscle(state, muscleGroupId);
  if (!muscle) fail('请选择肌群');
  if (muscle.archived) fail('该肌群已停用，请先恢复肌群');
  if (!Array.isArray(state.presets)) state.presets = [];
  const duplicate = state.presets.some(
    (preset) =>
      preset.muscleGroupId === muscleGroupId &&
      normalizedKey(preset.name) === cleanedName.toLowerCase()
  );
  if (duplicate) fail('这个肌群已经有同名预设了');
  const preset = {
    id: makeId('preset'),
    name: cleanedName,
    muscleGroupId,
    unilateral: Boolean(unilateral),
  };
  state.presets.push(preset);
  return preset;
}

export function updatePreset(state, id, patch = {}) {
  const preset = getPreset(state, id);
  if (!preset) fail('预设不存在');
  if (patch.name !== undefined) {
    const cleanedName = normalizeName(patch.name);
    if (!cleanedName) fail('预设名称不能为空');
    if (cleanedName.length > 40) fail('动作名称最多 40 个字');
    const duplicate = (state.presets || []).some(
      (other) =>
        other.id !== id &&
        other.muscleGroupId === preset.muscleGroupId &&
        normalizedKey(other.name) === cleanedName.toLowerCase()
    );
    if (duplicate) fail('这个肌群已经有同名预设了');
    preset.name = cleanedName;
  }
  if (patch.muscleGroupId !== undefined && patch.muscleGroupId !== preset.muscleGroupId) {
    const muscle = getMuscle(state, patch.muscleGroupId);
    if (!muscle) fail('肌群不存在');
    if (muscle.archived) fail('该肌群已停用，请先恢复肌群');
    const duplicate = (state.presets || []).some(
      (other) =>
        other.id !== id &&
        other.muscleGroupId === patch.muscleGroupId &&
        normalizedKey(other.name) === normalizedKey(preset.name)
    );
    if (duplicate) fail('这个肌群已经有同名预设了');
    preset.muscleGroupId = patch.muscleGroupId;
  }
  if (patch.unilateral !== undefined) {
    preset.unilateral = Boolean(patch.unilateral);
  }
  return preset;
}

export function removePreset(state, id) {
  const before = (state.presets || []).length;
  state.presets = (state.presets || []).filter((preset) => preset.id !== id);
  return state.presets.length !== before;
}

/* --------------------------------------------------------------- workouts */

export function getWorkout(state, dateKey) {
  return state.workouts[dateKey] || null;
}

export function ensureWorkout(state, dateKey) {
  if (!isValidDateKey(dateKey)) fail('日期不正确');
  if (!state.workouts[dateKey]) {
    state.workouts[dateKey] = { targetMuscleIds: [], exercises: [] };
  }
  return state.workouts[dateKey];
}

function pruneWorkout(state, dateKey) {
  const workout = state.workouts[dateKey];
  if (
    workout &&
    (workout.targetMuscleIds || []).length === 0 &&
    (workout.exercises || []).length === 0
  ) {
    delete state.workouts[dateKey];
  }
}

function findExercise(state, dateKey, exerciseId) {
  const workout = getWorkout(state, dateKey);
  const exercise = workout?.exercises?.find((item) => item.id === exerciseId);
  if (!exercise) fail('动作不存在');
  return exercise;
}

export function dayMuscleIds(state, dateKey) {
  const workout = getWorkout(state, dateKey);
  if (!workout) return [];
  const ids = [];
  for (const id of workout.targetMuscleIds || []) {
    if (!ids.includes(id)) ids.push(id);
  }
  for (const exercise of workout.exercises || []) {
    if (!ids.includes(exercise.muscleGroupId)) ids.push(exercise.muscleGroupId);
  }
  return ids;
}

export function hasWorkoutRecord(state, dateKey) {
  const workout = getWorkout(state, dateKey);
  return Boolean(
    workout &&
      ((workout.exercises || []).length > 0 ||
        (workout.targetMuscleIds || []).length > 0)
  );
}

export function addTarget(state, dateKey, muscleId) {
  const muscle = getMuscle(state, muscleId);
  if (!muscle) fail('肌群不存在');
  if (muscle.archived) fail('该肌群已停用');
  const workout = ensureWorkout(state, dateKey);
  if (!workout.targetMuscleIds.includes(muscleId)) {
    workout.targetMuscleIds.push(muscleId);
  }
  return workout;
}

export function removeTarget(state, dateKey, muscleId) {
  const workout = getWorkout(state, dateKey);
  if (!workout) return;
  if ((workout.exercises || []).some((exercise) => exercise.muscleGroupId === muscleId)) {
    fail('这个肌群下还有动作，先把动作删掉');
  }
  workout.targetMuscleIds = (workout.targetMuscleIds || []).filter(
    (id) => id !== muscleId
  );
  pruneWorkout(state, dateKey);
}

export function addExercise(
  state,
  dateKey,
  { name, muscleGroupId, unilateral = false }
) {
  const cleanedName = normalizeName(name);
  if (!cleanedName) fail('请输入动作名称');
  if (cleanedName.length > 40) fail('动作名称最多 40 个字');
  const muscle = getMuscle(state, muscleGroupId);
  if (!muscle) fail('请选择肌群');
  const workout = getWorkout(state, dateKey);
  if (!workout || !workout.targetMuscleIds.includes(muscleGroupId)) {
    fail('请先把该肌群加入今日目标');
  }
  const duplicate = workout.exercises.some(
    (exercise) =>
      exercise.muscleGroupId === muscleGroupId &&
      normalizedKey(exercise.name) === cleanedName.toLowerCase()
  );
  if (duplicate) fail('今天这个肌群已经有同名动作了，直接给它加组吧');
  const exercise = {
    id: makeId('ex'),
    name: cleanedName,
    muscleGroupId,
    unilateral: Boolean(unilateral),
    collapsed: false,
    sets: [createSet(state)],
  };
  workout.exercises.push(exercise);
  return exercise;
}

function createSet(state, initial = {}) {
  const restSec =
    initial.restSec !== undefined
      ? toNullableNumber(initial.restSec, { integer: true, max: 3600 })
      : toNullableNumber(state.settings.defaultRestSec, { integer: true, max: 3600 });
  return {
    id: makeId('set'),
    weight: toNullableNumber(initial.weight, { max: 100000 }),
    reps: toNullableNumber(initial.reps, { integer: true, max: 100000 }),
    restSec,
  };
}

export function updateExercise(state, dateKey, exerciseId, patch = {}) {
  const exercise = findExercise(state, dateKey, exerciseId);
  if (patch.name !== undefined) {
    // Allow an empty value while editing; addExercise still requires a name.
    exercise.name = String(patch.name ?? '');
  }
  if (patch.muscleGroupId !== undefined && patch.muscleGroupId !== exercise.muscleGroupId) {
    const muscle = getMuscle(state, patch.muscleGroupId);
    if (!muscle) fail('肌群不存在');
    const workout = getWorkout(state, dateKey);
    if (!workout.targetMuscleIds.includes(patch.muscleGroupId)) {
      fail('请先把目标肌群加入今天');
    }
    const duplicate = workout.exercises.some(
      (other) =>
        other.id !== exercise.id &&
        other.muscleGroupId === patch.muscleGroupId &&
        normalizedKey(other.name) === normalizedKey(exercise.name)
    );
    if (duplicate) fail('今天这个肌群已经有同名动作了');
    exercise.muscleGroupId = patch.muscleGroupId;
  }
  if (patch.unilateral !== undefined) {
    exercise.unilateral = Boolean(patch.unilateral);
  }
  if (patch.collapsed !== undefined) {
    exercise.collapsed = Boolean(patch.collapsed);
  }
  return exercise;
}

export function removeExercise(state, dateKey, exerciseId) {
  const workout = getWorkout(state, dateKey);
  if (!workout) return;
  workout.exercises = (workout.exercises || []).filter(
    (exercise) => exercise.id !== exerciseId
  );
  pruneWorkout(state, dateKey);
}

export function addSet(state, dateKey, exerciseId, initial = {}) {
  const exercise = findExercise(state, dateKey, exerciseId);
  const previous = exercise.sets[exercise.sets.length - 1];
  // Values are copied as a convenience; each set remains an independent record.
  const set = createSet(state, {
    weight: initial.weight !== undefined ? initial.weight : previous?.weight ?? null,
    reps: initial.reps !== undefined ? initial.reps : previous?.reps ?? null,
    restSec:
      initial.restSec !== undefined
        ? initial.restSec
        : previous?.restSec ?? state.settings.defaultRestSec,
  });
  exercise.sets.push(set);
  return set;
}

export function updateSet(state, dateKey, exerciseId, setId, patch = {}) {
  const exercise = findExercise(state, dateKey, exerciseId);
  const set = exercise.sets.find((item) => item.id === setId);
  if (!set) fail('这一组不存在');
  if (patch.weight !== undefined) {
    set.weight = toNullableNumber(patch.weight, { max: 100000 });
  }
  if (patch.reps !== undefined) {
    set.reps = toNullableNumber(patch.reps, { integer: true, max: 100000 });
  }
  if (patch.restSec !== undefined) {
    set.restSec = toNullableNumber(patch.restSec, { integer: true, max: 3600 });
  }
  return set;
}

export function removeSet(state, dateKey, exerciseId, setId) {
  const exercise = findExercise(state, dateKey, exerciseId);
  if (exercise.sets.length <= 1) fail('每个动作至少保留一组');
  exercise.sets = exercise.sets.filter((set) => set.id !== setId);
}

export function exerciseNameKey(name) {
  return normalizedKey(name);
}

/**
 * Unique exercises from earlier sessions for one muscle group. Each entry keeps
 * the most recent date / side setting and the number of sessions it appeared in.
 */
export function recentExercises(
  state,
  muscleGroupId,
  { beforeDateKey = null, limit = 30 } = {}
) {
  const dates = Object.keys(state.workouts)
    .filter(
      (dateKey) =>
        isValidDateKey(dateKey) && (!beforeDateKey || dateKey < beforeDateKey)
    )
    .sort()
    .reverse();
  const seen = new Map();
  for (const dateKey of dates) {
    for (const exercise of state.workouts[dateKey].exercises || []) {
      if (exercise.muscleGroupId !== muscleGroupId) continue;
      const key = normalizedKey(exercise.name);
      if (!key) continue;
      const existing = seen.get(key);
      if (existing) {
        if (existing.lastSeenDate !== dateKey) {
          existing.sessions += 1;
          existing.lastSeenDate = dateKey;
        }
        continue;
      }
      seen.set(key, {
        name: normalizeName(exercise.name),
        dateKey,
        unilateral: Boolean(exercise.unilateral),
        sessions: 1,
        lastSeenDate: dateKey,
      });
    }
  }
  return [...seen.values()]
    .map(({ lastSeenDate, ...item }) => item)
    .slice(0, limit);
}

/* ---------------------------------------------------------------- analysis */

export function exerciseStats(exercise) {
  const sets = exercise?.sets || [];
  let totalReps = 0;
  let totalVolume = 0;
  let bestSet = null;
  for (const set of sets) {
    if (typeof set.reps === 'number') totalReps += set.reps;
    if (typeof set.weight === 'number' && typeof set.reps === 'number') {
      totalVolume += set.weight * set.reps;
    }
    if (set.weight === null && set.reps === null) continue;
    if (!bestSet) {
      bestSet = set;
      continue;
    }
    const setWeight = set.weight ?? 0;
    const bestWeight = bestSet.weight ?? 0;
    if (
      setWeight > bestWeight ||
      (setWeight === bestWeight && (set.reps ?? 0) > (bestSet.reps ?? 0))
    ) {
      bestSet = set;
    }
  }
  return {
    setCount: sets.length,
    totalReps,
    totalVolume,
    bestSet,
  };
}

export function sessionStats(exercises) {
  const list = exercises || [];
  let setCount = 0;
  let totalReps = 0;
  let totalVolume = 0;
  for (const exercise of list) {
    const stats = exerciseStats(exercise);
    setCount += stats.setCount;
    totalReps += stats.totalReps;
    totalVolume += stats.totalVolume;
  }
  return {
    exerciseCount: list.length,
    setCount,
    totalReps,
    totalVolume,
  };
}

/** Most recent earlier day that contains at least one exercise for this group. */
export function findPreviousSession(state, dateKey, muscleId) {
  if (!isValidDateKey(dateKey)) fail('日期不正确');
  const dates = Object.keys(state.workouts)
    .filter((key) => isValidDateKey(key) && key < dateKey)
    .sort()
    .reverse();
  for (const previousDate of dates) {
    const exercises = (state.workouts[previousDate].exercises || []).filter(
      (exercise) => exercise.muscleGroupId === muscleId
    );
    if (exercises.length > 0) {
      return { dateKey: previousDate, exercises };
    }
  }
  return null;
}

export function matchingPreviousSets(previousSession, exerciseName) {
  if (!previousSession) return null;
  const key = normalizedKey(exerciseName);
  if (!key) return null;
  const sets = (previousSession.exercises || [])
    .filter((exercise) => normalizedKey(exercise.name) === key)
    .flatMap((exercise) => exercise.sets || []);
  return sets.length > 0 ? sets : null;
}

export function dayComparisons(state, dateKey) {
  return dayMuscleIds(state, dateKey).map((muscleId) => ({
    muscleId,
    previous: findPreviousSession(state, dateKey, muscleId),
  }));
}

/* --------------------------------------------------------------- time grid */

function validPeriod(period) {
  if (!PERIOD_IDS.includes(period)) fail('时段不正确');
}

export function getSlot(state, dateKey, period) {
  validPeriod(period);
  return [...(state.timeGrid[dateKey]?.[period] || [])];
}

export function toggleSlot(state, dateKey, period, muscleId) {
  if (!isValidDateKey(dateKey)) fail('日期不正确');
  validPeriod(period);
  if (!getMuscle(state, muscleId)) fail('肌群不存在');
  if (!state.timeGrid[dateKey]) {
    state.timeGrid[dateKey] = { morning: [], noon: [], evening: [] };
  }
  const slots = state.timeGrid[dateKey];
  for (const key of PERIOD_IDS) {
    if (!Array.isArray(slots[key])) slots[key] = [];
  }
  const selected = slots[period].includes(muscleId);
  slots[period] = selected
    ? slots[period].filter((id) => id !== muscleId)
    : [...slots[period], muscleId];
  if (PERIOD_IDS.every((key) => slots[key].length === 0)) {
    delete state.timeGrid[dateKey];
  }
  return !selected;
}

/** Union the given groups into a slot (used by 「带入当天目标」). */
export function addSlotMuscles(state, dateKey, period, muscleIds) {
  if (!isValidDateKey(dateKey)) fail('日期不正确');
  validPeriod(period);
  const ids = (muscleIds || []).filter((id) => {
    const muscle = getMuscle(state, id);
    return Boolean(muscle) && !muscle.archived;
  });
  if (ids.length === 0) return 0;
  if (!state.timeGrid[dateKey]) {
    state.timeGrid[dateKey] = { morning: [], noon: [], evening: [] };
  }
  const slots = state.timeGrid[dateKey];
  for (const key of PERIOD_IDS) {
    if (!Array.isArray(slots[key])) slots[key] = [];
  }
  let added = 0;
  for (const id of ids) {
    if (!slots[period].includes(id)) {
      slots[period].push(id);
      added += 1;
    }
  }
  return added;
}

export function weekMuscleCounts(state, weekStartKey) {
  const counts = new Map();
  for (const dateKey of weekDates(weekStartKey)) {
    const slots = state.timeGrid[dateKey];
    if (!slots) continue;
    for (const period of PERIOD_IDS) {
      for (const id of slots[period] || []) {
        counts.set(id, (counts.get(id) || 0) + 1);
      }
    }
  }
  return state.muscleGroups
    .filter((muscle) => counts.has(muscle.id))
    .map((muscle) => ({ muscleId: muscle.id, count: counts.get(muscle.id) }));
}

/* --------------------------------------------------------------- settings */

export function setUnit(state, unit) {
  if (!['kg', 'lb'].includes(unit)) fail('单位只能是 kg 或 lb');
  state.settings.unit = unit;
}

export function setDefaultRest(state, seconds) {
  const value = Number.parseInt(seconds, 10);
  if (!Number.isFinite(value) || value < 0 || value > 900) {
    fail('组间休息应在 0–900 秒之间');
  }
  state.settings.defaultRestSec = value;
}

/* ------------------------------------------------------- backup / normalize */

export function normalizeState(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    fail('备份文件格式不正确');
  }
  const source =
    input.format === 'lianji-backup' && input.state && typeof input.state === 'object'
      ? input.state
      : input;
  if (source.version !== undefined && Number(source.version) > SCHEMA_VERSION) {
    fail('备份来自更新版本的应用，无法导入');
  }
  if (!Array.isArray(source.muscleGroups)) fail('备份缺少肌群数据');
  if (source.workouts !== undefined && (typeof source.workouts !== 'object' || source.workouts === null)) {
    fail('备份中的训练记录格式不正确');
  }
  if (source.timeGrid !== undefined && (typeof source.timeGrid !== 'object' || source.timeGrid === null)) {
    fail('备份中的时间打卡格式不正确');
  }

  const muscleIds = new Set();
  const muscleGroups = source.muscleGroups.map((rawMuscle, index) => {
    if (
      !rawMuscle ||
      typeof rawMuscle !== 'object' ||
      typeof rawMuscle.id !== 'string' ||
      !rawMuscle.id ||
      typeof rawMuscle.name !== 'string' ||
      !normalizeName(rawMuscle.name)
    ) {
      fail('备份中的肌群数据不完整');
    }
    if (muscleIds.has(rawMuscle.id)) fail('备份中肌群编号重复');
    muscleIds.add(rawMuscle.id);
    return {
      id: rawMuscle.id,
      name: normalizeName(rawMuscle.name),
      color: cleanColor(
        rawMuscle.color,
        MUSCLE_COLORS[index % MUSCLE_COLORS.length]
      ),
      archived: Boolean(rawMuscle.archived),
    };
  });

  const presets = [];
  if (source.presets !== undefined && !Array.isArray(source.presets)) {
    fail('备份中的动作预设格式不正确');
  }
  for (const rawPreset of source.presets || []) {
    if (!rawPreset || typeof rawPreset !== 'object') {
      fail('备份中的动作预设格式不正确');
    }
    if (
      typeof rawPreset.id !== 'string' ||
      !rawPreset.id ||
      typeof rawPreset.name !== 'string' ||
      !normalizeName(rawPreset.name)
    ) {
      fail('备份中的动作预设数据不完整');
    }
    if (!muscleIds.has(rawPreset.muscleGroupId)) {
      fail('动作预设关联了不存在的肌群');
    }
    presets.push({
      id: rawPreset.id,
      name: normalizeName(rawPreset.name),
      muscleGroupId: rawPreset.muscleGroupId,
      unilateral: Boolean(rawPreset.unilateral),
    });
  }

  const workouts = {};
  for (const [dateKey, rawWorkout] of Object.entries(source.workouts || {})) {
    if (!isValidDateKey(dateKey)) fail(`备份中包含无效日期：${dateKey}`);
    if (!rawWorkout || typeof rawWorkout !== 'object') {
      fail(`日期 ${dateKey} 的训练记录格式不正确`);
    }
    const targetMuscleIds = [];
    for (const id of Array.isArray(rawWorkout.targetMuscleIds)
      ? rawWorkout.targetMuscleIds
      : []) {
      if (!muscleIds.has(id)) fail(`日期 ${dateKey} 的目标肌群不存在`);
      if (!targetMuscleIds.includes(id)) targetMuscleIds.push(id);
    }
    const exercises = [];
    for (const rawExercise of Array.isArray(rawWorkout.exercises)
      ? rawWorkout.exercises
      : []) {
      if (!rawExercise || typeof rawExercise !== 'object') {
        fail('训练动作数据格式不正确');
      }
      if (!muscleIds.has(rawExercise.muscleGroupId)) {
        fail('训练动作关联了不存在的肌群');
      }
      const name = normalizeName(rawExercise.name);
      const sets = (Array.isArray(rawExercise.sets) ? rawExercise.sets : []).map(
        (rawSet) => {
          if (!rawSet || typeof rawSet !== 'object') fail('训练组数据格式不正确');
          return {
            id:
              typeof rawSet.id === 'string' && rawSet.id
                ? rawSet.id
                : makeId('set'),
            weight: toNullableNumber(rawSet.weight, { max: 100000 }),
            reps: toNullableNumber(rawSet.reps, { integer: true, max: 100000 }),
            restSec: toNullableNumber(rawSet.restSec, {
              integer: true,
              max: 3600,
            }),
          };
        }
      );
      exercises.push({
        id:
          typeof rawExercise.id === 'string' && rawExercise.id
            ? rawExercise.id
            : makeId('ex'),
        name,
        muscleGroupId: rawExercise.muscleGroupId,
        unilateral: Boolean(rawExercise.unilateral),
        collapsed: Boolean(rawExercise.collapsed),
        sets,
      });
      if (!targetMuscleIds.includes(rawExercise.muscleGroupId)) {
        targetMuscleIds.push(rawExercise.muscleGroupId);
      }
    }
    if (targetMuscleIds.length > 0 || exercises.length > 0) {
      workouts[dateKey] = { targetMuscleIds, exercises };
    }
  }

  const timeGrid = {};
  for (const [dateKey, rawSlots] of Object.entries(source.timeGrid || {})) {
    if (!isValidDateKey(dateKey)) fail(`备份中包含无效日期：${dateKey}`);
    if (!rawSlots || typeof rawSlots !== 'object') {
      fail(`日期 ${dateKey} 的时间打卡格式不正确`);
    }
    const slots = { morning: [], noon: [], evening: [] };
    for (const period of PERIOD_IDS) {
      for (const id of Array.isArray(rawSlots[period]) ? rawSlots[period] : []) {
        if (!muscleIds.has(id)) fail(`日期 ${dateKey} 的打卡肌群不存在`);
        if (!slots[period].includes(id)) slots[period].push(id);
      }
    }
    if (PERIOD_IDS.some((period) => slots[period].length > 0)) {
      timeGrid[dateKey] = slots;
    }
  }

  const rawSettings =
    source.settings && typeof source.settings === 'object' ? source.settings : {};
  let defaultRestSec = Number.parseInt(rawSettings.defaultRestSec, 10);
  if (!Number.isFinite(defaultRestSec) || defaultRestSec < 0 || defaultRestSec > 900) {
    defaultRestSec = 90;
  }
  const lastBackupAt =
    typeof rawSettings.lastBackupAt === 'string' ? rawSettings.lastBackupAt : null;

  return {
    version: SCHEMA_VERSION,
    muscleGroups,
    presets,
    workouts,
    timeGrid,
    settings: {
      unit: rawSettings.unit === 'lb' ? 'lb' : 'kg',
      defaultRestSec,
      lastBackupAt,
    },
  };
}

export function makeBackup(state) {
  return {
    app: 'lianji',
    format: 'lianji-backup',
    version: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    state: clone(state),
  };
}

export function parseBackup(valueOrText) {
  let parsed = valueOrText;
  if (typeof valueOrText === 'string') {
    try {
      parsed = JSON.parse(valueOrText);
    } catch {
      fail('无法解析备份文件，请确认选择了正确的 JSON 文件');
    }
  }
  if (parsed && typeof parsed === 'object') {
    if (parsed.format && parsed.format !== 'lianji-backup') {
      fail('这不是练迹的备份文件');
    }
    if (parsed.app && parsed.app !== 'lianji') {
      fail('这不是练迹的备份文件');
    }
  }
  return normalizeState(parsed);
}
