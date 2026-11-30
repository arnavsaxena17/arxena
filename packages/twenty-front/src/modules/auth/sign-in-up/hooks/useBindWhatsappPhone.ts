import { useMutation } from '@apollo/client/react';
import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

import { isDefined } from 'twenty-shared/utils';

import { BindWhatsappPhoneDocument } from '~/generated-metadata/graphql';

// The WhatsApp agent sends a signed signup link. Once the account exists we
// bind the phone to it so the agent can route that number's messages to the
// new workspace. Best-effort: a failure here must never block signup, and the
// user can always message the agent again for a fresh link.
export const useBindWhatsappPhone = () => {
  const [searchParams] = useSearchParams();
  const [bindWhatsappPhoneMutation] = useMutation(BindWhatsappPhoneDocument);

  const bindWhatsappPhone = useCallback(async (): Promise<void> => {
    const ref = searchParams.get('ref');
    const sig = searchParams.get('sig');

    if (!isDefined(ref) || !isDefined(sig)) {
      return;
    }

    try {
      await bindWhatsappPhoneMutation({ variables: { ref, sig } });
    } catch {
      // Intentionally swallowed — binding is not part of the signup contract.
    }
  }, [bindWhatsappPhoneMutation, searchParams]);

  return { bindWhatsappPhone };
};
