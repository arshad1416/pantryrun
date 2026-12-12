/**
 * Lottie support — decides, once, whether Lottie animations can run, and
 * hands out the bundled scene JSON.
 *
 * Lottie is optional at runtime. The JS can reach a binary without the
 * native view (an OTA update loaded by an older build) or run under Jest.
 * In each case getLottie() / the source getters return null and callers draw
 * their static version. Nothing here throws.
 *
 * The requires sit directly inside try blocks on purpose: Metro treats those
 * as optional dependencies, so a missing .json does not fail the bundle.
 */

import { UIManager } from 'react-native';

export type LottieModule = typeof import('lottie-react-native');

/** The top-level fields we care about; the rest passes through untouched. */
export interface LottieJson {
  layers?: Array<{ nm?: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

let lottieModule: LottieModule | null | undefined;

/** The Lottie JS module when its native view is present, else null. */
export function getLottie(): LottieModule | null {
  if (lottieModule !== undefined) return lottieModule;
  try {
    lottieModule = UIManager.hasViewManagerConfig('LottieAnimationView')
      ? // eslint-disable-next-line @typescript-eslint/no-require-imports
        (require('lottie-react-native') as LottieModule)
      : null;
  } catch {
    lottieModule = null;
  }
  return lottieModule;
}

/** A copy of `json` without the full-frame "Background" layer. */
export function withoutBackground(json: LottieJson): LottieJson {
  return {
    ...json,
    layers: (json.layers ?? []).filter((layer) => layer.nm !== 'Background'),
  };
}

let sharedListSource: LottieJson | null | undefined;
let stopsPlannerSource: LottieJson | null | undefined;
let endCardSource: LottieJson | null | undefined;
let logoSource: LottieJson | null | undefined;

export function getSharedListSource(): LottieJson | null {
  if (sharedListSource === undefined) {
    try {
      sharedListSource = require('../../assets/lottie/shared-list.json') as LottieJson;
    } catch {
      sharedListSource = null;
    }
  }
  return sharedListSource;
}

export function getStopsPlannerSource(): LottieJson | null {
  if (stopsPlannerSource === undefined) {
    try {
      stopsPlannerSource = require('../../assets/lottie/stops-planner.json') as LottieJson;
    } catch {
      stopsPlannerSource = null;
    }
  }
  return stopsPlannerSource;
}

export function getEndCardSource(): LottieJson | null {
  if (endCardSource === undefined) {
    try {
      endCardSource = require('../../assets/lottie/end-card.json') as LottieJson;
    } catch {
      endCardSource = null;
    }
  }
  return endCardSource;
}

export function getLogoSource(): LottieJson | null {
  if (logoSource === undefined) {
    try {
      logoSource = withoutBackground(
        require('../../assets/lottie/logo.json') as LottieJson,
      );
    } catch {
      logoSource = null;
    }
  }
  return logoSource;
}
