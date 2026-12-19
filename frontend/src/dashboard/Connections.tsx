import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Ban, Check, Clock3, Search, Shield, UserRoundCheck, UserRoundMinus, UserRoundPlus, Users, X } from 'lucide-react';
import type { Connection, ConnectionAction, ConnectionStatus } from '../../../backend/src/connections-contract';
import { Button } from '../components/Button';
import { changeConnection, EventsApiError, loadConnections, searchConnection } from './events-api';
import './connections.css';

const tabs = [
  { status: 'connected', label: 'Friends', icon: Users, empty: 'No friends yet', hint: 'Find someone by email or connect from an event.' },
  { status: 'incoming', label: 'Received', icon: UserRoundPlus, empty: 'No incoming requests', hint: 'New connection requests will appear here.' },
  { status: 'outgoing', label: 'Sent', icon: Clock3, empty: 'No sent requests', hint: 'Your pending requests will appear here.' },
  { status: 'blocked', label: 'Blocked', icon: Shield, empty: 'No blocked accounts', hint: 'Accounts you block cannot send you connection requests.' },
] as const;
type ConnectionTab = typeof tabs[number]['status'];
type ActiveAction = { id: string; action: ConnectionAction };

const actionsByStatus: Record<ConnectionStatus, { action: ConnectionAction; label: string; icon: typeof Check; primary?: boolean }[]> = {
  none: [{ action: 'request', label: 'Connect', icon: UserRoundPlus, primary: true }, { action: 'block', label: 'Block', icon: Ban }],
  incoming: [{ action: 'accept', label: 'Accept', icon: Check, primary: true }, { action: 'reject', label: 'Reject', icon: X }, { action: 'block', label: 'Block', icon: Ban }],
  outgoing: [{ action: 'cancel', label: 'Cancel request', icon: X }, { action: 'block', label: 'Block', icon: Ban }],
  connected: [{ action: 'remove', label: 'Remove friend', icon: UserRoundMinus }, { action: 'block', label: 'Block', icon: Ban }],
  blocked: [{ action: 'unblock', label: 'Unblock', icon: Shield }],
};

const statusLabels: Record<ConnectionStatus, string> = { none: 'Not connected', incoming: 'Request received', outgoing: 'Request sent', connected: 'Connected', blocked: 'Blocked' };

function ConnectionCard({ person, busy, onAction }: { person: Connection; busy?: ActiveAction; onAction: (person: Connection, action: ConnectionAction) => void }) {
  const initials = person.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';
  return <article className="connection-card">
    <span className="connection-avatar" aria-hidden="true">{initials}</span>
    <div className="connection-person"><h3>{person.name}</h3><span className={`connection-status connection-status-${person.status}`}>{person.status === 'connected' && <UserRoundCheck size={14} />}{statusLabels[person.status]}</span></div>
    <div className="connection-card-actions">{actionsByStatus[person.status].map(({ action, label, icon: Icon, primary }) => <Button key={action} className={`button button-small ${primary ? 'button-primary' : 'button-secondary'}${action === 'block' ? ' connection-block-button' : ''}`}
      disabled={Boolean(busy)} loading={busy?.id === person.id && busy.action === action} loadingLabel={`${label} for ${person.name}`} onClick={() => onAction(person, action)}><Icon size={17} aria-hidden="true" />{label}</Button>)}</div>
  </article>;
}

function mergePerson(current: Connection[], person: Connection): Connection[] {
  const rest = current.filter((item) => item.id !== person.id);
  return person.status === 'none' ? rest : [person, ...rest];
}

function actionFeedback(person: Connection, action: ConnectionAction) {
  if (action === 'request') return person.status === 'connected' ? `You and ${person.name} are already friends.` : person.status === 'incoming' ? `${person.name} has already sent you a request. You can accept it.` : `Connection request sent to ${person.name}.`;
  const messages = { accept: `You are now connected with ${person.name}.`, reject: 'Connection request rejected.', cancel: 'Connection request cancelled.', remove: 'Friend removed.', block: `${person.name} is blocked from sending you connection requests.`, unblock: 'Account unblocked.' };
  return messages[action];
}

