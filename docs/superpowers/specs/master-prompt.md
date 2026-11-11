CODEX MASTER PROMPT

Build “Next Up” — A Private Social App for Friend Groups

You are acting as a senior full-stack engineer, product designer, mobile UX specialist, and software architect.

Your task is to design and implement a complete, functional, production-oriented, mobile-first web application, provisionally named Next Up.

The app is designed for private friend groups that commit to regularly organizing activities together. Every week, one member is randomly selected to organize an activity. The group votes on the proposal, members confirm their availability, and the activity becomes a shared memory through pictures and event history.

This should feel like an exceptionally well-designed, premium iOS application: elegant, fluid, intuitive, fun, and polished.

This is not a request for a static prototype or UI demonstration. Build the working application with real authentication, database persistence, backend logic, authorization, uploads, notifications, and usable end-to-end workflows.

If this is an existing repository, inspect it first and reuse suitable infrastructure. If starting from scratch, initialize the project using the architecture below.

Make reasonable technical decisions autonomously. Do not repeatedly stop to ask implementation questions. Document important assumptions and limitations.

⸻

1. PRODUCT VISION

The philosophy of the app is simple:

Friendships are maintained by actually doing things together.

The app should make regular activities easy to organize, remove the burden from the same people always planning everything, encourage participation, and preserve memories.

The experience combines:

* Fair weekly organizer rotation.
* Activity proposals and democratic voting.
* Volunteer organizer challenges.
* Group availability and attendance tracking.
* Physical attendance verification.
* Shared and protected photo galleries.
* An activity and memory timeline.
* Invitations and private friend groups.
* Smart notifications.
* Personal activity ideas.
* Group calendars.
* Yearly recaps.

The tone should be social and playful, but the actual interface must remain clean and premium.

Avoid turning this into a complicated corporate event-management tool.

2. TECHNOLOGY AND ARCHITECTURE

The application must work particularly well on iPhones but should also support Android phones and desktop browsers.

Build it as an installable Progressive Web App (PWA).

Suggested stack:

* Next.js with App Router.
* React and TypeScript.
* Tailwind CSS.
* shadcn/ui or similarly high-quality, accessible UI components.
* Lucide icons.
* Supabase for PostgreSQL, authentication, and private file storage.
* PostgreSQL Row Level Security for group isolation.
* Zod for input validation.
* Server-side authorization for every sensitive action.
* A reliable scheduling mechanism for weekly rotations, deadlines, and notifications.
* Standards-based Web Push using service workers and VAPID.
* WebAuthn/passkeys for the protected gallery.
* Vercel or a comparable deployment platform.

Use current, stable, mutually compatible versions.

Prefer a simple, maintainable architecture with minimal infrastructure costs. This is initially for small friend groups, but the data model should support multiple independent groups.

Structure the code so that the web application can later share its backend with a native iOS application.

Create modular services for:

* Authentication and invitations.
* Groups and memberships.
* Rotation and rounds.
* Proposals and voting.
* Volunteer organizer requests.
* Availability and attendance.
* Check-in verification.
* Photos and galleries.
* Vault authentication.
* Notifications.
* Recaps.

Never place security-critical business logic exclusively on the client.

3. INVITE-ONLY AUTHENTICATION

The app must not allow unrestricted public registration or public discovery of groups.

Users access the app through invitations.

Requirements

1. An existing group administrator can invite a friend using an expiring invitation link, optionally tied to an email address.
2. A new user follows the link and registers or signs in.
3. Support secure passwordless email authentication.
4. Invitations should be revocable and protected from unauthorized reuse.
5. Existing users can join another group through a valid invitation.
6. Each user has one account and can belong to multiple groups.
7. Users can switch between their groups.
8. Each group has completely separate data.
9. Group content cannot be accessed by people outside that group, even if they know a direct URL.
10. Provide a secure first-owner bootstrap process without enabling unrestricted sign-up.

User profile

Each user has:

* Display name.
* Profile picture or avatar.
* Email.
* Optional short biography.
* Notification preferences.
* Passkey registration status.

