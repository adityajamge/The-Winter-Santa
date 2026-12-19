# Project Context

## Team members

| Team member | Working branch |
| --- | --- |
| Aditya Jamge | `aditya-jamge` |
| Piyush Patil | `piyush-patil` |

At the end of the project, both working branches will be merged into `main`.

## Keeping project context current

Read this file at the start of each new chat before resuming project work. Update it whenever the project makes progress or an important decision is made. Record what changed, why decisions were made, what was verified, and what is still pending or blocked. Keep the relevant sections current and include the update on the working branch alongside the related changes.

Add each new AWS service to the list below as part of the change that introduces it. Record what it does, which feature uses it, and its deployment status. Update the existing entry when a service takes on a new role.

On December 19, Piyush fast-forwarded `piyush-patil` from `8f4bcd6` to Aditya's latest `origin/main` at `3b6a8b6`. Main already contained the prior gift tracking, dropout, and matching commits. The nine additional commits introduced the dedicated event dashboard, event chat, friend connections and direct messages, chat-based invitations, and responsive Concierge improvements. The pre-update branch is an ancestor of the combined branch, and the merge had no conflicts. The merged production build, all five matching and rebalancing tests, all ten isolated DynamoDB Local integration suites, and a six-account local API Gateway workflow passed. Chrome also verified the dedicated event dashboard, chat, gift tracking, Connections, Messages, simulated Concierge, profile photo controls and mobile layout with zero AWS browser requests. The interactive server was started at `http://127.0.0.1:5175/dashboard` using an independent fresh database for Piyush's manual verification. Cloud verification remains pending approval.

## Frontend button standard

- Use the shared `Button` component in `frontend/src/components/Button.tsx` for application actions, including form submissions and icon buttons. Use `ButtonLink` for navigation links styled as buttons. Both share the same press animation and interaction styles.
- For a backend request, connect the initiating button's `loading` prop to the actual pending operation and provide a descriptive `loadingLabel`. The shared component disables repeat clicks and shows a circular progress indicator while retaining the button's original size. Keep the pending state tied to the request until it succeeds or fails, and show the result or error in the surrounding UI.
- When several buttons share a workflow, display the spinner on the action that initiated the request and disable conflicting actions during that request. Use the destination's loading placeholders for navigation that immediately opens a new page or panel.
- Amplify Authenticator uses its built-in circular loaders for the sign-in and registration forms with the shared press animation. Custom authentication actions use the shared `Button`. Respect the user's reduced-motion preference.

The shared button has been adopted across the landing page, dashboard, profile, invitation, event management, participants, and wishlist flows. Local browser verification with delayed successful and failed Create Event requests confirmed the rotating indicator, stable button width, blocked duplicate clicks, and restored button state after the request completed.

## AWS services we are using

1. **AWS Amplify Hosting with an Amplify Gen 2 backend** builds and hosts the React and Vite frontend and deploys the AWS resources defined in `amplify/`.
2. **Amazon Cognito** provides email sign-up, verification, and sign-in. Invitees use the same account flow and return to their invitation after authentication. Guest access through the identity pool is disabled. The participant roster and Connections search read display names and registered accounts from the existing user pool using the API Lambda's scoped `ListUsers` permission.
3. **Amazon API Gateway** exposes the `winterSanta` HTTP API and forwards requests to Lambda. The health check and token-based invitation preview are public. Event reads and writes, direct friend messages, invitation management, joining, participant management, lifecycle, wishlists, readiness, exclusion management, draws, private recipient reveal, dropout requests and approvals, gift tracking, event chat, connection search and management, and the gift concierge endpoint require a Cognito access token. The concierge route defines a rate limit of 2 requests per second with a burst of 5.
4. **AWS Lambda** runs `winter-santa-api` on Node.js 22 for health, events, invitations, participants, lifecycle, private wishlists, readiness, Secret Santa matching, minimum-change dropout repair, private recipient reads, gift status updates and progress, event group and anonymous Santa chats, friend connections, direct messages, friend invitations, and AI gift recommendations. It derives the organizer or participant identity from Cognito and filters chat and connection responses according to the caller's access. The existing `winter-santa-validate-registration` function verifies names and picture URLs before sign-up. The current Mumbai Amplify deployment includes these changes.
5. **Amazon DynamoDB** stores events, registration state, invitation lookups, memberships and withdrawal requests, private wishlists, mutual exclusions, versioned draw assignments, gift tracking and private archived gift history, private change notices, event chat messages, friend connection records, direct messages and read markers, AI request counters, and cached gift ideas in the existing on-demand table. `EventsByOwner` indexes organized and active joined events. `MembersByEvent` indexes separate membership, chat conversation and connection list partitions, distinguished by their keys. The API Lambda uses scoped item access, conditional writes, transactions, and queries. Hosted branch stacks retain the table on deletion.
6. **Amazon S3** stores profile photos in a private bucket defined by Amplify Storage (`winterSantaProfilePhotos`). The Cognito Identity Pool grants signed-in users read, write, and delete access to their own photo folder only. Public access is blocked and the hosted bucket is retained on deletion. The resource was developed on `aditya-jamge`, merged into `main`, and is present in the current Mumbai client configuration. Live photo upload verification remains pending.
7. **AWS Systems Manager Parameter Store** stores the Groq API key as an encrypted Amplify Gen 2 backend secret (`GROQ_API_KEY`). The Amplify Lambda secret wrapper resolves this value at runtime and grants scoped SSM read permissions. Aditya added the shared secret in the Mumbai Amplify app, and its SecureString metadata was verified without reading the value. No key is stored in source code or frontend configuration.

**AI provider:** GroqCloud, using `openai/gpt-oss-20b` (GPT-OSS 20B). The previous Amazon Bedrock integration used Amazon Nova Micro through `apac.amazon.nova-micro-v1:0`, but the AWS account's model authorization and inference quotas blocked it. The Groq change replaces the Bedrock client and removes its Lambda invocation permissions from the infrastructure definition. Bedrock troubleshooting history is recorded below.

### Deployment setup

Amplify Hosting deploys the GitHub repository `adityajamge/The-Winter-Santa` from branch `main` and runs the build from the repository root. The build uses an Amplify IAM service role to deploy the backend. The root [`amplify.yml`](amplify.yml) runs `npx ampx pipeline-deploy` first. That step generates `amplify_outputs.json` with the Cognito settings and API Gateway URL. Amplify then builds React and publishes `frontend/dist`.

Aditya migrated the project infrastructure to the current Mumbai AWS account. The previous account, profiles, application identifiers and endpoints are obsolete. The former Sydney deployment was retired during the earlier migration. Piyush must use only `winter-santa-new` for authorized AWS operations and obtain the account owner's approval before creating, modifying or deploying resources.

| Current configuration | Value |
| --- | --- |
| AWS CLI profile | `winter-santa-new` |
| AWS region | `ap-south-1` (Mumbai) |
| Amplify app | `The-Winter-Santa`, `d2aw0g9b5aad0f` |
| Default domain | `d2aw0g9b5aad0f.amplifyapp.com` |
| API Gateway | HTTP API `z5es2h41si` (`https://z5es2h41si.execute-api.ap-south-1.amazonaws.com`) |
| GitHub repository | `adityajamge/The-Winter-Santa` |
| Deployment branch | `main` (production, automatic branch builds enabled) |
| Piyush's development branch | `piyush-patil` (no Amplify branch configured) |

Read-only AWS CLI verification on December 19 confirmed that the named profile authenticates to the account owning the Amplify app, `main` is its only configured branch, automatic branch creation is disabled, and the latest successful deployment is Amplify job 10 at `3b6a8b6e851fd421771ba217fd48fdf190ca9f30` (completed at 20:14 IST). The API's `$default` stage has automatic deployment enabled and its JWT authorizer references the current Mumbai Cognito user pool and client. Resource metadata confirmed one active on-demand DynamoDB table with `MembersByEvent` and `EventsByOwner` indexes, four Lambda functions, a Cognito user pool and application client, and zero AppSync Event APIs in Mumbai. These deployment checks did not exercise application data or invoke any AI provider.

