import { Button } from '../components/Button';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, CalendarDays, Gift, Heart, Link2, LockKeyhole, Plus, Send, X } from 'lucide-react';
import type { CreateExchangeRequest } from '../../../backend/src/exchanges-contract';
import { EventStatusBadge, RegistrationBadge } from './Lifecycle';
import { formatBudget, formatDrawDate, giftNoticeText, type ChatMessage, type Exchange } from './model';

export function Panel({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="dashboard-dialog"
      aria-labelledby={headingId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="dialog-content">
        <header className="dialog-header">
          <h2 id={headingId}>{title}</h2>
          <Button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Close panel"><X size={22} /></Button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function CreateEvent({ onCreate }: { onCreate: (event: CreateExchangeRequest) => Promise<void> }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const previousRequest = useRef<{ details: string; id: string }>(undefined);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get('name')).trim();
    if (!name) return;

    const input = { name, budget: Number(fields.get('budget')), drawDate: String(fields.get('drawDate')) };
    const details = JSON.stringify(input);
    const requestId = previousRequest.current?.details === details ? previousRequest.current.id : crypto.randomUUID();
    previousRequest.current = { details, id: requestId };
    pending.current = true;
    setSaving(true);
    setError('');
    try {
      await onCreate({ ...input, requestId });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the event. Try again.');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <form className="panel-form" onSubmit={submit}>
      <label>Event name<input name="name" placeholder="e.g. Friends across cities" maxLength={70} pattern=".*\S.*" disabled={saving} required /></label>
      <div className="form-grid">
        <label>Gift budget (₹)<input name="budget" type="number" min={1} max={1000000} placeholder="500" disabled={saving} required /></label>
        <label>Draw date<input name="drawDate" type="date" disabled={saving} required /></label>
      </div>
      <p className="panel-note"><LockKeyhole size={16} /> Recipient assignments are designed to be shown privately to each Santa.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <Button className="button button-primary panel-submit" type="submit" loading={saving} loadingLabel="Saving event"><Plus size={19} /> Create Event</Button>
    </form>
  );
}

export function EventDetails({ exchange, onInvite, onWishlist, participants, lifecycle, draw }: { exchange: Exchange; onInvite?: () => void; onWishlist?: () => void; participants?: ReactNode; lifecycle?: ReactNode; draw?: ReactNode }) {
  return (
    <div className="panel-stack">
      <div className="event-badges"><EventStatusBadge status={exchange.status} /><RegistrationBadge state={exchange.registrationState} /></div>
      <dl className="event-facts">
        <div><dt>Budget</dt><dd>{formatBudget(exchange.budget)}</dd></div>
        {!participants && <div><dt>Participants</dt><dd>{exchange.participants}</dd></div>}
        <div><dt>Draw date</dt><dd>{formatDrawDate(exchange.drawDate)}</dd></div>
      </dl>
      {lifecycle}
      {(onInvite || onWishlist) && <div className="invite-actions">
        {onInvite && <Button type="button" className="button button-secondary" onClick={onInvite}><Link2 size={18} /> Invite Friends</Button>}
        {onWishlist && <Button type="button" className="button button-secondary" onClick={onWishlist}><Heart size={18} /> My Wishlist</Button>}
      </div>}
      {participants}
      {draw}
      {!draw && exchange.status === 'scheduled' && <p className="field-hint">The Secret Santa draw is pending.</p>}
    </div>
  );
}

export function EventList({ exchanges, onView }: { exchanges: Exchange[]; onView: (id: string) => void }) {
  return (
    <ul className="panel-list event-list">
      {exchanges.map((exchange) => (
        <li key={exchange.id}>
          <Button type="button" className="list-link" onClick={() => onView(exchange.id)}>
            <img src={exchange.image} alt="" width="48" height="48" />
            <span>
              <strong>{exchange.name}</strong><small>{exchange.participants} participants · {formatBudget(exchange.budget)}</small>
              <span className="event-badges list-badges">
                <EventStatusBadge status={exchange.status} />
                {exchange.status === 'scheduled' && <RegistrationBadge state={exchange.registrationState} />}
              </span>
            </span>
            <ArrowRight size={18} />
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function Messages({ messages, onSend }: { messages: ChatMessage[]; onSend: (message: ChatMessage) => void }) {
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [messages]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const message = String(new FormData(form).get('message')).trim();
    if (message) {
      onSend({ id: crypto.randomUUID(), text: message, sender: 'you' });
      form.reset();
    }
  }

  return (
    <div className="panel-stack">
      <p className="panel-note"><LockKeyhole size={17} /> Demo conversation with your anonymous Santa.</p>
      <div className="chat-log" ref={log} role="log" aria-label="Conversation" tabIndex={0}>
        {messages.map((message) => <div key={message.id} className={`chat-message chat-${message.sender}`}><strong>{message.sender === 'you' ? 'You' : 'Anonymous Santa'}</strong><p>{message.text}</p></div>)}
      </div>
      <form className="chat-form" onSubmit={submit}>
        <input name="message" aria-label="Your message" placeholder="Write a reply…" maxLength={400} pattern=".*\S.*" required />
        <Button type="submit" className="button button-primary" aria-label="Send preview message"><Send size={19} /></Button>
      </form>
    </div>
  );
}

export function Notifications({ events, changes, giftEvents, onViewEvent }: { events: Exchange[]; changes: Exchange[]; giftEvents: Exchange[]; onViewEvent: (id: string) => void }) {
  if (!events.length && !changes.length && !giftEvents.length) return <p className="field-hint">You have no notifications.</p>;
  return <div className="panel-stack">{changes.map((event) => (
    <div className="list-note" key={`assignment:${event.id}`}><Gift size={22} /><div><strong>{event.name}</strong><p>Your Secret Santa assignment changed.</p></div><Button className="text-button" onClick={() => onViewEvent(event.id)}>View Event</Button></div>
  ))}{giftEvents.flatMap((event) => (event.giftNotices ?? []).map((notice) => (
    <div className="list-note" key={`${event.id}:${notice.kind}:${notice.direction}`}><Gift size={22} /><div><strong>{event.name}</strong><p>{giftNoticeText(notice)}</p></div><Button className="text-button" onClick={() => onViewEvent(event.id)}>View Event</Button></div>
  )))}{events.map((event) => (
    <div className="list-note" key={event.id}><CalendarDays size={22} /><div><strong>{event.name}</strong><p>Draw date {formatDrawDate(event.drawDate)}</p></div></div>
  ))}</div>;
}
