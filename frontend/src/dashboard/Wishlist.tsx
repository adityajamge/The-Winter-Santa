import { Button, ButtonLink } from '../components/Button';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { hasWishlistContent, wishlistLimits, wishlistPreferenceLevels, type WishlistDraft, type WishlistItem, type WishlistView } from '../../../backend/src/exchanges-contract';
import { EventsApiError, loadWishlist, saveWishlist, setWishlistReadiness } from './events-api';
import { formatBudget, type Exchange } from './model';

const estimatedPrice = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const preferenceLabels = { high: 'High', medium: 'Medium', low: 'Low' };
type WishlistAction = 'readiness' | 'item' | 'preferences' | `delete:${string}`;

function WishlistEditor({ event }: { event: Exchange }) {
  const [wishlist, setWishlist] = useState<WishlistView>();
  const [editing, setEditing] = useState<WishlistItem>();
  const [price, setPrice] = useState('');
  const [savingAction, setSavingAction] = useState<WishlistAction>();
  const saving = Boolean(savingAction);
  const [checking, setChecking] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(false);
  const itemName = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const request = new AbortController();
    loadWishlist(event.id, request.signal).then((data) => {
      if (!request.signal.aborted) {
        setWishlist(data);
        setError('');
        setRetry(false);
      }
    }).catch((failure: unknown) => {
      if (!request.signal.aborted) {
        setError(failure instanceof Error ? failure.message : 'Could not load your wishlist.');
        setWishlist(undefined);
      }
    }).finally(() => {
      if (!request.signal.aborted) setChecking(false);
    });
    return () => request.abort();
  }, [event.id, refresh]);

  useEffect(() => { if (editing) itemName.current?.focus(); }, [editing]);

  function reload() {
    setChecking(true);
    setEditing(undefined);
    setPrice('');
    setFeedback('');
    setRefresh((current) => current + 1);
  }

  async function mutate(action: WishlistAction, request: () => Promise<WishlistView>, message: string): Promise<boolean> {
    if (saving || checking) return false;
    setSavingAction(action);
    setFeedback('');
    setError('');
    setRetry(false);
    try {
      setWishlist(await request());
      setFeedback(message);
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save your wishlist. Try again.');
      setRetry(failure instanceof EventsApiError && (failure.status === 409 || failure.status === 404));
      if (failure instanceof EventsApiError && failure.status === 404) setWishlist(undefined);
      return false;
    } finally {
      setSavingAction(undefined);
    }
  }

  function edit(item?: WishlistItem) {
    setEditing(item);
    setPrice(item ? String(item.estimatedPrice) : '');
  }

  if (checking && !wishlist && !error) return <p role="status" className="field-hint">Loading your private wishlist…</p>;
  if (!wishlist) return <div className="panel-stack"><p className="form-error" role="alert">{error}</p><Button type="button" className="text-button" loading={checking} loadingLabel="Reloading wishlist" onClick={reload}>Try again</Button></div>;

  const { revision, budget, canEdit, ready, ...draft } = wishlist;
  const disabled = saving || checking || retry;

  function save(action: WishlistAction, next: WishlistDraft, message: string) {
    return mutate(action, () => saveWishlist(event.id, revision, next), message);
  }

  async function submitItem(submission: FormEvent<HTMLFormElement>) {
    submission.preventDefault();
    if (disabled) return;
    const form = submission.currentTarget;
    const fields = new FormData(form);
    const productUrl = String(fields.get('productUrl')).trim();
    if (productUrl && !/^https?:\/\//i.test(productUrl)) {
      setError('Enter an HTTP or HTTPS product link.');
      return;
    }
    const item: WishlistItem = {
      id: editing?.id ?? crypto.randomUUID(),
      name: String(fields.get('name')).trim(),
      description: String(fields.get('description')).trim(),
      estimatedPrice: Number(fields.get('estimatedPrice')),
      preference: fields.get('preference') as WishlistItem['preference'],
      ...(productUrl && { productUrl }),
    };
    const items = editing ? draft.items.map((current) => current.id === item.id ? item : current) : [...draft.items, item];
    if (await save('item', { ...draft, items }, editing ? 'Wishlist item updated.' : 'Wishlist item added.')) {
      form.reset();
      edit();
    }
  }

  async function deleteItem(item: WishlistItem) {
    if (disabled || !window.confirm(`Delete ${item.name} from your wishlist?`)) return;
    if (await save(`delete:${item.id}`, { ...draft, items: draft.items.filter(({ id }) => id !== item.id) }, 'Wishlist item deleted.') && editing?.id === item.id) edit();
  }

  function submitPreferences(submission: FormEvent<HTMLFormElement>) {
    submission.preventDefault();
    if (disabled) return;
    const fields = new FormData(submission.currentTarget);
    void save('preferences', {
      ...draft, preferences: String(fields.get('preferences')).trim(), interests: String(fields.get('interests')).trim(), avoid: String(fields.get('avoid')).trim(),
    }, 'Gift preferences saved.');
  }

  return (
    <div className="panel-stack" aria-busy={saving}>
      <p className="panel-note">Event budget <strong>{formatBudget(budget)}</strong> · Private wishlist</p>
      {!canEdit && <p className="field-hint">This event’s wishlist and readiness are read-only.</p>}
      {saving && <p role="status" className="field-hint">Saving your wishlist…</p>}
      {feedback && <p role="status" className="field-hint">{feedback}</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
      {retry && <Button type="button" className="text-button" loading={checking} loadingLabel="Reloading wishlist" onClick={reload}>Reload Wishlist</Button>}

      <section className="panel-section" aria-label="Readiness">
        <h3>{ready ? 'Ready' : 'Pending'}</h3>
        <p>{hasWishlistContent(draft) ? 'Readiness is optional for the draw.' : 'Add an item or save gift preferences before marking yourself ready.'}</p>
        {canEdit && (
          <Button type="button" className="button button-secondary button-small" disabled={disabled || (!ready && !hasWishlistContent(draft))} loading={savingAction === 'readiness'} loadingLabel="Updating readiness"
            onClick={() => void mutate('readiness', () => setWishlistReadiness(event.id, revision, !ready), ready ? 'Readiness undone.' : 'You are marked ready.')}>
            {ready ? 'Undo Readiness' : 'Mark Ready'}
          </Button>
        )}
      </section>

      <section className="panel-section" aria-label="Wishlist items">
        <h3>Wishlist items</h3>
        {!draft.items.length && <p>Your wishlist has no items yet.</p>}
        <ul className="panel-list wishlist-items">{draft.items.map((item) => (
          <li key={item.id}>
            <div>
              <strong>{item.name}</strong>
              <p>{estimatedPrice.format(item.estimatedPrice)} · {preferenceLabels[item.preference]} preference</p>
              {item.description && <p>{item.description}</p>}
              {item.productUrl && <ButtonLink className="text-button" href={item.productUrl} target="_blank" rel="noopener noreferrer">View product</ButtonLink>}
              {item.estimatedPrice > budget && <p className="wishlist-warning">Above the event budget.</p>}
            </div>
            {canEdit && <div className="invite-actions">
              <Button className="text-button" type="button" onClick={() => edit(item)} disabled={disabled} aria-label={`Edit ${item.name}`}>Edit</Button>
              <Button className="text-button" type="button" onClick={() => void deleteItem(item)} disabled={disabled} loading={savingAction === `delete:${item.id}`} loadingLabel={`Deleting ${item.name}`} aria-label={`Delete ${item.name}`}>Delete</Button>
            </div>}
          </li>
        ))}</ul>
        {canEdit && (editing || draft.items.length < wishlistLimits.items) && (
          <form className="panel-form" key={editing?.id ?? 'new'} aria-label={editing ? 'Edit wishlist item' : 'Add wishlist item'} onSubmit={submitItem}>
            <label>Item name<input ref={itemName} name="name" defaultValue={editing?.name} placeholder="e.g. A cozy mystery novel" maxLength={wishlistLimits.name} pattern=".*\S.*" required disabled={disabled} /></label>
            <label>Description<textarea name="description" rows={2} maxLength={wishlistLimits.description} defaultValue={editing?.description} disabled={disabled} /></label>
            <div className="form-grid">
              <label>Estimated price (₹)<input name="estimatedPrice" type="number" min="0" max={wishlistLimits.price} step="0.01" value={price} onChange={(change) => setPrice(change.target.value)} required disabled={disabled} /></label>
              <label>Preference<select name="preference" defaultValue={editing?.preference ?? 'medium'} disabled={disabled}>{wishlistPreferenceLevels.map((level) => <option value={level} key={level}>{preferenceLabels[level]}</option>)}</select></label>
            </div>
            {Number(price) > budget && <p className="wishlist-warning">This item exceeds the event budget of {formatBudget(budget)}.</p>}
            <label>Product URL (optional)<input name="productUrl" type="url" maxLength={wishlistLimits.url} defaultValue={editing?.productUrl} disabled={disabled} /></label>
            <div className="invite-actions">
              <Button className="button button-primary button-small" type="submit" disabled={disabled} loading={savingAction === 'item'} loadingLabel={editing ? 'Saving wishlist item' : 'Adding wishlist item'}>{editing ? 'Save Item' : 'Add Item'}</Button>
              {editing && <Button type="button" className="text-button" onClick={() => edit()} disabled={disabled}>Cancel Edit</Button>}
            </div>
          </form>
        )}
        {canEdit && !editing && draft.items.length >= wishlistLimits.items && <p>You have reached the {wishlistLimits.items}-item limit.</p>}
      </section>

      <section className="panel-section" aria-label="Gift preferences">
        <h3>Gift preferences</h3>
        {canEdit ? (
          <form className="panel-form" aria-label="Gift preferences" onSubmit={submitPreferences}>
            <label>General gift preferences<textarea name="preferences" rows={2} maxLength={wishlistLimits.note} defaultValue={draft.preferences} disabled={disabled} /></label>
            <label>Interests<textarea name="interests" rows={2} maxLength={wishlistLimits.note} defaultValue={draft.interests} disabled={disabled} /></label>
            <label>Items to avoid<textarea name="avoid" rows={2} maxLength={wishlistLimits.note} defaultValue={draft.avoid} disabled={disabled} /></label>
            <Button className="button button-secondary button-small" type="submit" disabled={disabled} loading={savingAction === 'preferences'} loadingLabel="Saving gift preferences">Save Preferences</Button>
          </form>
        ) : <dl className="wishlist-notes">
          <div><dt>General gift preferences</dt><dd>{draft.preferences || 'None added'}</dd></div>
          <div><dt>Interests</dt><dd>{draft.interests || 'None added'}</dd></div>
          <div><dt>Items to avoid</dt><dd>{draft.avoid || 'None added'}</dd></div>
        </dl>}
      </section>
    </div>
  );
}

export function Wishlist({ events, initialId, onViewEvent }: { events: Exchange[]; initialId?: string; onViewEvent: (id: string) => void }) {
  const [id, setId] = useState(initialId ?? events[0]?.id);
  const event = events.find((item) => item.id === (id ?? events[0]?.id));
  if (!events.length) return <p className="field-hint">Join or create an event to start a private wishlist.</p>;
  return (
    <div className="panel-stack">
      <label className="panel-label">Event<select value={event?.id ?? ''} onChange={(change) => setId(change.target.value)}>
        {!event && <option value="" disabled>Choose an event</option>}
        {events.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      {event && <>
        <Button type="button" className="text-button panel-submit" onClick={() => onViewEvent(event.id)}>Back to Event</Button>
        <WishlistEditor key={event.id} event={event} />
      </>}
    </div>
  );
}