`npm run sync:aws` now defaults to the verified application, region, deployed branch and `winter-santa-new` profile. The local `amplify_outputs.json` was regenerated and its region, Cognito pool, Cognito client and API endpoint matched the verified resources; its S3 configuration is in Mumbai. The generated file and `.amplify/` are Git-ignored, as are local AWS credential and secret directories. Regular `npm run dev` opens the sample preview even when outputs exist. The explicitly AWS-connected `npm run dev:aws` command selects Vite AWS mode, and the production build retains its deployed configuration. Use the interactive simulator with DynamoDB Local, simulated Cognito and real local Lambda handlers for all Championship development and manual tests. Avoid AWS-connected development and production preview when exercising test data.

On December 20 the first deploy of the Championship routes (Amplify job on `d8b0344`) failed and rolled back: CloudFormation reported "The final policy size (20923) is bigger than the limit (20480)" on the Lambda permission for `POST /api/events/{eventId}/championship/rooms`. The stock CDK Lambda integration adds one resource-policy statement to the function for every route, and the API had reached 44 routes. `amplify/backend.ts` now uses a small `RoleLambdaIntegration`: API Gateway assumes a dedicated `ApiInvokeRole` (trusted by `apigateway.amazonaws.com`, allowed only `lambda:InvokeFunction` on the API function) to invoke the Lambda, so no per-route permission statements exist and more routes can be added. A local synthesis of the full backend confirmed zero `AWS::Lambda::Permission` resources, one proxy integration with the role as its credentials, all 44 routes with their JWT or no-auth settings, and the unchanged concierge throttle. The previous deployment kept running throughout because the failed update rolled back. During the next deploy CloudFormation removes the old per-route permissions after the new role-based integration is in place.

The existing deployment infrastructure remains account-independent in `amplify/backend.ts`. Future AppSync Event API integration is planned, with an IAM-restricted backend publisher, Cognito-authenticated subscription validation and the existing DynamoDB table. No AppSync resource currently exists. Phase 1 will develop locally and requires no cloud provisioning. Before an approved deployment, the account owner must verify effective deployment permissions for AppSync API, channel namespace and data source creation and updates, scoped `iam:PassRole`, and the existing CloudFormation/CDK deployment path. Runtime grants will include `appsync:EventPublish` scoped to the championship namespace for the API Lambda, permission for AppSync to invoke the subscription authorization Lambda, and scoped DynamoDB reads for that handler. The current Amplify service role has `AmplifyBackendDeployFullAccess` and its CloudFormation execution role has `AdministratorAccess`; IAM policy simulations nevertheless returned `explicitDeny` for the planned AppSync operations, including when Mumbai region context was supplied. The simulator reported `AllowedByOrganizations: false` for the configured principal and CloudFormation execution role. Actual read-only `ListApis` succeeded even though the simulator also denied it, so the account owner needs to confirm the effective organization restrictions and write permissions before deployment. No cloud write operation was attempted.

Migration verification also passed the production build, the five matching and rebalancing tests, and Chrome configuration checks with zero AWS browser requests. The default local preview remains isolated despite the presence of generated outputs, explicit AWS mode loads the intended configuration, and the existing six-account interactive simulator still points exclusively to loopback endpoints.

### Current project progress

| Area | Status |
| --- | --- |
| Landing page and React dashboard | Implemented. Outfit is the single locally bundled variable font for headings, interface text, buttons, forms, and Cognito authentication throughout the site. Profile and event data use animated loading placeholders, and the profile page is loaded when opened. Verified with simulated delayed responses that the greeting, account name, event counts, and cards go directly from placeholders to their saved values. The Outfit build and desktop and mobile browser font checks passed. |
| Cognito email sign-up, sign-in, and sign-out | Implemented |
| Registration profile details | Implemented and included in the current deployment. Live Cognito registration verification remains pending. |
| API Gateway health route | Implemented; public `GET /api/health` |
| Create Event and My Events API | Implemented and verified locally with DynamoDB Local. Live AWS verification is pending. |
| Event invitation links and membership | Complete on `piyush-patil`. Manual and automated local verification passed. Ready for teammate review. |
| Participant management | Implemented on `piyush-patil`. Production build, DynamoDB Local integration, and Chrome workflow passed. Included in the current deployment; live testing requires approval. |
| Event lifecycle management | Implemented and verified locally. Successful atomic draws now activate scheduled events. |
| Private wishlists and readiness | Implemented and verified locally. Assigned Santa access uses the verified private draw assignment. |
| Secret Santa engine | Implemented on `piyush-patil`. Production build, matching tests, DynamoDB Local integration and authorization, and three-account mobile Chrome regression passed. Included in the current deployment; live testing requires approval. |
| Intelligent dropout handling | Implemented on `piyush-patil`. Production build, minimum-cost matching tests, all five DynamoDB Local integration suites and mobile Chrome dropout verification passed. Included in the current deployment; live testing requires approval. |
| Gift exchange tracking | Implemented on `piyush-patil`. Production build, all six DynamoDB Local integration suites, authorization and mobile Chrome gift tracking tests passed. Included in the current deployment; live testing requires approval. |
| Friend Connections | Implemented on `aditya-jamge` at `/app/connections` with My Friends, Requests, Sent, and Discover People views. Registered name/username and exact email search, shared-event suggestions, requests, ignored requests, cancellation, removal, blocking, unblocking, and participant menu connections are supported. Friend-to-friend messaging is implemented (see Friend messaging). Production build and isolated DynamoDB Local integration passed. Included in the current deployment; live testing requires approval. |
| Friend event invitations | Implemented on `aditya-jamge`. Organizers pick friends in Invite Friends and the invitation arrives in the friend's chat as a card with Accept and Decline. Production build, a DynamoDB Local integration suite and two-account browser checks passed. Included in the current deployment; live testing requires approval. |
| Friend messaging | Implemented on `aditya-jamge`. Friends chat privately at `/app/messages`, and the Message button on My Friends opens the chat. Production build, DynamoDB Local integration and desktop, mobile and two-account browser checks passed. Included in the current deployment; live testing requires approval. |
| My Events and Wishlist pages | Implemented as dedicated routes at `/app/my-events` and `/app/wishlist` on `aditya-jamge` and integrated into `main` at `1190f9b` by fast-forward. The Wishlist redesign adds an illustrated empty state, tabbed item and preference editing, event readiness summary, and responsive presentation. Direct route responses, production builds, desktop and mobile navigation with simulated event data, event selection, and browser Back/Forward passed. |
| AI Gift Concierge page | Dedicated `/app/ai-gift-concierge` page with authenticated API, rate and token limits, AI request counters, private daily caching, sample fallback, and saving ideas to the signed-in user's existing exchange wishlist. Mumbai Amplify deployment 3 succeeded at `5b38209`; the deployed route uses JWT authorization and throttling, but Bedrock inference is blocked by AWS account restrictions. Groq GPT-OSS 20B replacement implemented on `aditya-jamge`; shared secret configured and verified, deployment pending. |
| Lambda to DynamoDB event storage | Implemented; Lambda gets the owner from the verified Cognito token |
| GitHub main branch | Piyush's commits through `30c141d` are included in `main`. Aditya's subsequent profile, dedicated My Events and Wishlist pages, Outfit typography, Mumbai configuration, and AI Concierge changes culminate in `3438c86` with the Groq GPT-OSS integration. On December 19, 2026, `piyush-patil` was fast-forwarded to that `main` commit with no merge conflicts. The core event, invitation, participant, lifecycle, and wishlist backend files match Piyush's previous implementation. The full local production build and all three DynamoDB Local integration suites passed on the combined code, using mocked Groq responses. |
| Editable profile and S3 photo uploads | Implemented on `aditya-jamge` and included in the current deployment. Production build, desktop and mobile layout checks with sample data, direct route responses, and browser Back/Forward navigation passed. Live AWS verification is pending. |
| Amplify cloud deployment | Current Mumbai app `d2aw0g9b5aad0f` verified using `winter-santa-new`. Job 10 successfully deployed `3b6a8b6` on `main`. Generated client outputs match the current Cognito and HTTP API resources. Further feature-level cloud testing requires approval. |

