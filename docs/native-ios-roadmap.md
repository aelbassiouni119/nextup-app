# A native iOS companion: research notes and roadmap

**Status: research only. Nothing in this document is built.** Next Up today is a web app that
installs to the Home Screen. This note records what a native iPhone app could add, what Apple's
frameworks do and do not allow, and how it would plug into what exists. Framework details should
be re-checked against Apple's current documentation before any work starts.

## Why consider it

The web app covers the whole product. A native app would improve three things:

1. **Check-in by proximity** instead of scanning a QR code or typing six digits.
2. **Push without the Home Screen step** (web push on iPhone only works for an installed web app).
3. **Photos**: background upload and direct access to the photo library.

## What stays exactly as it is

All rules live in the database, behind functions the web app already calls. A native app signs in
with the same Supabase account and calls the same functions:

| Need | Existing piece, reused unchanged |
| --- | --- |
| Sign-in | Supabase email code (same accounts, same invitations) |
| Weekly loop, votes, absences | the same database functions (`submit_proposal`, `cast_vote`, …) |
| Check-in | `start_checkin`, `issue_checkin_challenge`, `redeem_checkin(code)` |
| Photos | `/api/v1/media` upload and signed download links |
| Hidden gallery | the passkey endpoints under `/api/v1/vault` (passkeys work natively through AuthenticationServices, given an associated domain) |
| Notifications | the `notifications` outbox; only the last hop changes (APNs instead of web push) |

**The check-in contract.** However two phones find each other, the result is the same: the
member's phone obtains the organizer's current short-lived code and calls `redeem_checkin(code)`.
The server decides (event, membership, expiry, single use, rate limit). Every option below is only
a different way of carrying that code across a room, so none of them needs new server rules.

## Proximity options

| Technology | What it does | Limits |
| --- | --- | --- |
| **Core NFC** | An iPhone reads NFC tags (and can write NDEF tags). | It cannot make two iPhones "tap" each other: an app cannot act as a freely readable tag for another iPhone. Works only with a physical tag, for example a sticker the organizer brings, and a static tag proves nothing by itself, so it could only carry a link, not replace the rotating code. Needs the NFC capability and a usage description. |
| **Multipeer Connectivity** | Nearby iPhones discover each other over Wi-Fi/Bluetooth and exchange small messages. | Both phones must have the app open. Local-network permission prompt. Range is "same room or further", so it shows presence nearby, not presence at the table. Good fit for sending the code. |
| **Bluetooth LE (Core Bluetooth)** | Organizer's phone advertises; members' phones scan and read a value. | Foreground use is straightforward; background advertising is restricted and unreliable. Bluetooth permission prompt. Signal strength is a rough distance hint only. |
| **Nearby Interaction (UWB)** | Precise distance and direction between two iPhones with a U1/U2 chip. | Both phones must run the app and first exchange discovery tokens over another channel (Multipeer or the server). Not on older or some lower-cost models. The most convincing "really next to each other", and the most work. |

**Recommended handshake.** Organizer's app advertises over Multipeer/BLE. A member's app connects
and receives the current code (the same one the QR shows), then calls `redeem_checkin`. Because
the code rotates and is single-use per member, relaying it to someone far away has the same narrow
window as photographing the QR today. Where both phones support it, add a Nearby Interaction
distance check (for example under 3 m) before the member's app is given the code.

## Staged plan

1. **Shell and sign-in.** SwiftUI app, Supabase Swift client, read-only Home and Week. Proves
   accounts and RLS work unchanged.
2. **Native push.** APNs device tokens stored next to web push subscriptions; the delivery
   function gains a second sender. Needs an Apple Developer account and an APNs key.
3. **Core loop screens.** Propose, vote, absences, calendar.
4. **Proximity check-in.** Multipeer/BLE transport for the code; optional UWB distance gate.
   Server unchanged.
5. **Photos.** PhotosPicker, background uploads, passkey unlock for the hidden gallery.

## Costs and open questions

- Apple Developer Program membership; App Review (an invite-only app needs a demo account for
  reviewers); TestFlight is enough for a friend group and avoids public listing.
- Two clients to keep in step. The database-first design keeps rules in one place, but screens
  are written twice.
- Android friends keep using the web app; proximity check-in would be iPhone-only, so QR and the
  typed code must remain.
- To verify before starting: current background limits for BLE and Multipeer, which iPhone
  models have UWB, and whether passkeys created in Safari for the web app are offered to the
  native app (they should be, with an associated domain and the same relying-party ID).
