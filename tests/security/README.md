# Security tests

Current authentication, ownership, staff MFA, seller scoping, and webhook signature checks live in `../integration/http.test.mjs` and `commerce-lifecycle.test.mjs`. A DAST/static scanner run was not available in this audit. Add isolated staging tests for the full role matrix, rate limits, CSRF/CSP, payload limits, and PostgreSQL grants.
