/**
 * Placeholder "study buddy" avatar for the tracing screens.
 *
 * It shows a short speech bubble and speaks the line out loud with the device's
 * text-to-speech voice. No internet, no API key and no account data leave the
 * phone. Swap the emoji for a real PNG later — the bubble/voice logic stays.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

export type AvatarLine = { ph: string; en: string };

type Props = {
  line: AvatarLine;
  lang: 'en' | 'ph';
  /** Increment to repeat the same line. */
  trigger: number;
  /** When true, the avatar bounces (e.g. while a recorded intro plays). */
  speaking?: boolean;
  size?: number;
  style?: StyleProp<ViewStyle>;
};

export default function SpeakingAvatar({ line, lang, trigger, speaking = false, size = 64, style }: Props) {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [showBubble, setShowBubble] = useState(true);
  const [englishFallback, setEnglishFallback] = useState(false);
  const [replay, setReplay] = useState(0);
  const [bounce] = useState(() => new Animated.Value(1));
  const loopRef = useRef<Animated.CompositeAnimation | null>(null);
  const bubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShowBubble(true);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsSpeaking(false);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEnglishFallback(false);

    // TTS removed: new recorded audio will be wired here later.
    bubbleTimerRef.current = setTimeout(() => {
      if (!cancelled) setShowBubble(false);
    }, 4000);

    return () => {
      cancelled = true;
      if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
    };
  }, [line.ph, line.en, lang, trigger, replay]);

  // Gentle bounce while the avatar is "speaking" (recorded audio playing).
  useEffect(() => {
    if (speaking) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(bounce, { toValue: 1.07, duration: 260, useNativeDriver: true }),
          Animated.timing(bounce, { toValue: 1, duration: 260, useNativeDriver: true }),
        ])
      );
      loopRef.current = loop;
      loop.start();
    } else {
      loopRef.current?.stop();
      loopRef.current = null;
      Animated.timing(bounce, { toValue: 1, duration: 150, useNativeDriver: true }).start();
    }
    return () => {
      loopRef.current?.stop();
      loopRef.current = null;
    };
  }, [speaking, bounce]);

  const visibleText =
    lang === 'ph' ? (englishFallback ? line.en : line.ph) : line.en;

  return (
    <View
      style={[styles.wrapper, { width: size * 2.2 }, style]}
      pointerEvents="box-none"
    >
      {showBubble && (
        <View style={[styles.bubble, { maxWidth: size * 2.2 }]} pointerEvents="none">
          <Text style={styles.bubbleText} numberOfLines={3}>
            {visibleText}
          </Text>
        </View>
      )}

      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => setReplay((value) => value + 1)}
        accessibilityLabel="Repeat instruction"
        style={styles.avatarButton}
      >
        <Animated.View style={{ transform: [{ scale: bounce }] }}>
          <View style={[styles.avatarCircle, { width: size, height: size, borderRadius: size / 2 }]}>
            <Image
              source={require('../assets/images/student-avatar.png')}
              style={[styles.avatarImage, { width: size, height: size, borderRadius: size / 2 }]}
              resizeMode="cover"
            />
          </View>
        </Animated.View>
        {isSpeaking && <View style={styles.talkBadge} />}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { alignItems: 'flex-start', position: 'absolute' },
  bubble: {
    backgroundColor: 'white',
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 6,
    borderWidth: 2,
    borderColor: '#FDE68A',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 3,
  },
  bubbleText: { fontSize: 11, fontWeight: '700', color: '#7C4A03', lineHeight: 14 },
  avatarButton: { padding: 2 },
  avatarCircle: {
    backgroundColor: '#FFE9C7',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: '#F7A072',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.15,
    shadowRadius: 5,
    elevation: 4,
  },
  avatarImage: { overflow: 'hidden' },
  talkBadge: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#22C55E',
    borderWidth: 2,
    borderColor: 'white',
  },
});
