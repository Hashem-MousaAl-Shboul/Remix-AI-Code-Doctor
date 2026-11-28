import AdmZip from 'adm-zip';

export interface ExpoPackageOptions {
  siteUrl: string;
  appName?: string;
  slug?: string;
  packageId?: string;
  version?: string;
  defaultProfile?: 'preview' | 'production' | 'development';
}

export interface NormalizedExpoConfig {
  siteUrl: string;
  appName: string;
  slug: string;
  packageId: string;
  version: string;
  scheme: string;
  defaultProfile: 'preview' | 'production' | 'development';
}

export interface GeneratedExpoBundle {
  config: NormalizedExpoConfig;
  files: Record<string, string>;
}

export function validateWebsiteUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Website URL is required.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid website URL. Please provide a full http:// or https:// URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// and https:// website URLs are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials in website URLs are not allowed.');
  }
  return parsed.toString().replace(/\/$/, '');
}

function sanitizeSlug(raw: string | undefined, fallbackName: string): string {
  const source = (raw && raw.trim()) || fallbackName;
  const cleaned = source
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'ai-code-doctor';
}

function sanitizePackageId(raw: string | undefined): string {
  const cleaned = (raw || 'com.aicodedoctor.app')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._]/g, '');
  const parts = cleaned.split('.').filter(Boolean);
  if (parts.length < 2) {
    return 'com.aicodedoctor.app';
  }
  return parts
    .map((p) => (/^[a-z]/.test(p) ? p : `app${p}`))
    .join('.')
    .slice(0, 128);
}

function sanitizeVersion(raw: string | undefined): string {
  const v = (raw || '1.0.0').trim();
  return /^\d+\.\d+\.\d+$/.test(v) ? v : '1.0.0';
}

export function normalizeExpoOptions(options: ExpoPackageOptions): NormalizedExpoConfig {
  const siteUrl = validateWebsiteUrl(options.siteUrl);
  const appName = (options.appName || 'AI Code Doctor').trim().slice(0, 60) || 'AI Code Doctor';
  const slug = sanitizeSlug(options.slug, appName);
  const packageId = sanitizePackageId(options.packageId);
  const version = sanitizeVersion(options.version);
  const scheme = slug.replace(/-/g, '').slice(0, 24) || 'aicodedoctor';
  const defaultProfile =
    options.defaultProfile === 'production' || options.defaultProfile === 'development'
      ? options.defaultProfile
      : 'preview';

  return {
    siteUrl,
    appName,
    slug,
    packageId,
    version,
    scheme,
    defaultProfile,
  };
}

