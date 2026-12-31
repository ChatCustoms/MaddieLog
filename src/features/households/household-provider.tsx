import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import {
  CareRecipient,
  createCareRecipient,
  renameCareRecipient,
  setDateOfBirth,
  updateFeedIntervalMinutes,
} from '@/features/careRecipients/api';
import { useSession } from '@/features/auth/session-provider';
import { clearReminders } from '@/features/notifications/clear-reminders';
import { deviceTimeZone } from '@/features/reminders/time-zone';
import {
  caregiverPhoto,
  careRecipientPhoto,
  deleteUnusedPhotos,
  removePhoto,
  savePhoto,
} from '@/features/profilePhotos/api';
import { supabase } from '@/lib/supabase/client';

import {
  acceptHouseholdInviteRpc,
  createHouseholdInvite,
  createHouseholdRpc,
  declineHouseholdInviteRpc,
  fetchFormerCaregivers,
  fetchHouseholdCaregivers,
  fetchHouseholds,
  fetchMyInvitations,
  fetchPendingInviteForEmail,
  FormerCaregiver,
  Household,
  HouseholdCaregiver,
  HouseholdWithPeople,
  Invitation,
  leaveHouseholdRpc,
  removeCaregiverRpc,
  setHouseholdTimeZone,
  setMyDisplayName,
} from './api';
import { caregiverName } from './caregiver-name';
import { getStoredPersonId, storePersonId } from './selected-person-storage';

// Second, explicit exception to features/'s "no JSX" convention — see
// features/auth/session-provider.tsx for the first. Same shape: a Context
// wrapper around otherwise-pure state and data-fetching logic.

type MutationResult = { error: Error | null };

/** Someone being cared for, with the household that shares their records. */
export type Person = { careRecipient: CareRecipient; household: Household };

type NewPerson = {
  name: string;
  dateOfBirth: string | null;
  household: { id: string } | { newName: string };
};

type HouseholdContextValue = {
  /** Everyone the signed-in caregiver looks after, across all their households. */
  people: Person[];
  /** The selected person, and their household. Every screen is about them. */
  careRecipient: CareRecipient | null;
  household: Household | null;
  selectPerson: (careRecipientId: string) => void;
  /** Also selects them. */
  addPerson: (person: NewPerson) => Promise<MutationResult>;
  /** Waiting for an answer from the signed-in caregiver. */
  invitations: Invitation[];
  /** Joins, and selects the person cared for there. Errors can be shown as they are. */
  acceptInvitation: (invitationId: string) => Promise<MutationResult>;
  declineInvitation: (invitationId: string) => Promise<MutationResult>;
  /** isLastCaregiver: nothing changed, because nobody else is in it. */
  leaveHousehold: (
    householdId: string,
    leaveNobodyBehind: boolean
  ) => Promise<MutationResult & { isLastCaregiver: boolean }>;
  isLoading: boolean;
  /** True when the household couldn't be fetched (offline, server unreachable). */
  loadFailed: boolean;
  retryLoad: () => void;
  createHousehold: (name: string, yourName: string) => Promise<MutationResult>;
  createCareRecipient: (name: string, dateOfBirth: string | null) => Promise<MutationResult>;
  updateFeedInterval: (minutes: number) => Promise<MutationResult>;
  renameCareRecipient: (name: string) => Promise<MutationResult>;
  /** YYYY-MM-DD. Null removes it. */
  saveDateOfBirth: (dateOfBirth: string | null) => Promise<MutationResult>;
  /** Which time zone web reminders read medication times in. */
  saveTimeZone: (timeZone: string) => Promise<MutationResult>;
  /** The signed-in caregiver's own name. Blank clears it. */
  saveMyName: (name: string) => Promise<MutationResult>;
  /** The signed-in caregiver's own photo, already made small. */
  saveMyPhoto: (bytes: ArrayBuffer) => Promise<MutationResult>;
  removeMyPhoto: () => Promise<MutationResult>;
  saveCareRecipientPhoto: (bytes: ArrayBuffer) => Promise<MutationResult>;
  removeCareRecipientPhoto: () => Promise<MutationResult>;
  caregivers: HouseholdCaregiver[];
  /** People who left or were removed. Their names stay on what they logged. */
  formerCaregivers: FormerCaregiver[];
  isLoadingCaregivers: boolean;
  refreshCaregivers: () => Promise<void>;
  inviteCaregiver: (email: string) => Promise<MutationResult>;
  /** Only the household's owner can. */
  removeCaregiver: (userId: string) => Promise<MutationResult>;
};

