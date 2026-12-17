// The end-to-end suite has one server and one database for every spec file and both projects,
// so a second worker writes into the state another worker's test is counting on.
import { describe, expect, it } from 'vitest';
import config from '../../playwright.config.js';
import globalSetup, { ONE_WORKER } from '../e2e/global-setup.js';

describe('the end-to-end configuration', () => {
  it('the suite refuses more than one worker', () => {
    expect(() => globalSetup({ workers: 2 })).toThrow(ONE_WORKER);
    expect(() => globalSetup({ workers: 1 })).not.toThrow();
  });

  it('the config names one worker and the guard', () => {
    expect(config.workers).toBe(1);
    expect(config.fullyParallel).toBe(false);
    expect(config.globalSetup).toMatch(/test[\\/]e2e[\\/]global-setup\.js$/);
  });
});
