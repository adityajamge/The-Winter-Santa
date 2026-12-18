import { Button } from '../components/Button';
import { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import type { Participant, ParticipantRoster } from '../../../backend/src/exchanges-contract';
import { changeMembership, loadParticipants } from './events-api';
import type { Exchange } from './model';

const joinedDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

export function Participants({ event, onChange, onLeave }: { event: Exchange; onChange: () => void; onLeave: () => void }) {
  const [roster, setRoster] = useState<ParticipantRoster>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyAction, setBusyAction] = useState<{ participantId: string; action: 'remove' | 'leave' | 'approve' }>();
  const busy = Boolean(busyAction);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    loadParticipants(event.id, request.signal).then((current) => {
      if (!request.signal.aborted) { setRoster(current); setLoadError(''); }
    }).catch((failure: unknown) => {
      if (!request.signal.aborted) setLoadError(failure instanceof Error ? failure.message : 'Could not load the participants.');
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [event.id, refresh]);

  function reload() {
    setLoading(true);
    setRefresh((current) => current + 1);
  }

  async function manage(participant: Participant, action: 'remove' | 'leave' | 'approve') {
    if (busy || !participant.version) return;
    if (action === 'leave' && !window.confirm(`Leave ${event.name}? You can rejoin with a valid invitation before the draw.`)) return;
    if (action === 'remove' && !window.confirm(`Remove ${participant.name} from ${event.name}? They will need your approval to rejoin.`)) return;

    setBusyAction({ participantId: participant.id, action });
    setActionError('');
    try {
      await changeMembership(event.id, participant.id, participant.version, action);
      if (action === 'leave') onLeave();
      else onChange();
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : 'Could not update the membership. Try again.');
    } finally {
      reload();
      setBusyAction(undefined);
    }
  }

  const canManage = roster?.canManageMembership && !loading && !loadError;
  const self = roster?.participants.find(({ isYou, role }) => isYou && role === 'participant');
  return (
    <section className="panel-section" aria-label="Participants">
      <h3><Users size={18} /> Participants{roster ? ` (${roster.count})` : ''}</h3>
      {loading && <p role="status">Loading participants…</p>}
      {loadError && <><p className="form-error" role="alert">{loadError}</p><Button type="button" className="text-button" loading={loading} loadingLabel="Retrying participants" onClick={reload}>Try again</Button></>}
      {actionError && <p className="form-error" role="alert">{actionError}</p>}
      {roster && !loadError && (
        <>
          <p>{roster.readyCount} ready · {roster.pendingCount} pending</p>
          <ul className="panel-list gift-list" aria-label="Event roster">
            {roster.participants.map((participant) => (
              <li key={participant.id}>
                <span><strong>{participant.name}{participant.isYou ? ' (you)' : ''}</strong>
                  <small>{participant.role === 'organizer' ? 'Organizer' : 'Participant'} · Joined {joinedDate.format(new Date(participant.joinedAt))} · {participant.ready ? 'Ready' : 'Pending'}</small></span>
                {event.isOrganizer && participant.role === 'participant' && canManage && (
                  <Button type="button" className="text-button" onClick={() => void manage(participant, 'remove')} disabled={busy} loading={busyAction?.participantId === participant.id && busyAction.action === 'remove'} loadingLabel={`Removing ${participant.name}`} aria-label={`Remove ${participant.name}`}>Remove</Button>
                )}
              </li>
            ))}
          </ul>
          {canManage && self && <Button type="button" className="text-button" onClick={() => void manage(self, 'leave')} disabled={busy} loading={busyAction?.action === 'leave'} loadingLabel="Leaving event">Leave Event</Button>}
          {canManage && roster.removed.length > 0 && (
            <div className="panel-section">
              <h3>Removed participants</h3>
              <ul className="panel-list gift-list">
                {roster.removed.map((participant) => (
                  <li key={participant.id}>
                    <strong>{participant.name}</strong>
                    <Button type="button" className="text-button" onClick={() => void manage(participant, 'approve')} disabled={busy} loading={busyAction?.participantId === participant.id && busyAction.action === 'approve'} loadingLabel={`Approving ${participant.name}`} aria-label={`Approve rejoin for ${participant.name}`}>Approve Rejoin</Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
