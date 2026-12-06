// Jest has no native Rive module. Mirrors the shape of @rive-app/react-native
// just enough to import; components fall back to their static versions
// because getRive() finds no native hybrid object.
const noop = () => {};
module.exports = {
  RiveView: () => null,
  Fit: { Contain: 1 },
  useRiveFile: () => ({ riveFile: null, isLoading: true, error: null }),
  useViewModelInstance: () => ({ instance: undefined, isLoading: true, error: null }),
  useRiveBoolean: () => ({ value: undefined, setValue: noop, error: null }),
};
