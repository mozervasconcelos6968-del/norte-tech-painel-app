import React, { useRef, useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  BackHandler,
  Linking,
  ActivityIndicator,
  TouchableOpacity,
  StatusBar,
} from 'react-native';
import { WebView } from 'react-native-webview';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';

// Cache-busting: cada abertura carrega o painel mais novo, sem cache antigo.
const PANEL_URL = 'https://norte-tv-painel-iptv.pages.dev/?app=' + Date.now();
// Atualização automática do próprio app: compara com version.json do repo.
const APP_VERSION_CODE = 4;
const VERSION_URL =
  'https://raw.githubusercontent.com/mozervasconcelos6968-del/norte-tech-painel-app/main/version.json';
const PANEL_HOSTS = [
  'norte-tv-painel-iptv.pages.dev',
  'mozervasconcelos6968-del.github.io',
];

// Intercepta downloads via blob: (ex.: backup do painel) e manda o
// arquivo para o app salvar/compartilhar, já que a WebView do Android
// não baixa blob: sozinha.
const INJECTED_JS = `
(function () {
  if (window.__norteCodersDownloadHook) return true;
  window.__norteCodersDownloadHook = true;
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[download]') : null;
    if (!a || !a.href || a.href.indexOf('blob:') !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    fetch(a.href)
      .then(function (r) { return r.blob(); })
      .then(function (blob) {
        var reader = new FileReader();
        reader.onloadend = function () {
          var base64 = String(reader.result).split(',')[1] || '';
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'download',
            name: a.getAttribute('download') || 'arquivo',
            mime: blob.type || 'application/octet-stream',
            base64: base64
          }));
        };
        reader.readAsDataURL(blob);
      })
      .catch(function () {});
  }, true);
  true;
})();
`;

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch (e) {
    return '';
  }
}

export default function App() {
  const webRef = useRef(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [update, setUpdate] = useState(null);

  // Ao abrir, verifica se saiu versão nova do app e oferece atualizar.
  useEffect(() => {
    fetch(VERSION_URL + '?t=' + Date.now())
      .then((r) => r.json())
      .then((v) => {
        if (v && v.versionCode > APP_VERSION_CODE && v.url) setUpdate(v);
      })
      .catch(() => {});
  }, []);

  // Botão voltar do Android: navega dentro do painel antes de fechar.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack && webRef.current) {
        webRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [canGoBack]);

  const onShouldStartLoad = useCallback((request) => {
    const url = request.url || '';
    if (url.startsWith('about:') || url.startsWith('blob:') || url.startsWith('data:')) {
      return true;
    }
    if (url.startsWith('http://') || url.startsWith('https://')) {
      if (PANEL_HOSTS.includes(hostOf(url))) return true;
      // Link externo (WhatsApp, download de APK etc.): abre fora do app.
      Linking.openURL(url).catch(() => {});
      return false;
    }
    // Esquemas de outros apps (whatsapp:, tel:, mailto:...)
    Linking.openURL(url).catch(() => {});
    return false;
  }, []);

  const onMessage = useCallback(async (event) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type !== 'download' || !data.base64) return;
      const safeName = String(data.name || 'arquivo').replace(/[^\w.\-]+/g, '_');
      const path = FileSystem.cacheDirectory + safeName;
      await FileSystem.writeAsStringAsync(path, data.base64, {
        encoding: FileSystem.EncodingType.Base64,
      });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(path, { mimeType: data.mime });
      }
    } catch (e) {
      // Download falhou: não trava o painel.
    }
  }, []);

  const onFileDownload = useCallback(({ nativeEvent }) => {
    if (nativeEvent && nativeEvent.downloadUrl) {
      Linking.openURL(nativeEvent.downloadUrl).catch(() => {});
    }
  }, []);

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#0d1420" />
      {error ? (
        <View style={styles.center}>
          <Text style={styles.title}>Norte Painel</Text>
          <Text style={styles.text}>
            Não foi possível carregar o painel. Confira sua internet e tente de novo.
          </Text>
          <TouchableOpacity
            style={styles.button}
            onPress={() => {
              setError(false);
              setLoading(true);
              if (webRef.current) webRef.current.reload();
            }}
          >
            <Text style={styles.buttonText}>Tentar de novo</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <WebView
          ref={webRef}
          source={{ uri: PANEL_URL }}
          style={styles.webview}
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          cacheEnabled={false}
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          setSupportMultipleWindows={false}
          originWhitelist={['*']}
          injectedJavaScript={INJECTED_JS}
          onShouldStartLoadWithRequest={onShouldStartLoad}
          onMessage={onMessage}
          onFileDownload={onFileDownload}
          onNavigationStateChange={(nav) => setCanGoBack(!!nav.canGoBack)}
          onLoadStart={() => setLoading(true)}
          onLoadEnd={() => setLoading(false)}
          onError={() => {
            setLoading(false);
            setError(true);
          }}
          onHttpError={() => setLoading(false)}
          pullToRefreshEnabled
          userAgent="Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36 NortePainel/1.0.3"
        />
      )}
      {update ? (
        <View style={styles.updateBar}>
          <Text style={styles.updateText}>
            Nova versão {update.version} disponível
          </Text>
          <TouchableOpacity
            style={styles.updateButton}
            onPress={() => Linking.openURL(update.url).catch(() => {})}
          >
            <Text style={styles.buttonText}>Atualizar</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setUpdate(null)}>
            <Text style={styles.updateClose}>Depois</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {loading && !error ? (
        <View style={styles.loading} pointerEvents="none">
          <ActivityIndicator size="large" color="#2f7bff" />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0d1420' },
  webview: { flex: 1, backgroundColor: '#0d1420' },
  loading: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  title: { color: '#ffffff', fontSize: 26, fontWeight: 'bold', marginBottom: 12 },
  text: { color: '#c7d2e0', fontSize: 16, textAlign: 'center', marginBottom: 20 },
  button: {
    backgroundColor: '#1d4ed8',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 10,
  },
  buttonText: { color: '#ffffff', fontSize: 16, fontWeight: 'bold' },
  updateBar: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#12233d',
    borderColor: '#d4a017',
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  updateText: { color: '#ffffff', fontSize: 15, fontWeight: 'bold', flex: 1 },
  updateButton: {
    backgroundColor: '#d4a017',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 10,
    marginRight: 12,
  },
  updateClose: { color: '#c7d2e0', fontSize: 15 },
});