Roles

Support three roles:

* Owner: Creates and controls the group.
* Admin: Can invite members, manage group settings, and moderate content.
* Member: Can participate in all normal group activities.

Allow an authenticated, authorized user to create an additional private group without confusing its data with other memberships.

4. GROUPS AND GROUP DASHBOARD

Each group has:

* Name.
* Optional group photo or cover.
* Description.
* Members.
* Creation date.
* Configurable timezone.
* Optional preferred currency.
* Activity history.
* Organizer rotation.
* Individual group settings.

The default timezone can be Europe/Zurich but must be configurable.

Main dashboard

This is the most important screen.

It should immediately communicate:

Who is organizing this week?

Display a visually prominent organizer card with their picture and name.

Below it, show the current state of the activity:

* Waiting for proposal.
* Voting open.
* Proposal rejected.
* Activity approved.
* Event upcoming.
* Event completed.

Also display:

* Next confirmed event.
* Voting participation.
* Availability/RSVP summary.
* Countdown to important deadlines.
* Next organizer information.
* Recent activity memories.

The dashboard should feel alive without appearing cluttered.

Provide a compact group switcher and intuitive navigation.

5. WEEKLY ORGANIZER ROTATION

This is a critical feature.

Every week, the system automatically selects one member to propose an activity.

Selection rules

* The organizer is selected randomly.
* Nobody should be selected a second time until all eligible members have received a turn.
* The order is randomized per rotation cycle and persisted.
* When everyone has had a turn, a new randomized cycle begins.
* Every group has its own independent rotation.
* Selection happens automatically using a scheduled backend process.

Use Monday as the default start of a new week, calculated according to the group’s local timezone.

Rotation dashboard

Members should see:

* Current organizer.
* Previous organizers.
* Members who have already completed their turn.
* Members remaining in the current cycle.
* Organizer history.

Do not expose a future random order if that would undermine the surprise; show remaining eligible members instead.

Fairness

Handle the following correctly:

* A member joining halfway through a cycle.
* A member leaving.
* An organizer being unavailable.
* A voluntarily replaced organizer.
* A volunteer who has already organized previously.
* A missed activity week.
* Duplicate scheduled-job executions.

The system must not accidentally assign two organizers for the same weekly round.

Turn swapping

Allow the selected organizer to request a swap with another member, subject to that member’s agreement.

Group admins can resolve exceptional situations, but changes should be logged and transparent.

6. VOLUNTEER ORGANIZER SYSTEM

Any group member may volunteer to organize the current week’s activity, even if they have already organized before.

This should be a prominent feature.

For example:

“I’m feeling inspired. Let me organize this week!”

Workflow

1. A member requests to become this week’s organizer.
2. The group receives a notification.
3. Members vote Yes or No.
4. More than 50% of all eligible group members must approve.
5. If approved, the volunteer replaces the originally selected organizer.
6. The volunteer becomes responsible for submitting that week’s activity proposal.
7. If rejected, the original organizer remains assigned.

Fairness rules

The originally selected organizer must not lose their regular turn simply because someone volunteered.

If a volunteer has not yet completed a turn in the current rotation cycle, their successful volunteer activity can count as that turn.

If they have already completed a turn, they may still volunteer without resetting the normal rotation.

If multiple members volunteer, prevent conflicting approvals. The first request that validly achieves approval wins; other active requests are closed.

Do not replace an organizer after the week’s activity has already been confirmed. Handle pending proposals safely if an earlier volunteer vote results in a replacement.

Volunteer votes must be stored separately from activity-proposal votes.

7. ACTIVITY PROPOSALS

The selected organizer must submit an activity idea.

Proposal form

Include:

* Activity title.
* Description.
* Date.
* Start time.
* Optional end time.
* Location.
* Map/address link.
* Optional external event URL.
* Estimated cost per person.
* Currency.
* Optional cover image.
* Optional practical notes.

Examples:

* Go-karting.
* Hiking.
* Dinner.
* Concert.
* Bowling.
* Escape room.
* Weekend trip.
* House party.

