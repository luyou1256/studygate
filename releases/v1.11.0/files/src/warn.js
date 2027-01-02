'use strict';

// 剩余时间提醒档位（分钟），从大到小
const LEVELS = [30, 20, 10, 5];

/**
 * 判断这一刻要不要提醒。
 * 返回该显示的实际分钟数（可能小于档位，比如 7 分钟时命中 10 分钟档），不需要提醒返回 null。
 * 命中后会把这个档位及以上都标记为已提醒，避免 30 和 20 一起弹。
 */
function nextWarning(remainingMinutes, warned) {
  // 从最小的档位往上找：18 分钟应当命中"20 分钟"这一档，而不是 30 档
  const ascending = [...LEVELS].sort((a, b) => a - b);
  const level = ascending.find((l) => remainingMinutes <= l && !warned.has(l));
  if (level == null) return null;
  for (const l of LEVELS) {
    if (l >= level) warned.add(l);
  }
  return remainingMinutes;
}

module.exports = { LEVELS, nextWarning };
