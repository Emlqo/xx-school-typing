import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ADDITIONAL_TEACHER_UIDS, isAllowedTeacherUid } from '../src/constants/teacherAccess.js';

const primary = 'hnjJNGDuydcd4SfQ2Xq5cE6IujD3';
test('only the primary and explicitly added Firebase UIDs are authorized', () => {
  assert.equal(isAllowedTeacherUid(primary, primary), true);
  for (const uid of ADDITIONAL_TEACHER_UIDS) assert.equal(isAllowedTeacherUid(uid, primary), true);
  for (const uid of ['', null, undefined, {}, 'student-uid', 'eyyang7@goedu.kr']) {
    assert.equal(isAllowedTeacherUid(uid, primary), false);
  }
});

test('rules allow exactly the same two administrators and retain authentication guard', () => {
  const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  const clause = rules.match(/function isTeacher\(\) \{([^}]+)\}/)[1];
  assert.match(clause, /isSignedIn\(\)/);
  assert.match(clause, /request.auth.uid in/);
  assert.deepEqual([...clause.matchAll(/'([^']+)'/g)].map(match => match[1]), [primary, ...ADDITIONAL_TEACHER_UIDS]);
});

test('frontend retains anonymous guard and all API checks use shared UID policy', () => {
  const front = readFileSync(new URL('../src/constants/admin.js', import.meta.url), 'utf8');
  assert.match(front, /!user.isAnonymous/);
  assert.match(front, /isAllowedTeacherUid\(user.uid, TEACHER_UID\)/);
  const api = readFileSync(new URL('../api/student-security.js', import.meta.url), 'utf8');
  assert.doesNotMatch(api, /uid\s*[!=]==?\s*TEACHER_UID/);
  const typeforgeEntry = api.slice(api.indexOf('async function createTypeforgeEntry('), api.indexOf('async function logoutStudentSession('));
  assert.match(typeforgeEntry, /auth\.firebase\?\.sign_in_provider === 'google\.com' && isAllowedTeacherUid\(uid, TEACHER_UID\)/);
  assert.match(typeforgeEntry, /issueTypeforgeAdminEntry\(/);
});

test('closing Typeforge blocks new student entry and practice tickets while preserving administrator catalog access', async () => {
  const api = readFileSync(new URL('../api/student-security.js', import.meta.url), 'utf8');
  const start = api.indexOf('async function createTypeforgeEntry(');
  const handler = api.slice(start, api.indexOf('async function logoutStudentSession(', start));
  const reads = [];
  let closedGames = { forge: true };
  class ApiError extends Error {
    constructor(status, code, message) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }
  const dependencies = {
    ApiError,
    TEACHER_UID: primary,
    isAllowedTeacherUid,
    process: { env: { TYPEFORGE_URL: 'https://forge.test', TYPEFORGE_BRIDGE_SECRET: 'x'.repeat(32) } },
    typeforgeOrigin: value => value,
    issueTypeforgeAdminEntry: () => 'https://forge.test/#admin',
    issueTypeforgeEntry: () => 'https://forge.test/#student',
    getStudentSession: async () => ({ profile: { id: 'student', classId: 'class-id', name: '검증 학생' } }),
    PATHS: { settings: 'settings', classes: 'classes' },
    publicCollection: collection => ({
      doc: id => ({
        async get() {
          reads.push(collection + '/' + id);
          return { exists: true, data: () => collection === 'settings' ? { closedGames } : { grade: 1, classNumber: 7 } };
        },
      }),
    }),
  };
  const createEntry = new Function(...Object.keys(dependencies), handler + '\nreturn createTypeforgeEntry;')(...Object.values(dependencies));
  const student = { uid: 'student' };
  await assert.rejects(createEntry(student, {}), { status: 403, code: 'api/game-closed' });
  await assert.rejects(createEntry(student, { returnToPractice: true }), { status: 403, code: 'api/game-closed' });
  assert.deepEqual(reads, ['settings/duel', 'settings/duel']);

  const admin = { uid: primary, exp: 9999999999, firebase: { sign_in_provider: 'google.com' } };
  assert.equal((await createEntry(admin, {})).url, 'https://forge.test/#admin');
  assert.equal(reads.length, 2);

  closedGames = { brain: true };
  assert.equal((await createEntry(student, {})).url, 'https://forge.test/#student');
  assert.deepEqual(reads.slice(2), ['settings/duel', 'classes/class-id']);
});
