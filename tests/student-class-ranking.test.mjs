import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { CLASS_SCOREBOARD_SETTLE_MS, getClassScoreboardEnd, selectLeaderboardScores } from '../src/utils/classScoreboard.js';

import { rankElementResults } from '../src/utils/memoryGame.js';

const source = readFileSync(new URL('../api/student-security.js', import.meta.url), 'utf8');
const extract = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
const now = 1796090400000;

function fixture() {
  const records = new Map([
    ['sessions/user', { studentId: 'one', classId: 'a', expiresAt: now + 1000 }],
    ['students/one', { classId: 'a', active: true }],
  ]);
  const reads = [];
  const writes = [];
  const snapshot = (path) => ({
    id: path.split('/').at(-1), exists: records.has(path), data: () => records.get(path),
  });
  const collection = (prefix, filters = [], cursor = null, limit = Infinity) => ({
    doc: (id) => ({
      get: async () => {
        const path = prefix + '/' + id;
        reads.push(path);
        return snapshot(path);
      },
      delete: async () => {
        const path = prefix + '/' + id;
        writes.push(path);
        records.delete(path);
      },
    }),
    where: (key, op, value) => collection(prefix, [...filters, [key, op, value]], cursor, limit),
    orderBy: (key, direction) => {
      assert.deepEqual([key, direction], ['expiresAt', 'desc']);
      return collection(prefix, filters, cursor, limit);
    },
    limit: (count) => collection(prefix, filters, cursor, count),
    startAfter: (room) => collection(prefix, filters, room.data().expiresAt, limit),
    get: async () => {
      assert.equal(prefix, 'rooms');
      assert.equal(limit, 1);
      const found = [...records.entries()].filter(([path, data]) => path.startsWith('rooms/')
        && (cursor === null || data.expiresAt < cursor)
        && filters.every(([key, op, value]) => {
          if (op === 'in') return value.includes(data[key]);
          if (op === '<=') return data[key] <= value;
          assert.equal(op, '==');
          if (key === 'subway.subject') return data.subway?.subject === value;
          return data[key] === value;
        })).sort(([, a], [, b]) => b.expiresAt - a.expiresAt).slice(0, limit);
      reads.push(...(found.length ? found.map(([path]) => path) : ['rooms/(empty)']));
      return { docs: found.map(([path]) => snapshot(path)) };
    },
  });
  const context = {
    ApiError: class extends Error { constructor(status) { super(); this.status = status; } },
    Date: { now: () => now },
    PATHS: { rooms: 'rooms', classScoreboards: 'scoreboards', studentSessions: 'sessions', classStudents: 'students' },
    publicCollection: collection, toMillis: Number,
    CLASS_SCOREBOARD_SETTLE_MS, getClassScoreboardEnd, selectLeaderboardScores, rankElementResults,
  };
  runInNewContext([
    extract('async function getActiveStudent(', 'async function requireOpenClassRoom('),
    extract('async function getVerifiedStudentSession(', 'async function getStudentSession('),
    extract('async function getStudentClassRanking(', 'function updateFinishedClassScoreboard('),
  ].join('\n'), context);
  const addRoom = (id, changes, scores) => {
    records.set('rooms/' + id, { classId: 'a', status: 'playing', entryType: 'class', mode: 'ko', expiresAt: now - 20000, ...changes });
    if (scores) records.set('scoreboards/' + id, { scores, students: [{ id: 'absent', name: '미참여' }] });
  };
  return { reads, writes, records, addRoom, rank: (uid = 'user', body) => context.getStudentClassRanking(uid, body) };
}

const score = (studentId, nickname, points, extra) => ({
  entryType: 'class', studentId, nickname, score: points, cpm: 220, ...extra,
});