The December 19 combined-branch Chrome smoke test passed with simulated Cognito, API Gateway and DynamoDB Local. It covered event creation, registration closure and reopening, invitation sharing and guest joining, private wishlist editing and readiness, the redesigned profile and My Events pages, and saving a Concierge sample suggestion to the existing wishlist. The branch sync used local tests only. Live photo upload and Groq inference verification remain pending.

### User registration

The dashboard sign-up form requires first name, last name, email, password, and matching password confirmation. Phone number, city, country, and time zone are optional. The form defaults to India Standard Time (`Asia/Kolkata`) and lets users select another time zone. The phone input defaults to the `+91` dialing code and supports other countries. Users upload their photo in Profile after sign-in.

Cognito stores names, phone number, picture URL, and time zone as standard attributes and stores city and country as `custom:city` and `custom:country`. Password confirmation stays in the form. A pre-sign-up Lambda enforces nonblank names and validates the picture URL for new self-service registrations. This keeps the existing user pool schema requirements in place so earlier accounts can continue to sign in without adding names. Email verification remains the confirmation step.

The frontend production build and the backend and Amplify TypeScript checks passed locally. Local verification also covered the pre-sign-up Lambda and a browser test with mocked Cognito responses. The browser test checked registration with and without optional profile fields, time zone selection, password matching, and the email confirmation screen.

### Editable account profile and photo storage

The Profile navigation item opens `/app/profile` with a full winter landscape behind the profile header, profile photo, verification status, personal information card, and a completeness checklist based on the user's saved information. The existing `/dashboard` and `/app/dashboard` both open the dashboard. The dashboard, profile, My Events, and Wishlist routes each serve their own HTML entry while sharing the same React app and Cognito session. The user selects Edit profile to change their name, email, phone, city, country, or time zone. Personal details load from Cognito and the user saves changes with Cognito's user-attribute API. Email is the only contact attribute that uses verification codes. The phone number is optional profile information. The top navigation and dashboard greeting use the saved name and photo. The top-right account button opens a dropdown containing My Profile and Sign out, with a request progress indicator during sign-out.

On phones and compact tablets, the profile uses a responsive identity card with the photo beside the user's name and verification status, and full-width adjacent photo and sign-out controls underneath. The account details header and Edit profile action share a row. Name and location fields use two columns when space allows, while contact fields and very narrow screens use full-width rows. Loading placeholders use the same identity and field layout. The production frontend build and Chrome layout checks with simulated account data passed from 320px to 1366px, including long names and email addresses, missing photos, unverified email, editing, and loading states.

The dashboard, profile, My Events, and Wishlist share one winter banner on the application shell. Its height, proportional cover scaling, position, overlay, and fade depend on the viewport, so navigating between sections keeps the scene aligned. The artwork is clipped to the available page width and keeps its viewport-based dimensions when a scrollbar appears or disappears. Short pages extend to the right edge without a reserved scrollbar gutter. Chrome verification confirmed identical artwork geometry on all four routes at widths from 320px to 1366px, including transitions between pages with and without classic scrollbars. The frontend production build passed.

The shared banner and the lower snowy landscape on the sidebar now have continuous decorative snowfall. They reuse the landing page's snowfall component, with staggered fall speeds, flake sizes, and additional sideways motion on the application pages. Banner particle density adjusts for narrower screens, and snowfall stays clipped to the two image regions behind interactive content. On mobile, sidebar snowfall runs when the drawer is open. Reduced-motion preferences disable the effect. The production frontend build and Chrome checks from 320px to 1920px passed, including continuous motion, navigation without restarting banner snowfall, the mobile drawer, and the existing landing effect.

Photos are uploaded directly to Amazon S3 with temporary credentials from the Cognito Identity Pool and Amplify Storage. The photo object has the key `profile-photos/<Cognito-identity-id>/avatar`; replacing it writes the same key and removing it deletes the object. The browser accepts JPG, PNG and WebP files up to 5 MB. Previously saved external picture URLs remain supported for older accounts; new photos are uploaded to S3. A local frontend needs a freshly downloaded `amplify_outputs.json` from the deployed backend with the storage configuration included.

### DynamoDB table and fields

The backend defines one application table, with the logical CDK resource name `ApplicationTable`. AWS generates its deployed physical table name. It uses on-demand billing and a string `id` partition key.

The `EventsByOwner` global secondary index has `eventOwnerId` (string) as its partition key and `createdAt` (string, ISO timestamp) as its sort key. It lists a user's organized events by creation time and active joined events by membership time. The participant change defines `MembersByEvent` using `eventKey` and `createdAt`. Existing membership rows already have both attributes, so the index can include them without a data migration.

Organizer event items have these top-level attributes:

| Attribute | Type | Purpose |
| --- | --- | --- |
| `id` | String | Table key, formatted as `EXCHANGE#<cognito-user-id>#<request-id>` |
| `eventOwnerId` | String | Event owner's Cognito `sub` value; also the index partition key |
| `createdAt` | String | ISO timestamp; also the index sort key |
| `exchange` | Map | The event details shown by the dashboard |
| `invitation` | Map | The current organizer-only link token and its expiration time in milliseconds |

The `exchange` map contains `id` (string), `name` (string), `budget` (number), `drawDate` (string in `YYYY-MM-DD` format), `participants` (number), `status` (`scheduled`, `active`, `completed`, or `cancelled`), `registrationState` (`open` or `closed`), and `exclusions` (number). Newly created events start with one participant, `scheduled` status, and open registration. The API treats scheduled legacy records without a registration field as open and other statuses as closed. Legacy records with a `code` field remain readable and the API omits that obsolete field.

An `INVITE#<token SHA-256>` item points to its event's table key. A `MEMBER#<Cognito sub>#<event key hash>` item points to the joined event. Active members use their Cognito subject as `eventOwnerId` for the existing index. Membership rows now keep a `state` of `joined`, `left`, `removed`, or `approved` and a `version` for conditional updates. Older rows without these attributes count as joined and use `createdAt` as their initial version. A departure or removal clears `eventOwnerId` and retains the row so the invitation API can distinguish voluntary departures from organizer removals. Membership and the participant count are updated in the same DynamoDB transaction.

### How event data is saved

Signed-in **Create Event** calls API Gateway, which invokes Lambda and writes the event to DynamoDB. **My Events** calls the API to list the current user's events. The API checks required fields, derives ownership from Cognito, and makes create requests safe to retry using a request ID.

Regular local development opens the in-memory sample preview. The generated AWS outputs activate only in explicit AWS development mode or a production build. Use the interactive simulator for persistent test data and real local Lambda integration.

Local verification used the dashboard and application Lambda handler with DynamoDB Local and simulated Cognito and API Gateway responses. A new event was visible in My Events after reloading the page. Retrying after a simulated lost save response reused the request ID and produced one event. API checks also covered invalid input, unauthenticated requests, per-user listing, conflicting retries, and newest-first ordering. Live Cognito, API Gateway, and the deployed DynamoDB table remain to be verified in an AWS test environment.

### Invitation links and joining

An organizer opens **Invite Friends** to generate or retrieve the active 256-bit invitation link while registration is open. Links are reusable for seven days while a scheduled event accepts registrations. Copy Link copies the public `/invite` URL. Share via WhatsApp opens a prefilled message with the event name, gift budget, draw date, expiration, and link. Regenerating rotates the token. Revoking or rotating removes the previous token lookup, and previously accepted memberships remain in My Events.

`POST /api/invitations/preview` receives a token in its request body and returns the event name, budget, draw date, invitation expiration, and registration state. The public URL keeps the token in its fragment. A guest can sign in or register and verify their email using the existing Cognito flow. The browser returns to the same invitation, where **Join Event** or **Decline** is an explicit choice. `POST /api/invitations/join` checks the token, expiration, event status, and registration state and joins the authenticated user exactly once. After joining, `GET /api/events/{eventId}` loads the authorized event directly so the detail view can open before the index catches up.

Organizer link operations use `POST`, `PUT`, and `DELETE /api/events/{eventId}/invitation`. The Lambda verifies the event belongs to the caller. The join transaction requires a scheduled event and the current unexpired token. Future draw functionality must transition the event out of `scheduled` when the draw completes.

