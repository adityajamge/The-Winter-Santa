import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Ban, CalendarDays, Check, Clock3, Ellipsis, Inbox, MessageSquare, Search, Send, Shield, UserRoundMinus, UserRoundPlus, Users, X } from 'lucide-react';
import type { Connection, ConnectionAction, ConnectionStatus } from '../../../backend/src/connections-contract';
import { Button } from '../components/Button';
import { changeConnection, discoverPeople, EventsApiError, loadConnections, loadParticipants } from './events-api';
import type { Exchange } from './model';
import './connections.css';

const tabs = [
  { id: 'friends', label: 'My Friends', icon: Users, status: 'connected' },
  { id: 'requests', label: 'Requests', icon: Inbox, status: 'incoming' },
  { id: 'sent', label: 'Sent', icon: Send, status: 'outgoing' },
  { id: 'discover', label: 'Discover People', icon: Search, status: undefined },
] as const;
type ConnectionTab = typeof tabs[number]['id'];
type RequestTab = 'incoming' | 'ignored' | 'blocked';
type ActiveAction = { id: string; action: ConnectionAction };
type SharedPerson = { id: string; name: string; events: { id: string; name: string }[] };

const menuActions: Partial<Record<ConnectionStatus, { action: ConnectionAction; label: string; icon: typeof Ban }[]>> = {
  none: [{ action: 'block', label: 'Block', icon: Ban }],
  incoming: [{ action: 'block', label: 'Block', icon: Ban }],
  outgoing: [{ action: 'block', label: 'Block', icon: Ban }],
  connected: [{ action: 'remove', label: 'Remove friend', icon: UserRoundMinus }, { action: 'block', label: 'Block', icon: Ban }],
  ignored: [{ action: 'block', label: 'Block', icon: Ban }],
};

function ConnectionMenu({ person, busy, onAction }: { person: Connection; busy?: ActiveAction; onAction: (action: ConnectionAction) => void }) {
  const actions = menuActions[person.status];
  const [open, setOpen] = useState(false);
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) { if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false); }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  if (!actions?.length) return null;
  return <div ref={container} className="connection-menu" onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }} onKeyDown={(event) => {
    if (event.key === 'Escape' && open) { setOpen(false); trigger.current?.focus(); }
  }}>
    <Button ref={trigger} className="connection-menu-trigger" aria-label={`Actions for ${person.name}`} aria-expanded={open} aria-controls={id} disabled={Boolean(busy)} loading={busy?.id === person.id && actions.some(({ action }) => action === busy.action)} loadingLabel={`Updating ${person.name}`} onClick={() => setOpen((current) => !current)}><Ellipsis size={21} /></Button>
    <div className="connection-menu-popup" hidden={!open} id={id} role="group" aria-label={`Actions for ${person.name}`}>{actions.map(({ action, label, icon: Icon }) => <Button key={action} className="connection-menu-item" disabled={Boolean(busy)} onClick={() => { setOpen(false); onAction(action); }}><Icon size={17} />{label}</Button>)}</div>
  </div>;
}

function relativeDate(value?: string) {
  if (!value) return 'Recently';
  const hours = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 3_600_000));
  if (!Number.isFinite(hours) || hours === 0) return 'Just now';
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

