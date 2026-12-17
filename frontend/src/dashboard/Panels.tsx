import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, CalendarDays, Check, Copy, Gift, Heart, LockKeyhole, Mail, Plus, Send, Sparkles, Trash2, Users, X } from 'lucide-react';
import type { CreateExchangeRequest } from '../../../backend/src/exchanges-contract';
import { deliveryStages, formatBudget, formatDrawDate, giftIdeas, wishlistKinds, type ChatMessage, type DeliveryStage, type Exchange, type WishlistItem } from './model';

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
          <button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Close panel"><X size={22} /></button>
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
      <button className="button button-primary panel-submit" type="submit" disabled={saving}><Plus size={19} /> {saving ? 'Saving event…' : 'Create Event'}</button>
    </form>
  );
}

export function JoinEvent({ onJoin }: { onJoin: (code: string) => string | undefined }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(onJoin(code.trim().toUpperCase()) ?? '');
  }

  return (
    <form className="panel-form" onSubmit={submit}>
      <label>Invite code<input value={code} onChange={(event) => { setCode(event.target.value.toUpperCase()); setError(''); }} placeholder="Enter a code" maxLength={12} required /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="field-hint">Try the demo invite <button type="button" className="text-button" onClick={() => { setCode('FROSTY'); setError(''); }}>FROSTY</button>.</p>
      <button className="button button-primary panel-submit" type="submit">Join Event <ArrowRight size={18} /></button>
    </form>
  );
}

export function EventDetails({ exchange, delivery, onDelivery, onInvite }: { exchange: Exchange; delivery: DeliveryStage; onDelivery: (value: DeliveryStage) => void; onInvite: () => void }) {
  const [revealed, setRevealed] = useState(false);

  return (
    <div className="panel-stack">
      <dl className="event-facts">
        <div><dt>Budget</dt><dd>{formatBudget(exchange.budget)}</dd></div>
        <div><dt>Participants</dt><dd>{exchange.participants}</dd></div>
        <div><dt>Draw date</dt><dd>{formatDrawDate(exchange.drawDate)}</dd></div>
      </dl>
      <section className="panel-section">
        <h3><LockKeyhole size={18} /> Private draw</h3>
        <p>{exchange.exclusions === 1 ? '1 excluded pair' : `${exchange.exclusions} excluded pairs`}. A valid draw skips self-matches and all excluded pairs.</p>
        {exchange.recipient && !revealed && <button type="button" className="button button-primary button-small" onClick={() => setRevealed(true)}><Gift size={17} /> Reveal my recipient</button>}
        {exchange.recipient && revealed && <div className="reveal-card" role="status"><Gift size={28} /><div><small>Your demo recipient</small><strong>{exchange.recipient}</strong></div></div>}
        {!exchange.recipient && <p className="field-hint">Your recipient appears here once the draw is ready.</p>}
      </section>
      <section className="panel-section">
        <h3><Users size={18} /> Late dropout plan</h3>
        <p>Recheck the exclusions, keep as many existing matches as possible, and privately notify participants whose assignment changes.</p>
      </section>
      {exchange.status === 'active' && (
        <label className="panel-label">Gift delivery<select value={delivery} onChange={(event) => onDelivery(event.target.value as DeliveryStage)}>{deliveryStages.map((stage) => <option key={stage}>{stage}</option>)}</select></label>
      )}
      <button type="button" className="button button-secondary panel-submit" onClick={onInvite}><Mail size={18} /> Invite Friends</button>
    </div>
  );
}

