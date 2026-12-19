import { Button, ButtonLink } from './components/Button';
import { Snowfall } from './components/Snowfall';
import { lazy, Suspense, useEffect, useRef, useState, type MouseEvent } from 'react';
import { ArrowRight, Bell, CalendarDays, Check, Gift, Heart, House, Link2, Menu, MessageSquare, Plus, Snowflake, Sparkle, Sparkles, UserRound, UserRoundPlus, Users, X, type LucideIcon } from 'lucide-react';
import type { CreateExchangeRequest, GiftNotice, RecipientDetails } from '../../backend/src/exchanges-contract';
import santaCap from './assets/santa-cap.png';
import { CreateEvent, Notifications, Panel } from './dashboard/Panels';
import { ConciergePage, type RecipientGiftContext } from './dashboard/Concierge';
import { Invite } from './dashboard/Invite';
import { EventStatusBadge } from './dashboard/Lifecycle';
import { EventDashboard, EventDashboardState } from './dashboard/EventDashboard';
import { WishlistPage } from './dashboard/Wishlist';
import { MyEventsPage } from './dashboard/MyEvents';
import { ConnectionsPage } from './dashboard/Connections';
import { MessagesPage } from './dashboard/Messages';
import { AccountMenu } from './dashboard/AccountMenu';
import { EventSkeletons, ProfileLoading, Skeleton } from './dashboard/Loading';
import { legacyPhotoUrl, useAccountProfile } from './dashboard/profile-api';
import { EventsApiError, loadEvent, loadEvents, saveEvent } from './dashboard/events-api';
import { eventArtwork, giftIdeas, initialEvents, type Exchange } from './dashboard/model';

const ProfilePage = lazy(() => import('./dashboard/Profile').then((module) => ({ default: module.ProfilePage })));

const titles = {
  create: 'Create Event', events: 'My Events', wishlist: 'My Wishlist',
  concierge: 'AI Gift Concierge', messages: 'Event Chats', profile: 'Profile', connections: 'Connections',
  notifications: 'Notifications', invite: 'Invite Friends',
};

type PanelView = keyof typeof titles | 'event';
type PanelState = { view: Exclude<PanelView, 'profile' | 'events' | 'wishlist' | 'concierge' | 'connections' | 'messages' | 'event'>; id?: string };

const dashboardRoute = '/app/dashboard';
const profileRoute = '/app/profile';
const eventsRoute = '/app/my-events';
const eventRoute = '/app/event';
const wishlistRoute = '/app/wishlist';
const conciergeRoute = '/app/ai-gift-concierge';
const connectionsRoute = '/app/connections';
const messagesRoute = '/app/messages';
const pageRoutes = { events: eventsRoute, wishlist: wishlistRoute, profile: profileRoute, concierge: conciergeRoute, connections: connectionsRoute, messages: messagesRoute } as const;
type AppRoute = typeof dashboardRoute | typeof eventRoute | typeof pageRoutes[keyof typeof pageRoutes];

function currentAppRoute(): AppRoute {
  const path = window.location.pathname.replace(/\/$/, '').replace(/\.html$/, '');
  if ((path === '/dashboard' || path === dashboardRoute || path === eventsRoute) && new URLSearchParams(window.location.search).has('event')) return eventRoute;
  return path === profileRoute || path === eventsRoute || path === eventRoute || path === wishlistRoute || path === conciergeRoute || path === connectionsRoute || path === messagesRoute ? path : dashboardRoute;
}

function wishlistEventFromUrl() {
  return currentAppRoute() === wishlistRoute ? new URLSearchParams(window.location.search).get('event') ?? undefined : undefined;
}

function messagesFriendFromUrl() {
  return currentAppRoute() === messagesRoute ? new URLSearchParams(window.location.search).get('friend') ?? undefined : undefined;
}

function eventFromUrl() {
  return currentAppRoute() === eventRoute ? new URLSearchParams(window.location.search).get('event') ?? undefined : undefined;
}

function eventSectionFromUrl(): 'overview' | 'chat' | 'championship' {
  const tab = new URLSearchParams(window.location.search).get('tab');
  return currentAppRoute() === eventRoute && (tab === 'chat' || tab === 'championship') ? tab : 'overview' as const;
}

