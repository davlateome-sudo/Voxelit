# Security Specification — VOXELIS PRO

## 1. Data Invariants
1. A `UserProfile` document at `/users/{userId}` can only be created when `request.auth.uid == userId`, `request.auth.token.email_verified == true`, and `data.uid == request.auth.uid` with `data.email == request.auth.token.email`.
2. Non-admin users can purchase/update their own `plan` (`free`, `solo`, `pro`, `facility`), increment `dailyReadCount` / `totalGenerations`, or accept a matching verified `plan_grants/{email}` upgrade, but cannot spoof another UID or alter `createdAt` or `uid`.
3. A `StudioProject` document at `/users/{userId}/projects/{projectId}` requires `ownerId == userId` and is strictly readable/writable only by `userId` (owner) or an admin.
4. `plan_grants/{grantEmail}` can only be created, updated, listed, or deleted by a verified Admin (`davlateome@gmail.com` or existing `/admins/{uid}` document). A verified user may `get` only the grant document matching their own verified lowercase email (`request.auth.token.email.lower() == grantEmail`).
5. Unverified emails (`email_verified == false`) and unauthenticated requests are denied on all reads and writes.

## 2. Adversarial Payloads Covered
- Unauthenticated read/write to `/users/{uid}` -> `PERMISSION_DENIED`
- Cross-user `get` or `list` on `/users/{otherUid}` -> `PERMISSION_DENIED`
- Shadow field injection (`isAdmin: true`) on `/users/{uid}` -> `PERMISSION_DENIED` (blocked by `hasOnly`)
- Client-forged `createdAt` timestamp not equal to `request.time` -> `PERMISSION_DENIED`
- Oversized ID (`> 128` chars) or invalid characters in `{projectId}` -> `PERMISSION_DENIED`
- Email spoofing where `email == davlateome@gmail.com` but `email_verified == false` -> `PERMISSION_DENIED`
- Non-admin creating or listing `/plan_grants` -> `PERMISSION_DENIED`
- Non-admin writing to `/admins/{uid}` -> `PERMISSION_DENIED`
- Cross-user `create` on `/users/{otherUid}/projects/{id}` -> `PERMISSION_DENIED`
- Immutable `uid` or `ownerId` mutation on update -> `PERMISSION_DENIED`
- Oversized string (`> 1000` chars) in `summary` -> `PERMISSION_DENIED`
- Invalid `plan` enum value (e.g., `"enterprise_godmode"`) -> `PERMISSION_DENIED`
