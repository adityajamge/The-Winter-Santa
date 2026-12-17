import { getCurrentUser } from 'aws-amplify/auth';
import { Gift } from 'lucide-react';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { InvitationPreview } from '../../../backend/src/exchanges-contract';
import santaCap from '../assets/santa-cap.png';
import { hasCognitoConfiguration } from '../configure-amplify';
import { EventsApiError, joinInvitation, loadInvitation } from '../dashboard/events-api';
import { RegistrationBadge } from '../dashboard/Lifecycle';
import { formatBudget } from '../dashboard/model';
import { formatInvitationDrawDate, formatInvitationExpiry, invitationAuthPath, readInvitationToken } from '../invitation-link';
import '../dashboard/dashboard.css';
import './invite.css';

function InvitationContent({ token }: { token?: string }) {
  const [invitation, setInvitation] = useState<InvitationPreview>();
  const [pageError, setPageError] = useState(token ? '' : 'This invitation link is invalid.');
  const [signedIn, setSignedIn] = useState<boolean>();
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [checking, setChecking] = useState(Boolean(token));

  useEffect(() => {
    if (!token) return;
    const request = new AbortController();
    loadInvitation(token, request.signal).then((data) => {
      if (!request.signal.aborted) setInvitation(data);
    }).catch((error: Error) => {
      if (!request.signal.aborted) setPageError(error.message);
    }).finally(() => {
      if (!request.signal.aborted) setChecking(false);
    });
    return () => request.abort();
  }, [token, refresh]);

  useEffect(() => {
    let mounted = true;
    const session = hasCognitoConfiguration ? getCurrentUser().then(() => true, () => false) : Promise.resolve(false);
    session.then((authenticated) => { if (mounted) setSignedIn(authenticated); });
    return () => { mounted = false; };
  }, []);

  function checkRegistration() {
    setChecking(true);
    setRefresh((current) => current + 1);
  }

  async function join() {
    if (!token || joining || checking || invitation?.registrationState === 'closed') return;
    setJoining(true);
    setJoinError('');
    try {
      const eventId = await joinInvitation(token);
      window.location.replace(`/dashboard?${new URLSearchParams({ event: eventId })}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not join the event. Try again.';
      if (error instanceof EventsApiError && error.status === 401) setSignedIn(false);
      if (error instanceof EventsApiError && (error.status === 404 || error.status === 410)) setPageError(message);
      else setJoinError(message);
      if (error instanceof EventsApiError && error.status === 409) checkRegistration();
      setJoining(false);
    }
  }

  if (pageError) return (
    <>
      <h1>Invitation unavailable</h1>
      <p role="alert">{pageError}</p>
      <a className="button button-secondary" href="/">Back to home</a>
    </>
  );
  if (!invitation || !token) return <p role="status">Loading invitation…</p>;

  return (
    <>
      <p className="invite-page-label"><Gift size={19} /> You’re invited</p>
      <h1>{invitation.name}</h1>
      <dl className="event-facts invite-page-facts">
        <div><dt>Gift budget</dt><dd>{formatBudget(invitation.budget)}</dd></div>
        <div><dt>Draw date</dt><dd><time dateTime={invitation.drawDate}>{formatInvitationDrawDate(invitation.drawDate)}</time></dd></div>
      </dl>
      <p className="field-hint">Invitation expires <time dateTime={invitation.expiresAt}>{formatInvitationExpiry(invitation.expiresAt)}</time>.</p>
      {invitation.registrationState === 'closed' && (
        <>
          <RegistrationBadge state="closed" />
          <p>The organizer has closed registration. You can use this link if registration reopens before it expires.</p>
          <div className="invite-actions">
            <button className="button button-secondary" type="button" disabled={checking} onClick={() => { setJoinError(''); checkRegistration(); }}>{checking ? 'Checking…' : 'Check Again'}</button>
            <a className="text-button" href="/">Back to home</a>
          </div>
        </>
      )}
      {invitation.registrationState === 'open' && joinError && <p className="form-error" role="alert">{joinError}</p>}
      {invitation.registrationState === 'open' && signedIn === undefined && <p role="status">Checking your sign-in…</p>}
      {invitation.registrationState === 'open' && signedIn === false && (
        <>
          <p>Sign in or create an account to accept the invitation.</p>
          <div className="invite-actions">
            <a className="button button-primary" href={invitationAuthPath(token, 'sign-in')}>Sign in</a>
            <a className="button button-secondary" href={invitationAuthPath(token, 'register')}>Create account</a>
          </div>
        </>
      )}
      {invitation.registrationState === 'open' && signedIn && (
        <div className="invite-actions">
          <button className="button button-primary" type="button" onClick={join} disabled={joining || checking}>{joining ? 'Joining…' : checking ? 'Checking…' : 'Join Event'}</button>
          {joining
            ? <button className="button button-secondary" type="button" disabled>Decline</button>
            : <a className="button button-secondary" href="/">Decline</a>}
        </div>
      )}
    </>
  );
}

function InvitationPage() {
  const [token, setToken] = useState(readInvitationToken);
  useEffect(() => {
    const syncToken = () => setToken(readInvitationToken());
    window.addEventListener('hashchange', syncToken);
    return () => window.removeEventListener('hashchange', syncToken);
  }, []);

  return (
    <main className="invite-page">
      <a className="dashboard-auth-brand" href="/">
        <img src={santaCap} alt="" width="58" height="44" /> The Winter Santa
      </a>
      <section className="invite-page-card" aria-label="Event invitation">
        <InvitationContent key={token ?? 'invalid'} token={token} />
      </section>
    </main>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('The React root element is missing.');
createRoot(root).render(<StrictMode><InvitationPage /></StrictMode>);
