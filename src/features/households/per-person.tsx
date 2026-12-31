import { useHousehold } from './household-provider';

/**
 * Starts a screen again from nothing when someone else is selected, so that one
 * person's records, half-typed entries or slow-loading data can never show, or
 * be saved, under another person's name. Every screen inside (app) needs it.
 */
export function perPerson(Screen: React.ComponentType): React.ComponentType {
  return function PerPerson() {
    const { careRecipient } = useHousehold();
    return <Screen key={careRecipient?.id} />;
  };
}