The form should be beautiful and very easy to use on mobile.

External event links and locations must be clickable.

Location selection should support address input and opening the destination in a maps app.

Do not require a paid third-party mapping API for basic functionality.

Proposal states

Support:

* Draft.
* Submitted.
* Voting open.
* Rejected.
* Approved.
* Cancelled.
* Completed.

Save drafts so organizers can continue later.

Each proposal belongs to a weekly round and group.

The group should receive a notification when a new activity is submitted.

8. DEMOCRATIC ACTIVITY VOTING

Every member may vote either:

YES — I’m in favor

or

NO — I don’t like this idea

There is no neutral vote required.

Approval rule

A proposal passes only if more than 50% of all eligible group members vote Yes.

This does not mean 50% of people who responded.

Example:

For a group with 9 eligible members:

* 5 Yes votes are needed.
* 4 Yes votes are insufficient.
* Abstaining does not count as Yes.

Formally:

required_yes_votes = floor(eligible_member_count / 2) + 1

Use the eligible membership snapshot taken when the voting round opens, and define consistent behavior when members leave or are removed.

Voting workflow

1. Organizer submits a proposal.
2. Voting opens.
3. All eligible members receive a notification.
4. Each member can vote Yes or No.
5. The app displays the current result.
6. When the majority threshold is reached, the proposal can be approved and voting closed.
7. If the proposal fails at the deadline, it is rejected.
8. The same organizer must submit a new idea.
9. Repeat until an idea is approved or the round is explicitly closed.

Default voting duration: 48 hours, configurable by group administrators.

Allow members to change their vote while voting is open.

Make voting transactions atomic and enforce one active vote per eligible member and proposal.

Rejected proposals

Rejected ideas remain in the activity history for transparency but are visually separated from successful activities.

The organizer should receive a clear message:

“Not this one. Time for another idea.”

Allow rapid resubmission.

Important distinction

A Yes vote on an idea is not automatically an RSVP.

Someone can like an idea but later have a legitimate scheduling conflict.

Track proposal approval and actual availability separately.

9. AVAILABILITY AND ATTENDANCE

Once an activity is approved, everyone should be able to indicate whether they can attend.

Availability statuses

* Going.
* Can’t make it.
* Not sure.
* Not responded.

Allow a member to update their response.

Members who cannot attend may optionally provide a reason.

Make explanations optional and private to the member and appropriate group organizers/admins. Do not publicly shame or punish anyone for missing an activity.

Event attendance

After the activity takes place, track:

* Attended.
* Excused absence.
* Did not attend.
* Not verified.

Keep RSVP and verified attendance distinct.

Members should be able to see their own attendance history and group participation summaries.

The purpose is encouraging real-life participation, not creating a punitive scoring system.

10. PHYSICAL ATTENDANCE VERIFICATION

This is a high-priority product feature.

The desired experience is:

One person starts an attendance session, and the other members physically bring their iPhones close to that person’s phone, ideally tapping the phones together to register attendance.

The experience should be:

1. Organizer opens the event.
2. Organizer presses “Start Check-in.”
3. Members approach the organizer.
4. Members use their own phones to prove that they are physically there.
5. Attendance is registered automatically.
6. Both devices show successful verification.

Technical constraint

Ordinary mobile web apps cannot generally implement arbitrary NFC-based iPhone-to-iPhone tapping.

Do not pretend the PWA has native NFC functionality, use unsupported browser APIs, or display fake successful verifications.

Implementation plan

Create a proper attendance verification abstraction with methods for:

* Starting a check-in session.
* Generating short-lived verification challenges.
* Validating a participant.
* Confirming attendance.
* Recording verification method and timestamp.
* Preventing duplicate check-ins.
* Expiring sessions.

Web implementation

Build a functioning proximity-oriented QR-code check-in as an interim solution.

* The organizer displays a rapidly rotating QR code.
* Another member scans the code with their device.
* The server verifies the short-lived challenge.
* Only signed-in, eligible group members can register attendance.
* Challenges cannot be reused.
* Expired codes are rejected.
* Members cannot check in for another member.
* Provide organizer-confirmed manual check-in if scanning fails.

