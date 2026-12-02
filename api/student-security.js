import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, GrpcStatus, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { calculateAssessmentResult, createAssessmentSubmissionId } from '../src/utils/assessments.js';
import { subwayMillis, subwayHintPenalty, validSubwayAnswers } from '../src/utils/subway.js';
import { isElementRoom, isValidElementConfig, memoryAnswers, memoryStart, rankElementResults } from '../src/utils/memoryGame.js';
import { REWARD_RULES } from '../src/constants/rewards.js';
import { calculateRankRewards } from '../src/utils/rewards.js';
import { CLASS_SCOREBOARD_SETTLE_MS, getClassScoreboardEnd, selectLeaderboardScores } from '../src/utils/classScoreboard.js';
import { isCosmeticForSale, getEquippedBoosterBonus, getScoreBoosterBonus } from '../src/constants/cosmetics.js';
import { createShopSeason2Actions } from '../server/shopSeason2.js';
import { issueTypeforgeAdminEntry, issueTypeforgeEntry, issueTypeforgeProfileGrant, readTypeforgePracticeGear, typeforgeOrigin } from '../server/typeforgeEntry.js';
import { SHOP_SEASON } from '../src/utils/gacha.js';
import { isAllowedTeacherUid } from '../src/constants/teacherAccess.js';
import { CLASS_SCORE_ID_VERSION, DUEL_WORD_BANK_VERSION, GAME_RULES } from '../src/constants/gameRules.js';
import { getTypeforgePracticeEffects } from '../src/utils/typeforgePractice.js';

const APP_ID = 'xx-school-typing-app';
const TEACHER_UID = String(process.env.TEACHER_UID || 'hnjJNGDuydcd4SfQ2Xq5cE6IujD3').trim();
const SESSION_MINUTES = 60;

const PATHS = {
  rooms: 'typing_rooms',
  announcements: 'typing_announcements',
  scores: 'typing_scores',
  classScoreboards: 'typing_class_scoreboards',
  classes: 'typing_classes',
  classStudents: 'typing_class_students',
  classRoster: 'typing_class_roster',
  studentSessions: 'typing_student_sessions',
  roomPresence: 'typing_room_presence',
  shopItems: 'typing_shop_items',
  shopPurchases: 'typing_shop_purchases',
  practiceRecords: 'typing_practice_records',
  duelChallenges: 'typing_duel_challenges',
  duels: 'typing_duels',
  duelScores: 'typing_duel_scores',
  settings: 'typing_settings',
  assessmentQuestions: 'typing_assessment_questions',
  assessments: 'typing_assessments',
  assessmentKeys: 'typing_assessment_keys',
  assessmentSubmissions: 'typing_assessment_submissions',
};

const ASSESSMENT_STATUSES = new Set(['draft', 'active', 'closed']);
const ASSESSMENT_MAX_QUESTIONS = 50;

export const DUEL_RULES = {
  challengeDurationMs: 60 * 1000,
  countdownMs: 5 * 1000,
  durationMs: 3 * 60 * 1000,
  stakePoints: 5,
  dailyWinPointLimit: 15,
  boosterDurationMs: 25 * 1000,
  finalizeGraceMs: 3 * 1000,
};

const PRACTICE_RECORD_RULES = {
  minDurationSec: 300,
  minCpm: 30,
};

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function getAdminApp() {
  if (getApps().length) return getApps()[0];

  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL;
  const privateKey = (process.env.FIREBASE_ADMIN_PRIVATE_KEY || process.env.private_key)?.replace(/\\n/g, '\n');
  if (!projectId || !clientEmail || !privateKey) {
    throw new ApiError(500, 'api/configuration-error', 'Firebase Admin 환경변수가 설정되지 않았습니다.');
  }

  return initializeApp({
    credential: cert({ projectId, clientEmail, privateKey }),
    projectId,
  });
}

function database() {
  return getFirestore(getAdminApp());
}

function publicCollection(name) {
  return database().collection(`artifacts/${APP_ID}/public/data/${name}`);
}

function requireString(value, field, maxLength = 100) {
  const text = String(value || '').trim();
  if (!text || text.length > maxLength) {
    throw new ApiError(400, 'api/invalid-argument', `${field} 값이 올바르지 않습니다.`);
  }
  return text;
}

function requirePin(value) {
  const pin = String(value || '');
  if (!/^\d{4}$/.test(pin)) {
    throw new ApiError(400, 'api/invalid-argument', 'PIN은 숫자 4자리여야 합니다.');
  }
  return pin;
}

function requirePracticeRunId(value) {
  const runId = String(value || '').trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(runId)) {
    throw new ApiError(400, 'api/invalid-argument', '연습 기록 식별자가 올바르지 않습니다.');
  }
  return runId;
}

function requireTeacher(uid) {
  if (!isAllowedTeacherUid(uid, TEACHER_UID)) {
    throw new ApiError(403, 'api/permission-denied', '관리자 권한이 필요합니다.');
  }
}

function requireAssessmentStatus(value) {
  const status = String(value || 'draft');
  if (!ASSESSMENT_STATUSES.has(status)) {
    throw new ApiError(400, 'api/invalid-argument', '형성평가 상태가 올바르지 않습니다.');
  }
  return status;
}

function sanitizeAssessmentQuestions(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > ASSESSMENT_MAX_QUESTIONS) {
    throw new ApiError(400, 'api/invalid-argument', `문항은 1개 이상 ${ASSESSMENT_MAX_QUESTIONS}개 이하여야 합니다.`);
  }

  const usedIds = new Set();
  return value.map((question, index) => {
    const id = requireString(question?.id || `question-${index + 1}`, `문항 ${index + 1} ID`, 80);
    if (usedIds.has(id)) throw new ApiError(400, 'api/invalid-argument', '중복된 문항 ID가 있습니다.');
    usedIds.add(id);
    const text = requireString(question?.text, `${index + 1}번 문항`, 500);
    const options = Array.isArray(question?.options)
      ? question.options.map((option) => requireString(option, `${index + 1}번 보기`, 200))
      : [];
    if (options.length !== 4) {
      throw new ApiError(400, 'api/invalid-argument', `${index + 1}번 문항은 보기 4개가 필요합니다.`);
    }
    const answer = Number(question?.answer);
    if (!Number.isInteger(answer) || answer < 0 || answer > 3) {
      throw new ApiError(400, 'api/invalid-argument', `${index + 1}번 문항의 정답이 올바르지 않습니다.`);
    }
    return { id, text, options, answer };
  });
}

function safeAssessment(assessmentId, data = {}, includeQuestions = true) {
  return {
    id: assessmentId,
    title: data.title || '',
    description: data.description || '',
    status: data.status || 'draft',
    targetClassIds: Array.isArray(data.targetClassIds) ? data.targetClassIds : [],
    questionIds: Array.isArray(data.questionIds)
      ? data.questionIds
      : (Array.isArray(data.questions) ? data.questions.map((question) => question.id || '').filter(Boolean) : []),
    questionCount: Array.isArray(data.questions) ? data.questions.length : Number(data.questionCount || 0),
    ...(includeQuestions ? {
      questions: Array.isArray(data.questions)
        ? data.questions.map((question) => ({
          id: question.id || '',
          text: question.text || '',
          options: Array.isArray(question.options) ? question.options : [],
        }))
        : [],
    } : {}),
    createdAt: toMillis(data.createdAt),
    updatedAt: toMillis(data.updatedAt),
  };
}

function safeAssessmentQuestion(questionId, data = {}) {
  return {
    id: questionId,
    text: data.text || '',
    options: Array.isArray(data.options) ? data.options : [],
    answer: Number.isInteger(Number(data.answer)) ? Number(data.answer) : 0,
    active: data.active !== false,
    createdAt: toMillis(data.createdAt),
    updatedAt: toMillis(data.updatedAt),
  };
}

function sanitizeSubmittedAnswers(value, questions) {
  if (!Array.isArray(value)) {
    throw new ApiError(400, 'api/invalid-argument', '제출 답안이 올바르지 않습니다.');
  }
  const questionIds = new Set(questions.map((question) => String(question.id || '')));
  const answerMap = new Map();
  value.forEach((item) => {
    const id = String(item?.id || '').trim();
    const answer = Number(item?.answer);
    if (!questionIds.has(id) || !Number.isInteger(answer) || answer < 0 || answer > 3 || answerMap.has(id)) {
      throw new ApiError(400, 'api/invalid-argument', '제출 답안이 올바르지 않습니다.');
    }
    answerMap.set(id, answer);
  });
  if (answerMap.size !== questions.length) {
    throw new ApiError(400, 'api/incomplete-assessment', '모든 문항에 답한 뒤 제출하세요.');
  }
  return questions.map((question) => ({ id: question.id, answer: answerMap.get(question.id) }));
}

function toMillis(value) {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (typeof value.toMillis === 'function') return value.toMillis();
  return 0;
}

export function isDuelExpired(endsAt, now = Date.now(), graceMs = DUEL_RULES.finalizeGraceMs) {
  const endsAtMillis = toMillis(endsAt);
  return endsAtMillis > 0 && Number(now) >= endsAtMillis + Number(graceMs || 0);
}

export function areDuelsEnabled(settings = null) {
  return settings?.enabled !== false;
}

async function requireDuelsEnabled() {
  const snapshot = await publicCollection(PATHS.settings).doc('duel').get();
  if (!areDuelsEnabled(snapshot.exists ? snapshot.data() : null)) {
    throw new ApiError(409, 'api/duels-disabled', '선생님이 현재 결투 기능을 닫았습니다.');
  }
}

export function calculateDuelSettlement(challengerScore, targetScore, stakePoints = DUEL_RULES.stakePoints) {
  const challengerFinalScore = Number(challengerScore || 0);
  const targetFinalScore = Number(targetScore || 0);
  const stake = Math.max(0, Number(stakePoints || 0));
  const isDraw = challengerFinalScore === targetFinalScore;
  const winnerSide = isDraw ? null : challengerFinalScore > targetFinalScore ? 'challenger' : 'target';
  return {
    isDraw,
    winnerSide,
    pointTransfer: isDraw ? 0 : stake,
    challengerRefund: isDraw ? stake : winnerSide === 'challenger' ? stake * 2 : 0,
    targetRefund: isDraw ? stake : winnerSide === 'target' ? stake * 2 : 0,
  };
}

function getKoreanDateKey(now = Date.now()) {
  const koreanTime = new Date(Number(now) + (9 * 60 * 60 * 1000));
  return koreanTime.toISOString().slice(0, 10);
}

function getDuelDailyWinPoints(data = {}, dateKey = getKoreanDateKey()) {
  if (String(data.duelDailyWinDate || '') !== dateKey) return 0;
  return Math.max(0, Number(data.duelDailyWinPoints || 0));
}

function assertDuelDailyLimit(student = {}) {
  if (getDuelDailyWinPoints(student) >= DUEL_RULES.dailyWinPointLimit) {
    throw new ApiError(
      409,
      'api/duel-daily-limit',
      `오늘 결투로 획득할 수 있는 ${DUEL_RULES.dailyWinPointLimit}P를 모두 획득했습니다. 자정 이후 다시 도전하세요.`,
    );
  }
}

function safeProfile(studentId, data = {}) {
  const duelDailyWinDate = getKoreanDateKey();
  return {
    id: studentId,
    classId: data.classId || '',
    className: data.className || '',
    name: data.name || '',
    active: data.active !== false,
    totalPoints: Math.max(0, Number(data.totalPoints || 0)),
    bestScore: Math.max(0, Number(data.bestScore || 0)),
    ownedCosmetics: Array.isArray(data.ownedCosmetics) ? data.ownedCosmetics.filter(Boolean) : [],
    equippedCosmetic: data.equippedCosmetic || null,
    hasPin: Boolean(data.studentPin),
    duelDailyWinDate,
    duelDailyWinPoints: getDuelDailyWinPoints(data, duelDailyWinDate),
  };
}

async function safeLoginProfile(studentId, data = {}) {
  let className = data.className || '';
  if (!className && data.classId) {
    const classSnapshot = await publicCollection(PATHS.classes).doc(data.classId).get();
    className = classSnapshot.exists ? classSnapshot.data().name || '' : '';
  }
  return safeProfile(studentId, { ...data, className });
}

function safeScore(scoreId, data = {}) {
  return {
    id: scoreId,
    ...data,
    createdAt: toMillis(data.createdAt),
    updatedAt: toMillis(data.updatedAt),
  };
}

function safeDuel(duelId, data = {}) {
  return {
    id: duelId,
    ...data,
    startsAt: toMillis(data.startsAt),
    endsAt: toMillis(data.endsAt),
    createdAt: toMillis(data.createdAt),
    completedAt: toMillis(data.completedAt),
  };
}

function safeDuelHistoryItem(duelId, data = {}) {
  return {
    id: duelId,
    status: data.status || '',
    result: data.result || '',
    challengerStudentId: data.challengerStudentId || '',
    challengerName: data.challengerName || '',
    challengerClassName: data.challengerClassName || '',
    targetStudentId: data.targetStudentId || '',
    targetName: data.targetName || '',
    targetClassName: data.targetClassName || '',
    winnerStudentId: data.winnerStudentId || null,
    loserStudentId: data.loserStudentId || null,
    pointTransfer: Math.max(0, Number(data.pointTransfer || 0)),
    finalScores: data.finalScores || null,
    completedAt: toMillis(data.completedAt),
  };
}

function sanitizeQuizSequence(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 50).map((quiz, index) => {
    const question = String(quiz?.question || '').trim().slice(0, 300);
    const options = Array.isArray(quiz?.options)
      ? quiz.options.slice(0, 4).map((option) => String(option || '').trim().slice(0, 200))
      : [];
    const answer = Math.max(0, Math.min(3, Number(quiz?.answer || 0)));
    if (!question || options.length !== 4 || options.some((option) => !option)) return null;
    return { id: String(quiz?.id || `duel-quiz-${index}`), question, options, answer };
  }).filter(Boolean);
}

function activeChallengeFields(challengeId, role, expiresAt) {
  return {
    activeChallengeId: challengeId,
    activeChallengeRole: role,
    activeChallengeExpiresAt: expiresAt,
    updatedAt: FieldValue.serverTimestamp(),
  };
}

