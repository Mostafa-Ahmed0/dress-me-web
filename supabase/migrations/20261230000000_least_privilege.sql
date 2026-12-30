-- Signed-in users get select, insert, update and delete, which row level security limits to their own rows.
-- Projects also grant TRUNCATE, REFERENCES and TRIGGER on new tables by default. TRUNCATE is not limited by
-- row level security and would empty a table for everyone. The API offers no way to call it, but nothing
-- needs these either.
revoke truncate, references, trigger on public.profiles, public.items, public.outfits, public.wears from anon, authenticated;
