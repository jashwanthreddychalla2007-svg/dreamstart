# Account Deletion Test Report

**Result:** FAIL for fulfillment; request submission only.

The web page submits a `kind='deletion'` request. The API validates and inserts a row in `nb.requests`; staff can respond to requests, but there is no implemented flow to revoke Supabase sessions, delete/anonymize the identity, remove eligible carts/preferences/favorites/support content, notify processors, apply legal holds, replay deletion after backup restore, or confirm completion to the user.

No real or synthetic account was deleted. Destructive production deletion was not attempted. Google Play's official [User Data policy](https://support.google.com/googleplay/android-developer/answer/10144311) describes account/data deletion requirements for apps that allow account creation; this application exposes registration UI. Implement and verify an external deletion path and in-app workflow before submission.

**Retest:** blocked pending a documented retention schedule, owner/legal approval, isolated synthetic identity, session revocation mechanism, processor/backup plan, and automated tests.
