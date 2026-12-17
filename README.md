# The Winter Santa

The React frontend lives in `frontend/`, the API code in `backend/`, and the Amplify Gen 2 infrastructure in `amplify/`. All three use TypeScript and share an npm lockfile.

## Run locally

Use Node.js 22.18 or later. Run these commands from the repository root.

```sh
npm install
npm run dev
```

- The landing page is at <http://127.0.0.1:5173/> and the dashboard is at <http://127.0.0.1:5173/dashboard>. The dashboard previews use sample data and keep edits in memory for the current page session.
- To test Cognito sign-in locally, open your deployed `main` branch in Amplify Hosting, download `amplify_outputs.json` from **Deployed backend resources**, and place it in the repository root. Restart the dev server. Without that file, local development opens the sample dashboard directly.
- `GET /api/health` returns `{"status":"ok"}`. Check it [through the frontend proxy](http://127.0.0.1:5173/api/health) or [directly from Express](http://127.0.0.1:3001/api/health).
- Set `API_PORT` in your shell before starting both apps to use a different backend port.

Run `npm run build` to check TypeScript and build both apps. After building, `npm start` starts the compiled API.

## AWS configuration

- Amplify Hosting runs the root `amplify.yml` build specification and publishes `frontend/dist`.
- Cognito uses email sign-in with guest identities disabled. The hosted `/dashboard` requires sign-in and loads its configuration from the generated root `amplify_outputs.json`. From the dashboard’s profile panel, choose **Sign out** to return to the sign-in form.
- API Gateway routes `GET /api/health` to the Node.js 22 Lambda. The health route is public, and new routes inherit the Cognito authorizer by default. The hosted API is registered with the Amplify client as `winterSanta`.
- DynamoDB defines an on-demand application table with a string `id` partition key. Hosted branch stacks retain the table on deletion. The health endpoint has no DynamoDB permissions.

Use `npm run check:aws` to type-check the infrastructure without AWS credentials. `npm run dev` runs the local Express and Vite servers independently of a cloud environment.

For a cloud development environment, run `npx ampx sandbox --profile <aws-profile>` from the repository root with an authorized AWS profile. This provisions AWS resources and writes `amplify_outputs.json`. Start or restart `npm run dev` after the file appears. To host the project, connect the repository root in Amplify Hosting as a full-stack Gen 2 app and use an Amplify service role with backend deployment permissions. The build deploys the backend and generates the outputs before bundling the frontend.

[Amplify sandbox setup](https://docs.amplify.aws/react/start/quickstart/) · [Amplify Hosting branch deployments](https://docs.amplify.aws/react/deploy-and-host/amplify-hosting/branch-deployments/)
