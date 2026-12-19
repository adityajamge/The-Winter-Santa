import { useEffect, useState, type ReactNode } from 'react';
import { Check, Gift, Package, Truck } from 'lucide-react';
import { giftStatuses, type GiftDirection, type GiftProgress, type GiftState, type GiftStatusUpdate } from '../../../backend/src/exchanges-contract';
import { Button } from '../components/Button';
import { EventsApiError, loadGiftProgress, updateGiftStatus } from './events-api';
import { formatGiftStatus, giftNoticeText, type Exchange } from './model';

const updatedDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function GiftProgressCard({ direction, state, canEdit, disabled, saving, onUpdate }: {
  direction: GiftDirection; state: GiftState; canEdit: boolean; disabled: boolean; saving: boolean; onUpdate: (direction: GiftDirection, status: GiftStatusUpdate['status'], revision: number) => void;
}) {
  const step = giftStatuses.indexOf(state.status);
  const next: GiftStatusUpdate['status'] | undefined = direction === 'outgoing'
    ? state.status === 'PENDING' ? 'PURCHASED' : state.status === 'PURCHASED' ? 'SHIPPED' : undefined
    : state.status === 'SHIPPED' ? 'RECEIVED' : undefined;
  const labels = { PURCHASED: 'Mark Purchased', SHIPPED: 'Mark Shipped', RECEIVED: 'Confirm Receipt' };
  return <section className="gift-tracking-card" aria-label={direction === 'outgoing' ? 'Outgoing gift' : 'Incoming gift'}>
    <div className="gift-tracking-heading"><h3>{direction === 'outgoing' ? <Package size={19} /> : <Gift size={19} />} {direction === 'outgoing' ? 'Outgoing gift' : 'Incoming gift'}</h3>
      <span className={`event-status gift-status-${state.status.toLowerCase()}`}>{formatGiftStatus(state.status)}</span></div>
    <p className="field-hint">{direction === 'outgoing' ? 'Gift for your assigned recipient' : 'Gift from your Secret Santa'}</p>
    <ol className="gift-tracking-steps" aria-label={`${direction} gift progress`}>{giftStatuses.map((status, index) => <li key={status} className={index <= step ? 'gift-step-complete' : ''} aria-current={index === step ? 'step' : undefined}><span className="gift-step-marker" aria-hidden="true">{index < step ? <Check size={15} /> : index + 1}</span>{formatGiftStatus(status)}</li>)}</ol>
    {state.updatedAt && <p className="field-hint">Updated {updatedDate.format(new Date(state.updatedAt))}</p>}
    {state.status === 'RECEIVED' && <p className="gift-tracking-complete"><Check size={17} /> Gift received</p>}
    {canEdit && next && <Button className="button button-primary button-small panel-submit" disabled={disabled} loading={saving} loadingLabel={`Updating ${direction} gift`} onClick={() => onUpdate(direction, next, state.revision)}>
      {next === 'SHIPPED' ? <Truck size={17} /> : next === 'RECEIVED' ? <Check size={17} /> : <Gift size={17} />}{labels[next]}
    </Button>}
  </section>;
}

