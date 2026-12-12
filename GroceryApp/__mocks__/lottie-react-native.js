// Jest has no native Lottie view. Mirrors the shape of lottie-react-native
// just enough to import; components fall back to their static versions
// because getLottie() finds no view manager config.
const LottieView = () => null;
module.exports = {
  __esModule: true,
  default: LottieView,
  LottieView,
};
