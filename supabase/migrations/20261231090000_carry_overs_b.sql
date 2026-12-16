-- Carry overs B (2026-12-16): review items that need no owner decision.
--
-- 1. R20 (15's security review, G-1, G-2): two money guards in the database.
--    a. A provider fee row charges exactly the fee frozen on its pick (applications.provider_fee_amount), in its
--       request's currency, so the X-5 invariant holds for every writer, not only open_fee. A commission row is left as it is: open_fee writes
--       the request's commission and nothing else inserts one.
--    b. A fee refund never refunds more than its fee, in the fee's own currency. A late refund has no fee row and
--       is left as it is.
--    Both are BEFORE INSERT and add to the immutability guards of 07 (amounts never change after the insert), so a
--    check on insert holds for the life of the row. Neither raises when the parent is missing: the foreign keys and
--    the pick check answer that case with their own codes.
-- 2. R12 S4 (06's security review): contact_normalise also folds the decimal digits of the scripts NFKC leaves
--    alone (N'Ko, the Indic scripts, Thai, Lao, Tibetan, Myanmar, Khmer, Mongolian and the rest of Unicode's Nd
--    blocks below U+FFFF that are not Arabic Indic or Persian, which 06 folds already), so a phone written in any of
--    them reads as a phone. The body of 06 is kept byte for byte inside the new fold.
--
-- No table, grant or policy changes; no data is touched.

-- ═══════════════════════════════════════════════════════════════════════════
-- 1a. A provider fee row charges the fee frozen on its pick.
-- ═══════════════════════════════════════════════════════════════════════════

create function public.fee_payments_amount_guard()
  returns trigger
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  v_pick record;
begin
  if new.kind = 'provider_fee' and new.application_id is not null then
    select a.provider_fee_amount, r.currency into v_pick
      from public.applications a
      join public.requests r on r.id = a.request_id
     where a.id = new.application_id and a.request_id = new.request_id;
    if found and (new.amount is distinct from v_pick.provider_fee_amount or new.currency is distinct from v_pick.currency) then
      raise exception 'fee_amount_mismatch';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.fee_payments_amount_guard() from public, anon, authenticated, service_role;

create trigger fee_payments_amount_guard before insert on public.fee_payments
  for each row execute function public.fee_payments_amount_guard();

-- ═══════════════════════════════════════════════════════════════════════════
-- 1b. A fee refund never refunds more than its fee, in the fee's currency.
-- ═══════════════════════════════════════════════════════════════════════════

create function public.fee_refunds_amount_guard()
  returns trigger
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  v_fee record;
begin
  if new.kind = 'fee' and new.fee_payment_id is not null then
    select f.amount, f.currency into v_fee from public.fee_payments f where f.id = new.fee_payment_id;
    if found and (new.amount > v_fee.amount or new.currency is distinct from v_fee.currency) then
      raise exception 'refund_exceeds_fee';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.fee_refunds_amount_guard() from public, anon, authenticated, service_role;

create trigger fee_refunds_amount_guard before insert on public.fee_refunds
  for each row execute function public.fee_refunds_amount_guard();

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. contact_normalise folds every decimal digit script (R12 S4).
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.contact_normalise(p_text text)
  returns text
  language sql
  immutable
  security invoker
  set search_path = ''
as $$
  select translate(
           regexp_replace(
           translate(
             regexp_replace(
               lower(translate(normalize(coalesce(p_text, ''), nfkc), 'İIĞÜŞÖÇÂÎÛ', 'iiğüşöçâîû')),
               '[­̀-ͯـً-ٰٟۖ-ۭ​-‏‪-‮⁠-⁤﻿]',
               '',
               'g'
             ),
             'ığüşöçâîû٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹أإآٱىةؤئکی',
             'igusocaiu01234567890123456789اااايهويكي'
           ),
           '[' || public.blank_marks() || ']',
           '',
           'g'),
           '߀߁߂߃߄߅߆߇߈߉०१२३४५६७८९০১২৩৪৫৬৭৮৯੦੧੨੩੪੫੬੭੮੯૦૧૨૩૪૫૬૭૮૯୦୧୨୩୪୫୬୭୮୯௦௧௨௩௪௫௬௭௮௯౦౧౨౩౪౫౬౭౮౯೦೧೨೩೪೫೬೭೮೯൦൧൨൩൪൫൬൭൮൯෦෧෨෩෪෫෬෭෮෯๐๑๒๓๔๕๖๗๘๙໐໑໒໓໔໕໖໗໘໙༠༡༢༣༤༥༦༧༨༩၀၁၂၃၄၅၆၇၈၉႐႑႒႓႔႕႖႗႘႙០១២៣៤៥៦៧៨៩᠐᠑᠒᠓᠔᠕᠖᠗᠘᠙᥆᥇᥈᥉᥊᥋᥌᥍᥎᥏᧐᧑᧒᧓᧔᧕᧖᧗᧘᧙᪀᪁᪂᪃᪄᪅᪆᪇᪈᪉᪐᪑᪒᪓᪔᪕᪖᪗᪘᪙᭐᭑᭒᭓᭔᭕᭖᭗᭘᭙᮰᮱᮲᮳᮴᮵᮶᮷᮸᮹᱀᱁᱂᱃᱄᱅᱆᱇᱈᱉᱐᱑᱒᱓᱔᱕᱖᱗᱘᱙꘠꘡꘢꘣꘤꘥꘦꘧꘨꘩꣐꣑꣒꣓꣔꣕꣖꣗꣘꣙꤀꤁꤂꤃꤄꤅꤆꤇꤈꤉꧐꧑꧒꧓꧔꧕꧖꧗꧘꧙꧰꧱꧲꧳꧴꧵꧶꧷꧸꧹꩐꩑꩒꩓꩔꩕꩖꩗꩘꩙꯰꯱꯲꯳꯴꯵꯶꯷꯸꯹',
           '012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789')
$$;

revoke all on function public.contact_normalise(text) from public, anon, authenticated, service_role;
