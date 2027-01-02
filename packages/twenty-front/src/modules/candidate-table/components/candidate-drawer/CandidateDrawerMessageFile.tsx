import { useFindManyAttachments } from '@/candidate-search/hooks/useFindManyAttachments';
import { useSnackBar } from '@/ui/feedback/snack-bar-manager/hooks/useSnackBar';
import { type MessageNode } from 'twenty-shared/arx';
import { getAttachmentDownloadUrl, isDefined } from 'twenty-shared/utils';
import { IconFileText } from 'twenty-ui/icon';
import { Button } from 'twenty-ui/input';

type CandidateDrawerMessageFileProps = {
  fileName: string | null;
  message: MessageNode;
};

export const CandidateDrawerMessageFile = ({
  fileName,
  message,
}: CandidateDrawerMessageFileProps) => {
  const { findManyAttachments } = useFindManyAttachments();
  const { enqueueErrorSnackBar } = useSnackBar();

  // Looked up on click because signed file links expire
  const handleOpen = async () => {
    try {
      const [attachment] = await findManyAttachments({
        filter: {
          name: { eq: fileName ?? '' },
          or: [
            { targetProjectId: { eq: message.projectId } },
            { targetCandidateId: { eq: message.candidateId } },
          ],
        },
        orderBy: [{ createdAt: 'DescNullsLast' }],
        limit: 1,
      });
      const url = isDefined(attachment)
        ? getAttachmentDownloadUrl({
            file: attachment.file,
            fullPath: attachment.fullPath,
          })
        : null;

      if (!isDefined(url)) {
        enqueueErrorSnackBar({
          message: 'This file is no longer attached to the project.',
        });

        return;
      }

      window.open(url, '_blank', 'noopener');
    } catch {
      enqueueErrorSnackBar({ message: 'Could not open the file.' });
    }
  };

  return (
    <Button
      Icon={IconFileText}
      title={fileName ?? 'File sent (its name was not saved)'}
      variant="secondary"
      size="small"
      disabled={fileName === null}
      onClick={() => void handleOpen()}
    />
  );
};
