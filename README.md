# The Winter Santa

The React frontend lives in `frontend/`, the API code in `backend/`, and the Amplify Gen 2 infrastructure in `amplify/`. All three use TypeScript and share an npm lockfile.

## Run locally

Use Node.js 22.18 or later. Run these commands from the repository root.

```sh
npm install
npm run dev
```

- The landing page is at <http://127.0.0.1:5173/>. The dashboard is available at <http://127.0.0.1:5173/dashboard> and <http://127.0.0.1:5173/app/dashboard>. The dedicated pages are [My Events](http://127.0.0.1:5173/app/my-events), [Wishlist](http://127.0.0.1:5173/app/wishlist), and [Profile](http://127.0.0.1:5173/app/profile). The default development command uses the in-memory sample preview, even if `amplify_outputs.json` is present.
- To test the actual Lambda handlers using DynamoDB Local and simulated authentication, use Piyush's interactive local simulator documented in [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md). Use that environment for Christmas Championship development and browser testing.
- `GET /api/health` returns `{"status":"ok"}`. Check it [through the frontend proxy](http://127.0.0.1:5173/api/health) or [directly from Express](http://127.0.0.1:3001/api/health).
- Set `API_PORT` in your shell before starting both apps to use a different backend port.

With an authorized AWS CLI session, run `npm run sync:aws` to regenerate the ignored local `amplify_outputs.json` from the current Amplify application (`d2aw0g9b5aad0f`, deployed branch `main`, Mumbai `ap-south-1`). The script defaults to `winter-santa-new`. The account's previous configuration is obsolete.

For a read-only configuration refresh, run:

```powershell
npm run sync:aws
```

This uses `ampx generate outputs` to read the existing Amplify deployment. It requires an active AWS developer session with access to the deployed backend's outputs. Configuration generation does not deploy resources. With the account owner's approval, `npm run dev:aws` refreshes the outputs and starts Vite in explicit AWS mode. Signing in and making changes in AWS mode uses the real Cognito pool, API and deployed application table. A local production preview also uses the outputs embedded at build time.

Run `npm run build` to check TypeScript and build both apps. After building, `npm start` starts the compiled API.

## AWS configuration

- Amplify Hosting runs the root `amplify.yml` build specification and publishes `frontend/dist`.
- Cognito uses email sign-in with guest identities disabled. The hosted dashboard and all `/app/` pages require sign-in and load their configuration from the generated root `amplify_outputs.json`. Choose **Sign out** on the profile page to return to the sign-in form.
- The existing HTTP API routes the health check, invitation preview, and authenticated event and invitation operations to the Node.js 22 Lambda. The Lambda takes the user's identity from the verified Cognito access token.
- One on-demand DynamoDB table stores events, their active invitations, and participant memberships. The `EventsByOwner` index lists events a user organized or joined. Hosted branch stacks retain the table on deletion.
- Organizers share a reusable invitation link from **Invite Friends**. Guests open `/invite`, sign in or register if needed, and choose **Join Event** to add the event to **My Events**. Each link expires after seven days and the organizer can revoke or replace it.
- Members manage private, event-specific wishlists and readiness, reveal their Secret Santa assignment, and track incoming and outgoing gifts. The event dashboard includes a group chat and private Santa conversations via authenticated `GET` and `POST /api/events/{eventId}/chat`. Chat requires the deployed backend routes. The giver sees their recipient's name, while the recipient's conversation labels the giver as Anonymous Santa.
- Members can discover registered friends by name, preferred username, exact email, or shared events in `/app/connections`. They can send requests from participant menus, accept or reject incoming requests, and block or unblock accounts. The Friends, Requests, Sent, and Discover People tabs use the existing Cognito user pool and DynamoDB table through the authenticated connections API. Connected friends can exchange private direct messages and organizers can send event invitations through chat.

Use `npm run check:aws` to type-check the infrastructure without AWS credentials. `npm run dev` runs the local Express health endpoint and Vite sample frontend. For the complete local application use the interactive simulator, which runs the real Lambda handlers against DynamoDB Local. AWS-connected development requires the explicit `npm run dev:aws` command and approval for cloud data access.

An Amplify sandbox provisions AWS resources and requires the account owner's approval. The current production branch is already hosted by Amplify. Its build deploys the backend and generates outputs before bundling the frontend.

[Amplify sandbox setup](https://docs.amplify.aws/react/start/quickstart/) · [Amplify Hosting branch deployments](https://docs.amplify.aws/react/deploy-and-host/amplify-hosting/branch-deployments/)
