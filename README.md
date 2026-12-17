# The Winter Santa

The React frontend lives in `frontend/`, the API code in `backend/`, and the Amplify Gen 2 infrastructure in `amplify/`. All three use TypeScript and share an npm lockfile.

## Run locally

Use Node.js 22.18 or later. Run these commands from the repository root.

```sh
npm install
npm run dev
```

- The landing page is at <http://127.0.0.1:5173/> and the dashboard is at <http://127.0.0.1:5173/dashboard>. Without AWS configuration, the dashboard uses sample data in memory.
- To sign in locally, put the `amplify_outputs.json` downloaded from your Amplify Gen 2 app in the repository root, then restart the dev server. When the Gen 2 backend with event routes is deployed, signed-in **Create Event** and **My Events** use the AWS API and save to the deployed DynamoDB table. This writes real cloud data even when the frontend is running on your computer.
- `GET /api/health` returns `{"status":"ok"}`. Check it [through the frontend proxy](http://127.0.0.1:5173/api/health) or [directly from Express](http://127.0.0.1:3001/api/health).
- Set `API_PORT` in your shell before starting both apps to use a different backend port.

Run `npm run build` to check TypeScript and build both apps. After building, `npm start` starts the compiled API.

## AWS configuration

- Amplify Hosting runs the root `amplify.yml` build specification and publishes `frontend/dist`.
- Cognito uses email sign-in with guest identities disabled. The hosted `/dashboard` requires sign-in and loads its configuration from the generated root `amplify_outputs.json`. From the dashboard’s profile panel, choose **Sign out** to return to the sign-in form.
- API Gateway routes the public `GET /api/health` check and signed-in `GET` and `POST /api/events` requests to the Node.js 22 Lambda. Event routes require a Cognito access token. The Lambda takes the owner ID from the verified token and has only the DynamoDB read, write, and query permissions it needs.
- DynamoDB stores events in an on-demand table with an `EventsByOwner` index so each signed-in user only lists their own events. Hosted branch stacks retain the table on deletion. The health endpoint does not access the table.
- Event creation and listing are connected. Joining with a code, wishlists, drawing assignments, messages, and gift tracking are not yet saved to AWS.

Use `npm run check:aws` to type-check the infrastructure without AWS credentials. `npm run dev` runs the local Express health endpoint and Vite frontend. Signed-in event requests go from the frontend to the API endpoint in `amplify_outputs.json`; they do not use a local DynamoDB database.

For a cloud development environment, run `npx ampx sandbox --profile <aws-profile>` from the repository root with an authorized AWS profile. This provisions AWS resources and writes `amplify_outputs.json`. Start or restart `npm run dev` after the file appears. To host the project, connect the repository root in Amplify Hosting as a full-stack Gen 2 app and use an Amplify service role with backend deployment permissions. The build deploys the backend and generates the outputs before bundling the frontend.

[Amplify sandbox setup](https://docs.amplify.aws/react/start/quickstart/) · [Amplify Hosting branch deployments](https://docs.amplify.aws/react/deploy-and-host/amplify-hosting/branch-deployments/)