Be clear that QR check-in discourages remote participation fraud but cannot mathematically guarantee physical proximity.

Native iOS future implementation

Design a reusable API so a future native iOS companion application can support a better nearby-device interaction.

Research the feasibility of:

* Core NFC and Apple’s entitlement restrictions.
* Multipeer Connectivity.
* Bluetooth-based proximity.
* Nearby Interaction, where supported and permitted.
* A secure challenge-response handshake between devices.

The priority is a genuine phone-to-phone experience, but no unsupported NFC functionality should be claimed.

If practical, create a separate documented native iOS proof-of-concept after the working PWA foundation exists. Clearly distinguish real capabilities from simulated behavior.

11. SHARED PHOTO GALLERY

Every group has its own photo gallery.

All members can upload photographs from their phones.

Main gallery

Requirements:

* Upload multiple photos.
* Select images from iPhone Photos.
* Use the phone’s camera where supported.
* Responsive photo grids.
* Fullscreen image viewer.
* Zoom and swipe between photos.
* Download photographs.
* Optional captions.
* Uploader attribution.
* Upload date.
* Associate photos with a specific activity.
* Browse all photos belonging to the group.

Implement robust upload progress, compression/thumbnail generation, file-type validation, sensible size limits, and proper error handling.

Support HEIC/HEIF when technically feasible, with compatible preview conversion if necessary.

Store images in private storage, not publicly accessible buckets.

Organizing memories

An activity can have its own gallery.

For example:

“Go-Karting — November 14”

The group memory timeline should show this event with all its associated pictures.

Also support photos that are not attached to a particular event.

12. FACE ID-PROTECTED HIDDEN GALLERY

Every group has two gallery spaces:

1. Normal Gallery
2. Hidden Gallery

Both galleries are shared by the entire group.

The hidden gallery is not personal to an individual member.

Every group member has permission to access it, but they must authenticate again before entering.

Intended behavior

Suppose someone borrows a member’s unlocked iPhone.

They can open the app and potentially see the normal gallery, but they should not be able to enter the hidden gallery without authenticating using the device’s secure authentication mechanism.

Moving photos

Any authorized group member can select a photo in the normal gallery and choose:

“Move to Hidden”

That photo should disappear from the normal gallery and appear only in the protected gallery.

Also support moving a photo back to the normal gallery.

Moving a photo must not accidentally duplicate an unprotected thumbnail or leave publicly accessible links behind.

Unlocking

Use WebAuthn/passkeys with user verification required.

On compatible iPhones, this should normally invoke Face ID.

However, passkey authentication can permit an operating-system passcode fallback, so do not falsely promise that biometric recognition alone is guaranteed in a browser.

Security requirements

* Require a fresh server-verified WebAuthn authentication to unlock.
* Do not rely on CSS hiding or client-side state alone.
* Protect all hidden image endpoints on the backend.
* Use short-lived authorization and signed media access.
* Keep all hidden media in private storage.
* Never expose hidden photo thumbnails in normal gallery APIs.
* Do not include hidden photos in public previews, notification payloads, or normal search results.
* Auto-lock after a short inactivity period.
* Re-lock when the app is backgrounded, where supported.
* Allow manual locking.
* Support passkey enrollment and safe device changes.
* No unrestricted password-only bypass of vault protection.
* Explain that downloaded or previously shared copies cannot be retroactively protected.

Design the locked gallery with an elegant, minimal padlock screen and a prominent “Unlock” button.

This feature must be genuinely secured, not just visually hidden.

13. APPLE SHARED ALBUM INTEGRATION

The group already may have a Shared Album in Apple Photos.

Ideally, members should be able to connect that album to the app’s normal photo gallery.

Preferred experience

A member opens the group gallery and sees an option such as:

“Open Apple Shared Album”

The group should be able to store a link or supported reference to its existing Shared Album.

Investigate integration feasibility

