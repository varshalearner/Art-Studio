-- Let a seller delete ANY of their own listings, except ones that are sold.
-- (Sold listings belong to an order history, so only an admin can remove them.)
-- Deleting a listing also deletes its reviews and wishlist rows (ON DELETE CASCADE).
-- Orders keep their own copy of the item (title, price, image), so they are not affected.
-- Run once in the Supabase SQL editor.
drop policy if exists "listings admin delete" on public.listings;
create policy "listings admin delete" on public.listings for delete
  using (public.is_admin() or (seller_id = auth.uid() and status <> 'sold'));
