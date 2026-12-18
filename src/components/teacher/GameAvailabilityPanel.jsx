import { useState } from 'react';
import { GAME_ICON_OPTIONS, GAME_LINKS } from '../../constants/gameLinks.js';

function AddGameLinkForm({ disabled, onAdd }) {
  const [expanded, setExpanded] = useState(false);
  const [label, setLabel] = useState('');
  const [href, setHref] = useState('');
  const [iconKey, setIconKey] = useState('gamepad');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (disabled || saving) return;
    setSaving(true);
    setSaved(false);
    setError('');
    try {
      await onAdd({ label, href, iconKey });
      setLabel('');
      setHref('');
      setIconKey('gamepad');
      setSaved(true);
    } catch (failure) {
      setError(failure.message || '게임을 추가하지 못했어요. 다시 시도해 주세요.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4">
      <button type="button" aria-expanded={expanded} aria-controls="game-link-form" disabled={disabled}
        className="rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-50"
        onClick={() => setExpanded(value => !value)}>
        게임 추가하기
      </button>
      <form id="game-link-form" onSubmit={submit} hidden={!expanded} className="mt-3 rounded-2xl border border-teal-200 bg-white p-4">
        <fieldset disabled={disabled || saving} className="min-w-0 space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <label htmlFor="game-link-name" className="block text-sm font-bold text-slate-700">
              게임 이름
              <input id="game-link-name" type="text" required maxLength={50} value={label} autoComplete="off"
                onChange={event => setLabel(event.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-medium" />
            </label>
            <label htmlFor="game-link-url" className="block text-sm font-bold text-slate-700">
              게임 주소
              <input id="game-link-url" type="url" required maxLength={2048} value={href} placeholder="https://"
                onChange={event => setHref(event.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 font-medium" />
            </label>
          </div>
          <fieldset>
            <legend className="text-sm font-bold text-slate-700">기본 아이콘</legend>
            <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
              {GAME_ICON_OPTIONS.map(option => (
                <label key={option.id} className="relative min-w-0 cursor-pointer">
                  <input type="radio" name="gameIcon" value={option.id} checked={iconKey === option.id}
                    onChange={() => setIconKey(option.id)} className="peer sr-only" />
                  <span className="grid min-h-14 place-items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-teal-50 peer-checked:border-teal-700 peer-checked:bg-teal-100 peer-focus-visible:ring-2 peer-focus-visible:ring-teal-700">
                    <span aria-hidden="true" className="text-lg leading-none">{option.icon}</span>
                    {option.label}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <button type="submit" className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-50">
            {saving ? '추가 중…' : '추가하고 열기'}
          </button>
        </fieldset>
        {saved && <p role="status" className="mt-3 text-sm font-semibold text-teal-800">게임을 추가했어요.</p>}
        {error && <p role="alert" className="mt-3 text-sm font-semibold text-rose-800">{error}</p>}
      </form>
    </div>
  );
}

export default function GameAvailabilityPanel({ closedGames, gameLinks = GAME_LINKS, loadError, onAdd, onChange }) {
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
      <AddGameLinkForm disabled={closedGames === null} onAdd={onAdd} />
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {gameLinks.map(({ id, label, icon }) => {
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
