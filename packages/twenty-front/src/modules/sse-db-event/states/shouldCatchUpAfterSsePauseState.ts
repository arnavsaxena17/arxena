import { createAtomState } from '@/ui/utilities/state/jotai/utils/createAtomState';

export const shouldCatchUpAfterSsePauseState = createAtomState<boolean>({
  key: 'shouldCatchUpAfterSsePauseState',
  defaultValue: false,
});
