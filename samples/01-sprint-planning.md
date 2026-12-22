---
title: Sprint planning, delivery app
noteDate: 2027-01-04
---

Sprint planning, Monday. Present: Lucky, Thabo, Naledi, Sipho (client side).

Recap: last sprint shipped the driver sign-up flow. Payments still flaky on Android, two crash reports from the weekend.

Decisions
- We're moving push notifications from the old provider to Firebase this sprint.
- Release to the Play Store testing track on Friday if QA passes.

Actions
- Thabo to fix the Android payment crash by Wednesday. Top priority, it's blocking the release.
- Naledi will write the migration plan for push notifications before Thursday's check-in.
- Sipho needs to send us the new brand colours and the app store screenshots. He said "end of the week".
- I'll update the API docs for the new delivery-status endpoint.
- Someone has to renew the SSL certificate on the staging server, it expires on 12 January.
- Book a demo with the client for next Tuesday.
- Nice to have: dark mode for the driver app, if time.

Open question: do we still support Android 9? Nobody owns this yet.
