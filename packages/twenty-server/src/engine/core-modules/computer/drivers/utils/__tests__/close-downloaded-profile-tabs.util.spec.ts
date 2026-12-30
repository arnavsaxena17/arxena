import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CLOSE_DOWNLOADED_PROFILE_TABS_PYTHON } from 'src/engine/core-modules/computer/drivers/utils/close-downloaded-profile-tabs.util';

const PREVIEW_URL = 'https://resdex.naukri.com/v3/preview?uniqId=1';
const LOADED_AT = 1_000;

describe('downloaded_profile_tabs', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'profile-tabs-'));
  });

  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  const saveDownload = (filename: string, savedAt = LOADED_AT + 10) => {
    const path = join(directory, filename);

    writeFileSync(path, 'cv');
    utimesSync(path, savedAt, savedAt);
  };

  const findFinishedTabs = (titles: string[], url = PREVIEW_URL): string[] =>
    JSON.parse(
      execFileSync(
        'python3',
        [
          '-c',
          `${CLOSE_DOWNLOADED_PROFILE_TABS_PYTHON}
import sys
pages = [{"title": title, "url": sys.argv[3]} for title in json.loads(sys.argv[1])]
print(json.dumps([page["title"] for page in downloaded_profile_tabs(pages, sys.argv[2], lambda page: ${LOADED_AT})]))`,
          JSON.stringify(titles),
          directory,
          url,
        ],
        { encoding: 'utf8' },
      ),
    );

  it('should pick only the tabs whose CV has downloaded', () => {
    saveDownload('Naukri_DrPNSingh[30+].doc');
    saveDownload('Naukri_VijayakumarMopuru[30+].doc');
    saveDownload('Naukri_AvinashSPatil[30y_0m].docx.crdownload');

    expect(
      findFinishedTabs([
        'Dr. P.N. Singh - 31 Year(s)',
        'Vijayakumar.Mopuru - 31 Year(s)',
        'Avinash S Patil - 30 Year(s)',
        'Bhavin - 28 Year(s)',
      ]),
    ).toEqual([
      'Dr. P.N. Singh - 31 Year(s)',
      'Vijayakumar.Mopuru - 31 Year(s)',
    ]);
  });

  it('should keep a tab when the file is from before it was opened', () => {
    saveDownload('Naukri_RANJEETSHARMA[26y_0m].pdf', LOADED_AT - 10);

    expect(findFinishedTabs(['RANJEET SHARMA - 26 Year(s)'])).toEqual([]);
  });

  it('should keep namesakes until each has a file', () => {
    const titles = ['Rajesh Kumar - 20 Year(s)', 'Rajesh Kumar - 25 Year(s)'];

    saveDownload('Naukri_RajeshKumar[20y_0m].pdf');
    expect(findFinishedTabs(titles)).toEqual([]);

    saveDownload('Naukri_RajeshKumar[25y_0m].pdf');
    expect(findFinishedTabs(titles)).toEqual(titles);
  });

  it('should leave tabs that are not Resdex profiles alone', () => {
    saveDownload('Naukri_SivakumarM[30y_0m].docx');

    expect(
      findFinishedTabs(
        ['Sivakumar M - 30 Year(s)'],
        'https://resdex.naukri.com/v3/search?sid=1',
      ),
    ).toEqual([]);
  });
});
