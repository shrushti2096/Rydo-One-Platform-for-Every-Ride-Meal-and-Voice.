// Capacitor configuration for the Rydo Driver Android app.
// To initialize Android locally:
//   npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor-community/background-geolocation
//   npm run build
//   npx cap add android
//   npx cap sync android
//   npx cap open android

const config = {
  appId: 'edu.pcet.rydo.driver',
  appName: 'Rydo Driver',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    BackgroundGeolocation: {
      notificationTitle: 'Rydo live trip active',
      notificationText: 'Sharing bus GPS location with students.',
    },
  },
};

export default config;
