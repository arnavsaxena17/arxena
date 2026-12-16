import { useLocation } from 'react-router-dom';
import { AppPath } from 'twenty-shared/types';
import { getAppPath } from 'twenty-shared/utils';
import {
  IconCheckbox,
  IconLayoutDashboard,
  IconMessage,
  IconTargetArrow
} from 'twenty-ui/icon';

import { OutreachSafeDashboardPath } from '@/outreach-home/components/OutreachSafeDashboardPath';
import { NavigationDrawerItem } from '@/ui/navigation/navigation-drawer/components/NavigationDrawerItem';
import { NavigationDrawerSection } from '@/ui/navigation/navigation-drawer/components/NavigationDrawerSection';
import { NavigationDrawerSectionTitle } from '@/ui/navigation/navigation-drawer/components/NavigationDrawerSectionTitle';

export const OutreachHomeNavigationDrawerItem = () => {
  return (
    <OutreachSafeDashboardPath>
      {(dashboardPath) => (
        <OutreachHomeNavigationDrawerItemView dashboardPath={dashboardPath} />
      )}
    </OutreachSafeDashboardPath>
  );
};

type OutreachHomeNavigationDrawerItemViewProps = {
  dashboardPath: string;
};

const OutreachHomeNavigationDrawerItemView = ({
  dashboardPath,
}: OutreachHomeNavigationDrawerItemViewProps) => {
  const location = useLocation();

  // AppPath.OutreachHome is relative (`outreach-home`); prefix `/` so Link is absolute.
  const shellPath = `/${getAppPath(AppPath.OutreachHome)}`;
  const todayPath = `/${getAppPath(AppPath.OutreachToday)}`;
  const labPath = `/${getAppPath(AppPath.ConversationLab)}`;
  const isShellActive =
    location.pathname === shellPath ||
    location.pathname.startsWith(`${shellPath}/`);
  const isTodayActive =
    location.pathname === todayPath ||
    location.pathname.startsWith(`${todayPath}/`);
  const isLabActive =
    location.pathname === labPath || location.pathname.startsWith(`${labPath}/`);
  const isDashboardActive =
    location.pathname === dashboardPath ||
    location.pathname.startsWith(`${dashboardPath}/`);

  return (
    <NavigationDrawerSection>
      <NavigationDrawerSectionTitle label="Outreach" />
      <NavigationDrawerItem
        label="Today"
        to={todayPath}
        Icon={IconCheckbox}
        active={isTodayActive}
      />
      <NavigationDrawerItem
        label="Conversation Lab"
        to={labPath}
        Icon={IconMessage}
        active={isLabActive}
      />
      <NavigationDrawerItem
        label="Outreach"
        to={shellPath}
        Icon={IconTargetArrow}
        active={isShellActive}
      />
      <NavigationDrawerItem
        label="CRM dashboard"
        to={dashboardPath}
        Icon={IconLayoutDashboard}
        active={isDashboardActive}
      />
    </NavigationDrawerSection>
  );
};
