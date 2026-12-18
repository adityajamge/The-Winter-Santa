export function Skeleton({ className = '' }: { className?: string }) {
  return <span className={`loading-skeleton ${className}`} aria-hidden="true" />;
}

export function EventSkeletons({ list = false }: { list?: boolean }) {
  return (
    <div className={list ? 'event-list-skeletons' : 'events-grid event-grid-skeletons'} aria-label="Loading your events" aria-busy="true">
      {Array.from({ length: 3 }, (_, index) => (
        <div className="event-card event-card-skeleton" key={index} aria-hidden="true">
          <Skeleton className="event-skeleton-art" />
          <div className="event-card-body">
            <Skeleton className="event-skeleton-title" />
            <Skeleton className="event-skeleton-line" />
            <div className="event-card-actions"><Skeleton className="event-skeleton-badge" /><Skeleton className="event-skeleton-button" /></div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ProfileLoading() {
  return (
    <section className="account-page content-width" aria-labelledby="profile-heading" aria-busy="true">
      <header className="account-cover"><h1 id="profile-heading">My Profile</h1><p>Manage your account, personal details, and preferences.</p></header>
      <div className="account-identity">
        <div className="account-identity-row" aria-hidden="true">
          <div className="account-avatar-wrap"><span className="avatar loading-skeleton" /></div>
          <div className="account-name account-name-loading">
            <Skeleton className="account-skeleton-name" />
            <Skeleton className="account-skeleton-email" />
            <Skeleton className="account-skeleton-action" />
          </div>
        </div>
      </div>
      <div className="account-content">
        <div className="account-tab-rail"><span className="account-current-tab">Account Details</span></div>
        <div className="account-card account-loading-card" aria-hidden="true">
          <Skeleton className="account-skeleton-name" />
          <div className="account-info-grid">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="account-skeleton-field" />)}</div>
        </div>
      </div>
      <p className="visually-hidden" role="status">Loading your profile…</p>
    </section>
  );
}
