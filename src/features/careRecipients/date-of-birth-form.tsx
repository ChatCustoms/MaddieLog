import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { PrimaryButton } from '@/components/primary-button';
import { TextField } from '@/components/text-field';
import { ThemedText } from '@/components/themed-text';

import { dateOfBirthError } from './date-of-birth';

export type DateOfBirthFormProps = {
  /** YYYY-MM-DD, or null when it hasn't been entered. */
  value: string | null;
  onSave: (dateOfBirth: string | null) => Promise<{ error: Error | null }>;
};

export function DateOfBirthForm({ value, onSave }: DateOfBirthFormProps) {
  // Null until edited, so a date that loads or changes later still shows up.
  const [draft, setDraft] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);

  const handleSave = async () => {
    const text = (draft ?? value ?? '').trim();
    const problem = text ? dateOfBirthError(text, new Date()) : null;
    if (problem) {
      setMessage({ isError: true, text: problem });
      return;
    }
    setMessage(null);
    setIsSaving(true);
    const { error } = await onSave(text || null);
    setIsSaving(false);
    if (error) {
      console.warn('Failed to save a date of birth', error.message);
      setMessage({
        isError: true,
        text: "The date of birth wasn't saved. Please check your connection and try again.",
      });
      return;
    }
    setDraft(null);
    setMessage({ isError: false, text: text ? 'Date of birth saved.' : 'Date of birth removed.' });
  };

  return (
    <View style={styles.form}>
      <TextField
        label="Date of birth (YYYY-MM-DD)"
        value={draft ?? value ?? ''}
        onChangeText={(text) => {
          setDraft(text);
          setMessage(null);
        }}
        keyboardType="numbers-and-punctuation"
      />
      <ThemedText type="small" themeColor="textSecondary">
        Changes for everyone in your household. Leave it blank to remove it.
      </ThemedText>
      {message ? (
        <ThemedText
          type="small"
          themeColor={message.isError ? 'statusCritical' : 'textSecondary'}
          accessibilityLiveRegion="polite"
        >
          {message.text}
        </ThemedText>
      ) : null}
      <PrimaryButton
        title="Save Date of Birth"
        variant="secondary"
        onPress={handleSave}
        isLoading={isSaving}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  form: {
    gap: 12,
  },
});
