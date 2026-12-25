# Security Specification — FitOutRate Shared Multi-User Cloud Sync

## 1. Data Invariants
1. Every workspace `/workspaces/{workspaceId}` has an immutable `ownerId` and bounded `memberIds` (`<= 50`) and `invitedEmails` (`<= 50`) lists.
2. Only authorized workspace members (`request.auth.uid in workspace.memberIds`) can read/list/create/update/delete records inside `materials`, `labour`, `analyses`, and `customColumns`. Legacy owner-only docs (`workspaceId == request.auth.uid` without `memberIds`) remain readable and upgradeable by their owner so existing data is never lost.
3. Invited teammates with a **verified** Google email matching an entry in `invitedEmails` can read the workspace metadata and perform a single atomic **self-join** update adding only their own `request.auth.uid` to `memberIds`.
4. Only the workspace `ownerId` can modify `invitedEmails` or remove members from `memberIds`.
5. Uninvited Google accounts cannot read, list, or modify any other team's workspace.
6. All writes enforce `email_verified == true`, strict `hasAll`/`hasOnly` keys, `isValidId()`, native types, non-negative numeric bounds, bounded string lengths, bounded list sizes, immutable `ownerId`/`createdAt`, and `request.time` timestamp validation.
7. Default-deny catch-all rule blocks all unmatched paths.

## 2. Red-Team Payloads (All Must Fail with `PERMISSION_DENIED`)
1. Unauthenticated read or list on any workspace or subcollection.
2. Uninvited Google user reading or listing another team's `/workspaces/{wsId}/materials`.
3. Invited user trying to add a stranger's UID or modify `invitedEmails` during self-join.
4. Non-owner member trying to change `ownerId`, remove the owner, or alter `invitedEmails`.
5. Owner spoofing (`ownerId != request.auth.uid`) on create.
6. Shadow field injection (`isAdmin: true`) on any document.
7. Oversized `memberIds` (`> 50`) or `invitedEmails` (`> 50`).
8. Unverified email write (`email_verified == false`).
9. Negative `baseRate` or `analysisQuantity`.
10. Backdated `createdAt` or `updatedAt` mismatching `request.time`.
11. Altering `ownerId` or `createdAt` on update.
12. Accessing unknown collection paths.
