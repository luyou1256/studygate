'use strict';

const WEEKEND_DAYS = [0, 6]; // 0 = 周日

function pad(n) {
  return String(n).padStart(2, '0');
}

function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function shiftDate(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return todayStr(d);
}

function loadPolicies(db) {
  const rows = db.prepare('SELECT * FROM policy').all();
  const map = {};
  for (const r of rows) map[r.day_type] = r;
  return map;
}

/**
 * 解析某一天属于什么日类型。
 * 优先级：手动日历覆盖 > 周末 > 工作日
 */
function resolveDay(db, dateStr) {
  const policies = loadPolicies(db);
  const ov = db
    .prepare(
      'SELECT * FROM calendar_override WHERE start_date <= ? AND end_date >= ? ORDER BY id DESC LIMIT 1'
    )
    .get(dateStr, dateStr);

  if (ov) {
    if (ov.override_type === 'free') {
      return {
        dayType: 'free',
        label: '免管日',
        baseMinutes: null,
        earnCap: 0,
        carryoverCap: 0,
        source: 'override',
        note: ov.note || ''
      };
    }
    // 手动指定某天的类型：上课日 / 周五 / 周末 / 假日
    const TYPE_MAP = { school_day: 'weekday', friday: 'friday', weekend: 'weekend', holiday: 'holiday' };
    const dayType = TYPE_MAP[ov.override_type] || 'holiday';
    const p = policies[dayType] || policies.holiday;
    const TYPE_LABEL = {
      weekday: '上课日（手动指定）',
      friday: '周五（手动指定）',
      weekend: '周末（手动指定）',
      holiday: '假日（手动指定）'
    };
    return {
      dayType,
      label: TYPE_LABEL[dayType],
      baseMinutes: ov.base_minutes == null ? p.base_minutes : ov.base_minutes,
      earnCap: p.earn_cap,
      carryoverCap: p.carryover_cap,
      source: 'override',
      note: ov.note || ''
    };
  }

  const dow = new Date(dateStr + 'T00:00:00').getDay();
  let dayType = 'weekday';
  if (WEEKEND_DAYS.includes(dow)) dayType = 'weekend';
  else if (dow === 5 && policies.friday) dayType = 'friday';

  const p = policies[dayType] || policies.weekday;
  const LABELS = { weekday: '上课日', friday: '周五', weekend: '周末', holiday: '假日', free: '免管日' };
  return {
    dayType,
    label: LABELS[dayType] || '上课日',
    baseMinutes: p.base_minutes,
    earnCap: p.earn_cap,
    carryoverCap: p.carryover_cap,
    source: 'default',
    note: ''
  };
}

/** 确保 daily 行存在，并在换天时结算结转 */
function ensureDaily(db, dateStr, resolved) {
  let row = db.prepare('SELECT * FROM daily WHERE date = ?').get(dateStr);

  if (row) {
    // 规则或日历被改过时，当天要立刻跟着变（已用时长、已赚时长保持不变）
    const base = resolved.baseMinutes || 0;
    const cap = resolved.earnCap || 0;
    if (row.day_type !== resolved.dayType || row.base_minutes !== base || row.earn_cap !== cap) {
      db.prepare('UPDATE daily SET day_type = ?, base_minutes = ?, earn_cap = ? WHERE date = ?').run(
        resolved.dayType,
        base,
        cap,
        dateStr
      );
      row = db.prepare('SELECT * FROM daily WHERE date = ?').get(dateStr);
    }
    return row;
  }

  let carryIn = 0;
  const prevDate = shiftDate(dateStr, -1);
  const prev = db.prepare('SELECT * FROM daily WHERE date = ?').get(prevDate);
  if (prev && prev.day_type !== 'free' && resolved.dayType !== 'free') {
    const prevRemainingSec =
      (prev.base_minutes + prev.earned_minutes + prev.carry_in) * 60 - prev.used_seconds;
    const prevMinutes = Math.max(0, Math.floor(prevRemainingSec / 60));
    const cap = resolved.carryoverCap || 0;
    carryIn = Math.min(cap, prevMinutes);
  }

  db.prepare(
    'INSERT INTO daily (date, day_type, base_minutes, earn_cap, earned_minutes, used_seconds, carry_in) VALUES (?, ?, ?, ?, 0, 0, ?)'
  ).run(dateStr, resolved.dayType, resolved.baseMinutes || 0, resolved.earnCap || 0, carryIn);

  return db.prepare('SELECT * FROM daily WHERE date = ?').get(dateStr);
}

function computeState(db, dateStr = todayStr()) {
  const resolved = resolveDay(db, dateStr);
  const daily = ensureDaily(db, dateStr, resolved);

  const unlimited = resolved.dayType === 'free';
  const totalSeconds = unlimited
    ? null
    : (daily.base_minutes + daily.earned_minutes + daily.carry_in) * 60;
  const remainingSeconds = unlimited ? null : Math.max(0, totalSeconds - daily.used_seconds);

  return {
    date: dateStr,
    dayType: resolved.dayType,
    dayLabel: resolved.label,
    source: resolved.source,
    note: resolved.note,
    unlimited,
    baseMinutes: daily.base_minutes,
    earnedMinutes: daily.earned_minutes,
    carryInMinutes: daily.carry_in,
    earnCap: daily.earn_cap,
    usedSeconds: daily.used_seconds,
    totalSeconds,
    remainingSeconds,
    remainingMinutes: remainingSeconds == null ? null : Math.floor(remainingSeconds / 60),
    canEarnMore: !unlimited && daily.earned_minutes < daily.earn_cap
  };
}

/**
 * 任务通过后发放时长，默认不超过当日 earn_cap。
 * v1.5.1：opts.allowOvershoot=true 时按整题分值发放，允许超出上限几分（最多一题的分值），
 * 避免高难度题（5 分）做到最后被截成 1~2 分，或者差几分就再也做不了题。
 */
function grantMinutes(db, dateStr, minutes, opts = {}) {
  const state = computeState(db, dateStr);
  if (state.unlimited) {
    return { granted: 0, reason: '今天是免管日，不发放时长' };
  }
  const room = Math.max(0, state.earnCap - state.earnedMinutes);
  const want = Math.max(0, Number(minutes) || 0);
  const granted = opts.allowOvershoot ? (room > 0 ? want : 0) : Math.min(room, want);
  if (granted > 0) {
    db.prepare('UPDATE daily SET earned_minutes = earned_minutes + ? WHERE date = ?').run(granted, dateStr);
  }
  return {
    granted,
    reason: granted === 0 ? '今日可赚取时长已达上限' : room - granted <= 0 ? '已用满今日上限' : ''
  };
}

function addUsedSeconds(db, dateStr, seconds) {
  if (seconds <= 0) return;
  db.prepare('UPDATE daily SET used_seconds = used_seconds + ? WHERE date = ?').run(Math.round(seconds), dateStr);
}

module.exports = {
  todayStr,
  shiftDate,
  resolveDay,
  computeState,
  grantMinutes,
  addUsedSeconds,
  ensureDaily
};
