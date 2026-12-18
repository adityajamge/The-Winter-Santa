import { Button, ButtonLink } from '../components/Button';
import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { ArrowRight, CalendarDays, Check, Gift, Heart, Pencil, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { hasWishlistContent, wishlistLimits, wishlistPreferenceLevels, type WishlistDraft, type WishlistItem, type WishlistView } from '../../../backend/src/exchanges-contract';
import { EventsApiError, loadWishlist, saveWishlist, setWishlistReadiness } from './events-api';
import { formatBudget, type Exchange } from './model';
import { Skeleton } from './Loading';
import { EventStatusBadge } from './Lifecycle';
import emptyGift from '../assets/wishlist-empty-gift.png';
import './wishlist.css';

const estimatedPrice = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const preferenceLabels = { high: 'High', medium: 'Medium', low: 'Low' };
type WishlistAction = 'readiness' | 'item' | 'preferences' | `delete:${string}`;
type WishlistTab = 'items' | 'preferences';

function WishlistLoading({ message, includePicker = false }: { message: string; includePicker?: boolean }) {
  return (
    <div className="wishlist-loading-layout panel-stack" aria-busy="true">
      <p className="visually-hidden" role="status">{message}</p>
      {includePicker && <div className="workspace-card wishlist-event-picker" aria-hidden="true"><div className="wishlist-picker-skeleton"><Skeleton className="wishlist-skeleton-label" /><Skeleton className="wishlist-skeleton-field" /></div><Skeleton className="wishlist-skeleton-button" /></div>}
      <div className="workspace-card wishlist-overview" aria-hidden="true">
        <div className="wishlist-overview-skeleton"><Skeleton className="wishlist-skeleton-icon" /><div><Skeleton className="wishlist-skeleton-label" /><Skeleton className="wishlist-skeleton-value" /></div></div>
        <div className="wishlist-overview-skeleton"><Skeleton className="wishlist-skeleton-icon" /><div><Skeleton className="wishlist-skeleton-label" /><Skeleton className="wishlist-skeleton-value" /></div><Skeleton className="wishlist-skeleton-button" /></div>
      </div>
      <div className="wishlist-tab-rail" aria-hidden="true"><Skeleton className="wishlist-skeleton-tab" /><Skeleton className="wishlist-skeleton-tab" /></div>
      <div className="workspace-card wishlist-loading-card" aria-hidden="true"><Skeleton className="wishlist-skeleton-art" /><Skeleton className="wishlist-skeleton-title" /><Skeleton className="wishlist-skeleton-label" /><Skeleton className="wishlist-skeleton-button" /></div>
    </div>
  );
}

function WishlistEditor({ event }: { event: Exchange }) {
  const [wishlist, setWishlist] = useState<WishlistView>();
  const [tab, setTab] = useState<WishlistTab>('items');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<WishlistItem>();
  const [price, setPrice] = useState('');
  const [savingAction, setSavingAction] = useState<WishlistAction>();
  const saving = Boolean(savingAction);
  const [checking, setChecking] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [preferencesVersion, setPreferencesVersion] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(false);
  const itemName = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const request = new AbortController();
    loadWishlist(event.id, request.signal).then((data) => {
      if (!request.signal.aborted) {
        setWishlist(data);
        setPreferencesVersion(refresh);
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

  useEffect(() => { if (formOpen && tab === 'items') itemName.current?.focus(); }, [formOpen, editing?.id, tab]);

  function reload() {
    setChecking(true);
    setFormOpen(false);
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
    setError('');
    setEditing(item);
    setPrice(item ? String(item.estimatedPrice) : '');
    setFormOpen(true);
  }

  function closeForm() {
    setError('');
    setFormOpen(false);
    setEditing(undefined);
    setPrice('');
  }

  if (checking && !wishlist && !error) return <WishlistLoading message="Loading your private wishlist…" />;
  if (!wishlist) return <div className="workspace-card panel-stack"><p className="form-error" role="alert">{error}</p><Button type="button" className="text-button panel-submit" loading={checking} loadingLabel="Reloading wishlist" onClick={reload}>Try again</Button></div>;

  const { revision, budget, canEdit, ready, ...draft } = wishlist;
  const disabled = saving || checking || retry;
  const canAddItem = canEdit && draft.items.length < wishlistLimits.items;
  const hasContent = hasWishlistContent(draft);
  const showItemForm = formOpen && canEdit && Boolean(editing || canAddItem);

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
      closeForm();
    }
  }

  async function deleteItem(item: WishlistItem) {
    if (disabled || !window.confirm(`Delete ${item.name} from your wishlist?`)) return;
    if (await save(`delete:${item.id}`, { ...draft, items: draft.items.filter(({ id }) => id !== item.id) }, 'Wishlist item deleted.') && editing?.id === item.id) closeForm();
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
    <div className="wishlist-editor panel-stack" aria-busy={saving}>
      <div className="workspace-card wishlist-overview">
        <div className="wishlist-budget"><span className="workspace-section-icon"><Gift size={28} aria-hidden="true" /></span><div><p>Private wishlist · Event budget</p><strong>{formatBudget(budget)}</strong></div></div>
        <section className="wishlist-readiness" aria-label="Readiness">
          <div className={`wishlist-progress${ready ? ' wishlist-progress-ready' : ''}`} role="progressbar" aria-label="Wishlist readiness" aria-valuemin={0} aria-valuemax={100} aria-valuenow={ready ? 100 : 0}><span>{ready ? '100%' : '0%'}</span></div>
          <div className="wishlist-readiness-copy"><h3 className={`wishlist-ready-status${ready ? ' wishlist-ready' : ''}`}>{ready ? 'Ready for the draw' : 'Pending readiness'}</h3>
            <p>{!canEdit ? 'This event’s wishlist and readiness are read-only.' : hasContent ? 'Readiness is optional for the draw.' : 'Add gift items or preferences before marking yourself ready.'}</p>
          </div>
          {canEdit && (
            <Button type="button" className={`button ${ready ? 'button-secondary' : 'button-primary'} wishlist-ready-button`} disabled={disabled || (!ready && !hasContent)} loading={savingAction === 'readiness'} loadingLabel="Updating readiness"
              onClick={() => void mutate('readiness', () => setWishlistReadiness(event.id, revision, !ready), ready ? 'Readiness undone.' : 'You are marked ready.')}>
              {!ready && <Check size={19} aria-hidden="true" />}{ready ? 'Undo Readiness' : 'Mark Ready'}
            </Button>
          )}
        </section>
      </div>
      {saving && <p role="status" className="field-hint">Saving your wishlist…</p>}
      {feedback && <p role="status" className="field-hint">{feedback}</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
      {retry && <Button type="button" className="text-button" loading={checking} loadingLabel="Reloading wishlist" onClick={reload}>Reload Wishlist</Button>}

      <div className="wishlist-tab-rail" role="group" aria-label="Wishlist sections">
        <Button className={`wishlist-tab${tab === 'items' ? ' wishlist-tab-active' : ''}`} aria-pressed={tab === 'items'} onClick={() => setTab('items')}><Gift size={21} aria-hidden="true" /> Wishlist Items <span className="wishlist-tab-count">{draft.items.length}</span></Button>
        <Button className={`wishlist-tab${tab === 'preferences' ? ' wishlist-tab-active' : ''}`} aria-pressed={tab === 'preferences'} onClick={() => setTab('preferences')}><SlidersHorizontal size={21} aria-hidden="true" /> Gift Preferences</Button>
      </div>

      <div className="wishlist-tab-content">
        <section className="workspace-card wishlist-tab-panel wishlist-items-card" aria-label="Wishlist items" hidden={tab !== 'items'}>
          {draft.items.length > 0 && <header className="wishlist-card-heading"><h2><Gift size={22} aria-hidden="true" /> Wishlist items</h2>{canAddItem && !formOpen && <Button className="button button-primary button-small" disabled={disabled} onClick={() => edit()}><Plus size={19} aria-hidden="true" /> Add Wishlist Item</Button>}</header>}
          {draft.items.length === 0 && !showItemForm && (
            <div className="wishlist-empty-state">
              <img src={emptyGift} alt="" width="600" height="400" />
              <h2>Your wishlist is empty</h2>
              <p>{canEdit ? 'Add gift ideas you’d love to receive for this exchange.' : 'This exchange is read-only.'}</p>
              {canAddItem && <Button className="button button-primary" disabled={disabled} onClick={() => edit()}><Plus size={22} aria-hidden="true" /> Add Wishlist Item</Button>}
            </div>
          )}
          {draft.items.length > 0 && <ul className="wishlist-items">{draft.items.map((item) => (
            <li key={item.id}>
              <span className="wishlist-item-icon"><Gift size={23} aria-hidden="true" /></span>
              <div className="wishlist-item-details">
                <div className="wishlist-item-heading"><h3>{item.name}</h3><span className="wishlist-item-price">{estimatedPrice.format(item.estimatedPrice)}</span><span className={`wishlist-preference preference-${item.preference}`}>{preferenceLabels[item.preference]} preference</span></div>
                {item.description && <p>{item.description}</p>}
                {item.productUrl && <ButtonLink className="text-button" href={item.productUrl} target="_blank" rel="noopener noreferrer">View product <ArrowRight size={15} aria-hidden="true" /></ButtonLink>}
                {item.estimatedPrice > budget && <p className="wishlist-warning">Above the event budget.</p>}
              </div>
              {canEdit && <div className="wishlist-item-actions">
                <Button className="wishlist-item-action" type="button" onClick={() => edit(item)} disabled={disabled} aria-label={`Edit ${item.name}`}><Pencil size={17} aria-hidden="true" /> Edit</Button>
                <Button className="wishlist-item-action wishlist-item-delete" type="button" onClick={() => void deleteItem(item)} disabled={disabled} loading={savingAction === `delete:${item.id}`} loadingLabel={`Deleting ${item.name}`} aria-label={`Delete ${item.name}`}><Trash2 size={17} aria-hidden="true" /> Delete</Button>
              </div>}
            </li>
          ))}</ul>}
          {showItemForm && (
            <form className="panel-form wishlist-add-form" key={editing?.id ?? 'new'} aria-label={editing ? 'Edit wishlist item' : 'Add wishlist item'} onSubmit={submitItem}>
              <h2>{editing ? 'Edit wishlist item' : 'Add a gift idea'}</h2>
              <div className="form-grid wishlist-form-grid">
                <label className="wishlist-wide-field">Item name<input ref={itemName} name="name" defaultValue={editing?.name} placeholder="e.g. A cozy mystery novel" maxLength={wishlistLimits.name} pattern=".*\S.*" required disabled={disabled} /></label>
                <label className="wishlist-wide-field">Description<textarea name="description" rows={2} maxLength={wishlistLimits.description} defaultValue={editing?.description} disabled={disabled} /></label>
                <label>Estimated price (₹)<input name="estimatedPrice" type="number" min="0" max={wishlistLimits.price} step="0.01" value={price} onChange={(change) => setPrice(change.target.value)} required disabled={disabled} /></label>
                <label>Preference<select name="preference" defaultValue={editing?.preference ?? 'medium'} disabled={disabled}>{wishlistPreferenceLevels.map((level) => <option value={level} key={level}>{preferenceLabels[level]}</option>)}</select></label>
                {Number(price) > budget && <p className="wishlist-warning wishlist-wide-field">This item exceeds the event budget of {formatBudget(budget)}.</p>}
                <label className="wishlist-wide-field">Product URL (optional)<input name="productUrl" type="url" maxLength={wishlistLimits.url} defaultValue={editing?.productUrl} disabled={disabled} /></label>
              </div>
              <div className="wishlist-form-actions">
                <Button type="button" className="button button-secondary" onClick={closeForm} disabled={disabled}>Cancel</Button>
                <Button className="button button-primary" type="submit" disabled={disabled} loading={savingAction === 'item'} loadingLabel={editing ? 'Saving wishlist item' : 'Adding wishlist item'}>{editing ? 'Save Item' : 'Add Item'}</Button>
              </div>
            </form>
          )}
          {canEdit && !editing && draft.items.length >= wishlistLimits.items && <p className="field-hint">You have reached the {wishlistLimits.items}-item limit.</p>}
        </section>

        <section className="workspace-card wishlist-tab-panel wishlist-preferences-card" aria-label="Gift preferences" hidden={tab !== 'preferences'}>
          <header className="wishlist-card-heading"><h2><SlidersHorizontal size={22} aria-hidden="true" /> Gift preferences</h2></header>
          {canEdit ? (
            <form key={preferencesVersion} className="panel-form wishlist-preferences-form" aria-label="Gift preferences" onSubmit={submitPreferences}>
              <div className="form-grid wishlist-form-grid">
                <label className="wishlist-wide-field">General gift preferences<textarea name="preferences" rows={3} maxLength={wishlistLimits.note} defaultValue={draft.preferences} disabled={disabled} placeholder="Favorite colours, styles or types of gifts" /></label>
                <label>Interests<textarea name="interests" rows={4} maxLength={wishlistLimits.note} defaultValue={draft.interests} disabled={disabled} placeholder="Hobbies, interests or activities" /></label>
                <label>Items to avoid<textarea name="avoid" rows={4} maxLength={wishlistLimits.note} defaultValue={draft.avoid} disabled={disabled} placeholder="Things you already own or do not like" /></label>
              </div>
              <div className="wishlist-form-actions"><Button className="button button-primary" type="submit" disabled={disabled} loading={savingAction === 'preferences'} loadingLabel="Saving gift preferences"><Check size={19} aria-hidden="true" /> Save Preferences</Button></div>
            </form>
          ) : <dl className="wishlist-notes">
            <div className="wishlist-wide-field"><dt>General gift preferences</dt><dd>{draft.preferences || 'None added'}</dd></div>
            <div><dt>Interests</dt><dd>{draft.interests || 'None added'}</dd></div>
            <div><dt>Items to avoid</dt><dd>{draft.avoid || 'None added'}</dd></div>
          </dl>}
        </section>
      </div>
    </div>
  );
}

type WishlistPageProps = {
  events: Exchange[];
  loading: boolean;
  loaded: boolean;
  feedback: ReactNode;
  selectedId?: string;
  onSelect: (id: string) => void;
  onViewEvent: (id: string) => void;
  onBrowseEvents: (event: MouseEvent<HTMLAnchorElement>) => void;
};

export function WishlistPage({ events, loading, loaded, feedback, selectedId, onSelect, onViewEvent, onBrowseEvents }: WishlistPageProps) {
  const event = events.find((item) => item.id === (selectedId ?? events[0]?.id));
  return (
    <section className="workspace-page wishlist-page content-width" aria-labelledby="wishlist-heading">
      <header className="workspace-header">
        <div className="wishlist-intro"><h1 id="wishlist-heading"><span className="wishlist-title-icon"><Heart aria-hidden="true" /></span> My Wishlist</h1><p>Save private gift ideas and preferences for each of your exchanges.</p></div>
        <ButtonLink className="button button-secondary wishlist-events-link" href="/app/my-events" onClick={onBrowseEvents}><CalendarDays size={20} aria-hidden="true" /> My Events</ButtonLink>
      </header>
      {feedback}
      {loading ? <WishlistLoading message="Loading your events…" includePicker /> : events.length > 0 ? (
        <div className="panel-stack">
          <div className="workspace-card wishlist-event-picker">
            <label className="panel-label">Choose an event
              <select value={event?.id ?? ''} onChange={(change) => onSelect(change.target.value)}>
                {!event && <option value="" disabled>Choose an event</option>}
                {events.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            {event && <div className="wishlist-event-actions"><EventStatusBadge status={event.status} /><span className="wishlist-event-divider" aria-hidden="true" /><Button type="button" className="wishlist-view-event" onClick={() => onViewEvent(event.id)}>View Event <ArrowRight size={20} aria-hidden="true" /></Button></div>}
          </div>
          {event ? <WishlistEditor key={event.id} event={event} /> : <p className="field-hint">Select an event to open its wishlist.</p>}
        </div>
      ) : loaded && <div className="workspace-card workspace-empty"><span className="workspace-empty-icon"><Heart size={31} /></span><h2>No wishlists yet</h2><p>Join or create an event to start a private wishlist.</p><ButtonLink className="button button-primary" href="/app/my-events" onClick={onBrowseEvents}>Go to My Events <ArrowRight size={18} /></ButtonLink></div>}
    </section>
  );
}