Determine which officially supported Apple APIs, if any, allow the intended functionality in a web app or later native companion.

Potential goals:

* Opening the existing shared album.
* Sharing selected normal-gallery photos into Apple Photos using a native share sheet where supported.
* Importing photos manually.
* Exporting selected app photos.
* Eventual automatic synchronization, only if supported by official APIs.

Do not scrape private iCloud content or use undocumented authentication methods.

Do not pretend bidirectional synchronization works if it cannot be implemented reliably.

Important privacy rule

The hidden gallery must never be automatically synchronized with an ordinary Apple Shared Album.

Once a photo is moved to the hidden gallery, the app must stop exposing its own normal-gallery copy.

If that photograph was already copied to Apple Photos, explain that the app cannot automatically revoke external copies without a supported integration.

The app’s own gallery is the authoritative storage system.

14. MEMORY TIMELINE

Build a beautiful chronological history of completed activities.

Think of it as a private digital scrapbook for the friendship group.

Each memory entry should show:

* Activity title.
* Date.
* Location.
* Organizer.
* Attendees.
* Photo cover.
* Total photographs.
* Optional short description or comments.

Members can tap an activity to view its complete memory page.

Use a chronological timeline or elegant editorial card layout.

Support filtering by year and searching previous activities.

Rejected proposals should not appear as completed memories.

Hidden photographs must remain protected and must not leak into normal memory previews.

15. IDEAS BANK

Any member can save activity ideas even when it isn’t their week to organize.

Each idea may include:

* Name.
* Description.
* Link.
* Location.
* Estimated cost.
* Optional photo.

Members can browse ideas and save favorites.

Allow the selected organizer to reuse an idea as a formal proposal.

Saving an idea does not automatically start group voting.

This is intended to reduce the pressure of having to invent something on the spot.

16. GROUP CALENDAR

Implement an integrated calendar.

Show:

* Approved upcoming activities.
* Past completed events.
* Organizer assignments.
* Pending activity dates.
* Important group deadlines.

Provide monthly and agenda/list views.

Allow users to open the event location in Maps.

Support downloading or sharing an .ics calendar event compatible with Apple Calendar and other calendar applications.

Avoid requiring external account permissions for basic calendar functionality.

17. SMART NOTIFICATIONS

Implement real push notifications and an in-app notification center.

Users should receive notifications for:

* Being selected as organizer.
* Upcoming proposal deadlines.
* A new activity proposal.
* Voting reminders.
* Voting results.
* Proposal rejection.
* A proposal being approved.
* New volunteer organizer requests.
* Volunteer voting outcomes.
* Upcoming events.
* RSVP reminders.
* Check-in availability.
* Weekly rotation changes.
* An annual group recap becoming available.

Do not send notifications when photos are uploaded.

Notification behavior

* Notifications are scoped to the relevant group.
* Push notifications deep-link to the correct screen.
* Members can manage notification preferences.
* Support optional quiet hours.
* Prevent duplicate sends.
* Do not include hidden gallery content in notification previews.
* Maintain an in-app notification history even if push permissions are denied.

iPhone support

Support iOS web push through an installed Home Screen PWA on compatible versions of iOS.

Provide a simple onboarding explanation showing how to:

1. Open the app in Safari.
2. Add it to the Home Screen.
3. Launch the installed app.
4. Enable notifications.

Only request notification permission following an appropriate user gesture.

18. YEARLY GROUP RECAP

Create a yearly summary similar in spirit to Spotify Wrapped, but designed for friend groups.

Make it visually engaging, shareable, and fun.

Show metrics such as:

* Number of completed activities.
* Most active month.
* Number of unique organizers.
* Most popular types of activities.
* Total pictures uploaded.
* Group attendance statistics.
* Memorable events.
* Selected photo highlights.

Optionally include playful awards such as:

* Adventure Planner.
* Most Creative Organizer.
* Most Enthusiastic Participant.

Avoid embarrassing or punitive rankings.

Allow users to navigate through recap slides and export/share a summary image when feasible.

