import { Button } from '../components/Button';
import { useState } from 'react';
import { Ban, CalendarDays, Check, CircleCheck, Leaf, LockKeyhole } from 'lucide-react';
import type { EventStatus, LifecycleAction, RegistrationState } from '../../../backend/src/exchanges-contract';
import { EventsApiError, updateLifecycle } from './events-api';
import type { Exchange } from './model';

const badges = {
  scheduled: { label: 'Scheduled', Icon: CalendarDays },
  active: { label: 'Active', Icon: Leaf },
  completed: { label: 'Completed', Icon: CircleCheck },
  cancelled: { label: 'Cancelled', Icon: Ban },
};

export function EventStatusBadge({ status }: { status: EventStatus }) {
  const { label, Icon } = badges[status];
  return <span className={`event-status status-${status}`}><Icon size={15} aria-hidden="true" /> {label}</span>;
}

export function RegistrationBadge({ state, showIcon = false }: { state: RegistrationState; showIcon?: boolean }) {
  const Icon = state === 'open' ? Check : LockKeyhole;
  return <span className={`event-status registration-${state}`}>{showIcon && <Icon size={15} aria-hidden="true" />}Registration {state}</span>;
}

const actionDetails = {
  'close-registration': { label: 'Close Registration', success: 'Registration closed.', confirm: 'Close registration? New participants can join again once you reopen it.' },
  'reopen-registration': { label: 'Reopen Registration', success: 'Registration reopened.', confirm: '' },
  cancel: { label: 'Cancel Event', success: 'Event cancelled.', confirm: 'Cancel this event? Invitations will stop working and the event will stay cancelled.' },
  complete: { label: 'Complete Event', success: 'Event completed.', confirm: 'Mark this event as completed? This change is final.' },
};

export function LifecycleActions({ event, onUpdate, onRefresh }: { event: Exchange; onUpdate: (event: Exchange) => void; onRefresh: () => void }) {
  const [busyAction, setBusyAction] = useState<LifecycleAction>();
  const busy = Boolean(busyAction);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>();
  if (!event.isOrganizer) return null;

  const actions: LifecycleAction[] = event.status === 'scheduled'
    ? [event.registrationState === 'open' ? 'close-registration' : 'reopen-registration', 'cancel']
    : event.status === 'active' ? ['complete'] : [];

  async function change(action: LifecycleAction) {
    const { confirm, success } = actionDetails[action];
    if (busy || (confirm && !window.confirm(confirm))) return;
    setBusyAction(action);
    setFeedback(undefined);
    try {
      onUpdate(await updateLifecycle(event.id, action));
      setFeedback({ error: false, message: success });
    } catch (error) {
      setFeedback({ error: true, message: error instanceof Error ? error.message : 'Could not update the event. Try again.' });
      if (error instanceof EventsApiError && (error.status === 404 || error.status === 409)) onRefresh();
    } finally {
      setBusyAction(undefined);
    }
  }

  return (
    <>
      {actions.length > 0 && (
        <div className="invite-actions" aria-label="Event management">
          {actions.map((action) => (
            <Button type="button" className="button button-secondary button-small" key={action} disabled={busy} loading={busyAction === action} loadingLabel={`Updating event: ${actionDetails[action].label}`} onClick={() => void change(action)}>{actionDetails[action].label}</Button>
          ))}
        </div>
      )}
      {busy && <p className="field-hint" role="status">Updating event…</p>}
      {feedback && <p className={feedback.error ? 'form-error' : 'field-hint'} role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
    </>
  );
}
