import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.mediduty.app',
  appName: 'MediDuty',
  webDir: 'dist/app/browser',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      backgroundColor: '#0F766E',
      showSpinner: false,
    },
  },
};

export default config;
