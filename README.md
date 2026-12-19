# The Winter Santa

The React frontend lives in `frontend/`, the API code in `backend/`, and the Amplify Gen 2 infrastructure in `amplify/`. All three use TypeScript and share an npm lockfile.

## Run locally

Use Node.js 22.18 or later. Run these commands from the repository root.

```sh
npm install
npm run dev
```

- The landing page is at <http://127.0.0.1:5173/>. The dashboard is available at <http://127.0.0.1:5173/dashboard> and <http://127.0.0.1:5173/app/dashboard>. The dedicated pages are [My Events](http://127.0.0.1:5173/app/my-events), [Wishlist](http://127.0.0.1:5173/app/wishlist), and [Profile](http://127.0.0.1:5173/app/profile). Without AWS configuration, the dashboard uses sample data in memory.
- To sign in locally, put the `amplify_outputs.json` downloaded from your Amplify Gen 2 app in the repository root, then restart the dev server. When the Gen 2 backend with event routes is deployed, signed-in **Create Event** and **My Events** use the AWS API and save to the deployed DynamoDB table. This writes real cloud data even when the frontend is running on your computer.
- `GET /api/health` returns `{"status":"ok"}`. Check it [through the frontend proxy](http://127.0.0.1:5173/api/health) or [directly from Express](http://127.0.0.1:3001/api/health).
- Set `API_PORT` in your shell before starting both apps to use a different backend port.

With an authorized AWS CLI session, run `npm run sync:aws` to regenerate the local `amplify_outputs.json` from the deployed `main` branch of The-Winter-Santa. Run `npm run dev:aws` to refresh the configuration automatically before starting the local frontend and backend. If the refresh fails, this command stops so that the app does not start with stale configuration. The usual `npm run dev` still works with the existing local configuration or sample data. Both sync commands select the app's AWS region (`ap-southeast-2`) automatically.

For example, if the team provided the `winter-santa` AWS CLI profile, choose it in PowerShell before running the command:

```powershell
$env:AWS_PROFILE = 'winter-santa'
npm run dev:aws
```

This uses `ampx generate outputs` to read the existing Amplify deployment. It requires an active AWS developer session with access to the deployed backend's outputs. It does not deploy any resources. Sign in to the website separately through Cognito to access its application data.

Run `npm run build` to check TypeScript and build both apps. After building, `npm start` starts the compiled API.

## AWS configuration

- Amplify Hosting runs the root `amplify.yml` build specification and publishes `frontend/dist`.
- Cognito uses email sign-in with guest identities disabled. The hosted dashboard and all `/app/` pages require sign-in and load their configuration from the generated root `amplify_outputs.json`. Choose **Sign out** on the profile page to return to the sign-in form.
- The existing HTTP API routes the health check, invitation preview, and authenticated event and invitation operations to the Node.js 22 Lambda. The Lambda takes the user's identity from the verified Cognito access token.
- One on-demand DynamoDB table stores events, their active invitations, and participant memberships. The `EventsByOwner` index lists events a user organized or joined. Hosted branch stacks retain the table on deletion.
- Organizers share a reusable invitation link from **Invite Friends**. Guests open `/invite`, sign in or register if needed, and choose **Join Event** to add the event to **My Events**. Each link expires after seven days and the organizer can revoke or replace it.
- Members manage private, event-specific wishlists and readiness, reveal their Secret Santa assignment, and track incoming and outgoing gifts. The event dashboard includes a group chat and private Santa conversations via authenticated `GET` and `POST /api/events/{eventId}/chat`. Chat requires the deployed backend routes. The giver sees their recipient's name, while the recipient's conversation labels the giver as Anonymous Santa.
- Members can discover registered friends by name, preferred username, exact email, or shared events in `/app/connections`. They can send requests from participant menus, accept or reject incoming requests, and block or unblock accounts. The Friends, Requests, Sent, and Discover People tabs use the existing Cognito user pool and DynamoDB table through the authenticated connections API. Direct friend messaging is a UI placeholder.

Use `npm run check:aws` to type-check the infrastructure without AWS credentials. `npm run dev` runs the local Express health endpoint and Vite frontend. Signed-in event requests go from the frontend to the API endpoint in `amplify_outputs.json`; they do not use a local DynamoDB database.

For a cloud development environment, run `npx ampx sandbox --profile <aws-profile>` from the repository root with an authorized AWS profile. This provisions AWS resources and writes `amplify_outputs.json`. Start or restart `npm run dev` after the file appears. To host the project, connect the repository root in Amplify Hosting as a full-stack Gen 2 app and use an Amplify service role with backend deployment permissions. The build deploys the backend and generates the outputs before bundling the frontend.

[Amplify sandbox setup](https://docs.amplify.aws/react/start/quickstart/) · [Amplify Hosting branch deployments](https://docs.amplify.aws/react/deploy-and-host/amplify-hosting/branch-deployments/)