function ConnectionRow({ person, shared, busy, onAction, onMessage, discovery = false }: { person: Connection; shared?: SharedPerson; busy?: ActiveAction; discovery?: boolean; onAction: (person: Connection, action: ConnectionAction) => void; onMessage: (person: Connection) => void }) {
  const initials = person.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';
  const sharedCount = shared?.events.length ?? 0;
  const actionButton = (action: ConnectionAction, label: string, Icon: typeof Check, appearance = 'button-secondary') => <Button key={action} className={`button button-small ${appearance} connection-row-action`}
    disabled={Boolean(busy)} loading={busy?.id === person.id && busy.action === action} loadingLabel={`${label} for ${person.name}`} onClick={() => onAction(person, action)}><Icon size={17} aria-hidden="true" />{label}</Button>;
  return <article className="connection-row">
    <span className="connection-avatar" aria-hidden="true">{initials}</span>
    <div className="connection-person"><div className="connection-name"><h3>{person.name}</h3>{person.handle && <span>@{person.handle.replace(/^@/, '')}</span>}</div>
      <div className="connection-person-meta">
        {person.status === 'incoming' && <span>Wants to connect with you</span>}
        {person.status === 'outgoing' && <><span><Clock3 size={14} /> Request sent</span><span>{relativeDate(person.updatedAt)}</span></>}
        {person.status === 'ignored' && <span>Previously rejected</span>}
        {person.status === 'blocked' && <span>Blocked from connecting</span>}
        {sharedCount > 0 ? <span>{discovery && sharedCount === 1 ? <><CalendarDays size={14} /> Also in {shared?.events[0].name}</> : <><Users size={14} /> {sharedCount} shared {sharedCount === 1 ? 'event' : 'events'}</>}</span> : (person.status === 'connected' || person.status === 'none') && <span>Winter Santa community</span>}
      </div>
    </div>
    <div className="connection-row-actions">
      {person.status === 'connected' && <Button className="button button-small button-secondary connection-message-button" disabled={Boolean(busy)} aria-label={`Message ${person.name}`} onClick={() => onMessage(person)}><MessageSquare size={17} /> Message</Button>}
      {person.status === 'incoming' && <>{actionButton('accept', 'Accept', Check, 'connection-accept-button')}{actionButton('reject', 'Reject', X)}</>}
      {person.status === 'outgoing' && actionButton('cancel', 'Cancel Request', X)}
      {person.status === 'ignored' && <>{actionButton('request', 'Connect', UserRoundPlus, 'connection-connect-button')}{actionButton('dismiss', 'Dismiss', X)}</>}
      {person.status === 'blocked' && actionButton('unblock', 'Unblock', Shield)}
      {person.status === 'none' && actionButton('request', 'Connect', UserRoundPlus, 'connection-connect-button')}
      <ConnectionMenu person={person} busy={busy} onAction={(action) => onAction(person, action)} />
    </div>
  </article>;
}

function mergePerson(current: Connection[], person: Connection): Connection[] {
  const rest = current.filter((item) => item.id !== person.id);
  return person.status === 'none' ? rest : [person, ...rest];
}

function actionFeedback(person: Connection, action: ConnectionAction) {
  if (action === 'request') return person.status === 'connected' ? `You and ${person.name} are already friends.` : person.status === 'incoming' ? `${person.name} has already sent you a request. You can accept it.` : `Connection request sent to ${person.name}.`;
  const messages = { accept: `You are now connected with ${person.name}.`, reject: 'Connection request moved to Ignored.', cancel: 'Connection request cancelled.', remove: 'Friend removed.', block: `${person.name} is blocked from sending you connection requests.`, unblock: 'Account unblocked.', dismiss: 'Ignored request dismissed.' };
  return messages[action];
}

function matchesSearch(person: { name: string; handle?: string }, query: string) {
  const text = query.trim().toLowerCase().replace(/^@/, '');
  return !text || person.name.toLowerCase().includes(text) || Boolean(person.handle?.toLowerCase().includes(text));
}

