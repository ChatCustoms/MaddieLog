import { useState } from 'react';
import { View } from 'react-native';

import { CareCard } from '@/components/care-card';
import { FormScreen } from '@/components/form-screen';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenHeader } from '@/components/screen-header';
import { TextButton } from '@/components/text-button';
import { TextField } from '@/components/text-field';
import { ThemedText } from '@/components/themed-text';
import { useSession } from '@/features/auth/session-provider';
import { dateOfBirthError } from '@/features/careRecipients/date-of-birth';
import { useHousehold } from '@/features/households/household-provider';
import { InvitationsCard } from '@/features/households/invitations-card';

// Browsers and phones stay signed in, so someone can arrive here with an account
// they didn't mean to use. This says which one it is and gives a way out.
function CurrentAccount() {
  const { session, signOut } = useSession();
  const [isSigningOut, setIsSigningOut] = useState(false);

  const handleSignOut = async () => {
    setIsSigningOut(true);
    await signOut();
    // Only reached with this screen still showing if signing out failed.
    setIsSigningOut(false);
  };

  return (
    <View>
      <ThemedText type="small" themeColor="textSecondary">
        Signed in as {session?.user?.email}. Not the account you use? Sign out to switch.
      </ThemedText>
      <TextButton
        title={isSigningOut ? 'Signing out…' : 'Sign Out'}
        onPress={handleSignOut}
        disabled={isSigningOut}
      />
    </View>
  );
}

export default function OnboardingScreen() {
  const { household, createHousehold, createCareRecipient } = useHousehold();
  // Someone who left after the first step already has a household. Asking again
  // would give them a second one.
  const [step, setStep] = useState<'household' | 'recipient'>(
    household ? 'recipient' : 'household'
  );

  const [householdName, setHouseholdName] = useState('');
  const [yourName, setYourName] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleCreateHousehold = async () => {
    setErrorMessage(null);
    setIsSubmitting(true);
    const { error } = await createHousehold(householdName.trim(), yourName.trim());
    setIsSubmitting(false);
    if (error) {
      setErrorMessage('Something went wrong creating your household. Please try again.');
      return;
    }
    setStep('recipient');
  };

  const handleCreateCareRecipient = async () => {
    setErrorMessage(null);

    const trimmedDob = dateOfBirth.trim();
    const problem = trimmedDob ? dateOfBirthError(trimmedDob, new Date()) : null;
    if (problem) {
      setErrorMessage(problem);
      return;
    }

    setIsSubmitting(true);
    const { error } = await createCareRecipient(
      recipientName.trim(),
      trimmedDob.length > 0 ? trimmedDob : null
    );
    setIsSubmitting(false);
    if (error) {
      setErrorMessage('Something went wrong adding your care recipient. Please try again.');
    }
  };

  if (step === 'household') {
    return (
      <FormScreen>
        <ScreenHeader
          eyebrow="MaddieLog"
          title="Create Your Household"
          subtitle="Give your household a name. You can add other caregivers later."
        />

        <InvitationsCard />
        <CareCard>
          <TextField label="Household name" value={householdName} onChangeText={setHouseholdName} />
          <TextField
            label="Your name (optional)"
            value={yourName}
            onChangeText={setYourName}
            maxLength={40}
            autoCapitalize="words"
          />
          {errorMessage ? (
            <ThemedText type="small" themeColor="statusCritical">
              {errorMessage}
            </ThemedText>
          ) : null}
          <PrimaryButton
            title="Continue"
            onPress={handleCreateHousehold}
            disabled={householdName.trim().length === 0 || isSubmitting}
            isLoading={isSubmitting}
          />
        </CareCard>
        <CurrentAccount />
      </FormScreen>
    );
  }

  return (
    <FormScreen>
      <ScreenHeader
        eyebrow="MaddieLog"
        title="Add a Care Recipient"
        subtitle="Who will you be caring for?"
      />

      <InvitationsCard />
      <CareCard>
        <TextField
          label="Name"
          value={recipientName}
          onChangeText={setRecipientName}
          maxLength={60}
        />
        <TextField
          label="Date of birth (YYYY-MM-DD, optional)"
          value={dateOfBirth}
          onChangeText={setDateOfBirth}
          keyboardType="numbers-and-punctuation"
        />
        {errorMessage ? (
          <ThemedText type="small" themeColor="statusCritical">
            {errorMessage}
          </ThemedText>
        ) : null}
        <PrimaryButton
          title="Finish"
          onPress={handleCreateCareRecipient}
          disabled={recipientName.trim().length === 0 || isSubmitting}
          isLoading={isSubmitting}
        />
      </CareCard>
      <CurrentAccount />
    </FormScreen>
  );
}