function clearChallengeFields() {
  return {
    activeChallengeId: FieldValue.delete(),
    activeChallengeRole: FieldValue.delete(),
    activeChallengeExpiresAt: FieldValue.delete(),
    updatedAt: FieldValue.serverTimestamp(),
  };
}

function hasActiveStudentActivity(student = {}) {
  return Boolean(student.activeDuelId)
    || (Boolean(student.activeChallengeId) && toMillis(student.activeChallengeExpiresAt) > Date.now());
}

async function authenticate(request) {
  const authorization = String(request.headers.authorization || '');
  if (!authorization.startsWith('Bearer ')) {
    throw new ApiError(401, 'api/unauthenticated', '로그인이 필요합니다.');
  }
  try {
    return await getAuth(getAdminApp()).verifyIdToken(authorization.slice(7));
  } catch {
    throw new ApiError(401, 'api/unauthenticated', '로그인 정보가 유효하지 않습니다.');
  }
}

async function getActiveStudent(studentId) {
  const snapshot = await publicCollection(PATHS.classStudents).doc(studentId).get();
  if (!snapshot.exists || snapshot.data().active === false) {
    throw new ApiError(404, 'api/not-found', '학생 정보를 찾을 수 없습니다.');
  }
  return { snapshot, data: snapshot.data() };
}

async function requireOpenClassRoom(roomId, classId) {
  const snapshot = await publicCollection(PATHS.rooms).doc(roomId).get();
  if (!snapshot.exists) throw new ApiError(404, 'api/not-found', '게임방을 찾을 수 없습니다.');
  const room = snapshot.data();
  const isOpen = room.status === 'waiting'
    || (room.status === 'playing' && (!toMillis(room.expiresAt) || toMillis(room.expiresAt) > Date.now()));
  if (!isOpen || room.entryType !== 'class' || room.classId !== classId) {
    throw new ApiError(403, 'api/permission-denied', '현재 열린 학급 게임이 아닙니다.');
  }
  return room;
}

async function createSession(uid, studentId, student, { cleanupExpired = true } = {}) {
  const expiresAt = Timestamp.fromMillis(Date.now() + SESSION_MINUTES * 60 * 1000);
  await publicCollection(PATHS.studentSessions).doc(uid).set({
    userId: uid,
    studentId,
    classId: student.classId,
    createdAt: FieldValue.serverTimestamp(),
    expiresAt,
  });
  if (cleanupExpired) {
    await cleanupExpiredStudentSessions(studentId).catch((error) => {
      console.error('Failed to clean up expired student sessions:', error);
    });
  }
  return expiresAt.toMillis();
}

async function cleanupExpiredStudentSessions(studentId) {
  const expiredSessions = await publicCollection(PATHS.studentSessions)
    .where('studentId', '==', studentId)
    .where('expiresAt', '<=', Timestamp.now())
    .orderBy('expiresAt', 'desc')
    .limit(10)
    .get();
  if (expiredSessions.empty) return;

  const batch = database().batch();
  expiredSessions.docs.forEach((snapshot) => batch.delete(snapshot.ref));
  await batch.commit();
}

async function getVerifiedStudentSession(uid) {
  const sessionRef = publicCollection(PATHS.studentSessions).doc(uid);
  const sessionSnapshot = await sessionRef.get();
  if (!sessionSnapshot.exists) return null;

  const session = sessionSnapshot.data();
  const sessionExpiresAt = toMillis(session.expiresAt);
  if (!session.studentId || sessionExpiresAt <= Date.now()) {
    await sessionRef.delete().catch(() => {});
    return null;
  }

  const { data: student } = await getActiveStudent(session.studentId);
  if (student.classId !== session.classId) {
    await sessionRef.delete().catch(() => {});
    return null;
  }

  return { studentId: session.studentId, student, sessionExpiresAt };
}

async function getStudentSession(uid) {
  const verified = await getVerifiedStudentSession(uid);
  if (!verified) return { profile: null, sessionExpiresAt: 0 };
  const { studentId, student, sessionExpiresAt } = verified;
  return {
    profile: await safeLoginProfile(studentId, student),
    sessionExpiresAt,
    studentNumber: student.studentNumber ?? student.number,
  };
}

async function buildStudentHome(uid, { studentId, student, sessionExpiresAt }) {
  const [profile, duelRecovery] = await Promise.all([
    safeLoginProfile(studentId, student),
    readStudentDuelRecovery(uid, studentId, student).catch((error) => {
      console.error('Failed to recover student duel:', error);
      return null;
    }),
  ]);
  return { profile, sessionExpiresAt, duelRecovery };
}

async function getStudentHome(uid) {
  const verified = await getVerifiedStudentSession(uid);
  return verified ? buildStudentHome(uid, verified) : { profile: null, sessionExpiresAt: 0 };
}

function urgentAnnouncement(id, data) {
  return {
    id, isAlert: true, title: String(data.title || '').slice(0, 200),
    content: String(data.content || '').slice(0, 12000),
    createdAt: toMillis(data.createdAt), updatedAt: toMillis(data.updatedAt),
  };
}

function selectUrgentAnnouncements(records) {
  return records.sort((left, right) => (right.updatedAt || right.createdAt) - (left.updatedAt || left.createdAt)).slice(0, 12);
}

let pendingUrgentInitialization;

async function initializeHomeAnnouncements() {
  const settingsRef = publicCollection(PATHS.settings).doc('duel');
  pendingUrgentInitialization ??= database().runTransaction(async (transaction) => {
    const settings = await transaction.get(settingsRef);
    const current = settings.data()?.urgentAnnouncements;
    if (Array.isArray(current)) return { urgentAnnouncements: current };
    const snapshot = await transaction.get(publicCollection(PATHS.announcements).where('isAlert', '==', true));
    const urgentAnnouncements = selectUrgentAnnouncements(snapshot.docs.map((doc) => urgentAnnouncement(doc.id, doc.data())));
    transaction.set(settingsRef, { urgentAnnouncements }, { merge: true });
    return { urgentAnnouncements };
  }).finally(() => {
    pendingUrgentInitialization = undefined;
  });
  return pendingUrgentInitialization;
}

async function updateSchoolAnnouncement(uid, body) {
  requireTeacher(uid);
  const id = body.announcementId ? requireString(body.announcementId, 'announcementId', 200) : '';
  const remove = body.remove === true;
  if (remove && !id) throw new ApiError(400, 'api/invalid-argument', '삭제할 공지를 확인해 주세요.');
  const announcements = publicCollection(PATHS.announcements);
  const announcementRef = id ? announcements.doc(id) : announcements.doc();
  const settingsRef = publicCollection(PATHS.settings).doc('duel');
  const fields = remove ? null : {
    title: requireString(body.title, 'title', 200),
    content: requireString(body.content, 'content', 12000),
    isAlert: body.isAlert === true,
  };
  await database().runTransaction(async (transaction) => {
    const previous = id ? await transaction.get(announcementRef) : null;
    if (id && !previous.exists) throw new ApiError(404, 'api/not-found', '공지사항을 찾을 수 없습니다.');
    const previousData = previous?.data();
    const syncUrgent = previousData?.isAlert === true || fields?.isAlert === true;
    if (syncUrgent) await transaction.get(settingsRef);
    const urgent = syncUrgent
      ? await transaction.get(announcements.where('isAlert', '==', true))
      : null;

    if (remove) transaction.delete(announcementRef);
    else if (id) transaction.update(announcementRef, { ...fields, updatedAt: FieldValue.serverTimestamp() });
    else transaction.create(announcementRef, { ...fields, createdAt: FieldValue.serverTimestamp() });
    if (urgent) {
      const records = urgent.docs.filter((doc) => doc.id !== announcementRef.id)
        .map((doc) => urgentAnnouncement(doc.id, doc.data()));
      if (fields?.isAlert) {
        const now = Date.now();
        records.push(urgentAnnouncement(announcementRef.id, {
          ...fields, createdAt: previousData?.createdAt ?? now, updatedAt: now,
        }));
      }
      transaction.set(settingsRef, { urgentAnnouncements: selectUrgentAnnouncements(records) }, { merge: true });
    }
  });
  return { announcementId: announcementRef.id };
}

async function getTypeforgeProfileGear(uid) {
  const verified = await getVerifiedStudentSession(uid);
  if (!verified) throw new ApiError(403, 'api/permission-denied', '학생으로 로그인해 주세요.');
  return { gear: await readTypeforgeGear(verified) };
}

async function readTypeforgeGear({ studentId, sessionExpiresAt }) {
  const origin = typeforgeOrigin(process.env.TYPEFORGE_URL);
  const apiOrigin = typeforgeOrigin(process.env.TYPEFORGE_API_URL);
  const secret = process.env.TYPEFORGE_BRIDGE_SECRET;
  if (!origin || !apiOrigin || !secret || secret.length < 32) {
    throw new ApiError(503, 'api/unavailable', '타자공방 장비 정보를 불러올 수 없습니다.');
  }
  const ticket = issueTypeforgeProfileGrant({ origin: apiOrigin, secret, studentId, sessionExpiresAt });
  try {
    const response = await fetch(apiOrigin + '/api/profile/gear', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket }),
      redirect: 'error', signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Error('Typeforge response failed');
    const { gear } = await response.json();
    if (gear === null) return null;
    const art = new URL(gear.art, origin);
    if (art.origin !== origin || !art.pathname.startsWith('/assets/gear-')) throw new Error('Invalid gear art');
    return { ...gear, art: art.href };
  } catch {
    throw new ApiError(503, 'api/unavailable', '타자공방 장비 정보를 불러올 수 없습니다.');
  }
}

async function verifyTypeforgePracticeGear(uid, body) {
  const verified = await getVerifiedStudentSession(uid);
  if (!verified) throw new ApiError(403, 'api/permission-denied', '학생으로 로그인한 뒤 장비를 다시 가져와 주세요.');
  const gear = readTypeforgePracticeGear({ ticket: body.ticket, secret: process.env.TYPEFORGE_BRIDGE_SECRET, studentId: verified.studentId });
  if (!gear) throw new ApiError(403, 'api/permission-denied', '장비 확인 시간이 지났거나 다른 학생의 장비예요. 장비를 다시 가져와 주세요.');
  return { gear, expiresAt: Math.min(verified.sessionExpiresAt, Date.now() + 5 * 60 * 1000) };
}

async function createTypeforgeEntry(auth, body) {
  const uid = auth.uid;
  const origin = typeforgeOrigin(process.env.TYPEFORGE_URL);
  const secret = process.env.TYPEFORGE_BRIDGE_SECRET;
  if (!origin || !secret || secret.length < 32) {
    throw new ApiError(503, 'api/unavailable', '아직 타자공방 연결을 준비 중입니다.');
  }
  if (body.returnToPractice !== true && auth.firebase?.sign_in_provider === 'google.com' && isAllowedTeacherUid(uid, TEACHER_UID)) {
    const now = Date.now();
    const sessionExpiresAt = auth.exp * 1000;
    return { url: issueTypeforgeAdminEntry({ origin, secret, uid, sessionExpiresAt, now }) };
  }
  const { profile, sessionExpiresAt, studentNumber } = await getStudentSession(uid);
  if (!profile?.classId) throw new ApiError(403, 'api/permission-denied', '학생으로 로그인한 뒤 다시 눌러 주세요.');
  const snapshot = await publicCollection(PATHS.classes).doc(profile.classId).get();
  const classroom = snapshot.data();
  const label = typeof classroom?.name === 'string'
    ? classroom.name.match(/^(\d+)\s*학년\s*(\d+)\s*반$/) : null;
  const grade = Number(classroom?.grade ?? label?.[1]);
  const classNo = Number(classroom?.classNumber ?? label?.[2]);
  if (!snapshot.exists || classroom.active === false ||
    !Number.isSafeInteger(grade) || grade <= 0 || !Number.isSafeInteger(classNo) || classNo <= 0) {
    throw new ApiError(409, 'api/failed-precondition', '등록된 학년과 반을 확인해 주세요.');
  }
  const rosterName = typeof profile.name === 'string' ? profile.name.trim() : '';
  const numberedName = /^(\d{1,3})(?:\s*번)?\s*([^\d\s].*)$/.exec(rosterName);
  const name = (numberedName?.[2] ?? rosterName).trim();
  const parsed = Number(studentNumber ?? numberedName?.[1]);
  const number = Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 999 ? parsed : null;
  if (!name || name.length > 60) throw new ApiError(409, 'api/failed-precondition', '학급 명단에 등록된 학생 이름을 확인해 주세요.');
  const url = issueTypeforgeEntry({ origin, secret, studentId: profile.id, classId: profile.classId,
    grade, classNo, name, number, sessionExpiresAt });
  return { url: body.returnToPractice === true ? url + '&pw-practice=1' : url };
}

async function logoutStudentSession(uid) {
  await publicCollection(PATHS.studentSessions).doc(uid).delete();
  return { success: true };
}

async function findStudentForLogin(body) {
  if (body.classId === undefined && body.name === undefined) {
    return getActiveStudent(requireString(body.studentId, 'studentId'));
  }
  const classId = requireString(body.classId, 'classId');
  const name = requireString(body.name, 'name');
  const matches = await publicCollection(PATHS.classStudents)
    .where('classId', '==', classId)
    .where('active', '==', true)
    .where('name', '==', name)
    .limit(2)
    .get();
  if (matches.size !== 1) {
    throw new ApiError(403, 'api/permission-denied', '학급과 이름, 개인 PIN을 확인해 주세요.');
  }
  const [snapshot] = matches.docs;
  return { snapshot, data: snapshot.data() };
}

async function verifyStudentLoginPin(uid, body) {
  const pin = requirePin(body.pin);
  const { snapshot, data } = await findStudentForLogin(body);
  if (!data.studentPin) {
    throw new ApiError(409, 'api/pin-not-set', '처음 사용할 개인 PIN을 설정하세요.');
  }
  if (String(data.studentPin) !== pin) {
    throw new ApiError(403, 'api/permission-denied', '학급과 이름, 개인 PIN을 확인해 주세요.');
  }
  const sessionExpiresAt = await createSession(uid, snapshot.id, data);
  return buildStudentHome(uid, { studentId: snapshot.id, student: data, sessionExpiresAt });
}

