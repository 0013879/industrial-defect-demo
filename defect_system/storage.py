"""SQLite storage. Each operation owns its connection for safe thread use."""
import json
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo


def now():
    return datetime.now(ZoneInfo('Asia/Singapore')).isoformat(timespec='seconds')


class Store:
    def __init__(self, root):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        (self.root / 'images').mkdir(exist_ok=True)
        (self.root / 'annotated').mkdir(exist_ok=True)
        self.db = self.root / 'system.sqlite3'
        with self.connection() as conn:
            conn.executescript('''
                CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, body TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, body TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS reviews (task_id TEXT, image_id TEXT, body TEXT NOT NULL,
                    PRIMARY KEY (task_id, image_id));
            ''')

    @contextmanager
    def connection(self):
        with closing(sqlite3.connect(self.db, timeout=30)) as conn:
            with conn:
                yield conn

    def put(self, table, record):
        if table not in ('images', 'tasks'):
            raise ValueError('unknown table')
        with self.connection() as conn:
            conn.execute(f'INSERT OR REPLACE INTO {table} VALUES (?, ?)',
                         (record['id'], json.dumps(record, ensure_ascii=False)))

    def get(self, table, identifier):
        if table not in ('images', 'tasks'):
            raise ValueError('unknown table')
        with self.connection() as conn:
            row = conn.execute(f'SELECT body FROM {table} WHERE id=?', (identifier,)).fetchone()
        return json.loads(row[0]) if row else None

    def list(self, table):
        if table not in ('images', 'tasks'):
            raise ValueError('unknown table')
        with self.connection() as conn:
            rows = conn.execute(f'SELECT body FROM {table} ORDER BY rowid DESC').fetchall()
        return [json.loads(row[0]) for row in rows]

    def recover_interrupted(self):
        for task in self.list('tasks'):
            if task['status'] == 'running':
                task.update(status='interrupted', finished_at=now(), error='应用退出，任务未完成，请重新创建任务。')
                self.put('tasks', task)

    def reviews(self, task_id):
        with self.connection() as conn:
            rows = conn.execute('SELECT image_id, body FROM reviews WHERE task_id=?', (task_id,)).fetchall()
        return {image_id: json.loads(body) for image_id, body in rows}

    def save_review(self, task_id, image_id, status, note, expected_revision):
        with self.connection() as conn:
            conn.execute('BEGIN IMMEDIATE')
            row = conn.execute('SELECT body FROM reviews WHERE task_id=? AND image_id=?', (task_id, image_id)).fetchone()
            current = json.loads(row[0]) if row else {'revision': 0}
            if current['revision'] != expected_revision:
                raise ValueError('复核记录已被其他页面修改，请重新打开任务后再保存。')
            review = {'status': status, 'note': note, 'revision': current['revision'] + 1, 'updated_at': now()}
            conn.execute('INSERT OR REPLACE INTO reviews VALUES (?, ?, ?)', (task_id, image_id, json.dumps(review, ensure_ascii=False)))
        return review
