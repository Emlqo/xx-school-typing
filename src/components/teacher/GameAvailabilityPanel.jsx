import { useState } from 'react';
import { GAME_LINKS } from '../../constants/gameLinks.js';

export default function GameAvailabilityPanel({ closedGames, loadError, onChange }) {
  const [savingGame, setSavingGame] = useState('');
  const [saveError, setSaveError] = useState('');

  async function changeGame(id, closed) {
    setSavingGame(id);
    setSaveError('');
    try {
      await onChange(id, closed);
    } catch {
      setSaveError('게임 입장 설정을 저장하지 못했어요. 다시 시도해 주세요.');
    } finally {
      setSavingGame('');
    }
  }

  return (
    <section className="glass-box rounded-3xl p-4 sm:p-6" aria-labelledby="game-availability-heading">
      <h2 id="game-availability-heading" className="text-xl font-black text-slate-800">게임 입장</h2>
      <p className="mt-1 text-sm font-medium text-slate-600">학생 홈에서 열 수 있는 게임을 선택하세요.</p>
      {closedGames === null && (
        <p className="mt-4 text-sm font-semibold text-slate-600" role={loadError ? 'alert' : 'status'}>
          {loadError ? '게임 입장 설정을 불러오지 못했어요.' : '게임 입장 설정을 확인하고 있어요.'}
        </p>
      )}
      {saveError && <p className="mt-4 text-sm font-semibold text-rose-800" role="alert">{saveError}</p>}
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {GAME_LINKS.map(({ id, label, icon }) => {
          const closed = closedGames?.[id] === true;
          const action = closed ? '열기' : '닫기';
          return (
            <li key={id} className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-sky-50 text-sky-800" aria-hidden="true">{icon}</span>
              <div className="min-w-0 flex-1">
                <h3 className="break-words font-bold leading-tight text-slate-800">{label}</h3>
                <p className={'mt-1 text-xs font-bold ' + (closed ? 'text-slate-600' : 'text-teal-800')}>
                  {closedGames === null ? '확인 중' : closed ? '닫힘' : '열림'}
                </p>
              </div>
              <button type="button"
                className={'min-h-10 shrink-0 rounded-lg border px-3 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-50 ' + (closed
                  ? 'border-teal-700 bg-teal-700 text-white hover:bg-teal-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100')}
                aria-label={label + ' ' + action} disabled={closedGames === null || Boolean(savingGame)}
                onClick={() => changeGame(id, !closed)}>
                {savingGame === id ? '저장 중…' : action}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
