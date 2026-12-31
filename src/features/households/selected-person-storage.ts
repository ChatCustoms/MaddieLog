import AsyncStorage from '@react-native-async-storage/async-storage';

// Which person this device was last showing. Saved per account, and on the
// device rather than the account: two caregivers' screens, or one caregiver's
// phone and tablet, can each show someone different.
const key = (userId: string) => `household:selectedPerson:${userId}`;

export async function getStoredPersonId(userId: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(key(userId));
  } catch {
    return null;
  }
}

// The choice still applies for this session if it can't be saved.
export async function storePersonId(userId: string, personId: string): Promise<void> {
  try {
    await AsyncStorage.setItem(key(userId), personId);
  } catch (error) {
    console.warn('Failed to remember who was selected', error);
  }
}