export function EventList({ exchanges, onView }: { exchanges: Exchange[]; onView: (id: string) => void }) {
  return (
    <ul className="panel-list event-list">
      {exchanges.map((exchange) => (
        <li key={exchange.id}>
          <button type="button" className="list-link" onClick={() => onView(exchange.id)}>
            <img src={exchange.image} alt="" width="48" height="48" />
            <span><strong>{exchange.name}</strong><small>{exchange.participants} participants · {formatBudget(exchange.budget)}</small></span>
            <ArrowRight size={18} />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function Wishlist({ items, onAdd, onRemove }: { items: WishlistItem[]; onAdd: (item: WishlistItem) => void; onRemove: (id: string) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = String(fields.get('name')).trim();
    const kind = wishlistKinds.find((choice) => choice === fields.get('kind')) ?? 'Wish';
    if (name) {
      onAdd({ id: crypto.randomUUID(), name, kind });
      form.reset();
    }
  }

  return (
    <div className="panel-stack">
      <p className="panel-note"><Heart size={17} /> Give your Santa a few hints about what you’d love or prefer to skip.</p>
      <form className="panel-form compact-form" onSubmit={submit}>
        <label>Wishlist item<input name="name" placeholder="e.g. A cozy mystery novel" maxLength={100} pattern=".*\S.*" required /></label>
        <label>Type<select name="kind">{wishlistKinds.map((kind) => <option key={kind}>{kind}</option>)}</select></label>
        <button className="button button-primary" type="submit"><Plus size={18} /> Add</button>
      </form>
      {items.length ? (
        <ul className="panel-list wishlist-list">
          {items.map((item) => <li key={item.id}><span>{item.name}</span><small>{item.kind}</small><button type="button" className="icon-button" onClick={() => onRemove(item.id)} aria-label={`Remove ${item.name}`}><Trash2 size={16} /></button></li>)}
        </ul>
      ) : <p className="field-hint">Add an item to start your wishlist.</p>}
    </div>
  );
}

const categories = [...new Set(giftIdeas.map((gift) => gift.category))];

export function Concierge({ budget }: { budget: number }) {
  const [filters, setFilters] = useState<{ category: string; budget: number }>();
  const results = filters && giftIdeas.filter((idea) => idea.price <= filters.budget && (!filters.category || idea.category === filters.category)).slice(0, 5);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setFilters({ category: String(fields.get('category')), budget: Number(fields.get('budget')) });
  }

  return (
    <div className="panel-stack">
      <p className="panel-note"><Sparkles size={18} /> Preview gift ideas based on your recipient’s interests and your exchange budget.</p>
      <form className="panel-form" onSubmit={submit}>
        <div className="form-grid">
          <label>Recipient’s interest<select name="category"><option value="">All interests</option>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
          <label>Maximum budget (₹)<input name="budget" type="number" min={1} max={1000000} defaultValue={budget} required /></label>
        </div>
        <button type="submit" className="button button-primary panel-submit"><Sparkles size={17} /> Get Gift Ideas</button>
      </form>
      {results && <section className="panel-section" aria-live="polite">
        <h3>Sample recommendations</h3>
        {!results.length && <p>No sample gifts fit these filters. Try another interest or a higher budget.</p>}
        <ul className="panel-list gift-list">{results.map((idea) => <li key={idea.name}><span><strong>{idea.name}</strong><small>{idea.detail}</small></span><strong>≈ {formatBudget(idea.price)}</strong></li>)}</ul>
      </section>}
    </div>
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
        <button type="submit" className="button button-primary" aria-label="Send preview message"><Send size={19} /></button>
      </form>
    </div>
  );
}

export function Invite({ exchanges, initialId, connected }: { exchanges: Exchange[]; initialId?: string; connected: boolean }) {
  const [id, setId] = useState(initialId ?? exchanges[0]?.id ?? '');
  const [feedback, setFeedback] = useState('');
  const exchange = exchanges.find((item) => item.id === id) ?? exchanges[0];
  if (!exchange) return <p className="field-hint">Create an event to get an invite code.</p>;
  const { code } = exchange;

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setFeedback('Invite code copied.');
    } catch {
      setFeedback('Select the invite code to copy it.');
    }
  }

  return (
    <div className="panel-stack">
      <label className="panel-label">Event<select value={id} onChange={(event) => { setId(event.target.value); setFeedback(''); }}>{exchanges.map((exchange) => <option value={exchange.id} key={exchange.id}>{exchange.name}</option>)}</select></label>
      <div className="invite-code"><strong>{code}</strong><button type="button" className="button button-secondary button-small" onClick={copy}><Copy size={16} /> Copy code</button></div>
      <p className="field-hint" role="status">{feedback || (connected ? 'Joining saved events by invite code is coming later.' : 'This preview code identifies the event in your current session.')}</p>
    </div>
  );
}

export function Notifications() {
  return <div className="list-note"><CalendarDays size={22} /><div><strong>Family Gift Exchange</strong><p>Your draw is scheduled for Dec 20.</p></div><Check size={18} /></div>;
}
