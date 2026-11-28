# Firestore Security Specification

## 1. Data Invariants
1. Every document under `/users/{userId}` belongs strictly to the authenticated, email-verified user whose `request.auth.uid == userId`.
2. PII (`email`) is strictly isolated under `/users/{userId}/private/info` and is never stored on `/users/{userId}`.
3. `uid` and `createdAt` are immutable once created; `createdAt` and `updatedAt` must equal `request.time`.
4. Unauthenticated or unverified accounts cannot read, list, create, update, or delete any document.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. Unauthenticated read of `/users/userA`: denied.
2. Authenticated `list` on `/users` collection: denied (`allow list: if false`).
3. Cross-user read of `/users/userB/private/info` by `userA`: denied.
4. Spoofed `uid` during create (`uid: "userB"` inside `/users/userA`): denied.
5. Unverified email token (`email_verified: false`) writing to `/users/userA`: denied.
6. Ghost field injection (`isAdmin: true`, `role: "admin"`) on create: denied via `hasOnly`.
7. Oversized `displayName` (> 120 chars) on create/update: denied.
8. Client-spoofed `createdAt` timestamp not equal to `request.time`: denied.
9. Updating immutable `uid` or `createdAt` on `/users/userA`: denied.
10. Invalid `providerId` (`"password"` instead of `"google.com"`) on `/users/userA/private/info`: denied.
11. Oversized document ID (> 128 chars or invalid regex) under `/users/{userId}`: denied.
12. Accessing non-`info` document IDs under `/users/{userId}/private/{infoId}`: denied.
