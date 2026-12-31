import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { CareCard } from '@/components/care-card';
import { ChipRow } from '@/components/chip-row';
import { PrimaryButton } from '@/components/primary-button';
import { TextButton } from '@/components/text-button';
import { TextField } from '@/components/text-field';
import { ThemedText } from '@/components/themed-text';
import { dateOfBirthError } from '@/features/careRecipients/date-of-birth';
import { CareRecipientAvatar } from '@/features/profilePhotos/private-avatar';

import { useHousehold } from './household-provider';

const NEW_HOUSEHOLD = 'new';

export function PeopleCard() {
  const { people, careRecipient, selectPerson } = useHousehold();
  const [isAdding, setIsAdding] = useState(false);

  return (
    <CareCard icon="person" title="People you care for">
      {people.map((person) => {
        const { id, name } = person.careRecipient;
        return (
          <View key={id} style={styles.personRow}>
            <CareRecipientAvatar careRecipient={person.careRecipient} size={44} isDecorative />
            <View style={styles.personText}>
              <ThemedText type="default" style={styles.personName}>
                {name}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {person.household.name}
              </ThemedText>
            </View>
            {id === careRecipient?.id ? (
              <ThemedText type="small" themeColor="textSecondary">
                Showing now
              </ThemedText>
            ) : (
              <TextButton
                title="Switch"
                accessibilityLabel={`Switch to ${name}, ${person.household.name}`}
                onPress={() => selectPerson(id)}
              />
            )}
          </View>
        );
      })}
      {isAdding ? (
        <AddPersonForm onCancel={() => setIsAdding(false)} />
      ) : (
        <PrimaryButton
          title="Add Another Person"
          variant="secondary"
          onPress={() => setIsAdding(true)}
        />
      )}
    </CareCard>
  );
}

function AddPersonForm({ onCancel }: { onCancel: () => void }) {
  const { household, people, addPerson } = useHousehold();
  const [name, setName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [place, setPlace] = useState(household?.id ?? NEW_HOUSEHOLD);
  const [householdName, setHouseholdName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const households = new Map(people.map((person) => [person.household.id, person.household.name]));
  const isNewHousehold = place === NEW_HOUSEHOLD;

  const handleSave = async () => {
    const birthday = dateOfBirth.trim();
    const problem = !name.trim()
      ? 'Please enter a name.'
      : birthday
        ? dateOfBirthError(birthday, new Date())
        : null;
    if (problem || (isNewHousehold && !householdName.trim())) {
      setErrorMessage(problem ?? 'Please name the new household.');
      return;
    }
    setErrorMessage(null);
    setIsSaving(true);
    // On success the new person is selected, which starts this screen again.
    const { error } = await addPerson({
      name: name.trim(),
      dateOfBirth: birthday || null,
      household: isNewHousehold ? { newName: householdName.trim() } : { id: place },
    });
    setIsSaving(false);
    if (error) {
      console.warn('Failed to add a person', error.message);
      setErrorMessage("They weren't added. Please check your connection and try again.");
    }
  };

  return (
    <View style={styles.form}>
      <TextField
        label="Their name"
        value={name}
        onChangeText={setName}
        maxLength={60}
        autoCapitalize="words"
      />
      <TextField
        label="Their date of birth (YYYY-MM-DD, optional)"
        value={dateOfBirth}
        onChangeText={setDateOfBirth}
        keyboardType="numbers-and-punctuation"
      />
      <ThemedText type="smallBold" themeColor="textSecondary">
        Who else can see their records?
      </ThemedText>
      <ChipRow
        isStacked
        options={[
          ...[...households].map(([id, label]) => ({ key: id, label: `Everyone in ${label}` })),
          { key: NEW_HOUSEHOLD, label: 'Only me, in a new household' },
        ]}
        activeKey={place}
        onSelect={setPlace}
      />
      {isNewHousehold ? (
        <>
          <TextField
            label="New household name"
            value={householdName}
            onChangeText={setHouseholdName}
            autoCapitalize="words"
          />
          <ThemedText type="small" themeColor="textSecondary">
            You can invite caregivers to it afterwards. They won&apos;t see your other households.
          </ThemedText>
        </>
      ) : null}
      {errorMessage ? (
        <ThemedText type="small" themeColor="statusCritical" accessibilityLiveRegion="polite">
          {errorMessage}
        </ThemedText>
      ) : null}
      <PrimaryButton title="Add Person" onPress={handleSave} isLoading={isSaving} />
      <PrimaryButton title="Cancel" variant="secondary" onPress={onCancel} disabled={isSaving} />
    </View>
  );
}

const styles = StyleSheet.create({
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  personText: {
    flex: 1,
    minWidth: 0,
  },
  personName: {
    fontWeight: 600,
  },
  form: {
    gap: 12,
  },
});
