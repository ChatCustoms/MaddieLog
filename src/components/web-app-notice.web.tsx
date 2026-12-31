import { CareCard } from '@/components/care-card';
import { ThemedText } from '@/components/themed-text';

export function WebAppNotice(): React.ReactNode {
  return (
    <CareCard icon="phone" title="Web app">
      <ThemedText type="default">
        To keep MaddieLog on your home screen, open your browser&apos;s Share or menu button and
        choose “Add to Home Screen” or “Install”.
      </ThemedText>
    </CareCard>
  );
}
