import { Authenticator } from '@aws-amplify/ui-react';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import '@aws-amplify/ui-react/styles.css';
import santaCap from './assets/santa-cap.png';
import { hasCognitoConfiguration } from './configure-amplify';
import { RegistrationFormFields, registrationFields, registrationServices } from './registration';
import './dashboard/dashboard.css';

const App = lazy(() => import('./App'));
const dashboardLoading = <p className="dashboard-auth-unavailable" role="status">Loading dashboard…</p>;

const authComponents = {
  SignUp: { FormFields: RegistrationFormFields },
  Header: () => (
    <a className="dashboard-auth-brand" href="/">
      <img src={santaCap} alt="" width="58" height="44" />
      The Winter Santa
    </a>
  ),
};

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
      signUpAttributes={['given_name', 'family_name', 'phone_number']}
      components={authComponents}
      formFields={registrationFields}
      services={registrationServices}
    >
      {({ signOut, user }) => (
        <Suspense fallback={dashboardLoading}>
          {user && signOut
            ? <App key={user.userId} email={user.signInDetails?.loginId} onSignOut={signOut} />
            : dashboardLoading}
        </Suspense>
      )}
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
