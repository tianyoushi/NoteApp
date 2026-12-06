import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

const native = Capacitor.isNativePlatform();

// 没有填时间的事件默认在当天 09:00 提醒
function whenOf(event) {
  if (!event || !event.date) return null;
  const [year, month, day] = event.date.split('-').map(Number);
  let hours = 9;
  let minutes = 0;

  if (event.time) {
    const parts = event.time.split(':').map(Number);
    if (parts.length === 2 && !Number.isNaN(parts[0]) && !Number.isNaN(parts[1])) {
      [hours, minutes] = parts;
    }
  }

  const at = new Date(year, month - 1, day, hours, minutes, 0, 0);
  return Number.isNaN(at.getTime()) ? null : at;
}

async function exactAlarmAllowed() {
  if (Capacitor.getPlatform() !== 'android') return false;
  try {
    const status = await LocalNotifications.checkExactNotificationSetting();
    return status.exact_alarm === 'granted';
  } catch {
    return false;
  }
}

/**
 * 重新排程所有未完成事件。
 * 每次调用会先清空本应用已排程的通知，再按最新数据重新安排。
 */
async function sync(events, requestPermission = false) {
  if (!native) return { native: false, granted: false, scheduled: 0 };

  let permission = await LocalNotifications.checkPermissions();
  if (requestPermission && permission.display !== 'granted') {
    permission = await LocalNotifications.requestPermissions();
  }

  const granted = permission.display === 'granted';
  if (!granted) return { native: true, granted: false, scheduled: 0 };

  const pending = await LocalNotifications.getPending();
  if (pending.notifications.length) {
    await LocalNotifications.cancel({
      notifications: pending.notifications.map((item) => ({ id: item.id })),
    });
  }

  const exact = await exactAlarmAllowed();
  const now = Date.now();
  const notifications = [];
  let id = 1000;

  for (const event of events) {
    if (event.done) continue;
    const at = whenOf(event);
    if (!at || at.getTime() <= now) continue;

    notifications.push({
      id: id++,
      title: '重要时刻',
      body: event.title,
      foreground: true,
      isExactNotification: exact,
      schedule: { at, allowWhileIdle: true },
    });
  }

  if (notifications.length) {
    await LocalNotifications.schedule({ notifications });
  }

  return { native: true, granted: true, scheduled: notifications.length };
}

window.ShikeNotify = { native, sync };