Recaps should be generated from real stored data, not fabricated numbers.

Do not automatically expose hidden-gallery pictures in recaps.

19. UI / UX DESIGN DIRECTION

The product must look and feel like a carefully designed premium iOS app.

Visual identity

Style:

* Minimal.
* Elegant.
* Modern.
* Apple-inspired.
* Social.
* Warm, but not childish.

Use:

* Excellent typography.
* Generous spacing.
* Carefully rounded cards.
* Subtle shadows.
* Soft transitions.
* Refined icons.
* High-quality empty states.
* Beautiful photo presentation.
* Consistent spacing and alignment.

Support light mode and dark mode.

Use tasteful accent colors, but avoid excessive gradients and distracting visual effects.

Choose a cohesive visual identity rather than simply copying Apple’s interface.

Mobile navigation

Use a bottom navigation bar with approximately five destinations:

1. Home
2. Calendar
3. Memories
4. Ideas
5. Group / Profile

The main gallery and hidden vault should be accessible through the Memories experience.

Provide a visible shortcut to the current week’s proposal.

Microinteractions

Examples:

* Satisfying response when voting.
* Smooth navigation.
* Elegant photo transitions.
* Subtle organizer reveal animation.
* Pleasant successful check-in confirmation.
* Clear loading and success states.

Use reduced-motion accessibility preferences.

Avoid unnecessary animations that degrade performance.

User experience principles

* Important actions should be easy to discover.
* Most common tasks should require very few taps.
* Forms should be simple and pleasant to complete.
* Design primarily for one-handed iPhone usage.
* Respect safe areas, notches, and home indicators.
* Support accessible contrast, keyboard navigation, and screen-reader labels.
* Include excellent loading, error, and empty states.

Avoid placeholder screens and decorative buttons with no behavior.

20. WEEKLY ACTIVITY LIFECYCLE

Implement the complete workflow as a state machine.

The typical lifecycle is:

1. New week begins

A backend job creates the weekly round and selects an eligible organizer.

2. Organizer is notified

The dashboard announces whose turn it is.

3. Volunteer window

Other members may submit organizer replacement requests. Approved requests replace the current organizer.

4. Organizer proposes an activity

The organizer submits title, description, date, location, budget, and any event links.

5. Group votes

Members approve or reject the proposal.

6. Majority result

If more than 50% of all eligible members approve, the proposal passes.

Otherwise, it is rejected, and the organizer must submit another idea.

7. Event is confirmed

The group can see the approved event details.

8. Availability tracking

Every member indicates whether they can attend.

9. Event takes place

The organizer starts an attendance check-in session.

10. Attendance verification

Members verify their physical attendance through the supported mechanism.

11. Event is completed

The organizer or an authorized admin closes the event and finalizes attendance.

12. Memories are created

Members add photos and view the completed activity in the memory timeline.

13. Next weekly round begins

The rotation advances according to the fairness algorithm.

Scheduling defaults

Use reasonable defaults that administrators can change:

* New round: Monday morning in the group’s timezone.
* Initial proposal deadline: Tuesday evening.
* Voting duration: 48 hours.
* Resubmission deadline after rejection: 24 hours.
* Event reminders: 24 hours and 2 hours beforehand.

Do not assume an event must happen immediately after a proposal.

Allow organizers to select a future date, even if it falls outside the calendar week in which the proposal was created.

The weekly organizer rotation and the actual activity date must be modeled separately.

Ensure overlapping future events or active rounds do not corrupt the system.

21. DATABASE DESIGN

Create a normalized PostgreSQL schema with appropriate foreign keys, indexes, constraints, and migrations.

Suggested entities:

* users / profiles
* groups
* group_members
* group_invitations
* rotation_cycles
* rotation_entries
* weekly_rounds
* organizer_swap_requests
* volunteer_requests
* volunteer_votes
* activity_proposals
* proposal_votes
* events
* event_rsvps
* checkin_sessions
* checkin_challenges
* attendance_records
* activity_ideas
* media_assets
* media_gallery_memberships / visibility metadata
* vault_credentials
* vault_unlock_sessions
* push_subscriptions
* notifications
* notification_preferences
* yearly_recaps
* audit_log