export function ConnectionsPage({ signedIn, events, eventsLoaded, onMessage }: { signedIn: boolean; events: Exchange[]; eventsLoaded: boolean; onMessage: (friendId: string) => void }) {
  const [tab, setTab] = useState<ConnectionTab>('friends');
  const [requestTab, setRequestTab] = useState<RequestTab>('incoming');
  const [connections, setConnections] = useState<Connection[]>([]);
  const [loading, setLoading] = useState(signedIn);
  const [refresh, setRefresh] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [friendFilter, setFriendFilter] = useState('');
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Connection[]>();
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [sharedPeople, setSharedPeople] = useState<Record<string, SharedPerson>>({});
  const [sharedLoading, setSharedLoading] = useState(signedIn);
  const [busy, setBusy] = useState<ActiveAction>();
  const [feedback, setFeedback] = useState('');
  const [actionError, setActionError] = useState('');
  const pending = useRef(false);
  const localChanges = useRef(new Map<string, { person: Connection; at: number }>());
  const eventSignature = events.map(({ id, name, participants }) => `${id}:${name}:${participants}`).sort().join('|');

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
          for (const [id, change] of localChanges.current) {
            const remote = list.find((person) => person.id === id);
            if (Date.now() - change.at > 20_000 || remote?.revision === change.person.revision || (remote?.updatedAt && change.person.updatedAt && remote.updatedAt > change.person.updatedAt)) localChanges.current.delete(id);
            else list = mergePerson(list, change.person);
          }
          setConnections(list);
          setSearchResults((current) => current?.map((person) => list.find(({ id }) => id === person.id) ?? { ...person, status: 'none', revision: undefined }));
          setLoadError('');
        } catch (error) { if (!stopped) setLoadError(error instanceof Error ? error.message : 'Could not load your connections.'); }
        finally { if (!stopped) setLoading(false); }
      }
      if (!stopped) timer = window.setTimeout(poll, 15_000);
    }
    void poll();
    return () => { stopped = true; controller?.abort(); window.clearTimeout(timer); };
  }, [signedIn, refresh]);

  useEffect(() => {
    if (!signedIn || !eventsLoaded) return;
    const controller = new AbortController();
    async function loadSharedPeople() {
      setSharedLoading(true);
      const people: Record<string, SharedPerson> = {};
      for (let offset = 0; offset < events.length; offset += 4) {
        const results = await Promise.allSettled(events.slice(offset, offset + 4).map(async (event) => ({ event, roster: await loadParticipants(event.id, controller.signal) })));
        if (controller.signal.aborted) return;
        for (const result of results) if (result.status === 'fulfilled') {
          const { event, roster } = result.value;
          for (const person of roster.participants.filter((member) => !member.isYou)) {
            people[person.id] ??= { id: person.id, name: person.name, events: [] };
            people[person.id].events.push({ id: event.id, name: event.name });
          }
        }
      }
      if (!controller.signal.aborted) { setSharedPeople(people); setSharedLoading(false); }
    }
    void loadSharedPeople();
    return () => controller.abort();
  }, [signedIn, eventsLoaded, eventSignature]);

  async function search(submission: FormEvent) {
    submission.preventDefault();
    if (!signedIn || searching || query.trim().length < 2) return;
    setSearching(true);
    setSearchError('');
    setSearchResults(undefined);
    try {
      const result = await discoverPeople(query.trim());
      setSearchResults(result);
      setConnections((current) => result.filter((person) => person.status !== 'none').reduce(mergePerson, current));
    } catch (error) { setSearchError(error instanceof Error ? error.message : 'Could not search for people.'); }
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
      setSearchResults((current) => current?.map((item) => item.id === result.id ? result : item));
      setFeedback(actionFeedback(result, action));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not update the connection.');
      if (error instanceof EventsApiError && error.status === 409) setRefresh((value) => value + 1);
    } finally { pending.current = false; setBusy(undefined); }
  }

  const count = (status: ConnectionStatus) => connections.filter((person) => person.status === status).length;
  const filters: { status: RequestTab; label: string }[] = [{ status: 'incoming', label: 'Incoming' }, { status: 'ignored', label: 'Ignored' }, { status: 'blocked', label: 'Blocked' }];
  const byId = new Map(connections.map((person) => [person.id, person]));
  const suggestions: Connection[] = Object.values(sharedPeople).filter((person) => !byId.has(person.id) && matchesSearch(person, query)).map(({ id, name }) => ({ id, name, status: 'none' }));
  const discovered = [...new Map([...suggestions, ...(searchResults ?? [])].map((person) => [person.id, byId.get(person.id) ?? person])).values()].sort((a, b) => (sharedPeople[b.id]?.events.length ?? 0) - (sharedPeople[a.id]?.events.length ?? 0) || a.name.localeCompare(b.name));
  const displayed = tab === 'friends' ? connections.filter((person) => person.status === 'connected' && matchesSearch(person, friendFilter)) : tab === 'requests' ? connections.filter((person) => person.status === requestTab) : tab === 'sent' ? connections.filter((person) => person.status === 'outgoing') : discovered;
  const empty = tab === 'friends' ? friendFilter ? 'No matching friends' : 'No friends yet' : tab === 'requests' ? requestTab === 'incoming' ? 'No incoming requests' : requestTab === 'ignored' ? 'No ignored requests' : 'No blocked accounts' : tab === 'sent' ? 'No sent requests' : query ? 'No matching people' : 'Start discovering people';
  const emptyHint = tab === 'friends' ? friendFilter ? 'Try another friend’s name.' : 'Discover people and send your first connection request.' : tab === 'requests' ? 'New requests and account actions will appear here.' : tab === 'sent' ? 'Requests you send will appear here.' : query ? 'Try another name or email address.' : 'Find someone by name, username or email, or join an event to see suggestions.';

  return <section className="connections-page workspace-page content-width" aria-labelledby="connections-heading">
    <header className="workspace-header connections-header"><div><h1 id="connections-heading"><span className="workspace-section-icon"><Users size={30} /></span> Connections</h1><p>Your little Christmas community. Connect and keep in touch after the gift exchange.</p></div></header>
    {!signedIn ? <div className="workspace-card workspace-empty"><span className="workspace-empty-icon"><Users size={30} /></span><h2>Sign in to connect</h2><p>Sign in with your Winter Santa account to find friends and manage requests.</p></div> : <>
      <nav className="connection-tabs" aria-label="Connection sections">{tabs.map(({ id, label, icon: Icon, status }) => <Button key={id} className={`connection-tab${tab === id ? ' connection-tab-active' : ''}`} aria-pressed={tab === id} onClick={() => { setTab(id); setFeedback(''); setActionError(''); }}><Icon size={19} />{label}{status && <span className={`connection-tab-count${status !== 'connected' ? ' connection-count-alert' : ''}`}>{count(status)}</span>}</Button>)}</nav>
      {feedback && <p className="connection-feedback" role="status"><Check size={19} />{feedback}</p>}
      {actionError && <p className="form-error connection-action-error" role="alert">{actionError}</p>}
      <section className="workspace-card connection-content-card">
        <header className="connection-content-header">
          <div className="connection-section-title">
            {tab === 'friends' && <><Users size={27} /><div><h2>My Friends ({count('connected')})</h2></div></>}
            {tab === 'requests' && <><Inbox size={27} /><div><h2>Connection Requests ({count('incoming')})</h2></div></>}
            {tab === 'sent' && <><Send size={27} /><div><h2>Sent Requests ({count('outgoing')})</h2><p>Connection requests you've sent. You can cancel them anytime.</p></div></>}
            {tab === 'discover' && <><UserRoundPlus size={27} /><div><h2>Discover People</h2><p>Find and connect with participants from your events and the community.</p></div></>}
          </div>
          {tab === 'friends' && <div className="connection-search-input connection-friend-filter"><Search size={18} /><input type="search" aria-label="Search friends" placeholder="Search friends…" value={friendFilter} onChange={(change) => setFriendFilter(change.target.value)} /></div>}
          {tab === 'requests' && <div className="connection-request-tabs" aria-label="Request filters">{filters.map(({ status, label }) => <Button key={status} className={`connection-request-tab${requestTab === status ? ' connection-request-active' : ''}`} aria-pressed={requestTab === status} onClick={() => setRequestTab(status)}>{label} {status === 'incoming' && `(${count(status)})`}</Button>)}</div>}
        </header>
        {tab === 'discover' && <form className="connection-search-form" onSubmit={(submission) => void search(submission)}><label className="visually-hidden" htmlFor="connection-query">Search by name, username or email</label><div className="connection-search-input"><Search size={20} aria-hidden="true" /><input id="connection-query" type="search" value={query} maxLength={254} placeholder="Search by name, username or email…" onChange={(change) => { setQuery(change.target.value); setSearchResults(undefined); setSearchError(''); }} disabled={searching} /></div><Button className="button button-primary" type="submit" disabled={query.trim().length < 2} loading={searching} loadingLabel="Searching for people"><Search size={18} /> Search</Button></form>}
        {searchError && tab === 'discover' && <p className="form-error" role="alert">{searchError}</p>}
        {loading && tab !== 'discover' && <p className="field-hint" role="status">Loading connections…</p>}
        {sharedLoading && tab === 'discover' && <p className="field-hint" role="status">Finding people from your events…</p>}
        {loadError && <div className="connection-action-error"><p role="alert" className="form-error">{loadError}</p><Button className="text-button" onClick={() => { setLoading(true); setRefresh((current) => current + 1); }}>Try again</Button></div>}
        {displayed.length > 0 ? <div className="connection-list">{displayed.map((person) => <ConnectionRow key={person.id} person={person} shared={sharedPeople[person.id]} busy={busy} discovery={tab === 'discover'} onAction={(target, action) => void apply(target, action)} onMessage={(target) => onMessage(target.id)} />)}</div> : !loading && !loadError && !(tab === 'discover' && (sharedLoading || searching)) && <div className="workspace-empty connection-empty"><span className="workspace-empty-icon">{tab === 'discover' ? <Search size={30} /> : tab === 'requests' ? <Inbox size={30} /> : tab === 'sent' ? <Send size={30} /> : <Users size={30} />}</span><h2>{empty}</h2><p>{emptyHint}</p>{tab === 'friends' && !friendFilter && <Button className="button button-primary button-small" onClick={() => setTab('discover')}><UserRoundPlus size={18} /> Discover People</Button>}</div>}
      </section>
    </>}
  </section>;
}
