import { workspacePublicDataState } from '@/auth/states/workspacePublicDataState';
import { DEFAULT_WORKSPACE_LOGO } from '@/ui/navigation/navigation-drawer/constants/DefaultWorkspaceLogo';
import { PageFavicon } from '@/ui/utilities/page-favicon/components/PageFavicon';
import { HelmetProvider } from '@dr.pogodin/react-helmet';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { type PublicWorkspaceData } from '~/generated-metadata/graphql';

const LOGO_URL = 'https://example.com/logo.png';

const renderPageFavicon = (logo: string) => {
  const store = createStore();
  store.set(workspacePublicDataState.atom, {
    id: 'workspace-id',
    logo,
  } as PublicWorkspaceData);

  return render(
    <JotaiProvider store={store}>
      <HelmetProvider>
        <PageFavicon />
      </HelmetProvider>
    </JotaiProvider>,
  );
};

const expectFavicon = (url: string) =>
  waitFor(() =>
    expect(
      document.head.querySelector('link[rel="icon"]')?.getAttribute('href'),
    ).toBe(url),
  );

describe('PageFavicon', () => {
  it('should use the default favicon when the workspace has no logo', async () => {
    const { container } = renderPageFavicon('');

    await expectFavicon(DEFAULT_WORKSPACE_LOGO);
    expect(container.querySelector('img')).toBeNull();
  });

  it('should switch to the workspace logo when it has loaded', async () => {
    const { container } = renderPageFavicon(LOGO_URL);

    await expectFavicon(DEFAULT_WORKSPACE_LOGO);
    fireEvent.load(container.querySelector('img')!);
    await expectFavicon(LOGO_URL);
  });

  it('should keep the default favicon when the workspace logo fails to load', async () => {
    const { container } = renderPageFavicon(LOGO_URL);

    fireEvent.error(container.querySelector('img')!);
    await expectFavicon(DEFAULT_WORKSPACE_LOGO);
  });
});
