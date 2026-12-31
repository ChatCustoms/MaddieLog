import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { TextButton } from '@/components/text-button';
import { ThemedText } from '@/components/themed-text';
import { formatShortDate } from '@/lib/dates/format';

import { cancelHouseholdInvite, fetchSentInvites, HouseholdInvite } from './api';

type SentInvitationsProps = {
  householdId: string;
  /** Change it to load the list again, such as after sending another. */
  version: number;
  /** Not called when it couldn't be cancelled. */
  onCancelled: () => void;
};

/** Invitations nobody has answered yet. Shows nothing when there are none. */
export function SentInvitations({ householdId, version, onCancelled }: SentInvitationsProps) {
  const [invites, setInvites] = useState<HouseholdInvite[]>([]);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      fetchSentInvites(householdId)
        .then((fetched) => {
          if (!cancelled) setInvites(fetched);
        })
        .catch((error) => console.warn('Failed to load sent invitations', error));
      return () => {
        cancelled = true;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [householdId, version])
  );

  const handleCancel = async (invite: HouseholdInvite) => {
    setErrorMessage(null);
    setCancellingId(invite.id);
    const { error } = await cancelHouseholdInvite(invite.id);
    setCancellingId(null);
    if (error) {
      console.warn('Failed to cancel an invitation', error.message);
      setErrorMessage(
        "The invitation wasn't cancelled. Please check your connection and try again."
      );
      return;
    }
    setInvites((current) => current.filter((other) => other.id !== invite.id));
    onCancelled();
  };

  if (invites.length === 0) return null;
  const now = new Date();

  return (
    <View style={styles.list}>
      <ThemedText type="smallBold" headingLevel={3}>
        Waiting for an answer
      </ThemedText>
      {invites.map((invite) => {
        const expiresAt = new Date(invite.expires_at);
        return (
          <View key={invite.id} style={styles.row}>
            <View style={styles.text}>
              <ThemedText type="default">{invite.email}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {expiresAt <= now
                  ? 'Expired. Invite them again if you still want them to join.'
                  : `Can join until ${formatShortDate(expiresAt, now)}`}
              </ThemedText>
            </View>
            <TextButton
              title={cancellingId === invite.id ? 'Cancelling…' : 'Cancel'}
              destructive
              accessibilityLabel={`Cancel the invitation to ${invite.email}`}
              onPress={() => handleCancel(invite)}
              disabled={cancellingId !== null}
            />
          </View>
        );
      })}
      {errorMessage ? (
        <ThemedText type="small" themeColor="statusCritical" accessibilityLiveRegion="polite">
          {errorMessage}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  text: {
    flex: 1,
    minWidth: 0,
  },
});
