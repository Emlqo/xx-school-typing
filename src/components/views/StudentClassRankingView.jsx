import { useEffect, useState } from 'react';
import { getStudentClassRanking } from '../../services/studentSecurityApi.js';
import { getCachedStudentDirectory } from '../../services/studentDirectoryCache.js';
import { safeToLocaleNumber } from '../../utils/format.js';

const RANKING_CACHE_AGE_MS = 60 * 1000;
const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short',
});
const modes = { ko: '한글', en: '영어', mixed: '한글·영어 혼합' };

export default function StudentClassRankingView({ cacheKey, className, onBack }) {
  const [status, setStatus] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    getCachedStudentDirectory(cacheKey, getStudentClassRanking, { maxAge: RANKING_CACHE_AGE_MS, persist: true })
      .then(({ ranking }) => {
        if (active) setStatus({ ranking });
      })
      .catch((error) => {
        if (active) setStatus({ error });
      });
    return () => { active = false; };
  }, [attempt, cacheKey]);

  const ranking = status?.ranking;
  const ownResult = ranking?.rows.find((row) => row.isMe);
  const heading = 'text-sm font-bold tracking-wide';
  const number = 'text-right tabular-nums';

  return (
    <div className="min-h-screen bg-[#eaf3f8] px-3 py-5 text-slate-900 sm:px-6 sm:py-9">
      <main className="mx-auto grid max-w-3xl gap-4">
        <button type="button" onClick={onBack} className="w-fit rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-teal-800 hover:bg-teal-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-700">
          ← 학생 홈
        </button>
        <header className="rounded-3xl bg-gradient-to-br from-[#095c56] to-[#173b55] p-6 text-white shadow-md sm:p-8">
          {className && <p className={heading + ' text-teal-100'}>{className}</p>}
          <h1 className="mt-1 text-3xl font-black tracking-tight sm:text-4xl">우리 반 랭킹</h1>
          <p className="mt-3 text-sm font-medium text-teal-50">최근 집계된 학급 타자 경기</p>
          {ranking && (
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-teal-100">
              <time dateTime={new Date(ranking.endsAt).toISOString()}>{dateFormat.format(ranking.endsAt)}</time>
              <span aria-hidden="true">·</span>
              <span>{modes[ranking.mode]}</span>
            </p>
          )}
        </header>

        {!status && <p className="rounded-2xl bg-white p-5 text-slate-700" role="status">랭킹을 불러오고 있어요.</p>}
        {status?.error && (
          <div className="rounded-2xl bg-white p-5">
            <p role="alert" className="font-semibold text-rose-800">{status.error.code === 'api/permission-denied'
              ? '학생 로그인을 확인해 주세요.'
              : '랭킹을 불러오지 못했어요.'}</p>
            <button type="button" className="mt-3 rounded-xl bg-teal-50 px-4 py-2 font-bold text-teal-800 hover:bg-teal-100"
              onClick={() => { setStatus(null); setAttempt((value) => value + 1); }}>다시 불러오기</button>
          </div>
        )}
        {status && !status.error && !ranking && (
          <section className="rounded-2xl bg-white p-5">
            <h2 className="font-bold">아직 집계된 경기가 없어요.</h2>
            <p className="mt-1 text-sm text-slate-600">선생님이 경기 결과를 불러오면 순위가 표시돼요.</p>
          </section>
        )}

        {ranking && (
          <>
            <section aria-label="내 기록" className="flex flex-wrap items-baseline gap-x-4 gap-y-2 rounded-2xl border border-teal-200 bg-teal-50 px-4 py-3 text-teal-900 sm:px-6">
              <h2 className="text-sm font-bold">내 순위</h2>
              {ownResult ? (
                <>
                  <strong className="text-lg font-black tabular-nums">{ownResult.rank}위</strong>
                  <span className="text-sm tabular-nums">{safeToLocaleNumber(ownResult.score)}점 · 분당 {safeToLocaleNumber(ownResult.cpm)}타</span>
                </>
              ) : <p className="text-sm">이번 경기의 순위 기록이 없어요.</p>}
            </section>
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <table className="w-full table-fixed text-sm sm:text-base">
                <caption className="sr-only">학급 타자 경기 순위</caption>
                <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-600 sm:text-sm">
                  <tr>
                    <th scope="col" className="w-[16%] px-2 py-3 text-center sm:w-20">순위</th>
                    <th scope="col" className="px-2 py-3">이름</th>
                    <th scope="col" className={'w-[25%] px-2 py-3 sm:w-32 ' + number}>점수</th>
                    <th scope="col" className={'w-[25%] py-3 pl-2 pr-3 sm:w-32 sm:pr-6 ' + number}>분당 타수</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ranking.rows.map((row) => (
                    <tr key={row.rank} className={row.isMe ? 'bg-teal-50 text-teal-950' : ''}>
                      <td className="px-2 py-2.5 text-center tabular-nums">
                        <span className={row.rank <= 3 ? 'inline-flex min-w-8 items-center justify-center rounded-lg bg-amber-100 px-1.5 py-1 text-xs font-black text-amber-900 sm:text-sm' : 'font-semibold text-slate-600'}>
                          {row.rank}위
                        </span>
                      </td>
                      <th scope="row" className="break-words px-2 py-2.5 text-left font-semibold">
                        {row.name}
                        {row.isMe && <span className="ml-1 inline-block rounded bg-teal-100 px-1.5 py-0.5 text-xs font-bold text-teal-800">나</span>}
                      </th>
                      <td className={'break-words px-2 py-2.5 font-bold ' + number}>{safeToLocaleNumber(row.score)}</td>
                      <td className={'break-words py-2.5 pl-2 pr-3 sm:pr-6 ' + number}>{safeToLocaleNumber(row.cpm)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
