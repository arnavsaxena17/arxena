import { DataProcessingUtils } from 'src/engine/core-modules/candidate-data-sources/utils/data-processing.utils';

describe('DataProcessingUtils.processName', () => {
  it.each([
    ['V Rajesh Kumar', 'V', 'Rajesh Kumar'],
    ['V K Methu', 'V', 'Methu'],
    ['Dr. Ranjit Paliath', 'Ranjit', 'Paliath'],
    ['Ranjit Kumar Paliath', 'Ranjit', 'Paliath'],
  ])('should save %s as %s + %s', (fullName, firstName, lastName) => {
    expect(new DataProcessingUtils().processName(fullName)).toMatchObject({
      first_name: firstName,
      last_name: lastName,
    });
  });
});
