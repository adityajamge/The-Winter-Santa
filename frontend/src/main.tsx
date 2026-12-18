import { Authenticator, useAuthenticator } from '@aws-amplify/ui-react';
import { lazy, StrictMode, Suspense, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import '@aws-amplify/ui-react/styles.css';
import santaCap from './assets/santa-cap.png';
import { hasCognitoConfiguration } from './configure-amplify';
import { invitationPath, readInvitationToken } from './invitation-link';
import { RegistrationFormFields, registrationFields, registrationServices } from './registration';
import './dashboard/dashboard.css';
import './components/button.css';

const App = lazy(() => import('./App'));
const dashboardLoading = <main className="dashboard-auth-unavailable dashboard-entry-loading" role="status"><span className="dashboard-entry-loader" aria-hidden="true" />Loading dashboard…</main>;
const invitationToken = readInvitationToken();
const registering = new URLSearchParams(window.location.search).get('auth') === 'register';

const authComponents = {
  SignUp: { FormFields: RegistrationFormFields },
  Header: () => (
    <a className="dashboard-auth-brand" href="/">
      <img src={santaCap} alt="" width="58" height="44" />
      The Winter Santa
    </a>
  ),
};

function ReturnToInvitation({ token }: { token: string }) {
  useEffect(() => { window.location.replace(invitationPath(token)); }, [token]);
  return <p className="dashboard-auth-unavailable" role="status">Returning to your invitation…</p>;
}

function SignedInDashboard({ email, onSignOut }: { email?: string; onSignOut: () => void }) {
  const { route } = useAuthenticator((context) => [context.route]);
  return <App email={email} onSignOut={onSignOut} signingOut={route === 'signOut'} />;
}

function DashboardEntry() {
  if (!hasCognitoConfiguration) {
    if (import.meta.env.DEV) {
      return <Suspense fallback={dashboardLoading}><App /></Suspense>;
    }

    return (
      <main className="dashboard-auth-unavailable">
        <h1>Dashboard sign-in is unavailable</h1>
        <p>Try again after the site has finished deploying.</p>
        <a href="/">Back to home</a>
      </main>
    );
  }

  return (
    <Authenticator
      loginMechanisms={['email']}
      initialState={invitationToken && registering ? 'signUp' : 'signIn'}
      signUpAttributes={['given_name', 'family_name', 'phone_number']}
      components={authComponents}
      formFields={registrationFields}
      services={registrationServices}
    >
      {({ signOut, user }) => {
        if (!user || !signOut) return dashboardLoading;
        if (invitationToken) return <ReturnToInvitation token={invitationToken} />;
        return <Suspense fallback={dashboardLoading}><SignedInDashboard key={user.userId} email={user.signInDetails?.loginId} onSignOut={signOut} /></Suspense>;
      }}
    </Authenticator>
  );
}

const root = document.getElementById('root');

if (!root) {
  throw new Error('The React root element is missing.');
}

createRoot(root).render(
  <StrictMode>
    <DashboardEntry />
  </StrictMode>,
);
