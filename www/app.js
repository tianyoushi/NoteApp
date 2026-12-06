(() => {
  'use strict';

  const KEY = {
    notified: 'shike.notified.v1',
    mealPref: 'shike.mealPref.v1',
  };

  const MEALS = [
    { key: 'breakfast', label: '早餐' },
    { key: 'lunch', label: '午餐' },
    { key: 'dinner', label: '晚餐' },
    { key: 'snack', label: '加餐' },
  ];
  const MEAL_LABEL = Object.fromEntries(MEALS.map((m) => [m.key, m.label]));

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const pad = (n) => String(n).padStart(2, '0');
  const esc = (str) =>
    String(str).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));

  const dstr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseDs = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  };
  const todayStr = () => dstr(new Date());
  const weekdayZh = (d) => '周' + '日一二三四五六'[d.getDay()];
  const diffDays = (a, b) => Math.round((parseDs(a) - parseDs(b)) / 86400000);
  const mdLabel = (s) => {
    const d = parseDs(s);
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  };

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const value = JSON.parse(raw);
      return value == null ? fallback : value;
    } catch {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* 存储不可用时静默降级，本次会话内仍可操作 */
    }
  }

  async function syncFromDb() {
    const [meals, events] = await Promise.all([ShikeDB.listMeals(), ShikeDB.listEvents()]);
    store.meals = meals;
    store.events = events;
  }

  function showDbError(err) {
    $('.main').innerHTML = `
      <section class="card fatal-card">
        <p class="eyebrow">STORAGE · 存储</p>
        <h1>SQLite 初始化失败</h1>
        <p class="sub">请通过 HTTP 地址打开应用（例如 http://127.0.0.1:4173），不能直接双击 index.html。</p>
        <p class="hint">${esc(err && err.message ? err.message : String(err))}</p>
      </section>`;
  }

  const store = {
    meals: [],
    events: [],
    notified: read(KEY.notified, {}),
  };
  if (!store.notified || typeof store.notified !== 'object') store.notified = {};

  const uid = () => 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function guessMeal() {
    const h = new Date().getHours();
    if (h < 10) return 'breakfast';
    if (h < 14) return 'lunch';
    if (h < 17) return 'snack';
    if (h < 21) return 'dinner';
    return 'snack';
  }

  let currentMeal = read(KEY.mealPref, null);
  if (!MEAL_LABEL[currentMeal]) currentMeal = guessMeal();

  let toastTimer = null;

  function toast(message) {
    const node = $('#toast');
    node.textContent = message;
    node.hidden = false;
    requestAnimationFrame(() => node.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      node.classList.remove('show');
      setTimeout(() => {
        node.hidden = true;
      }, 220);
    }, 1800);
  }

  const icons = {
    close:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    check:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  };

  /* ---------- 渲染：今天 ---------- */

  function renderMealPicker() {
    $('#mealPicker').innerHTML = MEALS.map(
      (m) => `
        <button type="button" class="meal-chip${currentMeal === m.key ? ' active' : ''}"
          data-meal="${m.key}" aria-pressed="${currentMeal === m.key}">
          <span class="dot ${m.key}"></span>${m.label}
        </button>`
    ).join('');
  }

  function renderToday() {
    const today = todayStr();
    const now = new Date();

    $('#todayDate').innerHTML = `<span class="dot-live"></span>${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 · ${weekdayZh(now)}`;
    $('#railDate').textContent = `${now.getMonth() + 1}月${now.getDate()}日 ${weekdayZh(now)}`;

    renderMealPicker();

    const todays = store.meals
      .filter((m) => m.date === today)
      .sort((a, b) => a.createdAt - b.createdAt);

    $('#todayCount').textContent = `${todays.length} 条`;

    if (!todays.length) {
      $('#todayMeals').innerHTML = `
        <div class="empty-state">
          <p>今天还没有入口记录。</p>
          <span>第一口吃了什么？</span>
        </div>`;
    } else {
      $('#todayMeals').innerHTML = todays.map((m) => {
        const t = new Date(m.createdAt);
        return `
          <div class="meal-item">
            <span class="dot ${esc(m.meal)}"></span>
            <div class="meal-main">
              <p class="meal-text">${esc(m.text)}</p>
              <p class="meal-meta">${MEAL_LABEL[m.meal] || '餐'} · ${pad(t.getHours())}:${pad(t.getMinutes())}</p>
            </div>
            <button class="icon-btn" type="button" data-del-meal="${esc(m.id)}" aria-label="删除这条记录">${icons.close}</button>
          </div>`;
      }).join('');
    }

    renderHomeDays();
    renderQuickStats();
  }

  function miniDate(dateStr) {
    const d = parseDs(dateStr);
    return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
  }

  function countdown(dateStr) {
    const diff = diffDays(dateStr, todayStr());
    if (diff === 0) return { text: '今天', cls: 'today' };
    if (diff === 1) return { text: '明天', cls: 'soon' };
    if (diff > 1) return { text: `${diff} 天后`, cls: 'upcoming' };
    if (diff === -1) return { text: '已逾期 1 天', cls: 'overdue' };
    return { text: `已逾期 ${-diff} 天`, cls: 'overdue' };
  }

  function renderHomeDays() {
    const today = todayStr();
    const pending = store.events
      .filter((e) => !e.done)
      .sort((a, b) =>
        (a.date + (a.time || '99:99')).localeCompare(b.date + (b.time || '99:99'))
      );

    const items = [
      ...pending.filter((e) => e.date <= today).slice(0, 3),
      ...pending.filter((e) => e.date > today).slice(0, 3),
    ].slice(0, 4);

    if (!items.length) {
      $('#homeDays').innerHTML = `
        <div class="empty-state small">
          <p>还没有值得记住的日子。</p>
          <span>去「重要日子」记下一件。</span>
        </div>`;
      return;
    }

    $('#homeDays').innerHTML = items.map((e) => {
      const c = countdown(e.date);
      return `
        <div class="mini-event">
          <span class="mini-date">${miniDate(e.date)}</span>
          <span class="mini-title" title="${esc(e.title)}">${esc(e.title)}</span>
          <span class="chip ${c.cls}">${c.text}</span>
        </div>`;
    }).join('');
  }

  function renderQuickStats() {
    const now = new Date();
    const today = todayStr();
    const mondayOffset = (now.getDay() + 6) % 7;
    const weekStart = dstr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - mondayOffset));

    const weekDays = new Set(
      store.meals.filter((m) => m.date >= weekStart && m.date <= today).map((m) => m.date)
    );

    $('#statWeekDays').textContent = weekDays.size;
    $('#statAllMeals').textContent = store.meals.length;
  }

  /* ---------- 渲染：两周回顾 ---------- */

  function lastNDays(n) {
    const base = new Date();
    const days = [];
    for (let i = 0; i < n; i += 1) {
      days.push(dstr(new Date(base.getFullYear(), base.getMonth(), base.getDate() - i)));
    }
    return days;
  }

  function renderReview() {
    const days = lastNDays(14);
    const daySet = new Set(days);
    const recentMeals = store.meals.filter((m) => daySet.has(m.date));
    const recorded = new Set(recentMeals.map((m) => m.date));
    const recordedDays = days.filter((d) => recorded.has(d));
    const today = todayStr();
    const yesterday = dstr(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - 1));

    $('#statDays').textContent = recordedDays.length;
    $('#statItems').textContent = recentMeals.length;
    $('#statAvg').textContent = recordedDays.length
      ? (recentMeals.length / recordedDays.length).toFixed(1)
      : '0';

    $('#weekStrip').innerHTML = [...days].reverse().map((ds) => {
      const count = recentMeals.filter((m) => m.date === ds).length;
      const d = parseDs(ds);
      return `<div class="strip-cell${count ? ' filled' : ''}${ds === today ? ' is-today' : ''}"
        title="${mdLabel(ds)} · ${count} 条" aria-label="${mdLabel(ds)} ${count} 条">${d.getDate()}</div>`;
    }).join('');

    const list = $('#reviewList');
    if (!recentMeals.length) {
      list.innerHTML = `
        <section class="card empty-card">
          <div class="empty-state">
            <p>过去两周还没有饮食记录。</p>
            <span>从今天这一口开始，慢慢记下来。</span>
            <button class="btn btn-primary" type="button" data-jump="today">去记录今天</button>
          </div>
        </section>`;
    } else {
      list.innerHTML = days.filter((ds) => recorded.has(ds)).map((ds) => {
        const dayMeals = recentMeals
          .filter((m) => m.date === ds)
          .sort((a, b) => a.createdAt - b.createdAt);
        const d = parseDs(ds);
        const tag = ds === today ? '今天' : ds === yesterday ? '昨天' : '';
        const groups = MEALS
          .map((m) => ({ ...m, items: dayMeals.filter((x) => x.meal === m.key) }))
          .filter((g) => g.items.length);

        return `
          <section class="card review-day">
            <header class="day-head">
              <strong>${d.getMonth() + 1}月${d.getDate()}日</strong>
              <span class="day-week">${weekdayZh(d)}</span>
              ${tag ? `<span class="day-tag">${tag}</span>` : ''}
              <span class="count">${dayMeals.length} 条</span>
            </header>
            <div class="day-groups">
              ${groups.map((g) => `
                <div class="day-group">
                  <span class="meal-tag ${g.key}">${g.label}</span>
                  <div class="food-chips">
                    ${g.items.map((item) => `
                      <span class="food-chip">${esc(item.text)}<button class="chip-x" type="button"
                        data-del-meal="${esc(item.id)}" aria-label="删除 ${esc(item.text)}">${icons.close}</button></span>`).join('')}
                  </div>
                </div>`).join('')}
            </div>
          </section>`;
      }).join('');
    }

    const counts = new Map();
    recentMeals.forEach((m) => {
      const name = m.text.trim().replace(/\s+/g, ' ');
      counts.set(name, (counts.get(name) || 0) + 1);
    });
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

    if (!top.length) {
      $('#topFoods').innerHTML = '<p class="muted-line">还没有足够的数据，先好好吃几顿。</p>';
    } else {
      const max = top[0][1];
      $('#topFoods').innerHTML = top.map(([name, n]) => `
        <div class="top-food">
          <div class="top-food-row">
            <span class="top-name" title="${esc(name)}">${esc(name)}</span>
            <em>${n} 次</em>
          </div>
          <div class="bar"><i style="width:${Math.max(10, Math.round((n / max) * 100))}%"></i></div>
        </div>`).join('');
    }

    if (!recentMeals.length) {
      $('#reviewSummary').textContent = '还没有记录。今天吃了什么？写下来，两周后回头看会很有意思。';
    } else {
      const mostMeal = MEALS
        .map((m) => ({ label: m.label, n: recentMeals.filter((x) => x.meal === m.key).length }))
        .sort((a, b) => b.n - a.n)[0];

      const parts = [
        `过去 14 天里，你记录了 ${recordedDays.length} 天、共 ${recentMeals.length} 条饮食。`,
      ];
      if (top.length) parts.push(`出现最多的是「${top[0][0]}」，共 ${top[0][1]} 次。`);
      if (mostMeal && mostMeal.n) parts.push(`记录最勤的是${mostMeal.label}。`);
      parts.push(recordedDays.length >= 10 ? '记录很稳定，继续保持。' : '坚持记录，会更了解自己的口味。');
      $('#reviewSummary').textContent = parts.join('');
    }
  }

  /* ---------- 渲染：重要日子 ---------- */

  function eventItem(e, today) {
    const d = parseDs(e.date);
    const c = countdown(e.date);
    const overdue = !e.done && e.date < today;
    const meta = [`${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${weekdayZh(d)}`];
    if (e.time) meta.push(e.time);
    if (e.note) meta.push(e.note);

    return `
      <div class="event-item${e.done ? ' is-done' : ''}${overdue ? ' is-overdue' : ''}">
        <div class="date-badge">
          <span>${d.getMonth() + 1}月</span>
          <strong>${pad(d.getDate())}</strong>
        </div>
        <div class="event-main">
          <div class="event-title-row">
            <h3>${esc(e.title)}</h3>
            ${e.done ? '<span class="chip done">已完成</span>' : `<span class="chip ${c.cls}">${c.text}</span>`}
          </div>
          <p class="event-meta" title="${esc(meta.join(' · '))}">${esc(meta.join(' · '))}</p>
        </div>
        <div class="event-actions">
          <button class="icon-btn round${e.done ? ' is-done' : ''}" type="button"
            data-toggle-event="${esc(e.id)}" aria-label="${e.done ? '恢复为待提醒' : '标记完成'}"
            title="${e.done ? '恢复为待提醒' : '标记完成'}">${icons.check}</button>
          <button class="icon-btn" type="button" data-del-event="${esc(e.id)}"
            aria-label="删除" title="删除">${icons.close}</button>
        </div>
      </div>`;
  }

  function renderNotifyRow() {
    const wrap = $('#notifyRow');
    if (!('Notification' in window)) {
      wrap.innerHTML = '<span class="notify-text">当前浏览器不支持系统通知，提醒会显示在应用内。</span>';
      return;
    }

    const permission = Notification.permission;
    if (permission === 'granted') {
      wrap.innerHTML = '<span class="notify-dot ok"></span><span class="notify-text">浏览器提醒已开启，打开应用时会通知你。</span>';
    } else if (permission === 'denied') {
      wrap.innerHTML = '<span class="notify-dot off"></span><span class="notify-text">通知已被浏览器禁止，可在站点设置中重新开启。</span>';
    } else {
      wrap.innerHTML = '<button class="text-link" type="button" data-notify>开启浏览器提醒</button><span class="notify-text">只在应用打开时生效。</span>';
    }
  }

  function renderDays() {
    const today = todayStr();
    const pending = store.events
      .filter((e) => !e.done)
      .sort((a, b) =>
        (a.date + (a.time || '99:99')).localeCompare(b.date + (b.time || '99:99'))
      );
    const done = store.events
      .filter((e) => e.done)
      .sort((a, b) =>
        (b.date + (b.time || '99:99')).localeCompare(a.date + (a.time || '99:99'))
      );

    $('#pendingCount').textContent = `${pending.length} 件`;
    $('#doneCount').textContent = `${done.length} 件`;
    $('#doneCard').hidden = done.length === 0;

    $('#pendingList').innerHTML = pending.length
      ? pending.map((e) => eventItem(e, today)).join('')
      : `<div class="empty-state small"><p>没有待提醒的事。</p><span>在左边记下一个重要的日子吧。</span></div>`;

    $('#doneList').innerHTML = done.map((e) => eventItem(e, today)).join('');
    renderNotifyRow();
  }

  /* ---------- 提醒 ---------- */

  function nowHM() {
    const d = new Date();
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fireNotifications() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const today = todayStr();
    const current = nowHM();
    let changed = false;

    store.events
      .filter((e) => !e.done && e.date <= today)
      .forEach((e) => {
        if (e.time && e.date === today && e.time > current) return;
        if (store.notified[e.id] === today) return;
        try {
          new Notification('食刻 · 重要日子', {
            body: `${e.title}${e.time ? ' · ' + e.time : ''}${e.date < today ? '（已逾期）' : '（今天）'}`,
            tag: 'shike-' + e.id,
          });
          store.notified[e.id] = today;
          changed = true;
        } catch {
          /* 忽略单次通知失败 */
        }
      });

    if (changed) write(KEY.notified, store.notified);
  }

  async function enableNotify() {
    if (!('Notification' in window)) return;
    try {
      const result = await Notification.requestPermission();
      renderNotifyRow();
      if (result === 'granted') {
        toast('浏览器提醒已开启');
        fireNotifications();
      } else if (result === 'denied') {
        toast('通知权限被拒绝，可在浏览器设置中修改');
      }
    } catch {
      toast('开启提醒失败，请稍后再试');
    }
  }

  /* ---------- 更新与交互 ---------- */

  function updateBadge() {
    const today = todayStr();
    const due = store.events.filter((e) => !e.done && e.date <= today).length;
    const badge = $('#navBadge');
    badge.hidden = due === 0;
    badge.textContent = due > 99 ? '99+' : String(due);
    document.title = due ? `(${due}) 食刻 · 吃好，记住` : '食刻 · 吃好，记住';
  }

  function renderAll() {
    renderToday();
    renderReview();
    renderDays();
    updateBadge();
  }

  function showView(view) {
    const valid = ['today', 'review', 'days'];
    const target = valid.includes(view) ? view : 'today';

    $$('.nav-btn').forEach((btn) => {
      const active = btn.dataset.view === target;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + target));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function removeMeal(id) {
    const item = store.meals.find((m) => m.id === id);
    if (!item) return;
    if (!confirm(`删除「${item.text}」这条记录？`)) return;

    try {
      await ShikeDB.deleteMeal(id);
      await syncFromDb();
    } catch (err) {
      console.error(err);
      toast('删除失败，请稍后重试');
      return;
    }
    renderAll();
    toast('已删除');
  }

  async function toggleEventDone(id) {
    const item = store.events.find((e) => e.id === id);
    if (!item) return;
    const nextDone = !item.done;

    try {
      await ShikeDB.setEventDone(id, nextDone);
      await syncFromDb();
    } catch (err) {
      console.error(err);
      toast('更新失败，请稍后重试');
      return;
    }
    renderAll();
    toast(nextDone ? '已完成，辛苦了' : '已恢复为待提醒');
  }

  async function removeEvent(id) {
    const item = store.events.find((e) => e.id === id);
    if (!item) return;
    if (!confirm(`删除「${item.title}」？`)) return;

    try {
      await ShikeDB.deleteEvent(id);
      delete store.notified[id];
      write(KEY.notified, store.notified);
      await syncFromDb();
    } catch (err) {
      console.error(err);
      toast('删除失败，请稍后重试');
      return;
    }
    renderAll();
    toast('已删除');
  }

  function bindEvents() {
    $('#mealForm').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const input = $('#mealInput');
      const text = input.value.trim();
      if (!text) {
        input.focus();
        return;
      }

      try {
        await ShikeDB.addMeal({
          id: uid(),
          date: todayStr(),
          meal: currentMeal,
          text,
          createdAt: Date.now(),
        });
        await syncFromDb();
      } catch (err) {
        console.error(err);
        toast('保存失败，请稍后重试');
        return;
      }

      input.value = '';
      renderAll();
      toast(`已记下：${text}`);
      input.focus();
    });

    $('#eventForm').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const title = $('#evTitle').value.trim();
      const date = $('#evDate').value;
      const time = $('#evTime').value;
      const note = $('#evNote').value.trim();

      if (!title) {
        $('#evTitle').focus();
        return;
      }
      if (!date) {
        $('#evDate').focus();
        return;
      }

      try {
        await ShikeDB.addEvent({
          id: uid(),
          title,
          date,
          time,
          note,
          done: false,
          createdAt: Date.now(),
        });
        await syncFromDb();
      } catch (err) {
        console.error(err);
        toast('保存失败，请稍后重试');
        return;
      }

      $('#evTitle').value = '';
      $('#evTime').value = '';
      $('#evNote').value = '';
      $('#evDate').value = todayStr();
      renderAll();
      toast('已记下这件重要的事');
    });

    document.addEventListener('click', (ev) => {
      const target = ev.target;

      const nav = target.closest('[data-view]');
      if (nav) {
        showView(nav.dataset.view);
        return;
      }

      const jump = target.closest('[data-jump]');
      if (jump) {
        showView(jump.dataset.jump);
        return;
      }

      const meal = target.closest('[data-meal]');
      if (meal) {
        currentMeal = meal.dataset.meal;
        write(KEY.mealPref, currentMeal);
        renderMealPicker();
        return;
      }

      const delMeal = target.closest('[data-del-meal]');
      if (delMeal) {
        removeMeal(delMeal.dataset.delMeal);
        return;
      }

      const toggle = target.closest('[data-toggle-event]');
      if (toggle) {
        toggleEventDone(toggle.dataset.toggleEvent);
        return;
      }

      const delEvent = target.closest('[data-del-event]');
      if (delEvent) {
        removeEvent(delEvent.dataset.delEvent);
        return;
      }

      if (target.closest('[data-notify]')) {
        enableNotify();
      }
    });
  }

  async function init() {
    try {
      await ShikeDB.init();
      await syncFromDb();
    } catch (err) {
      console.error(err);
      showDbError(err);
      return;
    }

    $('#evDate').value = todayStr();
    bindEvents();
    renderAll();
    showView('today');

    let lastDay = todayStr();
    fireNotifications();

    setInterval(() => {
      fireNotifications();
      const now = todayStr();
      if (now !== lastDay) {
        const dateInput = $('#evDate');
        if (dateInput.value === lastDay) dateInput.value = now;
        lastDay = now;
        renderAll();
      }
    }, 60000);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        fireNotifications();
        renderAll();
      }
    });
  }

  init();
})();
