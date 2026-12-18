import { ArrowRight, CalendarDays, Gift, Link2, Plus, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '../components/Button';
import { EventStatusBadge, RegistrationBadge } from './Lifecycle';
import { Skeleton } from './Loading';
import { formatBudget, formatDrawDate, type Exchange } from './model';

type MyEventsProps = {
  events: Exchange[];
  loading: boolean;
  loaded: boolean;
  feedback: ReactNode;
  canInvite: boolean;
  onCreate: () => void;
  onInvite: () => void;
  onView: (id: string) => void;
};

export function MyEventsPage({ events, loading, loaded, feedback, canInvite, onCreate, onInvite, onView }: MyEventsProps) {
  return (
    <section className="workspace-page content-width" aria-labelledby="my-events-heading">
      <header className="workspace-header">
        <div><h1 id="my-events-heading">My Events</h1><p>Organize your gift exchanges and keep track of every celebration.</p></div>
        <div className="workspace-actions">
          <Button className="button button-primary" onClick={onCreate}><Plus size={22} /> Create Event</Button>
          {canInvite && <Button className="button button-secondary" onClick={onInvite}><Link2 size={20} /> Invite Friends</Button>}
        </div>
      </header>
      <section className="workspace-events" aria-labelledby="all-events-heading" aria-busy={loading}>
        <header className="section-heading"><h2 id="all-events-heading"><CalendarDays /> Your gift exchanges</h2>{loaded && <span className="workspace-count">{events.length} {events.length === 1 ? 'event' : 'events'}</span>}</header>
        {feedback}
        {loading ? <div className="workspace-event-grid" aria-hidden="true">
          {Array.from({ length: 3 }, (_, index) => <article className="workspace-event-card workspace-event-skeleton" key={index}><Skeleton className="workspace-event-cover" /><div className="workspace-event-body"><Skeleton className="workspace-event-skeleton-title" /><Skeleton className="workspace-event-skeleton-line" /><Skeleton className="workspace-event-skeleton-action" /></div></article>)}
        </div> : events.length > 0 ? (
          <div className="workspace-event-grid">
            {events.map((event) => (
              <article key={event.id} className="workspace-event-card data-reveal">
                <div className="workspace-event-cover"><img src={event.image} alt="" width="450" height="450" loading="lazy" decoding="async" /><span className="workspace-event-role">{event.isOrganizer ? 'Organizer' : 'Participant'}</span></div>
                <div className="workspace-event-body">
                  <h3>{event.name}</h3>
                  <div className="event-badges"><EventStatusBadge status={event.status} />{event.status === 'scheduled' && <RegistrationBadge state={event.registrationState} />}</div>
                  <dl className="workspace-event-facts">
                    <div><dt><Gift size={16} /> Budget</dt><dd>{formatBudget(event.budget)}</dd></div>
                    <div><dt><CalendarDays size={16} /> Draw date</dt><dd>{formatDrawDate(event.drawDate)}</dd></div>
                    <div><dt><Users size={16} /> Participants</dt><dd>{event.participants}</dd></div>
                  </dl>
                  <Button className="button button-secondary workspace-event-view" onClick={() => onView(event.id)} aria-label={`View ${event.name}`}>View Event <ArrowRight size={18} /></Button>
                </div>
              </article>
            ))}
          </div>
        ) : loaded && <div className="workspace-card workspace-empty"><span className="workspace-empty-icon"><CalendarDays size={31} /></span><h3>No gift exchanges yet</h3><p>Create an event or join one through a friend's invitation link.</p><Button className="button button-primary" onClick={onCreate}><Plus size={20} /> Create your first event</Button></div>}
      </section>
    </section>
  );
}