function giftNoticeKey(eventId: string, notice: GiftNotice) {
  return `${eventId}:${notice.kind}:${notice.direction}`;
}

const navigation = [
  { view: 'events', label: 'My Events', icon: CalendarDays },
  { view: 'wishlist', label: 'Wishlist', icon: Heart },
  { view: 'concierge', label: 'AI Gift Concierge', icon: Sparkles },
  { view: 'messages', label: 'Messages', icon: MessageSquare },
  { view: 'connections', label: 'Connections', icon: Users },
  { view: 'profile', label: 'Profile', icon: UserRound },
] satisfies { view: keyof typeof pageRoutes; label: string; icon: LucideIcon }[];

const quickActions = [
  { view: 'create', label: 'Create Event', icon: Gift },
  { view: 'events', label: 'My Events', icon: CalendarDays },
  { view: 'wishlist', label: 'Update Wishlist', icon: Heart },
  { view: 'messages', label: 'Messages', icon: MessageSquare },
  { view: 'invite', label: 'Invite Friends', icon: Link2 },
] satisfies { view: PanelView; label: string; icon: LucideIcon }[];

function EventCard({ event, onView }: { event: Exchange; onView: () => void }) {
  return (
    <article className="event-card data-reveal">
      <div className="event-art"><img src={event.image} alt="" width="450" height="450" loading="lazy" decoding="async" /></div>
      <div className="event-card-body">
        <h3 title={event.name}>{event.name}</h3>
        <p><Users size={17} /> {event.participants} {event.participants === 1 ? 'participant' : 'participants'}</p>
        {event.status === 'scheduled' && <p className="event-registration">Registration {event.registrationState}</p>}
        {event.recipientChange && <p className="event-registration">Your assignment changed</p>}
        <div className="event-card-actions">
          <EventStatusBadge status={event.status} />
          <Button type="button" className="event-view" aria-label={`View ${event.name}`} onClick={onView}>View <ArrowRight size={16} /></Button>
        </div>
      </div>
    </article>
  );
}

