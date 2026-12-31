import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { PrimaryButton } from '@/components/primary-button';
import { TextButton } from '@/components/text-button';
import { ThemedText } from '@/components/themed-text';

import { useHousehold } from './household-provider';

function listNames(names: string[]): string {
  if (names.length < 2) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function LeaveHousehold() {
  const { household, people, caregivers, leaveHousehold } = useHousehold();
  const [isConfirming, setIsConfirming] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  // The database has the last word: someone else may have left in the meantime.
  const [wasToldLast, setWasToldLast] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!household) return null;

  if (!isConfirming) {
    return (
      <TextButton
        title="Leave Household"
        destructive
        accessibilityLabel={`Leave ${household.name}`}
        onPress={() => setIsConfirming(true)}
      />
    );
  }

  const isLast = wasToldLast || caregivers.length === 1;
  const names = listNames(
    people
      .filter((person) => person.household.id === household.id)
      .map((person) => person.careRecipient.name)
  );

  const handleCancel = () => {
    setIsConfirming(false);
    setWasToldLast(false);
    setErrorMessage(null);
  };

  const handleLeave = async () => {
    setErrorMessage(null);
    setIsLeaving(true);
    // On success this household is no longer shown, which takes this away too.
    const { error, isLastCaregiver } = await leaveHousehold(household.id, isLast);
    setIsLeaving(false);
    if (isLastCaregiver) {
      setWasToldLast(true);
    } else if (error) {
      console.warn('Failed to leave a household', error.message);
      setErrorMessage("You haven't left. Please check your connection and try again.");
    }
  };

  return (
    <View style={styles.confirm}>
      <ThemedText type="smallBold" headingLevel={3}>
        Leave {household.name}?
      </ThemedText>
      <ThemedText type="small" accessibilityLiveRegion="polite">
        {isLast
          ? `You're the only caregiver here. If you leave, nobody will be able to open ${names}'s records in the app again, including you.`
          : `You'll stop seeing ${names}'s records and getting reminders about them. The other caregivers keep everything, including what you logged.`}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {isLast
          ? "The records aren't deleted, but you can't undo this in the app."
          : "You can't undo this yourself."}
      </ThemedText>
      {errorMessage ? (
        <ThemedText type="small" themeColor="statusCritical" accessibilityLiveRegion="polite">
          {errorMessage}
        </ThemedText>
      ) : null}
      {/* Staying comes first, where a second quick tap would land. */}
      <PrimaryButton title="Stay" onPress={handleCancel} disabled={isLeaving} />
      <PrimaryButton
        title={isLast ? 'Leave and Lose Access' : 'Leave'}
        accessibilityLabel={
          isLast ? `Leave ${household.name} and lose access` : `Leave ${household.name}`
        }
        variant="secondary"
        onPress={handleLeave}
        isLoading={isLeaving}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  confirm: {
    gap: 12,
  },
});
