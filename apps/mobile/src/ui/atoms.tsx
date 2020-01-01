/**
 * 加载动画原语。
 *
 * 设计稿里的所有图标都来自 Material Symbols 子集，平台自带的菊花图在这套字体/
 * 配色下显得格格不入；直接转同一个 `sync` 字形，与按钮内其余图标同族同色。
 */
import { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';
import { Icon } from './icons';

export function SpinnerIcon({
  size = 19,
  className,
  color,
}: {
  size?: number;
  className?: string;
  color?: string;
}) {
  const spin = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 1000,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [spin]);

  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  return (
    <Animated.Text
      className={className}
      style={{
        fontFamily: 'MaterialSymbols',
        fontSize: size,
        ...(color ? { color } : {}),
        transform: [{ rotate }],
      }}>
      {Icon.sync}
    </Animated.Text>
  );
}
