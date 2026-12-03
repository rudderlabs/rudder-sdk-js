import { WINGIFY_NAME as NAME, WINGIFY_DISPLAY_NAME as DISPLAY_NAME } from '../../constants/Destinations';

const DIR_NAME = 'Wingify';

const CNameMapping = {
  [NAME]: NAME,
  Wingify: NAME,
  wingify: NAME,
};

// Applied before the saved destination config. A new destination therefore
// stores and receives loadSmartCode as true until the customer turns it off.
const DEFAULT_CONFIG = {
  loadSmartCode: true,
  settingsTolerance: 2000,
  libraryTolerance: 2500,
  isSPA: false,
  sendExperimentTrack: false,
  sendExperimentIdentify: false,
};

export { NAME, CNameMapping, DISPLAY_NAME, DIR_NAME, DEFAULT_CONFIG };
