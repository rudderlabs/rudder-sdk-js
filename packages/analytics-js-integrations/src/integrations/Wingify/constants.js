import { WINGIFY_NAME as NAME, WINGIFY_DISPLAY_NAME as DISPLAY_NAME } from '../../constants/Destinations';

const DIR_NAME = 'Wingify';

const CNameMapping = {
  [NAME]: NAME,
  Wingify: NAME,
  wingify: NAME,
};

// Fallback only when the saved destination config omits loadSmartCode.
// This object is not written to the destination. The stored default is
// loadSmartCode: true in rudder-integrations-config.
const DEFAULT_CONFIG = {
  loadSmartCode: true,
  settingsTolerance: 2000,
  libraryTolerance: 2500,
  isSPA: false,
  sendExperimentTrack: false,
  sendExperimentIdentify: false,
};

export { NAME, CNameMapping, DISPLAY_NAME, DIR_NAME, DEFAULT_CONFIG };
