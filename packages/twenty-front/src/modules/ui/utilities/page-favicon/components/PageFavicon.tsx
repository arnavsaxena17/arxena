import { workspacePublicDataState } from '@/auth/states/workspacePublicDataState';
import { DEFAULT_WORKSPACE_LOGO } from '@/ui/navigation/navigation-drawer/constants/DefaultWorkspaceLogo';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';
import { Helmet } from '@dr.pogodin/react-helmet';
import { useState } from 'react';
import { getImageAbsoluteURI } from 'twenty-shared/utils';
import { REACT_APP_SERVER_BASE_URL } from '~/config';

export const PageFavicon = () => {
  const workspacePublicData = useAtomStateValue(workspacePublicDataState);
  const [loadedLogoUrl, setLoadedLogoUrl] = useState<string | null>(null);

  const workspaceLogoUrl = workspacePublicData?.logo
    ? getImageAbsoluteURI({
        imageUrl: workspacePublicData.logo,
        baseUrl: REACT_APP_SERVER_BASE_URL,
      })
    : null;

  const faviconUrl =
    workspaceLogoUrl !== null && loadedLogoUrl === workspaceLogoUrl
      ? workspaceLogoUrl
      : DEFAULT_WORKSPACE_LOGO;

  return (
    <>
      <Helmet>
        <link rel="icon" type="image/x-icon" href={faviconUrl} />
      </Helmet>
      {workspaceLogoUrl !== null && (
        // Browsers show a blank favicon when its URL fails, so the logo is
        // only used once this hidden image proves that it loads
        <img
          src={workspaceLogoUrl}
          alt=""
          hidden
          onLoad={() => setLoadedLogoUrl(workspaceLogoUrl)}
        />
      )}
    </>
  );
};
