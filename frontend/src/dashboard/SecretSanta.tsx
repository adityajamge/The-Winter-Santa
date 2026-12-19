import { useEffect, useState, type FormEvent } from 'react';
import { Ban, CalendarDays, Check, ClipboardList, Eye, EyeOff, Gamepad2, Gift, Heart, LockKeyhole, Shuffle, Sparkles, Star, Wallet } from 'lucide-react';
import type { ExclusionRule, Participant, RecipientDetails } from '../../../backend/src/exchanges-contract';
import { Button, ButtonLink } from '../components/Button';
import { changeExclusion, loadExclusions, loadParticipants, loadRecipient, runSecretSantaDraw } from './events-api';
import { formatBudget, formatDrawDate, type Exchange } from './model';

export function DrawControls({ event, onManageExclusions, onDraw, onRefresh }: {
  event: Exchange; onManageExclusions: () => void; onDraw: (event: Exchange) => void; onRefresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const blocked = event.registrationState !== 'closed' || event.participants < 3;

  async function draw() {
    if (busy || blocked || !window.confirm('Run the Secret Santa draw now? Registration and exclusions will be locked. A later withdrawal requires organizer approval or removal and assignment repair.')) return;
    setBusy(true);
    setError('');
    try {
      onDraw(await runSecretSantaDraw(event.id));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not run the draw. Try again.');
      onRefresh();
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel-section" aria-label="Secret Santa draw">
    <h3><Shuffle size={18} aria-hidden="true" /> Secret Santa draw</h3>
    <p>{event.exclusions} {event.exclusions === 1 ? 'mutual exclusion' : 'mutual exclusions'}. Readiness is optional for the draw.</p>
    {event.registrationState !== 'closed' && <p>Close registration before drawing.</p>}
    {event.participants < 3 && <p>At least three participants are required.</p>}
    <div className="invite-actions">
      <Button className="button button-secondary button-small" onClick={onManageExclusions} disabled={busy}>Manage Exclusions</Button>
      <Button className="button button-primary button-small" onClick={() => void draw()} disabled={blocked} loading={busy} loadingLabel="Running the Secret Santa draw"><Shuffle size={16} /> Run Draw</Button>
    </div>
    {error && <p role="alert" className="form-error">{error}</p>}
  </section>;
}

export function ExclusionManager({ event, onBack, onChange }: { event: Exchange; onBack: () => void; onChange: (count: number) => void }) {
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [rules, setRules] = useState<ExclusionRule[]>();
  const [firstId, setFirstId] = useState('');
  const [secondId, setSecondId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string>();
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    Promise.all([loadParticipants(event.id, request.signal), loadExclusions(event.id, request.signal)]).then(([roster, current]) => {
      if (request.signal.aborted) return;
      setParticipants(roster.participants);
      setRules(current);
    }).catch((failure: unknown) => {
      if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : 'Could not load exclusions.');
    }).finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [event.id, refresh]);

  function reload() {
    setLoading(true);
    setError('');
    setRefresh((current) => current + 1);
  }

  async function save(rule: ExclusionRule, add: boolean) {
    if (saving || loading) return;
    setSaving(add ? 'add' : `${rule.firstId}:${rule.secondId}`);
    setError('');
    setFeedback('');
    try {
      const current = await changeExclusion(event.id, rule, add);
      setRules(current);
      onChange(current.length);
      setFeedback(add ? 'Mutual exclusion added.' : 'Mutual exclusion removed.');
      if (add) { setFirstId(''); setSecondId(''); }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update exclusions. Try again.');
    } finally {
      setSaving(undefined);
    }
  }

  function submit(submission: FormEvent<HTMLFormElement>) {
    submission.preventDefault();
    if (firstId && secondId && firstId !== secondId) void save({ firstId, secondId }, true);
  }

  const name = (id: string) => participants.find((participant) => participant.id === id)?.name ?? 'Former participant';
  return <div className="panel-stack">
    <Button className="text-button panel-submit" onClick={onBack}>Back to Event</Button>
    <p className="panel-note"><LockKeyhole size={18} /> A mutual exclusion prevents both people from drawing each other.</p>
    {loading && <p role="status">Loading participants and exclusions…</p>}
    {error && <><p className="form-error" role="alert">{error}</p><Button className="text-button panel-submit" onClick={reload} loading={loading} loadingLabel="Refreshing exclusions">Refresh Exclusions</Button></>}
    {feedback && <p role="status" className="field-hint">{feedback}</p>}
    {rules && <>
      <section className="panel-section">
        <h3>Prohibited pairings ({rules.length})</h3>
        {rules.length === 0 && <p>No exclusions have been added.</p>}
        <ul className="panel-list gift-list">{rules.map((rule) => {
          const key = `${rule.firstId}:${rule.secondId}`;
          return <li key={key}><span><strong>{name(rule.firstId)} &amp; {name(rule.secondId)}</strong><small>Mutual exclusion</small></span>
            <Button className="text-button" aria-label={`Remove exclusion for ${name(rule.firstId)} and ${name(rule.secondId)}`} disabled={Boolean(saving) || loading} loading={saving === key} loadingLabel="Removing exclusion" onClick={() => { if (window.confirm('Remove this mutual exclusion?')) void save(rule, false); }}>Remove</Button>
          </li>;
        })}</ul>
      </section>
      {participants.length < 2 ? <p className="field-hint">Invite participants before adding exclusions.</p> : <form className="panel-form" onSubmit={submit}>
        <label>First participant<select value={firstId} onChange={(change) => setFirstId(change.target.value)} disabled={Boolean(saving) || loading} required>
          <option value="">Choose a participant</option>{participants.filter(({ id }) => id !== secondId).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>Second participant<select value={secondId} onChange={(change) => setSecondId(change.target.value)} disabled={Boolean(saving) || loading} required>
          <option value="">Choose a participant</option>{participants.filter(({ id }) => id !== firstId).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <Button type="submit" className="button button-primary panel-submit" disabled={!firstId || !secondId || Boolean(saving) || loading} loading={saving === 'add'} loadingLabel="Adding exclusion">Add Exclusion</Button>
      </form>}
    </>}
  </div>;
}

const price = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });

function RevealedRecipient({ recipient, event, onGiftIdeas, onHide }: { recipient: RecipientDetails; event: Exchange; onGiftIdeas: () => void; onHide: () => void }) {
  const [shortlisted, setShortlisted] = useState<string[]>([]);
  const { items, preferences, interests, avoid } = recipient.wishlist;
  const affordablePrices = items.filter((item) => item.estimatedPrice > 0 && item.estimatedPrice <= recipient.budget).map((item) => item.estimatedPrice);
  const lowestPrice = affordablePrices.length ? Math.min(...affordablePrices) : undefined;
  const suggestedRange = lowestPrice !== undefined && lowestPrice < recipient.budget
    ? `${price.format(lowestPrice)} – ${formatBudget(recipient.budget)}`
    : `Up to ${formatBudget(recipient.budget)}`;

  return <>
    <div className="reveal-card recipient-reveal-banner" role="status">
      <Gift size={35} aria-hidden="true" /><div><small>Your recipient is</small><strong>{recipient.name}</strong></div>
    </div>
    <dl className="recipient-reveal-facts">
      <div><dt><Wallet aria-hidden="true" /> Event budget</dt><dd>{formatBudget(recipient.budget)}</dd></div>
      <div><dt><Gift aria-hidden="true" /> Suggested range</dt><dd>{suggestedRange}</dd></div>
      <div><dt><CalendarDays aria-hidden="true" /> Draw date</dt><dd>{formatDrawDate(event.drawDate)}</dd></div>
    </dl>
    <section className="recipient-detail-section" aria-label="Recipient wishlist">
      <h3><ClipboardList size={22} /> Recipient wishlist <span>({items.length} {items.length === 1 ? 'item' : 'items'})</span></h3>
      {items.length === 0 ? <p className="recipient-empty-wishlist">Your recipient has not added wishlist items yet.</p> : <ul className="recipient-wishlist-list">{items.map((item) => {
        const selected = shortlisted.includes(item.id);
        return <li key={item.id} className={selected ? 'recipient-wishlist-selected' : undefined}>
          <label className="recipient-wishlist-check" title="Shortlist for this session"><input type="checkbox" aria-label={`Shortlist ${item.name}`} checked={selected} onChange={() => setShortlisted((current) => current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id])} /></label>
          <div className="recipient-wishlist-copy"><strong>{item.name}</strong>{item.description && <p>{item.description}</p>}
            {item.productUrl && <ButtonLink className="text-button" href={item.productUrl} target="_blank" rel="noopener noreferrer">View product</ButtonLink>}
            {item.estimatedPrice > recipient.budget && <p className="wishlist-warning">Above the event budget.</p>}
          </div>
          <span className={`recipient-wishlist-price preference-${item.preference}`}>{price.format(item.estimatedPrice)} · {item.preference} preference</span>
        </li>;
      })}</ul>}
    </section>
    <section className="recipient-detail-section" aria-label="Gift preferences">
      <h3><Heart size={23} /> Gift preferences</h3>
      <dl className="recipient-preference-grid">
        <div><dt><Star size={22} aria-hidden="true" /> General preferences</dt><dd>{preferences || 'None shared'}</dd></div>
        <div><dt><Gamepad2 size={22} aria-hidden="true" /> Interests</dt><dd>{interests || 'None shared'}</dd></div>
        <div><dt><Ban size={22} aria-hidden="true" /> Items to avoid</dt><dd>{avoid || 'None shared'}</dd></div>
      </dl>
    </section>
    <div className="invite-actions recipient-reveal-actions">
      <Button className="button button-secondary button-small" onClick={onGiftIdeas}><Sparkles size={20} /> Get More Gift Ideas</Button>
      <Button className="button button-secondary button-small" onClick={onHide}><EyeOff size={20} /> Hide Recipient</Button>
    </div>
  </>;
}

export function RecipientReveal({ event, onGiftIdeas }: { event: Exchange; onGiftIdeas: (recipient: RecipientDetails) => void }) {
  const [loadedRecipient, setRecipient] = useState<RecipientDetails>();
  const [opened, setOpened] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!opened) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    loadRecipient(event.id, controller.signal).then((current) => {
      if (!controller.signal.aborted) setRecipient(current);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Could not reveal your recipient.');
      if (!controller.signal.aborted) setRecipient(undefined);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [event.id, event.assignmentVersion, opened, refresh]);

  function reveal() {
    setOpened(true);
    setRefresh((current) => current + 1);
  }

  function hide() {
    setOpened(false);
    setRecipient(undefined);
    setLoading(false);
    setError('');
  }

  const recipient = loadedRecipient && loadedRecipient.assignmentVersion >= (event.assignmentVersion ?? 1) ? loadedRecipient : undefined;
  const notice = recipient?.recipientChange ?? event.recipientChange;

  return <section className={`panel-section recipient-assignment${recipient ? ' recipient-assignment-revealed' : ' recipient-assignment-closed'}`} aria-label="Private recipient">
    <header className="recipient-assignment-heading"><h3><Gift size={22} /> Your Secret Santa assignment</h3>{recipient && <span className="recipient-revealed-badge">Recipient Revealed <Check size={16} aria-hidden="true" /></span>}</header>
    {notice && <p className="panel-note" role="status">Your assignment changed. Review your updated recipient before buying a gift.</p>}
    {!recipient ? <>
      <p>Open your private assignment to see who you will give a gift to.</p>
      <Button className="button button-primary button-small" loading={loading} loadingLabel="Revealing your recipient" onClick={reveal}><Eye size={18} /> Reveal My Recipient</Button>
      {error && <p role="alert" className="form-error">{error}</p>}
    </> : <RevealedRecipient key={`${event.id}:${recipient.assignmentVersion}`} recipient={recipient} event={event} onGiftIdeas={() => onGiftIdeas(recipient)} onHide={hide} />}
  </section>;
}
