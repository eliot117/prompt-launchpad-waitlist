-- Adds an optional Gmail SMTP transport. When Vault holds SMTP_USER and
-- SMTP_APP_PASSWORD, delivery uses it; otherwise behaviour is unchanged (Resend).
-- SITE_URL is still required. Grants on the function are preserved by REPLACE.
create or replace function public.waitlist_delivery_config() returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_key text; v_from text; v_origin text; v_suser text; v_spass text; v_sname text;
begin
  select rtrim(btrim(decrypted_secret),'/') into v_origin from vault.decrypted_secrets where name='SITE_URL' limit 1;
  if coalesce(v_origin,'') !~ '^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(:[0-9]{1,5})?$' then
    raise exception 'delivery_not_configured' using errcode='22023';
  end if;
  select btrim(decrypted_secret) into v_suser from vault.decrypted_secrets where name='SMTP_USER' limit 1;
  select decrypted_secret into v_spass from vault.decrypted_secrets where name='SMTP_APP_PASSWORD' limit 1;
  select btrim(decrypted_secret) into v_sname from vault.decrypted_secrets where name='SMTP_FROM_NAME' limit 1;
  if coalesce(v_suser,'')<>'' and coalesce(v_spass,'')<>'' then
    return jsonb_build_object('provider','smtp','api_key',null,'from_email',null,'site_url',v_origin,
      'smtp_user',v_suser,'smtp_password',v_spass,'smtp_from_name',nullif(v_sname,''));
  end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name='RESEND_API_KEY' limit 1;
  select decrypted_secret into v_from from vault.decrypted_secrets where name='RESEND_FROM_EMAIL' limit 1;
  if coalesce(v_key,'')='' or coalesce(v_from,'')='' then
    raise exception 'delivery_not_configured' using errcode='22023';
  end if;
  return jsonb_build_object('provider','resend','api_key',v_key,'from_email',v_from,'site_url',v_origin);
end $$;
