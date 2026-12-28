import { createAtomState } from '@/ui/utilities/state/jotai/utils/createAtomState';

export const shouldRefetchAgentChatOnConnectState = createAtomState<boolean>({
  key: 'shouldRefetchAgentChatOnConnectState',
  defaultValue: false,
});
