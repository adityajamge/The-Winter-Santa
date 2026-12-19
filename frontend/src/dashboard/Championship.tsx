import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Gift, Trophy, Users, CalendarDays, Snowflake, Gamepad2 } from 'lucide-react';
import { Button } from '../components/Button';
import {
  championshipGameNames,
  type ChampionshipGame,
  type ChampionshipRoomView,
  type ChampionshipView,
  type RoomMode,
} from '../../../backend/src/championship-contract';
import {
  createChampionshipRoom,
  loadChampionship,
  loadChampionshipRoom,
  subscribeLocalChampionship,
  updateChampionship,
  updateChampionshipRoom,
} from './events-api';
import type { Exchange } from './model';
import './championship.css';

const displayStatus = (value: string) =>
  value
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/^./, (character) => character.toUpperCase());
function dateInput(iso?: string) {
  if (!iso) return '';
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function Championship({
  event,
  signedIn,
  onChange,
}: {
  event: Exchange;
  signedIn: boolean;
  onChange: () => void;
}) {
  const [champ, setChamp] = useState<ChampionshipView | null>();
  const [room, setRoom] = useState<ChampionshipRoomView>();
  const [roomId, setRoomId] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [clock, setClock] = useState(Date.now());
  const pending = useRef(false);
  const offset = useRef(0);
  const selected = useRef(roomId);
  selected.current = roomId;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  function acceptRoom(next: ChampionshipRoomView) {
    if (selected.current !== next.id) return;
    offset.current = next.serverTime - Date.now();
    setRoom((current) => (!current || current.id !== next.id || next.revision >= current.revision ? next : current));
  }
  function acceptChamp(latest: ChampionshipView | null) {
    setChamp((current) => (current && latest && current.revision > latest.revision ? current : latest));
  }
  async function refresh(signal?: AbortSignal) {
    const latest = await loadChampionship(event.id, signal);
    if (signal?.aborted) return;
    acceptChamp(latest);
    const id = selected.current;
    if (id) {
      try {
        const next = await loadChampionshipRoom(event.id, id, signal);
        if (!signal?.aborted) acceptRoom(next);
      } catch (failure) {
        if (!signal?.aborted) {
          setRoom(undefined);
          setRoomId(undefined);
          throw failure;
        }
      }
    }
  }
  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    let polling = false;
    async function poll() {
      if (polling || controller.signal.aborted || document.visibilityState !== 'visible') return;
      polling = true;
      try {
        await refresh(controller.signal);
      } catch (failure) {
        if (!controller.signal.aborted) {
          setError(failure instanceof Error ? failure.message : 'Could not load the championship.');
          setChamp((current) => current ?? null);
        }
      } finally {
        polling = false;
      }
    }
    void poll();
    const interval = window.setInterval(poll, 3000);
    const timer = window.setInterval(() => setClock(Date.now()), 250);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.clearInterval(timer);
    };
  }, [event.id, signedIn]);

  useEffect(() => {
    if (!champ?.localRealtime || !signedIn) return;
    const controller = new AbortController();
    let retry: number | undefined;
    function connect() {
      if (controller.signal.aborted) return;
      void subscribeLocalChampionship(event.id, controller.signal, () => {
        void refresh(controller.signal).catch(() => undefined);
      })
        .catch(() => undefined)
        .finally(() => {
          if (!controller.signal.aborted) retry = window.setTimeout(connect, 2000);
        });
    }
    connect();
    return () => {
      controller.abort();
      window.clearTimeout(retry);
    };
  }, [event.id, champ?.localRealtime, signedIn]);

  async function perform(name: string, operation: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(name);
    setError('');
    try {
      await operation();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not finish the action.');
      await refresh().catch(() => undefined);
    } finally {
      pending.current = false;
      setBusy('');
    }
  }
  async function change(action: string, details: object = {}) {
    await perform(action, async () => {
      acceptChamp(await updateChampionship(event.id, { action, revision: champ?.revision, ...details }));
      onChangeRef.current();
    });
  }
  async function openRoom(id: string) {
    await perform('open-room', async () => {
      selected.current = id;
      setRoomId(id);
      setRoom(undefined);
      acceptRoom(await loadChampionshipRoom(event.id, id));
    });
  }
  async function createRoom(game: ChampionshipGame, mode: RoomMode) {
    await perform('create-room', async () => {
      const created = await createChampionshipRoom(event.id, {
        game,
        mode,
        revision: champ?.revision,
        requestId: crypto.randomUUID(),
      });
      selected.current = created.id;
      setRoomId(created.id);
      acceptRoom(created);
      acceptChamp(await loadChampionship(event.id));
    });
  }
  async function roomAction(action: string, details: object = {}) {
    if (!room) return;
    await perform(action, async () => {
      acceptRoom(await updateChampionshipRoom(event.id, room.id, { action, revision: room.revision, ...details }));
      acceptChamp(await loadChampionship(event.id));
      onChangeRef.current();
    });
  }
  function configure(submission: FormEvent<HTMLFormElement>) {
    submission.preventDefault();
    const fields = new FormData(submission.currentTarget);
    const schedule = Object.fromEntries(
      champ!.games.map(({ game }) => {
        const value = String(fields.get(game) ?? '');
        return [game, value ? new Date(value).toISOString() : ''];
      }),
    );
    void change('configure', {
      rules: fields.get('rules'),
      prize: { name: fields.get('prize'), description: fields.get('description') },
      schedule,
    });
  }
  const actionButton = (action: string, text: string, disabled = false) => (
    <Button
      className="button button-secondary button-small"
      disabled={Boolean(busy) || disabled}
      loading={busy === action}
      onClick={() => void change(action)}
    >
      {text}
    </Button>
  );
  const roomButton = (action: string, text: string, disabled = false, details: object = {}) => (
    <Button
      className="button button-secondary button-small"
      disabled={Boolean(busy) || disabled}
      loading={busy === action}
      onClick={() => void roomAction(action, details)}
    >
      {text}
    </Button>
  );
  const active = champ?.players.filter((player) => !player.withdrawn) ?? [];
  const remaining = room?.round ? Math.max(0, Math.ceil((room.round.endsAt - (clock + offset.current)) / 1000)) : 0;
  if (!signedIn)
    return (
      <section className="panel-section">
        <h3>Christmas Championship</h3>
        <p>Sign in to participate.</p>
      </section>
    );
  if (champ === undefined)
    return (
      <section className="panel-section" aria-busy="true">
        <h3>Christmas Championship</h3>
        <p>Loading championship…</p>
      </section>
    );
  if (!champ)
    return (
      <section className="panel-section championship-intro">
        <Trophy size={38} />
        <h3>Christmas Championship</h3>
        <p>Five games, one champion and a festive grand prize. Participation is optional and free.</p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {event.isOrganizer && ['scheduled', 'active'].includes(event.status) && (
          <Button
            className="button button-primary"
            loading={busy === 'create'}
            disabled={Boolean(busy)}
            onClick={() => void change('create')}
          >
            Create Championship
          </Button>
        )}
        {!event.isOrganizer && <p>The organizer has not created a championship yet.</p>}
      </section>
    );

  return (
    <div className="championship-workspace">
      <section className="panel-section championship-header">
        <div>
          <span className="championship-kicker">
            <Trophy size={19} /> Christmas Championship
          </span>
          <h3>{displayStatus(champ.status)}</h3>
          <p>
            {active.length} / 12 competitive players · {champ.rosterLocked ? 'Roster locked' : 'Roster unlocked'} · Free
            entry
          </p>
        </div>
        <div className="championship-actions">
          {champ.status === 'REGISTRATION_OPEN' && !champ.enrolled && actionButton('enroll', 'Enroll')}
          {champ.enrolled && champ.canEdit && (
            <Button
              className="button button-secondary button-small"
              loading={busy === 'withdraw'}
              disabled={Boolean(busy)}
              onClick={() => {
                if (window.confirm('Withdraw from the championship and give up prize eligibility?'))
                  void change('withdraw');
              }}
            >
              Withdraw
            </Button>
          )}
          {champ.localRealtime && <small>Local live-test environment</small>}
        </div>
      </section>
      {error && (
        <p className="form-error" role="alert">
          {error}{' '}
          <Button
            className="text-button"
            onClick={() => {
              setError('');
              void refresh().catch((failure) => setError(String(failure)));
            }}
          >
            Retry
          </Button>
        </p>
      )}
      <div className="championship-columns">
        <section className="panel-section">
          <h3>
            <Users size={21} /> Enrolled participants
          </h3>
          {!active.length && <p>No enrolled players yet.</p>}
          <ul className="panel-list">
            {champ.players.map((player) => (
              <li key={player.id} className="championship-person">
                <span>
                  {player.name}
                  {player.id === champ.userId && ' (You)'}
                </span>
                <small>{player.withdrawn ? 'Withdrawn' : 'Enrolled'}</small>
              </li>
            ))}
          </ul>
          <p className="field-hint">
            At least three players are required. The roster locks when the first official game starts.
          </p>
        </section>
        <section className="panel-section">
          <h3>
            <Gift size={21} /> Grand prize
          </h3>
          {champ.prize ? (
            <>
              <strong>{champ.prize.name}</strong>
              <p>{champ.prize.description}</p>
            </>
          ) : (
            <p>A physical grand prize has yet to be configured.</p>
          )}
          {champ.champion && (
            <p className="champ-winner">
              Champion: {champ.players.find((player) => player.id === champ.champion)?.name ?? 'Champion'}
            </p>
          )}
          <p className="field-hint">One gift for the eventual champion. No participation fee.</p>
        </section>
      </div>
      <section className="panel-section">
        <h3>
          <Gamepad2 size={21} /> Championship games
        </h3>
        <p className="field-hint">
          Each official game can award up to 100 points. Individual game rules are coming in later phases.
        </p>
        <div className="championship-games">
          {champ.games.map((game) => (
            <article className="champ-game" key={game.game}>
              <Snowflake size={22} />
              <h4>{championshipGameNames[game.game]}</h4>
              <span className="champ-game-badge">
                {game.completed ? 'Scored' : game.availability === 'available' ? 'Available' : 'Upcoming game'}
              </span>
              <p>
                <CalendarDays size={15} />{' '}
                {game.scheduledAt ? new Date(game.scheduledAt).toLocaleString() : 'To be scheduled'}
              </p>
              {game.availability === 'demo' && <small>Local engine test only</small>}
              <div className="championship-actions">
                {(['official', 'practice'] as const).map((mode) => {
                  const id = mode === 'official' ? game.officialRoom : game.practiceRoom;
                  return id ? (
                    <Button
                      key={mode}
                      className="button button-secondary button-small"
                      disabled={Boolean(busy) || (!champ.isOrganizer && !champ.enrolled)}
                      onClick={() => void openRoom(id)}
                    >
                      {mode === 'official' ? 'Official lobby' : 'Practice lobby'}
                    </Button>
                  ) : champ.isOrganizer && champ.canEdit && champ.status !== 'DRAFT' ? (
                    <Button
                      key={mode}
                      className="button button-secondary button-small"
                      disabled={Boolean(busy)}
                      onClick={() => void createRoom(game.game, mode)}
                    >
                      Create {mode} lobby
                    </Button>
                  ) : null;
                })}
              </div>
            </article>
          ))}
        </div>
      </section>
      {roomId && (
        <section className="panel-section championship-room">
          <header>
            <h3>
              <Users size={22} /> {room ? `${championshipGameNames[room.game]} · ${room.mode} lobby` : 'Loading lobby…'}
            </h3>
            <Button
              className="text-button"
              onClick={() => {
                selected.current = undefined;
                setRoomId(undefined);
                setRoom(undefined);
              }}
            >
              Close lobby
            </Button>
          </header>
          {room && (
            <>
              <p>
                {displayStatus(room.status)} ·{' '}
                {room.players.filter((player) => player.ready && !player.withdrawn).length} ready
              </p>
              <ul className="panel-list">
                {room.players.map((player) => (
                  <li key={player.id} className="championship-person">
                    <span>
                      {player.name}
                      {player.id === champ.userId && ' (You)'}
                    </span>
                    <small>{player.withdrawn ? 'Withdrawn' : player.ready ? 'Ready' : 'Pending'}</small>
                  </li>
                ))}
              </ul>
              <div className="championship-actions">
                {room.status === 'LOBBY' && champ.enrolled && !room.isJoined && roomButton('join', 'Join lobby')}
                {room.status === 'LOBBY' && room.isJoined && (
                  <>
                    {roomButton(
                      'ready',
                      room.players.find((player) => player.id === champ.userId)?.ready ? 'Undo ready' : 'Mark ready',
                      false,
                      { ready: !room.players.find((player) => player.id === champ.userId)?.ready },
                    )}
                    {roomButton('leave', 'Leave lobby')}
                  </>
                )}
                {room.canManage &&
                  room.status === 'LOBBY' &&
                  room.availability === 'demo' &&
                  roomButton('start', 'Start local engine test')}
                {room.status === 'ROUND_ACTIVE' && room.round && (
                  <>
                    <span role="timer">
                      Round {room.round.version} · {remaining}s
                    </span>
                    {room.isJoined &&
                      room.availability === 'demo' &&
                      roomButton(
                        'submit',
                        room.round.submitted ? 'Test action accepted' : 'Submit test action',
                        room.round.submitted || remaining === 0,
                        { roundVersion: room.roundVersion, requestId: crypto.randomUUID(), input: 'confirm' },
                      )}
                    {remaining === 0 && roomButton('advance', 'Finalize round')}
                  </>
                )}
                {room.canManage && room.status === 'BETWEEN_ROUNDS' && roomButton('next-round', 'Start next round')}
                {room.canManage && room.mode === 'practice' && !['COMPLETED', 'CANCELLED'].includes(room.status) && (
                  <Button
                    className="button button-secondary button-small"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      if (window.confirm('Cancel this practice room?')) void roomAction('cancel');
                    }}
                  >
                    Cancel practice
                  </Button>
                )}
                {room.canManage && room.mode === 'practice' && ['COMPLETED', 'CANCELLED'].includes(room.status) && (
                  <Button
                    className="button button-secondary button-small"
                    disabled={Boolean(busy)}
                    onClick={() => void createRoom(room.game, 'practice')}
                  >
                    New practice lobby
                  </Button>
                )}
              </div>
              {room.availability === 'upcoming' && (
                <p className="field-hint">
                  Lobby and readiness are available. Gameplay opens when this game is implemented.
                </p>
              )}
              {room.availability === 'demo' && (
                <p className="field-hint">
                  This neutral local test exercises shared rounds and scoring. The individual game is upcoming.
                </p>
              )}
              {room.scores && (
                <ul className="panel-list">
                  {Object.entries(room.scores).map(([id, score]) => (
                    <li key={id} className="championship-person">
                      <span>{room.players.find((player) => player.id === id)?.name}</span>
                      <strong>{score} / 100</strong>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      )}
      <section className="panel-section">
        <h3>
          <Trophy size={21} /> Leaderboard
        </h3>
        <div className="championship-table">
          <table>
            <thead>
              <tr>
                <th>Player</th>
                {champ.games.map((game) => (
                  <th key={game.game}>{game.game}</th>
                ))}
                <th>Total / 500</th>
              </tr>
            </thead>
            <tbody>
              {champ.leaderboard.map((row) => (
                <tr key={row.id}>
                  <td>
                    {row.name}
                    {!row.eligible && ' (Withdrawn)'}
                  </td>
                  {champ.games.map((game) => (
                    <td key={game.game}>{row.scores[game.game] ?? '—'}</td>
                  ))}
                  <td>
                    <strong>{row.total}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!champ.leaderboard.length && <p>No scores yet.</p>}
      </section>
      <section className="panel-section">
        <h3>Competition rules</h3>
        <p className="champ-rules">{champ.rules}</p>
      </section>
      {champ.isOrganizer && (champ.canEdit || champ.status === 'FINISHED') && (
        <section className="panel-section">
          <h3>Organizer controls</h3>
          {!champ.rosterLocked && champ.canEdit && (
            <form
              className="panel-form"
              key={JSON.stringify([champ.rules, champ.prize, champ.games.map((game) => game.scheduledAt)])}
              onSubmit={configure}
            >
              <label>
                Competition rules
                <textarea name="rules" rows={3} maxLength={1500} required defaultValue={champ.rules} />
              </label>
              <div className="form-grid">
                <label>
                  Physical grand prize
                  <input name="prize" maxLength={100} required defaultValue={champ.prize?.name ?? ''} />
                </label>
                <label>
                  Prize description
                  <input name="description" maxLength={500} defaultValue={champ.prize?.description ?? ''} />
                </label>
              </div>
              <div className="form-grid">
                {champ.games.map((game) => (
                  <label key={game.game}>
                    {championshipGameNames[game.game]}
                    <input type="datetime-local" name={game.game} defaultValue={dateInput(game.scheduledAt)} />
                  </label>
                ))}
              </div>
              <Button
                className="button button-primary button-small"
                type="submit"
                disabled={Boolean(busy)}
                loading={busy === 'configure'}
              >
                Save championship configuration
              </Button>
            </form>
          )}
          <div className="championship-actions">
            {champ.status === 'DRAFT' && actionButton('open', 'Open enrollment', !champ.prize)}
            {champ.status === 'REGISTRATION_OPEN' && actionButton('close', 'Close enrollment', active.length < 3)}
            {champ.status === 'READY' && actionButton('open', 'Reopen enrollment')}
            {champ.status === 'FINISHED' && actionButton('declare', 'Declare champion')}
            {champ.canEdit && (
              <Button
                className="button button-secondary button-small"
                disabled={Boolean(busy)}
                loading={busy === 'cancel'}
                onClick={() => {
                  if (window.confirm('Cancel this championship?')) void change('cancel');
                }}
              >
                Cancel championship
              </Button>
            )}
          </div>
          {champ.simulatedContributions && champ.canEdit && (
            <div className="champ-contributions">
              <h4>Simulated contributions · local demonstration</h4>
              <p>Fictional amounts only. Contributions do not affect participation or winning.</p>
              <form
                className="championship-actions"
                onSubmit={(submission) => {
                  submission.preventDefault();
                  const data = new FormData(submission.currentTarget);
                  void change('simulate-contribution', {
                    requestId: crypto.randomUUID(),
                    contributorId: data.get('contributor'),
                    amount: Number(data.get('amount')),
                  });
                }}
              >
                <label>
                  Demo contributor
                  <select name="contributor" required>
                    <option value="">Choose a player</option>
                    {active.map((player) => (
                      <option key={player.id} value={player.id}>
                        {player.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Demo amount (₹)
                  <input name="amount" type="number" min={1} max={100000} required />
                </label>
                <Button className="button button-secondary button-small" type="submit" disabled={Boolean(busy)}>
                  Record demo pledge
                </Button>
              </form>
              {champ.simulatedContributions.map((item) => (
                <div className="championship-person" key={item.id}>
                  <span>
                    {item.contributorName} · ₹{item.amount} ·{' '}
                    {item.confirmed ? 'Confirmed (simulated)' : 'Pledged (simulated)'}
                  </span>
                  {!item.confirmed && (
                    <Button
                      className="text-button"
                      disabled={Boolean(busy)}
                      onClick={() => void change('confirm-contribution', { requestId: item.id })}
                    >
                      Confirm demo
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
