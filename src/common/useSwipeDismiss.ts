import { useMemo, useRef } from 'react';
import {
  Animated,
  Easing,
  PanResponder,
  useWindowDimensions,
} from 'react-native';

// Distância da borda que inicia o gesto de voltar (só em camadas).
export const SWIPE_EDGE = 24;
// Fração da largura que precisa ser arrastada para fechar ao soltar.
const DISMISS_RATIO = 0.28;
// Abaixo disso o gesto é ruído de toque, não arrasto.
const MIN_DRAG = 6;

// Decide se um arrasto horizontal deve começar a ser tratado. `edgeOnly`
// exige que o toque tenha começado na borda esquerda (back do iOS).
export function shouldStartSwipe(
  dx: number,
  dy: number,
  x0: number,
  edgeOnly: boolean,
): boolean {
  if (edgeOnly && x0 > SWIPE_EDGE) return false;
  return dx > MIN_DRAG && dx > Math.abs(dy) * 1.2;
}

// Soltou o dedo: fecha se passou da fração da tela ou imprimiu velocidade.
export function shouldDismissSwipe(
  dx: number,
  vx: number,
  width: number,
): boolean {
  return dx > width * DISMISS_RATIO || (dx > MIN_DRAG * 4 && vx > 0.5);
}

// Gesto de arrastar para a direita acompanhando o dedo, com volta por
// mola quando o arrasto não chega ao limite. Usado pelo SlideOver (painel
// da direita) e pelo LayerScreen (back da borda esquerda).
export function useSwipeDismiss({
  onDismiss,
  edgeOnly = false,
  enabled = true,
}: {
  onDismiss: () => void;
  edgeOnly?: boolean;
  enabled?: boolean;
}) {
  const { width } = useWindowDimensions();
  const dragX = useRef(new Animated.Value(0)).current;
  // Mantém o callback atual sem recriar o PanResponder a cada render.
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          enabled &&
          shouldStartSwipe(gesture.dx, gesture.dy, gesture.x0, edgeOnly),
        // Captura antes dos filhos: sem isso um ScrollView vertical
        // "engole" o arrasto horizontal e o gesto nunca começa.
        onMoveShouldSetPanResponderCapture: (_, gesture) =>
          enabled &&
          shouldStartSwipe(gesture.dx, gesture.dy, gesture.x0, edgeOnly),
        onPanResponderMove: (_, gesture) => {
          dragX.setValue(Math.max(0, Math.min(gesture.dx, width)));
        },
        onPanResponderRelease: (_, gesture) => {
          if (shouldDismissSwipe(gesture.dx, gesture.vx, width)) {
            Animated.timing(dragX, {
              toValue: width,
              duration: 180,
              easing: Easing.out(Easing.quad),
              useNativeDriver: true,
            }).start(({ finished }) => {
              if (finished) dismissRef.current();
            });
            return;
          }
          Animated.spring(dragX, {
            toValue: 0,
            useNativeDriver: true,
            bounciness: 0,
            speed: 18,
          }).start();
        },
        onPanResponderTerminate: () => {
          Animated.spring(dragX, {
            toValue: 0,
            useNativeDriver: true,
            bounciness: 0,
            speed: 18,
          }).start();
        },
      }),
    [dragX, width, edgeOnly, enabled],
  );

  return { dragX, panHandlers: panResponder.panHandlers };
}
