import { Button, ButtonLink } from '../components/Button';
import { Copy, MessageCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Invitation } from '../../../backend/src/exchanges-contract';
import { formatInvitationDrawDate, formatInvitationExpiry, invitationPath } from '../invitation-link';
import { issueInvitation, revokeInvitation } from './events-api';
import { formatBudget, type Exchange } from './model';

function InvitationLink({ event }: { event: Exchange }) {
  const [invitation, setInvitation] = useState<Invitation>();
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState<'generate' | 'regenerate' | 'revoke'>();
  const busy = loading || Boolean(action);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    const request = new AbortController();
    issueInvitation(event.id, false, request.signal).then((link) => {
      if (!request.signal.aborted) setInvitation(link);
    }).catch((failure: Error) => {
      if (!request.signal.aborted) setError(failure.message);
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [event.id]);

  useEffect(() => {
    if (!invitation) return;
    const remaining = new Date(invitation.expiresAt).getTime() - Date.now();
    const timer = window.setTimeout(() => {
      setInvitation(undefined);
      setFeedback('Invitation link expired.');
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [invitation]);

  async function changeLink(action: 'generate' | 'regenerate' | 'revoke') {
    if (busy) return;
    setAction(action);
    setError('');
    setFeedback('');
    try {
      if (action === 'revoke') {
        await revokeInvitation(event.id);
        setInvitation(undefined);
        setFeedback('Invitation link revoked.');
      } else {
        setInvitation(await issueInvitation(event.id, action === 'regenerate'));
        setFeedback('Invitation link ready.');
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update the invitation. Try again.');
    } finally {
      setAction(undefined);
    }
  }

  const link = invitation ? new URL(invitationPath(invitation.token), window.location.origin).href : undefined;
  const expires = invitation && formatInvitationExpiry(invitation.expiresAt);
  const shareMessage = [
    `You’re invited to ${event.name} on The Winter Santa!`,
    `The gift budget is ${formatBudget(event.budget)}.`,
    `The draw is on ${formatInvitationDrawDate(event.drawDate)}.`,
    `Invitation expires ${expires}.`,
    link,
  ].join('\n');

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setFeedback('Invitation link copied.');
    } catch {
      setFeedback('Select the invitation link to copy it.');
    }
  }

  return (
    <>
      {invitation && link && (
        <>
          <label className="panel-label">Invitation link<input value={link} readOnly onFocus={(event) => event.currentTarget.select()} /></label>
          <p className="field-hint">Anyone with the link can join before <time dateTime={invitation.expiresAt}>{expires}</time> while the event is open.</p>
          <div className="invite-actions">
            <Button type="button" className="button button-primary button-small" onClick={copyLink} disabled={busy}><Copy size={16} /> Copy Link</Button>
            {!busy && <ButtonLink className="button button-secondary button-small" href={`https://wa.me/?text=${encodeURIComponent(shareMessage)}`} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} /> Share via WhatsApp</ButtonLink>}
          </div>
          <div className="invite-actions">
            <Button type="button" className="text-button" onClick={() => changeLink('regenerate')} disabled={busy} loading={action === 'regenerate'} loadingLabel="Regenerating invitation link">Regenerate Link</Button>
            <Button type="button" className="text-button" onClick={() => changeLink('revoke')} disabled={busy} loading={action === 'revoke'} loadingLabel="Revoking invitation link">Revoke Link</Button>
          </div>
          <p className="field-hint">Regenerating or revoking disables the current link.</p>
        </>
      )}
      {!invitation && !loading && <Button type="button" className="button button-primary button-small" onClick={() => changeLink('generate')} disabled={busy} loading={action === 'generate'} loadingLabel="Generating invitation link">Generate Link</Button>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {busy && <p className="field-hint" role="status">Updating invitation link…</p>}
      {feedback && <p className="field-hint" role="status">{feedback}</p>}
    </>
  );
}

export function Invite({ events, initialId }: { events: Exchange[]; initialId?: string }) {
  const [id, setId] = useState(initialId ?? events[0]?.id ?? '');
  const event = events.find((item) => item.id === id) ?? events[0];
  if (!event) return <p className="field-hint">Open registration for a scheduled event you organize to share an invitation link.</p>;

  return (
    <div className="panel-stack">
      <label className="panel-label">Event<select value={event.id} onChange={(selection) => setId(selection.target.value)}>
        {events.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select></label>
      <InvitationLink key={event.id} event={event} />
    </div>
  );
}
