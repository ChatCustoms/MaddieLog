import { PostgrestError } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase/client';
import { Database } from '@/lib/supabase/database.types';

export type Household = Database['public']['Tables']['households']['Row'];
export type HouseholdInvite = Database['public']['Tables']['household_invites']['Row'];
export type HouseholdMember = Database['public']['Tables']['household_members']['Row'];
export type HouseholdCaregiver =
  Database['public']['Functions']['list_household_caregivers']['Returns'][number];

type HouseholdWithRecipients = Household & { care_recipients: { id: string }[] };

// Someone can end up in more than one household, for example by stopping halfway
// through setup and starting again. The app shows one, so it has to be the same
// one every time: the oldest that is set up, or failing that the oldest.
export async function fetchHouseholdForUser(userId: string): Promise<Household | null> {
  const { data, error } = await supabase
    .from('household_members')
    .select('households(*, care_recipients(id))')
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('created_at', { ascending: true });

  if (error) throw error;
  const households = data
    .map((membership) => membership.households as HouseholdWithRecipients | null)
    .filter((household) => household !== null);
  const chosen =
    households.find((household) => household.care_recipients.length > 0) ?? households[0];
  if (!chosen) return null;

  const { care_recipients: _, ...household } = chosen;
  return household;
}

export async function createHouseholdRpc(
  name: string
): Promise<{ data: Household | null; error: PostgrestError | null }> {
  const { data, error } = await supabase.rpc('create_household', { household_name: name }).single();
  return { data: data ?? null, error };
}

export async function fetchPendingInviteForEmail(email: string): Promise<HouseholdInvite | null> {
  const { data, error } = await supabase
    .from('household_invites')
    .select('*')
    .eq('email', email.trim().toLowerCase())
    .is('accepted_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function acceptHouseholdInviteRpc(
  inviteId: string
): Promise<{ data: HouseholdMember | null; error: PostgrestError | null }> {
  const { data, error } = await supabase
    .rpc('accept_household_invite', { target_invite_id: inviteId })
    .single();
  return { data: data ?? null, error };
}

export async function createHouseholdInvite(
  householdId: string,
  email: string
): Promise<{ error: PostgrestError | Error | null }> {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) {
    return { error: userError ?? new Error('Not authenticated') };
  }

  const { error } = await supabase.from('household_invites').insert({
    household_id: householdId,
    email: email.trim().toLowerCase(),
    invited_by: userData.user.id,
  });
  return { error };
}

export async function fetchHouseholdCaregivers(householdId: string): Promise<HouseholdCaregiver[]> {
  const { data, error } = await supabase.rpc('list_household_caregivers', {
    target_household_id: householdId,
  });
  if (error) throw error;
  return data ?? [];
}

/** A blank name clears it. */
export async function setMyDisplayName(
  householdId: string,
  name: string
): Promise<{ error: PostgrestError | null }> {
  const { error } = await supabase.rpc('set_my_display_name', {
    target_household_id: householdId,
    new_name: name,
  });
  return { error };
}

/** An IANA name, such as "America/New_York". Only web reminders use it. */
export async function setHouseholdTimeZone(
  householdId: string,
  timeZone: string
): Promise<{ data: Household | null; error: PostgrestError | null }> {
  const { data, error } = await supabase
    .rpc('set_household_time_zone', { target_household_id: householdId, new_time_zone: timeZone })
    .single();
  return { data: data ?? null, error };
}
