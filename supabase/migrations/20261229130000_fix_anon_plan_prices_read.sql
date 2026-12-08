-- The public pricing section (anon) failed with "permission denied for
-- function has_role": the read policies from 20261229120000 OR'd in
-- has_role(), which only `authenticated` may execute, and Postgres evaluates
-- the whole USING expression. Same problem and same fix as
-- 20260830231800_fix_anon_pricing_plans_read.sql: one policy anyone can use
-- (on-sale rows only) and a separate one for platform admins, never a grant of
-- has_role to anon.
--
-- Re-runnable; applied by hand in Studio.
-- Rollback: re-run the policy blocks of 20261229120000 (the public site's
-- pricing breaks again if you do).

-- plan_prices
drop policy if exists plan_prices_read on public.plan_prices;
drop policy if exists plan_prices_read_super_admin on public.plan_prices;
create policy plan_prices_read on public.plan_prices for select to anon, authenticated
  using (exists (select 1 from public.pricing_plans p where p.id = plan_id and p.active));
create policy plan_prices_read_super_admin on public.plan_prices for select to authenticated
  using (public.has_role(auth.uid(), 'super_admin'::app_role));

-- storage_addons
drop policy if exists storage_addons_read on public.storage_addons;
drop policy if exists storage_addons_read_super_admin on public.storage_addons;
create policy storage_addons_read on public.storage_addons for select to anon, authenticated
  using (active);
create policy storage_addons_read_super_admin on public.storage_addons for select to authenticated
  using (public.has_role(auth.uid(), 'super_admin'::app_role));

-- storage_addon_prices
drop policy if exists storage_addon_prices_read on public.storage_addon_prices;
drop policy if exists storage_addon_prices_read_super_admin on public.storage_addon_prices;
create policy storage_addon_prices_read on public.storage_addon_prices for select to anon, authenticated
  using (exists (select 1 from public.storage_addons a where a.id = addon_id and a.active));
create policy storage_addon_prices_read_super_admin on public.storage_addon_prices for select to authenticated
  using (public.has_role(auth.uid(), 'super_admin'::app_role));

notify pgrst, 'reload schema';
