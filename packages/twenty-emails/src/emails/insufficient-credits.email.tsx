import { Trans } from '@lingui/react';
import { BaseEmail } from 'src/components/BaseEmail';
import { MainText } from 'src/components/MainText';
import { Title } from 'src/components/Title';
import { createI18nInstance } from 'src/utils/i18n.utils';
import { type APP_LOCALES } from 'twenty-shared/translations';

type InsufficientCreditsEmailProps = {
  userName: string;
  workspaceDisplayName: string | undefined;
  locale: keyof typeof APP_LOCALES;
};

export const InsufficientCreditsEmail = ({
  userName,
  workspaceDisplayName,
  locale,
}: InsufficientCreditsEmailProps) => {
  const i18n = createI18nInstance(locale);

  return (
    <BaseEmail width={333} locale={locale}>
      <Title value={i18n._('Insufficient OpenAI Credits')} />
      <MainText>
        {userName?.length > 1 ? (
          <Trans id="Dear {userName}," values={{ userName }} />
        ) : (
          <Trans id="Hello," />
        )}
        <br />
        <br />
        <Trans
          id="Your workspace <0>{workspaceDisplayName}</0> has run out of OpenAI credits."
          values={{ workspaceDisplayName }}
          components={{ 0: <b /> }}
        />
        <br />
        <br />
        <Trans id="To continue using AI-powered features, please add more credits in your OpenAI account." />
        <br />
      </MainText>
    </BaseEmail>
  );
};

InsufficientCreditsEmail.PreviewProps = {
  userName: 'John Doe',
  workspaceDisplayName: 'Acme Inc.',
  locale: 'en',
} as InsufficientCreditsEmailProps;

export default InsufficientCreditsEmail;
