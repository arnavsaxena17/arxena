import { createAtomState } from '@/ui/utilities/state/jotai/utils/createAtomState';

export const areSseStreamsPausedState = createAtomState<boolean>({
  key: 'areSseStreamsPausedState',
  defaultValue: false,
});
