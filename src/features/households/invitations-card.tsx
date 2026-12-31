import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { CareCard } from '@/components/care-card';
import { PrimaryButton } from '@/components/primary-button';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';

import { Invitation } from './api';
import { useHousehold } from './household-provider';

/** Shown only while an invitation is waiting for an answer. */
export function InvitationsCard(): React.ReactNode {
  const { invitations } = useHousehold();
  if (invitations.length === 0) return null;

  return (
    <CareCard icon="group" title={invitations.length === 1 ? 'Invitation' : 'Invitations'}>
      {invitations.map((invitation) => (
        <InvitationRow key={invitation.id} invitation={invitation} />
      ))}
    </CareCard>
  );
}

function InvitationRow({ invitation }: { invitation: Invitation }) {
  const { acceptInvitation, declineInvitation } = useHousehold();
  const [busy, setBusy] = useState<'joining' | 'declining' | null>(null);
  const [isDeclining, setIsDeclining] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const name = invitation.household_name;

  // On success the invitation goes away, and this with it.
  const handleJoin = async () => {
    setErrorMessage(null);
    setBusy('joining');
    const { error } = await acceptInvitation(invitation.id);
    setBusy(null);
    if (error) setErrorMessage(error.message);
  };

  const handleDecline = async () => {
    setErrorMessage(null);
    setBusy('declining');
    const { error } = await declineInvitation(invitation.id);
    setBusy(null);
    if (error) setErrorMessage(error.message);
  };

  return (
    <View style={styles.invitation}>
      <ThemedText type="default" accessibilityLiveRegion="polite">
        {isDeclining
          ? `Decline the invitation to ${name}? They would have to invite you again.`
          : `${invitation.invited_by} invited you to help care for someone in ${name}.`}
      </ThemedText>
      {isDeclining ? null : (
        <ThemedText type="small" themeColor="textSecondary">
          If you join, you&apos;ll see its records and get its reminders. The other caregivers there
          will see your name and email, but not your other households.
        </ThemedText>
      )}
      {errorMessage ? (
        <ThemedText type="small" themeColor="statusCritical" accessibilityLiveRegion="polite">
          {errorMessage}
        </ThemedText>
      ) : null}
      {/* After "Decline", a second quick tap lands on keeping it. */}
      <View style={styles.buttons}>
        <PrimaryButton
          title={isDeclining ? 'Yes, Decline' : 'Join'}
          accessibilityLabel={isDeclining ? `Yes, decline ${name}` : `Join ${name}`}
          variant={isDeclining ? 'secondary' : 'primary'}
          onPress={isDeclining ? handleDecline : handleJoin}
          isLoading={busy !== null}
          style={styles.button}
        />
        <PrimaryButton
          title={isDeclining ? 'Keep' : 'Decline'}
          accessibilityLabel={isDeclining ? `Keep the invitation to ${name}` : `Decline ${name}`}
          variant="secondary"
          onPress={() => {
            setErrorMessage(null);
            setIsDeclining(!isDeclining);
          }}
          disabled={busy !== null}
          style={styles.button}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  invitation: {
    gap: 12,
  },
  buttons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  button: {
    flexGrow: 1,
    flexBasis: 128,
  },
});
