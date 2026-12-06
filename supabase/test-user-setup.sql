-- ============================================================
-- One-time setup for the Playwright test account.
-- 1) Create the user first: Supabase dashboard → Authentication → Users →
--    "Add user" (tick "Auto Confirm User"), or sign up on the site.
-- 2) Replace the email below with that test account's email and run this
--    in the SQL editor. It makes the account a seller so it may create listings.
-- Never put the password in this file.
-- ============================================================
update public.profiles
set is_seller = true,
    seller_profile = coalesce(seller_profile, '{}'::jsonb) || jsonb_build_object(
      'displayName', 'QA Test Seller',
      'username', 'qa-test-seller',
      'bio', 'Account used only by automated tests',
      'country', 'IN',
      'avatarUrl', '',
      'payoutMethod', 'UPI: test@bank',
      'status', 'approved',
      'verified', false,
      'suspended', false,
      'rating', 0,
      'ratingCount', 0,
      'createdAt', now()
    )
where email = 'REPLACE_WITH_TEST_EMAIL';

-- check it worked (expect is_seller = true)
select id, email, is_seller, seller_profile->>'username' as username
from public.profiles
where email = 'REPLACE_WITH_TEST_EMAIL';
