import { sanitizeName } from '../../../src/integrations/Wingify/utils';

describe('Wingify utilities tests', () => {
  describe('Sanitize Names', () => {
    it('should trim and add the rudder prefix to the event name', () => {
      const name1 = 'abcd';
      const name2 = ' abcd ';

      const expectedName = 'rudder.abcd';

      const result1 = sanitizeName(name1);
      const result2 = sanitizeName(name2);

      expect(result1).toEqual(expectedName);
      expect(result2).toEqual(expectedName);
    });
  });
});
