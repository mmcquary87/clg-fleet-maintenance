# Weekly coaching recap (Drivers → Coaching)

Built 2026-12-11. Turns the Safety Scorecard into a weekly coaching loop: who to coach first, on what, and a log of
what was actually done.

## How it works
- **Every Monday 8:00 AM Eastern** (pg_cron job `coaching-weekly-recap`, fires 12:00 + 13:00 UTC; `run_weekly_coaching_recap()`
  only proceeds in the 8 AM Eastern hour, once per week) `generate_coaching_recap()` builds the week's recap into
  `coaching_items`: every driver under **80** on the **60-day overall score** (`driver_safety_scorecard_range`), lowest
  first. Drivers in their 14-day grace period or with no driving data have a null score and are excluded.
- Each row carries the score, last week's score (same 60-day window ending 7 days earlier), the three category scores,
  missing DVIRs (60 days), weeks on the list, and the **behaviors behind the score** (`coaching_behavior_counts`, same
  rules as the scorecard): speeding by severity, safety-event labels, HOS violations, missing DVIRs, manual infractions —
  counted over 60 days / this week / the week before; NEW = this week but not the week before.
  Ordered by category with the biggest score drag, then points.
- **Coaching log:** admin / dispatcher / safety users mark each driver Coached / Needs follow-up / Not yet and add a note
  (only status and notes are editable). Next week's row carries last week's status and note.
- **Email draft:** the page builds the Monday email text (Show email draft → Copy). It is not sent automatically.
- Admins can refresh the current week's recap from the page (never touches status or notes).

## Samsara coaching on the recap (Dec 29)
- **Safety Inbox behaviors only** (category "Safety events": Following Distance, Harsh Brake, Roadside Parking, Ran Red
  Light, …) show **"Coached in Samsara"** (all events coached, green) or **"Coached in Samsara N of M"** (some, amber).
  - It counts the same events the recap counted: that driver and that label, not dismissed, in the recap's 60-day window.
  - Source: `coaching_samsara_coached(week)`, which reads `driver_safety_events.coaching_state = 'coached'`. That state
    syncs from Samsara every 15 minutes, so the marks are live.
- **Nothing else is marked automatically.** Speeding, HOS, missing DVIRs, logged infractions and the driver's own
  Coached / Needs follow-up / Not yet status are left to the person, so one coaching session isn't counted twice.
- An event dismissed in Samsara after the recap was built drops out of the count, so a behavior can show fewer events
  than the recap's 60-day number.

## Access
`coaching_can_view()` = admin, dispatcher, safety (the roles that may read the drivers table). Ashlee (admin), Kelley and
Debbie (dispatcher) are covered. The sidebar item is hidden for other roles.

## Not built yet
- Sending the email (needs a sender: Microsoft Graph / shared mailbox, or a service like Resend — secrets entered in
  Supabase, not in chat). Today: review the draft in the app, or have it created as a draft in a mailbox on request.
- Score trend over several weeks, days-since-last-coaching, link to Samsara coaching sessions / Accountability stage.
- Miles driven isn't range-specific (the scorecard's own caveat), so no per-1,000-mile normalisation here yet.
