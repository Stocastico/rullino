import { describe, expect, it } from 'vitest';
import * as api from './index';

// The public API of @rullino/editor: adding or removing an export is a deliberate change that shows up here.
describe('@rullino/editor public API', () => {
  it('exports exactly these runtime names', () => {
    expect(Object.keys(api).sort()).toEqual([
    'DEFAULT_STRINGS', 'SELECTION', 'addStep', 'availableFilters', 'controlsFor', 'defineRullinoEditor', 'emptyModel', 'fromDocument', 'maskOf', 'moveStep', 'paramValue', 'removeStep', 'setEnabled', 'setGeometry', 'setMask', 'setParam', 'setUseSelection', 'toDocument', 'toSteps',
    ]);
  });
});