const NO_CAREGIVERS: HouseholdCaregiver[] = [];
const NO_FORMER_CAREGIVERS: FormerCaregiver[] = [];
const NO_INVITATIONS: Invitation[] = [];

type LoadedCaregivers = {
  householdId: string;
  list: HouseholdCaregiver[];
  former: FormerCaregiver[];
};

/** Returns the update to make, so that a failure keeps the names already shown. */
async function loadCaregivers(
  householdId: string
): Promise<(current: LoadedCaregivers | null) => LoadedCaregivers> {
  const [list, former] = await Promise.all([
    fetchHouseholdCaregivers(householdId),
    // Only for names on older records, so never a reason to lose the rest.
    fetchFormerCaregivers(householdId).catch((error) => {
      console.warn('Failed to load former caregivers', error);
      return null;
    }),
  ]);
  return (current) => ({
    householdId,
    list,
    former:
      former ?? (current?.householdId === householdId ? current.former : NO_FORMER_CAREGIVERS),
  });
}

const HouseholdContext = createContext<HouseholdContextValue | undefined>(undefined);

// household_invites unique-violation and duplicate-caregiver-trigger errors
// translated to calm, specific copy — matches the tone established by
// features/auth/auth-error-messages.ts for auth errors.
function toCalmInviteMessage(error: { code?: string; message: string }): string {
  if (error.code === '23505') return 'This person has already been invited.';
  if (error.message.includes('already a caregiver')) {
    return 'This person is already a caregiver in this household.';
  }
  if (error.message.includes('row-level security')) {
    return "You can't invite yourself.";
  }
  console.warn('Unmapped invite error:', error.message);
  return 'Something went wrong sending that invite. Please try again.';
}

function toCalmJoinMessage(error: { message: string } | null): string {
  if (error && /not found|expired|already accepted/.test(error.message)) {
    return 'This invitation is no longer available. Please ask to be invited again.';
  }
  console.warn('Failed to accept an invitation', error?.message);
  return "You haven't joined. Please check your connection and try again.";
}

function hasSomeone(households: HouseholdWithPeople[]): boolean {
  return households.some((household) => household.care_recipients.length > 0);
}

function keepUnchanged(
  current: HouseholdWithPeople[],
  fetched: HouseholdWithPeople[]
): HouseholdWithPeople[] {
  if (JSON.stringify(current) === JSON.stringify(fetched)) return current;
  const known = current.flatMap((household) => household.care_recipients);
  return fetched.map((household) => ({
    ...household,
    care_recipients: household.care_recipients.map(
      (person) => known.find((other) => JSON.stringify(other) === JSON.stringify(person)) ?? person
    ),
  }));
}

