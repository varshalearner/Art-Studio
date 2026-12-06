-- Nobody (seller or admin) may delete a listing that is part of an order
-- (placed, paid, shipped or delivered). Cancelled and refunded orders don't count.
-- The art stays for the order history; pause it to hide it from the shop instead.
-- Run once in the Supabase SQL editor (after seller-delete-own-listings.sql).

-- true when any order that is not cancelled/refunded contains this listing.
-- security definer: it must see ALL orders, not just the caller's.
create or replace function public.listing_has_orders(p_listing_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.orders o, jsonb_array_elements(o.items) item
    where item->>'listingId' = p_listing_id::text
      and o.status not in ('cancelled', 'refunded')
  );
$$;

drop policy if exists "listings admin delete" on public.listings;
create policy "listings admin delete" on public.listings for delete
  using (
    not public.listing_has_orders(id)
    and (public.is_admin() or (seller_id = auth.uid() and status <> 'sold'))
  );
