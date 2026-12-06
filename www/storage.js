(() => {
  'use strict';

  const IDB_NAME = 'shike-sqlite';
  const IDB_STORE = 'files';
  const IDB_FILE_KEY = 'main.db';

  const LEGACY_KEYS = {
    meals: 'shike.meals.v1',
    events: 'shike.events.v1',
  };

  const SCHEMA = `
    CREATE TABLE IF NOT EXISTS meals (
      id TEXT PRIMARY KEY,
      date TEXT NOT NULL,
      meal TEXT NOT NULL,
      text TEXT NOT NULL,
      photo TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_meals_date ON meals (date);

    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      date TEXT NOT NULL,
      time TEXT NOT NULL DEFAULT '',
      done INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_events_date ON events (date);

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `;

  let db = null;
  let initPromise = null;
  let idbPromise = null;

  const pad = (n) => String(n).padStart(2, '0');
  const dstr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const uid = () => 'legacy-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function ensureReady() {
    if (!db) throw new Error('SQLite 尚未初始化');
  }

  function rowObjects(result) {
    if (!result || !result.length) return [];
    const { columns, values } = result[0];
    return values.map((row) => {
      const obj = {};
      columns.forEach((col, i) => {
        obj[col] = row[i];
      });
      return obj;
    });
  }

  function countRows(table) {
    const result = db.exec(`SELECT COUNT(*) AS n FROM ${table}`);
    return result.length ? result[0].values[0][0] : 0;
  }

  // 旧数据库没有 photo 列，启动时补上
  function ensureMealPhotoColumn() {
    const columns = rowObjects(db.exec('PRAGMA table_info(meals)'));
    if (columns.some((col) => col.name === 'photo')) return false;
    db.run("ALTER TABLE meals ADD COLUMN photo TEXT NOT NULL DEFAULT ''");
    return true;
  }

  function getMeta(key) {
    const stmt = db.prepare('SELECT value FROM meta WHERE key = ?');
    try {
      stmt.bind([key]);
      if (stmt.step()) return stmt.getAsObject().value;
      return null;
    } finally {
      stmt.free();
    }
  }

  function readLegacy(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return [];
      const value = JSON.parse(raw);
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }

  function migrateLegacy() {
    if (getMeta('legacy_migrated') === '1') return false;

    const meals = readLegacy(LEGACY_KEYS.meals);
    const events = readLegacy(LEGACY_KEYS.events);
    const hasMeals = countRows('meals') > 0;
    const hasEvents = countRows('events') > 0;

    db.run('BEGIN TRANSACTION');
    try {
      if (!hasMeals) {
        meals.forEach((m) => {
          if (!m || typeof m.text !== 'string' || !m.text.trim()) return;
          const createdAt = Number(m.createdAt) || Date.now();
          db.run(
            'INSERT OR IGNORE INTO meals (id, date, meal, text, created_at) VALUES (?, ?, ?, ?, ?)',
            [
              m.id || uid(),
              typeof m.date === 'string' && m.date ? m.date : dstr(new Date(createdAt)),
              typeof m.meal === 'string' && m.meal ? m.meal : 'snack',
              m.text,
              createdAt,
            ]
          );
        });
      }

      if (!hasEvents) {
        events.forEach((e) => {
          if (!e || typeof e.title !== 'string' || !e.title.trim()) return;
          const createdAt = Number(e.createdAt) || Date.now();
          db.run(
            'INSERT OR IGNORE INTO events (id, title, date, time, done, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            [
              e.id || uid(),
              e.title,
              typeof e.date === 'string' && e.date ? e.date : dstr(new Date(createdAt)),
              typeof e.time === 'string' ? e.time : '',
              e.done ? 1 : 0,
              createdAt,
            ]
          );
        });
      }

      db.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', ['legacy_migrated', '1']);
      db.run('COMMIT');
    } catch (err) {
      db.run('ROLLBACK');
      throw err;
    }
    return true;
  }

  function openIDB() {
    if (!('indexedDB' in window)) {
      return Promise.reject(new Error('当前环境不支持 IndexedDB，无法持久化 SQLite 数据'));
    }
    if (!idbPromise) {
      idbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(IDB_STORE)) {
            req.result.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('无法打开 IndexedDB'));
      });
    }
    return idbPromise;
  }

  async function loadBytes() {
    const database = await openIDB();
    return new Promise((resolve, reject) => {
      const tx = database.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_FILE_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error('读取数据库失败'));
    });
  }

  async function saveBytes(bytes) {
    const database = await openIDB();
    return new Promise((resolve, reject) => {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(bytes, IDB_FILE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('保存数据库失败'));
      tx.onabort = () => reject(tx.error || new Error('保存数据库被中止'));
    });
  }

  async function persist() {
    if (!db) return;
    await saveBytes(db.export());
  }

  function init() {
    if (initPromise) return initPromise;

    initPromise = (async () => {
      if (typeof window.initSqlJs !== 'function') {
        throw new Error('sql.js 未能加载，请检查 vendor 目录');
      }

      const SQL = await window.initSqlJs({
        locateFile: (file) => 'vendor/' + file,
      });

      const saved = await loadBytes();
      db = saved ? new SQL.Database(new Uint8Array(saved)) : new SQL.Database();
      db.run(SCHEMA);

      const addedPhoto = ensureMealPhotoColumn();
      const migrated = migrateLegacy();
      if (addedPhoto || migrated || !saved) await persist();
    })();

    return initPromise;
  }

  window.ShikeDB = {
    init,

    async listMeals() {
      ensureReady();
      const rows = rowObjects(
        db.exec('SELECT id, date, meal, text, photo, created_at FROM meals ORDER BY created_at ASC')
      );
      return rows.map((r) => ({
        id: r.id,
        date: r.date,
        meal: r.meal,
        text: r.text,
        photo: r.photo || '',
        createdAt: r.created_at,
      }));
    },

    async listEvents() {
      ensureReady();
      const rows = rowObjects(
        db.exec('SELECT id, title, date, time, done, created_at FROM events ORDER BY created_at ASC')
      );
      return rows.map((r) => ({
        id: r.id,
        title: r.title,
        date: r.date,
        time: r.time || '',
        done: !!r.done,
        createdAt: r.created_at,
      }));
    },

    async addMeal(meal) {
      ensureReady();
      db.run('INSERT INTO meals (id, date, meal, text, photo, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
        meal.id,
        meal.date,
        meal.meal,
        meal.text,
        meal.photo || '',
        meal.createdAt,
      ]);
      await persist();
    },

    async deleteMeal(id) {
      ensureReady();
      db.run('DELETE FROM meals WHERE id = ?', [id]);
      await persist();
    },

    async addEvent(event) {
      ensureReady();
      db.run(
        'INSERT INTO events (id, title, date, time, done, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [
          event.id,
          event.title,
          event.date,
          event.time || '',
          event.done ? 1 : 0,
          event.createdAt,
        ]
      );
      await persist();
    },

    async setEventDone(id, done) {
      ensureReady();
      db.run('UPDATE events SET done = ? WHERE id = ?', [done ? 1 : 0, id]);
      await persist();
    },

    async deleteEvent(id) {
      ensureReady();
      db.run('DELETE FROM events WHERE id = ?', [id]);
      await persist();
    },
  };
})();