export function HouseholdProvider({ children }: { children: React.ReactNode }) {
  const { session } = useSession();
  const userId = session?.user?.id ?? null;
  const userEmail = session?.user?.email ?? null;

  const [households, setHouseholds] = useState<HouseholdWithPeople[]>([]);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const people = useMemo<Person[]>(
    () =>
      households.flatMap((household) =>
        household.care_recipients.map((careRecipient) => ({ careRecipient, household }))
      ),
    [households]
  );
  // The oldest, unless this device remembers someone. Households with nobody in
  // them are skipped: setup may have been abandoned and started again.
  const selected =
    people.find((person) => person.careRecipient.id === selectedPersonId) ?? people[0];
  const careRecipient = selected?.careRecipient ?? null;
  const household = selected?.household ?? households[0] ?? null;
  // Made by addPerson when adding the person themselves then failed, so that
  // trying again doesn't make another.
  const unfinishedHousehold = useRef<Household | null>(null);
  // Which user the state below was loaded for (undefined = nothing loaded yet).
  // isLoading is derived from it rather than stored, so there is no render
  // between "session arrived" and "household fetch started" that looks like a
  // signed-in user without a household. That gap briefly mounted onboarding,
  // which on web also replaced the URL and broke reloading a deep link.
  const [loadedUserId, setLoadedUserId] = useState<string | null | undefined>(undefined);
  const isLoading = loadedUserId !== userId;
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [isLoadingCaregivers, setIsLoadingCaregivers] = useState(false);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      if (!userId) {
        if (!cancelled) {
          setHouseholds([]);
          setSelectedPersonId(null);
          setLoadFailed(false);
          setLoadedUserId(null);
        }
        return;
      }

      setLoadedUserId(undefined);
      setLoadFailed(false);

      const [initial, storedPersonId] = await Promise.all([
        fetchHouseholds(userId),
        getStoredPersonId(userId),
      ]);
      if (cancelled) return;
      let fetched = initial;

      // No existing membership — check for a pending invite before falling
      // through to onboarding's "create a new household" flow. A broken or
      // stale invite (expired, already accepted, a race) must never block
      // a new user's ability to create their own household, so this whole
      // block fails open on any error.
      if (fetched.length === 0 && userEmail) {
        try {
          const invite = await fetchPendingInviteForEmail(userEmail);
          if (invite) {
            const { data: membership, error } = await acceptHouseholdInviteRpc(invite.id);
            if (error) throw error;
            if (membership) fetched = await fetchHouseholds(userId);
          }
        } catch (error) {
          console.warn('Failed to auto-accept pending household invite', error);
        }
        if (cancelled) return;
      }

      setHouseholds(fetched);
      setSelectedPersonId(storedPersonId);
      setLoadedUserId(userId);
    })().catch((error) => {
      // Must not fall through to onboarding: "couldn't load" is not "has no
      // household", and offering to create a second one would be wrong.
      console.warn('Failed to load household', error);
      if (cancelled) return;
      setLoadFailed(true);
      setLoadedUserId(userId);
    });

    return () => {
      cancelled = true;
    };
  }, [userId, userEmail, loadAttempt]);

  // Loaded with the household, not only when Settings opens, because Today and
  // Timeline use it to show who recorded each event.
  const householdId = household?.id ?? null;
  // Kept with the household they belong to, so that after signing out, or in
  // as someone else, one household's people can never show in another.
  const [loadedCaregivers, setLoadedCaregivers] = useState<LoadedCaregivers | null>(null);
  const isLoadedForHousehold = loadedCaregivers?.householdId === householdId;
  const caregivers = (isLoadedForHousehold && loadedCaregivers?.list) || NO_CAREGIVERS;
  const formerCaregivers =
    (isLoadedForHousehold && loadedCaregivers?.former) || NO_FORMER_CAREGIVERS;
  useEffect(() => {
    if (!householdId) return;
    let cancelled = false;
    loadCaregivers(householdId)
      .then((update) => {
        if (!cancelled) setLoadedCaregivers(update);
      })
      .catch((error) => console.warn('Failed to load caregivers', error));
    return () => {
      cancelled = true;
    };
  }, [householdId]);

  // Kept with the account they were sent to, like the caregivers above.
  const [loadedInvitations, setLoadedInvitations] = useState<{
    userId: string;
    list: Invitation[];
  } | null>(null);
  const invitations =
    loadedInvitations && loadedInvitations.userId === userId
      ? loadedInvitations.list
      : NO_INVITATIONS;
  // After the households, because someone with none joins the first by itself.
  useEffect(() => {
    if (!userId || isLoading) return;
    let cancelled = false;
    const load = () =>
      fetchMyInvitations()
        .then((list) => {
          if (!cancelled) setLoadedInvitations({ userId, list });
        })
        .catch((error) => console.warn('Failed to load invitations', error));
    load();
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') load();
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [userId, isLoading]);

  // Names, people and the feed interval can be changed on another device. Kept
  // as the same object when nothing changed, because screens reload when it
  // changes.
  const hasPeople = people.length > 0;
  useEffect(() => {
    if (!householdId || !userId) return;
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      fetchHouseholds(userId)
        .then(async (fetched) => {
          if (hasSomeone(fetched)) {
            setHouseholds((current) => keepUnchanged(current, fetched));
            return;
          }
          // Either their last household is gone, because they were removed or
          // left on another device, or the session was still being renewed. Only
          // believed once the server knows who is asking and says it again.
          if (!hasPeople) return;
          const { data } = await supabase.auth.getUser();
          if (data.user?.id !== userId || hasSomeone(await fetchHouseholds(userId))) return;
          clearReminders();
          setLoadedUserId(undefined);
          setLoadAttempt((attempt) => attempt + 1);
        })
        .catch((error) => console.warn('Failed to refresh household', error));
      // Separately: it is refused after leaving this household on another device.
      loadCaregivers(householdId)
        .then(setLoadedCaregivers)
        .catch((error) => console.warn('Failed to refresh caregivers', error));
    });
    return () => subscription.remove();
  }, [householdId, userId, hasPeople]);

  const value = useMemo<HouseholdContextValue>(() => {
    // Shows a saved change straight away, without loading the list again.
    const updateMe = (changes: Partial<HouseholdCaregiver>) =>
      setLoadedCaregivers((current) =>
        current && current.householdId === household?.id
          ? {
              ...current,
              list: current.list.map((caregiver) =>
                caregiver.user_id === userId ? { ...caregiver, ...changes } : caregiver
              ),
            }
          : current
      );

    // By id, not "the current one": someone may have switched while it saved.
    const updatePerson = (id: string, changes: Partial<CareRecipient>) =>
      setHouseholds((current) =>
        current.map((other) =>
          other.care_recipients.some((person) => person.id === id)
            ? {
                ...other,
                care_recipients: other.care_recipients.map((person) =>
                  person.id === id ? { ...person, ...changes } : person
                ),
              }
            : other
        )
      );
    const updateHousehold = (changed: Household) =>
      setHouseholds((current) =>
        current.map((other) => (other.id === changed.id ? { ...other, ...changed } : other))
      );
    const selectPerson = (id: string) => {
      setSelectedPersonId(id);
      if (userId) storePersonId(userId, id);
    };

    const reloadEverything = () => {
      setLoadedUserId(undefined);
      setLoadAttempt((attempt) => attempt + 1);
    };
    const forgetInvitation = (id: string) =>
      setLoadedInvitations(
        (current) =>
          current && {
            ...current,
            list: current.list.filter((invitation) => invitation.id !== id),
          }
      );

    const startHousehold = async (name: string) => {
      const { data, error } = await createHouseholdRpc(name);
      if (!data) return { data: null, error };
      // Without one, medication reminders for this household would never be
      // sent. Settings offers to set it if this doesn't work.
      const { data: withTimeZone, error: timeZoneError } = await setHouseholdTimeZone(
        data.id,
        deviceTimeZone()
      );
      if (timeZoneError) console.warn('Failed to save the time zone', timeZoneError);
      const created = { ...(withTimeZone ?? data), care_recipients: [] };
      setHouseholds((current) => [...current, created]);
      return { data: created, error: null };
    };
    const startPerson = async (inHousehold: string, name: string, birthday: string | null) => {
      const { data, error } = await createCareRecipient(inHousehold, name, birthday);
      if (!data) return { error };
      setHouseholds((current) =>
        current.map((other) =>
          other.id === inHousehold
            ? { ...other, care_recipients: [...other.care_recipients, data] }
            : other
        )
      );
      selectPerson(data.id);
      return { error: null };
    };

    return {
      people,
      household,
      careRecipient,
      selectPerson,
      addPerson: async ({ name, dateOfBirth, household: destination }) => {
        if ('id' in destination) return startPerson(destination.id, name, dateOfBirth);
        let target = unfinishedHousehold.current;
        if (target?.name !== destination.newName) {
          const { data, error } = await startHousehold(destination.newName);
          if (!data) return { error };
          target = data;
          unfinishedHousehold.current = data;
        }
        const result = await startPerson(target.id, name, dateOfBirth);
        if (!result.error) unfinishedHousehold.current = null;
        return result;
      },
      invitations,
      acceptInvitation: async (invitationId) => {
        if (!userId) return { error: new Error('Please sign in again.') };
        const { data: membership, error } = await acceptHouseholdInviteRpc(invitationId);
        if (!membership) return { error: new Error(toCalmJoinMessage(error)) };
        try {
          const fetched = await fetchHouseholds(userId);
          const joined = fetched.find((other) => other.id === membership.household_id);
          setHouseholds((current) => keepUnchanged(current, fetched));
          if (joined?.care_recipients.length) selectPerson(joined.care_recipients[0].id);
        } catch (fetchError) {
          // They have joined, so this can't say otherwise.
          console.warn('Failed to load the household after joining', fetchError);
          reloadEverything();
        }
        forgetInvitation(invitationId);
        return { error: null };
      },
      declineInvitation: async (invitationId) => {
        const { error } = await declineHouseholdInviteRpc(invitationId);
        if (error) {
          console.warn('Failed to decline an invitation', error.message);
          return {
            error: new Error(
              "The invitation wasn't declined. Please check your connection and try again."
            ),
          };
        }
        forgetInvitation(invitationId);
        return { error: null };
      },
      leaveHousehold: async (householdId, leaveNobodyBehind) => {
        const { error } = await leaveHouseholdRpc(householdId, leaveNobodyBehind);
        if (error) return { error, isLastCaregiver: error.message.includes('last caregiver') };
        if (userId) deleteUnusedPhotos(caregiverPhoto(householdId, userId), null);
        if (people.some((person) => person.household.id !== householdId)) {
          setHouseholds((current) => current.filter((other) => other.id !== householdId));
        } else {
          clearReminders();
          // From the start, as after signing in: an invitation may be waiting.
          reloadEverything();
        }
        return { error: null, isLastCaregiver: false };
      },
      isLoading,
      loadFailed,
      retryLoad: () => setLoadAttempt((attempt) => attempt + 1),
      createHousehold: async (name, yourName) => {
        const { data, error } = await startHousehold(name);
        if (data && yourName) {
          // Not worth stopping setup for: it can be added in Settings.
          const { error: nameError } = await setMyDisplayName(data.id, yourName);
          if (nameError) console.warn('Failed to save caregiver name', nameError);
        }
        return { error };
      },
      createCareRecipient: async (name, dateOfBirth) => {
        if (!household) return { error: new Error('No household to add a care recipient to') };
        return startPerson(household.id, name, dateOfBirth);
      },
      updateFeedInterval: async (minutes) => {
        if (!careRecipient) return { error: new Error('No care recipient to update') };
        const { data, error } = await updateFeedIntervalMinutes(careRecipient.id, minutes);
        if (data) updatePerson(data.id, data);
        return { error };
      },
      renameCareRecipient: async (name) => {
        if (!careRecipient) return { error: new Error('No care recipient to rename') };
        const { data, error } = await renameCareRecipient(careRecipient.id, name);
        if (data) updatePerson(data.id, data);
        return { error };
      },
      saveDateOfBirth: async (dateOfBirth) => {
        if (!careRecipient) return { error: new Error('No care recipient to update') };
        const { data, error } = await setDateOfBirth(careRecipient.id, dateOfBirth);
        if (data) updatePerson(data.id, data);
        return { error };
      },
      saveTimeZone: async (timeZone) => {
        if (!household) return { error: new Error('No household to update') };
        const { data, error } = await setHouseholdTimeZone(household.id, timeZone);
        if (data) updateHousehold(data);
        return { error };
      },
      saveMyName: async (name) => {
        if (!household) return { error: new Error('No household to save a name in') };
        const { error } = await setMyDisplayName(household.id, name);
        if (error) return { error };
        updateMe({ display_name: name || null });
        return { error: null };
      },
      saveMyPhoto: async (bytes) => {
        if (!household || !userId) return { error: new Error('No household to save a photo in') };
        const { path, error } = await savePhoto(caregiverPhoto(household.id, userId), bytes);
        if (error) return { error };
        updateMe({ photo_path: path });
        return { error: null };
      },
      removeMyPhoto: async () => {
        if (!household || !userId) return { error: new Error('No household to remove from') };
        const { error } = await removePhoto(caregiverPhoto(household.id, userId));
        if (error) return { error };
        updateMe({ photo_path: null });
        return { error: null };
      },
      saveCareRecipientPhoto: async (bytes) => {
        if (!careRecipient) return { error: new Error('No care recipient to save a photo for') };
        const { path, error } = await savePhoto(careRecipientPhoto(careRecipient.id), bytes);
        if (error) return { error };
        updatePerson(careRecipient.id, { photo_path: path });
        return { error: null };
      },
      removeCareRecipientPhoto: async () => {
        if (!careRecipient) return { error: new Error('No care recipient to remove from') };
        const { error } = await removePhoto(careRecipientPhoto(careRecipient.id));
        if (error) return { error };
        updatePerson(careRecipient.id, { photo_path: null });
        return { error: null };
      },
      caregivers,
      formerCaregivers,
      isLoadingCaregivers,
      refreshCaregivers: async () => {
        if (!household) return;
        setIsLoadingCaregivers(true);
        try {
          setLoadedCaregivers(await loadCaregivers(household.id));
        } catch (error) {
          console.warn('Failed to load caregivers', error);
        }
        setIsLoadingCaregivers(false);
      },
      removeCaregiver: async (caregiverId) => {
        if (!household) return { error: new Error('No household to remove a caregiver from') };
        const { error } = await removeCaregiverRpc(household.id, caregiverId);
        if (error) return { error };
        setLoadedCaregivers((current) => {
          if (current?.householdId !== household.id) return current;
          const removed = current.list.find((other) => other.user_id === caregiverId);
          if (!removed) return current;
          return {
            ...current,
            list: current.list.filter((other) => other !== removed),
            former: [...current.former, { user_id: caregiverId, name: caregiverName(removed) }],
          };
        });
        return { error: null };
      },
      inviteCaregiver: async (email) => {
        if (!household) return { error: new Error('No household to invite a caregiver to') };
        const { error } = await createHouseholdInvite(household.id, email);
        if (error) return { error: new Error(toCalmInviteMessage(error)) };
        return { error: null };
      },
    };
  }, [
    people,
    household,
    careRecipient,
    isLoading,
    loadFailed,
    caregivers,
    formerCaregivers,
    isLoadingCaregivers,
    invitations,
    userId,
  ]);

  return <HouseholdContext.Provider value={value}>{children}</HouseholdContext.Provider>;
}

export function useHousehold(): HouseholdContextValue {
  const context = useContext(HouseholdContext);
  if (!context) {
    throw new Error('useHousehold must be used within a HouseholdProvider');
  }
  return context;
}
