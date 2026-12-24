-- New role: maintenance (equipment / shop team). Approves new repair shops and merges duplicate vendors
-- (repair shop database, 2026-12-24). Kept in its own migration: a new enum value can't be used in the same transaction.
alter type public.user_role add value if not exists 'maintenance';
