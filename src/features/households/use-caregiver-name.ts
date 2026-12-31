import { useSession } from '@/features/auth/session-provider';

import { describeCaregiver } from './caregiver-name';
import { useHousehold } from './household-provider';

/** Returns a function giving " by you" / " by sam", or "" when unknown. */
export function useRecordedBy(): (userId: string) => string {
  const { session } = useSession();
  const { caregivers, formerCaregivers } = useHousehold();
  const currentUserId = session?.user?.id ?? null;

  return (userId) => {
    const name = describeCaregiver(userId, currentUserId, caregivers, formerCaregivers);
    return name ? ` by ${name}` : '';
  };
}
