import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { PrimaryButton } from '@/components/primary-button';
import { TextButton } from '@/components/text-button';
import { ThemedText } from '@/components/themed-text';
import { useSession } from '@/features/auth/session-provider';
import { CaregiverAvatar } from '@/features/profilePhotos/private-avatar';

import { HouseholdCaregiver } from './api';
import { caregiverName } from './caregiver-name';
import { useHousehold } from './household-provider';
import { listNames } from './list-names';

export function CaregiverRow({ caregiver }: { caregiver: HouseholdCaregiver }) {
  const { session } = useSession();
  const { household, people, removeCaregiver } = useHousehold();
  const [isConfirming, setIsConfirming] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const name = caregiverName(caregiver);
  const isMe = caregiver.user_id === session?.user?.id;
  // The database checks this too.
  const canRemove = !isMe && household?.owner_id === session?.user?.id;
  const cared = listNames(
    people
      .filter((person) => person.household.id === household?.id)
      .map((person) => person.careRecipient.name)
  );

  const handleRemove = async () => {
    setErrorMessage(null);
    setIsRemoving(true);
    // On success they leave the list, which takes this away too.
    const { error } = await removeCaregiver(caregiver.user_id);
    setIsRemoving(false);
    if (error) {
      console.warn('Failed to remove a caregiver', error.message);
      setErrorMessage("They weren't removed. Please check your connection and try again.");
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <CaregiverAvatar caregiver={caregiver} size={44} />
        <View style={styles.text}>
          <ThemedText type="default" style={styles.name}>
            {name}
            {isMe ? ' (you)' : ''}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {caregiver.email} · {caregiver.role}
          </ThemedText>
        </View>
        {canRemove && !isConfirming ? (
          <TextButton
            title="Remove"
            destructive
            accessibilityLabel={`Remove ${name}, ${caregiver.email}`}
            onPress={() => setIsConfirming(true)}
          />
        ) : null}
      </View>
      {isConfirming ? (
        <>
          <ThemedText type="small" accessibilityLiveRegion="polite">
            Remove {name}? They&apos;ll stop seeing {cared}&apos;s records and getting reminders
            about them. Everything they logged stays, with their name on it, and you can invite them
            again.
          </ThemedText>
          {errorMessage ? (
            <ThemedText type="small" themeColor="statusCritical" accessibilityLiveRegion="polite">
              {errorMessage}
            </ThemedText>
          ) : null}
          {/* Keeping them comes first, where a second quick tap would land. */}
          <PrimaryButton
            title="Keep"
            accessibilityLabel={`Keep ${name}`}
            onPress={() => {
              setIsConfirming(false);
              setErrorMessage(null);
            }}
            disabled={isRemoving}
          />
          <PrimaryButton
            title="Yes, Remove"
            accessibilityLabel={`Yes, remove ${name}`}
            variant="secondary"
            onPress={handleRemove}
            isLoading={isRemoving}
          />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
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
  name: {
    fontWeight: 600,
  },
});
