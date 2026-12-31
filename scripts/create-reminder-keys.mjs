// Makes the keys for the web app's reminders and prints where each one goes.
// Saves nothing and sends nothing. Run once per Supabase project:
//
//   node --env-file=.env.local scripts/create-reminder-keys.mjs https://your-site
//
// Running it again makes different keys. If those replace the old ones, each
// device picks up the change the next time someone opens the app on it, and gets
// no reminders until then.
import { generateKeyPairSync, randomBytes } from 'node:crypto';

const siteUrl = process.argv[2];
const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;

if (!siteUrl?.startsWith('https://') || !supabaseUrl) {
  console.error(
    'Usage: node --env-file=.env.local scripts/create-reminder-keys.mjs https://your-site'
  );
  process.exit(1);
}

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const { x, y, d } = privateKey.export({ format: 'jwk' });
const publicKey = Buffer.concat([
  Buffer.from([4]),
  Buffer.from(x, 'base64url'),
  Buffer.from(y, 'base64url'),
]).toString('base64url');
const secret = randomBytes(32).toString('base64url');
const functionUrl = `${new URL(supabaseUrl).origin}/functions/v1/send-reminders`;

console.log(`
1. PUBLIC KEY. Add it to Render (Environment) and to .env.local:

EXPO_PUBLIC_VAPID_PUBLIC_KEY=${publicKey}


2. PRIVATE. Paste into Supabase > Edge Functions > Secrets:

VAPID_PUBLIC_KEY=${publicKey}
VAPID_PRIVATE_KEY=${d}
VAPID_SUBJECT=${new URL(siteUrl).origin}
REMINDERS_SECRET=${secret}


3. PRIVATE. Run in Supabase > SQL Editor, after the function is deployed. It is
   safe to run again:

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

delete from vault.secrets where name = 'reminders_secret';
select vault.create_secret('${secret}', 'reminders_secret');

select cron.schedule('send-reminders', '* * * * *', $$
  select net.http_post(
    url := '${functionUrl}',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-reminders-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
$$);

-- The schedule keeps a record of every run, which would otherwise grow forever.
select cron.schedule('clear-schedule-history', '0 9 * * *', $$
  delete from cron.job_run_details where end_time < now() - interval '3 days';
$$);


Keep parts 2 and 3 private: don't commit them or send them to anyone.
`);
