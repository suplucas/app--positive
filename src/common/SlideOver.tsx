import { useEffect, useRef, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  SafeAreaView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { palette, useTheme } from './theme';
import { useSwipeDismiss } from './useSwipeDismiss';

const styles = StyleSheet.create({
  layer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  touch: { flex: 1 },
  content: {
    // desliza da direita: entra 100% fora da tela e para em 0
    borderTopLeftRadius: 0,
  },
  safe: { flex: 1 },
});

// Painel deslizante da direita (spec D16): backdrop com fade + conteúdo
// com fundo do tema entrando por translateX. Arrastar para a direita
// acompanha o dedo e fecha ao soltar (gesto natural de painel no iOS).
export function SlideOver({
  visible,
  onClose,
  children,
  testID,
}: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
  testID?: string;
}) {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const anim = useRef(new Animated.Value(0)).current;
  const { dragX, panHandlers } = useSwipeDismiss({ onDismiss: onClose });

  useEffect(() => {
    if (visible) {
      Animated.timing(anim, {
        toValue: 1,
        duration: 280,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start();
    }
  }, [visible, anim]);

  if (!visible) return null;

  return (
    <View style={styles.layer} testID={testID}>
      <Animated.View
        style={[
          styles.layer,
          { backgroundColor: palette.overlay, opacity: anim },
        ]}
      >
        <Pressable
          testID={testID ? `${testID}-backdrop` : undefined}
          style={styles.touch}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="fechar"
        />
      </Animated.View>
      <Animated.View
        {...panHandlers}
        testID={testID ? `${testID}-panel` : undefined}
        style={[
          styles.layer,
          {
            backgroundColor: t.bg,
            transform: [
              {
                translateX: anim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [width, 0],
                }),
              },
              { translateX: dragX },
            ],
          },
        ]}
      >
        {/* O overlay é absoluto e ignora o padding do SafeAreaView do
            App: reaplicamos a safe area aqui para o header não entrar no
            notch (iPhone) nem sob a status bar. */}
        <SafeAreaView style={styles.safe}>{children}</SafeAreaView>
      </Animated.View>
    </View>
  );
}