async function setInitialStudentLoginPin(uid, body) {
  const pin = requirePin(body.pin);
  const { snapshot: initial, data: initialStudent } = await findStudentForLogin(body);
  const studentId = initial.id;
  const studentRef = initial.ref;
  const rosterRef = publicCollection(PATHS.classRoster).doc(studentId);
  let student;

  await database().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(studentRef);
    if (!snapshot.exists || snapshot.data().active === false) {
      throw new ApiError(404, 'api/not-found', '학생 정보를 찾을 수 없습니다.');
    }
    student = snapshot.data();
    if (student.classId !== initialStudent.classId || student.name !== initialStudent.name) {
      throw new ApiError(409, 'api/failed-precondition', '학급 명단이 변경되었습니다. 다시 로그인해 주세요.');
    }
    if (student.studentPin) {
      throw new ApiError(409, 'api/already-exists', '이미 PIN이 설정된 학생입니다.');
    }
    student = { ...student, studentPin: pin };
    transaction.update(studentRef, { studentPin: pin, updatedAt: FieldValue.serverTimestamp() });
    transaction.set(rosterRef, {
      classId: student.classId,
      name: student.name || '',
      active: student.active !== false,
      hasPin: true,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });

  const sessionExpiresAt = await createSession(uid, studentId, student);
  return buildStudentHome(uid, { studentId, student, sessionExpiresAt });
}

async function requireSession(uid, studentId) {
  const snapshot = await publicCollection(PATHS.studentSessions).doc(uid).get();
  if (!snapshot.exists) throw new ApiError(403, 'api/permission-denied', 'PIN 인증이 필요합니다.');
  const session = snapshot.data();
  if (session.studentId !== studentId || toMillis(session.expiresAt) <= Date.now()) {
    throw new ApiError(403, 'api/permission-denied', '학생 인증이 만료되었습니다.');
  }
  return session;
}

async function verifyStudentPin(uid, body) {
  const roomId = requireString(body.roomId, 'roomId');
  const studentId = requireString(body.studentId, 'studentId');
  const pin = requirePin(body.pin);
  const { data } = await getActiveStudent(studentId);
  await requireOpenClassRoom(roomId, data.classId);
  if (!data.studentPin || String(data.studentPin) !== pin) {
    throw new ApiError(403, 'api/permission-denied', '개인 PIN이 일치하지 않습니다.');
  }
  const sessionExpiresAt = await createSession(uid, studentId, data);
  return { profile: safeProfile(studentId, data), sessionExpiresAt };
}

async function setInitialStudentPin(uid, body) {
  const roomId = requireString(body.roomId, 'roomId');
  const studentId = requireString(body.studentId, 'studentId');
  const pin = requirePin(body.pin);
  const { data: initialStudent } = await getActiveStudent(studentId);
  await requireOpenClassRoom(roomId, initialStudent.classId);
  const studentRef = publicCollection(PATHS.classStudents).doc(studentId);
  const rosterRef = publicCollection(PATHS.classRoster).doc(studentId);
  let student;
  await database().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(studentRef);
    if (!snapshot.exists || snapshot.data().active === false) {
      throw new ApiError(404, 'api/not-found', '학생 정보를 찾을 수 없습니다.');
    }
    student = snapshot.data();
    if (student.studentPin) throw new ApiError(409, 'api/already-exists', '이미 PIN이 설정된 학생입니다.');
    student = { ...student, studentPin: pin };
    transaction.update(studentRef, { studentPin: pin, updatedAt: FieldValue.serverTimestamp() });
    transaction.set(rosterRef, {
      classId: student.classId,
      name: student.name || '',
      active: student.active !== false,
      hasPin: true,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });
  const sessionExpiresAt = await createSession(uid, studentId, student);
  return { profile: safeProfile(studentId, student), sessionExpiresAt };
}

async function findLegacyClassScore(transaction, scores, roomId, studentId) {
  const candidates = scores
    .where('roomId', '==', roomId)
    .where('studentId', '==', studentId)
    .limit(10);
  const existing = await transaction.get(candidates);
  return [...existing.docs].sort((left, right) => {
    const leftData = left.data();
    const rightData = right.data();
    const leftHasProgress = Number(leftData.score || 0) !== 0
      || Number(leftData.correctChars || 0) > 0
      || Number(leftData.quizCorrectCount || 0) > 0;
    const rightHasProgress = Number(rightData.score || 0) !== 0
      || Number(rightData.correctChars || 0) > 0
      || Number(rightData.quizCorrectCount || 0) > 0;
    if (leftHasProgress !== rightHasProgress) return rightHasProgress ? 1 : -1;
    const updatedDiff = toMillis(rightData.updatedAt) - toMillis(leftData.updatedAt);
    if (updatedDiff !== 0) return updatedDiff;
    const createdDiff = toMillis(rightData.createdAt) - toMillis(leftData.createdAt);
    if (createdDiff !== 0) return createdDiff;
    return Number(rightData.score || 0) - Number(leftData.score || 0);
  })[0];
}