export default function App({ email, onSignOut, signingOut = false }: { email?: string; onSignOut?: () => void; signingOut?: boolean }) {
  const signedIn = Boolean(onSignOut);
  const account = useAccountProfile(signedIn);
  const [route, setRoute] = useState(currentAppRoute);
  const [wishlistEventId, setWishlistEventId] = useState(wishlistEventFromUrl);
  const [eventId, setEventId] = useState(eventFromUrl);
  const [messagesFriendId, setMessagesFriendId] = useState(messagesFriendFromUrl);
  const [eventSection, setEventSection] = useState(eventSectionFromUrl);
  const [eventRequest, setEventRequest] = useState<{ id: string; status: 'loading' | 'ready' | 'error'; message?: string }>();
  const [eventRetry, setEventRetry] = useState(0);
  const showingProfile = route === profileRoute;
  const showingDashboard = route === dashboardRoute;
  const [events, setEvents] = useState<Exchange[]>(() => signedIn ? [] : initialEvents);
  const [eventsStatus, setEventsStatus] = useState<'loading' | 'ready' | 'error'>(signedIn ? 'loading' : 'ready');
  const [eventsLoaded, setEventsLoaded] = useState(!signedIn);
  const [eventsRefresh, setEventsRefresh] = useState(0);
  const [eventsRetrying, setEventsRetrying] = useState(false);
  const [notificationUnread, setNotificationUnread] = useState(true);
  const [seenRecipientChanges, setSeenRecipientChanges] = useState<Record<string, number>>({});
  const [seenGiftNotices, setSeenGiftNotices] = useState<Record<string, number>>({});
  const [seenChampionshipNotices, setSeenChampionshipNotices] = useState<Record<string, number>>({});
  const [panel, setPanel] = useState<PanelState>();
  const panelRef = useRef(panel);
  panelRef.current = panel;
  const [giftContext, setGiftContext] = useState<RecipientGiftContext>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const menuButton = useRef<HTMLButtonElement>(null);
  const dashboardLink = useRef<HTMLAnchorElement>(null);
  const pendingIndex = useRef(new Set<string>());
  const liveEvents = events.some((event) => event.status === 'active' || (event.status === 'scheduled' && event.registrationState === 'closed'));

  useEffect(() => {
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, []);

  useEffect(() => {
    function onHistoryChange() {
      setRoute(currentAppRoute());
      setWishlistEventId(wishlistEventFromUrl());
      setEventId(eventFromUrl());
      setMessagesFriendId(messagesFriendFromUrl());
      setEventSection(eventSectionFromUrl());
      setGiftContext(undefined);
      setPanel(undefined);
      setMenuOpen(false);
    }
    window.addEventListener('popstate', onHistoryChange);
    return () => window.removeEventListener('popstate', onHistoryChange);
  }, []);

  useEffect(() => {
    const title = route === profileRoute ? 'My Profile' : route === eventsRoute ? 'My Events' : route === eventRoute ? 'Event Dashboard' : route === wishlistRoute ? 'Wishlist' : route === conciergeRoute ? 'AI Gift Concierge' : route === connectionsRoute ? 'Connections' : route === messagesRoute ? 'Messages' : 'Dashboard';
    document.title = `${title} | The Winter Santa`;
  }, [route]);

  useEffect(() => {
    if (menuOpen) dashboardLink.current?.focus();
  }, [menuOpen]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!signedIn) return;
    const request = new AbortController();
    loadEvents(request.signal).then(async (saved) => {
      if (request.signal.aborted) return;
      const loadedIds = new Set(saved.map((exchange) => exchange.id));
      const pending = [...pendingIndex.current];
      const unindexed = pending.filter((id) => !loadedIds.has(id));
      const verified = new Map<string, Exchange>();
      const inaccessible = await Promise.all(unindexed.map(async (id) => {
        try {
          verified.set(id, await loadEvent(id, request.signal));
        } catch (error) {
          if (error instanceof EventsApiError && error.status === 404) return id;
        }
      }));
      if (request.signal.aborted) return;
      for (const id of [...loadedIds, ...inaccessible]) if (id) pendingIndex.current.delete(id);
      const stillPending = new Set(pendingIndex.current);
      setEvents((current) => [...current.filter((exchange) => stillPending.has(exchange.id)).map((event) => verified.get(event.id) ?? event), ...saved]);
      setEventsLoaded(true);
      setEventsStatus('ready');
      setEventsRetrying(false);
    }).catch(() => {
      if (!request.signal.aborted) {
        setEventsStatus('error');
        setEventsRetrying(false);
      }
    });
    return () => request.abort();
  }, [eventsRefresh, signedIn]);

  useEffect(() => {
    if (!signedIn || !liveEvents) return;
    const refreshVisible = () => { if (document.visibilityState === 'visible') setEventsRefresh((current) => current + 1); };
    const timer = window.setInterval(refreshVisible, 12_000);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refreshVisible); };
  }, [signedIn, liveEvents]);

  useEffect(() => {
    if (!giftContext || !eventsLoaded) return;
    const event = events.find(({ id }) => id === giftContext.eventId);
    if (!event || (event.recipientChange?.version ?? 0) > giftContext.assignmentVersion) {
      setGiftContext(undefined);
      setNotice('Your assignment changed or is unavailable. Open the event to review your recipient.');
    }
  }, [events, eventsLoaded, giftContext]);

  useEffect(() => {
    if (route === eventRoute && eventId && window.location.pathname !== eventRoute) {
      const params = new URLSearchParams({ event: eventId, ...(eventSection !== 'overview' && { tab: eventSection }) });
      window.history.replaceState(null, '', `${eventRoute}?${params}`);
    }
    const requestedId = route === eventRoute ? eventId : route === wishlistRoute ? wishlistEventId : undefined;
    if (!signedIn || !requestedId) return;

    const request = new AbortController();
    setEventRequest({ id: requestedId, status: 'loading' });
    loadEvent(requestedId, request.signal).then((event) => {
      if (request.signal.aborted) return;
      pendingIndex.current.add(event.id);
      setEvents((current) => [event, ...current.filter((item) => item.id !== event.id)]);
      setEventRequest({ id: requestedId, status: 'ready' });
    }).catch((error: unknown) => {
      if (request.signal.aborted) return;
      setEventRequest({ id: requestedId, status: 'error', message: error instanceof Error ? error.message : 'Could not load the event.' });
      if (error instanceof EventsApiError && error.status === 404) {
        pendingIndex.current.delete(requestedId);
        setEvents((current) => current.filter((item) => item.id !== requestedId));
      }
    });
    return () => request.abort();
  }, [signedIn, route, eventId, eventSection, wishlistEventId, eventRetry]);

  function refreshEvents() {
    setEventsStatus('loading');
    setEventsRefresh((current) => current + 1);
  }

  function retryEvents() {
    setEventsRetrying(true);
    refreshEvents();
  }

  function navigatePage(nextRoute: AppRoute, eventId?: string, section: 'overview' | 'chat' | 'championship' = 'overview', friendId?: string) {
    const target = (nextRoute === wishlistRoute || nextRoute === eventRoute) && eventId ? `${nextRoute}?${new URLSearchParams({ event: eventId, ...(nextRoute === eventRoute && section !== 'overview' && { tab: section }) })}`
      : nextRoute === messagesRoute && friendId ? `${nextRoute}?${new URLSearchParams({ friend: friendId })}` : nextRoute;
    if (window.location.pathname + window.location.search + window.location.hash !== target) window.history.pushState(null, '', target);
    setRoute(nextRoute);
    setWishlistEventId(nextRoute === wishlistRoute ? eventId : undefined);
    setEventId(nextRoute === eventRoute ? eventId : undefined);
    setMessagesFriendId(nextRoute === messagesRoute ? friendId : undefined);
    setEventSection(nextRoute === eventRoute ? section : 'overview');
    setGiftContext(undefined);
    setPanel(undefined);
    setMenuOpen(false);
    if (signedIn && eventsStatus !== 'loading' && (nextRoute === eventsRoute || nextRoute === wishlistRoute || nextRoute === messagesRoute) && route !== nextRoute) refreshEvents();
    window.scrollTo(0, 0);
  }

  function followPage(event: MouseEvent<HTMLAnchorElement>, route: AppRoute) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigatePage(route);
  }

  function openPanel(view: PanelView, id?: string) {
    setMenuOpen(false);
    if (view === 'event') {
      navigatePage(id ? eventRoute : eventsRoute, id);
      return;
    }
    if (view === 'profile' || view === 'events' || view === 'wishlist' || view === 'concierge' || view === 'connections' || view === 'messages') {
      navigatePage(pageRoutes[view], id);
      return;
    }
    if (showingProfile && view !== 'notifications') navigatePage(dashboardRoute);
    if (view === 'notifications') {
      setNotificationUnread(false);
      setSeenRecipientChanges((current) => ({ ...current, ...Object.fromEntries(events.filter((event) => event.recipientChange).map((event) => [event.id, event.recipientChange!.version])) }));
      setSeenGiftNotices((current) => ({ ...current, ...Object.fromEntries(events.flatMap((event) => (event.giftNotices ?? []).map((notice) => [giftNoticeKey(event.id, notice), notice.revision]))) }));
      setSeenChampionshipNotices((current) => ({ ...current, ...Object.fromEntries(events.filter(event => event.championshipNotice).map(event => [event.id, event.championshipNotice!.revision])) }));
    }
    if (signedIn && eventsStatus !== 'loading' && view === 'invite') refreshEvents();
    setPanel({ view, id });
  }

  function selectMessagesFriend(id: string) {
    setMessagesFriendId(id);
    window.history.replaceState(null, '', `${messagesRoute}?${new URLSearchParams({ friend: id })}`);
  }

  function selectWishlistEvent(id: string) {
    setWishlistEventId(id);
    window.history.replaceState(null, '', `${wishlistRoute}?${new URLSearchParams({ event: id })}`);
  }

  function viewWishlistEvent(id: string) {
    navigatePage(eventRoute, id);
  }

  function closeMenu() {
    setMenuOpen(false);
    menuButton.current?.focus();
  }

  async function createEvent({ requestId, ...fields }: CreateExchangeRequest) {
    const exchange: Exchange = signedIn ? await saveEvent({ requestId, ...fields }) : {
      ...fields, id: requestId, participants: 1, status: 'scheduled', registrationState: 'open', exclusions: 0,
      image: eventArtwork[events.length % eventArtwork.length], isOrganizer: false,
    };
    if (signedIn) pendingIndex.current.add(exchange.id);
    setEvents((current) => [exchange, ...current.filter((item) => item.id !== exchange.id)]);
    if (panelRef.current === panel) navigatePage(eventRoute, exchange.id);
    setNotice(signedIn ? 'Event saved to My Events.' : 'Event created for this session.');
  }

  function leaveEvent(id: string) {
    pendingIndex.current.delete(id);
    setEvents((current) => current.filter((event) => event.id !== id));
    setPanel((current) => current?.id === id ? undefined : current);
    if (eventId === id) navigatePage(eventsRoute);
    setNotice('You left the event.');
    refreshEvents();
  }

  function applyLifecycle(event: Exchange) {
    setEvents((current) => current.map((item) => item.id === event.id ? event : item));
    refreshEvents();
  }

  function openRecipientConcierge(recipient: RecipientDetails, eventId: string) {
    navigatePage(conciergeRoute);
    setGiftContext({ eventId, assignmentVersion: recipient.assignmentVersion, budget: recipient.budget, interests: recipient.wishlist.interests, preferences: recipient.wishlist.preferences, avoid: recipient.wishlist.avoid });
  }

  const selectedEvent = events.find((event) => event.id === eventId);
  const inviteableEvents = events.filter((event) => event.isOrganizer && event.status === 'scheduled' && event.registrationState === 'open');
  const scheduledEvents = events.filter((event) => event.status === 'scheduled');
  const changedAssignments = events.filter((event) => event.recipientChange);
  const giftEvents = events.filter((event) => event.giftNotices?.length);
  const championshipEvents = events.filter(event => event.championshipNotice);
  const newAssignments = changedAssignments.filter((event) => event.recipientChange!.version > (seenRecipientChanges[event.id] ?? 0)).length;
  const newGiftNotices = giftEvents.reduce((count, event) => count + (event.giftNotices ?? []).filter((notice) => notice.revision > (seenGiftNotices[giftNoticeKey(event.id, notice)] ?? -1)).length, 0);
  const newChampionshipNotices = championshipEvents.filter(event => event.championshipNotice!.revision > (seenChampionshipNotices[event.id] ?? 0)).length;
  const unreadNotifications = (notificationUnread ? scheduledEvents.length : 0) + newAssignments + newGiftNotices + newChampionshipNotices;
  const panelTitle = panel && titles[panel.view];
  const fullName = [account.attributes?.given_name?.trim(), account.attributes?.family_name?.trim()].filter(Boolean).join(' ') || account.attributes?.name?.trim();
  const firstName = signedIn ? account.attributes?.given_name?.trim() || fullName?.split(/\s+/)[0] || 'Friend' : 'Aditya';
  const profileName = signedIn ? fullName || (account.attributes ? account.attributes.email || email : undefined) || 'Your account' : 'Aditya Jamge';
  const profileInitials = signedIn ? (fullName ? fullName.split(/\s+/).slice(0, 2).map((part) => part[0]).join('') : 'WS').toUpperCase() : 'AJ';
  const profilePhoto = account.photoUrl ?? legacyPhotoUrl(account.attributes?.picture);
  const initialEventsLoading = eventsStatus === 'loading' && !eventsLoaded;
  const eventsListLoading = eventsStatus === 'loading' && (!eventsLoaded || events.length === 0);
  const eventsFeedback = eventsStatus === 'error' || eventsRetrying ? (
    <div className="events-feedback">
      <p role={eventsRetrying ? 'status' : 'alert'}>{eventsRetrying ? 'Retrying your events…' : 'Could not load your events.'}</p>
      <Button type="button" className="text-button" loading={eventsRetrying} loadingLabel="Retrying events" onClick={retryEvents}>Try again</Button>
    </div>
  ) : eventsStatus === 'loading' ? (
    <p className="visually-hidden" role="status">Loading your events…</p>
  ) : null;
  const stats = [
    { label: 'Total Events', icon: Gift, value: eventsLoaded ? events.length : undefined },
    { label: 'Friends Involved', icon: UserRoundPlus, value: eventsLoaded ? events.reduce((count, event) => count + event.participants, 0) : undefined },
    { label: 'Scheduled Events', icon: CalendarDays, value: eventsLoaded ? scheduledEvents.length : undefined },
    { label: 'AI Suggestions', icon: Sparkle, value: giftIdeas.length },
  ];

  return (
    <div className="dashboard-layout" onKeyDown={(event) => { if (event.key === 'Escape' && menuOpen) closeMenu(); }}>
      <a className="skip-link" href="#dashboard">Skip to dashboard</a>
      {menuOpen && <Button type="button" className="nav-backdrop" onClick={closeMenu} aria-label="Close navigation" />}
      <aside className={`sidebar${menuOpen ? ' sidebar-open' : ''}`} id="dashboard-sidebar">
        <Snowfall count={18} className="sidebar-snow" />
        <a href="/" className="sidebar-brand" aria-label="The Winter Santa home">
          <img src={santaCap} alt="" width="94" height="70" />
          <span><small>The</small>Winter Santa</span>
        </a>
        <div className="brand-ornament" aria-hidden="true"><i /><Snowflake size={25} /><i /></div>
        <nav className="sidebar-nav" aria-label="Dashboard navigation">
          <ButtonLink href={dashboardRoute} ref={dashboardLink} className={`nav-link${showingDashboard ? ' nav-active' : ''}`} aria-current={showingDashboard ? 'page' : undefined} onClick={(event) => followPage(event, dashboardRoute)}><House /><span>Home</span></ButtonLink>
          {navigation.map(({ view, label, icon: Icon }) => (
            <ButtonLink key={view} href={pageRoutes[view]} className={`nav-link nav-${view}${route === pageRoutes[view] || (view === 'events' && route === eventRoute) ? ' nav-active' : ''}`} aria-current={route === pageRoutes[view] ? 'page' : view === 'events' && route === eventRoute ? 'location' : undefined} onClick={(event) => followPage(event, pageRoutes[view])}><Icon /><span>{label}</span></ButtonLink>
          ))}
        </nav>
      </aside>

      <main className="dashboard-main" id="dashboard" tabIndex={-1} onFocus={() => { if (menuOpen) setMenuOpen(false); }}>
        <div className="dashboard-banner" aria-hidden="true"><Snowfall count={52} className="dashboard-banner-snow" /></div>
        <section className={`hero${showingDashboard ? '' : ' workspace-hero'}`} aria-labelledby={showingDashboard ? 'welcome-heading' : showingProfile ? 'profile-heading' : route === eventsRoute ? 'my-events-heading' : route === eventRoute ? 'event-heading' : route === conciergeRoute ? 'concierge-heading' : route === connectionsRoute ? 'connections-heading' : route === messagesRoute ? 'messages-heading' : 'wishlist-heading'}>
          <header className="dashboard-topbar">
            <Button type="button" ref={menuButton} className="icon-button mobile-menu" aria-controls="dashboard-sidebar" aria-expanded={menuOpen} aria-label="Open navigation" onClick={() => setMenuOpen(true)}><Menu size={24} /></Button>
            <div className="topbar-actions">
              <Button type="button" className="notification-button" aria-label={unreadNotifications ? `Notifications, ${unreadNotifications} unread` : 'Notifications'} onClick={() => openPanel('notifications')}>
                <span><Bell size={27} />{unreadNotifications > 0 && <small aria-hidden="true">{unreadNotifications}</small>}</span>
              </Button>
              <AccountMenu name={profileName} initials={profileInitials} photo={profilePhoto} nameLoading={account.attributesLoading} photoLoading={account.photoLoading} profileHref={profileRoute} onProfileClick={(event) => followPage(event, profileRoute)} onSignOut={onSignOut} signingOut={signingOut} />
            </div>
          </header>
          {showingDashboard && <div className="hero-copy content-width">
            <p className="hero-eyebrow">Welcome back,</p>
            <h1 id="welcome-heading" aria-busy={account.attributesLoading}>{account.attributesLoading ? <><Skeleton className="greeting-skeleton" /><span className="visually-hidden">Loading your name…</span></> : <span className="data-reveal">{firstName}!</span>}</h1>
            <p className="hero-description">Bring your friends together and make<br className="hero-line-break" /> gifting more meaningful this winter.</p>
            <div className="hero-actions">
              <Button type="button" className="button button-primary" onClick={() => openPanel('create')}><Plus size={26} /> Create Event</Button>
              <Button type="button" className="button button-secondary" onClick={() => openPanel('invite')}><Link2 size={25} /> Invite Friends</Button>
            </div>
          </div>}
        </section>

        {showingProfile ? <Suspense fallback={<ProfileLoading />}><ProfilePage account={account} name={profileName} initials={profileInitials} onSignOut={onSignOut} signingOut={signingOut} /></Suspense>
          : route === connectionsRoute ? <ConnectionsPage signedIn={signedIn} events={events} eventsLoaded={eventsLoaded} onMessage={(friendId) => navigatePage(messagesRoute, undefined, 'overview', friendId)} />
          : route === messagesRoute ? <MessagesPage signedIn={signedIn} events={events} eventsLoaded={eventsLoaded} selectedId={messagesFriendId} onSelect={selectMessagesFriend} onOpenEvent={(id) => navigatePage(eventRoute, id, 'chat')} onViewEvent={(id) => navigatePage(eventRoute, id)} onInviteAccepted={refreshEvents} onOpenConnections={() => navigatePage(connectionsRoute)} />
          : route === eventsRoute ? <MyEventsPage events={events} loading={eventsListLoading} loaded={eventsLoaded} feedback={eventsFeedback} onCreate={() => openPanel('create')} onInvite={(id) => openPanel('invite', id)} onView={(id) => openPanel('event', id)} onWishlist={signedIn ? (id) => openPanel('wishlist', id) : undefined} />
          : route === eventRoute ? selectedEvent ? <EventDashboard key={`${selectedEvent.id}:${eventSection}`} event={selectedEvent} initialTab={eventSection} signedIn={signedIn} onBack={(click) => followPage(click, eventsRoute)} onInvite={inviteableEvents.includes(selectedEvent) ? () => openPanel('invite', selectedEvent.id) : undefined} onWishlist={signedIn ? () => openPanel('wishlist', selectedEvent.id) : undefined} onChange={refreshEvents} onUpdate={applyLifecycle} onLeave={() => leaveEvent(selectedEvent.id)} onGiftIdeas={(recipient) => openRecipientConcierge(recipient, selectedEvent.id)} onExclusionsChange={(count) => { setEvents((current) => current.map((item) => item.id === selectedEvent.id ? { ...item, exclusions: count } : item)); refreshEvents(); }} />
            : <EventDashboardState loading={Boolean(signedIn && eventId && (eventRequest?.id !== eventId || eventRequest.status === 'loading'))} message={eventRequest?.id === eventId ? eventRequest?.message : undefined} onBack={(click) => followPage(click, eventsRoute)} onRetry={signedIn && eventId ? () => setEventRetry((current) => current + 1) : undefined} />
          : route === wishlistRoute ? <WishlistPage events={signedIn ? events : []} loading={signedIn && eventsListLoading} loaded={eventsLoaded} feedback={eventsFeedback} selectedId={wishlistEventId} onSelect={selectWishlistEvent} onViewEvent={viewWishlistEvent} onBrowseEvents={(event) => followPage(event, eventsRoute)} />
          : route === conciergeRoute ? <ConciergePage key={giftContext ? 'recipient' : 'general'} recipientContext={giftContext} onRecipientUnavailable={() => { setGiftContext(undefined); setNotice('Your assignment changed or is unavailable. Review your current recipient.'); }} events={signedIn ? events : []} budget={events.find((event) => event.status === 'active')?.budget ?? events[0]?.budget ?? 500} eventsLoading={signedIn && eventsListLoading} signedIn={signedIn} />
          : <div className="dashboard-content content-width">
          <section className="overview" aria-label="Exchange overview">
            <dl className="stats-card" aria-busy={initialEventsLoading}>
              <Snowflake className="frost frost-top" aria-hidden="true" />
              <Snowflake className="frost frost-bottom" aria-hidden="true" />
              {stats.map(({ label, icon: Icon, value }) => (
                <div className="stat" key={label}>
                  <Icon aria-hidden="true" />
                  <dt>{label}</dt>
                  <dd>{value === undefined ? initialEventsLoading ? <><Skeleton className="stat-value-skeleton" /><span className="visually-hidden">Loading</span></> : <span aria-label="Unavailable">—</span> : <span className="data-reveal">{value}</span>}</dd>
                </div>
              ))}
            </dl>
            <section className="concierge-card" aria-labelledby="concierge-title">
              <div className="concierge-copy">
                <h2 id="concierge-title">AI Gift Concierge <Sparkles size={22} aria-hidden="true" /></h2>
                <p>Get personalized, budget-friendly gift ideas for your Secret Santa.</p>
                <ButtonLink href={conciergeRoute} className="button button-secondary button-small" onClick={(event) => followPage(event, conciergeRoute)}>Get Gift Ideas <ArrowRight size={17} /></ButtonLink>
              </div>
            </section>
          </section>

          <section className="dashboard-section events-section" aria-labelledby="events-heading">
            <header className="section-heading">
              <h2 id="events-heading"><CalendarDays aria-hidden="true" /> Your Events</h2>
              <ButtonLink href={eventsRoute} className="text-button" onClick={(event) => followPage(event, eventsRoute)}>View All <ArrowRight size={18} /></ButtonLink>
            </header>
            {eventsFeedback}
            {eventsStatus === 'ready' && events.length === 0 && <p className="events-feedback">Create an event to get started.</p>}
            {eventsListLoading ? <EventSkeletons /> : events.length > 0 && <div className="events-grid">{events.slice(0, 3).map((event) => <EventCard key={event.id} event={event} onView={() => openPanel('event', event.id)} />)}</div>}
          </section>

          <section className="dashboard-section" aria-labelledby="actions-heading">
            <header className="section-heading"><h2 id="actions-heading"><Sparkles aria-hidden="true" /> Quick Actions</h2></header>
            <div className="quick-grid">{quickActions.map(({ view, label, icon: Icon }) => view === 'events' || view === 'wishlist' || view === 'messages' ? (
              <ButtonLink className="quick-action" key={view} href={pageRoutes[view]} onClick={(event) => followPage(event, pageRoutes[view])}><Icon aria-hidden="true" /><span>{label}</span></ButtonLink>
            ) : (
              <Button type="button" className="quick-action" key={view} onClick={() => openPanel(view)}><Icon aria-hidden="true" /><span>{label}</span></Button>
            ))}</div>
          </section>
        </div>}
      </main>

      {panel && panelTitle && (
        <Panel title={panelTitle} key={`${panel.view}:${panel.id ?? ''}`} onClose={() => setPanel(undefined)}>
          {panel.view === 'create' && <CreateEvent onCreate={createEvent} />}
          {panel.view === 'notifications' && <Notifications events={scheduledEvents} changes={changedAssignments} giftEvents={giftEvents} championshipEvents={championshipEvents} onViewEvent={(id) => openPanel('event', id)} onChampionship={(id) => navigatePage(eventRoute, id, 'championship')} />}
          {panel.view === 'invite' && <Invite events={inviteableEvents} initialId={panel.id} />}
        </Panel>
      )}
      {notice && <div className="toast" role="status"><Check size={19} /> {notice}<Button type="button" className="icon-button" onClick={() => setNotice('')} aria-label="Dismiss confirmation"><X size={17} /></Button></div>}
    </div>
  );
}
