# Investment reservations

Send `POST /investments` with the existing access-token cookie and this body:

```json
{"opportunityId":"fa0f14e0-41b7-42be-aea3-88207848f4f4","units":2}
```

Clients should generate one opaque `Idempotency-Key` per reservation intent
and reuse it for retries of that intent, including after a timeout. Use a
UUID or another case-sensitive token of 1–128 ASCII letters, digits, dots,
underscores, colons or hyphens. The header is optional for compatibility.
Requests without the header are independent submissions.

- Success returns HTTP 201 with the reservation, including its ID, units,
  price and amount as decimal strings, status, and reservation expiry.
  A newly created reservation is `PENDING_PAYMENT`.
- A replay by the same investor with the same key and payload returns HTTP
  201 and the original reservation ID with the reservation's current
  lifecycle state. A replay never extends the expiry. For a fresh status,
  use `GET /investments/me/:id`.
- Reusing a successful key with a different opportunity or unit count
  returns HTTP 409. Keys are scoped to the authenticated investor, including
  across opportunities. The key is retained on the reservation. Failed
  attempts do not consume the key.
- An invalid key or invalid unit count returns HTTP 400. A missing opportunity or one
  belonging to a deleted farm returns HTTP 404. Closed, deadline-passed
  and insufficient-capacity opportunities return HTTP 409.
- An opportunity accepts new reservations strictly before its deadline.
  A pending hold is expired at its `reservedUntil` timestamp. Creating a
  reservation reconciles overdue holds on that opportunity before checking
  the investor's cumulative units and available capacity.

The API uses the role assigned to the authenticated user. A multi-role
account with an assigned INVESTOR role can call the investor endpoints
even while its session has another active role. Reads and cancellation
are restricted to the reservation's investor. These endpoints expose no
payment confirmation action or exact farm coordinates.

## Investor dashboard overview

`GET /investments/me/dashboard` uses the existing access-token cookie and
requires an assigned INVESTOR role. It accepts no investor identifier. The
authenticated investor is the source of ownership for every read.

| Field | Content |
| --- | --- |
| `asOf` | UTC timestamp from the PostgreSQL read transaction |
| `activeReservations` | `{ count, units, amounts, items }`. Counts and exact decimal totals cover all pending holds whose stored expiry is later than `asOf`. `amounts` is an array of `{ currency, amount }` with decimal strings. |
| `confirmedInvestments` | `{ count, items }` for records in the CONFIRMED state. The state alone does not verify an external payment. |
| `recentActivity` | Up to five `{ investmentId, opportunityTitle, type, occurredAt }` records, ordered newest first with stable ties. Stored timestamps map to RESERVED, CONFIRMED, CANCELLED and REFUND_RECORDED. EXPIRED uses the stored expiry only for records marked EXPIRED. |
| `farmsInvestedIn` | `{ count, items }`. Count covers distinct farms associated with confirmed investments. Items contain only `farmId` and `farmName`. The name is null for a deleted farm. |

Active and confirmed previews include up to five rows with `id`, `status`,
`units`, `amount`, `unitPriceSnapshot`, `createdAt`, `reservedUntil`, and
`opportunity` with `id`, `title`, `currency`, `status`, `farmId`, and
`farmName`. The farms preview also contains up to five rows. Use the
existing `GET /investments/me` and `GET /investments/me/:id` routes for history
and individual receipts.

All sections come from one database snapshot. Activity uses the timestamps
available on the investment records. Portfolio returns, external payment
verification, and a complete event log are outside this contract.
