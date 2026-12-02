// Phase 0 Adversarial Security Rules Test Suite Reference
// Verifies the "Dirty Dozen" payloads are rejected with PERMISSION_DENIED.

export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unauthenticated read on /users/uid1', expectDenied: true },
  { id: 2, name: 'Unverified email write on /users/uid1', expectDenied: true },
  { id: 3, name: 'Cross-user read uid2 -> /users/uid1', expectDenied: true },
  { id: 4, name: 'Identity spoofing data.uid != auth.uid', expectDenied: true },
  { id: 5, name: 'Shadow field injection (isAdmin: true)', expectDenied: true },
  { id: 6, name: 'Client-forged createdAt != request.time', expectDenied: true },
  { id: 7, name: 'Immutable ownerId/createdAt mutation on update', expectDenied: true },
  { id: 8, name: 'Orphaned workspace without parent UserProfile', expectDenied: true },
  { id: 9, name: 'Path ID poisoning (>128 chars or invalid chars)', expectDenied: true },
  { id: 10, name: 'Invalid enum activeView or learnMode', expectDenied: true },
  { id: 11, name: 'Oversized payload (>4000 chars or >84 chapters)', expectDenied: true },
  { id: 12, name: 'Blanket list query on /users or /workspaces', expectDenied: true }
];
