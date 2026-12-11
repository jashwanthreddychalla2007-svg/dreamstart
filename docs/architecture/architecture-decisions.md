# Architecture decisions

Use a modular Nest service and PostgreSQL. Separate long-running workers from the web process. PostgreSQL can commit the reservation, immutable price snapshot and outbox record together. Integer paise and an explicit currency avoid floating-point billing. Supabase Auth supplies user identity. Domain roles and campus/partner scope come from protected database rows. End-user clients never receive privileged database credentials.

```mermaid
flowchart LR
  Web[Next storefront and PWA] --> API[Nest API]
  Native[Expo Android] --> API
  Staff[Role-specific portals] --> API
  API --> Auth[Supabase Auth]
  API --> DB[(PostgreSQL)]
  DB --> Worker[Outbox worker]
  Worker --> PSP[Payment provider]
  PSP --> API
```

Treat each request to create a provider order as recoverable. Persist its intent before the network call. Ambiguous provider results require reconciliation. A captured event received after a hold expires enters a financial exception queue. Never reinstate inventory automatically. A single customer timeline aggregates fulfillment groups without exposing partner-only records.

Deployment comparison criteria include Indian-region latency, managed backup restore, permanent worker processes, regional data commitments and egress costs. A managed container host with regional PostgreSQL reduces operational ownership. A VM can host the same services but assigns patching, backup oversight and failover to the operator. Obtain regional quotes, a signed processor agreement and staging measurements before selecting a host.