test('same-class ranking reads one archived result for 30 students, strips private fields and marks the viewer', async () => {
  const f = fixture();
  const entries = Array.from({ length: 30 }, (_, i) => score(i === 10 ? 'one' : 'peer-' + i, '학생 ' + i, 2000 - i));
  f.addRoom('mine', {}, [...entries, score('disqualified', '이탈', 5000, { screenExitDetected: true }),
    score('one', '중복', 5000, { updatedAt: now - 1000 }), score('guest', '손님', 6000, { entryType: 'guest' })]);
  entries[10].updatedAt = now;
  f.addRoom('other', { classId: 'b', expiresAt: now - 15000 }, [score('two', '다른 반 학생', 6000)]);
  f.addRoom('live', { expiresAt: now + 60000 }, [score('one', '진행 중', 6000)]);
  f.addRoom('settling', { expiresAt: now - 2000 }, [score('one', '집계 중', 6000)]);
  f.addRoom('memory', { mode: 'subway', expiresAt: now - 15000 }, [score('one', '암기 경기', 6000)]);

  const { ranking } = await f.rank('user', { classId: 'b', roomId: 'other' });
  assert.equal(ranking.rows.length, 30);
  assert.deepEqual(Object.keys(ranking.rows[0]), ['rank', 'name', 'score', 'cpm', 'isMe']);
  assert.equal(ranking.rows[0].name, '학생 0');
  assert.equal(ranking.rows[10].name, '학생 10');
  assert.equal(ranking.rows[10].isMe, true);
  assert.equal(ranking.rows[10].rank, 11);
  assert.deepEqual(f.reads, ['sessions/user', 'students/one', 'rooms/mine', 'scoreboards/mine']);
  assert.deepEqual(f.writes, []);
});

test('ranking uses the previous archive while the newest room lacks results, and never queries raw scores', async () => {
  const f = fixture();
  f.addRoom('new', {}, []);
  f.addRoom('pending', { expiresAt: now - 25000 });
  f.addRoom('previous', { mode: 'en', expiresAt: now - 30000 }, [score('one', '학생', 600)]);
  assert.equal((await f.rank()).ranking.mode, 'en');
  assert.deepEqual(f.reads.slice(2), [
    'rooms/new', 'scoreboards/new', 'rooms/pending', 'scoreboards/pending', 'rooms/previous', 'scoreboards/previous',
  ]);
  assert.deepEqual(f.writes, []);
});

test('ranking returns no result when none has been archived and denies unsigned students or changed class memberships', async () => {
  const f = fixture();
  assert.equal((await f.rank()).ranking, null);
  f.reads.length = 0;
  await assert.rejects(f.rank('guest'), { status: 403 });
  assert.deepEqual(f.reads, ['sessions/guest']);
  f.reads.length = 0;
  f.records.get('students/one').classId = 'b';
  await assert.rejects(f.rank(), { status: 403 });
  assert.deepEqual(f.reads, ['sessions/user', 'students/one']);
});

test('element ranking uses the newest own-class archive and matches the teacher order with four reads', async () => {
  const f = fixture();
  const config = { subject: 'elements', fromNumber: 1, toNumber: 40, practice: 'recall' };
  const makeRoom = (extra) => ({ mode: 'subway', subway: config, ...extra });
  const results = [
    score('one', '내 기록', 0, { subwayProgress: 40, subwayStatus: 'completed', subwayElapsedMs: 24500 }),
    score('two', '빠른 완주', 0, { subwayProgress: 40, subwayStatus: 'completed', subwayElapsedMs: 22000 }),
    score('three', '부분 정답', 0, { subwayProgress: 18, subwayStatus: 'timeout', subwayAnswers: ['수소'] }),
    score('four', '화면 이탈', 0, { subwayProgress: 40, subwayStatus: 'completed', subwayElapsedMs: 13000, screenExitDetected: true }),
    score('three', '빈 재입장', 0, { subwayProgress: 0, updatedAt: now - 400 }),
  ];
  f.addRoom('typing', { expiresAt: now - 16000 }, [score('one', '타자', 1500)]);
  f.addRoom('other', makeRoom({ classId: 'b', expiresAt: now - 14000 }), results);
  f.addRoom('rail', { mode: 'subway', subway: { subject: 'subway' }, expiresAt: now - 15000 }, results);
  f.addRoom('live', makeRoom({ expiresAt: now + 5000 }), results);
  f.addRoom('mine', makeRoom(), results);

  const { ranking } = await f.rank('user', { mode: 'elements', roomId: 'other', classId: 'b' });
  assert.equal(ranking.mode, 'elements');
  assert.equal(ranking.practice, 'recall');
  assert.equal(ranking.fromNumber, 1);
  assert.equal(ranking.toNumber, 40);
  assert.deepEqual(Array.from(ranking.rows, row => [row.rank, row.name, row.correct, row.elapsedMs, row.isMe]), [
    [1, '빠른 완주', 40, 22000, false], [2, '내 기록', 40, 24500, true], [3, '부분 정답', 18, null, false],
  ]);
  assert.deepEqual(Object.keys(ranking.rows[2]), ['rank', 'name', 'correct', 'elapsedMs', 'isMe']);
  assert.deepEqual(f.reads, ['sessions/user', 'students/one', 'rooms/mine', 'scoreboards/mine']);
  assert.deepEqual(f.writes, []);
});