export function ConnectionsPage({ signedIn }: { signedIn: boolean }) {
  const [tab, setTab] = useState<ConnectionTab>('connected');
  const [connections, setConnections] = useState<Connection[]>([]);
  const [loading, setLoading] = useState(signedIn);
  const [refresh, setRefresh] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [email, setEmail] = useState('');
  const [searchResult, setSearchResult] = useState<Connection | null>();
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [busy, setBusy] = useState<ActiveAction>();
  const [feedback, setFeedback] = useState('');
  const [actionError, setActionError] = useState('');
  const pending = useRef(false);
  const localChanges = useRef(new Map<string, { person: Connection; at: number }>());

  useEffect(() => {
    if (!signedIn) return;
    let stopped = false;
    let timer: number | undefined;
    let controller: AbortController | undefined;
    async function poll() {
      if (stopped) return;
      if (document.visibilityState === 'visible') {
        controller = new AbortController();
        try {
          let list = await loadConnections(controller.signal);
          if (stopped) return;
          // Keep a just-written result visible while the DynamoDB list index catches up.
          for (const [id, change] of localChanges.current) {
            const remote = list.find((person) => person.id === id);
            if (Date.now() - change.at > 20_000 || remote?.revision === change.person.revision || (remote?.updatedAt && change.person.updatedAt && remote.updatedAt > change.person.updatedAt)) {
              localChanges.current.delete(id);
            } else list = mergePerson(list, change.person);
          }
          setConnections(list);
          setSearchResult((current) => current ? list.find(({ id }) => id === current.id) ?? { ...current, status: 'none', revision: undefined } : current);
          setLoadError('');
        } catch (error) {
          if (!stopped) setLoadError(error instanceof Error ? error.message : 'Could not load your connections.');
        } finally { if (!stopped) setLoading(false); }
      }
      if (!stopped) timer = window.setTimeout(poll, 15_000);
    }
    void poll();
    return () => { stopped = true; controller?.abort(); window.clearTimeout(timer); };
  }, [signedIn, refresh]);

  async function search(submission: FormEvent) {
    submission.preventDefault();
    if (!signedIn || searching || !email.trim()) return;
    setSearching(true);
    setSearchError('');
    setSearchResult(undefined);
    try {
      const result = await searchConnection(email.trim());
      setSearchResult(result);
      if (result && result.status !== 'none') setConnections((current) => mergePerson(current, result));
    } catch (error) { setSearchError(error instanceof Error ? error.message : 'Could not find that account.'); }
    finally { setSearching(false); }
  }

  async function apply(person: Connection, action: ConnectionAction) {
    if (pending.current) return;
    if (action === 'block' && !window.confirm(`Block ${person.name} from sending connection requests? This will also remove any existing connection.`)) return;
    if (action === 'remove' && !window.confirm(`Remove ${person.name} from your friends?`)) return;
    pending.current = true;
    setBusy({ id: person.id, action });
    setActionError('');
    setFeedback('');
    try {
      const result = await changeConnection({ targetId: person.id, action, revision: person.revision });
      localChanges.current.set(result.id, { person: result, at: Date.now() });
      setConnections((current) => mergePerson(current, result));
      setSearchResult((current) => current?.id === result.id ? result : current);
      setFeedback(actionFeedback(result, action));
      if (action === 'request' && result.status === 'outgoing') setTab('outgoing');
      if (action === 'accept') setTab('connected');
      if (action === 'block') setTab('blocked');
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not update the connection.');
      if (error instanceof EventsApiError && error.status === 409) setRefresh((value) => value + 1);
    } finally { pending.current = false; setBusy(undefined); }
  }

  const activeTab = tabs.find(({ status }) => status === tab)!;
  const filtered = connections.filter((person) => person.status === tab);
  const displayedResult = searchResult && (connections.find(({ id }) => id === searchResult.id) ?? searchResult);

  return <section className="connections-page workspace-page content-width" aria-labelledby="connections-heading">
    <header className="workspace-header connections-header"><div><h1 id="connections-heading"><span className="workspace-section-icon"><Users size={30} /></span> My Connections</h1><p>Find friends, send connection requests, and keep in touch beyond your gift exchange.</p></div></header>
    {!signedIn ? <div className="workspace-card workspace-empty"><span className="workspace-empty-icon"><Users size={30} /></span><h2>Sign in to connect</h2><p>Sign in with your Winter Santa account to find friends and manage requests.</p></div> : <>
      <section className="workspace-card connection-search-card">
        <div className="connection-search-heading"><span className="workspace-section-icon"><UserRoundPlus size={25} /></span><div><h2>Find a friend</h2><p>Enter the email address they used to register.</p></div></div>
        <form className="connection-search-form" onSubmit={(submission) => void search(submission)}><label className="visually-hidden" htmlFor="connection-email">Friend's email address</label><div className="connection-search-input"><Search size={20} aria-hidden="true" /><input id="connection-email" type="email" value={email} maxLength={254} placeholder="friend@example.com" onChange={(change) => { setEmail(change.target.value); setSearchResult(undefined); setSearchError(''); }} disabled={searching} required /></div><Button className="button button-primary" type="submit" loading={searching} loadingLabel="Searching for friend"><Search size={18} /> Find Friend</Button></form>
        {searchError && <p className="form-error" role="alert">{searchError}</p>}
        {searchResult === null && <p className="connection-empty-search" role="status">No available account matches this email address.</p>}
        {displayedResult && <ConnectionCard person={displayedResult} busy={busy} onAction={(person, action) => void apply(person, action)} />}
      </section>
      {feedback && <p className="connection-feedback" role="status"><Check size={19} />{feedback}</p>}
      {actionError && <p className="form-error connection-action-error" role="alert">{actionError}</p>}
      <nav className="connection-tabs" aria-label="Connection sections">{tabs.map(({ status, label, icon: Icon }) => <Button key={status} className={`connection-tab${tab === status ? ' connection-tab-active' : ''}`} aria-pressed={tab === status} onClick={() => setTab(status)}><Icon size={19} />{label}<span>{connections.filter((person) => person.status === status).length}</span></Button>)}</nav>
      {loading && <p className="field-hint" role="status">Loading connections…</p>}
      {loadError && <div className="connection-action-error"><p role="alert" className="form-error">{loadError}</p><Button className="text-button" onClick={() => { setLoading(true); setRefresh((current) => current + 1); }}>Try again</Button></div>}
      {filtered.length > 0 ? <div className="connection-list">{filtered.map((person) => <ConnectionCard key={person.id} person={person} busy={busy} onAction={(target, action) => void apply(target, action)} />)}</div> : !loading && !loadError && <div className="workspace-card workspace-empty connection-empty"><span className="workspace-empty-icon"><activeTab.icon size={31} /></span><h2>{activeTab.empty}</h2><p>{activeTab.hint}</p></div>}
    </>}
  </section>;
}
