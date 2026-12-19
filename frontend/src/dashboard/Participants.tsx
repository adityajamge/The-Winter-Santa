import { Button } from '../components/Button';
import { useEffect, useId, useRef, useState } from 'react';
import { Check, Clock3, Crown, EllipsisVertical, Info, Shuffle, UserRoundCheck, UserRoundMinus, Users } from 'lucide-react';
import type { DropoutAction, Participant, ParticipantRoster } from '../../../backend/src/exchanges-contract';
import { applyDropout, changeMembership, EventsApiError, loadParticipants, requestWithdrawal } from './events-api';
import type { Exchange } from './model';

const joinedDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function ParticipantActions({ participant, busy, updating, onRemove, onRebalance, rebalanceDisabled, minimumReached }: {
  participant: Participant; busy: boolean; updating: boolean; onRemove?: () => void; onRebalance?: () => void; rebalanceDisabled: boolean; minimumReached: boolean;
}) {
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  function close() {
    if (menu.current?.matches(':popover-open')) menu.current.hidePopover();
  }

  useEffect(() => {
    if (!open) return;
    // Close on scrolling or resizing so the menu never detaches from its participant.
    function dismissOnScroll(event: Event) {
      if (event.target instanceof Node && menu.current?.contains(event.target)) return;
      close();
    }
    window.addEventListener('scroll', dismissOnScroll, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', dismissOnScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  function placeMenu() {
    const button = trigger.current;
    const popover = menu.current;
    if (!button || !popover) return;
    const anchor = button.getBoundingClientRect();
    const { width, height } = popover.getBoundingClientRect();
    const top = anchor.bottom + 6 + height <= window.innerHeight - 8 ? anchor.bottom + 6 : Math.max(8, anchor.top - height - 6);
    popover.style.top = `${top}px`;
    popover.style.left = `${Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8))}px`;
  }

  function choose(action: () => void) {
    close();
    action();
  }

  return <div className="event-roster-actions">
    <Button ref={trigger} className="event-roster-menu-trigger" popoverTarget={menuId} aria-label={`Actions for ${participant.name}`} aria-expanded={open} aria-controls={menuId} title="Participant actions" disabled={busy} loading={updating} loadingLabel="Updating participant"><EllipsisVertical size={21} aria-hidden="true" /></Button>
    <div ref={menu} id={menuId} popover="auto" className="event-roster-menu" role="group" aria-label={`Actions for ${participant.name}`} onToggle={(toggle) => {
      const isOpen = toggle.newState === 'open';
      setOpen(isOpen);
      if (isOpen) placeMenu();
    }}>
      {onRemove && <Button className="event-roster-menu-item" disabled={busy || !participant.version} onClick={() => choose(onRemove)}><UserRoundMinus size={18} aria-hidden="true" /> Remove participant</Button>}
      {onRebalance && <>
        <Button className="event-roster-menu-item" disabled={busy || rebalanceDisabled || !participant.version} onClick={() => choose(onRebalance)}>{participant.dropoutRequest ? <UserRoundCheck size={18} aria-hidden="true" /> : <Shuffle size={18} aria-hidden="true" />}{participant.dropoutRequest ? 'Approve withdrawal' : 'Remove & rebalance'}</Button>
        <p className="event-roster-menu-hint">{minimumReached ? 'At least three participants must remain in this event.' : 'Assignments will be repaired privately.'}</p>
      </>}
    </div>
  </div>;
}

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
      <div className="event-roster-scroll" role="region" aria-label="Participant list" tabIndex={0}>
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
                {event.isOrganizer && participant.role === 'participant' && (canManage || activeDraw) && <ParticipantActions
                  participant={participant} busy={busy} updating={busyAction?.participantId === participant.id}
                  onRemove={canManage ? () => void manage(participant, 'remove') : undefined}
                  onRebalance={activeDraw ? () => void rebalance(participant, participant.dropoutRequest ? 'approve' : 'remove') : undefined}
                  rebalanceDisabled={!canDropout} minimumReached={roster.count <= 3} />}
              </li>
            ))}
          </ul>
          {canManage && self && <Button type="button" className="text-button" onClick={() => void manage(self, 'leave')} disabled={busy} loading={busyAction?.action === 'leave'} loadingLabel="Leaving event">Leave Event</Button>}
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
      </div>
      {activeDraw && roster && !loadError && roster.count <= 3 && <p className="event-roster-note"><Info size={16} /> At least three participants must remain in this event.</p>}
    </section>
  );
}
