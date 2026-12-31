// Sends the web app's reminders. The database calls this once a minute (see
// "Web reminders" in README.md) and decides what is due; this only delivers it.
//
// Runs on Supabase, not in the app. Kept to one file so that it can be pasted
// into the dashboard's editor.
import webpush from 'npm:web-push@3.6.7';

type Reminder = {
  subscription_id: string;
  endpoint: string;
  p256dh: string;
  auth_key: string;
  kind: string;
  due_at: string;
  expires_at: string;
  reminder_keys: string[];
  item_names: string[];
  /** Only for someone who looks after more than one person. */
  person_name?: string | null;
};

const SEND_TIMEOUT_MS = 10_000;

function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

// Newer projects provide a set of named keys, older ones a single key.
function databaseKey(): string {
  const named = Deno.env.get('SUPABASE_SECRET_KEYS');
  const key = named ? JSON.parse(named).default : undefined;
  return key ?? requireEnv('SUPABASE_SERVICE_ROLE_KEY');
}

async function callDatabase(name: string, args: Record<string, unknown>): Promise<Response> {
  const key = databaseKey();
  const response = await fetch(`${requireEnv('SUPABASE_URL')}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!response.ok) throw new Error(`${name} failed with status ${response.status}`);
  return response;
}

// Compares hashes, so that timing gives nothing away about the secret.
async function isFromSchedule(request: Request): Promise<boolean> {
  const hash = async (text: string) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const [given, expected] = await Promise.all([
    hash(request.headers.get('x-reminders-secret') ?? ''),
    hash(requireEnv('REMINDERS_SECRET')),
  ]);
  return given.every((byte, index) => byte === expected[index]);
}

type Outcome = 'sent' | 'gone' | 'failed';

async function send(reminder: Reminder): Promise<Outcome> {
  // Never log an endpoint: it is what lets someone send to that device.
  const service = new URL(reminder.endpoint).hostname;
  try {
    const secondsLeft = (new Date(reminder.expires_at).getTime() - Date.now()) / 1000;
    const { endpoint, method, headers, body } = webpush.generateRequestDetails(
      {
        endpoint: reminder.endpoint,
        keys: { p256dh: reminder.p256dh, auth: reminder.auth_key },
      },
      // public/sw.js turns this into words, using the device's own time format.
      JSON.stringify({
        kind: reminder.kind,
        dueAt: reminder.due_at,
        count: reminder.reminder_keys.length,
        names: reminder.item_names,
        person: reminder.person_name ?? undefined,
        tag: reminder.reminder_keys[0],
      }),
      {
        // How long the push service keeps it for a device that is offline.
        TTL: Math.max(60, Math.round(secondsLeft)),
        urgency: 'high',
        vapidDetails: {
          subject: requireEnv('VAPID_SUBJECT'),
          publicKey: requireEnv('VAPID_PUBLIC_KEY'),
          privateKey: requireEnv('VAPID_PRIVATE_KEY'),
        },
      }
    );
    const response = await fetch(endpoint, {
      method,
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    await response.body?.cancel();
    if (response.ok) return 'sent';
    if (response.status === 404 || response.status === 410) return 'gone';
    console.error(`${service} refused a reminder with status ${response.status}`);
  } catch (error) {
    console.error(`Could not send through ${service}:`, error instanceof Error ? error.name : '');
  }
  // Not marked as sent, so a later run tries again while it is still due.
  return 'failed';
}

Deno.serve(async (request) => {
  try {
    if (!(await isFromSchedule(request))) return new Response('Not allowed', { status: 401 });

    const due: Reminder[] = await (await callDatabase('claim_due_reminders', {})).json();
    if (due.length === 0) return Response.json({ sent: 0, gone: 0, failed: 0 });

    const outcomes = await Promise.all(due.map(send));
    const withOutcome = (outcome: Outcome) => due.filter((_, index) => outcomes[index] === outcome);
    const sent = withOutcome('sent');
    const gone = withOutcome('gone');

    await callDatabase('record_reminder_results', {
      sent: sent.map(({ subscription_id, reminder_keys }) => ({ subscription_id, reminder_keys })),
      gone: gone.map(({ subscription_id }) => subscription_id),
    });

    return Response.json({
      sent: sent.length,
      gone: gone.length,
      failed: due.length - sent.length - gone.length,
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Unknown error');
    return new Response('Something went wrong. See the function logs.', { status: 500 });
  }
});
