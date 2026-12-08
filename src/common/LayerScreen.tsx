import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, SafeAreaView, StyleSheet } from 'react-native';
import { useTheme } from './theme';
import { useSwipeDismiss } from './useSwipeDismiss';

const styles = StyleSheet.create({
  layer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  safe: { flex: 1 },
});

// Camada de sub-tela: absoluto sobre o conteúdo principal, com fade +
// slide de 180ms na entrada (useNativeDriver). Com `onClose`, ganha o
// swipe de voltar a partir da borda esquerda (gesto do iOS): a camada
// acompanha o dedo e fecha ao soltar depois do limite.
export function LayerScreen({
  children,
  onClose,
}: {
  children: ReactNode;
  onClose?: () => void;
}) {
  const t = useTheme();
  const anim = useRef(new Animated.Value(0)).current;
  const { dragX, panHandlers } = useSwipeDismiss({
    onDismiss: onClose ?? (() => {}),
    edgeOnly: true,
    enabled: Boolean(onClose),
  });
  useEffect(() => {
    Animated.timing(anim, {
      toValue: 1,
      duration: 180,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [anim]);
  return (
    <Animated.View
      {...panHandlers}
      testID="layer-screen"
      style={[
        styles.layer,
        {
          backgroundColor: t.bg,
          opacity: anim,
          transform: [
            {
              translateY: anim.interpolate({
                inputRange: [0, 1],
                outputRange: [12, 0],
              }),
            },
            { translateX: dragX },
          ],
        },
      ]}
    >
      {/* Mesmo motivo do SlideOver: overlay absoluto ignora a safe area
          do App; sem isso o topo da camada entra no notch. */}
      <SafeAreaView style={styles.safe}>{children}</SafeAreaView>
    </Animated.View>
  );
}
