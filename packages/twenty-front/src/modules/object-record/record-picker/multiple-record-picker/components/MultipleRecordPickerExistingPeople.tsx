import { t } from '@lingui/core/macro';
import { CoreObjectNameSingular } from 'twenty-shared/types';
import { Avatar } from 'twenty-ui/data-display';
import { MenuItemAvatar } from 'twenty-ui/navigation';
import { useDebounce } from 'use-debounce';

import { useObjectRecordSearchRecords } from '@/object-record/hooks/useObjectRecordSearchRecords';
import { MultipleRecordPickerComponentInstanceContext } from '@/object-record/record-picker/multiple-record-picker/states/contexts/MultipleRecordPickerComponentInstanceContext';
import { multipleRecordPickerSearchFilterComponentState } from '@/object-record/record-picker/multiple-record-picker/states/multipleRecordPickerSearchFilterComponentState';
import { DropdownMenuItemsContainer } from '@/ui/layout/dropdown/components/DropdownMenuItemsContainer';
import { DropdownMenuSectionLabel } from '@/ui/layout/dropdown/components/DropdownMenuSectionLabel';
import { useAvailableComponentInstanceIdOrThrow } from '@/ui/utilities/state/component-state/hooks/useAvailableComponentInstanceIdOrThrow';
import { useAtomComponentStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomComponentStateValue';
import { getAbsoluteImageUrl } from '~/utils/image/getAbsoluteImageUrl';

const MAX_PEOPLE = 5;
const MIN_SEARCH_LENGTH = 2;
const SEARCH_DEBOUNCE_MS = 300;

export type ExistingPerson = { id: string; name: string };

type MultipleRecordPickerExistingPeopleProps = {
  onSelect: (person: ExistingPerson) => void;
};

export const MultipleRecordPickerExistingPeople = ({
  onSelect,
}: MultipleRecordPickerExistingPeopleProps) => {
  const componentInstanceId = useAvailableComponentInstanceIdOrThrow(
    MultipleRecordPickerComponentInstanceContext,
  );
  const multipleRecordPickerSearchFilter = useAtomComponentStateValue(
    multipleRecordPickerSearchFilterComponentState,
    componentInstanceId,
  );
  const [searchInput] = useDebounce(
    multipleRecordPickerSearchFilter.trim(),
    SEARCH_DEBOUNCE_MS,
  );
  const isSearching = searchInput.length >= MIN_SEARCH_LENGTH;

  const { searchRecords } = useObjectRecordSearchRecords({
    objectNameSingulars: [CoreObjectNameSingular.Person],
    searchInput,
    limit: MAX_PEOPLE,
    skip: !isSearching,
  });

  if (!isSearching || searchRecords.length === 0) {
    return null;
  }

  return (
    <>
      <DropdownMenuSectionLabel label={t`Add from People`} />
      <DropdownMenuItemsContainer scrollable={false}>
        {searchRecords.map(({ recordId, label, imageUrl }) => {
          const name = label.trim();
          const displayName = name === '' ? t`Untitled` : name;

          return (
            <MenuItemAvatar
              key={recordId}
              onClick={() => onSelect({ id: recordId, name })}
              avatar={{
                avatarUrl: getAbsoluteImageUrl(imageUrl),
                placeholderColorSeed: recordId,
                placeholder: displayName,
                size: 'md',
                type: 'rounded',
              }}
              text={displayName}
            />
          );
        })}
      </DropdownMenuItemsContainer>
    </>
  );
};
