import { Copy, MessageCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Invitation } from '../../../backend/src/exchanges-contract';
import { formatInvitationDrawDate, formatInvitationExpiry, invitationPath } from '../invitation-link';
import { issueInvitation, revokeInvitation } from './events-api';
import { formatBudget, type Exchange } from './model';

function InvitationLink({ event }: { event: Exchange }) {
  const [invitation, setInvitation] = useState<Invitation>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    const request = new AbortController();
    issueInvitation(event.id, false, request.signal).then((link) => {
      if (!request.signal.aborted) setInvitation(link);
    }).catch((failure: Error) => {
      if (!request.signal.aborted) setError(failure.message);
    }).finally(() => {
      if (!request.signal.aborted) setBusy(false);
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
    setBusy(true);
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
      setBusy(false);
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
            <button type="button" className="button button-primary button-small" onClick={copyLink} disabled={busy}><Copy size={16} /> Copy Link</button>
            {!busy && <a className="button button-secondary button-small" href={`https://wa.me/?text=${encodeURIComponent(shareMessage)}`} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} /> Share via WhatsApp</a>}
          </div>
          <div className="invite-actions">
            <button type="button" className="text-button" onClick={() => changeLink('regenerate')} disabled={busy}>Regenerate Link</button>
            <button type="button" className="text-button" onClick={() => changeLink('revoke')} disabled={busy}>Revoke Link</button>
          </div>
          <p className="field-hint">Regenerating or revoking disables the current link.</p>
        </>
      )}
      {!invitation && !busy && <button type="button" className="button button-primary button-small" onClick={() => changeLink('generate')}>Generate Link</button>}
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