Local verification passed the production build, DynamoDB Local API tests, and browser tests with simulated Cognito and API Gateway. The checks covered copy and WhatsApp message formatting, registered users with and without a session, unregistered users through email confirmation, explicit join and decline, My Events after a reload, mobile layout, expired and invalid links, rotation and revocation, owner-only management, privacy, duplicate joins, and the draw lock. AWS deployment and live end-to-end verification are pending approval.

Piyush's interactive local runner serves the current frontend at `http://127.0.0.1:5175/dashboard` and routes requests through simulated Cognito and API Gateway to the repository's Lambda handlers. The updated `winter-santa-complete.mjs` runner lives outside the repository in Piyush's local Codex visualization directory. It starts fresh in-memory DynamoDB Local using the installed Java JAR, seeds six verified accounts, supports new registration and verification, and prints the local-only credentials and code when started. Run `node <runner-path> start 5175` from the repository root and `node <runner-path> stop 5175` to shut down. The current session data is discarded at shutdown.

The runner supports the full exchange workflow, including wishlist and readiness, exclusions, matching, private reveal, withdrawal repair and gift tracking, plus event chats, friend discovery and requests, direct messages and friend invitations. It supplies deterministic local gift ideas at the Groq provider boundary, so the actual Lambda validation, limits, caching and wishlist saving can be exercised without network calls or AI credits. Profile photo upload uses a private in-memory storage adapter and Cognito profile operations are simulated. Browser API connections stay on loopback. WhatsApp uses the existing share URL, which can be inspected locally; localhost invitations work only on this computer. The production integration with Cognito, AWS storage and Groq requires separate cloud verification.

Piyush manually verified the complete invitation workflow in the interactive browser session and confirmed that all automated backend and browser integration tests passed. The final `npm run build` passed during GitHub handoff. The branch is ready for teammate review.

Event group chat and private Santa conversations are implemented on `aditya-jamge`. They replace the earlier anonymous chat preview and await cloud deployment.

### Participant management

Signed-in event members see the event roster in Event Details, including the organizer, names, roles, join dates, and total active count. The organizer joins when the event is created. Display names come from Cognito's `given_name`, `family_name`, or `name` attributes. Older accounts with no available name show their event role. The invitation preview stays public and returns only invitation details.

While an event is `scheduled`, participants can leave, and the organizer can remove a participant or approve their return from the removed participants list. Voluntary and approved participants can rejoin with a current invitation while registration is open. The organizer stays in the event. The backend rejects normal membership changes once the event is `active`, `completed`, or `cancelled`.

Joining, removal, and leaving change the membership and event count atomically. Each mutation checks the membership version to protect a newer enrollment from a delayed request. Event reads and My Events confirm membership against the base table so an outdated index entry cannot restore access.

The production build, invitation regression tests, and participant integration tests passed with local Lambda handlers and DynamoDB Local. API coverage included legacy membership rows, unauthorized access, duplicate requests, removal, departure, approved and voluntary rejoin, stale versions, counts, and post-draw locks. Chrome verified the roster with linked registration and sign-in, removal, departure, My Events, approval, and rejoin using simulated Cognito and API Gateway. The participant change reuses the current AWS services and defines the roster index, authenticated routes, scoped Cognito permission, and API function timeout in the existing infrastructure code. Cloud deployment and live verification remain pending approval.

### Event lifecycle

The organizer uses Event Details to close or reopen registration on a scheduled event, cancel a scheduled event, or complete an active event. The Dashboard and My Events show the saved status. Cancelled and completed events remain in event history. Lifecycle actions use `POST /api/events/{eventId}/lifecycle` and conditional writes against the organizer's event record. The API accepts only the four supported actions. The draw date is informational. A successful draw sets the event to `active` in the same transaction that stores its assignments. Completing a drawn event preserves its private assignments.

Closing registration pauses existing invitation links and preserves the roster. Reopening brings unexpired, unrevoked links back into use. Cancellation makes outstanding invitations unusable and keeps the existing roster visible to its members. Invitation acceptance checks the stored registration state in the same DynamoDB transaction that adds membership and updates the count. A join that commits before closure is retained. A join that attempts to commit while registration is closed adds neither a membership nor a count. Scheduled events still allow roster actions while registrations are closed.

The production build and the [DynamoDB Local integration suite](backend/test/lifecycle.integration.mjs) passed. Run the suite with `node backend/test/lifecycle.integration.mjs http://127.0.0.1:8189` against an isolated DynamoDB Local instance. The suite forces the join and close race, verifies permissions and transition rules, and exercises legacy events, link reuse, and participant actions. The mobile Chrome run covered sign-up and verification, WhatsApp prefill, closing and reopening, a stale invite, cancellation, completion, participant visibility, and the Dashboard and My Events badges. It used simulated Cognito and API Gateway. The feature reuses the existing AWS services and has been verified locally. Live verification requires an approved deployment.

### Dedicated My Events and Wishlist pages

The sidebar and dashboard shortcuts navigate to `/app/my-events` and `/app/wishlist`. My Events displays compact, illustrated exchange cards in two columns on wide screens and one column on smaller screens. The cards show real event status, registration state, organizer or participant role, budget, draw date, and participant count. All Events, Organizing, Participating, and Past filters show counts from the loaded events. Organizing and Participating include scheduled and active exchanges, while Past includes completed and cancelled exchanges. A case-insensitive name search works with the active filter. Each card opens Event Details through its arrow and includes an action menu for event details, eligible organizer invitations, and the signed-in member's wishlist. The production frontend build and isolated Chrome checks passed from 320px to 1756px, including counts, search, combined filters, keyboard dismissal, long names, empty and loading states, and navigation to the selected event's invitation and wishlist with simulated API responses.

The Wishlist page uses a compact event selector, status and View Event action, budget and readiness summary with a 0% or 100% ring reflecting the saved readiness, and two tabs for Wishlist Items and Gift Preferences. The illustrated empty state opens an inline add-item form, and existing items support editing and deletion. Unsaved fields are retained when switching tabs, while a conflict reload restores the latest saved preferences. Completed and cancelled events remain read-only. Opening My Wishlist from Event Details selects that event through the `event` URL query parameter. Both pages share the existing Cognito-authenticated APIs and provide loading placeholders, empty states, and retry feedback. The production build and Chrome checks passed from 320px to 1754px, including adding, editing, deleting, budget warnings, preference drafts and saves, readiness and undo, event selection, read-only cancellation, stale-revision recovery, empty and loading states, and View Event navigation with simulated API responses. Previous browser checks also verified direct routes and Back/Forward navigation. No AWS infrastructure changes were needed. Live cloud verification is pending.

### AI Gift Concierge and credit controls

The `/app/ai-gift-concierge` page sends recipient interest, maximum whole-rupee budget, and optional context to authenticated `POST /api/ai-gift-concierge`. API Gateway verifies Cognito authentication, and Lambda derives the quota/cache identity from the verified access token. Lambda invokes Groq `openai/gpt-oss-20b` once per reserved generation through its HTTPS chat completions API with strict JSON schema output, a 500-completion-token cap, low reasoning effort, no automatic model retries, and a 15-second inference timeout. Context is limited to 200 characters and combined prompt text to 1,000 UTF-8 bytes. Output is checked for distinct names, valid prices within the budget and at most five recommendations. Prices are presented as estimates.

The existing application table stores `CONCIERGE#TOTAL`, `CONCIERGE#DAILY#<user>#<IST date>`, `CONCIERGE#GROQ#MINUTE#<minute>`, `CONCIERGE#GROQ#DAY#<IST date>`, and `CONCIERGE#CACHE#<user>#<prompt hash>` items. One DynamoDB transaction reserves a request against all four counters and claims the prompt before contacting Groq. Each user can generate up to 10 new requests per India calendar day. The project has a shared cap of 4 new requests per minute, 90 new requests per India calendar day, and 1,000 total reserved calls. The total does not reset automatically. The Groq caps leave headroom below the documented free plan request limits of 10 RPM and 100 RPD for GPT-OSS 20B; provider-specific quotas may vary. Duplicate requests reuse the same-day cache or receive an in-progress response. The 60-second pending lease prevents overlapping calls for identical prompts. A failed or timed-out call retains its reservation to prevent retries from bypassing the limits. Cached recommendations remain available after limits are reached. The cache stores generated recommendations without storing raw additional context.