export function generateExpoBundle(options: ExpoPackageOptions): GeneratedExpoBundle {
  const config = normalizeExpoOptions(options);

  const easConfig = {
    cli: {
      version: '>= 13.2.0',
      appVersionSource: 'remote',
    },
    build: {
      development: {
        developmentClient: true,
        distribution: 'internal',
        env: {
          EXPO_PUBLIC_SITE_URL: config.siteUrl,
        },
      },
      preview: {
        distribution: 'internal',
        android: {
          buildType: 'apk',
        },
        env: {
          EXPO_PUBLIC_SITE_URL: config.siteUrl,
        },
      },
      production: {
        autoIncrement: true,
        android: {
          buildType: 'app-bundle',
        },
        env: {
          EXPO_PUBLIC_SITE_URL: config.siteUrl,
        },
      },
    },
    submit: {
      production: {},
    },
  };

  const expoConfig = {
    expo: {
      name: config.appName,
      slug: config.slug,
      version: config.version,
      orientation: 'portrait',
      scheme: config.scheme,
      userInterfaceStyle: 'dark',
      newArchEnabled: true,
      ios: {
        supportsTablet: true,
        bundleIdentifier: config.packageId,
      },
      android: {
        package: config.packageId,
        adaptiveIcon: {
          backgroundColor: '#0B0F17',
        },
      },
      web: {
        bundler: 'metro',
        output: 'single',
      },
      extra: {
        siteUrl: config.siteUrl,
      },
    },
  };

  const packageJson = {
    name: config.slug,
    version: config.version,
    main: 'expo/AppEntry.js',
    private: true,
    scripts: {
      start: 'expo start',
      android: 'expo start --android',
      ios: 'expo start --ios',
      web: 'expo start --web',
      'build:apk': 'eas build --platform android --profile preview',
      'build:prod': 'eas build --platform all --profile production',
    },
    dependencies: {
      expo: '~52.0.0',
      'expo-constants': '~17.0.0',
      'expo-status-bar': '~2.0.0',
      react: '18.3.1',
      'react-native': '0.76.5',
      'react-native-safe-area-context': '4.12.0',
      'react-native-webview': '13.12.5',
    },
    devDependencies: {
      '@babel/core': '^7.25.2',
      '@types/react': '~18.3.12',
      typescript: '^5.3.3',
    },
  };

  const tsconfigJson = {
    extends: 'expo/tsconfig.base',
    compilerOptions: {
      strict: true,
    },
  };

  const appTsx = `import Constants from 'expo-constants';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation } from 'react-native-webview';

const SITE_URL =
  process.env.EXPO_PUBLIC_SITE_URL ||
  (Constants.expoConfig?.extra?.siteUrl as string | undefined) ||
  ${JSON.stringify(config.siteUrl)};

const ALLOWED_HOST = (() => {
  try {
    return new URL(SITE_URL).host;
  } catch {
    return '';
  }
})();

export default function App() {
  const webViewRef = useRef<WebView>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [canGoBack]);

  const handleShouldStartLoad = (request: WebViewNavigation): boolean => {
    if (request.url === 'about:blank') {
      return true;
    }
    try {
      const target = new URL(request.url);
      if (target.protocol !== 'https:' && target.protocol !== 'http:') {
        return false;
      }
      if (ALLOWED_HOST && target.host !== ALLOWED_HOST) {
        Linking.openURL(request.url).catch(() => {});
        return false;
      }
      return true;
    } catch {
      return false;
    }
  };

  if (Platform.OS === 'web') {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.container}>
          <StatusBar style="light" backgroundColor="#0B0F17" />
          {React.createElement('iframe', {
            src: SITE_URL,
            title: ${JSON.stringify(config.appName)},
            style: { width: '100%', height: '100%', border: 'none', flex: 1 },
            allow: 'clipboard-read; clipboard-write; fullscreen',
          })}
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.container}>
        <StatusBar style="light" backgroundColor="#0B0F17" />

        {loadError ? (
          <View style={styles.centerBox}>
            <Text style={styles.errorTitle}>Unable to load website</Text>
            <Text style={styles.errorText}>{loadError}</Text>
            <Pressable
              style={styles.retryButton}
              onPress={() => {
                setLoadError(null);
                setIsLoading(true);
                webViewRef.current?.reload();
              }}
            >
              <Text style={styles.retryLabel}>Retry</Text>
            </Pressable>
          </View>
        ) : (
          <WebView
            ref={webViewRef}
            source={{ uri: SITE_URL }}
            style={styles.webview}
            javaScriptEnabled
            domStorageEnabled
            allowsBackForwardNavigationGestures
            onNavigationStateChange={(navState) => setCanGoBack(navState.canGoBack)}
            onLoadStart={() => setIsLoading(true)}
            onLoadEnd={() => setIsLoading(false)}
            onError={(e) => {
              setIsLoading(false);
              setLoadError(e.nativeEvent.description || 'Connection error');
            }}
            onShouldStartLoadWithRequest={handleShouldStartLoad}
          />
        )}

        {isLoading && !loadError && (
          <View pointerEvents="none" style={styles.loaderOverlay}>
            <ActivityIndicator size="large" color="#3B82F6" />
          </View>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0B0F17',
  },
  webview: {
    flex: 1,
    backgroundColor: '#0B0F17',
  },
  loaderOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(11, 15, 23, 0.45)',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  errorTitle: {
    color: '#F8FAFC',
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 8,
  },
  errorText: {
    color: '#94A3B8',
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 20,
  },
  retryButton: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
  retryLabel: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
});
`;

  const readmeMd = `# ${config.appName} — Expo & EAS Build Package

This package wraps **${config.siteUrl}** in a native Expo React Native WebView application configured with \`eas.json\`, \`app.json\`, and \`expo.json\`.

## Quick Start (Generate Downloadable APK Link via EAS)

1. Install dependencies:
   \`\`\`bash
   npm install
   \`\`\`
2. Install & log in to EAS CLI:
   \`\`\`bash
   npm install -g eas-cli
   eas login
   eas init
   \`\`\`
3. Build a direct downloadable Android APK link (\`${config.defaultProfile}\` profile):
   \`\`\`bash
   eas build --platform android --profile ${config.defaultProfile}
   \`\`\`

When EAS completes, it prints a direct **Install / Download URL** and QR code for the built APK/app.

## Included Configuration Files
- \`eas.json\`: EAS Build profiles (\`development\`, \`preview\` APK, \`production\` AAB) with \`EXPO_PUBLIC_SITE_URL\`.
- \`app.json\` & \`expo.json\`: Expo configuration (\`name\`, \`slug\`, \`android.package\`, \`ios.bundleIdentifier\`, \`extra.siteUrl\`).
- \`tsconfig.json\`: Strict TypeScript configuration extending \`expo/tsconfig.base\`.
- \`App.tsx\`: Safe WebView wrapper with origin enforcement, safe-area support, error recovery, and Android back navigation.
`;

  const easStr = JSON.stringify(easConfig, null, 2) + '\n';
  const expoStr = JSON.stringify(expoConfig, null, 2) + '\n';

  return {
    config,
    files: {
      'eas.json': easStr,
      'expo.json': expoStr,
      'app.json': expoStr,
      'package.json': JSON.stringify(packageJson, null, 2) + '\n',
      'tsconfig.json': JSON.stringify(tsconfigJson, null, 2) + '\n',
      'App.tsx': appTsx,
      'README.md': readmeMd,
    },
  };
}

export function buildExpoBundleZip(options: ExpoPackageOptions): { zipBuffer: Buffer; fileName: string; bundle: GeneratedExpoBundle } {
  const bundle = generateExpoBundle(options);
  const zip = new AdmZip();
  const folder = bundle.config.slug;

  for (const [relPath, content] of Object.entries(bundle.files)) {
    zip.addFile(`${folder}/${relPath}`, Buffer.from(content, 'utf8'));
  }

  return {
    zipBuffer: zip.toBuffer(),
    fileName: `${bundle.config.slug}-expo-eas.zip`,
    bundle,
  };
}
