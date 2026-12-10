-- Blocks throwaway email addresses when an existing account adds or changes its email.
--
-- WHY: the "Before User Created" hook (before-user-created-disposable-email.sql) only runs when
-- an account is created. A guest (anonymous account, Phase 4b) signs up by ADDING an email to
-- its existing account (supabase.auth.updateUser), and a normal account can change its email the
-- same way, so neither goes through that hook. This trigger runs the same check on every email
-- change, inside the database, so it holds no matter how the request arrives. The app's own check
-- (mobile/lib/auth/disposable-emails.ts) shows the friendly message first.
--
-- Keep the domain list in sync with before-user-created-disposable-email.sql and
-- DISPOSABLE_DOMAINS in mobile/lib/auth/disposable-emails.ts.
--
-- HOW TO ENABLE (👤, one time): Supabase dashboard → SQL Editor → paste and run this whole file.
-- Safe to run again. Test: as a guest, adding foo@mailinator.com must fail; a normal address works.

create or replace function public.is_disposable_email(address text)
returns boolean
language sql
immutable
as $$
  select lower(split_part(coalesce(address, ''), '@', 2)) = any (array[
    'mailinator.com',
    'guerrillamail.com',
    'guerrillamail.info',
    'sharklasers.com',
    'grr.la',
    '10minutemail.com',
    '10minutemail.net',
    'temp-mail.org',
    'tempmail.com',
    'tempmailo.com',
    'tempr.email',
    'yopmail.com',
    'yopmail.fr',
    'throwawaymail.com',
    'getnada.com',
    'nada.email',
    'maildrop.cc',
    'dispostable.com',
    'trashmail.com',
    'trashmail.de',
    'mailnesia.com',
    'fakeinbox.com',
    'spamgourmet.com',
    'mohmal.com',
    'mintemail.com',
    'moakt.com',
    'emailondeck.com',
    'burnermail.io',
    'mailsac.com',
    'inboxbear.com',
    'tempmail.plus',
    '1secmail.com'
  ]);
$$;

create or replace function public.block_disposable_email_change()
returns trigger
language plpgsql
as $$
begin
  -- email_change holds an address waiting for confirmation; email is set once it's confirmed.
  if (new.email_change is distinct from old.email_change and public.is_disposable_email(new.email_change))
     or (new.email is distinct from old.email and public.is_disposable_email(new.email)) then
    raise exception 'Please use a permanent email address, not a temporary one.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists block_disposable_email_change on auth.users;
create trigger block_disposable_email_change
  before update of email, email_change on auth.users
  for each row execute function public.block_disposable_email_change();

revoke execute on function public.block_disposable_email_change from authenticated, anon, public;
