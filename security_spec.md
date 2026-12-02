# EИIGMA-0 Security Specification (Phase 0)

## 1. Data Invariants
1. A `UserProfile` document at `/users/{userId}` can only be read, created, or updated by the verified owner (`request.auth.uid == userId && request.auth.token.email_verified == true`), and `data.uid` must equal `request.auth.uid` and remain immutable.
2. A `UserWorkspace` document at `/users/{userId}/workspaces/{workspaceId}` requires the parent `/users/{userId}` profile to exist and belong to `request.auth.uid` (Master Gate), and `workspaceId` must be `'primary'` (valid ID).
3. `createdAt` and `ownerId`/`uid` are immutable after creation; `createdAt == request.time` on create, and `updatedAt == request.time` on create and update.
4. No collection supports blanket `list` queries (`allow list: if false;`), preventing user enumeration and PII scraping.
5. Every string field has strict `.size()` bounds and pattern/enum checks; every map field has strict `.keys().size() <= MAX` bounds to prevent Denial-of-Wallet attacks.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read** of `/users/uid1`.
2. **Unverified email write** (`email_verified: false`) to `/users/uid1`.
3. **Cross-user profile read** (`uid2` reading `/users/uid1`).
4. **UID spoofing on create** (`uid2` writing `/users/uid2` with `data.uid: "uid1"`).
5. **Shadow/ghost field injection** on `/users/uid1` (`{ ..., isAdmin: true }`).
6. **Client-forged timestamp** on create (`createdAt: new Date("2020-01-01") != request.time`).
7. **Immortal field mutation** on update (`ownerId` or `createdAt` modified on `/users/uid1/workspaces/primary`).
8. **Orphaned workspace creation** (`/users/uid1/workspaces/primary` created without existing `/users/uid1`).
9. **Path ID poisoning** (`/users/uid1/workspaces/invalid$id` or 500-char ID).
10. **Invalid enum value** (`activeView: "hacked"` or `learnMode: "godmode"`).
11. **Oversized string / Denial-of-Wallet** (`lastAiResponse` > 4000 chars or `chapterProgress` > 84 keys).
12. **Blanket list query** (`getDocs(collection(db, "users"))`).
