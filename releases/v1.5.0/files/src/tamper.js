'use strict';

/**
 * 判断两次心跳之间是否发生了"非正常中断"。
 * 正常退出会清空心跳标记，所以只剩"被强杀 / 断电"会被判定为中断。
 */
function detectGap(lastIso, nowMs, thresholdMs) {
  if (!lastIso) return null;
  const last = Date.parse(lastIso);
  if (!Number.isFinite(last)) return null;
  const gap = nowMs - last;
  if (gap <= thresholdMs) return null;
  return {
    gapSeconds: Math.round(gap / 1000),
    gapMinutes: Math.max(1, Math.round(gap / 60000)),
    lastSeen: lastIso
  };
}

/** 把中断时长说成人话 */
function describeGap(gapSeconds) {
  if (gapSeconds < 60) return `${gapSeconds} 秒`;
  if (gapSeconds < 3600) return `${Math.round(gapSeconds / 60)} 分钟`;
  const h = Math.floor(gapSeconds / 3600);
  const m = Math.round((gapSeconds % 3600) / 60);
  return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
}

module.exports = { detectGap, describeGap };
