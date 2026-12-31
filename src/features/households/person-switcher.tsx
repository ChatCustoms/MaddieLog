import { ChipRow } from '@/components/chip-row';

import { Person, useHousehold } from './household-provider';

/** Adds the household when two people have the same name. */
export function personLabel(person: Person, people: Person[]): string {
  const { name } = person.careRecipient;
  const isShared = people.some(
    (other) =>
      other.careRecipient.id !== person.careRecipient.id && other.careRecipient.name === name
  );
  return isShared ? `${name} (${person.household.name})` : name;
}

/** Shown only to someone who cares for more than one person. */
export function PersonSwitcher(): React.ReactNode {
  const { people, careRecipient, selectPerson } = useHousehold();
  if (people.length < 2 || !careRecipient) return null;

  return (
    <ChipRow
      options={people.map((person) => ({
        key: person.careRecipient.id,
        label: personLabel(person, people),
      }))}
      activeKey={careRecipient.id}
      onSelect={selectPerson}
    />
  );
}