async function joinClassGame(uid, body) {
  const roomId = requireString(body.roomId, 'roomId');
  const studentId = requireString(body.studentId, 'studentId');
  const session = await requireSession(uid, studentId);
  const { data: student } = await getActiveStudent(studentId);
  const room = await requireOpenClassRoom(roomId, student.classId);
  if (session.classId !== student.classId) throw new ApiError(403, 'api/permission-denied', '학급 정보가 일치하지 않습니다.');
  const sessionExpiresAt = await createSession(uid, studentId, student, { cleanupExpired: false });

  const scores = publicCollection(PATHS.scores);
  const fixedScoreRef = scores.doc(`class_${roomId}_${studentId}`);
  const fixedScoreIds = room.scoreIdVersion === CLASS_SCORE_ID_VERSION;
  const quizEnabled = room.quizEnabled !== false;
  let gearRequest;
  const getGearField = async () => {
    if (room.mode === 'subway') return {};
    gearRequest ??= readTypeforgeGear({ studentId, sessionExpiresAt }).catch(() => undefined);
    const gear = await gearRequest;
    return gear === undefined ? {} : { typeforgeGear: gear };
  };
  const newScore = async () => ({
    roomId,
    classId: room.classId,
    className: room.className || room.name || '',
    studentId,
    nickname: student.name || '',
    entryType: 'class',
    gameType: room.mode === 'subway' ? 'subway' : 'typing',
    equippedCosmetic: student.equippedCosmetic || null,
    boosterBonusSeconds: room.mode === 'subway' ? 0 : getEquippedBoosterBonus(student),
    ...await getGearField(),
    score: 0,
    cpm: 0,
    correctChars: 0,
    difficulty: 'normal',
    boosterEnabled: true,
    quizEnabled,
    pointWeight: 1,
    userId: uid,
    quizCorrectCount: 0,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  let savedScore;
  if (fixedScoreIds && body.resume !== true) {
    const data = await newScore();
    try {
      await fixedScoreRef.create(data);
      savedScore = { id: fixedScoreRef.id, data };
    } catch (error) {
      if (error.code !== GrpcStatus.ALREADY_EXISTS) throw error;
    }
  }
  if (!savedScore) {
    savedScore = await database().runTransaction(async (transaction) => {
      const legacyScore = fixedScoreIds ? null : await findLegacyClassScore(transaction, scores, roomId, studentId);
      const snapshot = legacyScore ?? await transaction.get(fixedScoreRef);
      if (snapshot.exists) {
        const previous = snapshot.data();
        const gearField = Object.hasOwn(previous, 'typeforgeGear') ? {} : await getGearField();
        const updates = { userId: uid, quizEnabled, ...gearField };
        transaction.update(snapshot.ref, { ...updates, updatedAt: FieldValue.serverTimestamp() });
        return { id: snapshot.id, data: { ...previous, ...updates } };
      }
      const data = await newScore();
      transaction.set(snapshot.ref, data);
      return { id: snapshot.id, data };
    });
  }
  const now = Timestamp.now();
  const score = { ...savedScore.data, createdAt: toMillis(savedScore.data.createdAt) ? savedScore.data.createdAt : now, updatedAt: now };
  await publicCollection(PATHS.roomPresence).doc(`${roomId}_${studentId}`).set({
    roomId,
    classId: room.classId,
    studentId,
    nickname: student.name || '',
    joinedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { score: safeScore(savedScore.id, score), profile: safeProfile(studentId, student), sessionExpiresAt };
}

async function useTypeforgeRoomBenefit(uid, body) {
  const scoreId = requireString(body.scoreId, 'scoreId', 200);
  const { benefit, attemptId } = body;
  if (!['booster', 'shield'].includes(benefit) || (benefit === 'shield' && !/^[0-9a-f-]{36}$/i.test(attemptId ?? ''))) {
    throw new ApiError(400, 'api/invalid-argument', '장비 효과 요청을 확인해 주세요.');
  }
  const scoreRef = publicCollection(PATHS.scores).doc(scoreId);
  const sessionRef = publicCollection(PATHS.studentSessions).doc(uid);
  return database().runTransaction(async (transaction) => {
    const [snapshot, sessionSnapshot] = await Promise.all([transaction.get(scoreRef), transaction.get(sessionRef)]);
    const score = snapshot.data();
    const session = sessionSnapshot.data();
    const now = Date.now();
    if (score?.entryType !== 'class' || (score.gameType ?? 'typing') !== 'typing' || score.userId !== uid ||
        !session?.studentId || session.studentId !== score.studentId || session.classId !== score.classId ||
        toMillis(session.expiresAt) <= now || score.screenExitDetected) {
      throw new ApiError(403, 'api/permission-denied', '학급 타자 참가 기록을 확인해 주세요.');
    }
    const effects = getTypeforgePracticeEffects(score.typeforgeGear);
    if (benefit === 'shield') {
      if (score.quizEnabled === false || !effects?.quizShield) return { protected: false };
      if (score.typeforgeShieldAttemptId) return { protected: score.typeforgeShieldAttemptId === attemptId };
    } else {
      if (!effects?.extraBoosterSeconds || score.boosterEnabled === false) {
        throw new ApiError(409, 'api/failed-precondition', '현재 장비 부스터를 사용할 수 없습니다.');
      }
      if (score.typeforgeBoosterUntil) return { boosterUntil: score.typeforgeBoosterUntil };
    }

    const room = (await transaction.get(publicCollection(PATHS.rooms).doc(score.roomId))).data();
    const end = toMillis(room?.expiresAt);
    if (room?.entryType !== 'class' || room.classId !== score.classId || room.mode === 'subway' ||
        room.status !== 'playing' || (end > 0 && end <= now)) {
      throw new ApiError(409, 'api/failed-precondition', '진행 중인 학급 타자 방에서 사용할 수 있습니다.');
    }
    if (benefit === 'shield') {
      transaction.update(scoreRef, { typeforgeShieldAttemptId: attemptId });
      return { protected: true };
    }
    const durationMs = (GAME_RULES.boosterDuration + getScoreBoosterBonus(score) + effects.extraBoosterSeconds) * 1000;
    const boosterUntil = end > 0 ? Math.min(now + durationMs, end) : now + durationMs;
    transaction.update(scoreRef, { typeforgeBoosterUntil: boosterUntil });
    return { boosterUntil };
  });
}

async function joinGuestGame(uid, body) {
  const roomCode = requireString(body.roomCode, 'roomCode', 4);
  const nickname = requireString(body.nickname, 'nickname', 30);
  if (!/^\d{4}$/.test(roomCode)) throw new ApiError(400, 'api/invalid-argument', '방 코드는 숫자 4자리여야 합니다.');
  const roomQuery = await publicCollection(PATHS.rooms).where('roomCode', '==', roomCode).get();
  const roomDoc = roomQuery.docs
    .filter((candidate) => {
      const room = candidate.data();
      if (room.entryType === 'class') return false;
      if (room.status === 'waiting') return true;
      return room.status === 'playing' && (!toMillis(room.expiresAt) || toMillis(room.expiresAt) > Date.now());
    })
    .sort((a, b) => toMillis(b.data().createdAt) - toMillis(a.data().createdAt))[0];
  if (!roomDoc) throw new ApiError(404, 'api/not-found', '입장 가능한 방을 찾을 수 없습니다.');
  const room = roomDoc.data();
  const roomScores = await publicCollection(PATHS.scores).where('roomId', '==', roomDoc.id).get();
  const existing = roomScores.docs
    .filter((candidate) => candidate.data().nickname === nickname && !candidate.data().studentId)
    .sort((a, b) => toMillis(b.data().createdAt) - toMillis(a.data().createdAt))[0];
  let scoreRef;
  let score;
  if (existing) {
    scoreRef = existing.ref;
    await scoreRef.update({ userId: uid, updatedAt: FieldValue.serverTimestamp() });
    score = { ...existing.data(), userId: uid, updatedAt: Timestamp.now() };
  } else {
    scoreRef = publicCollection(PATHS.scores).doc();
    score = {
      roomId: roomDoc.id,
      gameType: room.mode === 'subway' ? 'subway' : 'typing',
      nickname,
      score: 0,
      cpm: 0,
      correctChars: 0,
      difficulty: 'normal',
      boosterEnabled: true,
      pointWeight: 1,
      userId: uid,
      quizCorrectCount: 0,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    await scoreRef.set(score);
    score = { ...score, createdAt: Timestamp.now(), updatedAt: Timestamp.now() };
  }
  return {
    room: {
      id: roomDoc.id,
      ...room,
      createdAt: toMillis(room.createdAt),
      startedAt: toMillis(room.startedAt),
      expiresAt: toMillis(room.expiresAt),
    },
    score: safeScore(scoreRef.id, score),
  };
}

async function buyStudentShopItem(uid, body) {
  const studentId = requireString(body.studentId, 'studentId');
  const itemId = requireString(body.itemId, 'itemId');
  await requireSession(uid, studentId);
  const studentRef = publicCollection(PATHS.classStudents).doc(studentId);
  const itemRef = publicCollection(PATHS.shopItems).doc(itemId);
  const requestId = String(body.requestId || '');
  if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) throw new ApiError(400, 'api/invalid-argument', '새로고침 후 다시 구매해주세요.');
  const purchaseRef = publicCollection(PATHS.shopPurchases).doc(`${studentId}_buy_${requestId}`);
  let profile;
  let itemStock;
  await database().runTransaction(async (transaction) => {
    const [studentSnapshot, itemSnapshot, receipt] = await Promise.all([transaction.get(studentRef), transaction.get(itemRef), transaction.get(purchaseRef)]);
    if (receipt.exists && studentSnapshot.exists) {
      if (receipt.data().itemId !== itemId) throw new ApiError(409, 'api/failed-precondition', '구매 요청이 일치하지 않습니다.');
      profile = safeProfile(studentId, studentSnapshot.data());
      itemStock = itemSnapshot.exists ? itemSnapshot.data().stock : 0;
      return;
    }
    if (!studentSnapshot.exists || !itemSnapshot.exists) throw new ApiError(404, 'api/not-found', '학생 또는 상품을 찾을 수 없습니다.');
    const student = studentSnapshot.data();
    const item = itemSnapshot.data();
    if (student.active === false) throw new ApiError(403, 'api/permission-denied', '비활성 학생은 상점을 이용할 수 없습니다.');
    if (item.itemType === 'cosmetic' && !isCosmeticForSale(item.cosmeticId)) {
      throw new ApiError(409, 'api/failed-precondition', '판매 종료되었거나 구매할 수 없는 장식입니다.');
    }
    const points = Math.max(0, Number(student.totalPoints || 0));
    const price = Math.max(0, Number(item.price || 0));
    const stock = Math.max(0, Number(item.stock || 0));
    if (!Number.isSafeInteger(price) || price < 1 || !Number.isSafeInteger(stock) || !Number.isSafeInteger(points)) throw new ApiError(409, 'api/failed-precondition', '상품 또는 포인트 설정을 확인해주세요.');
    if (Number(body.expectedPrice) !== price) throw new ApiError(409, 'api/failed-precondition', '상품 가격이 변경되었습니다. 상점을 새로고침해주세요.');
    const owned = Array.isArray(student.ownedCosmetics) ? student.ownedCosmetics.filter(Boolean) : [];
    if (item.season !== SHOP_SEASON || item.scope !== 'school') throw new ApiError(409, 'api/failed-precondition', '시즌1 상품은 판매 종료되었습니다.');
    if (item.active === false) throw new ApiError(409, 'api/failed-precondition', '판매 중인 상품이 아닙니다.');
    if (stock < 1) throw new ApiError(409, 'api/resource-exhausted', '상품이 품절되었습니다.');
    if (points < price) throw new ApiError(409, 'api/failed-precondition', '포인트가 부족합니다.');
    if (item.itemType === 'cosmetic' && (!item.cosmeticId || owned.includes(item.cosmeticId))) {
      throw new ApiError(409, 'api/already-exists', '이미 보유한 장식입니다.');
    }
    const nextOwned = item.itemType === 'cosmetic' ? [...owned, item.cosmeticId] : owned;
    const updates = { totalPoints: points - price, updatedAt: FieldValue.serverTimestamp() };
    if (item.itemType === 'cosmetic') updates.ownedCosmetics = nextOwned;
    transaction.update(studentRef, updates);
    transaction.update(itemRef, { stock: stock - 1, updatedAt: FieldValue.serverTimestamp() });
    transaction.set(purchaseRef, {
      season: SHOP_SEASON,
      itemId,
      itemName: item.name || '',
      itemType: item.itemType || 'stock',
      cosmeticId: item.cosmeticId || null,
      classId: student.classId,
      studentId,
      studentName: student.name || '',
      quantity: 1,
      pointsSpent: price,
      status: 'completed',
      deliveryStatus: item.itemType === 'cosmetic' ? 'not_required' : 'pending',
      userId: uid,
      createdAt: FieldValue.serverTimestamp(),
    });
    profile = safeProfile(studentId, { ...student, totalPoints: points - price, ownedCosmetics: nextOwned });
    itemStock = stock - 1;
  });
  return { profile, itemId, itemStock };
}

async function equipStudentCosmetic(uid, body) {
  const studentId = requireString(body.studentId, 'studentId');
  const cosmeticId = requireString(body.cosmeticId, 'cosmeticId');
  await requireSession(uid, studentId);
  const studentRef = publicCollection(PATHS.classStudents).doc(studentId);
  const snapshot = await studentRef.get();
  if (!snapshot.exists) throw new ApiError(404, 'api/not-found', '학생 정보를 찾을 수 없습니다.');
  const student = snapshot.data();
  const owned = Array.isArray(student.ownedCosmetics) ? student.ownedCosmetics : [];
  if (!owned.includes(cosmeticId)) throw new ApiError(403, 'api/permission-denied', '보유하지 않은 장식입니다.');
  await studentRef.update({ equippedCosmetic: cosmeticId, updatedAt: FieldValue.serverTimestamp() });
  return { profile: safeProfile(studentId, { ...student, equippedCosmetic: cosmeticId }) };
}

function classScoreboardRow(id, score, updatedAt = toMillis(score.updatedAt)) {
  return {
    id,
    roomId: score.roomId,
    studentId: score.studentId,
    entryType: score.entryType,
    nickname: score.nickname || '',
    equippedCosmetic: score.equippedCosmetic || null,
    typeforgeGear: score.typeforgeGear || null,
    screenExitDetected: Boolean(score.screenExitDetected),
    score: Number(score.score || 0),
    cpm: Number(score.cpm || 0),
    correctChars: Number(score.correctChars || 0),
    quizCorrectCount: Number(score.quizCorrectCount || 0),
    ...(score.gameType === 'subway' ? {
      gameType: score.gameType,
      subwayProgress: Number(score.subwayProgress || 0),
      subwayStatus: score.subwayStatus || '',
      subwayElapsedMs: score.subwayElapsedMs ?? null,
      subwayPenaltyMs: Number(score.subwayPenaltyMs || 0),
      ...(Array.isArray(score.subwayAnswers) ? { subwayAnswers: score.subwayAnswers } : {}),
    } : {}),
    createdAt: toMillis(score.createdAt),
    updatedAt,
  };
}

function assertClassScoreboardReady(room) {
  const endsAt = getClassScoreboardEnd(room);
  if (!endsAt || Date.now() < endsAt + CLASS_SCOREBOARD_SETTLE_MS) {
    throw new ApiError(409, 'api/scoreboard-pending', '최종 결과를 모으고 있어요.');
  }
}

async function getFinishedClassScoreboard(uid, body) {
  requireTeacher(uid);
  const roomId = requireString(body.roomId, 'roomId', 200);
  const summaryRef = publicCollection(PATHS.classScoreboards).doc(roomId);
  return database().runTransaction(async (transaction) => {
    const saved = await transaction.get(summaryRef);
    if (saved.exists) return saved.data();

    const roomSnapshot = await transaction.get(publicCollection(PATHS.rooms).doc(roomId));
    if (!roomSnapshot.exists) throw new ApiError(404, 'api/not-found', '경기 방을 찾을 수 없습니다.');
    const room = roomSnapshot.data();
    assertClassScoreboardReady(room);
    const [scores, roster] = await Promise.all([
      transaction.get(publicCollection(PATHS.scores).where('roomId', '==', roomId)),
      transaction.get(publicCollection(PATHS.classStudents).where('classId', '==', room.classId).where('active', '==', true)),
    ]);
    const result = {
      scores: scores.docs
        .filter((entry) => entry.data().entryType === 'class' && entry.data().studentId && !entry.data().roomDeleted)
        .map((entry) => classScoreboardRow(entry.id, entry.data())),
      students: roster.docs
        .map((entry) => ({ id: entry.id, name: entry.data().name || '' }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    };
    transaction.set(summaryRef, result);
    return result;
  });
}

async function getStudentClassRanking(uid, body = {}) {
  const elements = body.mode === 'elements';
  const verified = await getVerifiedStudentSession(uid);
  const classId = verified?.student.classId;
  if (!classId) throw new ApiError(403, 'api/permission-denied', '학생 PIN 로그인이 필요합니다.');

  const classRooms = publicCollection(PATHS.rooms)
    .where('classId', '==', classId)
    .where('entryType', '==', 'class')
    .where('status', '==', 'playing');
  const gameRooms = elements
    ? classRooms.where('mode', '==', 'subway').where('subway.subject', '==', 'elements')
    : classRooms.where('mode', 'in', ['ko', 'en', 'mixed']);
  const recentRooms = gameRooms.where('expiresAt', '<=', Date.now() - CLASS_SCOREBOARD_SETTLE_MS)
    .orderBy('expiresAt', 'desc')
    .limit(1);

  // Try the newest room first. Only look farther back when the archive is missing or empty.
  let room;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { docs } = await (room ? recentRooms.startAfter(room) : recentRooms).get();
    [room] = docs;
    if (!room) break;

    const summary = await publicCollection(PATHS.classScoreboards).doc(room.id).get();
    if (!summary.exists) continue;
    const { scores } = summary.data();
    if (!Array.isArray(scores)) continue;

    const eligible = selectLeaderboardScores(scores)
      .filter((score) => score.entryType === 'class' && score.studentId && !score.screenExitDetected);
    if (eligible.length === 0) continue;

    const roomData = room.data();
    const endsAt = getClassScoreboardEnd(roomData);
    if (elements) {
      const { fromNumber, toNumber, practice } = roomData.subway;
      const rows = rankElementResults(eligible, practice === 'recall').map((score) => ({
        rank: score.subwayRank,
        name: score.nickname || '학생',
        correct: Number(score.subwayProgress || 0),
        elapsedMs: score.subwayStatus === 'completed' ? score.subwayElapsedMs ?? null : null,
        isMe: score.studentId === verified.studentId,
      }));
      return { ranking: { endsAt, mode: 'elements', fromNumber, toNumber, practice, rows } };
    }

    const rows = eligible.map((score, index) => ({
      rank: index + 1,
      name: score.nickname || '학생',
      score: score.score,
      cpm: score.cpm,
      isMe: score.studentId === verified.studentId,
    }));
    return { ranking: { endsAt, mode: roomData.mode, rows } };
  }

  return { ranking: null };
}

function updateFinishedClassScoreboard(transaction, snapshot, scoreId, score) {
  if (!snapshot?.exists) return;
  const rows = snapshot.data().scores;
  const updated = classScoreboardRow(scoreId, score, Date.now());
  const nextRows = rows.some((row) => row.id === scoreId)
    ? rows.map((row) => row.id === scoreId ? updated : row)
    : [...rows, updated];
  transaction.update(snapshot.ref, { scores: nextRows });
}

async function finalizeFinishedClassRankRewards(uid, body) {
  requireTeacher(uid);
  const roomId = requireString(body.roomId, 'roomId', 200);
  const roomRef = publicCollection(PATHS.rooms).doc(roomId);
  const summaryRef = publicCollection(PATHS.classScoreboards).doc(roomId);
  return database().runTransaction(async (transaction) => {
    const [roomSnapshot, summarySnapshot] = await Promise.all([transaction.get(roomRef), transaction.get(summaryRef)]);
    if (!roomSnapshot.exists) throw new ApiError(404, 'api/not-found', '경기 방을 찾을 수 없습니다.');
    const room = roomSnapshot.data();
    if (room.mode === 'subway') throw new ApiError(400, 'api/failed-precondition', '타자 경기 순위에만 보상을 지급할 수 있습니다.');
    assertClassScoreboardReady(room);
    if (room.rewardFinalized || room.rewardFinalizing) {
      throw new ApiError(409, 'api/already-exists', '이미 순위 보상을 지급했거나 처리 중입니다.');
    }
    if (!summarySnapshot.exists) {
      throw new ApiError(409, 'api/scoreboard-pending', '결과를 불러온 뒤 순위 보상을 지급해 주세요.');
    }
    const ranked = selectLeaderboardScores(summarySnapshot.data().scores).filter((score) => !score.screenExitDetected);
    const rewards = calculateRankRewards(ranked);
    if (!rewards.length) throw new ApiError(409, 'api/failed-precondition', '순위 보상을 지급할 학생 기록이 없습니다.');

    for (const reward of rewards) {
      transaction.update(publicCollection(PATHS.classStudents).doc(reward.studentId), {
        totalPoints: FieldValue.increment(reward.points),
        updatedAt: FieldValue.serverTimestamp(),
      });
      transaction.update(publicCollection(PATHS.scores).doc(reward.scoreId), {
        rank: reward.rank,
        rankRewardPoints: reward.points,
        rankRewardGranted: true,
        rewardEarned: FieldValue.increment(reward.points),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    transaction.update(roomRef, {
      rewardFinalized: true,
      rewardFinalizing: false,
      rewardFinalizedAt: FieldValue.serverTimestamp(),
      rewardFinalizedBy: uid,
    });
    return { rewarded: rewards.length };
  });
}

async function removeClassRoomScoreboard(uid, body) {
  requireTeacher(uid);
  const roomId = requireString(body.roomId, 'roomId', 200);
  const roomRef = publicCollection(PATHS.rooms).doc(roomId);
  const summaryRef = publicCollection(PATHS.classScoreboards).doc(roomId);
  await database().runTransaction(async (transaction) => {
    const room = await transaction.get(roomRef);
    if (!room.exists) return;
    if (room.data().entryType !== 'class') throw new ApiError(400, 'api/invalid-argument', '학급 방을 확인해 주세요.');
    if (body.excludeScores === true) {
      const scores = await transaction.get(publicCollection(PATHS.scores).where('roomId', '==', roomId));
      scores.docs.forEach((score) => transaction.update(score.ref, {
        excludedFromHallOfFame: true,
        roomDeleted: true,
        updatedAt: FieldValue.serverTimestamp(),
      }));
    }
    transaction.delete(roomRef);
    transaction.delete(summaryRef);
  });
  return { roomId };
}

async function finalizeStudentReward(uid, body) {
  const scoreId = requireString(body.scoreId, 'scoreId');
  let finalScore;
  if (body.finalScore !== undefined) {
    const fields = ['score', 'cpm', 'correctChars', 'quizCorrectCount'];
    if (fields.some((field) => {
      const value = body.finalScore?.[field];
      return !Number.isSafeInteger(value) || (field !== 'score' && value < 0);
    })) {
      throw new ApiError(400, 'api/invalid-argument', '최종 점수 형식이 올바르지 않습니다.');
    }
    finalScore = Object.fromEntries(fields.map((field) => [field, body.finalScore[field]]));
  }

  const scoreRef = publicCollection(PATHS.scores).doc(scoreId);
  const sessionRef = publicCollection(PATHS.studentSessions).doc(uid);
  return database().runTransaction(async (transaction) => {
    const [scoreSnapshot, sessionSnapshot] = await Promise.all([
      transaction.get(scoreRef),
      transaction.get(sessionRef),
    ]);
    if (!scoreSnapshot.exists) throw new ApiError(404, 'api/not-found', '점수 기록을 찾을 수 없습니다.');
    const score = scoreSnapshot.data();
    if (score.userId !== uid || score.entryType !== 'class' || !score.studentId) {
      throw new ApiError(403, 'api/permission-denied', '보상을 받을 수 없는 기록입니다.');
    }
    if (score.gameType === 'subway') throw new ApiError(400, 'api/failed-precondition', '지하철판에는 포인트 보상이 없습니다.');
    const session = sessionSnapshot.data();
    if (!session || session.studentId !== score.studentId || session.classId !== score.classId
      || toMillis(session.expiresAt) <= Date.now()) {
      throw new ApiError(403, 'api/permission-denied', '유효한 학생 인증이 필요합니다.');
    }
    if (score.screenExitDetected) throw new ApiError(403, 'api/permission-denied', '화면 이탈로 중단된 경기는 보상을 받을 수 없습니다.');
    const studentRef = publicCollection(PATHS.classStudents).doc(score.studentId);
    const summaryRef = score.roomId && publicCollection(PATHS.classScoreboards).doc(score.roomId);
    const [studentSnapshot, summarySnapshot] = await Promise.all([
      transaction.get(studentRef),
      summaryRef && !score.roomDeleted && !score.rewardGranted ? transaction.get(summaryRef) : null,
    ]);
    if (!studentSnapshot.exists) throw new ApiError(404, 'api/not-found', '학생 정보를 찾을 수 없습니다.');
    const student = studentSnapshot.data();
    if (student.active === false || student.classId !== session.classId) {
      throw new ApiError(403, 'api/permission-denied', '학생의 학급 정보가 일치하지 않습니다.');
    }
    const profile = safeProfile(score.studentId, { ...student, className: student.className || score.className });
    if (score.rewardGranted === true) {
      return { reward: score.rewardBreakdown || { totalEarned: Number(score.rewardEarned || 0) }, profile };
    }

    const scoreUpdates = score.quizEnabled === false ? { ...finalScore, quizCorrectCount: 0 } : finalScore;
    const result = { ...score, ...scoreUpdates };
    const currentScore = Math.max(0, Number(result.score || 0));
    const quizCount = Math.max(0, Number(result.quizCorrectCount || 0));
    const previousBest = Math.max(0, Number(student.bestScore || 0));
    const isNewBestScore = currentScore > previousBest;
    const growthRate = previousBest > 0 ? (currentScore - previousBest) / previousBest : 0;
    const isGrowthAchieved = isNewBestScore && growthRate >= REWARD_RULES.growthRateThreshold;
    const reward = {
      totalEarned: quizCount * REWARD_RULES.quizCorrectPoints
        + (isNewBestScore ? REWARD_RULES.bestScoreBonus : 0)
        + (isGrowthAchieved ? REWARD_RULES.growthBonus : 0),
      gameCompletePoints: 0,
      quizPoints: quizCount * REWARD_RULES.quizCorrectPoints,
      bestScoreBonus: isNewBestScore ? REWARD_RULES.bestScoreBonus : 0,
      growthBonus: isGrowthAchieved ? REWARD_RULES.growthBonus : 0,
      isNewBestScore,
      isGrowthAchieved,
      nextBestScore: isNewBestScore ? currentScore : previousBest,
    };
    profile.totalPoints += reward.totalEarned;
    profile.bestScore = reward.nextBestScore;
    if (reward.totalEarned > 0 || isNewBestScore) {
      transaction.update(studentRef, {
        totalPoints: profile.totalPoints,
        bestScore: profile.bestScore,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    transaction.update(scoreRef, {
      ...scoreUpdates,
      rewardGranted: true,
      rewardEarned: Number(score.rankRewardPoints || 0) + reward.totalEarned,
      rewardBreakdown: reward,
      updatedAt: FieldValue.serverTimestamp(),
    });
    updateFinishedClassScoreboard(transaction, summarySnapshot, scoreId, result);
    return { reward, profile };
  });
}

async function recordPracticeCompletion(uid, body) {
  const studentId = requireString(body.studentId, 'studentId');
  const practiceRunId = requirePracticeRunId(body.practiceRunId);
  const requestedDuration = Number(body.durationSec || 0);
  const durationSec = Number.isFinite(requestedDuration)
    ? Math.max(0, Math.floor(requestedDuration))
    : 0;
  const requestedCorrectChars = Number(body.correctChars || 0);
  const correctChars = Number.isFinite(requestedCorrectChars)
    ? Math.max(0, Math.floor(requestedCorrectChars))
    : 0;
  const requestedCpm = Number(body.cpm || 0);
  const cpm = Number.isFinite(requestedCpm)
    ? Math.max(0, Math.floor(requestedCpm))
    : 0;

  if (
    durationSec < PRACTICE_RECORD_RULES.minDurationSec
    || cpm < PRACTICE_RECORD_RULES.minCpm
    || correctChars <= 0
  ) {
    return {
      recorded: false,
      reason: 'practice-threshold-not-met',
      minDurationSec: PRACTICE_RECORD_RULES.minDurationSec,
      minCpm: PRACTICE_RECORD_RULES.minCpm,
    };
  }

  const session = await requireSession(uid, studentId);
  const { data: student } = await getActiveStudent(studentId);
  if (session.classId !== student.classId) {
    throw new ApiError(403, 'api/permission-denied', '학급 정보가 일치하지 않습니다.');
  }
  const profile = await safeLoginProfile(studentId, student);

  const recordRef = publicCollection(PATHS.practiceRecords).doc(`${studentId}_${practiceRunId}`);
  let created = false;
  await database().runTransaction(async (transaction) => {
    const existing = await transaction.get(recordRef);
    if (existing.exists) return;

    transaction.create(recordRef, {
      entryType: 'practice',
      classId: student.classId,
      className: profile.className,
      studentId,
      nickname: profile.name,
      userId: uid,
      practiceRunId,
      durationSec,
      correctChars,
      cpm,
      createdAt: FieldValue.serverTimestamp(),
      completedAt: FieldValue.serverTimestamp(),
    });
    created = true;
  });

  return { recorded: created };
}

async function findActiveStudentSession(studentId) {
  const sessions = await publicCollection(PATHS.studentSessions)
    .where('studentId', '==', studentId)
    .where('expiresAt', '>', Timestamp.now())
    .orderBy('expiresAt', 'desc')
    .limit(1)
    .get();
  const activeSession = sessions.docs[0];
  return activeSession
    ? { uid: activeSession.id, data: activeSession.data() }
    : null;
}

async function createDuelChallenge(uid, body) {
  const targetStudentId = requireString(body.targetStudentId, 'targetStudentId');
  const callerSession = await publicCollection(PATHS.studentSessions).doc(uid).get();
  if (!callerSession.exists || toMillis(callerSession.data().expiresAt) <= Date.now()) {
    throw new ApiError(403, 'api/permission-denied', '학생 인증이 만료되었습니다.');
  }
  await requireDuelsEnabled();
  const challengerStudentId = callerSession.data().studentId;
  if (!challengerStudentId || challengerStudentId === targetStudentId) {
    throw new ApiError(400, 'api/invalid-argument', '본인에게는 결투를 신청할 수 없습니다.');
  }
  const [{ data: initialChallenger }, { data: initialTarget }] = await Promise.all([
    getActiveStudent(challengerStudentId),
    getActiveStudent(targetStudentId),
  ]);
  if (callerSession.data().classId !== initialChallenger.classId) {
    throw new ApiError(403, 'api/permission-denied', '신청 학생의 학급 정보가 일치하지 않습니다.');
  }
  const [challengerProfile, targetProfile] = await Promise.all([
    safeLoginProfile(challengerStudentId, initialChallenger),
    safeLoginProfile(targetStudentId, initialTarget),
  ]);

  const targetSession = await findActiveStudentSession(targetStudentId);
  if (!targetSession) {
    throw new ApiError(409, 'api/failed-precondition', '상대 학생이 현재 로그인 상태가 아닙니다.');
  }

  const challengeRef = publicCollection(PATHS.duelChallenges).doc(targetSession.uid);
  const challengerRef = publicCollection(PATHS.classStudents).doc(challengerStudentId);
  const targetRef = publicCollection(PATHS.classStudents).doc(targetStudentId);
  const now = Date.now();
  const expiresAt = Timestamp.fromMillis(now + DUEL_RULES.challengeDurationMs);
  let challenge;

  await database().runTransaction(async (transaction) => {
    const [challengerSnapshot, targetSnapshot, existingChallenge] = await Promise.all([
      transaction.get(challengerRef),
      transaction.get(targetRef),
      transaction.get(challengeRef),
    ]);
    if (!challengerSnapshot.exists || challengerSnapshot.data().active === false) {
      throw new ApiError(404, 'api/not-found', '신청 학생 정보를 찾을 수 없습니다.');
    }
    if (!targetSnapshot.exists || targetSnapshot.data().active === false) {
      throw new ApiError(404, 'api/not-found', '상대 학생 정보를 찾을 수 없습니다.');
    }
    const challenger = challengerSnapshot.data();
    const target = targetSnapshot.data();
    if (hasActiveStudentActivity(challenger) || hasActiveStudentActivity(target)) {
      throw new ApiError(409, 'api/failed-precondition', '이미 진행 중인 결투 신청 또는 결투가 있습니다.');
    }
    if (Number(challenger.totalPoints || 0) < DUEL_RULES.stakePoints) {
      throw new ApiError(409, 'api/failed-precondition', '결투 신청에는 5P 이상이 필요합니다.');
    }
    if (Number(target.totalPoints || 0) < DUEL_RULES.stakePoints) {
      throw new ApiError(409, 'api/failed-precondition', '상대 학생의 포인트가 5P보다 적습니다.');
    }
    assertDuelDailyLimit(challenger);
    assertDuelDailyLimit(target);
    if (
      existingChallenge.exists
      && existingChallenge.data().status === 'pending'
      && toMillis(existingChallenge.data().expiresAt) > now
    ) {
      throw new ApiError(409, 'api/already-exists', '상대 학생에게 이미 도착한 결투 신청이 있습니다.');
    }

    challenge = {
      status: 'pending',
      challengerStudentId,
      challengerName: challenger.name || challengerProfile.name || '',
      challengerClassId: challenger.classId || '',
      challengerClassName: challengerProfile.className || challenger.className || '',
      challengerUserId: uid,
      targetStudentId,
      targetName: target.name || targetProfile.name || '',
      targetClassId: target.classId || '',
      targetClassName: targetProfile.className || target.className || '',
      targetUserId: targetSession.uid,
      participantUids: [uid, targetSession.uid],
      wordBankVersion: body.wordBankVersion === DUEL_WORD_BANK_VERSION ? DUEL_WORD_BANK_VERSION : 1,
      stakePoints: DUEL_RULES.stakePoints,
      expiresAt,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    transaction.set(challengeRef, challenge);
    transaction.update(challengerRef, activeChallengeFields(targetSession.uid, 'challenger', expiresAt));
    transaction.update(targetRef, activeChallengeFields(targetSession.uid, 'target', expiresAt));
  });

  return {
    challenge: {
      ...challenge,
      id: targetSession.uid,
      createdAt: now,
      updatedAt: now,
      expiresAt: expiresAt.toMillis(),
    },
  };
}

async function rejectDuelChallenge(uid, body) {
  const targetStudentId = requireString(body.targetStudentId, 'targetStudentId');
  await requireSession(uid, targetStudentId);
  const challengeRef = publicCollection(PATHS.duelChallenges).doc(uid);

  await database().runTransaction(async (transaction) => {
    const challengeSnapshot = await transaction.get(challengeRef);
    if (!challengeSnapshot.exists) return;
    const challenge = challengeSnapshot.data();
    if (challenge.targetUserId !== uid || challenge.targetStudentId !== targetStudentId) {
      throw new ApiError(403, 'api/permission-denied', '결투 신청을 거절할 권한이 없습니다.');
    }
    if (challenge.status !== 'pending') return;
    const challengerRef = publicCollection(PATHS.classStudents).doc(challenge.challengerStudentId);
    const targetRef = publicCollection(PATHS.classStudents).doc(targetStudentId);
    const [challengerSnapshot, targetSnapshot] = await Promise.all([
      transaction.get(challengerRef),
      transaction.get(targetRef),
    ]);
    transaction.update(challengeRef, {
      status: 'rejected',
      respondedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (challengerSnapshot.exists) transaction.update(challengerRef, clearChallengeFields());
    if (targetSnapshot.exists) transaction.update(targetRef, clearChallengeFields());
  });
  return { success: true };
}

async function acceptDuelChallenge(uid, body) {
  const targetStudentId = requireString(body.targetStudentId, 'targetStudentId');
  await requireSession(uid, targetStudentId);
  await requireDuelsEnabled();
  const quizSequence = sanitizeQuizSequence(body.quizSequence);
  const challengeRef = publicCollection(PATHS.duelChallenges).doc(uid);
  const duelRef = publicCollection(PATHS.duels).doc();
  let responseDuel;

  await database().runTransaction(async (transaction) => {
    const challengeSnapshot = await transaction.get(challengeRef);
    if (!challengeSnapshot.exists) throw new ApiError(404, 'api/not-found', '결투 신청을 찾을 수 없습니다.');
    const challenge = challengeSnapshot.data();
    if (challenge.targetUserId !== uid || challenge.targetStudentId !== targetStudentId) {
      throw new ApiError(403, 'api/permission-denied', '결투 신청을 수락할 권한이 없습니다.');
    }
    if (challenge.status !== 'pending' || toMillis(challenge.expiresAt) <= Date.now()) {
      throw new ApiError(409, 'api/failed-precondition', '결투 신청 시간이 만료되었습니다.');
    }

    const challengerRef = publicCollection(PATHS.classStudents).doc(challenge.challengerStudentId);
    const targetRef = publicCollection(PATHS.classStudents).doc(targetStudentId);
    const [challengerSnapshot, targetSnapshot] = await Promise.all([
      transaction.get(challengerRef),
      transaction.get(targetRef),
    ]);
    if (!challengerSnapshot.exists || !targetSnapshot.exists) {
      throw new ApiError(404, 'api/not-found', '결투 참가 학생 정보를 찾을 수 없습니다.');
    }
    const challenger = challengerSnapshot.data();
    const target = targetSnapshot.data();
    const challengerPoints = Math.max(0, Number(challenger.totalPoints || 0));
    const targetPoints = Math.max(0, Number(target.totalPoints || 0));
    if (challengerPoints < DUEL_RULES.stakePoints || targetPoints < DUEL_RULES.stakePoints) {
      throw new ApiError(409, 'api/failed-precondition', '두 학생 모두 5P 이상 보유해야 합니다.');
    }
    assertDuelDailyLimit(challenger);
    assertDuelDailyLimit(target);

    const startsAt = Timestamp.fromMillis(Date.now() + DUEL_RULES.countdownMs);
    const endsAt = Timestamp.fromMillis(startsAt.toMillis() + DUEL_RULES.durationMs);
    const challengerScoreRef = publicCollection(PATHS.duelScores).doc(`${duelRef.id}_${challenge.challengerStudentId}`);
    const targetScoreRef = publicCollection(PATHS.duelScores).doc(`${duelRef.id}_${targetStudentId}`);
    const participantUids = [challenge.challengerUserId, uid];
    const randomSeed = Math.floor(Math.random() * 2147483646) + 1;
    const baseDuelScore = {
      duelId: duelRef.id,
      entryType: 'duel',
      participantUids,
      score: 0,
      cpm: 0,
      correctChars: 0,
      quizCorrectCount: 0,
      wordIndex: 0,
      quizIndex: 0,
      wordCountSinceQuiz: 0,
      boosterUsed: false,
      boosterStartedAt: null,
      boosterEndsAt: null,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    const duel = {
      status: 'playing',
      duration: DUEL_RULES.durationMs / 1000,
      mode: 'mixed',
      stakePoints: DUEL_RULES.stakePoints,
      randomSeed,
      wordBankVersion: challenge.wordBankVersion === DUEL_WORD_BANK_VERSION && body.wordBankVersion === DUEL_WORD_BANK_VERSION
        ? DUEL_WORD_BANK_VERSION : 1,
      quizSequence,
      participantUids,
      participantStudentIds: [challenge.challengerStudentId, targetStudentId],
      challengerStudentId: challenge.challengerStudentId,
      challengerName: challenge.challengerName || challenger.name || '',
      challengerClassId: challenger.classId || challenge.challengerClassId || '',
      challengerClassName: challenge.challengerClassName || challenger.className || '',
      challengerUserId: challenge.challengerUserId,
      challengerScoreId: challengerScoreRef.id,
      targetStudentId,
      targetName: challenge.targetName || target.name || '',
      targetClassId: target.classId || challenge.targetClassId || '',
      targetClassName: challenge.targetClassName || target.className || '',
      targetUserId: uid,
      targetScoreId: targetScoreRef.id,
      startsAt,
      endsAt,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    transaction.create(duelRef, duel);
    transaction.create(challengerScoreRef, {
      ...baseDuelScore,
      studentId: challenge.challengerStudentId,
      classId: challenger.classId || '',
      className: challenge.challengerClassName || challenger.className || '',
      nickname: challenge.challengerName || challenger.name || '',
      userId: challenge.challengerUserId,
    });
    transaction.create(targetScoreRef, {
      ...baseDuelScore,
      studentId: targetStudentId,
      classId: target.classId || '',
      className: challenge.targetClassName || target.className || '',
      nickname: challenge.targetName || target.name || '',
      userId: uid,
    });
    transaction.update(challengerRef, {
      ...clearChallengeFields(),
      totalPoints: challengerPoints - DUEL_RULES.stakePoints,
      activeDuelId: duelRef.id,
    });
    transaction.update(targetRef, {
      ...clearChallengeFields(),
      totalPoints: targetPoints - DUEL_RULES.stakePoints,
      activeDuelId: duelRef.id,
    });
    transaction.update(challengeRef, {
      status: 'accepted',
      duelId: duelRef.id,
      respondedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    responseDuel = safeDuel(duelRef.id, duel);
  });

  return { duel: responseDuel };
}

async function getActiveDuel(uid, body) {
  const studentId = requireString(body.studentId, 'studentId');
  await requireSession(uid, studentId);
  const { data: student } = await getActiveStudent(studentId);
  return readStudentDuelRecovery(uid, studentId, student);
}

async function readStudentDuelRecovery(uid, studentId, student) {
  if (!student.activeDuelId) {
    return {
      duel: null,
      outgoingChallengeTargetId: student.activeChallengeRole === 'challenger'
        && toMillis(student.activeChallengeExpiresAt) > Date.now()
        ? student.activeChallengeId || ''
        : '',
    };
  }
  const duelSnapshot = await publicCollection(PATHS.duels).doc(student.activeDuelId).get();
  if (!duelSnapshot.exists) {
    await publicCollection(PATHS.classStudents).doc(studentId).update({
      activeDuelId: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { duel: null, outgoingChallengeTargetId: '' };
  }
  const duel = duelSnapshot.data();
  if (!Array.isArray(duel.participantUids) || !duel.participantUids.includes(uid)) {
    throw new ApiError(403, 'api/permission-denied', '결투 참가 정보가 일치하지 않습니다.');
  }
  return { duel: safeDuel(duelSnapshot.id, duel), outgoingChallengeTargetId: '' };
}

async function getDuelHistory(uid, body) {
  const studentId = requireString(body.studentId, 'studentId');
  await requireSession(uid, studentId);
  const cursorMillis = Math.max(0, Number(body.cursorMillis || 0));

  let historyQuery = publicCollection(PATHS.duels)
    .where('participantStudentIds', 'array-contains', studentId)
    .where('status', '==', 'completed')
    .orderBy('completedAt', 'desc')
    .limit(10);
  if (cursorMillis > 0) {
    historyQuery = historyQuery.startAfter(Timestamp.fromMillis(cursorMillis));
  }

  const snapshot = await historyQuery.get();
  const records = snapshot.docs.map((duelSnapshot) => (
    safeDuelHistoryItem(duelSnapshot.id, duelSnapshot.data())
  ));
  const lastRecord = records[records.length - 1] || null;

  return {
    records,
    nextCursorMillis: records.length === 10 ? Number(lastRecord?.completedAt || 0) : 0,
    hasMore: records.length === 10,
  };
}

async function getTeacherDuelHistory(uid, body) {
  if (!isAllowedTeacherUid(uid, TEACHER_UID)) {
    throw new ApiError(403, 'api/permission-denied', '관리자 권한이 필요합니다.');
  }
  const cursorMillis = Math.max(0, Number(body.cursorMillis || 0));

  let historyQuery = publicCollection(PATHS.duels)
    .orderBy('completedAt', 'desc')
    .limit(10);
  if (cursorMillis > 0) {
    historyQuery = historyQuery.startAfter(Timestamp.fromMillis(cursorMillis));
  }

  const snapshot = await historyQuery.get();
  const records = snapshot.docs.map((duelSnapshot) => (
    safeDuelHistoryItem(duelSnapshot.id, duelSnapshot.data())
  ));
  const lastRecord = records[records.length - 1] || null;

  return {
    records,
    nextCursorMillis: records.length === 10 ? Number(lastRecord?.completedAt || 0) : 0,
    hasMore: records.length === 10,
  };
}

async function activateDuelBooster(uid, body) {
  const duelId = requireString(body.duelId, 'duelId');
  const studentId = requireString(body.studentId, 'studentId');
  await requireSession(uid, studentId);
  const duelRef = publicCollection(PATHS.duels).doc(duelId);
  let boosterState;

  await database().runTransaction(async (transaction) => {
    const duelSnapshot = await transaction.get(duelRef);
    if (!duelSnapshot.exists) throw new ApiError(404, 'api/not-found', '결투 기록을 찾을 수 없습니다.');
    const duel = duelSnapshot.data();
    const isChallenger = duel.challengerStudentId === studentId && duel.challengerUserId === uid;
    const isTarget = duel.targetStudentId === studentId && duel.targetUserId === uid;
    if (!isChallenger && !isTarget) {
      throw new ApiError(403, 'api/permission-denied', '이 결투의 참가자가 아닙니다.');
    }

    const now = Date.now();
    const startsAtMillis = toMillis(duel.startsAt);
    const duelEndsAtMillis = toMillis(duel.endsAt);
    if (duel.status !== 'playing' || startsAtMillis > now || duelEndsAtMillis <= now) {
      throw new ApiError(409, 'api/failed-precondition', '현재 부스터를 사용할 수 없는 결투입니다.');
    }

    const scoreId = isChallenger ? duel.challengerScoreId : duel.targetScoreId;
    const scoreRef = publicCollection(PATHS.duelScores).doc(scoreId);
    const scoreSnapshot = await transaction.get(scoreRef);
    if (!scoreSnapshot.exists) throw new ApiError(404, 'api/not-found', '결투 점수 기록을 찾을 수 없습니다.');
    const scoreData = scoreSnapshot.data();
    if (scoreData.userId !== uid || scoreData.studentId !== studentId) {
      throw new ApiError(403, 'api/permission-denied', '결투 점수 소유자가 일치하지 않습니다.');
    }
    if (scoreData.boosterUsed === true) {
      throw new ApiError(409, 'api/booster-already-used', '이 결투에서는 이미 부스터를 사용했습니다.');
    }

    const boosterEndsAtMillis = Math.min(now + DUEL_RULES.boosterDurationMs, duelEndsAtMillis);
    transaction.update(scoreRef, {
      boosterUsed: true,
      boosterStartedAt: Timestamp.fromMillis(now),
      boosterEndsAt: Timestamp.fromMillis(boosterEndsAtMillis),
      updatedAt: FieldValue.serverTimestamp(),
    });
    boosterState = {
      boosterUsed: true,
      boosterStartedAt: now,
      boosterEndsAt: boosterEndsAtMillis,
    };
  });

  return boosterState;
}

async function finalizeDuelInternal(uid, body, teacherFinalize = false) {
  const duelId = requireString(body.duelId, 'duelId');
  const studentId = teacherFinalize ? '' : requireString(body.studentId, 'studentId');
  if (teacherFinalize) {
    if (!isAllowedTeacherUid(uid, TEACHER_UID)) throw new ApiError(403, 'api/permission-denied', '관리자 권한이 필요합니다.');
  } else {
    await requireSession(uid, studentId);
  }
  const duelRef = publicCollection(PATHS.duels).doc(duelId);
  let finalizedDuel;

  await database().runTransaction(async (transaction) => {
    const duelSnapshot = await transaction.get(duelRef);
    if (!duelSnapshot.exists) throw new ApiError(404, 'api/not-found', '결투 기록을 찾을 수 없습니다.');
    const duel = duelSnapshot.data();
    if (!teacherFinalize && (!duel.participantStudentIds?.includes(studentId) || !duel.participantUids?.includes(uid))) {
      throw new ApiError(403, 'api/permission-denied', '결투 결과를 확정할 권한이 없습니다.');
    }
    if (duel.status === 'completed' || duel.status === 'cancelled') {
      finalizedDuel = safeDuel(duelSnapshot.id, duel);
      return;
    }

    const challengerScoreRef = publicCollection(PATHS.duelScores).doc(duel.challengerScoreId);
    const targetScoreRef = publicCollection(PATHS.duelScores).doc(duel.targetScoreId);
    const [challengerScoreSnapshot, targetScoreSnapshot] = await Promise.all([
      transaction.get(challengerScoreRef),
      transaction.get(targetScoreRef),
    ]);
    if (!challengerScoreSnapshot.exists || !targetScoreSnapshot.exists) {
      throw new ApiError(404, 'api/not-found', '결투 점수 기록을 찾을 수 없습니다.');
    }
    const challengerScore = challengerScoreSnapshot.data();
    const targetScore = targetScoreSnapshot.data();
    const bothFinished = Boolean(challengerScore.finishedAt) && Boolean(targetScore.finishedAt);
    const isExpired = isDuelExpired(duel.endsAt);
    if (teacherFinalize && !isExpired) {
      throw new ApiError(409, 'api/failed-precondition', '종료 시간이 지난 결투만 관리자가 확정할 수 있습니다.');
    }
    if (!teacherFinalize && !isExpired && !bothFinished) {
      throw new ApiError(409, 'api/failed-precondition', '아직 결투가 종료되지 않았습니다.');
    }

    const challengerRef = publicCollection(PATHS.classStudents).doc(duel.challengerStudentId);
    const targetRef = publicCollection(PATHS.classStudents).doc(duel.targetStudentId);
    const [challengerSnapshot, targetSnapshot] = await Promise.all([
      transaction.get(challengerRef),
      transaction.get(targetRef),
    ]);
    if (!challengerSnapshot.exists || !targetSnapshot.exists) {
      throw new ApiError(404, 'api/not-found', '결투 참가 학생 정보를 찾을 수 없습니다.');
    }
    const challengerPoints = Math.max(0, Number(challengerSnapshot.data().totalPoints || 0));
    const targetPoints = Math.max(0, Number(targetSnapshot.data().totalPoints || 0));
    const challengerFinalScore = Number(challengerScore.score || 0);
    const targetFinalScore = Number(targetScore.score || 0);
    const stake = Number(duel.stakePoints || DUEL_RULES.stakePoints);
    const settlement = calculateDuelSettlement(challengerFinalScore, targetFinalScore, stake);
    const { isDraw, challengerRefund, targetRefund } = settlement;
    const winnerStudentId = settlement.winnerSide === 'challenger'
      ? duel.challengerStudentId
      : settlement.winnerSide === 'target'
        ? duel.targetStudentId
        : null;
    const loserStudentId = isDraw
      ? null
      : winnerStudentId === duel.challengerStudentId
        ? duel.targetStudentId
        : duel.challengerStudentId;
    const completedAt = Timestamp.now();
    const completedDateKey = getKoreanDateKey(completedAt.toMillis());
    const challengerDailyWinPoints = getDuelDailyWinPoints(challengerSnapshot.data(), completedDateKey);
    const targetDailyWinPoints = getDuelDailyWinPoints(targetSnapshot.data(), completedDateKey);
    const updates = {
      status: 'completed',
      result: isDraw ? 'draw' : 'win',
      winnerStudentId,
      loserStudentId,
      pointTransfer: settlement.pointTransfer,
      rewardDateKey: completedDateKey,
      finalScores: {
        challenger: {
          studentId: duel.challengerStudentId,
          nickname: duel.challengerName || '',
          score: challengerFinalScore,
          cpm: Number(challengerScore.cpm || 0),
          correctChars: Number(challengerScore.correctChars || 0),
          quizCorrectCount: Number(challengerScore.quizCorrectCount || 0),
        },
        target: {
          studentId: duel.targetStudentId,
          nickname: duel.targetName || '',
          score: targetFinalScore,
          cpm: Number(targetScore.cpm || 0),
          correctChars: Number(targetScore.correctChars || 0),
          quizCorrectCount: Number(targetScore.quizCorrectCount || 0),
        },
      },
      completedAt,
      ...(teacherFinalize ? {
        finalizedBy: 'teacher',
        finalizedByUid: uid,
        finalizeReason: 'expired',
      } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    };
    transaction.update(challengerRef, {
      totalPoints: challengerPoints + challengerRefund,
      ...(winnerStudentId === duel.challengerStudentId ? {
        duelDailyWinDate: completedDateKey,
        duelDailyWinPoints: challengerDailyWinPoints + stake,
      } : {}),
      activeDuelId: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.update(targetRef, {
      totalPoints: targetPoints + targetRefund,
      ...(winnerStudentId === duel.targetStudentId ? {
        duelDailyWinDate: completedDateKey,
        duelDailyWinPoints: targetDailyWinPoints + stake,
      } : {}),
      activeDuelId: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.update(challengerScoreRef, { finalizedAt: completedAt, updatedAt: FieldValue.serverTimestamp() });
    transaction.update(targetScoreRef, { finalizedAt: completedAt, updatedAt: FieldValue.serverTimestamp() });
    transaction.update(duelRef, updates);
    finalizedDuel = safeDuel(duelSnapshot.id, { ...duel, ...updates });
  });

  if (teacherFinalize) return { duel: finalizedDuel };
  const { data: student } = await getActiveStudent(studentId);
  return { duel: finalizedDuel, profile: await safeLoginProfile(studentId, student) };
}

async function finalizeDuel(uid, body) {
  return finalizeDuelInternal(uid, body, false);
}

async function finalizeExpiredDuel(uid, body) {
  return finalizeDuelInternal(uid, body, true);
}

async function cancelAllActiveDuels(uid) {
  if (!isAllowedTeacherUid(uid, TEACHER_UID)) {
    throw new ApiError(403, 'api/permission-denied', '관리자 권한이 필요합니다.');
  }

  const activeSnapshot = await publicCollection(PATHS.duels)
    .where('status', '==', 'playing')
    .get();
  const cancelledAt = Timestamp.now();

  const results = await Promise.allSettled(activeSnapshot.docs.map(async (activeDuelSnapshot) => (
    database().runTransaction(async (transaction) => {
      const duelRef = activeDuelSnapshot.ref;
      const duelSnapshot = await transaction.get(duelRef);
      if (!duelSnapshot.exists || duelSnapshot.data().status !== 'playing') return false;

      const duel = duelSnapshot.data();
      const challengerRef = publicCollection(PATHS.classStudents).doc(duel.challengerStudentId);
      const targetRef = publicCollection(PATHS.classStudents).doc(duel.targetStudentId);
      const [challengerSnapshot, targetSnapshot] = await Promise.all([
        transaction.get(challengerRef),
        transaction.get(targetRef),
      ]);
      const stake = Math.max(0, Number(duel.stakePoints || DUEL_RULES.stakePoints));

      if (challengerSnapshot.exists) {
        const challenger = challengerSnapshot.data();
        transaction.update(challengerRef, {
          totalPoints: Math.max(0, Number(challenger.totalPoints || 0)) + stake,
          ...(challenger.activeDuelId === duelSnapshot.id ? { activeDuelId: FieldValue.delete() } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      if (targetSnapshot.exists) {
        const target = targetSnapshot.data();
        transaction.update(targetRef, {
          totalPoints: Math.max(0, Number(target.totalPoints || 0)) + stake,
          ...(target.activeDuelId === duelSnapshot.id ? { activeDuelId: FieldValue.delete() } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      transaction.update(duelRef, {
        status: 'cancelled',
        result: 'cancelled',
        pointTransfer: 0,
        cancelledAt,
        cancelledBy: 'teacher',
        cancelledByUid: uid,
        cancelReason: 'class_ended',
        updatedAt: FieldValue.serverTimestamp(),
      });
      return true;
    })
  )));

  return {
    cancelledCount: results.filter((result) => result.status === 'fulfilled' && result.value).length,
    failedCount: results.filter((result) => result.status === 'rejected').length,
    requestedCount: activeSnapshot.size,
  };
}

async function syncPublicClassRoster(uid) {
  if (!isAllowedTeacherUid(uid, TEACHER_UID)) throw new ApiError(403, 'api/permission-denied', '관리자 권한이 없습니다.');
  const students = await publicCollection(PATHS.classStudents).get();
  let batch = database().batch();
  let pending = 0;
  let synced = 0;
  for (const student of students.docs) {
    const data = student.data();
    batch.set(publicCollection(PATHS.classRoster).doc(student.id), {
      classId: data.classId || '',
      name: data.name || '',
      active: data.active !== false,
      hasPin: Boolean(data.studentPin),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    pending += 1;
    synced += 1;
    if (pending === 400) {
      await batch.commit();
      batch = database().batch();
      pending = 0;
    }
  }
  if (pending) await batch.commit();
  return { synced };
}

async function requireCurrentStudentSession(uid) {
  const snapshot = await publicCollection(PATHS.studentSessions).doc(uid).get();
  if (!snapshot.exists) throw new ApiError(403, 'api/permission-denied', '학생 PIN 로그인이 필요합니다.');
  const session = snapshot.data();
  if (!session.studentId || !session.classId || toMillis(session.expiresAt) <= Date.now()) {
    throw new ApiError(403, 'api/permission-denied', '학생 인증이 만료되었습니다. 다시 로그인하세요.');
  }
  return session;
}

function assertAssessmentAvailable(assessment, classId) {
  const targetClassIds = Array.isArray(assessment.targetClassIds) ? assessment.targetClassIds : [];
  if (assessment.status !== 'active' || !targetClassIds.includes(classId)) {
    throw new ApiError(403, 'api/permission-denied', '현재 참여할 수 없는 형성평가입니다.');
  }
}

async function listActiveAssessments(uid) {
  const session = await requireCurrentStudentSession(uid);
  const snapshot = await publicCollection(PATHS.assessments)
    .where('status', '==', 'active')
    .where('targetClassIds', 'array-contains', session.classId)
    .limit(10)
    .get();
  const assessments = snapshot.docs
    .map((item) => safeAssessment(item.id, item.data(), false))
    .sort((a, b) => b.createdAt - a.createdAt);
  return { assessments };
}

async function startAssessment(uid, body) {
  const assessmentId = requireString(body.assessmentId, 'assessmentId', 100);
  const session = await requireCurrentStudentSession(uid);
  const assessmentRef = publicCollection(PATHS.assessments).doc(assessmentId);
  const assessmentSnapshot = await assessmentRef.get();
  if (!assessmentSnapshot.exists) throw new ApiError(404, 'api/not-found', '형성평가를 찾을 수 없습니다.');
  const assessment = assessmentSnapshot.data();
  assertAssessmentAvailable(assessment, session.classId);

  const { data: student } = await getActiveStudent(session.studentId);
  if (student.classId !== session.classId) {
    throw new ApiError(403, 'api/permission-denied', '학생의 학급 정보가 일치하지 않습니다.');
  }

  const submissionId = createAssessmentSubmissionId(assessmentId, session.studentId);
  await publicCollection(PATHS.assessmentSubmissions).doc(submissionId).set({
    assessmentId,
    assessmentTitle: assessment.title || '',
    classId: session.classId,
    className: student.className || '',
    studentId: session.studentId,
    nickname: student.name || '',
    userId: uid,
    status: 'in_progress',
    startedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });

  return { assessment: safeAssessment(assessmentId, assessment, true) };
}

async function submitAssessment(uid, body) {
  const assessmentId = requireString(body.assessmentId, 'assessmentId', 100);
  const session = await requireCurrentStudentSession(uid);
  const assessmentRef = publicCollection(PATHS.assessments).doc(assessmentId);
  const keyRef = publicCollection(PATHS.assessmentKeys).doc(assessmentId);
  const submissionRef = publicCollection(PATHS.assessmentSubmissions)
    .doc(createAssessmentSubmissionId(assessmentId, session.studentId));
  let responseData;

  await database().runTransaction(async (transaction) => {
    const [assessmentSnapshot, keySnapshot, submissionSnapshot] = await Promise.all([
      transaction.get(assessmentRef),
      transaction.get(keyRef),
      transaction.get(submissionRef),
    ]);
    if (!assessmentSnapshot.exists || !keySnapshot.exists) {
      throw new ApiError(404, 'api/not-found', '형성평가 또는 정답표를 찾을 수 없습니다.');
    }
    if (!submissionSnapshot.exists || submissionSnapshot.data().status !== 'in_progress') {
      throw new ApiError(409, 'api/failed-precondition', '형성평가 참여를 다시 시작한 뒤 제출하세요.');
    }

    const assessment = assessmentSnapshot.data();
    assertAssessmentAvailable(assessment, session.classId);
    const questions = Array.isArray(assessment.questions) ? assessment.questions : [];
    const answers = sanitizeSubmittedAnswers(body.answers, questions);
    const key = Array.isArray(keySnapshot.data().answers) ? keySnapshot.data().answers : [];
    const result = calculateAssessmentResult(questions, key, answers);
    const previous = submissionSnapshot.data();
    const attemptCount = Math.max(0, Number(previous.attemptCount || 0)) + 1;
    const bestScore = Math.max(Math.max(0, Number(previous.bestScore || 0)), result.score);

    transaction.update(submissionRef, {
      status: 'completed',
      attemptCount,
      latestScore: result.score,
      bestScore,
      correctCount: result.correctCount,
      totalQuestions: result.totalQuestions,
      latestAnswers: answers,
      submittedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    responseData = { ...result, attemptCount, bestScore };
  });

  return responseData;
}

async function listTeacherAssessmentQuestions(uid) {
  requireTeacher(uid);
  const snapshot = await publicCollection(PATHS.assessmentQuestions)
    .orderBy('createdAt', 'desc')
    .limit(500)
    .get();
  return {
    questions: snapshot.docs.map((item) => safeAssessmentQuestion(item.id, item.data())),
  };
}

async function createTeacherAssessmentQuestions(uid, body) {
  requireTeacher(uid);
  const source = Array.isArray(body.questions) ? body.questions : [];
  if (source.length === 0 || source.length > ASSESSMENT_MAX_QUESTIONS) {
    throw new ApiError(400, 'api/invalid-argument', `한 번에 1개 이상 ${ASSESSMENT_MAX_QUESTIONS}개 이하의 문항을 등록하세요.`);
  }

  const collectionRef = publicCollection(PATHS.assessmentQuestions);
  const refs = source.map(() => collectionRef.doc());
  const questions = sanitizeAssessmentQuestions(source.map((question, index) => ({
    ...question,
    id: refs[index].id,
  })));
  const batch = database().batch();
  questions.forEach((question, index) => {
    batch.set(refs[index], {
      text: question.text,
      options: question.options,
      answer: question.answer,
      active: true,
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
  await batch.commit();
  return { questionIds: refs.map((ref) => ref.id) };
}

async function updateTeacherAssessmentQuestion(uid, body) {
  requireTeacher(uid);
  const source = body.question || {};
  const questionId = requireString(source.id, 'questionId', 100);
  const [question] = sanitizeAssessmentQuestions([{ ...source, id: questionId }]);
  await publicCollection(PATHS.assessmentQuestions).doc(questionId).update({
    text: question.text,
    options: question.options,
    answer: question.answer,
    updatedBy: uid,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { questionId };
}

async function deleteTeacherAssessmentQuestion(uid, body) {
  requireTeacher(uid);
  const questionId = requireString(body.questionId, 'questionId', 100);
  await publicCollection(PATHS.assessmentQuestions).doc(questionId).delete();
  return { questionId };
}

async function deleteTeacherAssessmentQuestions(uid, body) {
  requireTeacher(uid);
  const source = Array.isArray(body.questionIds) ? body.questionIds : [];
  const questionIds = [...new Set(
    source.map((questionId) => requireString(questionId, 'questionId', 100)),
  )];
  if (questionIds.length === 0 || questionIds.length > 500) {
    throw new ApiError(400, 'api/invalid-argument', '한 번에 1개 이상 500개 이하의 문항을 삭제하세요.');
  }

  const batch = database().batch();
  questionIds.forEach((questionId) => {
    batch.delete(publicCollection(PATHS.assessmentQuestions).doc(questionId));
  });
  await batch.commit();
  return { deletedCount: questionIds.length };
}

async function listTeacherAssessments(uid) {
  requireTeacher(uid);
  const snapshot = await publicCollection(PATHS.assessments)
    .orderBy('createdAt', 'desc')
    .limit(50)
    .get();
  return {
    assessments: snapshot.docs.map((item) => safeAssessment(item.id, item.data(), false)),
  };
}

async function getTeacherAssessment(uid, body) {
  requireTeacher(uid);
  const assessmentId = requireString(body.assessmentId, 'assessmentId', 100);
  const [assessmentSnapshot, keySnapshot] = await Promise.all([
    publicCollection(PATHS.assessments).doc(assessmentId).get(),
    publicCollection(PATHS.assessmentKeys).doc(assessmentId).get(),
  ]);
  if (!assessmentSnapshot.exists) throw new ApiError(404, 'api/not-found', '형성평가를 찾을 수 없습니다.');
  const assessment = safeAssessment(assessmentId, assessmentSnapshot.data(), true);
  const answerMap = new Map(
    (keySnapshot.exists && Array.isArray(keySnapshot.data().answers) ? keySnapshot.data().answers : [])
      .map((item) => [String(item.id || ''), Number(item.answer)]),
  );
  return {
    assessment: {
      ...assessment,
      questions: assessment.questions.map((question) => ({
        ...question,
        answer: answerMap.has(question.id) ? answerMap.get(question.id) : 0,
      })),
    },
  };
}

async function saveTeacherAssessment(uid, body) {
  requireTeacher(uid);
  const source = body.assessment || {};
  const title = requireString(source.title, '평가 제목', 100);
  const description = String(source.description || '').trim().slice(0, 500);
  const status = requireAssessmentStatus(source.status);
  const targetClassIds = [...new Set(
    (Array.isArray(source.targetClassIds) ? source.targetClassIds : [])
      .map((classId) => requireString(classId, '대상 학급', 100)),
  )];
  if (targetClassIds.length === 0) {
    throw new ApiError(400, 'api/invalid-argument', '대상 학급을 한 개 이상 선택하세요.');
  }
  const questions = sanitizeAssessmentQuestions(source.questions);
  const assessmentId = source.id
    ? requireString(source.id, 'assessmentId', 100)
    : publicCollection(PATHS.assessments).doc().id;
  const assessmentRef = publicCollection(PATHS.assessments).doc(assessmentId);
  const keyRef = publicCollection(PATHS.assessmentKeys).doc(assessmentId);
  const existingSnapshot = await assessmentRef.get();
  const batch = database().batch();
  const timestampFields = existingSnapshot.exists
    ? { updatedAt: FieldValue.serverTimestamp() }
    : { createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() };

  batch.set(assessmentRef, {
    title,
    description,
    status,
    targetClassIds,
    questionIds: questions.map(({ id }) => id),
    questionCount: questions.length,
    questions: questions.map(({ id, text, options }) => ({ id, text, options })),
    createdBy: uid,
    ...timestampFields,
  }, { merge: true });
  batch.set(keyRef, {
    assessmentId,
    answers: questions.map(({ id, answer }) => ({ id, answer })),
    updatedBy: uid,
    ...timestampFields,
  }, { merge: true });
  await batch.commit();
  return { assessmentId };
}

async function updateTeacherAssessmentStatus(uid, body) {
  requireTeacher(uid);
  const assessmentId = requireString(body.assessmentId, 'assessmentId', 100);
  const status = requireAssessmentStatus(body.status);
  await publicCollection(PATHS.assessments).doc(assessmentId).update({
    status,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { assessmentId, status };
}

async function deleteTeacherAssessment(uid, body) {
  requireTeacher(uid);
  const assessmentId = requireString(body.assessmentId, 'assessmentId', 100);
  const batch = database().batch();
  batch.delete(publicCollection(PATHS.assessments).doc(assessmentId));
  batch.delete(publicCollection(PATHS.assessmentKeys).doc(assessmentId));
  await batch.commit();
  return { assessmentId };
}

function safeAssessmentSubmission(data = {}) {
  return {
    status: data.status || '',
    attemptCount: Math.max(0, Number(data.attemptCount || 0)),
    latestScore: Math.max(0, Number(data.latestScore || 0)),
    bestScore: Math.max(0, Number(data.bestScore || 0)),
    correctCount: Math.max(0, Number(data.correctCount || 0)),
    totalQuestions: Math.max(0, Number(data.totalQuestions || 0)),
    startedAt: toMillis(data.startedAt),
    submittedAt: toMillis(data.submittedAt),
  };
}

async function getTeacherAssessmentStatus(uid, body) {
  requireTeacher(uid);
  const assessmentId = requireString(body.assessmentId, 'assessmentId', 100);
  const classId = requireString(body.classId, 'classId', 100);
  const [studentsSnapshot, submissionsSnapshot] = await Promise.all([
    publicCollection(PATHS.classStudents).where('classId', '==', classId).get(),
    publicCollection(PATHS.assessmentSubmissions)
      .where('assessmentId', '==', assessmentId)
      .where('classId', '==', classId)
      .get(),
  ]);
  const submissionMap = new Map(
    submissionsSnapshot.docs.map((item) => [item.data().studentId, safeAssessmentSubmission(item.data())]),
  );
  const rows = studentsSnapshot.docs
    .filter((item) => item.data().active !== false)
    .map((item) => ({
      studentId: item.id,
      name: item.data().name || '',
      submission: submissionMap.get(item.id) || null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  return { rows };
}

async function resetTeacherAssessmentSubmission(uid, body) {
  requireTeacher(uid);
  const assessmentId = requireString(body.assessmentId, 'assessmentId', 100);
  const studentId = requireString(body.studentId, 'studentId', 100);
  await publicCollection(PATHS.assessmentSubmissions)
    .doc(createAssessmentSubmissionId(assessmentId, studentId))
    .delete();
  return { assessmentId, studentId };
}

async function allowGameReentry(uid, body) {
  requireTeacher(uid);
  const scoreId = requireString(body.scoreId, 'scoreId', 250);
  const scoreRef = publicCollection(PATHS.scores).doc(scoreId);
  await database().runTransaction(async transaction => {
    const snapshot = await transaction.get(scoreRef);
    if (!snapshot.exists) throw new ApiError(404, 'api/not-found', '학생 기록을 찾을 수 없습니다.');
    const data = snapshot.data();
    const roomSnapshot = await transaction.get(publicCollection(PATHS.rooms).doc(data.roomId));
    const room = roomSnapshot.data();
    if (!room || room.status !== 'playing' || toMillis(room.expiresAt) <= Date.now()) {
      throw new ApiError(400, 'api/failed-precondition', '진행 중인 경기에서만 재입장을 허용할 수 있습니다.');
    }
    if (!data.screenExitDetected) return;
    transaction.update(scoreRef, {
      screenExitDetected: false,
      screenExitReason: '',
      screenExitRevision: Number(data.screenExitRevision || 0) + 1,
      screenExitResetAt: FieldValue.serverTimestamp(),
      screenExitResetBy: uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
  return { allowed: true };
}

async function reportGameScreenExit(uid, body) {
  const scoreId = requireString(body.scoreId, 'scoreId', 250);
  const reason = ['focus', 'hidden', 'fullscreen'].includes(body.reason) ? body.reason : 'focus';
  const scoreRef = publicCollection(PATHS.scores).doc(scoreId);
  await database().runTransaction(async transaction => {
    const snapshot = await transaction.get(scoreRef);
    if (!snapshot.exists || snapshot.data().userId !== uid) {
      throw new ApiError(403, 'api/permission-denied', '본인의 경기만 중단할 수 있습니다.');
    }
    // Ignore delayed reports from the attempt a teacher has already unlocked.
    const score = snapshot.data();
    const roomSnapshot = await transaction.get(publicCollection(PATHS.rooms).doc(score.roomId));
    const room = roomSnapshot.data();
    if (room?.focusGuardEnabled === false) return;
    if (Number(body.revision || 0) !== Number(score.screenExitRevision || 0)) return;
    if (score.screenExitDetected) return;
    const endsAt = getClassScoreboardEnd(room);
    const summary = endsAt && Date.now() >= endsAt + CLASS_SCOREBOARD_SETTLE_MS
      ? await transaction.get(publicCollection(PATHS.classScoreboards).doc(score.roomId))
      : null;
    transaction.update(scoreRef, {
      screenExitDetected: true,
      screenExitReason: reason,
      screenExitAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    updateFinishedClassScoreboard(transaction, summary, scoreId, { ...score, screenExitDetected: true });
  });
  return { stopped: true };
}

async function submitSubwayRun(uid, body) {
  const scoreId = requireString(body.scoreId, 'scoreId', 250);
  const scoreRef = publicCollection(PATHS.scores).doc(scoreId);
  let result;
  await database().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(scoreRef);
    if (!snapshot.exists || snapshot.data().userId !== uid) {
      throw new ApiError(403, 'api/permission-denied', '본인의 경기 기록만 제출할 수 있습니다.');
    }
    const data = snapshot.data();
    if (data.screenExitDetected) throw new ApiError(403, 'api/permission-denied', '화면 이탈로 중단된 경기입니다.');
    const roomSnapshot = await transaction.get(publicCollection(PATHS.rooms).doc(data.roomId));
    const room = roomSnapshot.data();
    if (!room || room.mode !== 'subway' || room.status !== 'playing') {
      throw new ApiError(400, 'api/failed-precondition', '진행 중인 암기 경기가 아닙니다.');
    }
    if (['completed', 'timeout'].includes(data.subwayStatus)) {
      result = safeScore(snapshot.id, data);
      return;
    }
    if (isElementRoom(room) && !isValidElementConfig(room.subway)) throw new ApiError(400, 'api/invalid-argument', '원소 범위 설정을 확인해주세요.');
    const route = memoryAnswers(room);
    let answers = body.answers;
    if (!route.length || !validSubwayAnswers(route, answers, room.subway?.practice)) {
      throw new ApiError(400, 'api/invalid-argument', '노선 입력 순서가 올바르지 않습니다.');
    }
    if (room.subway?.practice === 'recall') answers = [...new Set([...(data.subwayAnswers || []).filter((name) => route.includes(name)), ...answers])];
    const now = Date.now();
    const start = memoryStart(room);
    if (now < start) throw new ApiError(400, 'api/failed-precondition', '아직 출발 전입니다.');
    // The server receipt time is authoritative; client clocks cannot shorten a run.
    const expired = now > subwayMillis(room.expiresAt);
    const completed = !expired && answers.length === route.length;
    const hints = { ...(data.subwayHints || {}) };
    if (room.subway?.practice === 'memory') {
      for (const [index, level] of Object.entries(body.hints || {})) {
        if (!/^\d+$/.test(index) || Number(index) >= route.length || ![1, 2].includes(level)) {
          throw new ApiError(400, 'api/invalid-argument', '힌트 기록이 올바르지 않습니다.');
        }
        hints[index] = Math.max(hints[index] || 0, level);
      }
    }
    const penalty = subwayHintPenalty(hints);
    const updates = {
      gameType: 'subway',
      memorySubject: isElementRoom(room) ? 'elements' : 'subway',
      ...(isElementRoom(room) ? { elementFromNumber: Number(room.subway.fromNumber), elementToNumber: Number(room.subway.toNumber) } : {}),
      subwayPractice: room.subway?.practice || 'copy',
      subwayLine: String(room.subway?.line || '4'),
      subwayRouteCount: route.length,
      ...(room.subway?.practice === 'recall' ? { subwayAnswers: answers } : {}),
      subwayHints: hints,
      subwayPenaltyMs: penalty,
      subwayProgress: Math.max(Number(data.subwayProgress || 0), answers.length),
      subwayStatus: completed ? 'completed' : expired ? 'timeout' : 'running',
      ...(completed ? { subwayElapsedMs: Math.floor((now - start) / 10) * 10 + penalty, subwayFinishedAt: FieldValue.serverTimestamp() } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    };
    // Element results that arrive after the archive is available update the same document.
    const summary = room.entryType === 'class' && isElementRoom(room) && now >= subwayMillis(room.expiresAt) + CLASS_SCOREBOARD_SETTLE_MS
      ? await transaction.get(publicCollection(PATHS.classScoreboards).doc(data.roomId))
      : null;
    const updated = { ...data, ...updates, updatedAt: Timestamp.now() };
    transaction.update(scoreRef, updates);
    if (summary?.exists) updateFinishedClassScoreboard(transaction, summary, scoreId, updated);
    result = safeScore(snapshot.id, updated);
  });
  return { score: result };
}

const actions = {
  ...createShopSeason2Actions({ database, publicCollection, PATHS, requireTeacher, requireSession, requireString, safeProfile, ApiError, FieldValue, Timestamp }),
  allowGameReentry,
  reportGameScreenExit,
  submitSubwayRun,
  getStudentSession,
  getStudentHome,
  initializeHomeAnnouncements,
  updateSchoolAnnouncement,
  createTypeforgeEntry,
  getTypeforgeProfileGear,
  verifyTypeforgePracticeGear,
  logoutStudentSession,
  verifyStudentLoginPin,
  setInitialStudentLoginPin,
  verifyStudentPin,
  setInitialStudentPin,
  joinClassGame,
  useTypeforgeRoomBenefit,
  joinGuestGame,
  buyStudentShopItem,
  equipStudentCosmetic,
  finalizeStudentReward,
  getFinishedClassScoreboard,
  getStudentClassRanking,
  finalizeFinishedClassRankRewards,
  removeClassRoomScoreboard,
  recordPracticeCompletion,
  syncPublicClassRoster,
  createDuelChallenge,
  rejectDuelChallenge,
  acceptDuelChallenge,
  getActiveDuel,
  getDuelHistory,
  getTeacherDuelHistory,
  activateDuelBooster,
  finalizeDuel,
  finalizeExpiredDuel,
  cancelAllActiveDuels,
  listActiveAssessments,
  startAssessment,
  submitAssessment,
  listTeacherAssessmentQuestions,
  createTeacherAssessmentQuestions,
  updateTeacherAssessmentQuestion,
  deleteTeacherAssessmentQuestion,
  deleteTeacherAssessmentQuestions,
  listTeacherAssessments,
  getTeacherAssessment,
  saveTeacherAssessment,
  updateTeacherAssessmentStatus,
  deleteTeacherAssessment,
  getTeacherAssessmentStatus,
  resetTeacherAssessmentSubmission,
};

export default async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return response.status(405).json({ error: { code: 'api/method-not-allowed', message: 'POST 요청만 허용됩니다.' } });
  }

  try {
    const decodedToken = await authenticate(request);
    const body = typeof request.body === 'string' ? JSON.parse(request.body) : request.body || {};
    const action = requireString(body.action, 'action', 50);
    const actionHandler = actions[action];
    if (!actionHandler) throw new ApiError(404, 'api/not-found', '지원하지 않는 보안 작업입니다.');
    if (['createTypeforgeEntry', 'getStudentHome', 'getTypeforgeProfileGear', 'verifyTypeforgePracticeGear', 'getFinishedClassScoreboard', 'getStudentClassRanking'].includes(action)) response.setHeader('Cache-Control', 'no-store');
    const data = action === 'createTypeforgeEntry'
      ? await actionHandler(decodedToken, body)
      : await actionHandler(decodedToken.uid, body);
    return response.status(200).json({ data });
  } catch (error) {
    console.error(error);
    const status = error instanceof ApiError ? error.status : 500;
    const code = error instanceof ApiError ? error.code : 'api/internal';
    const message = error instanceof ApiError ? error.message : '서버 처리 중 오류가 발생했습니다.';
    return response.status(status).json({ error: { code, message } });
  }
}