Adapt this schema where appropriate; do not create redundant tables without justification.

Critical relationships

* A user can belong to several groups.
* A group has many members.
* A group has many weekly rounds.
* A weekly round has one current organizer.
* A round can have multiple proposal attempts.
* Only one proposal can ultimately be approved for a round.
* Each proposal has individual member votes.
* A confirmed event is associated with its source proposal.
* Each event has attendance records and photos.
* Every photo is scoped to one group.
* A photo may be associated with one event.
* Vault visibility is enforced on the server.

Use unique constraints and transactions to prevent duplicate votes, duplicate weekly assignments, and inconsistent organizer replacements.

22. SECURITY AND PRIVACY

Treat this as a real private social product.

Implement:

* Server-side session validation.
* Strict group-level authorization.
* PostgreSQL Row Level Security where appropriate.
* Private object storage.
* Signed and expiring media URLs.
* Secure invitation tokens.
* Rate limiting for authentication, invitations, uploads, voting, and check-ins.
* Input validation.
* Safe external URL handling.
* Image MIME/signature validation.
* Upload limits.
* Protection against cross-group data access.
* Appropriate CSRF and XSS protections.
* Audit logs for sensitive administrative actions.

Use secure storage keys and do not expose service-role credentials to the client.

Strip unnecessary photo metadata, including GPS information, by default where feasible.

Provide controls to:

* Delete one’s own uploaded photos, subject to reasonable group moderation policies.
* Report or request removal of pictures.
* Leave a group.
* Remove members if authorized.
* Revoke invitations.
* Export one’s account data.
* Delete one’s account according to a documented policy.

Remember that moving or deleting a picture from the app cannot revoke previously downloaded or externally shared copies.

Do not claim biometric protection where only a visual UI lock exists.

23. RELIABILITY AND BACKGROUND JOBS

Weekly assignments, reminders, vote expiry, and notification delivery must work without any user having to open the website.

Use persistent scheduled jobs.

Requirements:

* Timezone-aware scheduling.
* Idempotent job execution.
* Transactional organizer assignment.
* Safe retries.
* Failure logging.
* Duplicate prevention.
* Reliable expiry of votes and check-in sessions.
* Consistent state transitions.

Do not implement the weekly rotation with client-side timers or browser-only scheduled callbacks.

Design for daylight-saving-time transitions.

24. TESTING

Build automated tests for the critical business logic.

At minimum test:

Rotation

* Every eligible person receives a turn before repetition.
* Random cycles work correctly.
* Member joins and departures do not corrupt rotation.
* Approved volunteers do not unfairly consume another person’s turn.
* Previously selected volunteers can volunteer again.
* Concurrent jobs cannot create duplicate rounds.

Voting

* Five Yes votes approve a proposal in a nine-person group.
* Four Yes votes do not.
* Abstentions are not counted as Yes.
* Members cannot vote twice.
* Unauthorized users cannot vote.
* Vote changes work only while voting is open.
* Rejected proposals permit replacement attempts.
* Vote expiry works correctly.

Groups

* An invitation allows joining the correct group.
* Revoked/expired invites fail.
* Members cannot access another group’s private data.
* A user can belong to multiple groups.

Galleries

* Normal photos appear to group members.
* Hidden photos cannot be fetched before vault authorization.
* Normal gallery endpoints do not leak hidden images.
* Hidden URLs expire.
* Moving photos between galleries updates visibility correctly.
* Users cannot access other groups’ media.

Attendance

* Check-ins require valid membership.
* Expired challenges are rejected.
* Duplicate check-ins fail safely.
* Members cannot register another person’s attendance.
* Manual confirmation is permission-controlled.

Notifications

* Correct recipients receive notifications.
* Notification settings are respected.
* No photo-upload notifications are sent.
* Duplicate deliveries are minimized.

Include integration tests for primary workflows and a few end-to-end tests using Playwright or an equivalent framework.

