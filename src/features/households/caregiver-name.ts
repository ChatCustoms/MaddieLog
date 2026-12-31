import { FormerCaregiver, HouseholdCaregiver } from './api';

// Until someone adds their name, the part of their email before the @ is the
// shortest thing that identifies them.
export function caregiverName(caregiver: HouseholdCaregiver): string {
  return caregiver.display_name || caregiver.email.split('@')[0];
}

// Something is added when two people would otherwise look the same: the email
// address, or for someone who has left, that they have.
export function describeCaregiver(
  userId: string,
  currentUserId: string | null,
  caregivers: HouseholdCaregiver[],
  formerCaregivers: FormerCaregiver[]
): string | null {
  if (userId === currentUserId) return 'you';
  if (caregivers.length === 0) return null;

  const isSharedBy = (name: string, others: { user_id: string; name: string }[]) =>
    others.some(
      (other) => other.user_id !== userId && other.name.toLowerCase() === name.toLowerCase()
    );
  const current = caregivers.map((other) => ({
    user_id: other.user_id,
    name: caregiverName(other),
  }));

  const caregiver = caregivers.find((candidate) => candidate.user_id === userId);
  if (caregiver) {
    const name = caregiverName(caregiver);
    return isSharedBy(name, current) ? `${name} (${caregiver.email})` : name;
  }

  const former = formerCaregivers.find((candidate) => candidate.user_id === userId);
  if (former) {
    return isSharedBy(former.name, [...current, ...formerCaregivers])
      ? `${former.name} (former caregiver)`
      : former.name;
  }

  // Someone who joined since the lists were loaded.
  return 'another caregiver';
}
