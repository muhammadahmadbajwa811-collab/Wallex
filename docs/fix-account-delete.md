# Fix: deleted accounts could still sign in

## Cause
`schema_v10_security.sql` changed `delete_own_account` to **SECURITY INVOKER** and relied on deleting `public.profiles` to fire a trigger that removes `auth.users`.

There was **no RLS DELETE policy** on `profiles`, so that delete removed **0 rows**, the trigger never ran, the RPC still returned success, and the app showed “Account deleted” — while the Auth user remained.

## Fix
1. Run **`supabase/schema_v25_delete_account.sql`** in the Supabase SQL Editor (required on existing projects).
2. App client now:
   - Calls the RPC and surfaces real errors
   - Clears the on-device ledger + outbox
   - Signs out locally after success
   - Erase data → “Phone + cloud” also removes the login

## Also fixed
- Profile cloud sync selected non-existent `id` column (profiles use `user_id`)
- Outbox profile deletes used `.eq('id', …)` instead of `user_id`
- `ensureProfile` now creates a real profile row when missing (was a fake in-memory fallback)
- Loan expense deletes check Supabase errors instead of ignoring them