export function GiftTracking({ event, onChange, renderLayout }: { event: Exchange; onChange: () => void; renderLayout?: (tracking: ReactNode, aggregate: ReactNode) => ReactNode }) {
  const [progress, setProgress] = useState<GiftProgress>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<GiftDirection>();
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setError('');
    loadGiftProgress(event.id, request.signal).then((current) => {
      if (!request.signal.aborted) setProgress((previous) => !previous || current.trackingRevision >= previous.trackingRevision ? current : previous);
    }).catch((failure: unknown) => {
      if (!request.signal.aborted) { setError(failure instanceof Error ? failure.message : 'Could not load gift tracking.'); setProgress(undefined); }
    }).finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [event.id, event.status, event.assignmentVersion, event.giftRevision, refresh]);

  const current = progress && progress.assignmentVersion >= (event.assignmentVersion ?? 1) && progress.trackingRevision >= (event.giftRevision ?? 0) ? progress : undefined;

  async function update(direction: GiftDirection, status: GiftStatusUpdate['status'], revision: number) {
    if (!current || loading || saving || !current.canEdit || event.status !== 'active') return;
    const message = status === 'RECEIVED' ? 'Confirm that you have received your gift?' : `Mark your outgoing gift as ${status.toLowerCase()}?`;
    if (!window.confirm(message)) return;
    setSaving(direction);
    setError('');
    setFeedback('');
    try {
      const updated = await updateGiftStatus(event.id, { direction, status, revision, assignmentVersion: current.assignmentVersion });
      setProgress((previous) => !previous || updated.trackingRevision >= previous.trackingRevision ? updated : previous);
      setFeedback(`Gift marked ${status.toLowerCase()}.`);
      onChange();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update the gift. Try again.');
      if (failure instanceof EventsApiError && (failure.status === 409 || failure.status === 404)) onChange();
      if (failure instanceof EventsApiError && failure.status === 404) setProgress(undefined);
    } finally { setSaving(undefined); }
  }

  const tracking = <section className="panel-section gift-tracking-panel" aria-label="Gift exchange tracking">
    <h3><Truck size={19} /> Gift exchange tracking</h3>
    {loading && <p role="status">Updating gift progress…</p>}
    {error && <><p role="alert" className="form-error">{error}</p><Button className="text-button panel-submit" disabled={loading} onClick={() => setRefresh((value) => value + 1)}>Refresh Gift Tracking</Button></>}
    {feedback && <p role="status" className="field-hint">{feedback}</p>}
    {current && <>
      {!current.canEdit && <p className="field-hint">Gift tracking is read-only for this event.</p>}
      {current.warnings.map((warning) => <p className="panel-note" role="status" key={`${warning.direction}:${warning.revision}`}>{giftNoticeText(warning)} Review the previous gift before making further purchases or deliveries.</p>)}
      <div className="gift-tracking-pair">
        <GiftProgressCard direction="outgoing" state={current.outgoing} canEdit={current.canEdit && event.status === 'active'} disabled={loading || Boolean(saving)} saving={saving === 'outgoing'} onUpdate={update} />
        <GiftProgressCard direction="incoming" state={current.incoming} canEdit={current.canEdit && event.status === 'active'} disabled={loading || Boolean(saving)} saving={saving === 'incoming'} onUpdate={update} />
      </div>
      {current.history.length > 0 && <section className="panel-section" aria-label="Your previous gift history">
        <h3>Previous gift history</h3>
        <ul className="panel-list gift-history-list">{current.history.map((entry) => <li key={`${entry.assignmentVersion}:${entry.direction}`}>
          <strong>{entry.direction === 'outgoing' ? 'Outgoing gift' : 'Incoming gift'} · {formatGiftStatus(entry.status)}</strong>
          <p>Assignment changed {updatedDate.format(new Date(entry.archivedAt))}</p>
        </li>)}</ul>
      </section>}
    </>}
  </section>;
  const aggregate = current?.aggregate && <section className="panel-section gift-aggregate-card" aria-label="Aggregate gift exchange progress">
    <div className="gift-tracking-heading"><h3><Gift size={21} /> Event gift progress</h3><p>{current.aggregate.RECEIVED} of {current.aggregate.total} gifts received</p></div>
    <dl className="event-facts gift-aggregate-grid">{giftStatuses.map((status) => <div key={status} className={`gift-status-${status.toLowerCase()}`}><dt>{formatGiftStatus(status)}</dt><dd>{current.aggregate![status]}</dd></div>)}</dl>
    <progress className="gift-tracking-progress" max={Math.max(1, current.aggregate.total)} value={current.aggregate.RECEIVED} aria-label="Event gifts received" />
  </section>;
  return renderLayout ? renderLayout(tracking, aggregate) : <>{tracking}{aggregate}</>;
}
