import { PostgrestError } from '@supabase/supabase-js';

import { CareRecipient } from '@/features/careRecipients/api';
import { supabase } from '@/lib/supabase/client';
import { Database } from '@/lib/supabase/database.types';

export type Household = Database['public']['Tables']['households']['Row'];
export type HouseholdInvite = Database['public']['Tables']['household_invites']['Row'];
export type HouseholdMember = Database['public']['Tables']['household_members']['Row'];
export type HouseholdCaregiver =
  Database['public']['Functions']['list_household_caregivers']['Returns'][number];

/** Someone who left or was removed, to credit what they logged. */
export type FormerCaregiver =
  Database['public']['Functions']['list_former_caregivers']['Returns'][number];

/** To a household the caller isn't in, with only what they need to decide. */
export type Invitation = Database['public']['Functions']['list_my_invites']['Returns'][number];

export type HouseholdWithPeople = Household & { care_recipients: CareRecipient[] };

/** Every household the user is in, oldest first, with the people cared for in each. */
export async function fetchHouseholds(userId: string): Promise<HouseholdWithPeople[]> {
  const { data, error } = await supabase
    .from('household_members')
    .select('households(*, care_recipients(*))')
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('created_at', { ascending: true });

  if (error) throw error;
  return data
    .map((membership) => membership.households as HouseholdWithPeople | null)
    .filter((household) => household !== null)
    .map((household) => ({
      ...household,
      care_recipients: [...household.care_recipients].sort((a, b) =>
        a.created_at.localeCompare(b.created_at)
      ),
    }));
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
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function fetchMyInvitations(): Promise<Invitation[]> {
  const { data, error } = await supabase.rpc('list_my_invites');
  if (error) throw error;
  return data;
}

export async function declineHouseholdInviteRpc(
  inviteId: string
): Promise<{ error: PostgrestError | null }> {
  const { error } = await supabase.rpc('decline_household_invite', { target_invite_id: inviteId });
  return { error };
}

export async function acceptHouseholdInviteRpc(
  inviteId: string
): Promise<{ data: HouseholdMember | null; error: PostgrestError | null }> {
  const { data, error } = await supabase
    .rpc('accept_household_invite', { target_invite_id: inviteId })
    .single();
  return { data: data ?? null, error };
}

/**
 * Refused with the message "last caregiver" when nobody else is in it, unless
 * leaveNobodyBehind is true.
 */
export async function leaveHouseholdRpc(
  householdId: string,
  leaveNobodyBehind: boolean
): Promise<{ error: PostgrestError | null }> {
  const { error } = await supabase.rpc('leave_household', {
    target_household_id: householdId,
    leave_nobody_behind: leaveNobodyBehind,
  });
  return { error };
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

/** Invitations from this household that nobody has answered, expired ones too. */
export async function fetchSentInvites(householdId: string): Promise<HouseholdInvite[]> {
  const { data, error } = await supabase
    .from('household_invites')
    .select('*')
    .eq('household_id', householdId)
    .is('accepted_at', null)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data;
}

/** Does nothing, without an error, if it was accepted in the meantime. */
export async function cancelHouseholdInvite(
  inviteId: string
): Promise<{ error: PostgrestError | null }> {
  const { error } = await supabase
    .from('household_invites')
    .delete()
    .eq('id', inviteId)
    .is('accepted_at', null);
  return { error };
}

/** Refused unless the caller owns the household. */
export async function removeCaregiverRpc(
  householdId: string,
  userId: string
): Promise<{ error: PostgrestError | null }> {
  const { error } = await supabase.rpc('remove_caregiver', {
    target_household_id: householdId,
    target_user_id: userId,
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

export async function fetchFormerCaregivers(householdId: string): Promise<FormerCaregiver[]> {
  const { data, error } = await supabase.rpc('list_former_caregivers', {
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
