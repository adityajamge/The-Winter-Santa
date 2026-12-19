import { Button } from '../components/Button';
import { useEffect, useState } from 'react';
import { Check, Clock3, Crown, Users } from 'lucide-react';
import type { DropoutAction, Participant, ParticipantRoster } from '../../../backend/src/exchanges-contract';
import { applyDropout, changeMembership, EventsApiError, loadParticipants, requestWithdrawal } from './events-api';
import type { Exchange } from './model';

const joinedDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

export function Participants({ event, onChange, onLeave, onRebalanced }: { event: Exchange; onChange: () => void; onLeave: () => void; onRebalanced: (event: Exchange) => void }) {
  const [roster, setRoster] = useState<ParticipantRoster>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busyAction, setBusyAction] = useState<{ participantId: string; action: 'remove' | 'leave' | 'approve' | 'request-dropout' | 'approve-dropout' | 'remove-dropout' }>();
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
  }, [event.id, event.assignmentVersion, event.participants, event.registrationState, refresh]);

  useEffect(() => {
    if (event.status !== 'active' || busy) return;
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') setRefresh((current) => current + 1); }, 12_000);
    return () => window.clearInterval(timer);
  }, [event.status, busy]);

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

  async function requestDropout(participant: Participant) {
    if (busy || !window.confirm('Request withdrawal? Your assignment remains in place until the organizer approves and repairs the draw.')) return;
    setBusyAction({ participantId: participant.id, action: 'request-dropout' });
    setActionError('');
    setFeedback('');
    try {
      await requestWithdrawal(event.id);
      setFeedback('Withdrawal requested. The organizer must approve it.');
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : 'Could not request withdrawal.');
    } finally {
      reload();
      setBusyAction(undefined);
    }
  }

  async function rebalance(participant: Participant, action: 'approve' | 'remove') {
    if (busy || !participant.version || roster?.assignmentVersion === undefined) return;
    if (!window.confirm(`${action === 'approve' ? 'Approve withdrawal for' : 'Remove'} ${participant.name}? The draw will be repaired privately and their event access will end.`)) return;
    setBusyAction({ participantId: participant.id, action: action === 'approve' ? 'approve-dropout' : 'remove-dropout' });
    setActionError('');
    setFeedback('');
    try {
      let input: DropoutAction = { participantId: participant.id, membershipVersion: participant.version, assignmentVersion: roster.assignmentVersion,
        action, ...(action === 'approve' && { requestId: participant.dropoutRequest?.id }) };
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const updated = await applyDropout(event.id, input);
          setFeedback('Participant withdrawn. Assignments have been rebalanced privately.');
          onRebalanced(updated);
          return;
        } catch (failure) {
          if (!(failure instanceof EventsApiError) || !failure.confirmation) throw failure;
          const { affectedGifts, trackingRevision } = failure.confirmation;
          if (!window.confirm(`${affectedGifts} purchased, shipped or received ${affectedGifts === 1 ? 'gift will' : 'gifts will'} be affected. Their progress will be archived and affected members privately warned. Confirm this dropout and gift reset?`)) {
            setFeedback('Dropout cancelled. Gift progress is unchanged.');
            return;
          }
          input = { ...input, confirmGiftImpact: { trackingRevision } };
        }
      }
      setActionError('Gift progress changed during confirmation. Refresh and try again.');
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : 'Could not rebalance assignments.');
      onChange();
    } finally {
      reload();
      setBusyAction(undefined);
    }
  }

  const canManage = roster?.canManageMembership && !loading && !loadError;
  const self = roster?.participants.find(({ isYou, role }) => isYou && role === 'participant');
  const activeDraw = event.status === 'active' && roster?.assignmentVersion !== undefined;
  const canDropout = activeDraw && roster.assignmentVersion === event.assignmentVersion && roster.count > 3 && !loading && !loadError;
  return (
    <section className="panel-section event-participants-card" aria-label="Participants">
      <header className="event-roster-header">
        <h3><Users size={21} /> Participants ({roster?.count ?? event.participants})</h3>
        {roster && !loadError && <span className="event-roster-summary">{roster.readyCount} ready · {roster.pendingCount} pending</span>}
      </header>
      {loading && <p role="status">Loading participants…</p>}
      {loadError && <><p className="form-error" role="alert">{loadError}</p><Button type="button" className="text-button" loading={loading} loadingLabel="Retrying participants" onClick={reload}>Try again</Button></>}
      {actionError && <p className="form-error" role="alert">{actionError}</p>}
      {feedback && <p role="status" className="field-hint">{feedback}</p>}
      {roster && !loadError && (
        <>
          <ul className="panel-list gift-list event-roster-list" aria-label="Event roster">
            {roster.participants.map((participant) => (
              <li key={participant.id} className={participant.isYou ? 'event-roster-self' : undefined}>
                <div className="event-roster-avatar" aria-hidden="true">{participant.name.trim().slice(0, 1).toUpperCase() || '?'}</div>
                <span><strong>{participant.name}{participant.isYou && <em> (you)</em>}</strong>
                  <small>{participant.role === 'organizer' && <Crown size={13} />} {participant.role === 'organizer' ? 'Organizer' : 'Participant'} · Joined {joinedDate.format(new Date(participant.joinedAt))}</small>
                  {participant.dropoutRequest && <small>Withdrawal requested</small>}
                </span>
                <span className={`event-roster-readiness${participant.ready ? ' is-ready' : ''}`}>{participant.ready ? <Check size={16} /> : <Clock3 size={15} />}{participant.ready ? 'Ready' : 'Pending'}</span>
                {event.isOrganizer && participant.role === 'participant' && canManage && (
                  <Button type="button" className="text-button" onClick={() => void manage(participant, 'remove')} disabled={busy} loading={busyAction?.participantId === participant.id && busyAction.action === 'remove'} loadingLabel={`Removing ${participant.name}`} aria-label={`Remove ${participant.name}`}>Remove</Button>
                )}
                {event.isOrganizer && participant.role === 'participant' && activeDraw && (
                  <Button className="text-button" disabled={busy || !canDropout} loading={busyAction?.participantId === participant.id && (busyAction.action === 'approve-dropout' || busyAction.action === 'remove-dropout')} loadingLabel="Rebalancing assignments"
                    aria-label={`${participant.dropoutRequest ? 'Approve withdrawal for' : 'Remove and rebalance for'} ${participant.name}`}
                    onClick={() => void rebalance(participant, participant.dropoutRequest ? 'approve' : 'remove')}>{participant.dropoutRequest ? 'Approve Withdrawal' : 'Remove & Rebalance'}</Button>
                )}
              </li>
            ))}
          </ul>
          {canManage && self && <Button type="button" className="text-button" onClick={() => void manage(self, 'leave')} disabled={busy} loading={busyAction?.action === 'leave'} loadingLabel="Leaving event">Leave Event</Button>}
          {activeDraw && roster.count <= 3 && <p className="field-hint">At least three participants must remain in this event.</p>}
          {activeDraw && self && !self.dropoutRequest && <Button className="text-button panel-submit" onClick={() => void requestDropout(self)} disabled={busy || !canDropout} loading={busyAction?.action === 'request-dropout'} loadingLabel="Requesting withdrawal">Request Withdrawal</Button>}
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