25. DEMO DATA AND DEVELOPMENT EXPERIENCE

Provide a convenient local development experience.

Create:

* Environment variable template.
* Database migrations.
* Clear README.
* Setup scripts.
* Optional development seed data.
* Meaningful error messages.
* Development and production configurations.

Demo data should contain a fictional friend group with several members, example activities, sample votes, and timeline entries.

Mock data is acceptable for development seed scenarios, but production UI must connect to real persistent application data.

Do not confuse demo check-in validation with actual physical verification.

26. DELIVERY AND IMPLEMENTATION PRIORITIES

Implement the system in coherent stages.

Phase 1 — Working Foundation

Build:

* Project setup.
* Database.
* Authentication.
* Private invitations.
* Multiple groups.
* Profiles.
* Main navigation.
* Premium mobile-first design.

Phase 2 — Core Social Workflow

Build:

* Weekly organizer rotation.
* Volunteer organizer requests and votes.
* Activity proposals.
* Majority voting.
* Proposal rejection and resubmission.
* Event confirmation.
* Availability tracking.
* Group calendar.

This phase must be fully working before expanding the optional features.

Phase 3 — Memories and Privacy

Build:

* Secure photo uploads.
* Normal group gallery.
* Event-linked memories.
* Memory timeline.
* Shared protected gallery.
* WebAuthn/passkey vault unlocking.
* Photo visibility management.

Phase 4 — Attendance and Notifications

Build:

* Event check-in sessions.
* Rotating QR challenge verification.
* Manual attendance backup.
* Attendance history.
* Push notifications.
* In-app notification center.
* Background scheduling.

Phase 5 — Advanced Social Features

Build:

* Ideas Bank.
* Yearly recaps.
* Apple Shared Album link/manual sharing.
* Additional visual polish.
* Native iOS proximity check-in feasibility documentation or proof of concept.

Implementation rules

Do not stop after completing a homepage.

Implement each phase with real data and tests.

If external credentials are needed, create the integration correctly, provide the required environment variables, and clearly identify which credentials must be supplied.

Prioritize a complete, functioning core over attempting every advanced feature superficially.

If a platform capability is impossible or restricted, implement the best honest fallback and document the precise limitation.

Do not silently substitute an unrelated feature.

27. EXPECTED OUTPUT

At completion, provide:

1. A working application codebase.
2. A clear explanation of the architecture.
3. Database schema and migrations.
4. Steps to run locally.
5. Deployment instructions.
6. Required environment variables and external credentials.
7. Automated tests and their results.
8. A short list of features fully implemented.
9. A list of remaining platform limitations or unfinished work.
10. A clear roadmap for a future native iOS companion application.

Where tools and credentials permit, run the development server, verify core routes, exercise major workflows, and correct observable runtime errors.

Provide a polished, useful README.

28. FINAL QUALITY STANDARD

The app should pass the following real-world experience test:

Imagine a group of ten friends installs Next Up on their iPhones.

One member creates a private group and invites everyone.

The following Monday, the app randomly selects an organizer.

Another friend volunteers to take over, and six members approve.

The volunteer becomes the organizer without unfairly affecting the rotation.

They propose go-karting for €35 per person, including the date, venue, and booking link.

Six members vote Yes, so the activity is approved.

Everyone receives a notification.

Members confirm whether they can attend.

On the event day, the organizer activates check-in.

Members verify attendance using the available supported mechanism.

Afterwards, everyone uploads photographs.

Some photographs are moved into the group’s hidden gallery.

Opening the hidden gallery requires fresh device-backed authentication.

The activity appears in the group’s memory timeline.

The next week, another organizer is selected fairly.

Months later, members can look through their shared memories and yearly recap.

Every step of this scenario should be supported by real application functionality.

The app should feel like a private social product that real friends would genuinely enjoy using every week.

Build with strong engineering fundamentals, excellent usability, thoughtful privacy controls, and a level of visual polish suitable for a real consumer app.

Begin by inspecting the repository, establishing the implementation plan, and then writing the actual working application.