The frontend uses the shared loading button and displays distinct Groq AI, cached, and sample result labels. If the service is unavailable or a limit is reached, the local sample catalog remains usable and the error is shown. Existing wishlist save functionality is retained. The full production build, isolated concierge integration suite with mocked Groq, and existing lifecycle and wishlist suites passed. Local Amplify synthesis confirmed the Groq SSM secret reference, removal of the Bedrock permission, and absence of a Groq key value from the Lambda template. No Groq inference request was sent. Aditya configured `GROQ_API_KEY` as a shared Amplify secret, and the expected SecureString metadata was verified. [Groq model documentation](https://console.groq.com/docs/model/openai/gpt-oss-20b), [rate limits](https://console.groq.com/docs/rate-limits), and [Amplify secrets](https://docs.amplify.aws/react/deploy-and-host/fullstack-branching/secrets-and-vars/) describe these configurations.

#### Previous Bedrock deployment and diagnosis

The first Mumbai Bedrock deployment (Amplify job 2) failed because CDK passes the API Gateway stage's `RouteSettings` map through directly to CloudFormation, which requires the nested keys `ThrottlingRateLimit` and `ThrottlingBurstLimit`. The stack rolled back successfully. The keys were corrected at `5b38209`, and a local synthesis of the complete Amplify backend verified the emitted stage route settings with the same 2 requests per second and burst of 5. Mumbai Amplify job 3 succeeded, CloudFormation reported `UPDATE_COMPLETE`, and the deployed API Gateway stage returned both correct throttle values. The public health route returned `status: ok` and an unauthenticated concierge request returned HTTP 401. These checks incurred no Bedrock inference requests. Live authenticated model invocation remains pending.

Live diagnosis after the deployment showed that the new AWS account cannot currently invoke Nova Micro. Lambda logged `ValidationException`, and a single one-token direct CLI Converse diagnostic request returned `ValidationException: Operation not allowed` without producing model output. The APAC inference profile is active, model region and entitlement are available, and IAM simulation permits the invoke operation, but model authorization is `NOT_AUTHORIZED`. The account's applied Nova Micro cross-region token, request-per-minute, and daily-token quotas are all zero. AWS documents this error as an account security or access restriction requiring AWS Support. The local application quotas and sample fallback remain active while AWS model access is unresolved.

Regional checks also confirmed that Nova Micro is unauthorized and has zero applied invocation quotas in Sydney and Oregon. A one-token direct Sydney Converse request was rejected with the same error, before any model output. Sydney availability checks for Nova Lite, Nova 2 Lite, Ministral 3B, GPT OSS 20B, and Nemotron Nano 9B also returned `NOT_AUTHORIZED`. Mumbai and Sydney Bedrock Mantle inference quotas checked were zero. Switching regions or these models does not currently resolve the new account's Bedrock access restriction.

### Private wishlists and participant readiness

**My Wishlist** opens the signed-in member's wishlist for the selected event. Members can save preferences, interests, and items to avoid, and add, edit, or delete wishlist items with a name, description, estimated price, optional HTTP or HTTPS link, and high, medium, or low preference. The editor shows the event budget and flags individual items above it. The wishlist is editable in `scheduled` and `active` events and read-only in `completed` and `cancelled` events.

The existing table stores one `WISHLIST#<event key hash>#<Cognito sub>` record per event and member, including the organizer. It contains the draft, a revision used to reject stale writes, and an optional readiness stamp tied to the current membership. The API returns an empty wishlist until the member saves. A returning member can read their own saved wishlist and starts pending in the new enrollment. The existing DynamoDB grants cover the underlying operations used by the transactional reads and writes. [DynamoDB IAM transaction permissions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html)

`GET` and `PUT /api/events/{eventId}/wishlist` and `PUT /api/events/{eventId}/readiness` use the caller's Cognito subject and check current event membership. Writes check both the event status and membership inside the transaction. The roster exposes only each member's readiness and totals. A member can mark ready after saving at least one item or any gift note and can undo readiness. Clearing all saved content returns them to pending. Readiness stays optional for the draw.

The member's wishlist editor reads and writes their own data. The private recipient route loads the saved draw assignment and verifies both memberships and the matching event, Santa, and recipient before sharing the recipient's draft. This read access applies to active and completed events. Organizers have the same assignment-level access as other members.

The production build and [wishlist integration suite](backend/test/wishlist.integration.mjs) passed. The suite runs as `node backend/test/wishlist.integration.mjs http://127.0.0.1:8189` against isolated DynamoDB Local. It covers cross-account and cross-event isolation, organizer privacy, validation, lifecycle restrictions, readiness, rejoin, and an edit racing with departure. The lifecycle suite passed again. Mobile Chrome verified item editing and deletion, budget warnings, persistence, preferences, readiness counts, invitation registration, and read-only access after cancellation. These changes reuse the existing AWS services and await an approved deployment for live verification.

### Secret Santa engine

Organizers use Manage Exclusions in Event Details to add and remove mutual prohibited pairings. The backend validates both people as current members, canonicalizes the pair, and rejects duplicate and self-pair rules. Scheduled events store `mutualExclusions` on the existing event item. Leaving or removal prunes that member's exclusions and updates the count in the same transaction. Organizer-only exclusion routes are `GET`, `POST`, and `DELETE /api/events/{eventId}/exclusions`.

`POST /api/events/{eventId}/draw` requires the organizer, scheduled status, closed registration, and at least three joined participants including the organizer. It uses randomized Hopcroft-Karp bipartite matching with self-assignment and mutual exclusions forbidden. This finds a complete one-to-one matching when one exists. An impossible matching returns a conflict without changing status or saving assignments. Readiness remains optional.

Joins, departures, removals and exclusion edits update a server-generated `drawRevision` on the event. Older events without it remain compatible. The draw strongly reads membership records from the existing event index and verifies the roster count, then checks the same revision and closed scheduled status inside a DynamoDB transaction. The transaction creates a private `DRAW#<event key hash>` item and activates the event together. Concurrent membership or exclusion changes invalidate the draw snapshot and a second draw cannot overwrite the saved item. Storage is bounded by the existing DynamoDB item size limit.

`GET /api/events/{eventId}/recipient` derives the giver from verified Cognito identity and returns their own recipient's name, event budget, wishlist draft, assignment version and optional change notice. The entire mapping stays server-side. The Event Details reveal panel gives members the option to review recipient interest and preference text in the existing AI Gift Concierge. That context is held in the signed-in frontend session and sent only upon an explicit gift-ideas request. No recipient identity or assignment map is passed to Groq. The existing UI and shared Button component are reused.

`npm run build` passed. `node --test backend/test/matching.test.mjs` tested all 1,096 mutual-exclusion graphs for three to five participants against a brute-force solver, plus randomized and larger rosters. The [draw integration suite](backend/test/draw.integration.mjs) runs with `node backend/test/draw.integration.mjs http://127.0.0.1:8189` on isolated DynamoDB Local. It verified impossible matching, exclusion validity and pruning, closed registration, atomic storage and races with membership and exclusion changes, duplicate draws, and private recipient access for every member. Existing lifecycle, wishlist and mocked Groq integration suites also passed. Chrome verified three individually authenticated members through joining and registration, saved wishlists, an impossible draw, exclusion removal and successful draw, each member's separate recipient reveal, AI context prefill, and mobile layout. No additional AWS services were introduced.

### Intelligent dropout handling and assignment rebalancing

For active drawn events, a participant can request withdrawal in Event Details. `POST /api/events/{eventId}/dropout-request` records a pending request on their membership after verifying it can be repaired. Repeated requests return the same pending request. The organizer can approve a pending request or initiate removal using `POST /api/events/{eventId}/dropouts`; the organizer's own membership stays in the event. Requests do not end membership until the organizer completes the repair. Completed events cannot accept dropouts. At least three active participants must remain, and a dropout with no valid matching fails without changing the event, membership or draw.

The repair first connects the giver who previously drew the departed person directly to the departed person's former recipient. If that would create a self-assignment or violate a mutual exclusion, the Hungarian minimum-cost bipartite assignment algorithm finds a feasible matching. A preserved assignment costs zero and a changed assignment costs one, so a valid minimum-cost result preserves the maximum possible number of existing recipients. The original draw remains intact when the minimum or feasibility rule fails.

The private draw record now has a numeric assignment `version`, beginning at one for new and legacy unversioned draws. Approvals and organizer removals carry the current assignment and membership versions, and approvals carry the pending request ID. One transaction writes the departed membership tombstone, updates event participant and exclusion counts, prunes their rules, and writes the repaired assignments with the incremented version. Conditions on the draw version, membership, active event and draw revision prevent concurrent or stale operations from overwriting a newer draw. The remaining participants' readiness and wishlists stay intact. The departed member loses event and wishlist access immediately and cannot reveal a recipient.

An assignment-change notice goes to the giver whose assigned recipient changed, stored on that giver's assignment with the change version and time. My Events and the existing Notifications panel expose only the signed-in giver's notice. Viewing notifications marks them read for the current frontend session. The app refreshes visible active events and open active rosters automatically. A revealed recipient is refreshed when the draw version changes, and the Lambda rechecks the saved version after reading recipient details to prevent a stale proof from revealing old wishlist data. The Concierge discards superseded recipient context and verifies the assignment before submitting recipient-derived text to AI. Gift progress and gift-impact confirmation now participate in the same dropout repair transaction, as described below.

The production build passed. `node --test backend/test/matching.test.mjs backend/test/rebalancing.test.mjs` verified direct repair, sequential repair, two-person cycles, blocked pairings, impossible matching and minimum-cost optimality against a brute-force solver for compatible graphs of four to six people. The [dropout integration suite](backend/test/dropout.integration.mjs) runs as `node backend/test/dropout.integration.mjs http://127.0.0.1:8189` against isolated DynamoDB Local. It verified both dropout paths, legacy draw versions, duplicate and concurrent requests, impossible repair with unchanged data, stale reads, assignment confidentiality, notifications and lifecycle locks. The draw, lifecycle, wishlist and mocked Groq suites also passed. Chrome with five isolated local accounts verified participant requests, organizer approval, automatic recipient and roster refresh, private notifications, a second dropout, stale Concierge context removal, the minimum roster guard, mobile layout, and denial of departed event and recipient access. The earlier three-account draw, invitation registration, wishlist, reveal and AI context Chrome regression passed again. The existing AWS services and application table are reused.

### Gift exchange tracking

Event Details shows separate outgoing and incoming gift progress. The giver marks `PENDING` as `PURCHASED`, then marks `PURCHASED` as `SHIPPED`. The recipient alone confirms `SHIPPED` as `RECEIVED`. These are manual, sequential status changes available while the event is active. Completion preserves the gift history and makes tracking read-only. The organizer sees aggregate counts for the four statuses and total received, with the same individual privacy rules as other participants.

`GET` and `PUT /api/events/{eventId}/gifts` derive the caller's outgoing and incoming assignments from the private draw. Responses include only the caller's progress, own history and warnings, plus organizer-only aggregate counts. Incoming gift responses never carry the giver's identity. Each new draw persists `giftTracking` on all assignment entries with status `PENDING` and revision zero. Legacy assignments default to pending until a gift write or repair normalizes them. Status updates require the current assignment version and gift revision. A draw-wide `trackingRevision` guards against concurrent whole-draw writes, and an event condition verifies active status at commit. A retry of the same successful status request is idempotent.

When a dropout changes or removes an assignment, the former tracking record is archived in `GIFT_HISTORY#<event key hash>#<prior assignment version>` in the existing table. The repaired draw, archive, departed membership and participant count are committed together. Unchanged assignments preserve their tracking; changed assignments start at pending and revision zero. Current members can read their own archived outgoing and incoming statuses without counterpart identifiers. Departed members' event access ends as before.

If a repair affects a purchased, shipped, or already received gift, Lambda returns a gift-impact confirmation containing only the number affected and the current tracking revision. The organizer must explicitly confirm this before removal or approval can succeed. Concurrent changes invalidate the confirmation and repair conditions. Affected remaining members see private warnings about previous gift progress. The incoming recipient receives purchased and shipped notices, and the giver receives the receipt confirmation notice through the existing in-app Notifications panel. The private tracking panel refreshes from the assignment and tracking revisions.

`npm run build` passed. The [gift tracking integration suite](backend/test/gifts.integration.mjs) runs against isolated DynamoDB Local with `node backend/test/gifts.integration.mjs http://127.0.0.1:8189`. It verifies status transitions, giver and recipient permissions, aggregate privacy, concurrent and duplicate writes, legacy draws, tracking preservation and reset, sequential repairs, private history, stale gift-impact confirmation, and a gift update racing a repair. The existing dropout, draw, lifecycle, wishlist and mocked Groq integration suites and matching/minimum-cost tests passed. Mobile Chrome with five locally simulated accounts tested purchase, shipment, receipt, incoming identity confidentiality, organizer totals, declined and accepted gift-impact confirmation, archived progress, notifications and revoked event access. The previous five-account dropout browser regression passed again, including recipient refresh and stale Concierge context removal. The feature reuses the current AWS resources and awaits approved deployment for live verification.

### Event dashboard and chat

View Event opens the dedicated `/app/event?event=<eventId>` workspace with Overview, Participants, Chat, Gift Tracking, Activity and Settings. The roster has organizer action menus and scrolls inside its overview card. Revealing a recipient expands their private assignment with budget, suggested gift range, wishlist, preferences and shortcuts to AI Gift Concierge. Wishlist checkboxes are a temporary shortlist in the current view. The event progress card stays directly below the roster when the assignment expands.

The event Chat tab contains a group conversation and two private conversations. The group is available to current members and displays sender names. After the draw, My Santa identifies the giver only as Anonymous Santa; My Recipient displays the assigned recipient's name to the giver. The global Messages entry opens the real event conversations via `/app/event?event=<eventId>&tab=chat`. Chat updates while visible every 12 seconds, supports earlier message pages and text or emoji messages, and shows unread counts for other conversations within the current chat view. Completed or cancelled events are read-only.

Authenticated `GET` and `POST /api/events/{eventId}/chat` use current event membership and draw assignments. Lambda derives private conversation keys internally, returns only the authorized conversation's messages, and omits internal message IDs, membership IDs, sender IDs and assignment relationships. DynamoDB uses `CHAT_MESSAGE#<hash>` records with an isolated `CHAT#<hash>` conversation partition in the existing `MembersByEvent` index. Posts validate the current assignment version and membership within a transaction. A client request ID makes successful message retries idempotent. A dropout opens a new private conversation for each changed pair; unchanged pairs retain their history. Departed members lose access immediately. This reuses the existing Cognito, API Gateway, Lambda and DynamoDB resources with two new API methods. No new AWS service or table is required.

The production build and [chat integration suite](backend/test/chat.integration.mjs) passed against isolated DynamoDB Local, covering group visibility, private sender anonymity, recipient visibility, duplicate messages, authorization, dropout isolation and completion. The chat backend still needs deployment through Amplify before the local frontend can send real messages using the Mumbai AWS configuration.

### AI Gift Concierge layout and "Santa is thinking" animation

On tablets and phones the Concierge page is a single column in this order: the form, then Santa or the results, and only then the How It Works guide. Before this, the results appeared below the whole guide card, so on a phone nothing seemed to happen after tapping Get Gift Ideas. The page now scrolls to the output area when a request starts, and scroll anchoring is turned off for this page so the browser does not jump past the results when Santa is replaced by them. On phones the result cards use a full-width Save to wishlist button and tighter spacing.

While ideas are generated, a pixel-art "Santa is thinking" scene replaces the old spinner-only wait. It is drawn from text-based sprites in `SantaThinking.tsx` as crisp SVG rectangles, with CSS stepped animations: Santa bobs, blinks and glances around, a thought bubble cycles through a gift, star, tree and heart, snow falls over a night sky, and a block progress bar chases along with rotating messages such as "Checking the nice list…". The scene also shows for signed-out sample results and always lasts at least 1.8 seconds, so instantly cached answers still give clear feedback. Screen readers hear a single status message, and the animation is switched off when the user prefers reduced motion. No new AWS service is involved.

Verified in Chrome with a temporary local harness (real Lambda handlers on DynamoDB Local, mocked users and a mocked, delayed Groq response) at 320, 375, 768, 1366 and 1920px: the form fits the first screen on phones, the scene scales and stays inside the card, results land in view without a scroll jump, and there is no page-level horizontal overflow at 320px. The harness was removed afterwards. The production build passed.

### Friend event invitations

Besides the shareable link, an organizer can invite people from their friend list. In **Invite Friends**, a new Invite a friend list shows each connected friend with an Invite button (Invited and In event states are shown instead when they apply). The friend receives a chat message in `/app/messages` that renders as an invitation card with the event name, budget and draw date and Accept and Decline buttons. After accepting, the card links to View event, and the organizer's copy of the card updates to show that the friend joined or declined. Accepting adds the event to the friend's My Events.

New authenticated routes: `POST /api/messages/{friendId}/invites` (the organizer sends an invitation for one of their own events) and `POST /api/messages/{friendId}/invites/{inviteId}` (the friend answers with `accept` or `decline`). Lambda requires an accepted, unblocked friendship, an event that is scheduled with registration open, and that the caller organizes the event. The recipient must not already be in the event. Each invitation has a `FRIEND_INVITE#<id>` record with the event details at the time and its state, and a `FRIEND_INVITE_PENDING#<hash>` guard that prevents a second pending invitation to the same friend for the same event; declining frees the guard. Sending writes the chat message, the invitation record, the guard and checks on both friendship records and on the open event in one transaction. Accepting uses the same membership rules as the link: a removed participant must ask the organizer first, and closed registration blocks it. It writes the membership, the participant count and revision, the new invitation state and the guard removal in one transaction, so simultaneous taps join once. If the friend joined another way, such as the link, the invitation is simply marked accepted. While registration is closed or the event is cancelled the card shows that the event is no longer accepting participants, and reopening registration restores the buttons. Removing a friend or blocking them ends the invitation's use.

The [friend invites integration suite](backend/test/friend-invites.integration.mjs) runs as `node backend/test/friend-invites.integration.mjs http://127.0.0.1:8189` against isolated DynamoDB Local. It covers authentication, validation, only friends and only organizers, the duplicate guard, accept and decline, concurrent accepts, re-inviting after a decline, closed and reopened registration, joining another way, unfriending, and that responses expose no internal IDs. The direct messages, lifecycle, connections and chat suites passed again. A temporary local harness verified in Chrome with two accounts: sending from the Invite panel, the card arriving in the friend's chat, Accept, View event, the organizer's card updating, and the phone layout. The harness was removed afterwards. No new AWS service or table is introduced; Amplify must deploy the two new routes.

### Event page on tablets and phones

On screens up to 970px wide, the event Overview shows the most useful cards first: the Secret Santa assignment (including the organizer's registration and draw controls), then gift tracking, then the chat shortcuts, then the event gift progress summary, and the roster last (it has its own Participants tab). Before the draw the roster follows the assignment card, because the organizer is still gathering people. On phones the header, facts and wishlist and invite buttons are compact, and the six section tabs form one sticky, horizontally scrolling row that centers the open section, so Chat and Gift Tracking are one tap away from anywhere on the page. The roster no longer scrolls inside a small box on these screens. Before the draw, the Chat & Connect card offers only the event group chat and a note that the private Santa and recipient chats open after the draw.

Fixed along the way: the gift artwork overlapping the Reveal My Recipient text, the "(Anonymous Santa)" label detaching from the Chat & Connect heading, a stray horizontal scrollbar in the roster list, "Purchased" breaking mid-word in gift steps at tablet width, the organizer crown icon wrapping onto its own line, and low contrast for the event title over the chalet photo. Verified in Chrome with a temporary local harness (real Lambda handlers on DynamoDB Local, mocked users, a drawn event with gift progress and chat, and a scheduled organizer event) at 320, 375, 768, 1024, 1366 and 1920px, with no page-level horizontal overflow on Dashboard, My Events, Connections, Messages or Event pages at 320px. The harness was removed afterwards.

### Friend Connections

The `/app/connections` page follows the four-tab reference: My Friends, Requests, Sent, and Discover People. The Requests tab includes Incoming, Ignored, and Blocked filters. Rejected requests appear only in the recipient's Ignored list, where the recipient can dismiss the record, connect again, or block the account. Discover People shows suggestions and shared event counts from the user's accessible participant rosters, and supports registered name, preferred username, or exact email search. My Friends has a local name search and a Message button that opens the friend's direct conversation. Members can connect with any other registered account directly from a participant's three-dot menu, including organizers and non-organizer members. The participant menu reflects existing connection status. A block clears the existing relationship and prevents requests in either direction while leaving event membership and Santa assignments unchanged.

The authenticated routes `GET /api/connections`, `POST /api/connections`, `POST /api/connections/search`, and `POST /api/connections/discover` use the verified Cognito caller identity. Lambda searches the existing user pool by exact email or bounded name and preferred username prefix filters, and validates a target's Cognito subject before creating a relationship. [Cognito search documentation](https://docs.aws.amazon.com/cognito/latest/developerguide/how-to-manage-user-accounts.html) describes the supported filters. DynamoDB stores two mirrored `CONNECTION#<hash>` records per relationship. A common revision and conditional transaction update both records atomically, and the existing `MembersByEvent` index stores each visible user list under a separate `CONNECTIONS#<hash>` partition. Blocking is visible to the blocker only, and a blocked account cannot discover who blocked them through the API. No additional AWS services or tables are introduced.

The production build and [Connections integration suite](backend/test/connections.integration.mjs) passed with isolated DynamoDB Local and mocked Cognito lookups, including authorization, email/name/username search, request races, rejection and ignored list privacy, cancellation, acceptance, removal, blocking in both directions, and unblocking. The frontend uses the shared animated Button component and refreshes the Connections page every 15 seconds while visible. The new API methods need Amplify deployment before the AWS-connected frontend can use them.

### Friend messaging

`/app/messages` lists the signed-in user's current friends with their latest message, time and unread count, and opens a private conversation with the selected friend. Its Events tab keeps the earlier event conversations: each event opens its group and Santa chat. The Message button on My Friends opens `/app/messages?friend=<id>`. The page reuses the event chat look, with paged history, emoji, Enter to send, and a mobile list-to-thread layout. It refreshes the conversation list every 10 seconds and the open thread every 5 seconds while visible.

Authenticated routes `GET /api/messages`, `GET` and `POST /api/messages/{friendId}`, and `PUT /api/messages/{friendId}/read` use the verified Cognito caller. Lambda allows messaging only between friends whose connection records are `connected` and unblocked. Each send is one DynamoDB transaction that checks both mirrored connection records still have the same revision and state, so a removal or block racing a send cannot slip a message through. A client request ID makes retries idempotent, and reusing an ID with different text is rejected. Messages are limited to 500 characters. Removing a friend or blocking ends access in both directions at once. Reconnecting restores the earlier history. Blocking never reveals who blocked whom, and responses expose no internal IDs.

Storage reuses the existing table and `MembersByEvent` index. `DM_MESSAGE#<hash>` items sit in a `DM#<hash of the sorted pair>` partition, sorted by send time. A private `DM_READ#<hash>` marker per person records what they have read, and it can only move forward. Unread counts come from the server, so they persist across devices and reloads, and are capped at 99. No new AWS service or table is introduced.

`npm run build` passed. The [direct messages integration suite](backend/test/direct-messages.integration.mjs) runs as `node backend/test/direct-messages.integration.mjs http://127.0.0.1:8189` against isolated DynamoDB Local. It covers authentication, validation, strangers and pending requests, idempotent sends, privacy between conversations, unread markers that cannot move backwards, pagination, concurrent sends, removal, reconnection and blocking. The connections, chat and matching suites passed again. A temporary local harness ran the real Lambda handler on DynamoDB Local with mocked users and verified in the browser: friend list and unread badge, opening and sending a message, live delivery between two accounts, the Message button deep link, the Events tab, and the mobile layout. The harness was removed afterwards. Amplify must deploy the new routes before the AWS-connected frontend can send real messages.

### Christmas Championship Phase 1

The optional event-specific championship foundation is implemented on `piyush-patil`. It reuses the existing Cognito identity, HTTP API, Lambda, DynamoDB table and event membership transactions. Championship state is stored under an event's canonical `memberEventId`, so the organizer's UUID and a member's opaque event identifier resolve to the same records. The lifecycle is DRAFT, REGISTRATION_OPEN, READY, IN_PROGRESS, FINISHED, CHAMPION_DECLARED and CANCELLED. Enrollment is capped at twelve competitive players, at least three are required to close enrollment or start gameplay, and the first official game locks the roster. Each official game requires all remaining enrolled players to join and mark ready. A new enrollment version prevents stale lobby readiness after withdrawal and re-enrollment. Only one official game may be active at a time. Practice play has separate rooms and cannot change championship standings.

The organizer can configure published rules, one physical grand prize and the schedule for Christmas Trivia Battle, Emoji Decode, Santa Scribble, Christmas Memory Battle and Save the Snowman. The event dashboard now includes a Championship workspace with enrollment, roster, game cards, official and practice lobbies, leaderboards, prize details and management controls. Existing event notifications include championship changes and upcoming game dates. Gameplay becomes read-only when the event is completed or cancelled; unfinished championships are cancelled transactionally at event closure. Existing participant leave/removal and post-draw withdrawal transactions also revoke competitive eligibility. A locked championship cancels if fewer than three eligible players remain. Finished scores remain recorded, and the champion's prize is assigned only after all five official scores are finalized and a unique eligible winner exists. A tied first place blocks declaration until tie-break play is implemented.

The shared engine is in `backend/src/championship.ts`, `championship-contract.ts`, `championship-store.ts`, `championship-games.ts` and `championship-realtime.ts`. It exposes authenticated GET/POST `/api/events/{eventId}/championship`, POST `/api/events/{eventId}/championship/rooms`, and GET/POST `/api/events/{eventId}/championship/rooms/{roomId}` through the existing Lambda. New item prefixes are `CHAMP#`, `CHAMP_PLAYER#`, `CHAMP_ROOM#`, `CHAMP_ROUND#`, `CHAMP_ANSWER#`, `CHAMP_SCORE#`, `CHAMP_BOARD#`, `CHAMP_PRIZE#`, `CHAMP_CONTRIBUTION#` and `CHAMP_AUDIT#`. Drawing batch records will be introduced with Santa Scribble's gameplay. Versioned room and round state, unique request identifiers, authoritative timestamps and deadlines, conditional writes, and atomic score/leaderboard transactions handle concurrent actions and prevent duplicate official scores. The game adapter exposes independent public and private state, per-player projections, validated updates and normalized scoring. Official scores are capped at 100 per game and 500 total. No answer keys, hidden game state or private submissions are included in public projections or broadcast messages.

The transport-independent publisher emits safe event invalidations with championship, room and round revisions and server timestamps. The local-only broker in `backend/test/championship-broker.mjs` uses authenticated server-sent events with membership revalidation and snapshot recovery. The neutral fixture in `backend/test/championship-fixture.mjs` provides timed engine tests without implementing any individual game. All five game cards are explicitly marked upcoming; production starts are blocked until real adapters are registered. The local runner explicitly labels test actions and points as simulated. The organizer can record and confirm fictional contribution pledges only when the local broker is configured; there is no fee, real contribution collection, wallet or payment processing.

Use `winter-santa-championship.mjs` in Piyush's external Codex visualization directory from the repository root (`node <runner-path> start 5188` and `node <runner-path> stop 5188`). It uses the same six local accounts, verification code, in-memory DynamoDB Local and simulated Cognito/API Gateway/Groq as the previous runner. The new Championship session is separate from the previous interactive instance, preserving its local data. Keep using isolated local environments for Championship development. AppSync Events and API Gateway WebSocket remain potential production transports; no new AWS services have been provisioned, the AppSync organization permission issue remains unresolved, and all cloud deployment requires approval.

Verification passed `npm run build`, all eleven isolated DynamoDB Local integration suites, and all five matching/rebalancing tests. `backend/test/championship.integration.mjs` exercises membership authorization, concurrent enrollment at the twelve-player limit, schedule restrictions, enrollment-version readiness reset, roster locking, practice isolation, validated and idempotent submissions, concurrent round transitions, deadline enforcement, five official neutral test sessions totaling at most 500 points, prize declaration, private-state confidentiality, event notifications and both membership and post-draw dropout integration. Three concurrent Chrome sessions verified the championship workspace, enrollment, lobby readiness, real authenticated SSE notifications, concurrent submissions, synchronized timers, reopening a live room after reload, mobile layout and zero AWS browser requests. The existing recipient reveal, event dashboard, chat, gift tracking, Connections, Messages, simulated Concierge and profile browser checks also passed. Individual games, the tie-breaker round and production real-time transport are subsequent phases.

## Our problem statement

### Secret Santa, Sorted

Run a Christmas gift exchange for friends in different cities. Set a budget, let people share a wishlist privately, and tell each person who they drew.

**The hard part**

Making a valid draw when some pairs are off-limits, then handling a late dropout without revealing the assignments.

## Winter Hacks X AWS Builder Center

Four days to build on AWS, from wherever you are in India. Make winter easier for someone or bring a little festive cheer. **The top 10 students get a fast-track interview at Amazon, and the eight best projects win prizes worth ₹10 lakh.**

### How it works

1. **Build.** Ship a project on AWS between December 17 and 20.
2. **Get shortlisted.** The top 10 students from top projects go forward.
3. **Interview.** Straight to Amazon, for a 6-month internship or a full-time role.

### Prizes worth ₹10 lakh

Eight winning teams, paid in AWS credits to keep building with.

| Place | Prize |
| --- | --- |
| 1st | **$3,000** in AWS credits |
| 2nd–8th | **$1,000 × 7** in AWS credits |

### The brief

#### Build for winter, run it on AWS

Make a cold morning easier, help someone get home through the fog, or give friends a new way to celebrate Christmas together. Pick something people will want to use this season and build it with AWS.

#### Build with AWS

Use AWS open-source tools on your own machine, AWS cloud services, or a mix of both. Show where AWS fits and how your project works in your demo video.

### Tools and services listed in the hackathon brief

#### Open source

Runs locally, no AWS account needed.

- Strands Agents
- PartyRock
- SAM CLI
- LocalStack
- Finch
- EKS Anywhere
- Firecracker
- Corretto
- OpenSearch
- Cedar

#### AWS cloud services

Live on AWS, with a link to share.

- Lambda
- API Gateway
- EC2
- Lightsail
- Amplify
- ECS · Fargate
- S3
- DynamoDB
- RDS
- Cognito
- SageMaker AI

### Schedule

| Day | Milestone | Details |
| --- | --- | --- |
| Thu, Dec 17 | Starts at 8 AM | The clock starts at 8 AM IST. Form a team, pick an idea, make the repo. |
| Fri, Dec 18 | Build | A full day of it, with the community on Discord when you get stuck. |
| Sat, Dec 19 | Build | Get it working end to end, then start on the demo video. |
| Sun, Dec 20 | Submit by midnight | The form closes at midnight IST. Submit the repo, write-up, and a demo video under three minutes. |

### What judges look for

Build a working project with AWS that makes winter easier for someone or gives people a new way to celebrate the season.

#### Idea and impact

Tell us who it's for and why they'd use it this season. **What does it help them do, or what makes it fun to play or share?**

#### Built on AWS

Build with AWS open-source tools, or deploy on AWS services. Start on the AWS Free Tier, which gives a new account up to $200 in credits. **Using an AWS open-source project or AWS services is mandatory to win a prize.**

#### Design and usability

It should be clear to pick up and easy to get around. **Would someone who isn't on your team know what to do with it?**

#### The execution

Show a feature that works end to end. One working feature matters more to the judges than polish or a long feature list.

#### The demo video

Record a demo under three minutes that shows what the project does, who it is for, and where AWS fits. The recording is the only demo the judges will see.
